// Real admin UI -> authenticated API -> isolated SQLite/D1/R2 -> UI receipts.
// Every original is synthetic. External requests are blocked by the context.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
import {localRuntime} from './local-runtime.mjs';
import {buildNativePdf} from '../../scripts/quality8/measure-ocr-eval-100.mjs';
import {captureSource,sourceSummary} from '../../scripts/quality/core.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const sql=value=>"'"+String(value).replaceAll("'","''")+"'";
const categories=['customer_invoice','supplier_invoice','credit','order_confirmation','payment_confirmation','reminder','delivery_note','quote','unknown'];
const headings=['FAKTURA','FAKTURA','KREDITFAKTURA','ORDERBEKRÄFTELSE','BETALNINGSBEKRÄFTELSE','BETALNINGSPÅMINNELSE','FÖLJESEDEL','OFFERT','Anteckningar'];
const inputs=Array.from({length:55},(_,n)=>{
  const category=categories[n%9],direction=category==='customer_invoice'?'customer':'supplier';
  const lines=category==='unknown'?['Anteckningar','Arbetsbeskrivning '+n,'Detta är ett underlag för teknisk service.']:[headings[n%9],'Leverantör: Testbolaget AB','Org.nr: 556016-0680','Fakturanummer: UI-'+String(n).padStart(3,'0'),'Fakturadatum: 2026-10-01','Förfallodatum: 2026-10-31','Netto: 1 000,00 SEK','Moms 25%: 250,00 SEK','Att betala: 1 250,00 SEK','OCR: 000018','Bankgiro: 123-4567'];
  const original=['order_confirmation','delivery_note','quote'].includes(category)?lines.map(line=>line.replace('Fakturanummer:','Dokumentnummer:').replace('Att betala:','Totalsumma:')):lines;
  return {name:'syntetisk-admin-'+n+'.pdf',bytes:buildNativePdf([original]),category,direction};
});

