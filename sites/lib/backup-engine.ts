// Owner-scoped, resumable encrypted snapshots. No payments or live restore writes.
import {bankApiReceiptState} from './bank-api-original.js';
import {assertCompanyBoundary,type CompanyDataBoundary} from './company-contract.js';
type Database={prepare:(sql:string)=>any;batch:(statements:any[])=>Promise<any[]>};
type Bucket={get:(key:string)=>Promise<any>;put:(key:string,value:Uint8Array,options?:any)=>Promise<any>};
type Row=Record<string,any>;
const LEGACY_BACKUP_TABLES=['workspaces','audit_events','documents','bank_applications','bank_connections','bank_sync_runs','gmail_connections','customer_contacts','customer_messages','reconciliation_findings','customer_deliveries','gmail_sources','gmail_runs','document_automation','document_jobs','document_extractions','invoice_counterparties','document_registrations','payment_control_runs','payment_control_requests'];
const BANKGIRO_BACKUP_TABLES=[...LEGACY_BACKUP_TABLES,'bankgiro_ingest_sources','bankgiro_ingest_jobs'];
const CONSENT_BACKUP_TABLES=[...BANKGIRO_BACKUP_TABLES,'saas_bank_state'];
const COORDINATOR_BACKUP_TABLES=[...BANKGIRO_BACKUP_TABLES,'saas_bank_state','company_bank_sync_scopes','company_bank_sync_jobs','company_bank_sync_requests','company_bank_sync_receipts'];
export const BACKUP_TABLES=[...COORDINATOR_BACKUP_TABLES,'document_reprocess_runs','document_reprocess_items'];
/** Exact historical schema sets only. Never fill a partially missing snapshot
 * with invented empty tables; old authenticated snapshots keep their own census. */
export function backupTableSet(names:unknown):string[]{
 if(!Array.isArray(names)||new Set(names).size!==names.length)throw Error('backup_snapshot_invalid');
 const supported=[LEGACY_BACKUP_TABLES,BANKGIRO_BACKUP_TABLES,CONSENT_BACKUP_TABLES,COORDINATOR_BACKUP_TABLES,BACKUP_TABLES].find(set=>set.length===names.length&&names.every(name=>typeof name==='string'&&set.includes(name)));
 if(!supported)throw Error('backup_snapshot_invalid');return supported;
}
const encoder=new TextEncoder(),magic=encoder.encode('MGBK0001');
const hash=async(bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as BufferSource))).map(b=>b.toString(16).padStart(2,'0')).join('');
const clock=()=>new Date().toISOString();
const scope=(owner:string,id:string,name:string)=>encoder.encode(JSON.stringify(['MG-Sites-backup-1',owner,id,name]));
function baseKey(key:string){if(!/^[a-f0-9]{64}$/i.test(key))throw Error('backup_key_unavailable');return Uint8Array.from(key.match(/../g)!,s=>parseInt(s,16));}
async function encryptionKey(key:string,salt:Uint8Array){const input=await crypto.subtle.importKey('raw',baseKey(key),'HKDF',false,['deriveKey']);return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:salt as BufferSource,info:encoder.encode('MG Sites encrypted backup v1')},input,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
export async function sealBackup(bytes:Uint8Array,key:string,owner:string,id:string,name:string){const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),derived=await encryptionKey(key,salt);const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:scope(owner,id,name)},derived,bytes as BufferSource));const out=new Uint8Array(36+cipher.length);out.set(magic);out.set(salt,8);out.set(iv,24);out.set(cipher,36);return out;}
export async function unsealBackup(bytes:Uint8Array,key:string,owner:string,id:string,name:string){if(bytes.length<52||!magic.every((b,n)=>bytes[n]===b))throw Error('backup_format_invalid');return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(24,36),additionalData:scope(owner,id,name)},await encryptionKey(key,bytes.slice(8,24)),bytes.slice(36)));}
type ApiEvidence={version:'retained-api-receipts-v1';scope:'retained_json_checksums';records_checked:number;records_without_receipt:number};
function snapshotApiEvidence(tables:{name:string;rows:Row[]}[]):ApiEvidence{
 const evidence:ApiEvidence={version:'retained-api-receipts-v1',scope:'retained_json_checksums',records_checked:0,records_without_receipt:0};
 const inspect=(record:Row)=>{const status=bankApiReceiptState(record);if(status==='invalid')throw Error('backup_api_original_invalid');if(status==='checked')evidence.records_checked++;if(status==='without_receipt')evidence.records_without_receipt++;};
 const conflicts=(rows:any)=>{if(rows===undefined)return;if(!Array.isArray(rows))throw Error('backup_api_evidence_invalid');for(const conflict of rows){if(!conflict?.incoming||typeof conflict.incoming!=='object')throw Error('backup_api_evidence_invalid');inspect(conflict.incoming);}};
 for(const row of tables.find(table=>table.name==='workspaces')!.rows){const state=JSON.parse(row.payload);for(const transaction of state.transactions){inspect(transaction);conflicts(transaction.bankEvidenceConflicts);}}
 // Large rejected imports may retain their originals only in the audit row.
 for(const row of tables.find(table=>table.name==='audit_events')!.rows.filter(row=>row.action==='bank.import_rejected'||row.action==='bank.sync_rejected')){
  let detail;try{detail=JSON.parse(row.detail);}catch{throw Error('backup_api_evidence_invalid');}
  if(detail?.retained_conflicts!==undefined){if(!Array.isArray(detail.retained_conflicts))throw Error('backup_api_evidence_invalid');for(const entry of detail.retained_conflicts)conflicts(entry?.conflicts);}
 }
 return evidence;
}
/** Company history is meaningful only within its immutable owner binding.
 * Check the complete retained linkage, including records no longer runnable. */
