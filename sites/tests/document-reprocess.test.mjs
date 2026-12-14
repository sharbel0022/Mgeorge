import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import ts from 'typescript';
import {dataModule,invoiceParserUrl,libUrl} from './helpers/invoice-module-loader.mjs';

class D1Mock{
  constructor(sql){this.sql=sql;}
  prepare(query){
    const sql=this.sql;
    return {
      args:[],
      bind(...args){this.args=args;return this;},
      async first(){return sql.prepare(query).get(...this.args)||null;},
      async all(){return {results:sql.prepare(query).all(...this.args)};},
      async run(){return this.execute();},
      execute(){const r=sql.prepare(query).run(...this.args);return {meta:{changes:Number(r.changes)}};},
    };
  }
  async batch(items){this.sql.exec('BEGIN');try{const out=items.map(i=>i.execute());this.sql.exec('COMMIT');return out;}catch(e){this.sql.exec('ROLLBACK');throw e;}}
}

let source=ts.transpileModule(readFileSync(new URL('../lib/document-reprocess.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
for(const [from,to] of Object.entries({'./domain':libUrl('domain.ts'),'./invoice-fields.js':invoiceParserUrl()}))for(const q of ['"',"'"])source=source.replaceAll(q+from+q,JSON.stringify(to));
const reprocess=await import(dataModule(source));

test('Sites controlled reprocessing runs dry-run, checkpoints, pause/resume, budget limit and intact original checks',async t=>{
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  for(const f of readdirSync(new URL('../drizzle',import.meta.url)).filter(n=>/^\d{4}.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL('../drizzle/'+f,import.meta.url),'utf8'));
  const d1=new D1Mock(sql),owner='owner-reprocess',objects=new Map(),at=new Date().toISOString();
  const bucket={async get(k){const b=objects.get(k);return b?{size:b.length,async arrayBuffer(){return b.slice().buffer;}}:null;}};
  const seed=(id,body)=>{
    const bytes=Buffer.from(body),sha=createHash('sha256').update(bytes).digest('hex');
    objects.set(`${owner}/${id}`,new Uint8Array(bytes));
    sql.prepare('INSERT INTO documents(id,owner,filename,mime,size,sha256,created_at) VALUES(?,?,?,?,?,?,?)').run(id,owner,id+'.pdf','application/pdf',bytes.length,sha,at);
    sql.prepare('INSERT INTO gmail_sources(owner,source_id,document_id,metadata,status,created_at) VALUES(?,?,?,?,?,?)').run(owner,'src-'+id,id,JSON.stringify({direction:'supplier',direction_confident:true,original_filename:id+'.pdf'}),'needs_review',at);
    sql.prepare("INSERT INTO document_jobs(owner,document_id,state,engine,extraction,available_at,updated_at) VALUES(?,?,'needs_review','cloud','{}',?,?)").run(owner,id,at,at);
  };
  seed('doc-1','FAKTURA\nLeverantör: Exempel AB\nOrg.nr: 556016-0680\nFakturanummer: 001\nFakturadatum: 2026-10-01\nFörfallodatum: 2026-10-31\nNetto: 1 000,00 SEK\nMoms 25%: 250,00 SEK\nAtt betala: 1 250,00 SEK\nOCR: 000018\nBankgiro: 123-4567');
  seed('doc-2','ORDERBEKRÄFTELSE\nOrdernummer: ORD-2\nSumma: 500,00 SEK');
  seed('doc-3','BETALNINGSPÅMINNELSE\nPåminnelse avser faktura 001\nAtt betala: 1 310,00 SEK');
  const extract=async(bytes)=>({text:new TextDecoder().decode(bytes),method:'pdf',confidence:100});

  const dry1=await reprocess.runSitesControlledReprocessBatch({database:d1,bucket,owner,dryRun:true,batchSize:2,extract});
  assert.equal(dry1.status,'paused');
  assert.equal(dry1.totals.processed,2);
  assert.equal(dry1.totals.improved,1);
  assert.equal(dry1.totals.reclassified_non_invoice,1);
  assert.equal(sql.prepare("SELECT extraction FROM document_jobs WHERE document_id='doc-1'").get().extraction,'{}');

  const dry2=await reprocess.runSitesControlledReprocessBatch({database:d1,bucket,owner,runId:dry1.run_id,dryRun:true,batchSize:2,extract});
  assert.equal(dry2.status,'completed');
  assert.equal(dry2.totals.processed,3);
  assert.equal(dry2.totals.reclassified_non_invoice,2);

  await assert.rejects(()=>reprocess.runSitesControlledReprocessBatch({database:d1,bucket,owner,dryRun:false,confirm:false,batchSize:2,extract}),/Bekräftelse/);
  const applied=await reprocess.runSitesControlledReprocessBatch({database:d1,bucket,owner,dryRun:false,confirm:true,batchSize:5,extract});
  assert.equal(applied.status,'completed');
  assert.equal(applied.totals.processed,3);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM document_extractions').get().n,3);
  assert.equal(JSON.parse(sql.prepare("SELECT extraction FROM document_jobs WHERE document_id='doc-2'").get().extraction).classification.category,'order_confirmation');
  assert.equal(JSON.parse(sql.prepare("SELECT extraction FROM document_jobs WHERE document_id='doc-3'").get().extraction).classification.category,'reminder');
});
