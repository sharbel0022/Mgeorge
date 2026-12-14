// Release holdout: different companies, values, wording, layout and distortions.
// Freeze exact original bytes before evaluation. Never tune against this holdout.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync,symlinkSync,existsSync} from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildNativePdf,buildRasterPdf,renderCanvas,runArm,currentSitesParse} from './measure-ocr-eval-100.mjs';
import * as current from '../../src/invoice-extraction.js';
import {openDatabase,storeDocument,getSettings,saveSettings,listInvoices} from '../../src/db.js';
import {analyzeDocument,approveDocument} from '../../src/invoice-review.js';
import {captureSource,sourceSummary,runtimeInfo} from '../quality/core.mjs';

const baseline='1dbac48b74e7b53cb8f5096e4a8817d5fd3dabc0';
const version='mg-release-holdout-20261214-v1';
const root=resolve(new URL('../..',import.meta.url).pathname);
const directory=join(root,'docs/release-acceptance-2026-12-14');
const corpusFile=join(directory,'ocr-holdout.json.gz.b64');
const manifestFile=join(directory,'ocr-holdout-manifest.json');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const names=['Ådalens Tryckeri AB','Ängsbacka Teknik AB','Österhamn Service AB','Fjällbyns Maskin AB','Sydkust Reservdelar AB','Broby Elsystem AB','North Coast Tools AB','Sundvik Kontorsvaror AB'];
const digit=s=>String((10-[...s].reverse().reduce((sum,d,i)=>{const n=Number(d)*(i%2?1:2);return sum+Math.floor(n/10)+n%10;},0)%10)%10);
const money=n=>(n/100).toFixed(2).replace('.',',').replace(/\B(?=(\d{3})+(?!\d))/g,' ');
function invoice(index){
 const group=index%names.length,orgBody=String(559582300+group),org=orgBody+digit(orgBody);
 const number=index%3?'R-00'+(3100+index):'00'+(3100+index),net=(490+index*137)*100,rate=[25,12,6,0][index%4],vat=Math.round(net*rate/100);
 const issued='2026-'+String(1+index%10).padStart(2,'0')+'-'+String(3+index%22).padStart(2,'0');
 const due=new Date(Date.parse(issued+'T00:00:00Z')+30*86400000).toISOString().slice(0,10);
 const body='000'+(68100+index),reference=body+digit(body),bankgiro='7123-'+String(4500+group);
 const gold={invoice_number:number,party:names[group],organization_number:org,issued_at:issued,due_at:due,total_cents:net+vat,vat_cents:vat,net_cents:net,direction:'supplier',currency:'SEK',reference,bankgiro,kind:'invoice'};
 const english=index%4===2,unlabelled=index%5===1;
 const heading=[english?'INVOICE':'FAKTURA',unlabelled?gold.party:(english?'Supplier: ':'Utställare: ')+gold.party,'Verkstadsgatan 27','702 31 Örebro','Org.nr: '+org.slice(0,6)+'-'+org.slice(6)];
 const data=[(english?'Invoice number: ':'Fakturanummer: ')+number,(english?'Invoice date: ':'Fakturadatum: ')+issued,(english?'Due date: ':'Förfallodatum: ')+due];
 const totals=[(english?'Net amount: ':'Netto: ')+money(net)+' SEK',(english?'VAT amount: ':'Momsbelopp: ')+money(vat)+' SEK',(english?'Amount due: ':'Att betala: ')+money(net+vat)+' SEK','OCR: '+reference,'Bankgiro: '+bankgiro];
 return {gold,heading,data,totals,lines:[...heading,...data,...totals]};
}
function build(){
 const cases=[];
 for(let i=0;i<100;i++){
  const s=invoice(i);let bytes,mime='image/png',family;
  if(i<20){family='native-new-headers';mime='application/pdf';bytes=buildNativePdf(i%3===0?[[...s.heading,...s.data],[s.data[0],...s.totals]]:[s.lines]);}
  else if(i<34){family='scan-two-pages';mime='application/pdf';bytes=buildRasterPdf([renderCanvas([...s.heading,...s.data],{width:1280,height:1800,fontSize:29,lineHeight:57,skewDeg:1.75}),renderCanvas([s.data[0],...s.totals],{width:1280,height:1800,fontSize:29,lineHeight:57,shadow:true})]);}
  else if(i<50){family=i%2?'two-columns':'clean-photo';const options={width:1400,height:1850,fontSize:28,lineHeight:60,marginX:65,marginY:92};const canvas=i%2?renderCanvas([],{...options,columns:s.heading.map((line,n)=>[line,s.data[n]||'']).concat([['',''],...s.totals.map(line=>[line,''])])}):renderCanvas(s.lines,options);bytes=canvas.toBuffer('image/png');}
  else if(i<62){family='rotated';bytes=renderCanvas(s.lines,{rotateDeg:[90,270,180][i%3],fontSize:29,lineHeight:54}).toBuffer('image/png');}
  else if(i<74){family='skewed';bytes=renderCanvas(s.lines,{skewDeg:[-4.5,3.8,-2.8,5.1][i%4],fontSize:29,lineHeight:55}).toBuffer('image/png');}
  else if(i<84){family='faint-and-shadow';bytes=renderCanvas(s.lines,{bg:'#eeeeec',ink:i%2?'#555555':'#979797',shadow:i%2===1,fontSize:29,lineHeight:55}).toBuffer('image/png');}
  else if(i<92){family='small-resolution';bytes=renderCanvas(s.lines,{width:720,height:1020,fontSize:17,lineHeight:32,marginX:34,marginY:50}).toBuffer('image/png');}
  else{family='compressed-new-noise';mime='image/jpeg';bytes=renderCanvas(s.lines,{noise:24+(i%3)*7,seed:980001+i,fontSize:29,lineHeight:55}).toBuffer('image/jpeg',44);}
  cases.push({id:'holdout-'+String(i+1).padStart(3,'0'),family,subset:'normal',mime,bytes,gold:s.gold,requireReview:mime!=='application/pdf'||i>=20});
 }
 for(let i=0;i<12;i++){
  const s=invoice(200+i);let lines=[...s.lines],gold={...s.gold},family;
  if(i<3){family='credit-review';lines[0]='KREDITFAKTURA';gold.kind='credit';}
  else if(i<6){family='conflicting-total';lines.push('Att betala: 999 999,00 SEK');gold.total_cents=null;}
  else if(i<9){family='missing-number';lines=lines.filter(line=>!/^Fakturanummer:|^Invoice number:/.test(line));gold.invoice_number=null;}
  else{family='non-invoice';lines[0]=['ORDERBEKRÄFTELSE','BETALNINGSBEKRÄFTELSE','OFFERT'][i-9];gold.kind='other';}
  cases.push({id:'holdout-safety-'+(i+1),family,subset:'safety',mime:'application/pdf',bytes:buildNativePdf([lines]),gold,requireReview:true});
 }
 return cases;
}
function freeze(){
 if(existsSync(corpusFile)||existsSync(manifestFile))throw Error('Frozen holdout already exists; it must not be overwritten.');
 const cases=build(),manifest={version,frozenAt:new Date().toISOString(),baseline,sourcePolicy:'New generator inputs; truth established before any OCR. Full originals retained. No holdout-based implementation tuning.',cases:cases.map(({bytes,...c})=>({...c,sha256:sha(bytes),bytes:bytes.length}))};
 const archive=gzipSync(JSON.stringify(cases.map(({bytes,...c})=>({...c,bytes:bytes.toString('base64')}))),{level:9});
 mkdirSync(directory,{recursive:true});writeFileSync(corpusFile,archive.toString('base64')+'\n');
 manifest.archiveSha256=sha(archive);writeFileSync(manifestFile,JSON.stringify(manifest,null,2)+'\n');
 console.log(JSON.stringify({version,documents:cases.length,archiveBytes:archive.length,sha256:manifest.archiveSha256}));
}
function load(){
 const manifest=JSON.parse(readFileSync(manifestFile)),archive=Buffer.from(readFileSync(corpusFile,'utf8').trim(),'base64');assert.equal(sha(archive),manifest.archiveSha256);
 const cases=JSON.parse(gunzipSync(archive)).map(({bytes,...c})=>({...c,bytes:Buffer.from(bytes,'base64')}));
 assert.equal(cases.length,manifest.cases.length);for(let n=0;n<cases.length;n++){assert.equal(cases[n].id,manifest.cases[n].id);assert.equal(sha(cases[n].bytes),manifest.cases[n].sha256);assert.deepEqual(cases[n].gold,manifest.cases[n].gold);}
 return {cases,manifest};
}
function registrationCheck(folder,parse){
 let sequence=0;
 return async(sample,extraction)=>{
  const db=openDatabase(join(folder,'registration-'+(sequence++)+'.sqlite'));
  try{
   const g=sample.gold;
   // Establish the exact counterparty through an explicit synthetic human review.
   const seedText=['FAKTURA','Leverantör: '+g.party,'Org.nr: '+g.organization_number,'Fakturanummer: SEED-'+sample.id,'Fakturadatum: 2026-01-01','Förfallodatum: 2026-01-31','Netto: 100,00 SEK','Moms: 25,00 SEK','Att betala: 125,00 SEK','Bankgiro: '+g.bankgiro,'OCR: 000018'].join('\n');
   const seedBytes=buildNativePdf([seedText.split('\n')]),seed=storeDocument(db,{name:'synthetic-verified-party.pdf',mime_type:'application/pdf',bytes:seedBytes,metadata:{direction:'supplier',direction_confident:true}});
   await analyzeDocument(db,seed.id,{extract:async()=>parse(seedText,{direction:'supplier',direction_confident:true,method:'pdf'})});approveDocument(db,seed.id,{confirm:true});
   saveSettings(db,{...getSettings(db),auto_register_known:true});
   const doc=storeDocument(db,{name:sample.id+(sample.mime==='application/pdf'?'.pdf':'.png'),mime_type:sample.mime,bytes:sample.bytes,metadata:{direction:'supplier',direction_confident:true}});
   let error=null;try{await analyzeDocument(db,doc.id,{extract:async()=>extraction});}catch(e){error=e.message;}
   const saved=listInvoices(db).find(invoice=>invoice.invoice_number!=='SEED-'+sample.id);
   const original=db.prepare('SELECT fingerprint,content FROM documents WHERE id=?').get(doc.id);assert.equal(sha(original.content),sha(sample.bytes));
   const exact=!!saved&&!sample.requireReview&&Object.keys(g).every(key=>(saved[key]??null)===(g[key]??null));
   return {registered:!!saved,exact:!!saved?exact:null,error,reviewReasons:extraction.issues||[]};
  }finally{db.close();}
 };
}
async function main(){
 if(process.argv.includes('--freeze')){freeze();return;}
 const {cases,manifest}=load(),work=mkdtempSync(join(tmpdir(),'mg-independent-ocr-'));
 const source=captureSource(),report={version,manifestSha256:sha(readFileSync(manifestFile)),archiveSha256:manifest.archiveSha256,measuredAt:new Date().toISOString(),baseline,source:sourceSummary(source),runtime:runtimeInfo(),arms:{}};
 try{
  if(!process.argv.includes('--only-current')){
   const checkout=join(work,'baseline');mkdirSync(checkout);execFileSync('git',['archive','--format=tar','--output='+join(work,'baseline.tar'),baseline],{cwd:root});execFileSync('tar',['-xf',join(work,'baseline.tar'),'-C',checkout]);
   symlinkSync(join(root,'node_modules'),join(checkout,'node_modules'),'dir');symlinkSync(join(root,'sites/node_modules'),join(checkout,'sites/node_modules'),'dir');
   const before=await import(pathToFileURL(join(checkout,'src/invoice-extraction.js')));console.log('Arm A: frozen baseline '+baseline);
   report.arms.A=await runArm('baseline',cases,{runDoc:before.runDocumentProcess,parse:before.interpretInvoice,concurrency:2});await before.stopDocumentProcesses();
  }
  console.log('Arm B: current parser, Sites parity and actual Node registration');
  report.arms.B=await runArm('release-candidate',cases,{runDoc:current.runDocumentProcess,parse:current.interpretInvoice,sitesParse:currentSitesParse,concurrency:2,register:registrationCheck(work,current.interpretInvoice)});await current.stopDocumentProcesses();
  report.arms.C={status:'BLOCKED',reason:'No API key in the intended protected server environment. No live model call. Customer-document activation additionally requires privacy, security and cost approval.',costPerDocumentUsd:null};report.arms.D={...report.arms.C};
  report.acceptance={precision99:report.arms.B.normal.mandatory10.precision>=99,recall95:report.arms.B.normal.mandatory10.recall>=95,normalComplete95:report.arms.B.normal.mandatory10.completePct>=95,incorrectRegistrationsZero:report.arms.B.registrations.incorrect===0};
  report.finishedAt=new Date().toISOString();report.sourceAfter=sourceSummary(captureSource());report.sourceChangedDuringRun=report.source.contentSha256!==report.sourceAfter.contentSha256||report.source.commit!==report.sourceAfter.commit;
  report.releaseTargetStatus=Object.values(report.acceptance).every(Boolean)?'VERIFIED':'FAILED';
  const output=process.argv.find(a=>a.startsWith('--out='))?.slice(6)||join(directory,'ocr-holdout-result.json');writeFileSync(output,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({output,acceptance:report.acceptance,A:report.arms.A?.normal.mandatory10,B:report.arms.B.normal.mandatory10,registrations:{...report.arms.B.registrations,results:undefined}}));
  // CI verifies reproducibility and downstream safety. The release-quality
  // thresholds remain explicit independent outcomes, including FAILED ones.
  assert.equal(report.sourceChangedDuringRun,false,'Source changed during measurement');
  assert.equal(report.arms.B.registrations.incorrect,0,'Incorrect downstream registration');
  assert.equal(report.arms.B.safety.falseGreen,0,'Unsafe parser acceptance');
 }finally{await current.stopDocumentProcesses();rmSync(work,{recursive:true,force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await main();
