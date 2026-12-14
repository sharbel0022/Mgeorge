import {env} from 'cloudflare:workers';
import {db,identity,response,failure,withCompanyOwner} from '@/lib/server';
import {runSitesControlledReprocessBatch,getSitesReprocessHistory,pauseSitesReprocessRun,cancelSitesReprocessRun} from '@/lib/document-reprocess';
import {serverPdfText} from '@/lib/server-pdf';
import {reprocessJson} from '@/lib/document-reprocess-core.js';
export const dynamic='force-dynamic';
export async function GET(req:Request){try{const user=await identity(),url=new URL(req.url);return response(await getSitesReprocessHistory(db(),user.userId,url.searchParams.get('run')||'',Number(url.searchParams.get('offset'))||0));}catch(error){return failure(error);}}
export async function POST(req:Request){try{
 const user=await identity(req),database=db(),raw=await req.text();
 if(raw.length>250000)return response({error:'För stort dokumenturval.'},413);
 const body=JSON.parse(raw);
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['action','runId','approvedRunId','documentIds','batchSize'].includes(k)))return response({error:'Ogiltiga ombearbetningsuppgifter.'},400);
 if(body.action==='pause')return response(await pauseSitesReprocessRun(database,user.userId,body.runId));
 if(body.action==='cancel')return response(await cancelSitesReprocessRun(database,user.userId,body.runId));
 if(!['preview','resume','apply'].includes(body.action))return response({error:'Ogiltig ombearbetningsåtgärd.'},400);
 const current=body.runId?(await getSitesReprocessHistory(database,user.userId,body.runId)).current:null;
 if(body.action==='resume'&&!current)return response({error:'Körningen saknas.'},404);
 const result=await runSitesControlledReprocessBatch({database,bucket:env.BUCKET,owner:user.userId,...body,dryRun:body.action==='apply'?false:current?.dry_run??true,confirm:body.action==='apply'||current?.dry_run===false,
  authorize:()=>withCompanyOwner(user.userId,'manage_integrations',async()=>{}),
  extract:async(bytes:Uint8Array,doc:any)=>{
   if(doc.mime==='application/pdf')try{return await serverPdfText(bytes);}catch{}
   const old=reprocessJson(doc.extraction);
   return {text:old.text_excerpt||'',method:'ocr',confidence:0,requiresOcr:true,source:'stored_text_pending_new_ocr'};
  },
 });
 return response(result);
}catch(error){return failure(error);}}
