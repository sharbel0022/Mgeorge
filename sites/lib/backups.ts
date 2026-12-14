import {env} from 'cloudflare:workers';
import {db,identity,response,companyBoundaryForOwner} from './server';
import {backupStep,backupStatus} from './backup-engine';
const config=env as unknown as Record<string,string>;
export async function runOwnerBackup(owner:string,retryFailedFiles=false){
 if(config.BACKUP_ENABLED!=='true')return{status:'disabled'};
 if(!env.BUCKET||!config.BACKUP_ENCRYPTION_KEY)throw Error('Backupkonfigurationen behöver kontrolleras.');
 const boundary=await companyBoundaryForOwner(owner);
 const parsedLimit=Number(config.BACKUP_STEP_LIMIT);
 const stepLimit=Number.isInteger(parsedLimit)&&parsedLimit>=1?Math.min(50,parsedLimit):50;
 return await backupStep(db(),env.BUCKET,owner,config.BACKUP_ENCRYPTION_KEY,new Date(),stepLimit,{companyBoundary:boundary??undefined,retryFailedFiles});
}
export async function backupRpc(run=false){const user=await identity();return response(run?await runOwnerBackup(user.userId):{enabled:config.BACKUP_ENABLED==='true',...await backupStatus(db(),user.userId)});}
