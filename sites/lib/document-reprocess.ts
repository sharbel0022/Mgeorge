// Controlled, resumable, dry-run-first batch reprocessing for Sites (D1 + R2).
// Persists durable checkpoints and history in existing audit_events without adding
// production schema tables. Originals stay strictly read-only and SHA-256 verified.
import {uid,now} from './domain';
import {fieldNames,interpretInvoice,validOrganization} from './invoice-fields.js';

type Row=Record<string,any>;
const MAX_BATCH=25,MAX_ATTEMPTS=3;
const normalize=(s:unknown)=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const parseJson=(s:unknown):Row=>{try{const v=JSON.parse(String(s||'{}'));return v&&typeof v==='object'&&!Array.isArray(v)?v:{};}catch{return {};}};

function summarizeExtraction(ext:Row){
  const fields=ext?.fields||{};
  const missing=['invoice_number','party','organization_number','issued_at','due_at','total_cents','vat_cents','net_cents','direction','currency'].filter(k=>fields[k]?.value==null);
  return {
    level:ext?.level||null,
    category:ext?.classification?.category||'unknown',
    exclude_from_invoice_queue:ext?.classification?.exclude_from_invoice_queue===true,
    missing_fields:missing,
    issue_count:Array.isArray(ext?.issues)?ext.issues.length:0,
  };
}

async function sha256Hex(bytes:Uint8Array){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as BufferSource))).map(b=>b.toString(16).padStart(2,'0')).join('');
}

async function recordAudit(database:any,owner:string,action:string,detail:Row){
  await database.prepare('INSERT INTO audit_events(id,owner,revision,action,detail,created_at) VALUES(?,?,COALESCE((SELECT revision FROM workspaces WHERE owner=?),0),?,?,?)')
    .bind(uid(),owner,owner,action,JSON.stringify(detail),now()).run();
}

export async function getSitesReprocessStatus(database:any,owner:string,runId:string):Promise<Row|null>{
  const rows=(await database.prepare("SELECT detail,created_at FROM audit_events WHERE owner=? AND action='document.reprocess.checkpoint' ORDER BY created_at DESC,rowid DESC LIMIT 200").bind(owner).all()).results;
  for(const row of rows){
    const d=parseJson(row.detail);
    if(d.run_id===runId)return {...d,recorded_at:row.created_at};
  }
  return null;
}

export async function pauseSitesReprocessRun(database:any,owner:string,runId:string,reason='paused_by_operator'){
  const current=await getSitesReprocessStatus(database,owner,runId);
  if(!current)throw Object.assign(new Error('Ombearbetningskörningen hittades inte.'),{status:404});
  if(['completed','failed'].includes(current.status))return current;
  const paused={...current,status:'paused',pause_reason:String(reason||'paused_by_operator').slice(0,120),updated_at:now()};
  await recordAudit(database,owner,'document.reprocess.checkpoint',paused);
  return paused;
}

