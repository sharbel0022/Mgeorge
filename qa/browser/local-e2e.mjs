// Real browser, API and storage. No provider traffic, no API response intercepts.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {chromium} from 'playwright';
import {localRuntime,roles,fixtureAccount} from './local-runtime.mjs';
import {buildOpticalInputs} from '../../test/helpers/ocr-quality-corpus.mjs';
import {captureSource,sourceSummary,writeJson} from '../../scripts/quality/core.mjs';

const output=resolve(process.argv[2]||'.codex-work/local-e2e');
mkdirSync(output,{recursive:true,mode:0o700});
const widths=[320,390,768,1024,1440,1920];
const source=sourceSummary(captureSource());
const pdf=(await buildOpticalInputs()).find(x=>x.id==='native-positioned-id-reference');
const file={name:'syntetisk.pdf',mimeType:pdf.mimeType,buffer:pdf.bytes};
const csv={name:'syntetisk.csv',mimeType:'text/csv',buffer:Buffer.from(
  'Datum;Belopp;Valuta;Betalare;OCR;Bankreferens;IBAN\n2026-10-28;-3750,00;SEK;Testbolaget AB;000018;QA-X;'+fixtureAccount+'\n')};
const results=[],errors=[],geometry=[],network=[],matrix=new Map();
const browser=await chromium.launch({executablePath:process.env.MGEORGE_QA_CHROMIUM||undefined});
const views={
  Node:'overview customers suppliers bank connections import review messages settings history help'.split(' '),
  Sites:'overview receivable payable bank connections imports review documents messages settings history contacts /bank /gmail /kundmeddelanden'.split(' ')
};

