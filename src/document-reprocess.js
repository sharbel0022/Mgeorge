// Controlled, resumable, dry-run-first batch reprocessing for Node SQLite documents.
// Preserves all originals untouched, never mutates registered invoices, enforces
// small batches, checkpoints, pause/resume, duplicate guards, bounded retries and cost limits.
import {randomUUID} from 'node:crypto';
import {audit} from './db.js';
import {digest} from './security.js';
import {extractInvoice,fieldNames,interpretInvoice} from './invoice-extraction.js';
import {lookupVerifiedCounterparty} from './invoice-review.js';

const MAX_BATCH=25,MAX_ATTEMPTS=3;
const intactOriginal=doc=>!!doc?.content&&/^[a-f0-9]{64}$/.test(doc.fingerprint||'')&&digest(doc.content)===doc.fingerprint;
const parseJson=s=>{try{const v=JSON.parse(s||'{}');return v&&typeof v==='object'?v:{};}catch{return {};}};

function summarizeExtraction(ext){
  const fields=ext?.fields||{};
  const missing=['invoice_number','party','organization_number','issued_at','due_at','total_cents','vat_cents','net_cents','direction','currency'].filter(k=>fields[k]?.value==null);
  return {
    level:ext?.level||null,
    category:ext?.classification?.category||'unknown',
    exclude_from_invoice_queue:ext?.classification?.exclude_from_invoice_queue===true,
    missing_fields:missing,
    issue_count:Array.isArray(ext?.issues)?ext.issues.length:0,
    verified_counterparty_matched:ext?.verified_counterparty?.matched===true,
  };
}

export function getReprocessRunStatus(db,runId){
  const rows=db.prepare("SELECT details,created_at FROM audit_events WHERE action='document_reprocess_checkpoint' ORDER BY rowid DESC").all();
  for(const row of rows){
    const d=parseJson(row.details);
    if(d.run_id===runId)return {...d,recorded_at:row.created_at};
  }
  return null;
}

export function pauseReprocessRun(db,runId,reason='paused_by_operator'){
  const current=getReprocessRunStatus(db,runId);
  if(!current)throw Object.assign(new Error('Ombearbetningskörningen hittades inte.'),{status:404});
  if(['completed','failed'].includes(current.status))return current;
  const paused={...current,status:'paused',pause_reason:String(reason||'paused_by_operator').slice(0,120),updated_at:new Date().toISOString()};
  audit(db,'document_reprocess_checkpoint',paused);
  return paused;
}

/**
 * Run one controlled reprocessing batch over needs_review documents.
 * Defaults strictly to dryRun=true. Persisting changes requires dryRun=false AND confirm=true.
 */