export async function adminAcceptance(browser,output,{reduced=false}={}){
  mkdirSync(output,{recursive:true});
  const results=[],errors=[],matrix=[],network=[],source=sourceSummary(captureSource());
  for(const sites of [false,true]){
    const runtime=sites?'Sites':'Node',service=await localRuntime(sites),origin=service.origin;
    const identity=sites?{'oai-authenticated-user-id':'qa-owner','oai-authenticated-user-email':'owner@example.invalid'}:{};
    const page=await browser.newPage({extraHTTPHeaders:identity,viewport:{width:1440,height:940},acceptDownloads:true,colorScheme:reduced?'dark':'light',reducedMotion:reduced?'reduce':'no-preference'});
    page.setDefaultTimeout(20000);
    await page.context().route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const headers={origin,...identity,...(sites?{'x-company-id':'qa','x-company-context-version':'1'}:{})};
    let step='Seed synthetic originals',view=sites?'imports':'import';
    const button=name=>page.getByRole('button',{name,exact:true});
    const request=async(path,body)=>{
      const response=body===undefined?await page.request.get(origin+path,{headers}):await page.request.post(origin+path,{headers,data:body});
      const value=await response.json();assert.ok(response.ok(),path+' '+response.status()+' '+JSON.stringify(value));return value;
    };
    const history=()=>request('/api/admin/reprocess');
    const go=async name=>{view=name;await page.goto(origin+'/?'+(sites?'view':'tab')+'='+name,{waitUntil:'networkidle'});await page.locator('main:visible').first().waitFor();};
    const check=async(control,expected,action)=>{
      step=control;console.log(runtime,control);const start=network.length;
      try{await action();const proof=network.slice(start).map(r=>r.method+' '+r.path+' '+r.status).filter((x,i,a)=>a.indexOf(x)===i).join(', ');results.push({runtime,control,status:'VERIFIED'});matrix.push([runtime,view,sites?'owner':'administrator',control,expected,'DOM/API/retained state confirmed','VERIFIED',proof||'Stored database and original hashes']);}
      catch(error){matrix.push([runtime,view,sites?'owner':'administrator',control,expected,error.message.slice(0,200),'FAILED',runtime+'-failure.png']);throw error;}
    };
    page.on('pageerror',error=>errors.push({runtime,step,error:error.message}));
    page.on('response',response=>{const url=new URL(response.url());if(url.pathname.startsWith('/api/'))network.push({runtime,step,path:url.pathname,method:response.request().method(),status:response.status()});});
    try{
      await go(view);
      await check('button Starta analys (tom kö)','Completed zero-candidate preview; no financial writes',async()=>{
        await button('Starta analys').click();await page.waitForFunction(()=>document.querySelector('[data-rp=select-all]'));
        assert.equal((await history()).current.total_candidates,0);
      });
      await check('Okänd körning','Pause/cancel return a bounded 404 without terminating the server',async()=>{
        const before=(await history()).current.run_id;
        for(const action of ['pause','cancel']){
          const response=await page.request.post(origin+'/api/admin/reprocess',{headers,data:{action,runId:'synthetic-missing-run'}});
          assert.equal(response.status(),404);assert.equal(typeof (await response.json()).error,'string');
        }
        assert.equal((await history()).current.run_id,before);
      });
      const documents=[];
      for(const input of inputs){
        const response=sites?await page.request.post(origin+'/api/files',{headers,multipart:{file:{name:input.name,mimeType:'application/pdf',buffer:input.bytes}}}):await page.request.post(origin+'/api/documents',{headers,data:{name:input.name,content_base64:input.bytes.toString('base64')}});
        const value=await response.json();assert.ok(response.ok(),JSON.stringify(value));documents.push({...input,id:value.id});
      }
      const at=new Date().toISOString();
      const seed=documents.map(doc=>{
        const metadata=JSON.stringify({direction:doc.direction,direction_confident:true,original_filename:doc.name,from:'test@example.invalid',to:'customer@example.invalid'});
        return sites?`INSERT INTO gmail_sources(owner,source_id,document_id,metadata,status,created_at) VALUES('qa-storage',${sql('source-'+doc.id)},${sql(doc.id)},${sql(metadata)},'needs_review',${sql(at)}); INSERT INTO document_jobs(owner,document_id,state,engine,extraction,available_at,updated_at) VALUES('qa-storage',${sql(doc.id)},'needs_review','cloud','{}',${sql(at)},${sql(at)});`:`UPDATE documents SET extraction='{}',status='needs_review',metadata=${sql(metadata)} WHERE id=${sql(doc.id)};`;
      }).join('\n');
      service.query(sites?`INSERT INTO company_operation_guard(slot,storage_owner,company_id,actor_id,context_version,membership_version,action,authorized) SELECT 1,c.storage_owner,c.id,m.actor_id,u.context_version,m.membership_version,'write',CASE WHEN c.status='active' AND m.status='active' AND m.role='owner' AND c.ownership_verified_at<>'' AND u.context_version=1 THEN 1 ELSE 0 END FROM companies c JOIN company_memberships m ON m.company_id=c.id JOIN company_user_contexts u ON u.actor_id=m.actor_id AND u.active_company_id=c.id WHERE c.id='qa' AND m.actor_id='qa-owner'; ${seed} DELETE FROM company_operation_guard WHERE slot=1;`:seed);
      await go(sites?'imports':'import');
      let preview;
      await check('button Starta analys','Frozen preview of 55 original documents',async()=>{
        await button('Starta analys').click();await button('Pausa').waitFor();preview=(await history()).current;assert.equal(preview.total_candidates,55);
      });
      await check('button Pausa','Fenced in-flight pause; stable cursor and originals',async()=>{
        const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/admin/reprocess'&&r.request().method()==='POST'&&r.request().postDataJSON()?.action==='pause'),button('Pausa').click()]);
        assert.equal((await response.json()).status,'paused');await page.waitForFunction(()=>!document.querySelector('[data-rp=preview]')?.disabled);
        const first=(await history()).current;assert.equal(first.status,'paused');assert.ok(first.checkpoint_cursor<55);
        await delay(150);assert.equal((await history()).current.checkpoint_cursor,first.checkpoint_cursor);
      });
      await check('Beständig checkpoint efter omstart','Same run, cursor and read-only originals after a real process restart',async()=>{
        const before=(await history()).current;await service.restart();await go(sites?'imports':'import');const after=(await history()).current;
        assert.equal(after.run_id,before.run_id);assert.equal(after.checkpoint_cursor,before.checkpoint_cursor);assert.equal(after.status,'paused');
      });
      await check('button Återuppta analys','All 55 candidates complete and all nine document types retained',async()=>{
        await button('Återuppta analys').click();await button('Markera alla analyserade').waitFor({timeout:90000});
        preview=(await history()).current;assert.equal(preview.status,'completed');assert.equal(preview.totals.processed,55);
        const rows=service.query(`SELECT report FROM document_reprocess_items WHERE run_id=${sql(preview.run_id)}`);
        assert.deepEqual([...new Set(rows.map(r=>JSON.parse(r.report).after.category))].sort(),[...categories].sort());
      });
      await check('summary Visa föreslagna ändringar','Before/after values and explicit review reasons visible',async()=>{
        await page.getByText('Visa föreslagna ändringar',{exact:true}).first().click();assert.ok(await page.locator('.rp-table details[open] li').count());
      });
      await check('a Originalunderlag','Original download still exactly matches the retained SHA-256',async()=>{
        const link=page.locator('.rp-table a').first(),href=await link.getAttribute('href'),id=sites?new URL(href,origin).searchParams.get('id'):href.split('/').pop();
        const response=await page.request.get(origin+href,{headers});assert.ok(response.ok());assert.equal(sha(await response.body()),sha(documents.find(d=>d.id===id).bytes));
      });
      await check('button Nästa sida','Second page exposes remaining five preview receipts',async()=>{await button('Nästa sida').click();await page.waitForFunction(()=>document.querySelectorAll('.rp-table tbody tr').length===5);});
      await check('button Föregående sida','First 50 receipts restored',async()=>{await button('Föregående sida').click();await page.waitForFunction(()=>document.querySelectorAll('.rp-table tbody tr').length===50);});
      await check('button Markera alla analyserade','All 55 eligible results selected across pagination',async()=>{await button('Markera alla analyserade').click();await page.getByText('55 valda',{exact:true}).waitFor();});
      await check('button Rensa urval','Selection clears and approval remains disabled',async()=>{await button('Rensa urval').click();await page.getByText('0 valda',{exact:true}).waitFor();assert.equal(await button('Godkänn vald batch').isDisabled(),true);});
      let selectedId;
      await check('input Välj underlag','One deliberate selection, with keyboard focus retained',async()=>{
        const choice=page.locator('[data-rp-id]').first();selectedId=await choice.getAttribute('data-rp-id');await choice.focus();await page.keyboard.press('Space');await page.getByText('1 valda',{exact:true}).waitFor();
        assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('data-rp-id')),selectedId);assert.equal(await button('Godkänn vald batch').isDisabled(),true);
      });
      await check('input Godkännande','Explicit confirmation enables the selected batch',async()=>{await page.locator('[data-rp-confirm]').check();assert.equal(await button('Godkänn vald batch').isEnabled(),true);});
      await check('button Godkänn vald batch','Exactly one approved interpretation changes; no invoice or payment created',async()=>{
        await button('Godkänn vald batch').click();await page.waitForFunction(()=>!document.querySelector('[data-rp=preview]')?.disabled);
        const applied=(await history()).current;assert.equal(applied.dry_run,false);assert.equal(applied.total_candidates,1);assert.equal(applied.totals.applied,1);
        const changed=service.query(sites?"SELECT document_id id,extraction FROM document_jobs WHERE extraction<>'{}'":"SELECT id,extraction FROM documents WHERE extraction<>'{}'");assert.deepEqual(changed.map(d=>d.id),[selectedId]);
        if(sites){assert.equal(service.query('SELECT COUNT(*) n FROM document_extractions')[0].n,1);assert.equal(service.query(`SELECT extraction FROM gmail_sources WHERE document_id=${sql(selectedId)}`)[0].extraction,changed[0].extraction);assert.equal(JSON.parse(service.query("SELECT payload FROM workspaces WHERE owner='qa-storage'")[0].payload).invoices.length,0);}
        else assert.equal(service.query('SELECT COUNT(*) n FROM invoices')[0].n,0);
      });
      await check('select Välj tidigare körning','Completed dry-run remains inspectable after apply and reload',async()=>{
        await page.reload({waitUntil:'networkidle'});await page.getByLabel('Välj tidigare körning').selectOption(preview.run_id);await button('Markera alla analyserade').waitFor();
        assert.equal(await page.getByLabel('Välj tidigare körning').inputValue(),preview.run_id);
      });
      await check('button Avbryt körning','Cancelled analysis cannot be resumed or applied',async()=>{
        await button('Starta analys').click();await button('Avbryt körning').waitFor();await button('Avbryt körning').click();await page.waitForFunction(()=>!document.querySelector('[data-rp=preview]')?.disabled);
        const cancelled=(await history()).current;assert.equal(cancelled.status,'cancelled');assert.equal(await button('Återuppta analys').count(),0);
        const replay=await request('/api/admin/reprocess',{action:'resume',runId:cancelled.run_id});assert.equal(replay.status,'cancelled');
      });
      await check('button Uppdatera status','Refresh preserves cancelled run history',async()=>{await button('Uppdatera status').click();await page.waitForFunction(()=>!document.querySelector('[data-rp=refresh]')?.disabled);assert.equal((await history()).current.status,'cancelled');});
      await check('Originalkontroll efter godkänd batch','Every uploaded original remains byte-identical',async()=>{
        for(const doc of documents){const response=await page.request.get(origin+(sites?'/api/files?id=':'/api/documents/')+doc.id,{headers});assert.ok(response.ok());assert.equal(sha(await response.body()),sha(doc.bytes));}
      });
      await service.enableBackups();await go('settings');
      await check('button Hämta backupstatus','Only a finished verified snapshot can show its verification time',async()=>{await button('Hämta backupstatus').click();await page.waitForFunction(()=>!document.querySelector('[data-rp=backup-refresh]')?.disabled);});
      await check('button Fortsätt säkerhetskopiering','Copy and separate verification pass complete for all 55 originals',async()=>{
        let state;
        for(let n=0;n<8;n++){
          await button('Fortsätt säkerhetskopiering').click();await page.waitForFunction(()=>!document.querySelector('[data-rp=backup-refresh]')?.disabled);state=await request('/api/backups');
          if(!sites||state.latest.status==='complete')break;
          assert.equal(state.latest.verified_at,'');assert.equal(state.last_verified,null);
        }
        assert.ok(state.last_verified.verified_at);
        if(sites){assert.equal(state.latest.status,'complete');assert.equal(state.latest.copied,55);assert.equal(state.latest.verified_files,55);assert.equal(state.latest.progress_percent,100);}
        await page.getByText(/Senast verifierad:/).waitFor();assert.doesNotMatch(await page.getByText(/Senast verifierad:/).innerText(),/Saknas/);
      });
      const axe=readFileSync(resolve('sites/node_modules/axe-core/axe.min.js'),'utf8');
      for(const mode of ['light','dark'])for(const width of [320,1440]){
        await page.setViewportSize({width,height:940});await page.emulateMedia({colorScheme:mode,reducedMotion:reduced?'reduce':'no-preference'});
        for(const name of [sites?'imports':'import','settings']){
          await go(name);await page.evaluate(axe+'\n;void 0;');
          await check(`Tillgänglighet ${mode} ${width} ${name}`,'No horizontal overflow or WCAG AA violations in admin panels',async()=>{
            assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)<=1);
            const violations=await page.evaluate(async()=>{const result=await axe.run('.reprocess-panel',{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return result.violations.map(r=>({id:r.id,targets:r.nodes.map(n=>n.target)}));});assert.deepEqual(violations,[]);
          });
          await page.screenshot({path:join(output,`${runtime}-${mode}-${width}-${name}.png`),fullPage:true,animations:'disabled'});
        }
      }
      if(sites)for(const role of ['admin','accountant','viewer']){
        const other=await browser.newPage({extraHTTPHeaders:{'oai-authenticated-user-id':'qa-'+role,'oai-authenticated-user-email':role+'@example.invalid'}});
        try{await other.goto(origin+'/?view=imports',{waitUntil:'networkidle'});const permitted=role==='admin';assert.equal(await other.getByRole('button',{name:'Starta analys',exact:true}).count(),permitted?1:0);
          for(const method of ['GET','POST'])for(const path of ['/api/admin/reprocess','/api/backups']){
            const response=await other.request.fetch(origin+path,{method,headers:{origin,'x-company-id':'qa','x-company-context-version':'1'},...(method==='POST'?{data:path.endsWith('reprocess')?{action:'preview'}:{}}:{})});
            assert.equal(response.status(),permitted?200:403,role+' '+method+' '+path);
          }
          results.push({runtime,control:'API role '+role,status:'VERIFIED'});matrix.push([runtime,'imports/settings',role,'Adminbehörighet','Admin 200; accountant/viewer hidden and 403','Expected UI/API authorization observed','VERIFIED','GET/POST /api/admin/reprocess + /api/backups']);
        }finally{await other.close();}
      }
    }catch(error){errors.push({runtime,step,error:error.message});await page.screenshot({path:join(output,runtime+'-failure.png'),fullPage:true}).catch(()=>{});console.error(runtime,step,error.message);}
    finally{await page.close();await service.close();}
  }
  const result={source,reduced,browser:browser.version(),synthetic:true,results,errors,network,matrix};
  writeFileSync(join(output,'admin-results.json'),JSON.stringify(result,null,2)+'\n');
  assert.deepEqual(errors,[]);return result;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const browser=await chromium.launch({executablePath:process.env.MGEORGE_QA_CHROMIUM||undefined});
  try{const result=await adminAcceptance(browser,resolve(process.argv[2]||'.codex-work/admin-e2e'),{reduced:process.env.MG_E2E_REDUCED==='1'});console.log({checks:result.results.length,errors:result.errors.length});}finally{await browser.close();}
}
