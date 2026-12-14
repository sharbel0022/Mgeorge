import {createRequire} from 'node:module';
import {copyFileSync,existsSync,mkdirSync,renameSync,statSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {imageDimensions} from './image-dimensions.js';
import {ocrInputHash,collectOcrBankgiroPage,bindOcrBankgiroEvidence} from '../sites/lib/ocr-bankgiro-evidence.js';
import {reconstructPdfText,pdfPageNeedsOpticalText} from './pdf-text.js';

const require=createRequire(import.meta.url);
const CORE_FIELDS=['invoice_number','party','organization_number','issued_at','due_at','total_cents','vat_cents','net_cents','currency'];
const BANKGIRO_LABEL=/(?<![\p{L}\p{N}/_-])(?:bankgirokonto|bankgiro|bg)(?=[\s.:#]|$)/iu;
let ocr,pdfMod,canvasMod,ocrMods;

async function loadPdf(){return pdfMod||(pdfMod=await import('pdfjs-dist/legacy/build/pdf.mjs'));}
async function loadCanvas(){return canvasMod||(canvasMod=await import('@napi-rs/canvas'));}
async function loadOcrModules(){
  if(!ocrMods){
    const [tesseract,layout,preprocess,extraction]=await Promise.all([
      import('tesseract.js'),
      import('../sites/lib/ocr-layout.js'),
      import('../sites/lib/ocr-preprocess.js'),
      import('./invoice-extraction.js'),
    ]);
    ocrMods={
      createWorker:tesseract.createWorker,
      PSM:tesseract.PSM,
      recognizeInvoicePage:layout.recognizeInvoicePage,
      reconstructOcrLayout:layout.reconstructOcrLayout,
      preprocessCanvasForOcr:preprocess.preprocessCanvasForOcr,
      rotateCanvas90:preprocess.rotateCanvas90,
      interpretInvoice:extraction.interpretInvoice,
    };
  }
  return ocrMods;
}

function ensureLocalLangDir(){
  const sweRoot=dirname(require.resolve('@tesseract.js-data/swe/package.json'));
  const sweBest=join(sweRoot,'4.0.0_best_int','swe.traineddata.gz');
  const sweSrc=existsSync(sweBest)?sweBest:join(require('@tesseract.js-data/swe').langPath,'swe.traineddata.gz');
  let engSrc=null;
  try{
    const engRoot=dirname(require.resolve('@tesseract.js-data/eng/package.json'));
    const engBest=join(engRoot,'4.0.0_best_int','eng.traineddata.gz');
    engSrc=existsSync(engBest)?engBest:join(require('@tesseract.js-data/eng').langPath,'eng.traineddata.gz');
  }catch{engSrc=null;}
  if(!engSrc||!existsSync(engSrc))return {langs:'swe',langPath:dirname(sweSrc)};
  const cacheDir=join(tmpdir(),'mg-fakturakoll-ocr-lang-v1');
  try{
    mkdirSync(cacheDir,{recursive:true});
    for(const [name,src] of [['swe.traineddata.gz',sweSrc],['eng.traineddata.gz',engSrc]]){
      const dest=join(cacheDir,name),wantSize=statSync(src).size;
      if(existsSync(dest)&&statSync(dest).size===wantSize)continue;
      const temp=join(cacheDir,`${name}.${process.pid}.${randomUUID()}.tmp`);
      copyFileSync(src,temp);
      try{renameSync(temp,dest);}catch{/* Another concurrent worker won the atomic rename. */}
    }
    return {langs:['swe','eng'],langPath:cacheDir};
  }catch{return {langs:'swe',langPath:dirname(sweSrc)};}
}

function scoreObservation(interpretInvoice,layout,confidence,pageEvidence,inputSha256){
  const text=layout.text||'';
  const evidence=bindOcrBankgiroEvidence(inputSha256,text,[pageEvidence]);
  const parsed=interpretInvoice(text,{direction:'supplier',direction_confident:false,method:'ocr',ocrConfidence:confidence||0,ocrEvidence:evidence,ocrInputSha256:inputSha256});
  const coreCount=CORE_FIELDS.filter(key=>parsed.fields[key]?.value!=null).length;
  const hasRef=parsed.fields.reference?.value!=null?1:0;
  const hasBgLabel=BANKGIRO_LABEL.test(text);
  const bgAccepted=parsed.fields.bankgiro?.value!=null?1:0;
  const kindValid=['invoice','credit'].includes(parsed.fields.kind?.value)?1:0;
  const invalidCount=parsed.issues.filter(issue=>/Ogiltigt|Motstridiga|Momsberäkningen|oklar mellan/.test(issue)).length;
  // Prefer complete, conflict-free extraction; break ties by Bankgiro proof and confidence.
  const score=coreCount*20+kindValid*8+hasRef*6+bgAccepted*10-invalidCount*12+(Number.isFinite(confidence)?confidence/25:0);
  return {score,coreCount,hasBgLabel,bgAccepted,invalidCount,confidence:confidence||0};
}

async function recognizeSingle(mods,canvas,page,inputSha256,psm=mods.PSM.AUTO,useRotateRetry=false){
  await ocr.setParameters({tessedit_pageseg_mode:psm,user_defined_dpi:'300'});
  const png=canvas.toBuffer('image/png');
  const data=useRotateRetry?await mods.recognizeInvoicePage(ocr,png):(await ocr.recognize(png,{},{text:true,blocks:true})).data;
  const layout=mods.reconstructOcrLayout(data.text,data.blocks);
  const pageEvidence=collectOcrBankgiroPage(layout.text,layout.blocks,page);
  const metrics=scoreObservation(mods.interpretInvoice,layout,data.confidence,pageEvidence,inputSha256);
  return {text:layout.text,confidence:data.confidence,pageEvidence,hasBlocks:Array.isArray(data.blocks)&&data.blocks.length>0,...metrics};
}

async function recognize(canvas,page=1,inputSha256=''){
  const [{createCanvas},mods]=await Promise.all([loadCanvas(),loadOcrModules()]);
  const prep=mods.preprocessCanvasForOcr(canvas,createCanvas);
  if(!ocr){
    const {langs,langPath}=ensureLocalLangDir();
    ocr=await mods.createWorker(langs,1,{langPath,cacheMethod:'none',logger:()=>{},errorHandler:()=>{}});
    await ocr.setParameters({tessedit_pageseg_mode:mods.PSM.AUTO,user_defined_dpi:'300'});
  }
  let best=await recognizeSingle(mods,prep.canvas,page,inputSha256,mods.PSM.AUTO,true);
  let bestCanvas=prep.canvas;
  let bestSource=canvas;
  const done=candidate=>candidate.coreCount>=9&&candidate.invalidCount===0&&(!candidate.hasBgLabel||candidate.bgAccepted===1)&&candidate.confidence>=75;
  // Blank pages and synthetic mock workers without word geometry finish in one pass.
  if(prep.metrics.blank||done(best)||(!best.hasBlocks&&best.confidence>=90&&best.text.trim().length>0)){
    return {text:best.text,confidence:best.confidence,pageEvidence:best.pageEvidence};
  }
  // Orientation recovery for 90°/270°/180° pages only when upright text is unreadable or unlabelled.
  if((best.coreCount===0&&best.confidence<65)||(best.coreCount<2&&best.confidence<50)){
    for(const deg of [90,270,180]){
      const rotated=mods.rotateCanvas90(canvas,deg,createCanvas);
      const rotPrep=mods.preprocessCanvasForOcr(rotated,createCanvas);
      const candidate=await recognizeSingle(mods,rotPrep.canvas,page,inputSha256,mods.PSM.AUTO,false);
      if(candidate.score>best.score){best=candidate;bestCanvas=rotPrep.canvas;bestSource=rotated;}
      if(best.coreCount>=6&&best.confidence>=70)break;
    }
  }
  // Layout fallback: SPARSE_TEXT prevents multi-column header rows from merging across gaps.
  if(!done(best)&&(best.coreCount<9||best.invalidCount>0||(best.hasBgLabel&&!best.bgAccepted)||best.confidence<75)){
    const sparse=await recognizeSingle(mods,bestCanvas,page,inputSha256,mods.PSM.SPARSE_TEXT,false);
    if(sparse.score>best.score)best=sparse;
  }
  // Noise/blur fallback: gentle denoise + unsharp mask for degraded scans.
  if(!done(best)&&(best.coreCount<8||best.confidence<72)){
    const enhanced=mods.preprocessCanvasForOcr(bestSource,createCanvas,{denoise:true,sharpen:true});
    const candidate=await recognizeSingle(mods,enhanced.canvas,page,inputSha256,mods.PSM.AUTO,false);
    if(candidate.score>best.score)best=candidate;
  }
  return {text:best.text,confidence:best.confidence,pageEvidence:best.pageEvidence};
}

// Language packages each have a separate directory. Resolve local files using
// the package's documented paths rather than making network OCR requests.
async function run(workerData){
  const bytes=new Uint8Array(workerData.bytes);
  if(bytes.length>15_000_000)throw Error('size');
  const inputSha256=ocrInputHash(bytes);
  if(workerData.mime_type!=='application/pdf'){
    imageDimensions(bytes,workerData.mime_type);
    const {createCanvas,loadImage}=await loadCanvas();
    const image=await loadImage(Buffer.from(bytes));
    if(image.width*image.height>12_000_000)throw Error('pixels');
    const canvas=createCanvas(image.width,image.height);canvas.getContext('2d').drawImage(image,0,0);
    const result=await recognize(canvas,1,inputSha256);
    return {pageCount:1,text:result.text,confidence:result.confidence,method:'ocr',ocrEvidence:bindOcrBankgiroEvidence(inputSha256,result.text,[result.pageEvidence])};
  }
  const {getDocument,OPS}=await loadPdf();
  const loading=getDocument({data:bytes,isEvalSupported:false,useSystemFonts:true,disableFontFace:true,verbosity:0});
  const pdf=await loading.promise;
  try{
    if(workerData.preview){
      const {createCanvas}=await loadCanvas();
      const page=await pdf.getPage(1),view=page.getViewport({scale:1.4});
      if(view.width*view.height>12000000)throw Error('pixels');
      const canvas=createCanvas(Math.ceil(view.width),Math.ceil(view.height));
      await page.render({canvasContext:canvas.getContext('2d'),viewport:view}).promise;
      return {preview:canvas.toBuffer('image/png')};
    }
    if(pdf.numPages>10)throw Error('pages');
    let method='pdf',text='',confidence=100;const wordPages=[];
    for(let n=1;n<=pdf.numPages;n++){
      const page=await pdf.getPage(n),content=await page.getTextContent();
      let pageText=reconstructPdfText(content.items);
      let pageEvidence=collectOcrBankgiroPage(pageText,null,n);
      if(text.length+pageText.length>150000)throw Error('text');
      const viewAtOne=page.getViewport({scale:1});
      const needsOpticalText=pdfPageNeedsOpticalText(content.items,pageText,await page.getOperatorList(),OPS,viewAtOne.width*viewAtOne.height);
      if(needsOpticalText){
        const {createCanvas}=await loadCanvas();
        method='ocr';const view=page.getViewport({scale:2});
        if(view.width*view.height>12_000_000)throw Error('pixels');
        const canvas=createCanvas(Math.ceil(view.width),Math.ceil(view.height));
        await page.render({canvasContext:canvas.getContext('2d'),viewport:view}).promise;
        const result=await recognize(canvas,n,inputSha256);pageText=result.text;pageEvidence=result.pageEvidence;confidence=Math.min(confidence,result.confidence);
      }
      wordPages.push(pageEvidence);
      text+=(n>1?'\f\n':'')+pageText+'\n';if(text.length>150000)throw Error('text');
      page.cleanup();
    }
    return {pageCount:pdf.numPages,text,method,confidence,...(method==='ocr'?{ocrEvidence:bindOcrBankgiroEvidence(inputSha256,text,wordPages)}:{})};
  }finally{await pdf.destroy();}
}
process.once('message',async data=>{
  let result;try{result=await run(data);}catch{result={error:true};}
  // Cleanup must not discard a completed receipt or the unreadable result.
  try{if(ocr)await ocr.terminate();}
  catch{result={...result,workerDiagnostics:{code:'DOCUMENT_WORKER_CLEANUP_FAILED'}};}
  try{process.send(result,error=>process.exit(error?1:0));}
  catch{process.exit(1);}
});

// An active OCR task must not survive its owning API process.
process.once('disconnect',()=>process.exit(1));
if(process.send&&!process.connected)process.exit(1);
