// POSIX test harness. Only the local build and synthetic identities enter this runtime.
import {spawn,execFileSync} from 'node:child_process';
import {cpSync,existsSync,mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import {approveSyntheticBankAccount} from '../../test/bank-fixtures.js';
import {setTimeout as delay} from 'node:timers/promises';
import {cleanTestEnvironment,repositoryRoot as root} from '../../scripts/quality/core.mjs';

export const roles=['owner','admin','accountant','viewer'];
export const fixtureAccount='SE4280000890119146168423';
const fixtureSql=[
  `INSERT INTO workspaces(owner,revision,payload,updated_at) VALUES('qa-storage',0,'{"schemaVersion":1,"company":{"name":"Syntetiska Test AB","email":"","invoiceReferencePolicies":[]},"invoices":[],"transactions":[],"allocations":[],"credits":[],"imports":[],"receipts":[]}',datetime('now'));`,
  "INSERT INTO companies VALUES('qa','Syntetiska Test AB','qa-storage','active',1,1,NULL,'qa','synthetic',datetime('now'),datetime('now'),datetime('now'));",
  ...roles.flatMap(role=>[
    `INSERT INTO company_memberships VALUES('qa','qa-${role}','${role}','active',1,datetime('now'),datetime('now'));`,
    `INSERT INTO company_user_contexts VALUES('qa-${role}','qa',1,datetime('now'));`
  ])
];

async function port(){
  const server=createServer();
  await new Promise((ok,fail)=>server.on('error',fail).listen(0,'127.0.0.1',ok));
  const {port}=server.address();
  await new Promise(ok=>server.close(ok));
  return port;
}

export async function localRuntime(sites){
  if(process.platform==='win32')throw Error('Use Linux or WSL for isolated POSIX process groups.');
  const work=mkdtempSync(join(tmpdir(),'mg-e2e-'));
  const env={...cleanTestEnvironment(),HOME:work,NODE_ENV:'production',npm_config_offline:'true'};
  const number=await port(),origin='http://127.0.0.1:'+number;
  const options={cwd:work,env,timeout:60000,encoding:'utf8'};
  let child;
  async function stop(){
    if(!child||child.exitCode!==null||child.signalCode)return;
    const exited=new Promise(ok=>child.once('exit',ok));
    if(!sites)execFileSync('npm',['run','stop'],options);
    else process.kill(-child.pid,'SIGTERM');
    const force=setTimeout(()=>{if(child.exitCode===null&&!child.signalCode)process.kill(-child.pid,'SIGKILL');},12000);
    try{await exited;}finally{clearTimeout(force);}
  }
  async function close(){
    try{await stop();}finally{rmSync(work,{recursive:true,force:true});}
  }
  const wrangler=join(root,'sites/node_modules/wrangler/bin/wrangler.js');
  const flags=['--local','--config','dist/server/wrangler.json','--persist-to','./storage'];
  async function start(){
    const args=sites?[wrangler,'dev',...flags,'--ip','127.0.0.1','--port',String(number),'--inspector-port','0']:['start'];
    child=spawn(sites?process.execPath:'npm',args,{cwd:work,env,detached:true,stdio:['ignore','pipe','pipe']});
    let log='';
    for(const pipe of [child.stdout,child.stderr])pipe.on('data',bytes=>{log=(log+bytes).slice(-2000);});
    for(let i=0;i<240&&child.exitCode===null&&!child.signalCode;i++){
      await delay(125);
      if(!sites&&!log.includes('Redo:'))continue;
      const response=await fetch(origin+'/',{signal:AbortSignal.timeout(3000)}).catch(()=>null);
      if(response){await response.body.cancel();if(response.ok)return;}
    }
    throw Error('Local runtime failed to start: '+log);
  }
  try{
    if(sites){
      cpSync(join(root,'sites/dist'),join(work,'dist'),{recursive:true});
      const dir=join(root,'sites/drizzle');
      const sql=readdirSync(dir).filter(x=>x.endsWith('.sql')).sort().map(x=>readFileSync(join(dir,x),'utf8'));
      writeFileSync(join(work,'schema.sql'),[...sql,...fixtureSql].join('\n'));
      execFileSync(process.execPath,[wrangler,'d1','execute','DB',...flags,'--file','schema.sql'],{...options,maxBuffer:16e6});
    }else{
      const files=execFileSync('git',['ls-files','-z','--','src','migrations/node','packages','public','apps','scripts/start','scripts/stop','sites/lib','sites/drizzle','sites/styles/premium.css','sites/public/mg-ui.js','package.json','package-lock.json','.env.example'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
      for(const path of files){
        const target=join(work,path);
        mkdirSync(dirname(target),{recursive:true});
        cpSync(join(root,path),target);
      }
      if(!existsSync(join(root,'node_modules')))throw Error('Run npm ci first');
      cpSync(join(root,'node_modules'),join(work,'node_modules'),{recursive:true});
      Object.assign(env,{PORT:String(number),APP_ORIGIN:origin,BANK_DATA_KEY:'3'.repeat(64)});
    }
    await start();
    if(!sites){
      // Only the provider's consent is synthetic. The application stores and verifies the CSV.
      const db=new DatabaseSync(join(work,'data/mgeorge.sqlite'));
      const old={BANK_DATA_KEY:process.env.BANK_DATA_KEY,ENCRYPTION_KEY:process.env.ENCRYPTION_KEY};
      try{
        approveSyntheticBankAccount(db,fixtureAccount);
        db.prepare("UPDATE bank_connections SET owner='local-admin' WHERE id='synthetic-bank'").run();
      }finally{
        db.close();
        for(const key of ['BANK_DATA_KEY','ENCRYPTION_KEY']){
          if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];
        }
      }
    }
    // Test-only access to this freshly created, synthetic database. No service
    // endpoint is added and no provider or production credentials are accepted.
    function query(sql){
      if(sites){
        writeFileSync(join(work,'fixture-query.sql'),sql,{mode:0o600});
        try{
          const result=execFileSync(process.execPath,[wrangler,'d1','execute','DB',...flags,'--file','fixture-query.sql','--json'],{...options,maxBuffer:16e6});
          return JSON.parse(result).flatMap(item=>item.results||[]);
        }catch(error){throw Error('Synthetic D1 query failed: '+String(error.stdout||error.stderr||error.message).slice(-1800));}
      }
      const database=new DatabaseSync(join(work,'data/mgeorge.sqlite'));
      try{if(/^\s*(?:SELECT|WITH|PRAGMA)\b/i.test(sql))return database.prepare(sql).all().map(row=>({...row}));database.exec(sql);return [];}finally{database.close();}
    }
    async function enableBackups(){
      await stop();
      if(sites){
        const path=join(work,'dist/server/wrangler.json'),config=JSON.parse(readFileSync(path,'utf8'));
        config.vars={...config.vars,BACKUP_ENABLED:'true',BACKUP_ENCRYPTION_KEY:'8'.repeat(64)};
        writeFileSync(path,JSON.stringify(config));
      }else Object.assign(env,{MG_BACKUP_DIRECTORY:join(work,'synthetic-backups'),MG_BACKUP_KEY:'8'.repeat(64)});
      await start();
    }
    return {origin,close,query,enableBackups,restart:async()=>{await stop();await start();}};
  }catch(error){await close();throw error;}
}