function snapshotCompanySync(tables:{name:string;rows:Row[]}[]){
 const rows=(name:string)=>tables.find(table=>table.name===name)?.rows||[];
 const scopes=rows('company_bank_sync_scopes'),jobs=rows('company_bank_sync_jobs'),requests=rows('company_bank_sync_requests'),receipts=rows('company_bank_sync_receipts');
 const fail=()=>{throw Error('backup_company_sync_invalid');};
 const text=(value:any,max=300)=>typeof value==='string'&&value.length>0&&value.length<=max&&value.trim()===value&&!/[\u0000-\u001f\u007f]/.test(value);
 const integer=(value:any)=>Number.isSafeInteger(value)&&value>=0;
 const hash=(value:any)=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
 const parse=(value:any)=>{if(typeof value!=='string')return fail();try{return JSON.parse(value);}catch{return fail();}};
 if(scopes.length>1)fail();
 const binding=scopes[0];
 if(binding){
  if(!text(binding.company_id)||!text(binding.evidence_id)||!integer(binding.revision)||binding.revision<1||!integer(binding.created_at))fail();
  if(binding.reference_policy!==null){
   const policy=parse(binding.reference_policy);
   if(!policy||Array.isArray(policy)||policy.companyId!==binding.company_id||policy.owner!==binding.owner||!integer(policy.revision)||policy.revision<1||!text(policy.companyName)||!text(policy.evidenceId)||!['invoice_number','ocr'].includes(policy.mode))fail();
  }
 }
 const identity=(row:Row)=>JSON.stringify([row.company_id,row.account_key]),byJob=new Map<string,Row>();
 for(const row of jobs){
  if(!binding||row.company_id!==binding.company_id||row.owner!==binding.owner||!text(row.account_key)||!text(row.provider)||!text(row.connection_id)||byJob.has(identity(row)))fail();
  if(!hash(row.authority_hash)||!hash(row.generation_hash)||!integer(row.authority_revision)||row.authority_revision<1||!integer(row.valid_until)||!integer(row.fence_version)||row.fence_version>=Number.MAX_SAFE_INTEGER)fail();
  if(![0,1].includes(row.revoked)||![0,1,2].includes(row.retry_blocked)||!['queued','running','success','partial','blocked','retry'].includes(row.status)||!['lease_until','lease_deadline','attempts','next_attempt_at'].every(key=>integer(row[key]))||typeof row.lease_token!=='string')fail();
  const coverage=parse(row.coverage);if(!coverage||typeof coverage!=='object'||Array.isArray(coverage)||coverage.paymentDataComplete!==false)fail();
  if(row.checkpoint!==null)parse(row.checkpoint);
  byJob.set(identity(row),row);
 }
 const requestIds=new Set();
 for(const row of requests){
  const job=byJob.get(identity(row));
  if(!job||row.owner!==job.owner||row.connection_id!==job.connection_id||row.provider!==job.provider||!text(row.id)||requestIds.has(row.id)||!integer(row.reserved_at))fail();
  requestIds.add(row.id);
 }
 const receiptIds=new Set(),receiptJobs=new Set();
 for(const row of receipts){
  const key=JSON.stringify([row.company_id,row.account_key,row.receipt_key]),job=byJob.get(identity(row));
  if(!job||row.owner!==job.owner||!text(row.receipt_key,1000)||receiptIds.has(key)||!hash(row.sha256)||!integer(row.committed_at))fail();
  parse(row.result);receiptIds.add(key);receiptJobs.add(identity(row));
 }
 // A checkpoint and its receipt are committed together by the coordinator.
 if(jobs.some(row=>row.checkpoint!==null&&!receiptJobs.has(identity(row))))fail();
}
function validApiEvidence(value:any):value is ApiEvidence{return !!value&&value.version==='retained-api-receipts-v1'&&value.scope==='retained_json_checksums'&&Object.keys(value).length===4&&['records_checked','records_without_receipt'].every(key=>Number.isSafeInteger(value[key])&&value[key]>=0&&value[key]<=1_000_000);}
function publicApiEvidence(serialized:unknown){try{const value=typeof serialized==='string'?JSON.parse(serialized):null;return validApiEvidence(value)?value:{scope:'unassessed'};}catch{return {scope:'unassessed'};}}
function snapshotDocumentReferences(tables:{name:string;rows:Row[]}[],files:Map<string,Row>){
 const rows=(name:string)=>tables.find(table=>table.name===name)!.rows;
 const reference=(id:any,sha256?:any)=>{
  // Manual invoices and older API-only imports have no file original. Rejected
  // Gmail attachment markers also deliberately retain an empty document ID.
  if(id===undefined||id===null||id==='')return;
  const file=typeof id==='string'?files.get(id):undefined;
  if(!file)throw Error('backup_document_reference_missing');
  if(sha256!==undefined&&sha256!==null&&sha256!==''&&(typeof sha256!=='string'||!/^[a-f0-9]{64}$/i.test(sha256)||sha256.toLowerCase()!==file.sha256.toLowerCase()))throw Error('backup_document_reference_hash_mismatch');
 };
 const requiredReference=(id:any,sha256?:any)=>{if(typeof id!=='string'||!id)throw Error('backup_document_reference_missing');reference(id,sha256);};
 const list=(value:any):Row[]=>{if(value===undefined)return [];if(!Array.isArray(value))throw Error('backup_snapshot_invalid');return value;};
 const fileProof=(value:any)=>{
  if(value===undefined||value===null)return;
  if(typeof value!=='object'||Array.isArray(value)||value.version!=='bank-file-original-v1'||typeof value.documentId!=='string'||!value.documentId||typeof value.sha256!=='string'||!/^[a-f0-9]{64}$/i.test(value.sha256))throw Error('backup_document_reference_invalid');
  reference(value.documentId,value.sha256);
 };
 const conflicts=(value:any)=>{for(const conflict of list(value))fileProof(conflict?.incoming?.bankFileProof);};
 for(const row of rows('workspaces')){
  const state=JSON.parse(row.payload);
  for(const invoice of state.invoices)reference(invoice.documentId);
  for(const record of list(state.imports))reference(record.documentId,record.hash);
  for(const transaction of state.transactions){fileProof(transaction.bankFileProof);if(transaction.bankDetails!==undefined&&transaction.bankDetails!==null)requiredReference(transaction.bankDetails.documentId);conflicts(transaction.bankEvidenceConflicts);}
  // Revoked links are retained evidence too. Their snapshot fields are hashes
  // of transaction state, not additional file checksums or embedded objects.
  for(const link of list(state.bankgiroLinks)){
   requiredReference(link.documentId);
   if(typeof link.sha256!=='string'||!/^[a-f0-9]{64}$/i.test(link.sha256))throw Error('backup_document_reference_invalid');
   reference(link.documentId,link.sha256);
  }
 }
 for(const name of ['gmail_sources','document_jobs','document_extractions','document_registrations'])for(const row of rows(name)){
  if(!(name==='gmail_sources'&&row.status==='rejected'&&row.document_id===''))requiredReference(row.document_id);
  const serialized=name==='document_extractions'?row.result:name==='gmail_sources'||name==='document_jobs'?row.extraction:undefined;
  if(serialized!==undefined&&serialized!==null&&serialized!==''){
   let extraction;try{extraction=JSON.parse(serialized);}catch{throw Error('backup_snapshot_invalid');}
   // This known receipt hashes the document bytes. Arbitrary fields in OCR
   // output or provider JSON are not document references.
   const receipt=extraction?.processing?.sha256;
   if(receipt!==undefined&&receipt!==null&&receipt!=='')requiredReference(row.document_id,receipt);
  }
 }
 for(const row of tables.find(table=>table.name==='document_reprocess_items')?.rows||[])requiredReference(row.document_id,row.sha256);
 for(const row of tables.find(table=>table.name==='bankgiro_ingest_jobs')?.rows||[]){
  if(['IMPORTED','REVIEW','DUPLICATE'].includes(row.status))requiredReference(row.document_id,row.sha256);
  else reference(row.document_id,row.sha256);
 }
 // The state route can reconcile after any accepted command. Only this
 // generated decision kind carries a file receipt; other payload keys are data.
 const commandAuditActions=new Set(['invoice.save','invoice.reconcile','invoice.void','credit.add','credit.undo','transactions.import','transaction.verify','transaction.ignore','transaction.unverify','transaction.unsplit','transaction.split','match.create','match.undo','settings.save','bankgiro.import']);
 const auditActions=new Set([...commandAuditActions,'bank.details','bank.import_rejected','bank.sync_rejected','gmail.invoice.review','gmail.invoice.automatic','automatic.reconciliation']);
 const bankgiroOriginal=(command:any)=>{requiredReference(command?.documentId);if(typeof command?.hash!=='string'||!/^[a-f0-9]{64}$/i.test(command.hash))throw Error('backup_document_reference_invalid');reference(command.documentId,command.hash);};
 for(const row of rows('audit_events').filter(row=>auditActions.has(row.action))){
  let detail;try{detail=JSON.parse(row.detail);}catch{throw Error(row.action==='bank.import_rejected'||row.action==='bank.sync_rejected'?'backup_api_evidence_invalid':'backup_snapshot_invalid');}
  // A refresh or invoice edit can replace the current attachment. These
  // producer-defined historical references still retain their original files.
  if(row.action==='bank.details')requiredReference(detail?.documentId);
  if(row.action==='invoice.save')reference(detail?.command?.invoice?.documentId);
  if(row.action==='transactions.import')reference(detail?.command?.documentId,detail?.command?.hash);
  if(row.action==='bankgiro.import')bankgiroOriginal(detail?.command);
  if(row.action==='gmail.invoice.review'||row.action==='gmail.invoice.automatic')requiredReference(detail?.invoice?.documentId,detail?.extraction?.processing?.sha256);
  if(row.action==='bank.import_rejected'){
   if(detail?.command?.type==='bankgiro.import')bankgiroOriginal(detail.command);
   else if(detail?.command?.type==='transactions.import')reference(detail.command.documentId,detail.command.hash);
  }
  if(row.action==='bank.import_rejected'||row.action==='bank.sync_rejected')for(const entry of list(detail?.retained_conflicts))conflicts(entry?.conflicts);
  if(commandAuditActions.has(row.action))for(const decision of list(detail?.automatic))if(decision?.kind==='specification_linked')requiredReference(decision.document_id,decision.document_hash);
  if(row.action==='automatic.reconciliation')for(const decision of list(detail?.decisions))if(decision?.kind==='specification_linked')requiredReference(decision.document_id,decision.document_hash);
 }
}
export function validateSnapshot(value:any,owner:string,expectedCompanyBoundary?:CompanyDataBoundary){
 if(value?.format!=='MG-Sites-backup-1'||value.owner!==owner||!Array.isArray(value.tables))throw Error('backup_snapshot_invalid');
 if(expectedCompanyBoundary!==undefined||value.companyBoundary!==undefined){
  const boundary=assertCompanyBoundary(value.companyBoundary,expectedCompanyBoundary);
  if(boundary.storageOwner!==owner)throw Error('backup_company_boundary_mismatch');
 }
 const tableSet=backupTableSet(value.tables.map((table:Row)=>table?.name));
 for(const table of value.tables){if(!BACKUP_TABLES.includes(table.name)||!Array.isArray(table.rows)||table.rows.some((r:Row)=>r.owner!==owner))throw Error('backup_owner_mismatch');}
 if(new Set(value.tables.map((t:Row)=>t.name)).size!==tableSet.length)throw Error('backup_snapshot_invalid');
 const workspace=value.tables.find((t:Row)=>t.name==='workspaces').rows;if(workspace.length>1)throw Error('backup_snapshot_invalid');
 for(const row of workspace){const state=JSON.parse(row.payload);if(!Array.isArray(state.invoices)||!Array.isArray(state.transactions)||!Array.isArray(state.allocations))throw Error('backup_snapshot_invalid');}
 const files=value.tables.find((t:Row)=>t.name==='documents').rows;
 if(files.some((f:Row)=>!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(f.id)||!Number.isSafeInteger(f.size)||f.size<0||f.size>15_000_000||!/^[a-f0-9]{64}$/i.test(f.sha256))||new Set(files.map((f:Row)=>f.id)).size!==files.length)throw Error('backup_document_invalid');
 snapshotDocumentReferences(value.tables,new Map(files.map((f:Row)=>[f.id,f])));
 snapshotCompanySync(value.tables);
 const apiEvidence=snapshotApiEvidence(value.tables);
 if(value.apiEvidence!==undefined&&(!validApiEvidence(value.apiEvidence)||value.apiEvidence.records_checked!==apiEvidence.records_checked||value.apiEvidence.records_without_receipt!==apiEvidence.records_without_receipt))throw Error('backup_api_evidence_invalid');
 return {...value,apiEvidence} as {format:string;owner:string;createdAt:string;companyBoundary?:CompanyDataBoundary;apiEvidence:ApiEvidence;tables:{name:string;rows:Row[]}[]};
}
function fileErrors(row:Row):Record<string,{phase:string;document_id:string;attempts:number;error:string}>{
 const value=JSON.parse(row.file_errors||'{}');
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('backup_checkpoint_invalid');
 return value;
}
function resumable(row:Row){
 if(row.state==='complete')return false;
 const errors=Object.values(fileErrors(row));
 return row.attempts<3||errors.length>0&&(Math.max(row.copy_scan_cursor||0,row.cursor)<row.total_docs||(row.cursor===row.total_docs&&Math.max(row.verification_scan_cursor||0,row.verification_cursor)<row.total_docs)||errors.some(e=>e.attempts<3));
}
export function publicBackup(row:Row|null){
 if(!row)return null;
 let failed:ReturnType<typeof fileErrors>={};try{failed=fileErrors(row);}catch{}
 const failures=Object.values(failed),verified=row.state==='complete'&&failures.length===0;
 return {id:row.id,day:row.day,status:row.state,files:row.total_docs,copied:row.cursor,bytes:row.bytes,created_at:row.created_at,verified_at:verified?row.finished_at:'',verified_files:row.verification_cursor||0,verified_bytes:row.verified_bytes||0,verification_started_at:row.verification_started_at||'',verification_scope:row.verification_started_at?'manifest_pass':verified?'copy_readback':'pending',api_evidence:publicApiEvidence(row.api_evidence),error:row.last_error||null,attempts:row.attempts,
  snapshot_policy:'frozen_at_start',snapshot_at:row.created_at,failed_files:failures,
  progress_percent:row.total_docs?Math.floor(100*(row.cursor+(row.verification_cursor||0))/(2*row.total_docs)):verified?100:0,
  next_action:verified?'next_snapshot':failures.some(e=>e.attempts>=3)?'repair_failed_files':row.state==='failed'?'retry':row.cursor<row.total_docs?'continue_copy':'continue_verification'};
}
export async function backupStatus(database:Database,owner:string){const latest=await database.prepare('SELECT * FROM backup_runs WHERE owner=? ORDER BY created_at DESC LIMIT 1').bind(owner).first();const complete=await database.prepare("SELECT * FROM backup_runs WHERE owner=? AND state='complete' ORDER BY finished_at DESC LIMIT 1").bind(owner).first();return{latest:publicBackup(latest),last_verified:publicBackup(complete)};}
async function readSnapshot(bucket:Bucket,row:Row,key:string,owner:string,companyBoundary?:CompanyDataBoundary){const object=await bucket.get(row.snapshot_key);if(!object)throw Error('backup_snapshot_missing');const bytes=await unsealBackup(new Uint8Array(await object.arrayBuffer()),key,owner,row.id,'snapshot');if(await hash(bytes)!==row.snapshot_hash)throw Error('backup_snapshot_hash');return validateSnapshot(JSON.parse(new TextDecoder().decode(bytes)),owner,companyBoundary);}
export async function backupStep(database:Database,bucket:Bucket,owner:string,key:string,at=new Date(),limit=5,options:{companyBoundary?:CompanyDataBoundary,maxStepBytes?:number,maxStepMs?:number,retryFailedFiles?:boolean}={}){
 const companyBoundary=options.companyBoundary===undefined?undefined:assertCompanyBoundary(options.companyBoundary);
 if(companyBoundary&&companyBoundary.storageOwner!==owner)throw Error('backup_company_boundary_mismatch');
 baseKey(key);const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit'}).format(at),createdAt=at.toISOString();
 // Resume the newest unfinished snapshot, irrespective of the Stockholm date.
 // The conditional insert is atomic: two callers across midnight cannot create
 // competing snapshots after both observed an empty queue. Older legacy runs
 // remain retained; the newest resumable one is drained first.
 const retry=options.retryFailedFiles===true;
 const eligible=retry?"(attempts<3 OR file_errors<>'{}' OR state='failed')":"(attempts<3 OR file_errors<>'{}')";
 const activeSql="SELECT * FROM backup_runs WHERE owner=? AND state<>'complete' AND "+eligible+" ORDER BY created_at DESC LIMIT 1";
 const active=await database.prepare(activeSql).bind(owner).first();
 if(!active)await database.prepare("INSERT OR IGNORE INTO backup_runs(id,owner,day,state,created_at,updated_at) SELECT ?,?,?,'preparing',?,? WHERE NOT EXISTS(SELECT 1 FROM backup_runs WHERE owner=? AND state<>'complete' AND (attempts<3 OR file_errors<>'{}'))").bind(crypto.randomUUID(),owner,day,createdAt,createdAt,owner).run();
 let row=await database.prepare('SELECT * FROM backup_runs WHERE owner=? AND day=?').bind(owner,active?.day||day).first();
 if(!row)row=await database.prepare(activeSql).bind(owner).first();
 if(!row)throw Error('backup_unavailable');if(!resumable(row)&&!retry){if(companyBoundary&&row.snapshot_key)await readSnapshot(bucket,row,key,owner,companyBoundary);return publicBackup(row);}
 const lease=crypto.randomUUID(),until=new Date(Date.now()+180_000).toISOString();
 const locked=await database.prepare("UPDATE backup_runs SET attempts=attempts+CASE WHEN lease<>'' THEN 1 ELSE 0 END,verification_cursor=CASE WHEN lease<>'' OR (state='failed' AND file_errors='{}') THEN 0 ELSE verification_cursor END,verification_scan_cursor=CASE WHEN lease<>'' OR (state='failed' AND file_errors='{}') THEN 0 ELSE verification_scan_cursor END,verified_bytes=CASE WHEN lease<>'' OR (state='failed' AND file_errors='{}') THEN 0 ELSE verified_bytes END,verification_started_at=CASE WHEN lease<>'' OR (state='failed' AND file_errors='{}') THEN '' ELSE verification_started_at END,lease=?,lease_until=?,updated_at=? WHERE owner=? AND id=? AND state<>'complete' AND "+eligible+" AND (lease='' OR lease_until<?)").bind(lease,until,clock(),owner,row.id,clock()).run();
 if(locked.meta.changes!==1){const current=await database.prepare('SELECT * FROM backup_runs WHERE owner=? AND id=?').bind(owner,row.id).first();if(companyBoundary&&current?.snapshot_key)await readSnapshot(bucket,current,key,owner,companyBoundary);return{...publicBackup(current),...(current?.state!=='complete'&&current?.attempts<3?{busy:true}:{})};}
 // A previous worker may have checkpointed or finished after our first read.
 // Only state read under the newly acquired lease can drive this step.
 row=await database.prepare('SELECT * FROM backup_runs WHERE owner=? AND id=? AND lease=?').bind(owner,row.id,lease).first();
 if(!row)throw Error('backup_lease_lost');
 if(retry&&row.state!=='complete'){
  const errors=fileErrors(row);for(const error of Object.values(errors))error.attempts=0;
  await database.prepare("UPDATE backup_runs SET attempts=0,file_errors=?,verification_cursor=0,verification_scan_cursor=0,verified_bytes=0,verification_started_at='',state=?,updated_at=? WHERE owner=? AND id=? AND lease=?").bind(JSON.stringify(errors),row.cursor<row.total_docs?'running':'verifying',clock(),owner,row.id,lease).run();
  row=await database.prepare('SELECT * FROM backup_runs WHERE owner=? AND id=? AND lease=?').bind(owner,row.id,lease).first();
 }
 if(!resumable(row)){await database.prepare("UPDATE backup_runs SET state='failed',last_error=CASE WHEN file_errors='{}' THEN 'backup_interrupted' ELSE last_error END,lease='',lease_until='',updated_at=? WHERE owner=? AND id=? AND lease=?").bind(clock(),owner,row.id,lease).run();return publicBackup(await database.prepare('SELECT * FROM backup_runs WHERE owner=? AND id=?').bind(owner,row.id).first());}
 // An expired worker must not overwrite a newer worker's snapshot object.
 // Existing snapshots retain their original paths for backward compatibility.
 const prefix=row.snapshot_key?row.snapshot_key.slice(0,row.snapshot_key.lastIndexOf('/')):`backups/${encodeURIComponent(owner)}/${row.day}/${row.id}/${lease}`;
 const deadline=performance.now()+Math.max(1,Math.min(120_000,options.maxStepMs??20_000));
 async function checkpoint(assignments:string,...values:any[]){const saved=await database.prepare(`UPDATE backup_runs SET ${assignments} WHERE owner=? AND id=? AND lease=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')`).bind(...values,owner,row!.id,lease).run();if(saved.meta.changes!==1)throw Error('backup_lease_lost');}
 async function renew(){await checkpoint('lease_until=?',new Date(Date.now()+180_000).toISOString());}
 async function verifyCopy(file:Row){
  const copy=await bucket.get(prefix+'/'+file.id+'.bin');if(!copy)throw Error('backup_copy_missing');
  let restored:Uint8Array;
  try{restored=await unsealBackup(new Uint8Array(await copy.arrayBuffer()),key,owner,row!.id,'document:'+file.id);}catch{throw Error('backup_copy_invalid');}
  if(restored.length!==file.size||await hash(restored)!==file.sha256)throw Error('backup_copy_hash_mismatch');
 }
 try{
  await renew();
  if(!row.snapshot_key){
   // One D1 batch provides a consistent database snapshot across all durable owner tables.
   const results=await database.batch(BACKUP_TABLES.map(name=>database.prepare(`SELECT * FROM ${name} WHERE owner=? LIMIT 5001`).bind(owner)));
   if(results.some(result=>!Array.isArray(result.results)||result.results.length>5000))throw Error('backup_snapshot_too_large');
   const snapshot=validateSnapshot({format:'MG-Sites-backup-1',owner,createdAt,...(companyBoundary?{companyBoundary}:{}),tables:BACKUP_TABLES.map((name,n)=>({name,rows:name==='documents'?results[n].results.sort((a:Row,b:Row)=>a.id.localeCompare(b.id)):results[n].results}))},owner,companyBoundary),plain=encoder.encode(JSON.stringify(snapshot));
   if(plain.length>12_000_000)throw Error('backup_snapshot_too_large');
   const snapshotKey=prefix+'/snapshot.bin',snapshotHash=await hash(plain);await bucket.put(snapshotKey,await sealBackup(plain,key,owner,row.id,'snapshot'),{httpMetadata:{contentType:'application/octet-stream'}});
   const total=snapshot.tables.find(t=>t.name==='documents')!.rows.length;
   await renew();
   await checkpoint("snapshot_key=?,snapshot_hash=?,total_docs=?,state='running',last_error='',updated_at=?",snapshotKey,snapshotHash,total,clock());
   row={...row,snapshot_key:snapshotKey,snapshot_hash:snapshotHash,total_docs:total,state:'running'};
  }
  const snapshot=await readSnapshot(bucket,row,key,owner,companyBoundary),files=snapshot.tables.find(t=>t.name==='documents')!.rows;
  const apiEvidence=JSON.stringify(snapshot.apiEvidence);
  if(row.api_evidence&&row.api_evidence!==apiEvidence)throw Error('backup_api_evidence_invalid');
  if(!row.api_evidence){await checkpoint('api_evidence=?',apiEvidence);row.api_evidence=apiEvidence;}
  const errors=fileErrors(row);
  // Abandoned verification passes restart from zero. Copy checkpoints remain
  // durable, and every authenticated object is checked again before completion.
  if(!row.verification_started_at)for(const [index,error] of Object.entries(errors))if(error.phase==='verify')delete errors[index];
  row.copy_scan_cursor=Math.max(row.copy_scan_cursor||0,row.cursor);
  row.verification_scan_cursor=Math.max(row.verification_scan_cursor||0,row.verification_cursor);
  for(const [index,error] of Object.entries(errors)){
   const n=Number(index),scan=error.phase==='copy'?row.copy_scan_cursor:row.verification_scan_cursor;
   if(!/^(0|[1-9][0-9]*)$/.test(index)||!Number.isSafeInteger(n)||n>=scan||!files[n]||error.document_id!==files[n].id||!['copy','verify'].includes(error.phase)||!Number.isInteger(error.attempts)||error.attempts<0||error.attempts>3||!/^backup_[a-z_]+$/.test(error.error))throw Error('backup_checkpoint_invalid');
  }
  const pending=(phase:string)=>Object.entries(errors).filter(([,e])=>e.phase===phase);
  const bytesThrough=(scan:number,phase:string)=>files.slice(0,scan).reduce((total,file,n)=>total+(errors[n]?.phase===phase?0:file.size),0);
  const validCursor=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=files.length;
  if(![row.cursor,row.copy_scan_cursor,row.verification_cursor,row.verification_scan_cursor].every(validCursor)||row.total_docs!==files.length||row.cursor!==row.copy_scan_cursor-pending('copy').length||row.bytes!==bytesThrough(row.copy_scan_cursor,'copy')||row.verification_cursor!==row.verification_scan_cursor-pending('verify').length||row.verified_bytes!==bytesThrough(row.verification_scan_cursor,'verify')||(row.verification_cursor>0&&(!row.verification_started_at||row.cursor!==files.length)))throw Error('backup_checkpoint_invalid');
  const stepLimit=Number.isInteger(limit)?Math.max(1,Math.min(50,limit)):5;
  const maxStepBytes=Number.isSafeInteger(options.maxStepBytes)&&options.maxStepBytes!>0?options.maxStepBytes!:20_000_000;
  const copying=row.cursor<files.length,phase=copying?'copy':'verify';
  if(!copying&&!row.verification_started_at){row.verification_started_at=clock();await checkpoint("verification_started_at=?,state='verifying',last_error='',updated_at=?",row.verification_started_at,clock());}
  const scan=copying?row.copy_scan_cursor:row.verification_scan_cursor;
  // Visit the rest of the frozen manifest before retrying individual failures.
  // A bad original cannot prevent intact later files from being protected.
  const indexes=scan<files.length?Array.from({length:Math.min(stepLimit,files.length-scan)},(_,n)=>scan+n):pending(phase).filter(([,e])=>e.attempts<3).slice(0,stepLimit).map(([n])=>Number(n));
  let stepBytes=0,failedThisStep=false;
  for(const index of indexes){
   const file=files[index];
   if(performance.now()>=deadline||stepBytes+file.size>maxStepBytes){
    if(file.size>maxStepBytes&&stepBytes===0)throw Error('backup_step_budget_too_small');
    break;
   }
   await renew();
   try{
    if(copying){
     const source=await bucket.get(`${owner}/${file.id}`);if(!source)throw Error('backup_original_missing');
     const bytes=new Uint8Array(await source.arrayBuffer());if(bytes.length!==file.size||await hash(bytes)!==file.sha256)throw Error('backup_original_hash_mismatch');
     const path=prefix+'/'+file.id+'.bin';
     await bucket.put(path,await sealBackup(bytes,key,owner,row.id,'document:'+file.id),{httpMetadata:{contentType:'application/octet-stream'},onlyIf:new Headers({'If-None-Match':'*'})});
    }
    await verifyCopy(file);
    delete errors[index];
    if(copying){row.cursor++;row.bytes+=file.size;}else{row.verification_cursor++;row.verified_bytes+=file.size;}
   }catch(error){
    const code=error instanceof Error&&/^backup_[a-z_]+$/.test(error.message)?error.message:'backup_file_failed';
    // Transport interruptions abort this pass. Verification always restarts a
    // failed pass so an earlier object lost during the interruption is caught.
    if(!copying||code==='backup_lease_lost'||code==='backup_file_failed')throw error;
    errors[index]={phase,document_id:file.id,attempts:Math.min(3,(errors[index]?.attempts||0)+1),error:code};
    failedThisStep=true;
   }
   stepBytes+=file.size;
   if(copying)row.copy_scan_cursor=Math.max(row.copy_scan_cursor,index+1);else row.verification_scan_cursor=Math.max(row.verification_scan_cursor,index+1);
   // One fenced checkpoint records the file result and the exact counters.
   await checkpoint('cursor=?,bytes=?,copy_scan_cursor=?,verification_cursor=?,verified_bytes=?,verification_scan_cursor=?,file_errors=?,state=?,updated_at=?',row.cursor,row.bytes,row.copy_scan_cursor,row.verification_cursor,row.verified_bytes,row.verification_scan_cursor,JSON.stringify(errors),copying?'running':'verifying',clock());
  }
  const failures=Object.values(errors),complete=!copying&&failures.length===0&&row.verification_cursor===files.length&&row.verified_bytes===files.reduce((sum,file)=>sum+file.size,0);
  await renew();
  await checkpoint('state=?,finished_at=?,last_error=?,lease=?,lease_until=?,attempts=?,file_errors=?,updated_at=?',failures.length?'failed':complete?'complete':row.cursor===files.length?'verifying':'running',complete?clock():'',failures[0]?.error||'','','',row.attempts+(failedThisStep?1:0),JSON.stringify(errors),clock());
  return publicBackup(await database.prepare('SELECT * FROM backup_runs WHERE owner=? AND id=?').bind(owner,row.id).first());
 }catch(error){
  const code=error instanceof Error&&/^backup_[a-z_]+$/.test(error.message)?error.message:'backup_failed';
  await database.prepare("UPDATE backup_runs SET state='failed',attempts=attempts+1,last_error=?,lease='',lease_until='',updated_at=? WHERE owner=? AND id=? AND lease=?").bind(code,clock(),owner,row.id,lease).run();
  return publicBackup(await database.prepare('SELECT * FROM backup_runs WHERE owner=? AND id=?').bind(owner,row.id).first());
 }
}