export async function runSitesControlledReprocessBatch({
  database,
  bucket,
  owner,
  runId=null,
  dryRun=true,
  confirm=false,
  batchSize=10,
  maxAttempts=3,
  maxCostMicroUsd=0,
  extract,
  estimateItemCostMicroUsd=()=>0,
  shouldPause=null,
}:{
  database:any;
  bucket:any;
  owner:string;
  runId?:string|null;
  dryRun?:boolean;
  confirm?:boolean;
  batchSize?:number;
  maxAttempts?:number;
  maxCostMicroUsd?:number;
  extract:(bytes:Uint8Array,doc:Row)=>Promise<{text:string;method:string;confidence:number;ocrEvidence?:any}>;
  estimateItemCostMicroUsd?:(doc:Row)=>number;
  shouldPause?:(()=>boolean)|null;
}){
  if(!dryRun&&confirm!==true)throw Object.assign(new Error('Bekräftelse krävs för att spara ombearbetade granskningsresultat.'),{status:400});
  const limit=Math.max(1,Math.min(MAX_BATCH,Number.isInteger(batchSize)?batchSize:10));
  const retryCap=Math.max(1,Math.min(MAX_ATTEMPTS,Number.isInteger(maxAttempts)?maxAttempts:3));
  const budgetCap=Number.isSafeInteger(maxCostMicroUsd)&&maxCostMicroUsd>=0?maxCostMicroUsd:0;

  let state=runId?await getSitesReprocessStatus(database,owner,runId):null;
  if(runId&&!state)throw Object.assign(new Error('Ombearbetningskörningen hittades inte.'),{status:404});
  if(state&&state.status==='completed')return {...state,batch_items:[]};
  if(state&&state.dry_run!==dryRun)throw Object.assign(new Error('Kan inte byta dryRun-läge mitt i en pågående körning.'),{status:409});

  const activeRunId=state?.run_id||uid();
  const startedAt=state?.started_at||now();
  const processedKeys=new Set<string>(Array.isArray(state?.processed_keys)?state.processed_keys:[]);
  const attemptsByDoc:Record<string,number>={...(state?.attempts_by_doc||{})};
  const totals={
    processed:Number(state?.totals?.processed||0),
    improved:Number(state?.totals?.improved||0),
    reclassified_non_invoice:Number(state?.totals?.reclassified_non_invoice||0),
    counterparty_matched:Number(state?.totals?.counterparty_matched||0),
    unchanged:Number(state?.totals?.unchanged||0),
    skipped_duplicate:Number(state?.totals?.skipped_duplicate||0),
    skipped_retry_limit:Number(state?.totals?.skipped_retry_limit||0),
    failed_integrity:Number(state?.totals?.failed_integrity||0),
    failed_extraction:Number(state?.totals?.failed_extraction||0),
    cost_micro_usd:Number(state?.totals?.cost_micro_usd||0),
  };
  let cursor:string=state?.checkpoint_cursor||'';

  const candidates=(await database.prepare(`
    SELECT j.document_id,j.state,j.extraction,d.mime,d.size,d.sha256,s.metadata
    FROM document_jobs j
    JOIN documents d ON d.owner=j.owner AND d.id=j.document_id
    JOIN gmail_sources s ON s.owner=j.owner AND s.document_id=j.document_id AND s.status='needs_review'
    WHERE j.owner=? AND j.state IN ('needs_review','failed') AND j.document_id>?
      AND NOT EXISTS(SELECT 1 FROM document_registrations r WHERE r.owner=j.owner AND r.document_id=j.document_id)
    GROUP BY j.document_id
    ORDER BY j.document_id ASC
    LIMIT ?
  `).bind(owner,cursor,limit).all()).results as Row[];

  const verifiedCounterparties=(await database.prepare('SELECT * FROM invoice_counterparties WHERE owner=?').bind(owner).all()).results as Row[];
  const batchItems:Row[]=[];
  let status=candidates.length<limit?'completed':'paused';
  let stopReason=candidates.length<limit?'end_of_queue':'batch_complete';

  for(const doc of candidates){
    if(typeof shouldPause==='function'&&shouldPause()){status='paused';stopReason='interrupted';break;}
    const itemKey=`${doc.document_id}:${doc.sha256||''}`;
    if(processedKeys.has(itemKey)){
      totals.skipped_duplicate++;cursor=doc.document_id;
      batchItems.push({document_id:doc.document_id,outcome:'skipped_duplicate'});
      continue;
    }
    const priorAttempts=Number(attemptsByDoc[doc.document_id]||0);
    if(priorAttempts>=retryCap){
      totals.skipped_retry_limit++;cursor=doc.document_id;
      batchItems.push({document_id:doc.document_id,outcome:'skipped_retry_limit',attempts:priorAttempts});
      continue;
    }
    const estCost=Math.max(0,Math.floor(Number(estimateItemCostMicroUsd(doc)||0)));
    if(budgetCap>0&&totals.cost_micro_usd+estCost>budgetCap){
      status='budget_limit_reached';stopReason='cost_budget_limit';break;
    }
    // Verify original SHA-256 integrity before reading or reprocessing.
    let bytes:Uint8Array|null=null;
    try{
      if(!Number.isSafeInteger(doc.size)||doc.size<1||doc.size>15_000_000||!/^[a-f0-9]{64}$/.test(doc.sha256||''))throw Error('integrity');
      const obj=await bucket?.get(`${owner}/${doc.document_id}`);
      if(!obj)throw Error('integrity');
      const raw=new Uint8Array(await obj.arrayBuffer());
      if(raw.length!==doc.size||await sha256Hex(raw)!==doc.sha256)throw Error('integrity');
      bytes=raw;
    }catch{
      totals.failed_integrity++;attemptsByDoc[doc.document_id]=priorAttempts+1;cursor=doc.document_id;
      batchItems.push({document_id:doc.document_id,outcome:'failed_integrity'});
      await recordAudit(database,owner,'document.reprocess.item',{run_id:activeRunId,document_id:doc.document_id,dry_run:dryRun,outcome:'failed_integrity'});
      continue;
    }

    const beforeExt=parseJson(doc.extraction),beforeSummary=summarizeExtraction(beforeExt),meta=parseJson(doc.metadata);
    attemptsByDoc[doc.document_id]=priorAttempts+1;
    let rawResult:{text:string;method:string;confidence:number;ocrEvidence?:any};
    try{
      rawResult=await extract(bytes,doc);
    }catch{
      totals.failed_extraction++;cursor=doc.document_id;
      batchItems.push({document_id:doc.document_id,outcome:'failed_extraction',attempts:attemptsByDoc[doc.document_id]});
      await recordAudit(database,owner,'document.reprocess.item',{run_id:activeRunId,document_id:doc.document_id,dry_run:dryRun,outcome:'failed_extraction'});
      continue;
    }

    const nextExt:Row=interpretInvoice(rawResult.text,{
      direction:meta.direction,direction_confident:meta.direction_confident&&!meta.forwarded,
      method:rawResult.method,ocrConfidence:rawResult.confidence,
      filename:meta.original_filename||'',subject:meta.subject||'',
      ocrEvidence:rawResult.ocrEvidence,ocrInputSha256:doc.sha256,
    });
    const v=Object.fromEntries(fieldNames.map((k:string)=>[k,(nextExt.fields as any)[k]?.value??null]));
    let cpMatched=false;
    if(validOrganization(v.organization_number)){
      const orgNorm=normalize(v.organization_number);
      const matches=verifiedCounterparties.filter(row=>{try{const p=JSON.parse(row.identity||'[]');return Array.isArray(p)&&p[0]===v.direction&&p[1]===orgNorm;}catch{return false;}});
      if(matches.length===1){
        cpMatched=true;
        nextExt.counterparty_registry_match={organization_number:v.organization_number,bankgiro_matches:!!v.bankgiro&&matches[0].bankgiro===v.bankgiro,verified_at:matches[0].verified_at};
      }
    }
    nextExt.processing={runner:'controlled_reprocess',sha256:doc.sha256,version:'document-reprocess-v1',run_id:activeRunId};
    const afterSummary=summarizeExtraction(nextExt);
    const reclassified=afterSummary.exclude_from_invoice_queue&&!beforeSummary.exclude_from_invoice_queue;
    const improved=!reclassified&&afterSummary.missing_fields.length<beforeSummary.missing_fields.length;

    if(!dryRun){
      const serialized=JSON.stringify(nextExt),at=now();
      await database.batch([
        database.prepare("INSERT INTO document_extractions(id,owner,document_id,result,created_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM document_jobs WHERE owner=? AND document_id=? AND state IN ('needs_review','failed')) AND NOT EXISTS(SELECT 1 FROM document_registrations WHERE owner=? AND document_id=?)")
          .bind(uid(),owner,doc.document_id,serialized,at,owner,doc.document_id,owner,doc.document_id),
        database.prepare("UPDATE document_jobs SET extraction=?,updated_at=? WHERE owner=? AND document_id=? AND state IN ('needs_review','failed') AND NOT EXISTS(SELECT 1 FROM document_registrations WHERE owner=? AND document_id=?)")
          .bind(serialized,at,owner,doc.document_id,owner,doc.document_id),
      ]);
    }

    processedKeys.add(itemKey);
    totals.processed++;totals.cost_micro_usd+=estCost;
    if(improved)totals.improved++;
    if(reclassified)totals.reclassified_non_invoice++;
    if(cpMatched)totals.counterparty_matched++;
    if(!improved&&!reclassified&&!cpMatched)totals.unchanged++;
    cursor=doc.document_id;

    const itemReport={document_id:doc.document_id,outcome:reclassified?'reclassified_non_invoice':improved?'improved':'unchanged',before:beforeSummary,after:afterSummary,original_sha256:doc.sha256,applied:!dryRun};
    batchItems.push(itemReport);
    await recordAudit(database,owner,'document.reprocess.item',{run_id:activeRunId,dry_run:dryRun,...itemReport});
  }

  const remainingRow=await database.prepare(`
    SELECT COUNT(DISTINCT j.document_id) n
    FROM document_jobs j
    JOIN gmail_sources s ON s.owner=j.owner AND s.document_id=j.document_id AND s.status='needs_review'
    WHERE j.owner=? AND j.state IN ('needs_review','failed') AND j.document_id>?
      AND NOT EXISTS(SELECT 1 FROM document_registrations r WHERE r.owner=j.owner AND r.document_id=j.document_id)
  `).bind(owner,cursor).first();
  const remaining=Number(remainingRow?.n||0);
  if(status==='paused'&&stopReason==='batch_complete'&&remaining===0){status='completed';stopReason='end_of_queue';}

  const checkpoint={
    run_id:activeRunId,
    dry_run:dryRun,
    status,
    stop_reason:stopReason,
    started_at:startedAt,
    updated_at:now(),
    batch_size:limit,
    max_attempts:retryCap,
    max_cost_micro_usd:budgetCap,
    checkpoint_cursor:cursor,
    remaining_candidates:remaining,
    totals,
    processed_keys:[...processedKeys].slice(-5000),
    attempts_by_doc:attemptsByDoc,
  };
  await recordAudit(database,owner,'document.reprocess.checkpoint',checkpoint);
  return {...checkpoint,batch_items:batchItems};
}
