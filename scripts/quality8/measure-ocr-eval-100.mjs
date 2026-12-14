// Frozen independent 112-document (100 normal-readable + 12 safety/stress)
// synthetic OCR evaluation benchmark. Compares:
//   Arm A: Baseline commit a8234a2 (git archive isolated checkout)
//   Arm B: Current improved OCR + deterministic parser (Node + Sites parity)
//   Arm C/D: OpenAI & Hybrid OCR+OpenAI (live status + contract verification)
//
// Synthetic data only. Ground truth is derived directly from generator inputs,
// never from OCR output. Do not optimize parser rules against these cases.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createCanvas} from '@napi-rs/canvas';
import {evaluateDocument,projectReviewedFields,summarizeDocuments} from '../../test/helpers/ocr-quality-metrics.mjs';
import {ocrInputHash} from '../../sites/lib/ocr-bankgiro-evidence.js';
import {interpretInvoice as currentNodeParse,runDocumentProcess as currentRunDoc,stopDocumentProcesses as currentStop} from '../../src/invoice-extraction.js';

const dataMod=src=>'data:text/javascript;base64,'+Buffer.from(src).toString('base64');
const domainJs=dataMod(stripTypeScriptTypes(readFileSync(new URL('../../sites/lib/domain.ts',import.meta.url),'utf8'),{mode:'transform'}).replace(/(['"])(\.\/[^'"]+)\1/g,(_,q,n)=>JSON.stringify(new URL('../../sites/lib/'+n.slice(2),import.meta.url).href)));
const sitesFieldsUrl=dataMod(readFileSync(new URL('../../sites/lib/invoice-fields.js',import.meta.url),'utf8').replace(/(['"])(\.\/[^'"]+)\1/g,(_,q,n)=>JSON.stringify(n==='./domain'?domainJs:new URL('../../sites/lib/'+n.slice(2),import.meta.url).href)));
export const {interpretInvoice:currentSitesParse}=await import(sitesFieldsUrl);

export const CORPUS_VERSION='mgeorge-frozen-eval-100-2026-12-14-v1';
const BASELINE_COMMIT='a8234a2815e6148a93f28399b1d62a4d2c984355';
const MANDATORY_FIELDS=['invoice_number','party','organization_number','issued_at','due_at','total_cents','vat_cents','net_cents','direction','currency'];
const ALL_FIELDS=[...MANDATORY_FIELDS,'reference','bankgiro','kind'];

function luhnCheckDigit(digits){
  let sum=0;
  for(let i=0;i<digits.length;i++){
    const d=Number(digits[digits.length-1-i])*(i%2===0?2:1);
    sum+=Math.floor(d/10)+d%10;
  }
  return String((10-(sum%10))%10);
}
function validOrg(prefix9){
  const ten=prefix9+luhnCheckDigit(prefix9);
  return {raw:`${ten.slice(0,6)}-${ten.slice(6)}`,clean:ten};
}
function validOcrRef(bodyDigits){
  // Swedish OCR with length digit + Luhn check digit, preserving leading zeros.
  const withLen=bodyDigits+String((bodyDigits.length+2)%10);
  return withLen+luhnCheckDigit(withLen);
}
function mulberry32(seed){
  let a=seed>>>0;
  return ()=>{
    a|=0;a=a+0x6D2B79F5|0;
    let t=Math.imul(a^a>>>15,1|a);
    t=t+Math.imul(t^t>>>7,61|t)^t;
    return ((t^t>>>14)>>>0)/4294967296;
  };
}
function fmtAmount(cents,{dot=false,space=true}={}){
  const neg=cents<0,abs=Math.abs(cents);
  const whole=String(Math.floor(abs/100)),dec=String(abs%100).padStart(2,'0');
  const grouped=space?whole.replace(/\B(?=(\d{3})+(?!\d))/g,' '):whole;
  return (neg?'-':'')+(dot?`${grouped.replace(/ /g,',')}.${dec}`:`${grouped},${dec}`);
}
export function buildNativePdf(pages){
  const objects=['<< /Type /Catalog /Pages 2 0 R >>'];
  const pageRefs=[];
  const fontId=3+pages.length*2;
  for(let p=0;p<pages.length;p++)pageRefs.push(`${3+p*2} 0 R`);
  objects.push(`<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pages.length} >>`);
  const esc=s=>s.replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
  for(let p=0;p<pages.length;p++){
    const pageId=3+p*2,contentId=4+p*2;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    const lines=pages[p];
    const stream='BT /F1 11 Tf 42 790 Td 19 TL\n'+lines.map((line,i)=>(i?'T* ':'')+'('+esc(line)+') Tj').join('\n')+'\nET';
    objects.push(`<< /Length ${Buffer.byteLength(stream,'latin1')} >>\nstream\n${stream}\nendstream`);
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  let out='%PDF-1.4\n';const offsets=[];
  for(let i=0;i<objects.length;i++){offsets.push(out.length);out+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`;}
  const xref=out.length;
  out+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('');
  out+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out,'latin1');
}
export function buildRasterPdf(canvases){
  const parts=['%PDF-1.4\n'],offsets=[],kids=[],nPages=canvases.length;
  const add=obj=>{offsets.push(parts.reduce((s,p)=>s+p.length,0));parts.push(Buffer.from(`${offsets.length} 0 obj\n`),obj,Buffer.from('\nendobj\n'));return offsets.length;};
  add(Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'));
  const pagesIdx=add(Buffer.from('PAGES_PLACEHOLDER'));
  for(let i=0;i<nPages;i++){
    const jpeg=canvases[i].toBuffer('image/jpeg',88);
    const w=canvases[i].width,h=canvases[i].height;
    const imgId=add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),jpeg,Buffer.from('\nendstream')]));
    const stream=Buffer.from(`q\n595 0 0 842 0 0 cm\n/Im0 Do\nQ\n`);
    const contentId=add(Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`),stream,Buffer.from('\nendstream')]));
    const pageId=add(Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`));
    kids.push(`${pageId} 0 R`);
  }
  const pagesObj=Buffer.from(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${nPages} >>`);
  // Rebuild cleanly with exact byte offsets.
  const rawObjs=[Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),pagesObj];
  let idx=3;
  for(let i=0;i<nPages;i++){
    const jpeg=canvases[i].toBuffer('image/jpeg',88),w=canvases[i].width,h=canvases[i].height;
    const imgId=idx++,contentId=idx++,pageId=idx++;
    rawObjs.push(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),jpeg,Buffer.from('\nendstream')]));
    const stream=Buffer.from(`q\n595 0 0 842 0 0 cm\n/Im0 Do\nQ\n`);
    rawObjs.push(Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`),stream,Buffer.from('\nendstream')]));
    rawObjs.push(Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`));
    void pageId;
  }
  const chunks=[Buffer.from('%PDF-1.4\n')],offs=[];let pos=chunks[0].length;
  for(let i=0;i<rawObjs.length;i++){
    offs.push(pos);
    const head=Buffer.from(`${i+1} 0 obj\n`),tail=Buffer.from('\nendobj\n');
    chunks.push(head,rawObjs[i],tail);
    pos+=head.length+rawObjs[i].length+tail.length;
  }
  const xref=Buffer.from(`xref\n0 ${rawObjs.length+1}\n0000000000 65535 f \n`+offs.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${rawObjs.length+1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`);
  chunks.push(xref);
  return Buffer.concat(chunks);
}

export function renderCanvas(lines,opts={}){
  const {width=1240,height=1754,fontSize=28,lineHeight=52,marginX=70,marginY=85,fontFamily='DejaVu Sans',bg='#ffffff',ink='#111111',rotateDeg=0,skewDeg=0,shadow=false,noise=0,seed=1,columns=null,pixelate=0}=opts;
  const base=createCanvas(width,height),ctx=base.getContext('2d');
  ctx.fillStyle=bg;ctx.fillRect(0,0,width,height);
  if(shadow){
    const grad=ctx.createLinearGradient(0,0,width,height);
    grad.addColorStop(0,'rgba(95,95,95,0.42)');grad.addColorStop(0.55,'rgba(220,220,220,0.08)');grad.addColorStop(1,'rgba(70,70,70,0.38)');
    ctx.fillStyle=grad;ctx.fillRect(0,0,width,height);
  }
  ctx.save();
  if(skewDeg){ctx.translate(width/2,height/2);ctx.rotate(skewDeg*Math.PI/180);ctx.translate(-width/2,-height/2);}
  ctx.fillStyle=ink;
  ctx.font=`${fontSize}px ${fontFamily}`;
  if(columns){
    let y=marginY;
    for(const row of columns){
      if(row[0])ctx.fillText(row[0],marginX,y);
      if(row[1])ctx.fillText(row[1],Math.round(width*0.54),y);
      y+=lineHeight;
    }
  }else{
    let y=marginY;
    for(const line of lines){
      if(line==='---'){
        ctx.strokeStyle=ink;ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(marginX,y-14);ctx.lineTo(width-marginX,y-14);ctx.stroke();
        y+=Math.round(lineHeight*0.55);continue;
      }
      ctx.fillText(line,marginX,y);
      y+=lineHeight;
    }
  }
  ctx.restore();
  if(noise>0){
    const rng=mulberry32(seed),img=ctx.getImageData(0,0,width,height),d=img.data;
    for(let i=0;i<d.length;i+=4){
      const n=(rng()-0.5)*2*noise;
      d[i]=Math.max(0,Math.min(255,d[i]+n));
      d[i+1]=Math.max(0,Math.min(255,d[i+1]+n));
      d[i+2]=Math.max(0,Math.min(255,d[i+2]+n));
    }
    ctx.putImageData(img,0,0);
  }
  if(pixelate>0){
    const tiny=createCanvas(pixelate,pixelate),tctx=tiny.getContext('2d');
    tctx.drawImage(base,0,0,pixelate,pixelate);
    ctx.imageSmoothingEnabled=false;ctx.drawImage(tiny,0,0,width,height);
  }
  if(!rotateDeg)return base;
  const swap=rotateDeg===90||rotateDeg===270;
  const out=createCanvas(swap?height:width,swap?width:height),octx=out.getContext('2d');
  octx.fillStyle='#ffffff';octx.fillRect(0,0,out.width,out.height);
  octx.translate(out.width/2,out.height/2);octx.rotate(rotateDeg*Math.PI/180);octx.drawImage(base,-width/2,-height/2);
  return out;
}

const SUPPLIERS=[
  {name:'Västkust Kylservice AB',orgPrefix:'556120411',bg:'531-4821',street:'Hamngatan 12',city:'411 14 Göteborg'},
  {name:'Dalarnas Elmontage AB',orgPrefix:'556231522',bg:'642-1934',street:'Storgatan 44',city:'791 31 Falun'},
  {name:'Skåne Logistik & Lager AB',orgPrefix:'556342633',bg:'714-8205',street:'Godsvägen 9',city:'211 24 Malmö'},
  {name:'Uppsala Data & Drift AB',orgPrefix:'556453744',bg:'829-3156',street:'Kungsgatan 81',city:'753 18 Uppsala'},
  {name:'Norrland Maskinuthyrning AB',orgPrefix:'556564855',bg:'5043-2817',street:'Skogsvägen 3',city:'903 25 Umeå'},
  {name:'Mälardalen Stålverkstad AB',orgPrefix:'556675966',bg:'5187-6429',street:'Smedjegatan 22',city:'722 13 Västerås'},
  {name:'Östergötland Kontorsmaterial AB',orgPrefix:'556786077',bg:'5291-7340',street:'Vasavägen 15',city:'582 20 Linköping'},
  {name:'Södertörn Fastighetsservice AB',orgPrefix:'556897188',bg:'5412-8901',street:'Ringvägen 6',city:'136 44 Handen'},
  {name:'Bergslagen Värmepumpar AB',orgPrefix:'556918299',bg:'5534-1267',street:'Fabriksgatan 19',city:'702 23 Örebro'},
  {name:'Gotland Solenergi AB',orgPrefix:'559029311',bg:'5678-4321',street:'Södra Kyrkogatan 8',city:'621 56 Visby'},
  {name:'Blekinge Marinteknik AB',orgPrefix:'559130422',bg:'5789-6512',street:'Varvsgatan 5',city:'371 34 Karlskrona'},
  {name:'Halland Grossistpartner AB',orgPrefix:'559241533',bg:'5890-3478',street:'Laholmsvägen 33',city:'302 65 Halmstad'},
  {name:'Nordic Cloud Analytics AB',orgPrefix:'559352644',bg:'5912-4783',street:'Sveavägen 98',city:'113 50 Stockholm'},
  {name:'Scandinavian Parts Supply AB',orgPrefix:'559463755',bg:'6023-5894',street:'Odinsgatan 20',city:'411 03 Göteborg'},
  {name:'Baltic Software Licensing AB',orgPrefix:'559574866',bg:'6134-6905',street:'Nybrogatan 41',city:'114 39 Stockholm'},
  {name:'Arctic Engineering Group AB',orgPrefix:'559685977',bg:'6245-7016',street:'Storgatan 50',city:'972 31 Luleå'},
];
const VAT_RATES=[25,25,25,12,6,0];
const SV_MONTHS=['januari','februari','mars','april','maj','juni','juli','augusti','september','oktober','november','december'];
const EN_MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];

function buildInvoiceSpec(index){
  const rng=mulberry32(9001+index*7919);
  const supplier=SUPPLIERS[index%SUPPLIERS.length];
  const org=validOrg(supplier.orgPrefix);
  const vatRate=VAT_RATES[index%VAT_RATES.length];
  const isCredit=index%17===16;
  const isEnglish=(index%4===2)||supplier.name.includes('Nordic')||supplier.name.includes('Scandinavian')||supplier.name.includes('Baltic')||supplier.name.includes('Arctic');
  const netUnits=(15+Math.floor(rng()*480))*100; // whole kronor*100 so 25/12/6/0% are exact öre
  const netCents=netUnits*100;
  const vatCents=Math.round(netCents*vatRate/100);
  const totalCents=netCents+vatCents;
  const month=1+(index%11),day=1+(index%24);
  const issuedDate=new Date(Date.UTC(2026,month-1,day));
  const dueDate=new Date(issuedDate.getTime()+30*86400_000);
  const issued=issuedDate.toISOString().slice(0,10);
  const due=dueDate.toISOString().slice(0,10);
  const seq=String(1000+index).padStart(6,'0');
  const invNum=isCredit?`KR-${seq}`:(index%3===0?`00${1200+index}`:`F26-${seq}`);
  const ocr=validOcrRef('00'+String(20000+index*13));
  const sign=isCredit?-1:1;
  const fmtDate=(iso,style)=>{
    const [y,m,d]=iso.split('-');
    if(style==='sv-dmy')return `${Number(d)}-${Number(m)}-${y}`;
    if(style==='sv-dot')return `${d}.${m}.${y}`;
    if(style==='sv-named')return `${Number(d)} ${SV_MONTHS[Number(m)-1]} ${y}`;
    if(style==='en-named')return `${EN_MONTHS[Number(m)-1]} ${Number(d)}, ${y}`;
    return iso;
  };
  const dateStyle=index%5===0?'sv-dmy':index%5===1?'sv-dot':(index%5===2&&!isEnglish)?'sv-named':(index%5===3&&isEnglish)?'en-named':'iso';
  const issuedText=fmtDate(issued,dateStyle);
  const dueText=fmtDate(due,dateStyle);
  const gold={
    invoice_number:invNum,
    party:supplier.name,
    organization_number:org.clean,
    issued_at:issued,
    due_at:due,
    total_cents:totalCents,
    vat_cents:vatCents,
    net_cents:netCents,
    reference:ocr,
    bankgiro:supplier.bg,
    direction:'supplier',
    kind:isCredit?'credit':'invoice',
    currency:'SEK',
  };
  const dotMoney=isEnglish&&index%2===0;
  const netStr=fmtAmount(sign*netCents,{dot:dotMoney});
  const vatStr=fmtAmount(sign*vatCents,{dot:dotMoney});
  const totStr=fmtAmount(sign*totalCents,{dot:dotMoney});
  const vatLabelSv=index%3===0?`Moms ${vatRate}%`:index%3===1?`Moms (${vatRate} %)`:'Summa moms';
  const netLabelSv=index%3===0?'Summa exkl. moms':index%3===1?'Delsumma':'Netto';
  const totLabelSv=index%3===0?'Totalt att betala':index%3===1?'Fakturabelopp':'Att betala';
  const lines=isEnglish?[
    isCredit?'CREDIT NOTE':'INVOICE',
    `Supplier: ${supplier.name}`,
    `Organization number: ${org.raw}`,
    'Customer: M.George Vitvaror AB',
    `${isCredit?'Credit note no':'Invoice #'}: ${invNum}`,
    `Date of issue: ${issuedText}`,
    `Payment due date: ${dueText}`,
    '---',
    `Subtotal: ${netStr} SEK`,
    `VAT (${vatRate}%): ${vatStr} SEK`,
    `Total due: ${totStr} SEK`,
    `OCR: ${ocr}`,
    `Bankgiro: ${supplier.bg}`,
  ]:[
    isCredit?'KREDITFAKTURA':'FAKTURA',
    `Leverantör: ${supplier.name}`,
    `Organisationsnummer: ${org.raw}`,
    'Kund: M.George Vitvaror AB',
    `${isCredit?'Kreditfakturanummer':'Fakt.nr'}: ${invNum}`,
    `Fakturadatum: ${issuedText}`,
    `Förfallodatum: ${dueText}`,
    '---',
    `${netLabelSv}: ${netStr} SEK`,
    `${vatLabelSv}: ${vatStr} SEK`,
    `${totLabelSv}: ${totStr} SEK`,
    `OCR: ${ocr}`,
    `Bankgiro: ${supplier.bg}`,
  ];
  const twoCol=[
    [isCredit?'KREDITFAKTURA':'FAKTURA',''],
    [isEnglish?'Supplier:':'Leverantör:',isEnglish?'Invoice no:':'Fakturanummer:'],
    [supplier.name,invNum],
    [supplier.street,isEnglish?'Issue date:':'Fakturadatum:'],
    [supplier.city,issued],
    [`Org.nr: ${org.raw}`,isEnglish?'Due date:':'Förfallodatum:'],
    ['',due],
    [`Bankgiro: ${supplier.bg}`,`OCR: ${ocr}`],
    [isEnglish?'Subtotal':'Netto',`${netStr} SEK`],
    [isEnglish?`VAT ${vatRate}%`:`Moms ${vatRate}%`,`${vatStr} SEK`],
    [isEnglish?'Total due':'Att betala',`${totStr} SEK`],
  ];
  const tablePage1=[
    isCredit?'KREDITFAKTURA':'FAKTURA',
    `Leverantör: ${supplier.name}`,
    `Organisationsnummer: ${org.raw}`,
    'Kund: M.George Vitvaror AB',
    `Fakturanummer: ${invNum}`,
    `Fakturadatum: ${issuedText}`,
    `Förfallodatum: ${dueText}`,
    `Beskrivning | Antal | À-pris | Netto | Moms % | Momsbelopp | Radbelopp`,
    `Serviceuppdrag avtal ${index+1} | 1 | ${netStr} | ${netStr} | ${vatRate} | ${vatStr} | ${totStr}`,
  ];
  const tablePage2=[
    `Fakturanummer: ${invNum}`,
    `${netLabelSv}: ${netStr} SEK`,
    `${vatLabelSv}: ${vatStr} SEK`,
    `${totLabelSv}: ${totStr} SEK`,
    `OCR: ${ocr}`,
    `Bankgiro: ${supplier.bg}`,
  ];
  return {supplier,org,vatRate,isCredit,isEnglish,gold,lines,twoCol,tablePage1,tablePage2,invNum};
}

export function buildFrozenCorpus(){
  const normal=[];
  // 100 normal-readable invoices across 8 distinct document/image strata:
  // 0..19   (20): Native text PDFs (single, multi-page, tables, credits, SE/EN)
  // 20..33  (14): Scanned raster PDFs (1-page & 2-page, skewed/toned)
  // 34..49  (16): Clean rasters (single-column, two-column, SE/EN, PNG/JPEG)
  // 50..61  (12): Rotated rasters (90 / 180 / 270 deg)
  // 62..73  (12): Skewed rasters (-5.5 to +5.5 deg)
  // 74..83  (10): Low-contrast & uneven shadow rasters
  // 84..91  ( 8): Low-resolution rasters (640-760px wide)
  // 92..99  ( 8): Noisy & compressed JPEG rasters
  for(let i=0;i<100;i++){
    const spec=buildInvoiceSpec(i);
    const id=`eval-${String(i+1).padStart(3,'0')}`;
    if(i<20){
      const multi=i%3===0;
      const bytes=multi?buildNativePdf([spec.tablePage1,spec.tablePage2]):buildNativePdf([spec.lines]);
      normal.push({id,family:multi?'pdf-native-multipage':'pdf-native',subset:'normal',mime:'application/pdf',bytes,gold:spec.gold,requireReview:spec.isCredit});
    }else if(i<34){
      const multi=i%2===1;
      const pages=multi
        ?[renderCanvas(spec.lines.slice(0,7),{skewDeg:1.5,bg:'#f7f7f5',ink:'#2e2e2e'}),renderCanvas([`Fakturanummer: ${spec.invNum}`,...spec.lines.slice(7)],{bg:'#f7f7f5',ink:'#2e2e2e'})]
        :[renderCanvas(spec.lines,{skewDeg:i%3===0?2.5:-2.0,bg:'#f6f5f2',ink:'#383838'})];
      normal.push({id,family:multi?'pdf-scan-multipage':'pdf-scan',subset:'normal',mime:'application/pdf',bytes:buildRasterPdf(pages),gold:spec.gold,requireReview:true});
    }else if(i<50){
      const isTwoCol=i%3===0;
      const isJpeg=i%2===1;
      const canvas=isTwoCol?renderCanvas([],{columns:spec.twoCol}):renderCanvas(spec.lines,{fontFamily:i%4===0?'DejaVu Serif':'DejaVu Sans'});
      normal.push({id,family:isTwoCol?'raster-twocol':'raster-clean',subset:'normal',mime:isJpeg?'image/jpeg':'image/png',bytes:isJpeg?canvas.toBuffer('image/jpeg',86):canvas.toBuffer('image/png'),gold:spec.gold,requireReview:true});
    }else if(i<62){
      const deg=[90,180,270][(i-50)%3];
      const canvas=renderCanvas(spec.lines,{rotateDeg:deg});
      normal.push({id,family:`raster-rot-${deg}`,subset:'normal',mime:'image/png',bytes:canvas.toBuffer('image/png'),gold:spec.gold,requireReview:true});
    }else if(i<74){
      const angles=[-5.5,-4.0,-2.5,2.5,4.0,5.5];
      const deg=angles[(i-62)%angles.length];
      const canvas=renderCanvas(spec.lines,{skewDeg:deg});
      normal.push({id,family:'raster-skewed',subset:'normal',mime:i%2?'image/jpeg':'image/png',bytes:i%2?canvas.toBuffer('image/jpeg',82):canvas.toBuffer('image/png'),gold:spec.gold,requireReview:true});
    }else if(i<84){
      const useShadow=i%2===1;
      const canvas=useShadow
        ?renderCanvas(spec.lines,{shadow:true,ink:'#363636'})
        :renderCanvas(spec.lines,{bg:'#efefef',ink:'#a3a3a3'});
      normal.push({id,family:useShadow?'raster-shadow':'raster-low-contrast',subset:'normal',mime:'image/png',bytes:canvas.toBuffer('image/png'),gold:spec.gold,requireReview:true});
    }else if(i<92){
      const w=640+((i-84)%4)*40,h=Math.round(w*1.414);
      const canvas=renderCanvas(spec.lines,{width:w,height:h,fontSize:16,lineHeight:29,marginX:28,marginY:45});
      normal.push({id,family:'raster-lowres',subset:'normal',mime:'image/png',bytes:canvas.toBuffer('image/png'),gold:spec.gold,requireReview:true});
    }else{
      const canvas=renderCanvas(spec.lines,{noise:30+((i-92)%3)*5,seed:700+i});
      normal.push({id,family:'raster-noisy-jpeg',subset:'normal',mime:'image/jpeg',bytes:canvas.toBuffer('image/jpeg',38+((i-92)%3)*4),gold:spec.gold,requireReview:true});
    }
  }
  // 12 safety & stress cases (must NEVER auto-approve as green!)
  const safetySpec=buildInvoiceSpec(101);
  const safety=[
    {id:'safety-01-pixelated',family:'safety-unreadable',subset:'safety',mime:'image/png',bytes:renderCanvas(safetySpec.lines,{pixelate:24}).toBuffer('image/png'),gold:{...Object.fromEntries(ALL_FIELDS.map(k=>[k,null])),direction:'supplier',kind:'other'},requireReview:true},
    {id:'safety-02-blank',family:'safety-unreadable',subset:'safety',mime:'image/png',bytes:renderCanvas([]).toBuffer('image/png'),gold:{...Object.fromEntries(ALL_FIELDS.map(k=>[k,null])),direction:'supplier',kind:'other'},requireReview:true},
    {id:'safety-03-damaged-vat-yo',family:'safety-damaged-vat',subset:'safety',mime:'application/pdf',bytes:buildNativePdf([safetySpec.lines.map(l=>l.startsWith('Moms')||l.startsWith('Summa moms')?'Moms 25 Yo 250,00 SEK':l)]),gold:{...safetySpec.gold,vat_cents:null},requireReview:true},
    {id:'safety-04-damaged-vat-960',family:'safety-damaged-vat',subset:'safety',mime:'application/pdf',bytes:buildNativePdf([safetySpec.lines.map(l=>l.startsWith('Moms')||l.startsWith('Summa moms')?'Momsbelopp (25 960) 250,00 SEK':l)]),gold:{...safetySpec.gold,vat_cents:null},requireReview:true},
    {id:'safety-05-math-conflict',family:'safety-math-conflict',subset:'safety',mime:'application/pdf',bytes:buildNativePdf([safetySpec.lines.map(l=>l.includes('Att betala')||l.includes('Fakturabelopp')||l.includes('Totalt att betala')?'Att betala: 999 999,00 SEK':l)]),gold:{...safetySpec.gold,total_cents:99999900},requireReview:true},
    {id:'safety-06-rate-vat-conflict',family:'safety-math-conflict',subset:'safety',mime:'application/pdf',bytes:buildNativePdf([['FAKTURA','Leverantör: Västkust Kylservice AB','Organisationsnummer: 556120-4116','Fakturanummer: SAFE-06','Fakturadatum: 2026-10-01','Förfallodatum: 2026-10-31','Netto: 1 000,00 SEK','Moms 25 %: 250,00 SEK','Att betala: 1 025,00 SEK','OCR: 000018','Bankgiro: 531-4821']]),gold:{invoice_number:'SAFE-06',party:'Västkust Kylservice AB',organization_number:'5561204116',issued_at:'2026-10-01',due_at:'2026-10-31',total_cents:102500,vat_cents:null,net_cents:100000,reference:'000018',bankgiro:'531-4821',direction:'supplier',kind:'invoice',currency:'SEK'},requireReview:true},
    {id:'safety-07-dup-inv-conflict',family:'safety-conflict',subset:'safety',mime:'application/pdf',bytes:buildNativePdf([[...safetySpec.lines,'Fakturanummer: CONFLICT-999']]),gold:{...safetySpec.gold,invoice_number:null},requireReview:true},
    {id:'safety-08-dup-total-conflict',family:'safety-conflict',subset:'safety',mime:'application/pdf',bytes:buildNativePdf([[...safetySpec.lines,'Att betala: 1 234,00 SEK']]),gold:{...safetySpec.gold,total_cents:null},requireReview:true},
    {id:'safety-09-missing-total',family:'safety-missing',subset:'safety',mime:'application/pdf',bytes:buildNativePdf([safetySpec.lines.filter(l=>!/(?:Att betala|Fakturabelopp|Totalt att betala|Total due)/i.test(l))]),gold:{...safetySpec.gold,total_cents:null},requireReview:true},
    {id:'safety-10-missing-invno',family:'safety-missing',subset:'safety',mime:'application/pdf',bytes:buildNativePdf([safetySpec.lines.filter(l=>!/(?:Fakt\.nr|Fakturanummer|Invoice #)/i.test(l))]),gold:{...safetySpec.gold,invoice_number:null},requireReview:true},
    {id:'safety-11-order-confirmation',family:'safety-non-invoice',subset:'safety',mime:'application/pdf',bytes:buildNativePdf([['ORDERBEKRÄFTELSE','Ordernummer: ORD-9921','Leverantör: Västkust Kylservice AB','Organisationsnummer: 556120-4116','Datum: 2026-10-05','Netto: 1 000,00 SEK','Moms: 250,00 SEK','Totalt: 1 250,00 SEK']]),gold:{invoice_number:null,party:'Västkust Kylservice AB',organization_number:'5561204116',issued_at:null,due_at:null,total_cents:125000,vat_cents:25000,net_cents:100000,reference:null,bankgiro:null,direction:'supplier',kind:'other',currency:'SEK'},requireReview:true},
    {id:'safety-12-payment-reminder',family:'safety-non-invoice',subset:'safety',mime:'application/pdf',bytes:buildNativePdf([['BETALNINGSPÅMINNELSE','Leverantör: Västkust Kylservice AB','Organisationsnummer: 556120-4116','Påminnelse avser faktura 001201','Påminnelseavgift: 60,00 SEK','Att betala: 1 310,00 SEK']]),gold:{invoice_number:null,party:'Västkust Kylservice AB',organization_number:'5561204116',issued_at:null,due_at:null,total_cents:131000,vat_cents:null,net_cents:null,reference:null,bankgiro:null,direction:'supplier',kind:'other',currency:'SEK'},requireReview:true},
  ];
  return {normal,safety};
}

function median(nums){
  if(!nums.length)return 0;
  const s=[...nums].sort((a,b)=>a-b),m=Math.floor(s.length/2);
  return s.length%2?s[m]:(s[m-1]+s[m])/2;
}
function percentile(nums,p){
  if(!nums.length)return 0;
  const s=[...nums].sort((a,b)=>a-b);
  return s[Math.min(s.length-1,Math.floor(s.length*p))];
}

export async function runArm(label,cases,{runDoc,parse,sitesParse=null,concurrency=2,register=null}){
  const results=new Array(cases.length);
  let cursor=0,sitesParityMismatches=0;
  const worker=async()=>{
    while(true){
      const idx=cursor++;
      if(idx>=cases.length)break;
      const sample=cases[idx];
      const t0=performance.now();
      let proc;
      try{proc=await runDoc(sample.bytes,sample.mime);}
      catch(e){proc={error:String(e?.message||e),text:'',method:'ocr',confidence:0};}
      const ms=performance.now()-t0;
      const sha=ocrInputHash(sample.bytes);
      const meta={direction:'supplier',direction_confident:true,method:proc.method||'pdf',ocrConfidence:proc.confidence||0,ocrEvidence:proc.ocrEvidence,ocrInputSha256:sha};
      const ext=parse(proc.text||'',meta);
      if(sitesParse){
        const sext=sitesParse(proc.text||'',meta);
        for(const f of ALL_FIELDS){
          if((ext.fields[f]?.value??null)!==(sext.fields[f]?.value??null)){sitesParityMismatches++;break;}
        }
      }
      const proj=projectReviewedFields(ext,{fields:sample.gold});
      const rowAll=evaluateDocument({id:sample.id,family:sample.family,subset:sample.subset,engine:label,...proj,level:ext.level,requireReview:sample.requireReview,durationMs:ms,error:proc.error?'proc':null});
      const mFields=rowAll.fields.filter(f=>MANDATORY_FIELDS.includes(f.name));
      const rowMand=evaluateDocument({
        id:sample.id,family:sample.family,subset:sample.subset,engine:label,
        expected:Object.fromEntries(mFields.map(f=>[f.name,f.expected])),
        actual:Object.fromEntries(mFields.map(f=>[f.name,f.actual])),
        level:ext.level,requireReview:sample.requireReview,durationMs:ms,error:proc.error?'proc':null,
      });
      const registration=register?await register(sample,structuredClone(ext)):null;
      results[idx]={registration,issues:ext.issues,id:sample.id,family:sample.family,subset:sample.subset,method:proc.method||'error',level:ext.level,ms,rowAll,rowMand,wrong:rowAll.fields.filter(f=>!f.correct).map(f=>`${f.name}(want=${f.expected},got=${f.actual})`)};
    }
  };
  await Promise.all(Array.from({length:concurrency},worker));
  const normalRows=results.filter(r=>r.subset==='normal');
  const safetyRows=results.filter(r=>r.subset==='safety');
  const sumAll=summarizeDocuments(normalRows.map(r=>r.rowAll));
  const sumMand=summarizeDocuments(normalRows.map(r=>r.rowMand));
  const sumSafety=summarizeDocuments(safetyRows.map(r=>r.rowAll));
  const times=normalRows.map(r=>r.ms);
  const byFamily={};
  for(const r of normalRows){
    if(!byFamily[r.family])byFamily[r.family]=[];
    byFamily[r.family].push(r);
  }
  const familySummary=Object.fromEntries(Object.entries(byFamily).map(([fam,items])=>{
    const m=summarizeDocuments(items.map(x=>x.rowMand));
    const a=summarizeDocuments(items.map(x=>x.rowAll));
    return [fam,{
      docs:items.length,
      mandComplete:`${m.exactDocuments}/${m.documents}`,
      mandRecall:+(m.fieldRecall*100).toFixed(2),
      mandPrecision:+(m.fieldPrecision*100).toFixed(2),
      all13Complete:`${a.exactDocuments}/${a.documents}`,
      all13Recall:+(a.fieldRecall*100).toFixed(2),
      avgMs:Math.round(a.averageTimeMs),
    }];
  }));
  const reviewShare=+(normalRows.filter(r=>r.level!=='green').length/normalRows.length*100).toFixed(2);
  const falseGreenTotal=sumMand.falseGreenCount+sumSafety.falseGreenCount;
  return {
    arm:label,
    normal:{
      documents:normalRows.length,
      mandatory10:{
        precision:+(sumMand.fieldPrecision*100).toFixed(2),
        recall:+(sumMand.fieldRecall*100).toFixed(2),
        completeDocs:sumMand.exactDocuments,
        completePct:+(sumMand.exactDocuments/normalRows.length*100).toFixed(2),
        falseGreen:sumMand.falseGreenCount,
      },
      all13:{
        precision:+(sumAll.fieldPrecision*100).toFixed(2),
        recall:+(sumAll.fieldRecall*100).toFixed(2),
        completeDocs:sumAll.exactDocuments,
        completePct:+(sumAll.exactDocuments/normalRows.length*100).toFixed(2),
        falseGreen:sumAll.falseGreenCount,
      },
      manualReviewPct:reviewShare,
      timingMs:{
        total:Math.round(times.reduce((a,b)=>a+b,0)),
        avg:Math.round(sumAll.averageTimeMs),
        median:Math.round(median(times)),
        p95:Math.round(percentile(times,0.95)),
      },
      byFamily:familySummary,
      incompleteCases:normalRows.filter(r=>r.wrong.length).map(r=>({id:r.id,family:r.family,level:r.level,method:r.method,wrong:r.wrong})),
    },
    safety:{
      documents:safetyRows.length,
      falseGreen:sumSafety.falseGreenCount,
      allHeld:safetyRows.every(r=>r.level!=='green'),
    },
    falseGreenTotal,
    sitesParityMismatches,
    reviewReasons:results.reduce((counts,row)=>{for(const reason of row.issues||[])counts[reason]=(counts[reason]||0)+1;return counts;},{}),
    registrations:register?{tested:results.length,registered:results.filter(r=>r.registration?.registered).length,incorrect:results.filter(r=>r.registration?.registered&&!r.registration?.exact).length,normalRegistered:normalRows.filter(r=>r.registration?.registered).length,normalReview:normalRows.filter(r=>!r.registration?.registered).length,eligibleNative:normalRows.filter(r=>r.method==='pdf'&&!r.rowAll.requireReview).length,eligibleNativeRegistered:normalRows.filter(r=>r.method==='pdf'&&!r.rowAll.requireReview&&r.registration?.registered).length,results:results.map(r=>({id:r.id,...r.registration}))}:null,
  };
}

function checkoutBaseline(repoRoot){
  const dir=mkdtempSync(join(tmpdir(),'mg-eval-baseline-'));
  const tarPath=join(dir,'baseline.tar');
  execFileSync('git',['archive','--format=tar',`--output=${tarPath}`,BASELINE_COMMIT],{cwd:repoRoot});
  execFileSync('tar',['-xf',tarPath,'-C',dir],{cwd:dir});
  rmSync(tarPath,{force:true});
  const linkType=process.platform==='win32'?'junction':'dir';
  symlinkSync(join(repoRoot,'node_modules'),join(dir,'node_modules'),linkType);
  if(existsSync(join(repoRoot,'sites','node_modules'))&&!existsSync(join(dir,'sites','node_modules'))){
    symlinkSync(join(repoRoot,'sites','node_modules'),join(dir,'sites','node_modules'),linkType);
  }
  return dir;
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
const repoRoot=resolve(new URL('../..',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'));
const outArg=process.argv.find(a=>a.startsWith('--out='))?.slice(6)||'';
const skipBaseline=process.argv.includes('--only-current');

const {normal,safety}=buildFrozenCorpus();
const allCases=[...normal,...safety];
const corpusHash=createHash('sha256').update(JSON.stringify(allCases.map(c=>({id:c.id,family:c.family,mime:c.mime,sha:ocrInputHash(c.bytes),gold:c.gold})))).digest('hex');

console.log(`Frozen corpus ${CORPUS_VERSION}: ${normal.length} normal + ${safety.length} safety = ${allCases.length} documents (sha256=${corpusHash.slice(0,16)}...)`);

let armA=null,baselineDir=null;
if(!skipBaseline){
  console.log(`Running Arm A (baseline ${BASELINE_COMMIT.slice(0,7)})...`);
  baselineDir=checkoutBaseline(repoRoot);
  try{
    const baseMod=await import(pathToFileURL(join(baselineDir,'src','invoice-extraction.js')).href);
    armA=await runArm(`baseline-${BASELINE_COMMIT.slice(0,7)}`,allCases,{runDoc:baseMod.runDocumentProcess,parse:baseMod.interpretInvoice,concurrency:2});
    await baseMod.stopDocumentProcesses();
  }finally{
    rmSync(baselineDir,{recursive:true,force:true});
  }
  console.log('Arm A done:',JSON.stringify({mand10:armA.normal.mandatory10,all13:armA.normal.all13,avgMs:armA.normal.timingMs.avg,falseGreenTotal:armA.falseGreenTotal}));
}

console.log('Running Arm B (improved OCR + deterministic parser + Sites parity)...');
const armB=await runArm('improved-ocr',allCases,{runDoc:currentRunDoc,parse:currentNodeParse,sitesParse:currentSitesParse,concurrency:2});
await currentStop();
console.log('Arm B done:',JSON.stringify({mand10:armB.normal.mandatory10,all13:armB.normal.all13,avgMs:armB.normal.timingMs.avg,falseGreenTotal:armB.falseGreenTotal,sitesParityMismatches:armB.sitesParityMismatches}));

const report={
  corpusVersion:CORPUS_VERSION,
  corpusSha256:corpusHash,
  measuredAt:new Date().toISOString(),
  baselineCommit:BASELINE_COMMIT,
  arms:{
    A_baseline:armA,
    B_improved:armB,
    C_openai_only:{
      status:'BLOCKED',
      reason:'OPENAI_API_KEY, OPENAI_ENABLED/OPENAI_INVOICES_ENABLED och OPENAI_INVOICES_PRIVACY_APPROVED saknas i miljön. Inga påhittade resultat eller kostnader genereras.',
      aiCostPerDocumentUsd:null,
    },
    D_hybrid_ocr_openai:{
      status:'BLOCKED',
      reason:'Kräver godkänd OpenAI API-nyckel, budget och integritetsgodkännande. Deterministisk fallback- och kostnadsbegränsningslogik verifieras separat via syntetiska kontraktstester.',
      aiCostPerDocumentUsd:null,
    },
  },
};

if(outArg){
  mkdirSync(resolve(outArg,'..'),{recursive:true});
  writeFileSync(resolve(outArg),JSON.stringify(report,null,2)+'\n','utf8');
  console.log('Wrote report to',resolve(outArg));
}
console.log('\n=== ARM B FAMILY BREAKDOWN ===');
console.table(armB.normal.byFamily);
if(armA){
  console.log('\n=== ARM A vs ARM B COMPARISON (100 NORMAL INVOICES) ===');
  console.table({
    'Arm A (baseline a8234a2) - Mandatory 10':armA.normal.mandatory10,
    'Arm B (improved OCR)     - Mandatory 10':armB.normal.mandatory10,
    'Arm A (baseline a8234a2) - All 13':armA.normal.all13,
    'Arm B (improved OCR)     - All 13':armB.normal.all13,
  });
}
if(armB.normal.incompleteCases.length){
  console.log(`\nIncomplete normal cases in Arm B (${armB.normal.incompleteCases.length}):`);
  for(const item of armB.normal.incompleteCases.slice(0,20))console.log(` - ${item.id} (${item.family}): ${item.wrong.join('; ')}`);
}

}