async function run(runtime,service,role){
  const sites=runtime==='Sites',origin=service.origin;
  const identity=sites?{'oai-authenticated-user-id':'qa-'+role,'oai-authenticated-user-email':role+'@example.invalid'}:{};
  const page=await browser.newPage({viewport:{width:1440,height:940},extraHTTPHeaders:identity,acceptDownloads:true});
  page.setDefaultTimeout(8500);
  let view='overview',step='Start';
  const context=()=>({runtime,role,view,step});
  page.on('pageerror',err=>errors.push({...context(),message:err.message}));
  page.on('response',r=>{
    const url=new URL(r.url());
    if(url.pathname.startsWith('/api/'))network.push({...context(),path:url.pathname,method:r.request().method(),status:r.status(),ms:Math.round(r.request().timing().responseStart)});
  });
  // Restrict even the synthetic identity to this fresh loopback origin.
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    return url.origin===origin?route.continue():route.abort();
  });
  const button=name=>page.getByRole('button',{name,exact:typeof name==='string'}).first();
  const click=name=>button(name).click();
  const dialog=page.getByRole('dialog');
  const field=name=>page.locator('[name="'+name+'"]');
  async function go(name){
    view=name;
    const url=name.startsWith('/')?name:'/?'+(sites?'view':'tab')+'='+name;
    const response=await page.goto(origin+url,{waitUntil:'networkidle'});
    assert.equal(response.status(),200);
    await page.locator('main:visible').first().waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(),/Det gick inte att öppna fakturakollen|Du saknar behörighet för den här företagsåtgärden/);
  }
  async function api(path){
    const value=await page.evaluate(async path=>{
      const response=await fetch('/api/'+path);
      return {status:response.status,body:await response.json()};
    },path);
    assert.equal(value.status,200,path+': '+value.body.error);
    return value.body;
  }
  async function post(suffix,action){
    const [response]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(suffix)),action()]);
    const body=await response.json();
    assert.ok(response.ok(),suffix+' '+response.status()+' '+body.error);
    return body;
  }
  async function choose(action,upload){
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('[data-action="'+action+'"]').first().click()]);
    await chooser.setFiles(upload);
  }
  function record(label,expected,actual,status,proof){
    matrix.set(JSON.stringify([runtime,view,role,label]),[runtime,view,role,label,expected,actual,status,proof]);
  }
  async function check(name,expected,action){
    step=name;
    const start=network.length;
    try{
      await action();
      const proof=network.slice(start).map(r=>r.method+' '+r.path+' '+r.status).filter((x,i,a)=>a.indexOf(x)===i);
      record(name,expected,'Förväntat utfall bekräftat i Chromium','VERIFIED',proof.join(', ')||'DOM och fokus');
      results.push({...context(),status:'VERIFIED'});
    }catch(error){
      record(name,expected,error.message.slice(0,200),'FAILED','failure-'+runtime+'-'+role+'.png');
      throw error;
    }
  }
  async function balance(paid){
    if(sites){
      const {state,audit}=await api('state');
      assert.equal(state.invoices.length,1);
      const [invoice]=state.invoices;
      assert.deepEqual([invoice.number,invoice.ocr,invoice.total,invoice.net,invoice.vat,invoice.organizationNumber],['0606','000018',375000,300000,75000,'5560160680']);
      const active=state.allocations.filter(a=>a.active);
      assert.equal(active.length,paid?1:0);
      if(paid){
        assert.equal(active[0].invoiceId,invoice.id);
        assert.equal(active[0].amount,375000);
        assert.ok(audit.some(entry=>entry.action==='match.create'));
      }
      return '/api/files?id='+invoice.documentId;
    }
    const {items}=await api('invoices');
    assert.equal(items.length,1);
    const [invoice]=items;
    assert.deepEqual([invoice.invoice_number,invoice.reference,invoice.total_cents,invoice.remaining_cents,invoice.paid_cents],['0606','000018',375000,paid?0:375000,paid?375000:0]);
    const docs=(await api('documents')).items;
    assert.equal(docs.length,1);
    assert.equal(docs[0].invoice_id,invoice.id);
    return '/api/documents/'+docs[0].id;
  }
  const supplier=sites?'payable':'suppliers';
  async function lifecycle(){
    await go(sites?supplier:'import');
    await check('PDF och original','0606, 000018, rätt netto, moms och total. En granskad leverantörsfaktura.',async()=>{
      if(sites){
        await click('Ny faktura');
        const input=dialog.locator('input[type=file]');
        await input.setInputFiles(file);
        await dialog.locator('.inline-notice').first().waitFor();
        const number=page.getByPlaceholder('Till exempel 2026-104');
        assert.equal(await number.inputValue(),'0606');
        await dialog.locator('input[type=checkbox]').first().check();
        await input.setInputFiles({name:'tom.txt',mimeType:'text/plain',buffer:Buffer.from('Inget fakturaunderlag')});
        await dialog.getByText('tom.txt').waitFor();
        assert.equal(await number.inputValue(),'');
        assert.equal(await page.getByPlaceholder('Företagsnamn').inputValue(),'');
        assert.equal(await dialog.locator('input[type=checkbox]').first().isChecked(),false);
        await input.setInputFiles(file);
        await dialog.getByText(file.name).waitFor();
        await dialog.locator('input[type=checkbox]').first().check();
        await post('/api/state',()=>click('Spara granskad faktura'));
      }else{
        await post('/api/documents',()=>choose('upload-invoice',file));
        await field('direction').selectOption('supplier');
        for(const [key,value] of Object.entries({invoice_number:'0606',reference:'000018',net_cents:'3000.00',vat_cents:'750.00',total_cents:'3750.00'}))
          assert.equal(await field(key).inputValue(),value);
        await field('confirm').check();
        await post('/approve',()=>click('Godkänn faktura'));
      }
      await dialog.waitFor({state:'hidden'});
      await balance(false);
    });
    await go('bank');
    await check(sites?'Registrera bankhändelse':'Förhandsgranska och importera CSV','Ingen automatisk betalning. Exakt en utbetalning.',async()=>{
      if(sites){
        await click('Lägg till');
        await dialog.locator('select').selectOption('out');
        for(const [n,v] of [[0,'3750.00'],[3,'Testbolaget AB'],[4,'000018'],[5,'QA-X']])await dialog.locator('input').nth(n).fill(v);
        await post('/api/state',()=>click('Registrera bankhändelse'));
        await button(/Visa betalning/).click();
        await page.getByPlaceholder(/Till exempel betalningsdetaljer/).fill('Kontrollerat mot syntetiskt original');
        await page.locator('form:has(input[placeholder*="betalningsdetaljer"]) input[type=checkbox]').last().check();
        await post('/api/state',()=>click('Bekräfta betalningsuppgifterna'));
        assert.equal((await api('state')).state.transactions.length,1);
      }else{
        await choose('bank-file',csv);
        await field('connection_id').selectOption('synthetic-bank');
        await post('/api/import/preview',()=>click('Förhandsgranska'));
        assert.equal((await api('bank-transactions')).items.length,0);
        await post('/api/import/commit',()=>page.locator('[data-action=confirm-import]').click());
        assert.equal((await api('bank-transactions')).items.length,1);
      }
      await balance(false);
    });
    await check('Bekräfta matchning','Exakt 375 000 öre, en koppling och inget restsaldo.',async()=>{
      if(sites){
        await go(supplier);
        await click('Öppna faktura 0606');
        await page.locator('summary').filter({hasText:'Fler åtgärder'}).last().click();
        await click('Matcha betalning');
        await dialog.locator('select').nth(1).selectOption({index:1});
        await page.getByPlaceholder(/Till exempel exakt/).fill('Kontrollerat mot syntetiskt original');
        await dialog.locator('input[required][type=checkbox]').check();
        await post('/api/state',()=>click('Bekräfta matchning'));
      }else{
        await go('bank');
        await page.locator('[data-bank-filter=all]').click();
        await page.locator('[data-transaction]').first().click();
        await field('confirm').check();
        await post('/api/allocations',()=>click('Godkänn matchning'));
      }
      await balance(true);
    });
    await check('Omstart, historik och original','Samma saldo och originalbyte efter omstart.',async()=>{
      await page.goto('about:blank');
      await service.restart();
      await go(supplier);
      const path=await balance(true);
      const bytes=await page.evaluate(async path=>{
        const r=await fetch(path);return r.ok?[...new Uint8Array(await r.arrayBuffer())]:[];
      },path);
      assert.deepEqual(Buffer.from(bytes),file.buffer);
      assert.match(await page.locator('main').innerText(),sites?/Granska betalningsunderlag/:/\bBetald\b/);
      await go('history');
      if(!sites)assert.ok((await api('audit')).items.some(a=>a.action==='manual_match'));
      assert.match(await page.locator('main').innerText(),/match/i);
    });
  }
  async function controls(){
    await page.setViewportSize({width:1440,height:940});
    const canWrite=role!=='viewer',canManage=!sites||['owner','admin'].includes(role);
    const open=sites?button('Ny faktura'):page.locator('[data-action=new-invoice]').first();
    await check(sites?'button Ny faktura':'button Lägg till faktura',canWrite?'Öppna och avbryt utan att spara':'Inaktiverad för läsbehörighet',async()=>{
      assert.equal(await open.isDisabled(),!canWrite);
      if(canWrite){
        await open.click();await dialog.waitFor();
        await dialog.getByRole('button',{name:'Avbryt'}).click();await dialog.waitFor({state:'hidden'});
        await balance(true);
      }
    });
    const status=sites?page.getByLabel('Fakturastatus',{exact:true}):page.locator('[data-filter-select=status]');
    const entry=sites?button('Öppna faktura 0606'):page.locator('[data-invoice]').first();
    await check(sites?'select Fakturastatus':'select Status',sites?'Manuell koppling visas för granskning, inte som verifierad betalning.':'Delbetalningar utesluter fakturan, betalda visar den.',async()=>{
      await status.selectOption('partial');await entry.waitFor({state:'hidden'});
      await status.selectOption('paid');
      if(sites){
        await entry.waitFor({state:'hidden'});
        await status.selectOption('review');
      }
      await entry.waitFor();await status.selectOption('all');
    });
    await check(sites?'button Exportera fakturor som CSV':'button Exportera','Nedladdad CSV innehåller ursprungligt fakturanummer.',async()=>{
      const [download]=await Promise.all([page.waitForEvent('download'),click(sites?'Exportera fakturor som CSV':'Exportera')]);
      const stream=await download.createReadStream();
      const bytes=[];for await(const chunk of stream)bytes.push(chunk);
      assert.match(Buffer.concat(bytes).toString(),/0606/);
      await download.delete();
    });
    await page.setViewportSize({width:320,height:780});
    await check(sites?'button Öppna menyn':'button Öppna meny','Fokus i menyn och tillbaka med Escape.',async()=>{
      const trigger=button(sites?'Öppna menyn':'Öppna meny');
      await trigger.click();
      await page.locator('.sidebar :focus').first().waitFor();
      await page.keyboard.press('Escape');
      await page.locator(sites?'.mobile-menu:focus':'.mobile-toggle:focus').waitFor();
    });
    await page.setViewportSize({width:1440,height:940});
    const paths=sites?['overview','receivable','payable','bank','review','settings']:['overview','customers','bank','review','settings'];
    for(const target of paths){
      const attr=sites?'href':'data-nav';
      const link=page.locator('.sidebar:visible .nav-item['+attr+'="'+(sites?target==='overview'?'/':'/?view='+target:target)+'"]').first();
      const name=(sites?'a ':'button ')+(await link.innerText()).replace(/\s+/g,' ').trim();
      await check(name,'Navigera till '+target+' med markerad meny.',async()=>{
        await link.click();
        await page.waitForURL(url=>(url.searchParams.get(sites?'view':'tab')||'overview')===target);
        await page.locator('.sidebar:visible .nav-item[aria-current=page]').first().waitFor();
        assert.equal(await link.getAttribute('aria-current'),'page');
      });
      view=target;
      if(sites&&['overview','bank','review'].includes(target)){
        await check('button Kontrollera alla betalningar',canManage?'Tillgänglig för administratör':'Spärrad utan integrationsbehörighet',async()=>{
          const control=button('Kontrollera alla betalningar');
          await control.waitFor();
          assert.equal(await control.isDisabled(),!canManage);
        });
      }
      if(target==='bank'||target==='review'||target==='payable'||target==='receivable'){
        const selector=sites?'.filter-tabs button[aria-pressed]':target==='bank'?'[data-bank-filter]':'[data-control-filter]';
        const buttons=page.locator(selector+':visible');
        for(let i=0;i<await buttons.count();i++){
          const control=buttons.nth(i),label=(await control.innerText()).replace(/\s+/g,' ').trim();
          await check('button '+label,'Aktiverar valt filter',async()=>{
            await control.click();
            assert.ok(await control.evaluate(n=>n.getAttribute('aria-pressed')==='true'||n.classList.contains('active')));
          });
        }
      }
      if(target==='settings'&&sites){
        await check('button Spara företagsuppgifter','Rätt roll för företagsinställningar',async()=>{
          const save=button('Spara företagsuppgifter');await save.waitFor();
          assert.equal(await save.isDisabled(),!canManage);
        });
      }
    }
  }
  try{
    if(!sites||role==='owner')await lifecycle();
    await go(supplier);
    if(role==='viewer')await check('Skrivskydd','Faktura kan inte registreras av en läsare, revision oförändrad.',async()=>{
      const {revision}=await api('state');
      const response=await page.request.post(origin+'/api/state',{
        headers:{...identity,origin,'x-company-id':'qa','x-company-context-version':'1'},
        data:{revision,requestId:crypto.randomUUID(),command:{type:'invoice.save',invoice:{direction:'payable',party:'QA AB',number:'0044',issued:'2026-10-25',reviewed:true,total:75000}}}
      });
      assert.equal(response.status(),403);
      assert.equal((await api('state')).revision,revision);
    });
    await check('input Sök fakturor','Matchar 0606, utesluter okänd post och återställer listan.',async()=>{
      const search=page.getByLabel('Sök fakturor',{exact:true}).first();
      const entry=sites?button('Öppna faktura 0606'):page.locator('[data-invoice]').first();
      await search.fill('0606');await entry.waitFor();
      await search.fill('saknas12345');await entry.waitFor({state:'hidden'});
      await search.fill('');await entry.waitFor();
    });
    await controls();
    await go('settings');
    await check('OpenAI-status','Endast för behörig administratör. Ingen liveaktivering.',async()=>{
      const admin=!sites||role==='owner'||role==='admin';
      const action=sites?button(/AI-status/):page.locator('[data-action=ai-status]');
      if(admin){
        await action.click();
        await page.getByText(/OPENAI_DISABLED|Avstängd|Avstängt|inaktiverad/i).first().waitFor();
      }else assert.equal(await action.count(),0);
      if(admin)assert.equal((await api('admin/ai-status')).liveVerified,false);
      else{
        const denied=await page.request.get(origin+'/api/admin/ai-status',{headers:{...identity,'x-company-id':'qa','x-company-context-version':'1'}});
        assert.equal(denied.status(),403);
      }
    });
  }catch(error){
    errors.push({...context(),message:error.message.slice(0,600)});
    console.error(runtime,role,step,error.message.slice(0,380));
    await page.screenshot({path:join(output,'failure-'+runtime+'-'+role+'.png')});
  }
  if(process.env.MG_E2E_SMOKE!=='1'){
    for(const name of views[runtime]){
      step='Sidvisning';
      try{
        await go(name);
        const testedWidths=sites&&role!=='owner'?[390,1440]:widths;
        for(const width of testedWidths){
          await page.setViewportSize({width,height:900});
          await page.evaluate(()=>document.fonts.ready);
          const path=[runtime,role,name.replace('/','page-'),width].join('-')+'.png';
          await page.screenshot({path:join(output,path),fullPage:true,animations:'disabled'});
          const {overflow,controls}=await page.evaluate(()=>{
            const nodes=[...document.querySelectorAll('button,a[href],select,textarea,input:not([type=hidden]),summary,[role=tab],[role=checkbox]')];
            const controls=nodes.filter(n=>n.getClientRects().length&&!n.closest('[inert]')).map(n=>{
              const label=n.getAttribute('aria-label')||n.getAttribute('title')||n.labels?.[0]?.innerText||n.placeholder||n.innerText||n.name||n.type;
              return {label:n.localName+' '+String(label).replace(/\s+/g,' ').slice(0,78),disabled:n.matches(':disabled,[aria-disabled=true]')};
            });
            return {overflow:document.documentElement.scrollWidth-innerWidth,controls};
          });
          geometry.push({...context(),width,overflow,path,controls:controls.length});
          if(overflow>1)throw Error('Horizontal overflow '+overflow+'px at '+width);
          for(const {label,disabled} of controls){
            const key=JSON.stringify([runtime,view,role,label]);
            if(!matrix.has(key))record(label,'Funktionsprov behövs',disabled?'Inaktiverad':'Synlig','NOT RUN',path);
          }
        }
        record('Sidvisning','Läsbar arbetsyta utan sidspill','HTTP 200, main synlig, '+testedWidths.join('/')+' px','VERIFIED','geometry.json');
        results.push({...context(),status:'VERIFIED'});
      }catch(error){
        errors.push({...context(),message:error.message.slice(0,250)});
        record('Sidvisning','Läsbar arbetsyta utan sidspill',error.message.slice(0,150),'FAILED','geometry.json');
        console.error(runtime,role,name,error.message.slice(0,120));
      }
    }
  }
  await page.close();
}

try{
  for(const runtime of Object.keys(views)){
    const service=await localRuntime(runtime==='Sites');
    try{
      for(const role of runtime==='Sites'?roles:['administrator'])await run(runtime,service,role);
    }finally{await service.close();}
  }
}finally{
  await browser.close();
  writeJson(join(output,'geometry.json'),geometry);
  writeJson(join(output,'responses.json'),network);
  const rows=[['Runtime','Sida','Roll','Kontroll','Förväntat resultat','Faktiskt resultat','Status','Testbevis'],...matrix.values()];
  writeFileSync(join(output,'controls.csv'),'\ufeff'+rows.map(row=>row.map(x=>'"'+x.replaceAll('"','""')+'"').join(';')).join('\r\n'),{mode:0o600});
  writeJson(join(output,'results.json'),{source,browser:browser.version(),synthetic:true,results,errors});
  console.log({checks:results.length,errors:errors.length,layouts:geometry.length,rows:matrix.size});
}
assert.deepEqual(errors,[]);
