// Isolated production builds only. Run after installing the locked browser and Sites tools.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {chromium,firefox,webkit} from 'playwright';
import {localRuntime} from './local-runtime.mjs';
import {adminAcceptance} from './admin-acceptance.mjs';
import {captureSource,sourceSummary,runtimeInfo} from '../../scripts/quality/core.mjs';

const out=resolve(process.argv[2]||'.codex-work/appearance');
mkdirSync(out,{recursive:true,mode:0o700});
const engines={chromium,firefox,webkit};
const widths=[320,390,768,1024,1440,1920];
const views={
  Node:'overview customers suppliers bank connections import review messages settings history help'.split(' '),
  Sites:'overview receivable payable bank connections imports review documents messages settings history contacts /bank /gmail /kundmeddelanden'.split(' ')
};
const report={synthetic:true,source:sourceSummary(captureSource()),runtime:runtimeInfo(),startedAt:new Date().toISOString(),versions:{},checks:[],screens:[],axe:[],errors:[],disabled:[]};
const save=()=>writeFileSync(join(out,'report.json'),JSON.stringify(report,null,2),{mode:0o600});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
async function settled(page){
  await page.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
    const start=performance.now();
    for(;;){
      const active=document.getAnimations().filter(a=>a.playState==='running'&&a.effect?.getTiming().iterations!==Infinity);
      if(!active.length)break;
      if(performance.now()-start>3000)throw Error('Motion did not settle '+active.map(a=>a.animationName||a.transitionProperty).slice(0,8));
      await new Promise(ok=>requestAnimationFrame(ok));
    }
  });
}
async function exercise(browser,engine,app,site,mobile,visual){
  const runtime=site?'Sites':'Node',prefix=[runtime,engine,mobile?'touch':visual?'visual':'desktop'].join('-');
  const context=await browser.newContext({locale:'sv-SE',colorScheme:'light',reducedMotion:visual?'reduce':'no-preference',hasTouch:mobile,
    viewport:{width:mobile?390:1440,height:900},serviceWorkers:'block',
    extraHTTPHeaders:site?{'oai-authenticated-user-id':'qa-owner','oai-authenticated-user-email':'owner@example.invalid'}:{}});
  await context.route('**/*',r=>new URL(r.request().url()).origin===app.origin?r.continue():r.abort());
  const page=await context.newPage();
  page.setDefaultTimeout(9500);
  let step='initial';
  const record=check=>{report.checks.push({prefix,step,check});if(process.env.MG_TEST_LOG)console.log(prefix,step,check);};
  const failure=message=>report.errors.push({prefix,step,message:String(message).slice(0,480)});
  page.on('pageerror',err=>failure(err.message));
  page.on('console',msg=>{if(msg.type()==='error')failure(msg.text())});
  const startErrors=report.errors.length;
  await context.tracing.start({screenshots:true,snapshots:true,sources:false});
  const card=page.locator(site?'.economy-card:enabled':'.control-stats .stat').first();
  const appearance=page.getByRole('button',{name:'Utseende',exact:true});
  const dialog=page.getByRole('dialog',{name:'Utseende'});
  const theme=async name=>{
    await dialog.getByRole('radio',{name}).check();
    await page.locator('html[data-theme="'+(name==='Mörkt'?'dark':'light')+'"]').waitFor();
  };
  const nav=page.locator(site?'.desktop-navigation .nav-item':'.sidebar .nav-item');
  const click=locator=>mobile?locator.tap():locator.click();
  const close=async()=>{await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'})};
  const go=async view=>{
    const route=view.startsWith('/')?view:'/?'+(site?'view':'tab')+'='+view;
    const r=await page.goto(app.origin+route,{waitUntil:'networkidle'});
    assert.equal(r.status(),200);
    await page.locator('main:visible').first().waitFor();
    if(view==='overview')await card.waitFor();
    assert.doesNotMatch(await page.locator('main:visible').first().innerText(),/Det gick inte att öppna|Företagsåtkomsten behöver kontrolleras/);
  };
  try{
    if(visual){
      await page.addInitScript({path:resolve('sites/node_modules/axe-core/axe.min.js')});
      const auditPage=()=>page.evaluate(async()=>{
        const result=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});
        return {version:axe.version,incomplete:result.incomplete.map(x=>x.id),violations:result.violations.flatMap(r=>r.nodes.map(n=>[r.id,n.target.join(' '),n.failureSummary.slice(0,260)]))};
      });
      for(const mode of ['light','dark']){
        await go('overview');
        await appearance.click();await theme(mode==='light'?'Ljust':'Mörkt');await close();
        for(const view of [...views[runtime],'/integritetspolicy','/anvandarvillkor']){
          const legal=['/anvandarvillkor','/integritetspolicy'].includes(view);
          step=mode+'-'+view.replace('/','page-');
          await page.setViewportSize({width:1440,height:900});
          if(legal)await page.emulateMedia({colorScheme:mode});
          await go(view);
          if(!legal)assert.equal(await page.locator('html').getAttribute('data-theme'),mode);
          await settled(page);
          if(view==='/bank')assert.equal(await page.locator('.onboarding-error').count(),0);
          if(view==='overview'){
            const companyLink=page.locator(site?'.desktop-navigation a.workspace':'.account-button').first();
            await companyLink.waitFor();
            const label=await companyLink.getAttribute('aria-label');
            const visible=(await companyLink.innerText()).replace(/\s+/g,' ').trim();
            assert.ok(visible&&label?.includes(visible),'The accessible name must include the visible company label');
          }
          const audit=await auditPage();
          report.axe.push({runtime,mode,view,...audit});
          if(audit.violations.length)failure('axe '+JSON.stringify(audit.violations));
          // Normalize only the visible last-refresh timestamp for screenshots, after
          // verifying its format. Banking and all other data keep their real clock.
          if(!view.startsWith('/')){
            const stamp=page.locator(site?'.page-footer > span:last-child':'.page-foot > span:last-child');
            await stamp.evaluate((el,isSite)=>{
              const text=el.firstChild;
              const pattern=isSite?/^Senast hämtat \/ sparat \d\d:\d\d/:/^Uppdaterad \d{4}-\d\d-\d\d \d\d:\d\d/;
              if(!text||text.nodeType!==3||!pattern.test(text.data))throw Error('Missing refresh time in footer');
              text.data=text.data.replace(pattern,isSite?'Senast hämtat / sparat 12:00':'Uppdaterad 2026-12-14 12:00');
            },site);
          }
          const disabled=await page.locator('button:disabled:visible,input:disabled:visible,select:disabled:visible').evaluateAll(nodes=>nodes.map(n=>[n.getAttribute('aria-label')||n.innerText||n.name,n.title||n.getAttribute('aria-describedby')||n.getAttribute('aria-description')||'']));
          if(disabled.length)report.disabled.push({runtime,view,mode,disabled});
          for(const width of widths){
            await page.setViewportSize({width,height:900});
            await settled(page);
            const file=runtime+'-'+step+'-'+width+'.png';
            const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
            if(overflow>1)failure(file+' overflow '+overflow);
            const options={animations:'disabled',fullPage:true,caret:'hide'};
            let bytes=await page.screenshot(options),second,stable=false,attempts=0;
            // A newly rasterized viewport can need a further paint. Require two identical frames.
            for(;attempts<4&&!stable;attempts++){
              if(second)bytes=second;
              second=await page.screenshot(options);
              stable=bytes.equals(second);
            }
            writeFileSync(join(out,file),bytes);
            const hash=digest(bytes);
            if(!stable){writeFileSync(join(out,'diff-'+file),second);failure(file+' unstable');}
            const baseline=process.env.MG_VISUAL_BASELINE&&join(process.env.MG_VISUAL_BASELINE,file);
            const match=baseline?existsSync(baseline)&&hash===digest(readFileSync(baseline)):null;
            if(match===false)failure(file+' differs from baseline');
            report.screens.push({runtime,mode,view,width,file,hash,stable,attempts,match,overflow});
          }
          save();
        }
      }
      if(site){
        step='dark-bank-stale';
        await page.clock.setFixedTime(new Date(Date.now()+3600000));
        await go('/bank');
        await page.locator('.onboarding-error > p').waitFor();
        await page.getByRole('button',{name:'Läs in aktuell status'}).waitFor();
        assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
        const audit=await auditPage();
        report.axe.push({runtime,mode:'dark',view:'/bank-stale',...audit});
        if(audit.violations.length)failure('axe '+JSON.stringify(audit.violations));
        await page.screenshot({path:join(out,'Sites-dark-bank-stale.png'),fullPage:true});
      }
      return;
    }
    await page.addInitScript(()=>{
      window.mgEvents=[];
      for(const kind of ['animationstart','animationend','transitionrun','transitionend','transitioncancel'])
        document.addEventListener(kind,e=>window.mgEvents.push([kind,e.animationName||e.propertyName,e.target.className?.baseVal||String(e.target.className)]),true);
    });
    const observed=async(kind,name)=>page.evaluate(([k,n])=>window.mgEvents.some(([type,e])=>type===k&&e===n),[kind,name]);
    const animation=async(name)=>{
      await settled(page);
      assert.ok(await observed('animationstart',name),'no start for '+name);
      assert.ok(await observed('animationend',name),'no end for '+name);
      record('animation '+name+' start/end');
    };
    step='load';
    await go('overview');
    await animation('mg-enter');await animation('mg-value');
    assert.equal(await page.locator('html').getAttribute('data-motion'),'on');
    if(!mobile){
      step='pointer';
      const original=await card.boundingBox();
      await card.hover({position:{x:12,y:15}});
      const fine=await page.evaluate(()=>matchMedia('(hover:hover) and (pointer:fine)').matches);
      if(fine){
        await page.locator('[data-tilt=active]').waitFor();
        await settled(page);
        const metrics=await card.evaluate(n=>[parseFloat(n.style.getPropertyValue('--mg-y')),getComputedStyle(n,'::before').transform]);
        assert.ok(metrics[0]<-1&&metrics[0]>=-5);
        assert.match(metrics[1],/matrix3d/);
        assert.deepEqual(await card.boundingBox(),original);
        await page.mouse.move(1,1);await settled(page);
        assert.equal(await card.getAttribute('data-tilt'),null);
        assert.equal(await card.evaluate(n=>n.style.getPropertyValue('--mg-y')),'');
        record('3D tilt and reset, stable hit area');
      }else record('no hover media query, static fallback');
    }else{
      await click(card);await page.waitForURL(u=>u.searchParams.get(site?'view':'tab')===(site?'bank':'customers'));
      assert.equal(await page.locator('[data-tilt]').count(),0);
      await page.goBack();await card.waitFor();record('tap navigates without tilt');
    }
    step='preferences';
    await click(appearance);await dialog.waitFor();await animation('mg-open');
    assert.ok(await dialog.evaluate(n=>n.contains(document.activeElement)));
    await theme('Mörkt');await settled(page);
    assert.ok(await observed('transitionend','background-color'));record('theme transition end');
    await theme('Ljust');await theme('Mörkt');await theme('Ljust');await theme('Mörkt');await close();
    if(!mobile)await page.locator('.mg-appearance:focus').waitFor();
    await page.reload({waitUntil:'networkidle'});await card.waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
    record('rapid changes, Escape, focus and persistence');
    await click(appearance);await theme('System');await close();
    await page.emulateMedia({colorScheme:'dark'});
    await page.locator('html[data-theme=dark]').waitFor();record('system change');
    await page.emulateMedia({colorScheme:'light'});
    await page.locator('html[data-theme=light]').waitFor();
    if(!mobile){
      step='dialog focus race';
      await click(appearance);
      await dialog.evaluate(panel=>{
        panel.close();
        document.querySelector('.sidebar .nav-item').focus();
      });
      await dialog.waitFor({state:'detached'});
      assert.equal(await nav.first().evaluate(n=>n===document.activeElement),true);
      record('queued close does not steal focus');
      step='rapid navigation';
      await nav.nth(1).click();await nav.nth(2).click();await nav.first().click();
      await card.waitFor();await card.dblclick();
      await page.waitForURL(u=>u.searchParams.get(site?'view':'tab')===(site?'bank':'customers'));
      await nav.first().click();await card.waitFor();record('rapid navigation and double click');
    }
    step='isolated projection';
    // Exercise edge cases separately from the persisted register in local-e2e.
    await page.evaluate(site=>{
      const host=document.createElement('div');host.className='mg-flow';host.id='projection-test';
      document.querySelector('main').prepend(host);
      const tx=(id,day,n,fields={})=>({id,currency:'SEK',...(site?{date:day,amount:n,party:'<b>QA</b>'}:{booked_at:day,amount_cents:n,payer:'<b>QA</b>'}),...fields});
      const rows=[tx('a','2024-02-29',40001),tx('b','2024-02-28',-12002),tx('a','2024-02-29',40001),
        tx('c','2024-02-29',40001,site?{parentId:'a'}:{parent_bank_reference:'a'}),
        tx('d','2024-02-30',100),tx('e','2024-02-23',125,{currency:'EUR'}),tx('f','2024-01-03',-501),
        tx('g','2024-02-05',1200,site?{ignored:true}:{excluded:true})];
      const initial=JSON.stringify(rows);
      window.mgUI.flow(host,rows,site);if(initial!==JSON.stringify(rows))throw Error('Projection mutated its input');
    },site);
    const chart=page.locator('#projection-test');
    const net=async()=> (await chart.locator('.mg-point').innerText()).replace(/\s/g,'');
    assert.equal(await net(),'Nettoförperioden279,99kr');
    await animation('mg-grow');
    assert.equal(await chart.locator('.mg-entry').count(),2);
    assert.equal(await chart.locator('.mg-entry b').count(),0);
    await chart.locator('select').selectOption('quarter');
    assert.equal(await net(),'Nettoförperioden274,98kr');
    await chart.locator('select').selectOption('year');
    const segment=chart.locator('.mg-bar').nth(1);
    await click(segment);assert.equal(await segment.getAttribute('aria-pressed'),'true');
    await click(segment);assert.equal(await net(),'Nettoförperioden274,98kr');
    record('period selection, interrupted bars, duplicates, child, currency, leap day, signed öre');
    await chart.evaluate((host,site)=>{
      const rows=[Number.MAX_SAFE_INTEGER,1].map((n,i)=>({id:String(i),currency:'SEK',date:'2024-02-20',booked_at:'2024-02-20',amount:n,amount_cents:n}));
      window.mgUI.flow(host,rows,site);
    },site);
    assert.match(await chart.innerText(),/kan inte summeras säkert/);
    await chart.evaluate(n=>n.remove());record('unsafe totals withheld');
    step='reduced motion';
    await click(appearance);await dialog.getByRole('checkbox').uncheck();
    await close();await page.reload({waitUntil:'networkidle'});await card.waitFor();
    assert.equal(await page.locator('html').getAttribute('data-motion'),'off');
    if(!mobile)await card.hover();
    await settled(page);
    assert.equal(await page.locator('[data-tilt]').count(),0);
    assert.equal(await page.evaluate(()=>document.getAnimations().length),0);
    await click(appearance);await dialog.getByRole('checkbox').check();await close();
    await page.emulateMedia({reducedMotion:'reduce'});await page.locator('html[data-motion=off]').waitFor();
    await click(appearance);assert.equal(await dialog.getByRole('checkbox').isDisabled(),true);
    await theme('Mörkt');await close();
    await click(card);await page.waitForURL(u=>u.searchParams.get(site?'view':'tab')===(site?'bank':'customers'));
    assert.equal(await page.evaluate(()=>document.getAnimations().length),0);
    record('manual and OS motion reduction, navigation remains functional');
    await page.emulateMedia({reducedMotion:'no-preference'});await page.locator('html[data-motion=on]').waitFor();
    await settled(page);
    assert.equal(await page.evaluate(()=>document.getAnimations().filter(a=>a.effect.getTiming().iterations===Infinity).length),0);
    record('no continuous animation at rest');
  }catch(err){failure(err.stack||err)}
  finally{
    const failed=report.errors.length!==startErrors;
    if(failed)await page.screenshot({path:join(out,prefix+'-failed.png')}).catch(()=>{});
    await context.tracing.stop(failed?{path:join(out,prefix+'.zip')}:{});
    await context.close();save();
    console.log(prefix,failed?report.errors.slice(startErrors, startErrors+3):'PASS');
  }
}
const selected=(process.env.MG_TEST_ENGINES||'chromium,firefox,webkit').split(',');
for(const site of [false,true]){
  const app=await localRuntime(site);
  try{
    for(const name of selected){
      const driver=engines[name];
      const browser=await driver.launch({executablePath:process.env['MGEORGE_QA_'+name.toUpperCase()]||driver.executablePath()});
      report.versions[name]=browser.version();
      try{
        if(process.env.MG_VISUAL_ONLY!=='1')for(const mobile of [false,true])await exercise(browser,name,app,site,mobile,false);
        if(name==='chromium'&&process.env.MG_MOTION_ONLY!=='1')await exercise(browser,name,app,site,false,true);
      }finally{await browser.close()}
    }
  }finally{await app.close();save()}
}
// Chromium's complete interaction matrix includes these admin workflows. Check
// the same real APIs, database effects and originals in the other engines too.
report.admin=[];
if(process.env.MG_MOTION_ONLY!=='1'&&process.env.MG_VISUAL_ONLY!=='1')for(const name of selected.filter(name=>name!=='chromium')){
  const driver=engines[name],browser=await driver.launch({executablePath:process.env['MGEORGE_QA_'+name.toUpperCase()]||driver.executablePath()});
  try{
    const result=await adminAcceptance(browser,join(out,'admin-'+name));
    report.admin.push({engine:name,checks:result.results.length,errors:result.errors});
  }catch(error){report.errors.push({engine:name,step:'admin workflow',message:String(error.message).slice(0,600)});}
  finally{await browser.close();save();}
}
console.log({checks:report.checks.length,screens:report.screens.length,scans:report.axe.length,admin:report.admin,errors:report.errors.length});
report.finishedAt=new Date().toISOString();report.sourceAfter=sourceSummary(captureSource());
report.sourceChangedDuringRun=report.source.commit!==report.sourceAfter.commit||report.source.contentSha256!==report.sourceAfter.contentSha256;save();
if(report.errors.length||report.sourceChangedDuringRun)process.exitCode=1;
