import {randomUUID} from 'node:crypto';
import {audit,getSettings,matchingSuggestions,invoiceReferenceContext,invoiceReferenceOriginal,invoiceReferenceProjection} from './db.js';
import {extractInvoice,interpretInvoice,fieldNames,validateInvoiceValues} from './invoice-extraction.js';
import {digest} from './security.js';

const failure=(message,status=409)=>Object.assign(new Error(message),{status});
const identity=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const legalFormRoot=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\b(?:aktiebolag(?:et)?|ab|handelsbolag|hb|kommanditbolag|kb)\b/gu,'').replace(/[^\p{L}\p{N}]/gu,'');
const invoiceNumber=s=>String(s||'').normalize('NFKC').trim().toUpperCase();
const intactOriginal=doc=>!!doc?.content&&/^[a-f0-9]{64}$/.test(doc.fingerprint||'')&&digest(doc.content)===doc.fingerprint;
/** Reuse only previously human-approved counterparties verified by exact organization number. Never guesses by similar name alone. */
export function lookupVerifiedCounterparty(db,v){
  const org=String(v.organization_number||'').replace(/[- ]/g,'');
  if(!/^\d{10}$/.test(org)||!['customer','supplier'].includes(v.direction))return {trusted:[],exactOrgMatches:[]};
  const candidates=db.prepare('SELECT * FROM invoices WHERE direction=? AND organization_number=?').all(v.direction,org);
  if(!candidates.length)return {trusted:[],exactOrgMatches:[]};
  const exactOrgMatches=[],trusted=[];
  // Presence in the invoice table alone is not a verification. Reuse only a
  // human-approved identity/account whose original and approved values remain.
  for(const row of db.prepare("SELECT details FROM audit_events WHERE action='invoice_review_approved' ORDER BY rowid DESC").all()){
    let review;try{review=JSON.parse(row.details);}catch{continue;}
    const i=candidates.find(candidate=>candidate.id===review.invoice_id),approved=review.values;
    if(!i||!approved||['direction','party','bankgiro','currency'].some(key=>String(approved[key]||'').trim()!==String(i[key]||''))||identity(approved.organization_number)!==identity(i.organization_number))continue;
    const original=db.prepare("SELECT content,fingerprint FROM documents WHERE id=? AND invoice_id=? AND status='registered'").get(review.id,i.id);
    if(!intactOriginal(original))continue;
    exactOrgMatches.push(i);
    if(v.party&&(identity(i.party)===identity(v.party)||legalFormRoot(i.party)&&legalFormRoot(i.party)===legalFormRoot(v.party)))trusted.push(i);
  }
  return {trusted,exactOrgMatches};
}
function automaticRegistrationIssues(db,v){
  const issues=[],{trusted}=lookupVerifiedCounterparty(db,v);
  if(!trusted.length)issues.push('Ny eller okänd motpart behöver granskas.');
  else if(!v.bankgiro||new Set(trusted.map(i=>i.bankgiro)).size!==1||trusted.some(i=>i.bankgiro!==v.bankgiro||i.currency!==v.currency))issues.push('Bankgiro eller valuta avviker från den verifierade motparten. Kontrollera betalningskontot.');
  if(v.vat_cents==null||v.net_cents==null)issues.push('Moms och nettobelopp behöver kontrolleras före automatisk registrering.');
  if(v.kind!=='invoice')issues.push('Dokumenttypen behöver granskas före registrering.');
  return issues;
}
export function duplicateCandidates(db,v){
  return db.prepare('SELECT * FROM invoices WHERE direction=? AND kind=?').all(v.direction,v.kind).filter(i=>invoiceNumber(v.invoice_number)===invoiceNumber(i.invoice_number)&&(v.organization_number&&i.organization_number?identity(v.organization_number)===identity(i.organization_number):identity(v.party)===identity(i.party)));
}
export async function analyzeDocument(db,id,{extract=extractInvoice,authorize=()=>{}}={}){
  const doc=db.prepare('SELECT * FROM documents WHERE id=?').get(id);
  if(!doc)throw failure('Underlaget saknas',404);
  if(doc.invoice_id||doc.status==='dismissed')return JSON.parse(doc.extraction);
  const metadata=JSON.parse(doc.metadata);
  let extraction=intactOriginal(doc)?await extract(Buffer.from(doc.content),doc.mime_type,metadata):interpretInvoice('',metadata);
  authorize();
  // The source may have been registered or dismissed while OCR ran.
  const current=db.prepare('SELECT * FROM documents WHERE id=?').get(id);
  if(!current||current.invoice_id||current.status==='dismissed')return extraction;
  if(!intactOriginal(doc)||!intactOriginal(current)||current.fingerprint!==doc.fingerprint){
    extraction={...interpretInvoice('',metadata),level:'red',issues:['Originalunderlaget kunde inte integritetskontrolleras. Kontrollera originalet före ny tolkning.']};
  }else extraction.processing={...extraction.processing,sha256:doc.fingerprint};
  if((process.env.OPENAI_ENABLED??process.env.OPENAI_INVOICES_ENABLED)==='true'&&intactOriginal(current)&&current.fingerprint===doc.fingerprint){
    const {enrichNodeInvoice}=await import('./openai-invoice-integration.js');
    extraction=await enrichNodeInvoice(db,current,extraction,{authorize});
    authorize();
  }
  const v=Object.fromEntries(fieldNames.map(k=>[k,extraction.fields[k].value]));
  const duplicates=duplicateCandidates(db,v);extraction.duplicate_invoice_ids=duplicates.map(i=>i.id);
  if(duplicates.length){extraction.level='yellow';extraction.issues.push('Fakturan verkar redan registrerad. Kontrollera och komplettera originalposten.');}
  const registrationIssues=automaticRegistrationIssues(db,v);
  if(registrationIssues.length){extraction.level=extraction.level==='red'?'red':'yellow';extraction.issues.push(...registrationIssues);}
  const verifiedLookup=lookupVerifiedCounterparty(db,v);
  if(verifiedLookup.exactOrgMatches.length){
    const distinctParties=[...new Set(verifiedLookup.exactOrgMatches.map(i=>i.party))];
    const distinctBg=[...new Set(verifiedLookup.exactOrgMatches.map(i=>i.bankgiro).filter(Boolean))];
    if(distinctParties.length===1){
      extraction.verified_counterparty={
        matched:verifiedLookup.trusted.length>0,
        match_basis:verifiedLookup.trusted.length>0?'exact_verified_org_and_party':'exact_verified_organization_number',
        party:distinctParties[0],
        organization_number:verifiedLookup.exactOrgMatches[0].organization_number,
        bankgiro:distinctBg.length===1?distinctBg[0]:null,
        bankgiro_matches:distinctBg.length===1&&!!v.bankgiro&&distinctBg[0]===v.bankgiro,
      };
    }
  }
  const reference=invoiceReferenceProjection(v,invoiceReferenceContext(db),[invoiceReferenceOriginal(extraction)]);
  extraction.referencePolicy=reference.referencePolicy;extraction.intendedPaymentReference=reference.intendedPaymentReference;
  if(reference.referencePolicy.applies&&reference.referencePolicy.status==='BLOCKED'){
    extraction.level='red';extraction.issues.push(reference.referencePolicy.reason);
  }
  db.prepare('UPDATE documents SET extraction=? WHERE id=?').run(JSON.stringify(extraction),id);
  audit(db,'document_extracted',{id,level:extraction.level,method:extraction.method,extraction});
  if(extraction.level==='green'&&extraction.ai?.requiresHumanReview!==true&&getSettings(db).auto_register_known===true)approveDocument(db,id,{},true);
  return extraction;
}
export function approveDocument(db,id,body={},automatic=false){
  if(!automatic&&body.confirm!==true)throw failure('Kontrollera originalet och bekräfta fakturauppgifterna.',400);
  let invoiceId;
  db.exec('BEGIN IMMEDIATE');
  try{
    const doc=db.prepare('SELECT * FROM documents WHERE id=?').get(id);
    if(!doc)throw failure('Underlaget saknas',404);
    if(doc.invoice_id){db.exec('COMMIT');return {id:doc.invoice_id,duplicate:true};}
    if(doc.status==='dismissed')throw failure('Återställ underlaget före registrering.');
    if(!intactOriginal(doc))throw failure('Originalunderlaget kunde inte integritetskontrolleras. Kontrollera originalet före registrering.');
    const extraction=JSON.parse(doc.extraction),original=extraction.fields||{};
    if(automatic&&(extraction.level!=='green'||extraction.ai?.requiresHumanReview===true))throw failure('Underlaget kräver granskning.');
    const values={};
    for(const k of fieldNames){const value=body.values&&Object.hasOwn(body.values,k)?body.values[k]:original[k]?.value??null;values[k]=value===''?null:value;}
    for(const k of ['invoice_number','party','organization_number','issued_at','due_at','reference','bankgiro','direction','kind','currency'])if(values[k]!=null&&(typeof values[k]!=='string'||values[k].length>240))throw failure('Ogiltigt fakturafält: '+k,400);
    const issues=validateInvoiceValues(values);
    if(automatic){
      if(getSettings(db).auto_register_known!==true||extraction.processing?.sha256!==doc.fingerprint)issues.push('Automatisk registrering saknar aktuellt godkännande eller verifierat original.');
      issues.push(...automaticRegistrationIssues(db,values));
      const reference=invoiceReferenceProjection(values,invoiceReferenceContext(db),[invoiceReferenceOriginal(extraction)]).referencePolicy;
      if(reference.applies&&reference.status==='BLOCKED')issues.push(reference.reason);
    }
    for(const k of ['invoice_number','party','issued_at','due_at','total_cents','direction','kind','currency'])if(values[k]==null||typeof values[k]==='string'&&!values[k].trim())issues.push('En nödvändig fakturauppgift saknas.');
    if(!['customer','supplier'].includes(values.direction))issues.push('Välj kund- eller leverantörsfaktura.');
    if(!['invoice','credit'].includes(values.kind))issues.push('Kvitton och andra dokument registreras inte som fakturor.');
    if(issues.length)throw failure(issues.join(' '),400);
    const duplicates=duplicateCandidates(db,values);
    if(duplicates.length){
      // Complement an existing record only after explicit confirmation and an
      // exact semantic identity. A conflicting amount never creates a new debt.
      const target=duplicates.find(i=>i.id===body.link_invoice_id);
      if(!target||target.total_cents!==values.total_cents)throw failure('Fakturan finns redan eller har motstridigt belopp. Öppna originalposten och granska underlaget.');
      db.prepare("UPDATE documents SET invoice_id=?,status='registered' WHERE id=?").run(target.id,id);
      audit(db,'document_duplicate_linked',{id,invoice_id:target.id});db.exec('COMMIT');return {id:target.id,duplicate:true};
    }
    invoiceId=randomUUID();
    db.prepare('INSERT INTO invoices(id,direction,invoice_number,party,organization_number,issued_at,due_at,total_cents,vat_cents,net_cents,currency,reference,bankgiro,kind) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(invoiceId,values.direction,values.invoice_number.trim(),values.party.trim(),values.organization_number?.replace(/[- ]/g,'')||'',values.issued_at,values.due_at,values.total_cents,values.vat_cents,values.net_cents,'SEK',values.reference||'',values.bankgiro||'',values.kind);
    db.prepare("UPDATE documents SET invoice_id=?,status='registered' WHERE id=?").run(invoiceId,id);
    const changes={};for(const k of fieldNames)if((original[k]?.value??null)!==values[k])changes[k]={before:original[k]?.value??null,after:values[k]};
    audit(db,automatic?'invoice_auto_registered':'invoice_review_approved',{id,invoice_id:invoiceId,changes,values,extraction_version:extraction.version});
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  // The invoice and original are already committed. A derived suggestions read
  // must not report a failed registration or attempt to roll that commit back.
  try{return {id:invoiceId,suggestions:matchingSuggestions(db).filter(s=>s.invoice_id===invoiceId)};}
  catch{return {id:invoiceId,suggestions_unavailable:true,warning:'Fakturan är registrerad. Matchningsförslagen kunde inte läsas. Öppna Bank för en ny kontroll.'};}
}
