import {identity,response,failure} from '@/lib/server';
import {backupRpc,runOwnerBackup} from '@/lib/backups';
export const dynamic='force-dynamic';
export async function GET(){try{return await backupRpc();}catch(e){return failure(e);}}
export async function POST(req:Request){try{const user=await identity(req),raw=(await req.text()).trim(),body=raw?JSON.parse(raw):{};if(!body||Array.isArray(body)||Object.keys(body).some(key=>key!=='retry_failed')||body.retry_failed!==undefined&&typeof body.retry_failed!=='boolean')throw Error('Backupen accepterar inga klientstyrda ägaruppgifter.');return response(await runOwnerBackup(user.userId,body.retry_failed===true));}catch(e){return failure(e);}}
