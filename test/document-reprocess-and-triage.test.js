import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDatabase,storeDocument,getSettings,saveSettings,listInvoices} from '../src/db.js';
import {classifyDocument} from '../src/document-triage.js';
import {interpretInvoice} from '../src/invoice-extraction.js';
import {analyzeDocument,approveDocument} from '../src/invoice-review.js';
import {runControlledReprocessBatch,pauseReprocessRun,getReprocessRunStatus} from '../src/document-reprocess.js';
import {enrichInvoiceForReview} from '../sites/lib/openai-invoices/integration.js';

const baseInvoice=`FAKTURA
Leverantör: Nordisk Verkstad AB
Organisationsnummer: 556016-0680
Fakturanummer: 001001
Fakturadatum: 2026-10-01
Förfallodatum: 2026-10-31
Netto: 2 000,00 SEK
Moms 25%: 500,00 SEK
Att betala: 2 500,00 SEK
OCR: 000018
Bankgiro: 123-4567`;

test('document triage excludes order confirmations, payment confirmations, reminders, delivery notes and quotes while preserving real invoices',()=>{
  for(const [cat,text] of [
    ['order_confirmation','ORDERBEKRÄFTELSE\nOrdernummer: ORD-123\nLeverantör: Test AB\nTotalt: 1 250,00 SEK'],
    ['payment_confirmation','BETALNINGSBELKRÄFTELSE\nBetalningsbekräftelse\nAvser fakturanummer: 001001\nBelopp betalt: 2 500,00 SEK'],
    ['reminder','BETALNINGSPÅMINNELSE\nPåminnelse avser fakturanummer: 001001\nPåminnelseavgift: 60,00 SEK\nAtt betala: 2 560,00 SEK'],
    ['delivery_note','FÖLJESEDEL\nLeveransnummer: LEV-44\nArtikel A 2 st'],
    ['quote','OFFERT\nOffertnummer: OFF-99\nGiltig 30 dagar\nSumma: 5 000,00 SEK'],
  ]){
    const c=classifyDocument({text});
    assert.equal(c.category,cat,cat);
    assert.equal(c.exclude_from_invoice_queue,true,cat);
  }
  // A real invoice mentioning an order confirmation in prose must NOT be excluded!
  const realInv=baseInvoice+'\nAvser orderbekräftelse ORD-123 och följesedel LEV-44.';
  const ext=interpretInvoice(realInv,{direction:'supplier',direction_confident:true,method:'pdf'});
  assert.equal(ext.classification.category,'invoice');
  assert.equal(ext.classification.exclude_from_invoice_queue,false);
  assert.equal(ext.level,'green');
});

test('OpenAI hybrid enrichment skips excluded non-invoices without touching originals or budget',async()=>{
  const nonInv=interpretInvoice('ORDERBEKRÄFTELSE\nOrdernummer: ORD-99\nSumma: 1 000,00 SEK',{direction:'supplier',direction_confident:true,method:'pdf'});
  assert.equal(nonInv.classification.exclude_from_invoice_queue,true);
  let loaded=0;
  const env={
    OPENAI_ENABLED:'true',OPENAI_API_KEY:'sk-synthetic-test-key',OPENAI_MODEL:'gpt-6-luna',
    OPENAI_INVOICES_PRIVACY_APPROVED:'true',OPENAI_INVOICES_SECURITY_APPROVED:'true',OPENAI_INVOICES_COST_APPROVED:'true',
    OPENAI_INVOICES_APPROVAL_ID:'APR-2026-12-14',OPENAI_INVOICES_ALLOWED_OWNERS:'["owner-1"]',
    OPENAI_INVOICES_COMPANY_ORGANIZATIONS:'{"owner-1":"556016-0680"}',
  };
  const res=await enrichInvoiceForReview({
    baseline:nonInv,owner:'owner-1',documentId:'doc-ord',sha256:'a'.repeat(64),mime:'application/pdf',environment:env,
    store:{load:async()=>{loaded++;return null;},reserve:async()=>{loaded++;return {status:'reserved'};},record:async()=>true},
    loadOriginal:async()=>{loaded++;return {bytes:new Uint8Array([1]),pageCount:1};},
    adapter:async()=>{loaded++;return {status:'fallback'};},
  });
  assert.equal(loaded,0);
  assert.equal(res.ai.status,'skipped');
  assert.equal(res.ai.code,'NON_INVOICE_EXCLUDED');
});

