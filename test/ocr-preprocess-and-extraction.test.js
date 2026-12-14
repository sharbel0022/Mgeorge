import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {createCanvas} from '@napi-rs/canvas';
import {adaptiveOcrTargetSize,preprocessCanvasForOcr,rotateCanvas90} from '../sites/lib/ocr-preprocess.js';
import {reconstructOcrLayout} from '../sites/lib/ocr-layout.js';
import {interpretInvoice as nodeParse} from '../src/invoice-extraction.js';
import {word,observation,allWords} from './helpers/ocr-layout-fixtures.mjs';

const dataMod=src=>'data:text/javascript;base64,'+Buffer.from(src).toString('base64');
const domainJs=dataMod(stripTypeScriptTypes(readFileSync(new URL('../sites/lib/domain.ts',import.meta.url),'utf8'),{mode:'transform'}).replace(/(['"])(\.\/[^'"]+)\1/g,(_,q,n)=>JSON.stringify(new URL('../sites/lib/'+n.slice(2),import.meta.url).href)));
const sitesFieldsUrl=dataMod(readFileSync(new URL('../sites/lib/invoice-fields.js',import.meta.url),'utf8').replace(/(['"])(\.\/[^'"]+)\1/g,(_,q,n)=>JSON.stringify(n==='./domain'?domainJs:new URL('../sites/lib/'+n.slice(2),import.meta.url).href)));
const {interpretInvoice:sitesParse}=await import(sitesFieldsUrl);

const makeCanvas=(w,h)=>createCanvas(w,h);

test('adaptiveOcrTargetSize upscales low-res images and respects the 12M pixel cap',()=>{
  const small=adaptiveOcrTargetSize(620,877);
  assert.ok(small.scale>=1.5&&small.scale<=3);
  assert.ok((small.width+small.padding*2)*(small.height+small.padding*2)<=12_000_000);
  const large=adaptiveOcrTargetSize(3000,3500);
  assert.equal(large.scale,1);
  assert.ok(large.width*large.height<=12_000_000);
  assert.throws(()=>adaptiveOcrTargetSize(4000,4000),/pixels/);
});

test('preprocessCanvasForOcr detects blank pages, stretches low contrast and corrects skew',()=>{
  const blank=createCanvas(800,600);
  const bctx=blank.getContext('2d');
  bctx.fillStyle='#ffffff';bctx.fillRect(0,0,800,600);
  const blankRes=preprocessCanvasForOcr(blank,makeCanvas);
  assert.equal(blankRes.metrics.blank,true);

  const skewed=createCanvas(1000,1200);
  const sctx=skewed.getContext('2d');
  sctx.fillStyle='#ededed';sctx.fillRect(0,0,1000,1200);
  sctx.save();sctx.translate(500,600);sctx.rotate(4*Math.PI/180);sctx.translate(-500,-600);
  sctx.fillStyle='#969696';sctx.font='30px sans-serif';
  for(let i=0;i<14;i++)sctx.fillText(`Fakturanummer: 0048${i} Leverantör Exempel AB 4 000,00 SEK`,70,120+i*65);
  sctx.restore();
  const res=preprocessCanvasForOcr(skewed,makeCanvas);
  assert.equal(res.metrics.blank,false);
  assert.ok(Math.abs(res.metrics.skewDeg-4)<=1.5,`expected detected skew near +4 deg, got ${res.metrics.skewDeg}`);
  assert.ok(res.canvas.width>skewed.width);

  const rot90=rotateCanvas90(skewed,90,makeCanvas);
  assert.equal(rot90.width,skewed.height);
  assert.equal(rot90.height,skewed.width);
});

test('reconstructOcrLayout groups unobstructed two-column party block without losing words',()=>{
  const source=observation([
    [word('Leverantör',40,100)],
    [word('Fakturanummer',500,100)],
    [word('Nordisk',40,136),word('Verkstad',104,136),word('AB',176,136)],
    [word('004812',500,136)],
    [word('Industrivägen',40,172),word('14',152,172)],
    [word('Fakturadatum',500,172)],
    [word('112',40,208),word('45',72,208),word('Stockholm',96,208)],
    [word('2026-09-10',500,208)],
    [word('Org.nr:',40,244),word('556016-0680',104,244)],
  ],{gap:'\n\n'});
  const original=allWords(source.blocks);
  const layout=reconstructOcrLayout(source.text,source.blocks);
  assert.equal(layout.reconstructed,true);
  const kept=allWords(layout.blocks);
  assert.equal(kept.length,original.length);
  for(const item of original)assert.ok(kept.includes(item));
  const parsed=nodeParse(layout.text,{direction:'supplier',direction_confident:true,method:'ocr',ocrConfidence:94});
  assert.equal(parsed.fields.party.value,'Nordisk Verkstad AB');
  assert.equal(parsed.fields.organization_number.value,'5560160680');
  assert.equal(parsed.fields.invoice_number.value,'004812');
  assert.equal(parsed.fields.issued_at.value,'2026-09-10');
});

for(const [engine,parse] of [['Node',nodeParse],['Sites',sitesParse]]){
  test(`${engine}: expanded SE/EN labels, VAT rates, named dates and credit notes maintain full safety`,()=>{
    const swedish=`FAKTURA
Leverantör: Skandiaservice AB
Org.nr: 556016-0680
Fakt.nr: 007412
Fakt.datum: 5 oktober 2026
Förfallod.: 4 november 2026
Delsumma: 2 000,00 SEK
Moms 25 %: 500,00 SEK
Totalt att betala: 2 500,00 SEK
OCR: 000018
Bankgiro: 512-3456
Moms 25 % beräknas på nettobeloppet.`;
    const sv=parse(swedish,{direction:'supplier',direction_confident:true,method:'pdf'});
    assert.equal(sv.fields.invoice_number.value,'007412');
    assert.equal(sv.fields.issued_at.value,'2026-10-05');
    assert.equal(sv.fields.due_at.value,'2026-11-04');
    assert.equal(sv.fields.net_cents.value,200000);
    assert.equal(sv.fields.vat_cents.value,50000);
    assert.equal(sv.fields.total_cents.value,250000);
    assert.equal(sv.level,'green');

    const english=`INVOICE
Supplier: Nordic Cloud Services AB
Organization number: 556016-0680
Invoice #: EN-00812
Date of issue: October 5, 2026
Payment due date: November 4, 2026
Subtotal: 1 000,00 SEK
VAT (12%): 120,00 SEK
Total due: 1 120,00 SEK
Payment reference: EN-00812
Bankgiro: 512-3456`;
    const en=parse(english,{direction:'supplier',direction_confident:true,method:'pdf'});
    assert.equal(en.fields.invoice_number.value,'EN-00812');
    assert.equal(en.fields.issued_at.value,'2026-10-05');
    assert.equal(en.fields.due_at.value,'2026-11-04');
    assert.equal(en.fields.net_cents.value,100000);
    assert.equal(en.fields.vat_cents.value,12000);
    assert.equal(en.fields.total_cents.value,112000);
    assert.equal(en.level,'green');

    // Contradictory rate-qualified VAT must remain null and red.
    const badVat=swedish.replace('Totalt att betala: 2 500,00 SEK','Totalt att betala: 2 025,00 SEK');
    const bad=parse(badVat,{direction:'supplier',direction_confident:true,method:'pdf'});
    assert.equal(bad.fields.vat_cents.value,null);
    assert.equal(bad.level,'red');

    // Damaged VAT percentage text without % must never be repaired.
    const damaged=swedish.replace('Moms 25 %: 500,00 SEK','Moms 25 Yo 500,00 SEK');
    const dmg=parse(damaged,{direction:'supplier',direction_confident:true,method:'ocr',ocrConfidence:95});
    assert.equal(dmg.fields.vat_cents.value,null);
    assert.notEqual(dmg.level,'green');
  });
}
