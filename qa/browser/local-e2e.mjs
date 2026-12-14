// Real browser, API and storage. No provider traffic, no API response intercepts.
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
import {localRuntime,roles,fixtureAccount} from './local-runtime.mjs';
import {buildOpticalInputs} from '../../test/helpers/ocr-quality-corpus.mjs';
import {captureSource,sourceSummary,writeJson} from '../../scripts/quality/core.mjs';
import {adminAcceptance} from './admin-acceptance.mjs';

const output=resolve(process.argv[2]||'.codex-work/local-e2e');
const reduced=process.env.MG_E2E_REDUCED==='1';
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
  const page=await browser.newPage({viewport:{width:1440,height:940},extraHTTPHeaders:identity,acceptDownloads:true,colorScheme:reduced?'dark':'light',reducedMotion:reduced?'reduce':'no-preference'});
  const beforeErrors=errors.length;
  await page.context().tracing.start({screenshots:true,snapshots:true,sources:false});
  page.setDefaultTimeout(8500);
  let view='overview',step='Start';
  const context=()=>({runtime,role,view,step});
  page.on('pageerror',err=>errors.push({...context(),message:err.message}));
  page.on('response',r=>{
    const url=new URL(r.url());
    if(url.pathname.startsWith('/api/'))network.push({...context(),path:url.pathname,method:r.request().method(),status:r.status(),ms:Math.round(r.request().timing().responseStart)});
  });
  // Restrict even the synthetic identity to this fresh loopback origin.
  await page.context().route('**/*',route=>{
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
        await page.setViewportSize({width:320,height:820});
        const footer=dialog.locator('.modal-footer');
        await footer.scrollIntoViewIfNeeded();
        const actions=footer.getByRole('button');
        assert.deepEqual(await actions.allTextContents().then(labels=>labels.map(text=>text.trim())),['Avbryt','Spara granskad faktura']);
        for(const action of await actions.all()){
          const box=await action.boundingBox();
          assert.ok(box&&box.x>=0&&box.x+box.width<=320&&box.y>=0&&box.y+box.height<=820,'Dialog button clipped at 320px');
        }
        await page.screenshot({path:join(output,'Sites-invoice-dialog-320.png')});
        await post('/api/state',()=>click('Spara granskad faktura'));
        await page.setViewportSize({width:1440,height:940});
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
        await check(canManage?'Behörighet · starta kontroll':'button Kontrollera alla betalningar',canManage?'Tillgänglig för administratör':'Spärrad utan integrationsbehörighet',async()=>{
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
        await check(canManage?'Behörighet · spara företag':'button Spara företagsuppgifter','Rätt roll för företagsinställningar',async()=>{
          const save=button('Spara företagsuppgifter');await save.waitFor();
          assert.equal(await save.isDisabled(),!canManage);
        });
      }
    }
  }
  const describe=n=>{
    const text=n.getAttribute('aria-label')||(!n.disabled&&n.getAttribute('title'))||n.labels?.[0]?.innerText||n.placeholder||n.innerText||n.name||n.type;
    return n.localName+' '+String(text).replace(/\s+/g,' ').slice(0,78);
  };
  // Run each shared control from each source view. A passing link on one page
  // cannot cover a stale link on another. Never submit provider forms here.
  async function exerciseView(name){
    await page.setViewportSize({width:1440,height:940});
    const label=locator=>locator.evaluate(describe);
    const asserted=async(c,expected,action)=>check(await label(c),expected,action);
    const current=()=>new URL(page.url()).searchParams.get(sites?'view':'tab')||'overview';
    const main=page.locator('main:visible').first();
    const standalone=name.startsWith('/');
    const appearance=button('Utseende');
    const preferences=page.getByRole('dialog',{name:'Utseende'});
    await asserted(appearance,'Öppna med tangentbord, stäng och återställ fokus',async()=>{
      await appearance.focus();await page.keyboard.press('Enter');await preferences.waitFor();
      if(name==='overview'){
        for(const [key,title] of [['dark','Mörkt'],['light','Ljust'],['system','System']]){
          const choice=preferences.getByRole('radio',{name:title});
          await asserted(choice,'Spara '+title+' och använd rätt palett',async()=>{
            await choice.check();
            assert.equal(await page.evaluate(()=>localStorage.getItem('mg.appearance')),key);
            assert.equal(await page.locator('html').getAttribute('data-theme'),key==='dark'||(key==='system'&&reduced)?'dark':'light');
          });
        }
        const motion=preferences.getByRole('checkbox');
        await asserted(motion,reduced?'Operativsystemets val har företräde':'Slå av rörelser och slå på dem igen',async()=>{
          if(reduced){
            assert.equal(await motion.isDisabled(),true);
            assert.equal(await page.locator('html').getAttribute('data-motion'),'off');
            return;
          }
          for(const expected of ['off','on']){
            await motion.click();
            assert.equal(await page.locator('html').getAttribute('data-motion'),expected);
          }
        });
        const close=preferences.getByRole('button',{name:'Stäng utseende'});
        await asserted(close,'Stäng dialogrutan',()=>close.click());
      }else await page.keyboard.press('Escape');
      await preferences.waitFor({state:'detached'});
      await page.locator('.mg-appearance:focus').waitFor();
    });
    if(name==='overview'){
      const range=page.getByLabel('Period för kassaflöde'),month=page.getByLabel('Månad i vald period');
      const items=sites?(await api('state')).state.transactions:(await api('bank-transactions')).items;
      assert.equal(items.length,1);
      const entry=items[0],amount=sites?entry.amount:entry.amount_cents;
      assert.equal(amount,-375000);
      const anchor=(sites?entry.date:entry.booked_at).slice(0,7);
      const normalize=text=>text.replace(/\s/g,'');
      const total=async()=>{
        assert.equal(normalize(await page.locator('.mg-sum .mg-out').innerText()),'↑Ut3750,00kr');
        assert.equal(await page.locator('.mg-entry').count(),1);
      };
      await asserted(range,'En enda registrerad utbetalning i månad, kvartal och år',async()=>{
        for(const [key,n] of [['quarter',3],['year',12],['month',Math.ceil(new Date(Date.UTC(+anchor.slice(0,4),+anchor.slice(5),0)).getUTCDate()/5)]]){
          await range.selectOption(key);
          assert.equal(await page.locator('.mg-bar').count(),n);
          await total();
        }
      });
      await asserted(month,'Tom period ger inga påhittade värden, återställ rätt belopp',async()=>{
        assert.equal(await month.inputValue(),anchor);
        await month.fill('2001-01');await month.press('Tab');await page.locator('.mg-no-data').waitFor();
        assert.equal(await page.locator('.mg-sum').count(),0);
        await month.fill(anchor);await month.press('Tab');await page.locator('.mg-sum').waitFor();await total();
      });
      for(const bar of await page.locator('.mg-bar').all()){
        await asserted(bar,'Visa vald delperiod och sedan hela periodens netto',async()=>{
          await bar.click();assert.equal(await bar.getAttribute('aria-pressed'),'true');
          assert.equal(await page.locator('.mg-point').innerText(),await bar.getAttribute('aria-label'));
          await bar.press('Enter');assert.equal(await bar.getAttribute('aria-pressed'),'false');
          assert.match(normalize(await page.locator('.mg-point').innerText()),/Nettoförperioden[−-]3750,00kr/);
        });
      }
      await balance(true);
    }
    if(sites){
      const company=page.getByLabel('Aktivt företag',{exact:true});
      await asserted(company,'Endast det tilldelade företaget är valbart',async()=>{
        assert.deepEqual(await company.locator('option').allTextContents(),['Syntetiska Test AB']);
        assert.equal(await company.inputValue(),'qa');
        await company.focus();await page.keyboard.press('ArrowDown');
        assert.equal(await company.inputValue(),'qa');
      });
    }
    if(!standalone){
      const refresh=button(sites?'Uppdatera':'Uppdatera översikten');
      await asserted(refresh,'Hämta aktuellt register och behåll vald sida',async()=>{
        const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===(sites?'/api/state':'/api/dashboard')),refresh.click()]);
        assert.equal(response.status(),200);
        assert.equal(current(),name);
        await balance(true);
      });
      if(sites){
        const search=page.getByLabel('Sök i arbetsytan');
        await asserted(search,'Hitta faktura 0606 och stäng med Escape',async()=>{
          await search.fill('0606');
          const results=page.locator('#workspace-search-results');
          await results.getByText(/0606/).first().waitFor();
          await search.press('Escape');
          await results.waitFor({state:'hidden'});
        });
        const skip=page.locator('.skip-link').first();
        await asserted(skip,'Tangentbordslänken flyttar fokus till huvudinnehållet',async()=>{
          await skip.focus();await skip.press('Enter');
          await page.locator('#main-content:focus').waitFor();
        });
      }else{
        const bell=button('Visa aviseringar');
        await asserted(bell,'Öppna aviseringar och stäng med Escape',async()=>{
          await bell.click();await dialog.getByText('Aviseringar',{exact:true}).waitFor();
          await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
        });
      }
      await page.setViewportSize({width:390,height:845});
      const toggle=button(sites?'Öppna menyn':'Öppna meny');
      await asserted(toggle,'Mobil meny med fokus och återgång',async()=>{
        await toggle.click();await page.locator('.sidebar :focus').first().waitFor();
        await page.keyboard.press('Escape');
        await page.locator(sites?'.mobile-menu:focus':'.mobile-toggle:focus').waitFor();
      });
      await page.setViewportSize({width:1440,height:940});
    }
    for(const summary of await page.locator('summary:visible').all()){
      await asserted(summary,'Visa och dölj innehåll med tangentbordet',async()=>{
        const expanded=()=>summary.evaluate(n=>n.parentElement.open);
        const initial=await expanded();
        await summary.press('Enter');assert.equal(await expanded(),!initial);
        await summary.press('Enter');assert.equal(await expanded(),initial);
      });
    }
    for(const pager of await page.getByRole('button',{name:/^(Föregående|Nästa) sida$/}).all()){
      await asserted(pager,'En enda sida ger spärrad sidväxling',async()=>assert.equal(await pager.isDisabled(),true));
    }
    if(name==='bank'){
      const search=page.getByLabel('Sök bankhändelser',{exact:true});
      const row=sites?button(/Visa betalning/):page.locator('[data-transaction]').first();
      await asserted(search,'Begränsa till en träff, noll träffar och återställ',async()=>{
        if(!sites)await page.locator('[data-bank-filter=all]').click();
        await row.waitFor();await search.fill('saknas12345');await row.waitFor({state:'hidden'});
        await search.fill('');await row.waitFor();
      });
    }
    if(!sites&&['suppliers','customers'].includes(name)){
      for(const selector of ['[data-filter-select=date]','[data-filter-select=status]','[data-invoice-sort]','[data-page-size]']){
        const field=page.locator(selector);
        await asserted(field,'Byt val, uppdatera listan och återställ',async()=>{
          const initial=await field.inputValue();
          const value=await field.locator('option').evaluateAll(nodes=>nodes.find(n=>!n.selected).value);
          await field.selectOption(value);assert.equal(await field.inputValue(),value);
          await field.selectOption(initial);assert.equal(await field.inputValue(),initial);
        });
      }
      const sort=page.locator('button[data-sort]:visible').first();
      await asserted(sort,'Växla sorteringsriktning och återställ',async()=>{
        const before=await label(sort);
        await sort.click();assert.notEqual(await label(sort),before);
        await sort.click();assert.equal(await label(sort),before);
      });
    }
    const writer=role!=='viewer',manager=!sites||['owner','admin'].includes(role);
    if(manager&&name===(sites?'imports':'import')){
      await check('button Starta analys','Slutför en skrivskyddad förhandsgranskning och bevara fakturabalansen',async()=>{
        await button('Starta analys').click();await button('Markera alla analyserade').waitFor({timeout:30000});
        const status=await api('admin/reprocess');assert.equal(status.current.status,'completed');assert.equal(status.current.dry_run,true);await balance(true);
      });
      for(const title of ['Uppdatera status','Markera alla analyserade','Rensa urval'])await check('button '+title,'Åtgärden påverkar endast förhandsgranskning och urval',async()=>{
        await button(title).click();await page.waitForFunction(()=>!document.querySelector('[data-rp=preview]')?.disabled);await balance(true);
      });
      const history=page.getByLabel('Välj tidigare körning');
      await check('select Välj tidigare körning','Historik återläses från beständigt körnings-ID',async()=>{const id=await history.inputValue();await history.selectOption(id);assert.equal((await api('admin/reprocess?run='+id)).current.run_id,id);});
      const approval=page.locator('[data-rp-confirm]');
      await asserted(approval,'Godkännandet kan växlas, men ett tomt urval kan aldrig tillämpas',async()=>{await approval.check();assert.equal(await button('Godkänn vald batch').isDisabled(),true);await approval.uncheck();});
      await asserted(button('Godkänn vald batch'),'Spärrad utan ett valt och godkänt dokument',async()=>assert.equal(await button('Godkänn vald batch').isDisabled(),true));
    }
    if(manager&&name==='settings'){
      await check('button Hämta backupstatus','Aktuell serverstatus läses utan att aktivera backup',async()=>{await button('Hämta backupstatus').click();await page.waitForFunction(()=>!document.querySelector('[data-rp=backup-refresh]')?.disabled);assert.equal((await api('backups')).enabled,false);});
      await check('button Fortsätt säkerhetskopiering','Avstängd när isolerade servern saknar backupkonfiguration',async()=>assert.equal(await button('Fortsätt säkerhetskopiering').isDisabled(),true));
    }
    async function modalControl(c,allowed=true){
      await asserted(c,allowed?'Öppna dialog och stäng utan ny post':'Inaktiverad för rollen',async()=>{
        assert.equal(await c.isDisabled(),!allowed);
        if(!allowed)return;
        await c.click();await dialog.waitFor();
        assert.ok((await dialog.innerText()).trim().length>0);
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'hidden'});
        await balance(true);
      });
    }
    async function downloadControl(c,expected){
      await asserted(c,'Ladda ned fil och kontrollera innehållet',async()=>{
        const [file]=await Promise.all([page.waitForEvent('download'),c.click()]);
        const stream=await file.createReadStream(),parts=[];
        for await(const part of stream)parts.push(part);
        assert.match(Buffer.concat(parts).toString(),expected);
        await file.delete();
      });
    }
    async function navigateButton(c,target,allowed=true,scope){
      await asserted(c,allowed?'Öppna '+target+' och återvänd':'Inaktiverad för läsare',async()=>{
        assert.equal(await c.isDisabled(),!allowed);
        if(!allowed)return;
        await c.click();await page.waitForURL(u=>u.searchParams.get('view')===target);
        await main.waitFor();
        if(scope==='received-month')await page.locator('.filter-tabs button[aria-pressed=true]').filter({hasText:'Inbetalt denna månad'}).waitFor();
        else if(scope)assert.equal(await page.getByLabel('Fakturastatus',{exact:true}).inputValue(),scope);
        await page.goBack();await c.waitFor();
        assert.equal(current(),name);
      });
    }
    if(!sites){
      for(const c of await page.locator('[data-action=bank-file]:visible,[data-action=upload-invoice]:visible').all()){
        const bank=await c.getAttribute('data-action')==='bank-file';
        await asserted(c,'Rätt filtyper och avbryt utan att spara',async()=>{
          const [picker]=await Promise.all([page.waitForEvent('filechooser'),c.click()]);
          assert.match(await picker.element().getAttribute('accept'),bank?/\.csv/:/\.pdf/);
          await picker.setFiles([]);await balance(true);
        });
      }
      for(const c of await page.locator('[data-action=new-invoice]:visible,[data-action=gmail-settings]:visible,[data-action=import-history]:visible,[data-import]:visible,[data-invoice]:visible').all())await modalControl(c);
      if(name==='settings')await downloadControl(button('Exportera register'),/0606/);
      if(['customers','suppliers'].includes(name)){
        const first=page.locator('button[data-page="1"][aria-current=page]');
        await asserted(first,'Behåll första sidan',async()=>{await first.click();await first.waitFor();});
      }
    }
    if(name===(sites?'receivable':'customers')){
      const q=page.getByLabel('Sök fakturor',{exact:true});
      await asserted(q,'Sök i tomt kundregister och återställ',async()=>{
        await q.fill('0606');assert.equal(await q.inputValue(),'0606');
        assert.equal(await main.getByText('0606',{exact:true}).count(),0);
        await q.fill('');
      });
      await downloadControl(button(sites?'Exportera fakturor som CSV':'Exportera'),/Fakturanummer/);
    }
    if(sites&&name==='overview'){
      for(const [i,target] of ['bank','receivable','payable','review'].entries())await navigateButton(page.locator('.economy-card').nth(i),target,true,['received-month','unpaid','due-window'][i]);
      const connections=button('Anslutningar och driftstatus');
      await asserted(connections,'Visa och dölj driftstatus',async()=>{
        for(const target of ['true','false']){await connections.click();assert.equal(await connections.getAttribute('aria-expanded'),target);}
      });
      await navigateButton(button('Visa alla'),'review');
      for(const [i,target] of ['bank','receivable'].entries())await navigateButton(page.getByRole('button',{name:'Alla',exact:true}).nth(i),target);
    }
    if(sites&&['receivable','payable'].includes(name)){
      await navigateButton(button('Importera faktura'),'imports',writer);
      if(name==='receivable'){
        await modalControl(button('Ny faktura'),writer);
        await modalControl(button('Lägg till faktura'),writer);
        const status=page.getByLabel('Fakturastatus',{exact:true});
        await asserted(status,'Välj betald och återställ till alla',async()=>{
          await status.selectOption('paid');assert.equal(await status.inputValue(),'paid');await status.selectOption('all');
        });
      }else await modalControl(button('Öppna faktura 0606'));
    }
    if(sites&&name==='bank'){
      await modalControl(button('Importera betalningsspecifikation'),writer);
      await modalControl(button('Lägg till'),writer);
      await modalControl(button(/Visa betalning/));
    }
    if(sites&&name==='imports'){
      await modalControl(button('Importera bankunderlag'),writer);
      await modalControl(button('Importera faktura eller mejl'),writer);
      await downloadControl(button('Ladda ned CSV-mall'),/Datum;Belopp;Betalare;OCR/);
    }
    if(sites&&name==='connections'){
      for(const item of await page.locator('main select:visible,main button:visible').all()){
        if(!/Hämta bankalternativ|Koppla banken|select (Företag|Bank med stöd)/.test(await label(item)))continue;
        await asserted(item,'Spärrad utan konfigurerad banktjänst',async()=>assert.equal(await item.isDisabled(),true));
      }
    }
    if(sites&&name==='review'){
      const category=page.getByLabel('Typ av ärende');
      for(const [i,key] of ['all','payments','document','message'].entries()){
        const tab=page.locator('.control-filter-tabs button').nth(i);
        await asserted(tab,'Markera flik och välj motsvarande ärendetyp',async()=>{
          await tab.click();assert.equal(await tab.getAttribute('aria-pressed'),'true');
          assert.equal(await category.inputValue(),key);
        });
      }
      await asserted(category,'Återgå till alla ärenden',async()=>{
        await category.selectOption('all');assert.equal(await page.locator('.control-filter-tabs button').first().getAttribute('aria-pressed'),'true');
      });
      const sort=page.getByLabel('Sortera granskningskön');
      await asserted(sort,'Växla sortering och återställ prioritet',async()=>{
        await sort.selectOption({index:1});assert.notEqual(await sort.inputValue(),'priority');await sort.selectOption('priority');
      });
      const q=page.getByLabel('Filtrera granskningskön');
      await asserted(q,'Skriv och rensa söktext',async()=>{
        await q.fill('saknas');assert.equal(await q.inputValue(),'saknas');await q.fill('');
      });
    }
    if(sites&&['documents','/gmail','messages','/kundmeddelanden'].includes(name)){
      const docs=['documents','/gmail'].includes(name);
      const actions=docs?[['Koppla Gmail',manager],['Tolka väntande underlag',manager],['Aktivera dokumentautomatik',manager]]:
        [['Uppdatera avstämning och kö',writer],['Aktivera Gmail-utskick',manager]];
      for(const [text,allowed] of actions){
        const c=button(text);
        // Keep the permission check separate from an unexecuted provider action.
        await check(allowed?'Behörighet · '+text:await label(c),allowed?'Tillgänglig för rollen':'Spärrad för rollen',async()=>{
          await c.waitFor();assert.equal(await c.isDisabled(),!allowed);
        });
      }
      if(docs){
        if(manager){
          const connect=button('Koppla Gmail');
          await asserted(connect,'Förklara den saknade konfigurationen utan att skapa ett Google-flöde',async()=>{
            const before=network.length;
            await connect.click();
            await page.locator('details[open] summary').filter({hasText:'Kontrollera Gmail-inställningarna'}).waitFor();
            assert.match(await page.locator('details[open]').filter({hasText:'Kontrollera Gmail-inställningarna'}).innerText(),/krypteringsnyckeln/);
            assert.equal(network.slice(before).some(r=>r.path==='/api/gmail/connect'),false);
            await page.getByText('Kontrollera Gmail-inställningarna',{exact:true}).click();
          });
        }
        const other=page.getByLabel(/Visa även övriga underlag/);
        await asserted(other,'Växla visning och återställ',async()=>{
          await other.check();assert.equal(await other.isChecked(),true);await other.uncheck();
        });
        if(manager)await check('button Tolka väntande underlag','Läs den tomma OCR-kön utan ny faktura',async()=>{
          await post('/api/gmail/process',()=>click('Tolka väntande underlag'));
          await balance(true);
        });
        if(manager)await check('button Aktivera dokumentautomatik','Aktivera och pausa i isolerad D1',async()=>{
          for(const [text,enabled] of [['Aktivera dokumentautomatik',true],['Pausa dokumentautomatik',false]]){
            await post('/api/gmail/automation',()=>click(text));
            assert.equal((await api('gmail/status')).processing.enabled,enabled);
          }
          await button('Aktivera dokumentautomatik').waitFor();
        });
      }else if(writer){
        await check('button Uppdatera avstämning och kö','Kontrollera kön och bevara matchning utan utskick',async()=>{
          await post('/api/customer-messages/reconcile',()=>click('Uppdatera avstämning och kö'));
          await balance(true);
        });
      }
    }
    if(sites&&['settings','history'].includes(name)){
      await downloadControl(button(name==='settings'?'Exportera alla uppgifter':'Exportera hela historiken'),/0606/);
      if(name==='settings')for(const title of ['Företagsnamn','Faktureringsmejl']){
        const c=page.getByLabel(title,{exact:true});
        await asserted(c,'Redigering tillåten enbart för owner och admin',async()=>{
          assert.equal(await c.isDisabled(),!manager);
          if(manager){const old=await c.inputValue();await c.fill('qa@example.invalid');assert.equal(await c.inputValue(),'qa@example.invalid');await c.fill(old);}
        });
      }
    }
    if(sites&&name==='contacts'){
      const q=page.getByLabel('Sök kontakter'),invoice=button(/0606/);
      await asserted(q,'Filtrera bort kontakten och återställ listan',async()=>{
        await invoice.waitFor();await q.fill('saknas12345');await invoice.waitFor({state:'hidden'});await q.fill('');await invoice.waitFor();
      });
      await modalControl(invoice);
    }
    if(!sites&&name==='settings'){
      for(const control of [page.locator('.account-button'),page.locator('.brand[data-nav=overview]')]){
        await asserted(control,'Företagslänk fungerar även före namnändring',async()=>{
          const target=await control.getAttribute('data-nav');await control.click();await page.waitForURL(u=>(u.searchParams.get('tab')||'overview')===target);
          if(target!=='settings')await go('settings');
        });
      }
      const form=page.locator('#settings-form');
      const values={company_name:'Syntetiska Test AB',organization_number:'5560160680',email:'qa@example.invalid',phone:'00000000',bankgiro:'123-4567',address:'Testgatan 1',
        gmail_sync_interval_minutes:0,sync_interval_minutes:0,auto_register_known:false,notifications_due:false,notifications_review:false};
      const controls=await form.locator('input,select').all();
      const names=[];
      for(const field of controls){
        const key=await field.getAttribute('name'),value=values[key];assert.notEqual(value,undefined);
        names.push([key,await label(field)]);
        if(typeof value==='boolean'){await field.setChecked(!value);await field.setChecked(value);}
        else if(typeof value==='number'){await field.selectOption('30');await field.selectOption('0');}
        else await field.fill(value);
      }
      await asserted(button('Spara inställningar'),'Spara och läs tillbaka elva inställningar efter omladdning',async()=>{
        const [response]=await Promise.all([page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url()===origin+'/api/settings'),click('Spara inställningar')]);
        assert.equal(response.status(),200);
        await page.reload({waitUntil:'networkidle'});
        const saved=await api('settings');
        assert.equal(names.length,Object.keys(values).length);
        for(const [key,text] of names){
          const c=field(key),value=values[key];assert.equal(saved[key],value);
          assert.equal(typeof value==='boolean'?await c.isChecked():await c.inputValue(),typeof value==='boolean'?value:String(value));
          record(text,'Beständig inställning '+key,'API och formulär överens efter omladdning','VERIFIED','PATCH /api/settings 200, GET /api/settings 200');
        }
      });
      const ai=button('OpenAI-status');
      await asserted(ai,'Visa status utan aktivering',async()=>{
        const [response]=await Promise.all([page.waitForResponse(origin+'/api/admin/ai-status'),ai.click()]);
        assert.equal((await response.json()).liveVerified,false);await dialog.waitFor();
        await page.keyboard.press('Escape');
      });
    }
    if(!sites&&name==='overview'){
      const other=button('Visa övriga händelser');
      await asserted(other,'Öppna övriga bankhändelser',async()=>{
        await other.click();await page.locator('[data-bank-filter=other].active').waitFor();
        assert.equal(current(),'bank');await page.goBack();await other.waitFor();
      });
    }
    if(!sites&&name==='connections'){
      if(await button('Koppla banken').isVisible())await modalControl(button('Koppla banken'));
      await modalControl(button('Koppla från banken'));
      const range=page.locator('summary').filter({hasText:'Välj datumintervall'});
      await range.click();
      await check('input date','Från och till går att ange utan synkronisering',async()=>{
        const dates=page.locator('input[type=date]:visible');assert.equal(await dates.count(),2);
        for(const [i,d] of ['2026-10-25','2026-10-30'].entries()){
          await dates.nth(i).fill(d);assert.equal(await dates.nth(i).inputValue(),d);
        }
      });
      await range.click();
    }
    if(sites&&name==='overview')await navigateButton(button('Visa underlag'),'review');
    if(sites&&name==='bank'){
      await page.setViewportSize({width:390,height:840});
      await modalControl(page.locator('.bank-payment-card:visible').first());
      await page.setViewportSize({width:1440,height:940});
    }
    if(sites&&name==='settings'){
      if(manager){
        await check('button Spara företagsuppgifter','Spara syntetisk faktureringsadress och läs tillbaka',async()=>{
          const address=role+'@example.invalid';
          await page.getByLabel('Faktureringsmejl',{exact:true}).fill(address);
          await post('/api/state',()=>click('Spara företagsuppgifter'));
          assert.equal((await api('state')).state.company.email,address);
          await go(name);
          assert.equal(await page.getByLabel('Faktureringsmejl',{exact:true}).inputValue(),address);
        });
        const ai=button(/AI-status/);
        await asserted(ai,'Hämta aktuell status utan överföring av dokument',async()=>{
          const [response]=await Promise.all([page.waitForResponse(origin+'/api/admin/ai-status'),ai.click()]);
          assert.equal((await response.json()).liveVerified,false);
        });
      }
      const demo=button('Öppna demoläge');
      await asserted(demo,'Återgå till samma faktura efter demo',async()=>{
          await demo.click();await page.locator('.demo-banner').waitFor();
          await page.setViewportSize({width:1024,height:720});
          const sidebar=page.locator('.desktop-navigation');
          const more=sidebar.getByRole('link',{name:'Import & underlag'});
          await more.focus();
          assert.ok(await more.evaluate(el=>{
            const box=el.getBoundingClientRect();
            return box.top>=0&&box.bottom<=innerHeight&&el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
          }),'Import link must remain reachable on short screens');
          assert.ok(await sidebar.locator('.workspace > div').evaluate(el=>{
            const card=el.parentElement.getBoundingClientRect(),box=el.getBoundingClientRect();
            return box.top>=card.top-1&&box.bottom<=card.bottom+1;
          }),'Company label must fit in the sidebar');
          await page.setViewportSize({width:1440,height:940});
          await click('Avsluta demo');
        await page.locator('.demo-banner').waitFor({state:'hidden'});await go(name);await balance(true);
      });
    }
    if(sites&&name==='/bank'){
      const skip=page.locator('.skip-link').first();
      await asserted(skip,'Hoppa till bankanslutningen',async()=>{
        await skip.focus();await skip.press('Enter');await page.locator('#onboarding-content:focus').waitFor();
      });
      const add=button('Lägg till företag');
      if(await add.isVisible())await asserted(add,'Öppna företagsformulär och avbryt',async()=>{
        await add.click();await button('Skapa företag').waitFor();await click('Avbryt');await add.waitFor();
      });
    }
    if(sites&&['/gmail','/kundmeddelanden'].includes(name)){
      for(const link of await page.locator('a[href="/"]:visible,a[href="/gmail"]:visible').all()){
        const href=await link.getAttribute('href');
        await asserted(link,'Öppna '+href+' och återvänd',async()=>{
          await link.click();await page.waitForURL(origin+href);await main.waitFor();
          await page.goBack({waitUntil:'domcontentloaded'});await link.waitFor();
        });
      }
    }
    for(const link of await page.locator('a[href^="https://"]:visible').all()){
      const destination=await link.getAttribute('href');if(new URL(destination).origin===origin)continue;
      await asserted(link,'Klick öppnar rätt extern måladress; testidentiteten lämnar aldrig loopback',async()=>{
        assert.ok(/^https:\/\/(?:[^/]+\.)?(?:swedbank\.se|chatgpt\.site)\//.test(destination),destination);
        const popup=(await link.getAttribute('target'))==='_blank'?page.waitForEvent('popup'):null;
        await Promise.all([page.context().waitForEvent('request',{predicate:r=>r.url()===destination&&r.method()==='GET'}),link.click()]);
        if(popup)await (await popup).close();else await go(name);
      });
    }
    if(standalone)return;
    const nav=sites?'a[href="/"]:visible,a[href^="/?view="]:visible':'[data-nav]:visible';
    for(const item of await page.locator(nav).all()){
      const target=sites?new URL(await item.getAttribute('href'),origin).searchParams.get('view')||'overview':await item.getAttribute('data-nav');
      assert.ok(views[runtime].includes(target),target);
      const filter=await item.getAttribute('data-filter');
      await asserted(item,'Navigera till '+target+(filter?' med filter '+filter:''),async()=>{
        await item.click();
        await page.waitForURL(url=>(url.searchParams.get(sites?'view':'tab')||'overview')===target);
        await main.waitFor();
        assert.ok((await main.innerText()).trim().length>0);
        if(filter)assert.equal(await page.locator('[data-filter-select=status]').inputValue(),filter);
        if(target!==name){
          await page.goBack();
          await page.waitForURL(url=>url.searchParams.get(sites?'view':'tab')===name||name==='overview'&&url.pathname==='/'&&!url.search);
          await item.waitFor();
        }
      });
    }
    if(sites){
      // These routes cause a real document load. Finish them after same-page navigation.
      const ready=async()=>{
        await page.locator('.sidebar:visible a.workspace[aria-label*="Syntetiska Test AB"]').waitFor();
        if(name==='settings')await page.getByRole('link',{name:/^0 mejlutkast/}).waitFor();
      };
      await ready();
      for(const link of await page.locator('a[href="/bank"]:visible,a[href="/gmail"]:visible,a[href="/kundmeddelanden"]:visible').all()){
        await ready();
        const href=await link.getAttribute('href');
        await asserted(link,'Öppna '+href+' med fungerande retur',async()=>{
          const popup=await link.getAttribute('target')==='_blank';
          const target=popup?(await Promise.all([page.waitForEvent('popup'),link.click()]))[0]:page;
          if(!popup)await link.click();
          await target.waitForURL(origin+href);
          await target.locator('main:visible').first().waitFor();
          if(popup)await target.close();
          else{await page.goBack({waitUntil:'domcontentloaded'});await link.waitFor();}
          assert.equal(current(),name);
        });
      }
    }
  }
  try{
    if(!sites||role==='owner'){
      await lifecycle();
      if(process.env.MG_E2E_AXE==='1')await auditLoaded();
    }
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
          const {overflow,controls,clippedHeadings}=await page.evaluate(()=>{
            const nodes=[...document.querySelectorAll('button,a[href],select,textarea,input:not([type=hidden]),summary,[role=tab],[role=checkbox]')];
            const controls=nodes.filter(n=>n.getClientRects().length&&n.checkVisibility({visibilityProperty:true})&&!n.closest('[inert]')).map(n=>{
              const label=n.getAttribute('aria-label')||(!n.disabled&&n.getAttribute('title'))||n.labels?.[0]?.innerText||n.placeholder||n.innerText||n.name||n.type;
              return {label:n.localName+' '+String(label).replace(/\s+/g,' ').slice(0,78),disabled:n.matches(':disabled,[aria-disabled=true]')};
            });
            const clippedHeadings=[...document.querySelectorAll('.panel-heading > .btn,.panel-heading > .search-field')].filter(n=>{
              const rect=n.getBoundingClientRect(),parent=n.parentElement.getBoundingClientRect();
              return rect.width>0&&(rect.left<parent.left-1||rect.right>parent.right+1||n.scrollWidth>n.clientWidth+1||
                (n.matches('.search-field')&&parent.width>200&&rect.width<140));
            }).length;
            return {overflow:document.documentElement.scrollWidth-innerWidth,controls,clippedHeadings};
          });
          geometry.push({...context(),width,overflow,clippedHeadings,path,controls:controls.length});
          assert.equal(clippedHeadings,0,'Clipped panel controls at '+width);
          if(overflow>1)throw Error('Horizontal overflow '+overflow+'px at '+width);
          for(const {label,disabled} of controls){
            const key=JSON.stringify([runtime,view,role,label]);
            if(!matrix.has(key)){
              const provider=/^button (Koppla Gmail|Aktivera Gmail-utskick|Förnya anslutningen|Uppdatera bankhändelser)$/.test(label);
              if(provider&&!disabled)record(label,'Giltigt externt medgivande','Ingen extern behörighet i testmiljön','BLOCKED',path);
              else record(label,'Funktionsprov behövs',disabled?'Inaktiverad':'Synlig','NOT RUN',path);
            }
          }
        }
        record('Sidvisning','Läsbar arbetsyta utan sidspill','HTTP 200, main synlig, '+testedWidths.join('/')+' px','VERIFIED','geometry.json');
        results.push({...context(),status:'VERIFIED'});
        await exerciseView(name);
      }catch(error){
        errors.push({...context(),message:error.message.slice(0,250)});
        if(step==='Sidvisning')record('Sidvisning','Läsbar arbetsyta utan sidspill',error.message.slice(0,150),'FAILED','geometry.json');
        await page.screenshot({path:join(output,'failure-'+runtime+'-'+role+'.png')});
        console.error(runtime,role,name,step,error.message.slice(0,200));
      }
    }
    if(!sites||role==='owner'||role==='admin'){
      for(const name of sites?['overview','bank','review']:['overview','review']){
        try{
          await go(name);
          await check('button Kontrollera alla betalningar','Beständig körning, avslut eller redovisat hinder utan saldofel',async()=>{
            const {job}=await post('/api/payment-control/run',()=>click('Kontrollera alla betalningar'));
            assert.ok(job.id);
            let run;
            for(let attempt=0;attempt<42;attempt++){
              ({run}=await api('payment-control/overview'));
              assert.equal(run?.id,job.id);
              if(run.status!=='running')break;
              await delay(750);
            }
            assert.ok(['partial','complete'].includes(run.status),run.status);
            assert.ok(run.finished_at);
            await balance(true);
          });
        }catch(error){
          errors.push({...context(),message:error.message.slice(0,250)});
          console.error(runtime,role,name,step,error.message.slice(0,200));
          break;
        }
      }
    }
  }
  await page.context().tracing.stop(errors.length>beforeErrors?{path:join(output,'failure-'+runtime+'-'+role+'.zip')}:{});
  async function auditLoaded(){
    step='Tillgänglighet med sparade underlag';
    const axe=readFileSync(resolve('sites/node_modules/axe-core/axe.min.js'),'utf8');
    const report={};
    const scan=async id=>{
      await page.evaluate(()=>document.fonts.ready);
      const data=await page.evaluate(async()=>{
        const result=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});
        return result.violations.flatMap(r=>r.nodes.map(n=>[r.id,n.target.join(' '),n.failureSummary.slice(0,200)]));
      });
      report[runtime+'-'+id]=data;
      writeFileSync(join(output,'rich-'+runtime+'.json'),JSON.stringify(report));
      assert.deepEqual(data,[],id);
    };
    for(const mode of ['light','dark']){
      await page.emulateMedia({colorScheme:mode,reducedMotion:'reduce'});
      for(const v of (sites?['overview','bank','review','payable','settings','documents','history']:['overview','bank','review','suppliers','settings','history'])){
        await go(v);
        await page.evaluate(axe+'\n;void 0;');
        await scan(mode+'-'+v);
        if(v==='overview'){
          await button('Utseende').click();await scan(mode+'-preferences');await page.keyboard.press('Escape');
        }
        if(v===supplier){
          const invoice=sites?button('Öppna faktura 0606'):page.locator('[data-invoice]').first();
          await invoice.click();await dialog.waitFor();await scan(mode+'-detail');
          await page.screenshot({path:join(output,runtime+'-'+mode+'-detail.png')});
          await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
          await (sites?button('Ny faktura'):page.locator('[data-action=new-invoice]').first()).click();await dialog.waitFor();await scan(mode+'-form');
          await page.screenshot({path:join(output,runtime+'-'+mode+'-form.png')});
        }
      }
    }
    await page.emulateMedia({colorScheme:reduced?'dark':'light',reducedMotion:reduced?'reduce':'no-preference'});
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
  const admin=await adminAcceptance(browser,join(output,'admin'),{reduced});
  results.push(...admin.results);network.push(...admin.network);
  for(const row of admin.matrix)matrix.set(JSON.stringify([row[0],row[1],row[2],row[3]]),row);
}catch(error){
  errors.push({runtime:'runner',message:String(error.message).slice(0,600)});throw error;
}finally{
  await browser.close();
  writeJson(join(output,'geometry.json'),geometry);
  writeJson(join(output,'responses.json'),network);
  const rows=[['Runtime','Sida','Roll','Kontroll','Förväntat resultat','Faktiskt resultat','Status','Testbevis'],...matrix.values()];
  writeFileSync(join(output,'controls.csv'),'\ufeff'+rows.map(row=>row.map(x=>'"'+x.replaceAll('"','""')+'"').join(';')).join('\r\n'),{mode:0o600});
  const headers=['Runtime','Sida','Komponent','Kontroll','Användarroll','Förväntad funktion','Förväntad animation','Observerat resultat','API och databas','Teststatus','Testbevis'];
  const detailed=[headers,...[...matrix.values()].map(([runtime,view,role,control,expected,result,status,proof])=>{
    const kind=control.split(' ')[0];
    const part=({a:'Navigering',button:'Åtgärd',input:'Inmatning',select:'Väljare',summary:'Expanderbar panel',textarea:'Textfält'})[kind]||'Arbetsflöde';
    const animation=reduced?'Avstängd':/Utseende/.test(control)?'Dialog 220 ms':/kassaflöde|vald period/.test(control)?'Staplar 430 ms':
      /Navigera|Öppna .*och återvänd/.test(expected)?'Sidbyte 250 ms där tillämpligt':
      /Inaktiv|Spärrad/.test(expected)?'Statisk':kind==='button'?'Tryck 120 ms där tillämpligt':kind==='summary'?'Expandera 200 ms':'Inbyggd eller statisk';
    const backend=proof.match(/(?:GET|PATCH|POST|DELETE|PUT) \/api\/[^,]+/g)?.join(', ')||'Ingen separat API-observation';
    return [runtime,view,part,control,role,expected,animation,result,backend,status,proof];
  })];
  writeFileSync(join(output,'control-matrix.csv'),'\ufeff'+detailed.map(row=>row.map(x=>'"'+x.replaceAll('"','""')+'"').join(';')).join('\r\n'),{mode:0o600});
  const sourceAfter=sourceSummary(captureSource()),sourceChangedDuringRun=source.commit!==sourceAfter.commit||source.contentSha256!==sourceAfter.contentSha256;
  if(sourceChangedDuringRun)errors.push({runtime:'runner',message:'Source changed during E2E verification'});
  const uncovered=[...matrix.values()].filter(row=>row[6]==='NOT RUN');
  if(uncovered.length)errors.push({runtime:'control-matrix',message:uncovered.length+' visible controls remain NOT RUN',controls:uncovered.map(row=>[row[0],row[1],row[2],row[3]])});
  writeJson(join(output,'results.json'),{source,sourceAfter,sourceChangedDuringRun,reduced,browser:browser.version(),synthetic:true,results,errors});
  console.log({checks:results.length,errors:errors.length,layouts:geometry.length,rows:matrix.size});
}
assert.deepEqual(errors,[]);