test('verified counterparty reuse matches exact org number + legal suffix variation, never guesses by similar name',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'mg-reprocess-cp-')),db=openDatabase(join(dir,'test.sqlite'));
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const seedBytes=Buffer.from('%PDF-1.4 seed');
  const seed=storeDocument(db,{name:'seed.pdf',mime_type:'application/pdf',bytes:seedBytes,metadata:{direction:'supplier',direction_confident:true}});
  await analyzeDocument(db,seed.id,{extract:async()=>interpretInvoice(baseInvoice,{direction:'supplier',direction_confident:true,method:'pdf'})});
  approveDocument(db,seed.id,{confirm:true});
  saveSettings(db,{...getSettings(db),auto_register_known:true});

  // Same exact orgnr + Aktiebolag suffix variation + same bankgiro -> reuses verified counterparty!
  const variantText=baseInvoice.replace('001001','001002').replace('Nordisk Verkstad AB','Nordisk Verkstad Aktiebolag');
  const d2=storeDocument(db,{name:'inv2.pdf',mime_type:'application/pdf',bytes:Buffer.from('%PDF-1.4 v2'),metadata:{direction:'supplier',direction_confident:true}});
  const r2=await analyzeDocument(db,d2.id,{extract:async()=>interpretInvoice(variantText,{direction:'supplier',direction_confident:true,method:'pdf'})});
  assert.equal(r2.level,'green');
  assert.equal(r2.verified_counterparty.matched,true);
  assert.equal(listInvoices(db).length,2);

  // Similar name with DIFFERENT / MISSING orgnr must NEVER reuse verified counterparty!
  const similarNameNoOrg=baseInvoice.replace('001001','001003').replace('Organisationsnummer: 556016-0680\n','');
  const d3=storeDocument(db,{name:'inv3.pdf',mime_type:'application/pdf',bytes:Buffer.from('%PDF-1.4 v3'),metadata:{direction:'supplier',direction_confident:true}});
  const r3=await analyzeDocument(db,d3.id,{extract:async()=>interpretInvoice(similarNameNoOrg,{direction:'supplier',direction_confident:true,method:'pdf'})});
  assert.notEqual(r3.level,'green');
  assert.equal(r3.verified_counterparty,undefined);
  assert.equal(listInvoices(db).length,2);
});

