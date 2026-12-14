/** Shared presentation only. No provider, storage of business data or authorization decisions. */
(() => {
  'use strict';
  const root = document.documentElement;
  const modeKey = 'mg.appearance';
  const motionKey = 'mg.motion';
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const load = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const save = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private browsing */ } };
  const preference = () => ['light', 'dark'].includes(load(modeKey)) ? load(modeKey) : 'system';
  let mode = preference(), motion = load(motionKey) !== 'off';
  const canMove = () => motion && !reduced.matches;
  function apply() {
    root.dataset.theme = mode === 'system' ? (scheme.matches ? 'dark' : 'light') : mode;
    root.dataset.motion = canMove() ? 'on' : 'off';
  }
  apply(); // Blocking head script, before the first paint in both clients.

  function appearance(trigger) {
    const panel = document.createElement('dialog');
    panel.className = 'mg-preferences';
    panel.setAttribute('aria-labelledby', 'mg-pref-title');
    panel.innerHTML = '<header><h2 id="mg-pref-title">Utseende</h2><button type="button" aria-label="Stäng utseende">×</button></header>' +
      '<fieldset><legend>Färgtema</legend><div>' +
      [['system','System'],['light','Ljust'],['dark','Mörkt']].map(([key,title]) =>
        '<label><input type="radio" name="mg-theme" value="'+key+'"><span>'+title+'</span></label>').join('') +
      '</div></fieldset><label class="mg-motion"><input type="checkbox" aria-describedby="mg-motion-note"> Rörelse och 3D</label>' +
      '<p id="mg-motion-note"></p>';
    const refresh = () => {
      panel.querySelector('[value="'+mode+'"]').checked = true;
      const check = panel.querySelector('[type=checkbox]');
      check.checked = canMove();
      check.disabled = reduced.matches;
      panel.querySelector('p').textContent = reduced.matches
        ? 'Minskad rörelse är aktiverad i enhetens inställningar.'
        : 'Anpassar övergångar och kortens rörelser. Dina val sparas i den här webbläsaren.';
    };
    refresh();
    panel.onchange = event => {
      if (event.target.name === 'mg-theme') {
        mode = event.target.value;
        save(modeKey,mode);
      } else {
        motion = event.target.checked;
        save(motionKey,motion ? 'on' : 'off');
      }
      resetTilt();
      apply();
      refresh();
    };
    reduced.addEventListener('change', refresh);
    panel.querySelector('button').onclick = () => panel.close();
    panel.onclose = () => {
      reduced.removeEventListener('change', refresh);
      panel.remove();
      // The native close event is queued. A user can already have moved to another control.
      if (trigger.isConnected && document.activeElement===document.body) trigger.focus({preventScroll:true});
    };
    document.body.append(panel);
    panel.showModal();
  }
  document.addEventListener('click', event => {
    const trigger = event.target.closest('.mg-appearance');
    if (trigger && !document.querySelector('.mg-preferences')) appearance(trigger);
  });

  // Transform the decorative surface only. Pointer coordinates always refer to the untransformed target.
  const cards = '.economy-card,.control-stats .stat,.control-connection,.control-connections>button,.bank-card,.import-card,.connection-account,.ai-status,.connection-setting,.document-ocr-status';
  let active, frame = 0, pointerX = 0, pointerY = 0;
  function resetTilt() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!active) return;
    active.removeAttribute('data-tilt');
    for (const key of ['--mg-x','--mg-y','--mg-u','--mg-v']) active.style.removeProperty(key);
    active = null;
  }
  function tilt() {
    frame = 0;
    if (!active?.isConnected || !canMove() || !fine.matches) return resetTilt();
    const rect = active.getBoundingClientRect();
    const x = Math.min(1,Math.max(0,(pointerX-rect.x)/rect.width));
    const y = Math.min(1,Math.max(0,(pointerY-rect.y)/rect.height));
    active.style.setProperty('--mg-x', ((.5-y)*10).toFixed(2)+'deg');
    active.style.setProperty('--mg-y', ((x-.5)*10).toFixed(2)+'deg');
    active.style.setProperty('--mg-u', (x*100).toFixed(1)+'%');
    active.style.setProperty('--mg-v', (y*100).toFixed(1)+'%');
    active.dataset.tilt = 'active';
  }
  document.addEventListener('pointermove', event => {
    if (!canMove() || !fine.matches || event.pointerType === 'touch') return;
    const next = event.target.closest(cards);
    if (next !== active) resetTilt();
    if (!next || next.disabled) return;
    active = next;
    pointerX = event.clientX;
    pointerY = event.clientY;
    if (!frame) frame = requestAnimationFrame(tilt);
  }, {passive:true});
  document.addEventListener('pointerout', e => { if (active && !active.contains(e.relatedTarget)) resetTilt(); }, {passive:true});
  for (const event of ['blur','pointercancel','pagehide','scroll']) window.addEventListener(event,resetTilt,{passive:true});
  for (const query of [reduced,scheme,fine]) query.addEventListener('change', () => { resetTilt(); apply(); });
  window.addEventListener('storage', event => {
    if (event.key && ![modeKey,motionKey].includes(event.key)) return;
    mode = preference();
    motion = load(motionKey) !== 'off';
    resetTilt();
    apply();
  });
  const sek = new Intl.NumberFormat('sv-SE',{style:'currency',currency:'SEK'});
  const monthName = new Intl.DateTimeFormat('sv-SE',{month:'short',timeZone:'UTC'});
  const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit'});
  // Passing a decimal string to Intl avoids rounding away the last öre on large safe integers.
  const cash = n => sek.format((n<0?'-':'')+Math.trunc(Math.abs(n)/100)+'.'+String(Math.abs(n)%100).padStart(2,'0'));
  const el = (tag, cls, label) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (label !== undefined) node.textContent = label;
    return node;
  };
  // Only original top-level entries. A child specification must not add another deposit.
  // This is a separate register projection, never used to infer an invoice payment.
  function register(transactions, sites) {
    const seen = new Set(), rows = [];
    let omitted = 0;
    const now = date.format(new Date());
    for (const t of transactions) {
      const day = sites ? t.date : t.booked_at;
      const amount = sites ? t.amount : t.amount_cents;
      const child = sites ? (t.parentId || t.parentBankReference || t.specification) : t.parent_bank_reference;
      if (child) continue;
      if (!t.id || seen.has(t.id) || !Number.isSafeInteger(amount) || t.currency !== 'SEK' ||
        !/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0,10) !== day || day > now ||
        (sites ? t.ignored || t.duplicateOf || t.bankEvidenceConflicts?.length || t.bankOriginalIssue || t.bankAccountIssue || t.specificationStatus==='review' || t.bankgiroAccountIssue
          : t.excluded || t.bank_evidence_conflicts?.length || t.allocationIssue)) {
        omitted++;
        continue;
      }
      seen.add(t.id);
      rows.push({day,amount,party:(sites ? t.party : t.payer) || 'Namn saknas'});
    }
    rows.sort((a,b)=>b.day.localeCompare(a.day));
    return {now,rows,omitted};
  }
  function period(rows, anchor, range) {
    const year = +anchor.slice(0,4), month = +anchor.slice(5,7)-1;
    const start = range === 'year' ? 0 : range === 'quarter' ? Math.floor(month/3)*3 : month;
    const months = range === 'year' ? 12 : range === 'quarter' ? 3 : 1;
    const days = new Date(Date.UTC(year,start+1,0)).getUTCDate();
    const groups = Array.from({length:months===1?Math.ceil(days/5):months},(_,i)=>({
      label:months===1 ? (i*5+1)+'–'+Math.min((i+1)*5,days) : monthName.format(new Date(Date.UTC(year,start+i,1))),
      in:0,out:0,entries:0
    }));
    const current = [];
    let incoming = 0, outgoing = 0;
    for (const row of rows) {
      const index = +row.day.slice(5,7)-1-start;
      if (+row.day.slice(0,4)!==year || index<0 || index>=months) continue;
      const point = groups[months===1?Math.floor((+row.day.slice(-2)-1)/5):index];
      if (row.amount>0) { incoming+=row.amount; point.in+=row.amount; }
      else { outgoing-=row.amount; point.out-=row.amount; }
      point.entries++;
      current.push(row);
    }
    return {groups,incoming,outgoing,current,valid:[incoming,outgoing].every(Number.isSafeInteger)};
  }
  function flow(host, transactions, sites) {
    if (!host || !Array.isArray(transactions)) return;
    if (host._rows === transactions && host.firstChild) return;
    host._rows = transactions;
    const {now,rows,omitted} = register(transactions,sites);
    const previous = host.querySelector('select')?.value || 'month';
    const month = host.querySelector('input')?.value || (rows[0]?.day || now).slice(0,7);
    host.innerHTML = '<section class="mg-chart"><header><h2>Kassaflöde</h2><div class="mg-period">' +
      '<select aria-label="Period för kassaflöde"><option value="month">Månad</option><option value="quarter">Kvartal</option><option value="year">År</option></select>' +
      '<input type="month" aria-label="Månad i vald period" min="0001-01" pattern="[0-9]{4}-[0-9]{2}" placeholder="ÅÅÅÅ-MM"></div></header>' +
      '<div class="mg-plot"></div><p class="mg-caption"></p></section>' +
      '<section class="mg-latest"><h2>Senaste transaktioner</h2><div></div></section>';
    const range = host.querySelector('select'), anchor = host.querySelector('input');
    const plot = host.querySelector('.mg-plot'), list = host.querySelector('.mg-latest div');
    range.value = previous;
    anchor.max = now.slice(0,7);
    anchor.value = month;
    function draw() {
      plot.replaceChildren();
      list.replaceChildren();
      const ok = /^\d{4}-(0[1-9]|1[0-2])$/.test(anchor.value) && anchor.value <= anchor.max && anchor.value >= anchor.min;
      anchor.setAttribute('aria-invalid', String(!ok));
      host.querySelector('.mg-caption').textContent = 'Registrerade poster i SEK. Ingen bekräftelse på fakturabetalning.' +
        (omitted?' Utelämnade poster: '+omitted+'.':'');
      const series = ok && period(rows,anchor.value,range.value);
      if (!series || !series.valid || !series.current.length) {
        const message = !ok?'Välj en giltig månad till och med '+anchor.max+'.':!series.valid?'Beloppen kan inte summeras säkert.':'Inga bankposter att visa för perioden.';
        const note = el('p','mg-no-data',message);
        note.setAttribute('role','status');
        plot.append(note);
        list.append(el('p','mg-muted',ok?'Inga transaktioner visas.':'Kontrollera perioden.'));
        return;
      }
      const {groups,incoming,outgoing,current} = series;
      const sum = el('div','mg-sum');
      sum.setAttribute('aria-live','polite');
      sum.append(el('span','mg-in','↓ In '+cash(incoming)),el('span','mg-out','↑ Ut '+cash(outgoing)));
      const peak = Math.max(1,...groups.flatMap(g=>[g.in,g.out]));
      const bars = el('div','mg-bars');
      bars.setAttribute('role','list');
      bars.setAttribute('aria-label','In och ut per delperiod');
      const detail = el('output','mg-point','Netto för perioden '+cash(incoming-outgoing));
      groups.forEach((g,i) => {
        const item = el('div','mg-group');
        item.setAttribute('role','listitem');
        const b = el('button','mg-bar');
        b.type='button';
        const text = g.label+' · In '+cash(g.in)+' · Ut '+cash(g.out);
        b.setAttribute('aria-label', text);
        b.setAttribute('aria-pressed','false');
        for (const key of ['in','out']) {
          const bar = el('i','mg-'+key);
          bar.style.setProperty('--level',(100*g[key]/peak)+'%');
          if (g[key]) bar.classList.add('mg-nonzero');
          b.append(bar);
        }
        b.onclick = () => {
          const selected = b.getAttribute('aria-pressed')==='true';
          for (const other of bars.querySelectorAll('button')) other.setAttribute('aria-pressed','false');
          b.setAttribute('aria-pressed',String(!selected));
          detail.textContent=selected?'Netto för perioden '+cash(incoming-outgoing):text;
        };
        item.append(b,el('small','',g.label));
        bars.append(item);
      });
      plot.append(sum,bars,detail);
      for (const row of current.slice(0,4)) {
        const line=el('div','mg-entry'),name=el('div');
        name.append(el('strong','',row.party),el('small','',row.day));
        line.append(el('span',row.amount>0?'mg-in':'mg-out',row.amount>0?'↙':'↗'),name,el('strong','',cash(row.amount)));
        list.append(line);
      }
    }
    range.onchange = draw;
    anchor.onchange = draw;
    draw();
  }

  window.mgUI = Object.freeze({flow});
})();