export async function runControlledReprocessBatch(db,{
  runId=null,
  dryRun=true,
  confirm=false,
  batchSize=10,
  maxAttempts=3,
  maxCostMicroUsd=0,
  extract=extractInvoice,
  estimateItemCostMicroUsd=()=>0,
  shouldPause=null,
}={}){
  if(!dryRun&&confirm!==true)throw Object.assign(new Error('Bekräftelse krävs för att spara ombearbetade granskningsresultat.'),{status:400});
  const limit=Math.max(1,Math.min(MAX_BATCH,Number.isInteger(batchSize)?batchSize:10));
  const retryCap=Math.max(1,Math.min(MAX_ATTEMPTS,Number.isInteger(maxAttempts)?maxAttempts:3));
  const budgetCap=Number.isSafeInteger(maxCostMicroUsd)&&maxCostMicroUsd>=0?maxCostMicroUsd:0;

  let state=runId?getReprocessRunStatus(db,runId):null;
  if(runId&&!state)throw Object.assign(new Error('Ombearbetningskörningen hittades inte.'),{status:404});
  if(state&&state.status==='completed')return {...state,batch_items:[]};
  if(state&&state.dry_run!==dryRun)throw Object.assign(new Error('Kan inte byta dryRun-läge mitt i en pågående körning.'),{status:409});

  const activeRunId=state?.run_id||randomUUID();
  const startedAt=state?.started_at||new Date().toISOString();
  const processedKeys=new Set(Array.isArray(state?.processed_keys)?state.processed_keys:[]);
  const attemptsByDoc={...(state?.attempts_by_doc||{})};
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
  let cursor=state?.checkpoint_cursor||'';

  const candidates=db.prepare("SELECT * FROM documents WHERE status='needs_review' AND invoice_id IS NULL AND id>? ORDER BY id ASC LIMIT ?").all(cursor,limit);
  const batchItems=[];
  let status=candidates.length<limit?'completed':'paused';
  let stopReason=candidates.length<limit?'end_of_queue':'batch_complete';

  for(const doc of candidates){
    if(typeof shouldPause==='function'&&shouldPause()){status='paused';stopReason='interrupted';break;}
    // Re-check paused status persisted by another caller.
    const latest=getReprocessRunStatus(db,activeRunId);
    if(latest?.status==='paused'&&state&&latest.updated_at!==state.updated_at){status='paused';stopReason=latest.pause_reason||'paused_externally';break;}

    const itemKey=`${doc.id}:${doc.fingerprint||''}`;
    if(processedKeys.has(itemKey)){
      totals.skipped_duplicate++;
      cursor=doc.id;
      batchItems.push({document_id:doc.id,outcome:'skipped_duplicate'});
      continue;
    }
    const priorAttempts=Number(attemptsByDoc[doc.id]||0);
    if(priorAttempts>=retryCap){
      totals.skipped_retry_limit++;
      cursor=doc.id;
      batchItems.push({document_id:doc.id,outcome:'skipped_retry_limit',attempts:priorAttempts});
      continue;
    }
    if(!intactOriginal(doc)){
      totals.failed_integrity++;
      attemptsByDoc[doc.id]=priorAttempts+1;
      cursor=doc.id;
      batchItems.push({document_id:doc.id,outcome:'failed_integrity'});
      audit(db,'document_reprocess_item',{run_id:activeRunId,document_id:doc.id,dry_run:dryRun,outcome:'failed_integrity'});
      continue;
    }
    const estCost=Math.max(0,Math.floor(Number(estimateItemCostMicroUsd(doc)||0)));
    if(budgetCap>0&&totals.cost_micro_usd+estCost>budgetCap){
      status='budget_limit_reached';
      stopReason='cost_budget_limit';
      break;
    }

    const beforeExt=parseJson(doc.extraction);
    const beforeSummary=summarizeExtraction(beforeExt);
    const metadata=parseJson(doc.metadata);
    const beforeSha=doc.fingerprint;
    attemptsByDoc[doc.id]=priorAttempts+1;

    let nextExt;
    try{
      nextExt=await extract(Buffer.from(doc.content),doc.mime_type,metadata);
    }catch{
      totals.failed_extraction++;
      cursor=doc.id;
      batchItems.push({document_id:doc.id,outcome:'failed_extraction',attempts:attemptsByDoc[doc.id]});
      audit(db,'document_reprocess_item',{run_id:activeRunId,document_id:doc.id,dry_run:dryRun,outcome:'failed_extraction'});
      continue;
    }
    // Verify original remained untouched and document was not registered concurrently.
    const fresh=db.prepare('SELECT id,status,invoice_id,fingerprint,content FROM documents WHERE id=?').get(doc.id);
    if(!fresh||fresh.invoice_id||fresh.status!=='needs_review'||fresh.fingerprint!==beforeSha||!intactOriginal(fresh)){
      totals.skipped_duplicate++;
      cursor=doc.id;
      batchItems.push({document_id:doc.id,outcome:'skipped_changed_or_registered'});
      continue;
    }
    const values=Object.fromEntries(fieldNames.map(k=>[k,nextExt.fields?.[k]?.value??null]));
    const verifiedLookup=lookupVerifiedCounterparty(db,values);
    if(verifiedLookup.exactOrgMatches.length){
      const distinctParties=[...new Set(verifiedLookup.exactOrgMatches.map(i=>i.party))];
      const distinctBg=[...new Set(verifiedLookup.exactOrgMatches.map(i=>i.bankgiro).filter(Boolean))];
      if(distinctParties.length===1){
        nextExt.verified_counterparty={
          matched:verifiedLookup.trusted.length>0,
          match_basis:verifiedLookup.trusted.length>0?'exact_verified_org_and_party':'exact_verified_organization_number',
          party:distinctParties[0],
          organization_number:verifiedLookup.exactOrgMatches[0].organization_number,
          bankgiro:distinctBg.length===1?distinctBg[0]:null,
          bankgiro_matches:distinctBg.length===1&&!!values.bankgiro&&distinctBg[0]===values.bankgiro,
        };
      }
    }
    nextExt.processing={...(nextExt.processing||{}),sha256:beforeSha,reprocessed_run_id:activeRunId};
    const afterSummary=summarizeExtraction(nextExt);
    const reclassified=afterSummary.exclude_from_invoice_queue&&!beforeSummary.exclude_from_invoice_queue;
    const improved=!reclassified&&afterSummary.missing_fields.length<beforeSummary.missing_fields.length;
    const cpMatched=afterSummary.verified_counterparty_matched;

    if(!dryRun){
      // Never auto-register or alter original content; only persist refreshed interpretation on needs_review row.
      db.prepare("UPDATE documents SET extraction=? WHERE id=? AND status='needs_review' AND invoice_id IS NULL AND fingerprint=?").run(JSON.stringify(nextExt),doc.id,beforeSha);
    }

    processedKeys.add(itemKey);
    totals.processed++;
    totals.cost_micro_usd+=estCost;
    if(improved)totals.improved++;
    if(reclassified)totals.reclassified_non_invoice++;
    if(cpMatched)totals.counterparty_matched++;
    if(!improved&&!reclassified&&!cpMatched)totals.unchanged++;
    cursor=doc.id;

    const itemReport={document_id:doc.id,outcome:reclassified?'reclassified_non_invoice':improved?'improved':'unchanged',before:beforeSummary,after:afterSummary,original_sha256:beforeSha,applied:!dryRun};
    batchItems.push(itemReport);
    audit(db,'document_reprocess_item',{run_id:activeRunId,dry_run:dryRun,...itemReport});
  }

  const remaining=db.prepare("SELECT COUNT(*) n FROM documents WHERE status='needs_review' AND invoice_id IS NULL AND id>?").get(cursor).n;
  if(status==='paused'&&stopReason==='batch_complete'&&remaining===0){status='completed';stopReason='end_of_queue';}

  const checkpoint={
    run_id:activeRunId,
    dry_run:dryRun,
    status,
    stop_reason:stopReason,
    started_at:startedAt,
    updated_at:new Date().toISOString(),
    batch_size:limit,
    max_attempts:retryCap,
    max_cost_micro_usd:budgetCap,
    checkpoint_cursor:cursor,
    remaining_candidates:Number(remaining),
    totals,
    processed_keys:[...processedKeys].slice(-5000),
    attempts_by_doc:attemptsByDoc,
  };
  audit(db,'document_reprocess_checkpoint',checkpoint);
  return {...checkpoint,batch_items:batchItems};
}