test('controlled batch reprocessing supports dry-run, small batches, checkpoints, pause/resume, budget caps, integrity check and preserves originals',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'mg-reprocess-batch-')),db=openDatabase(join(dir,'test.sqlite'));
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const docs=[];
  for(let i=0;i<5;i++){
    const tag=`synthetic-doc-${i}`;
    const bytes=Buffer.from(`%PDF-1.4 ${tag}`);
    const d=storeDocument(db,{name:`doc-${i}.pdf`,mime_type:'application/pdf',bytes,metadata:{direction:'supplier',direction_confident:true}});
    const stored=db.prepare('SELECT fingerprint FROM documents WHERE id=?').get(d.id);
    // Seed old weak extraction missing fields.
    db.prepare('UPDATE documents SET extraction=? WHERE id=?').run(JSON.stringify(interpretInvoice('Faktura\nNetto: 1 000,00 SEK',{direction:'supplier',direction_confident:true,method:'ocr',ocrConfidence:70})),d.id);
    docs.push({id:d.id,tag,bytes,sha:stored.fingerprint});
  }
  docs.sort((a,b)=>a.id.localeCompare(b.id));
  const extractor=async(buf)=>{
    const s=buf.toString('utf8');
    if(s.includes(docs[2].tag))return interpretInvoice('ORDERBEKRÄFTELSE\nOrdernummer: ORD-2\nSumma: 500,00 SEK',{direction:'supplier',direction_confident:true,method:'pdf'});
    const idx=docs.findIndex(d=>s.includes(d.tag));
    return interpretInvoice(baseInvoice.replace('001001',`00200${idx}`),{direction:'supplier',direction_confident:true,method:'pdf'});
  };

  // 1. Dry-run batch of 2 -> zero DB mutations on documents!
  const beforeExtractions=docs.map(d=>db.prepare('SELECT extraction,fingerprint,content FROM documents WHERE id=?').get(d.id));
  const dry1=await runControlledReprocessBatch(db,{dryRun:true,batchSize:2,extract:extractor});
  assert.equal(dry1.dry_run,true);
  assert.equal(dry1.status,'paused');
  assert.equal(dry1.totals.processed,2);
  assert.equal(dry1.totals.improved,2);
  assert.equal(dry1.remaining_candidates,3);
  for(let i=0;i<docs.length;i++){
    const after=db.prepare('SELECT extraction,fingerprint,content FROM documents WHERE id=?').get(docs[i].id);
    assert.equal(after.extraction,beforeExtractions[i].extraction);
    assert.deepEqual(Buffer.from(after.content),docs[i].bytes);
  }

  // 2. Resume dry-run from checkpoint -> processes next 2 (including reclassified order confirmation!)
  const dry2=await runControlledReprocessBatch(db,{runId:dry1.run_id,dryRun:true,batchSize:2,extract:extractor});
  assert.equal(dry2.totals.processed,4);
  assert.equal(dry2.totals.reclassified_non_invoice,1);
  assert.equal(dry2.remaining_candidates,1);

  // 3. Explicit pause + resume to completion
  const paused=pauseReprocessRun(db,dry1.run_id,'operator_check');
  assert.equal(paused.status,'paused');
  assert.equal(getReprocessRunStatus(db,dry1.run_id).pause_reason,'operator_check');
  const dry3=await runControlledReprocessBatch(db,{runId:dry1.run_id,dryRun:true,batchSize:2,extract:extractor});
  assert.equal(dry3.status,'completed');
  assert.equal(dry3.totals.processed,5);
  assert.equal(dry3.remaining_candidates,0);

  // 4. Cost limit stops batch cleanly before exceeding budget
  const budgeted=await runControlledReprocessBatch(db,{dryRun:true,batchSize:5,maxCostMicroUsd:250,estimateItemCostMicroUsd:()=>100,extract:extractor});
  assert.equal(budgeted.status,'budget_limit_reached');
  assert.equal(budgeted.totals.processed,2);
  assert.equal(budgeted.totals.cost_micro_usd,200);

  // 5. Apply mode requires confirm=true, respects integrity check and never modifies original bytes
  await assert.rejects(()=>runControlledReprocessBatch(db,{dryRun:false,confirm:false,batchSize:2,extract:extractor}),/Bekräftelse/);
  // Tamper one document's stored content to verify integrity protection
  db.prepare('UPDATE documents SET content=? WHERE id=?').run(Buffer.from('CORRUPTED'),docs[4].id);
  const applied=await runControlledReprocessBatch(db,{dryRun:false,confirm:true,batchSize:10,extract:extractor});
  assert.equal(applied.status,'completed');
  assert.equal(applied.totals.processed,4);
  assert.equal(applied.totals.failed_integrity,1);
  assert.equal(listInvoices(db).length,0,'Controlled reprocessing must never silently auto-register invoices');
  for(let i=0;i<4;i++){
    const row=db.prepare('SELECT content,fingerprint,extraction FROM documents WHERE id=?').get(docs[i].id);
    assert.deepEqual(Buffer.from(row.content),docs[i].bytes);
    assert.equal(row.fingerprint,docs[i].sha);
    const parsed=JSON.parse(row.extraction);
    assert.equal(parsed.processing.reprocessed_run_id,applied.run_id);
  }
});
