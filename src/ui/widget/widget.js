// The timer widget. Renders the core's view; every click goes back to main.
(function () {
  const $ = (id) => document.getElementById(id);
  const card = $('card');
  const banner = $('banner');
  let last = null;
  // The view is pushed every second. Rewriting a button's inside each time
  // replaced the element under the mouse between press and release, and the
  // click was lost (it took a few tries to reset the timer). Write only when
  // it changes.
  const setHtml = (node, html) => {
    if (node.dataset.html !== html) {
      node.innerHTML = html;
      node.dataset.html = html;
    }
  };

  $('aForecast').innerHTML = icon('sigma');
  $('aPaste').innerHTML = icon('paste');
  $('aReset').innerHTML = icon('undo');
  $('aMenu').innerHTML = icon('list');

  // ---- click-through outside the card: tell main when the pointer is over
  // something we own, so the transparent margin never blocks other windows.
  let inside = false;
  let dragging = false;
  function setInside(v) {
    // While the card is being dragged it must keep the mouse: going
    // click-through would drop the drag the moment a fast move outruns it.
    if (dragging && !v) return;
    if (v === inside) return;
    inside = v;
    rt.send('w:mouse', v);
  }
  document.addEventListener('mousemove', (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    setInside(!!(el && (card.contains(el) || banner.contains(el) || $('well').contains(el))));
  });
  document.addEventListener('mouseleave', () => setInside(false));

  // ---- drag the card from anywhere that is not a button
  // The pointer may run ahead of the card on a fast drag; main keeps moving
  // the window to the cursor until the button comes up, wherever it is.
  card.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    setInside(true);
    dragging = true;
    card.setPointerCapture(e.pointerId);
    rt.send('w:drag', 'start');
    const end = (ev) => {
      if (!dragging) return;
      dragging = false;
      rt.send('w:drag', 'end');
      card.removeEventListener('pointerup', end);
      card.removeEventListener('lostpointercapture', end);
      // The window has followed the cursor, so it is normally over the card now.
      const el = ev && ev.clientX != null ? document.elementFromPoint(ev.clientX, ev.clientY) : null;
      setInside(!!(el && (card.contains(el) || banner.contains(el) || $('well').contains(el))));
    };
    card.addEventListener('pointerup', end);
    card.addEventListener('lostpointercapture', end);
  });

  // ---- right-click anywhere: the menu
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    rt.send('w:action', 'menu', { x: e.clientX, y: e.clientY });
  });

  // ---- scroll over the card nudges this study's par
  card.addEventListener(
    'wheel',
    (e) => {
      if (!last || !last.running) return;
      e.preventDefault();
      rt.send('w:action', 'nudge', e.deltaY < 0 ? 1 : -1);
    },
    { passive: false }
  );

  $('aForecast').onclick = () => rt.send('w:action', 'forecast');
  $('aPaste').onclick = () => rt.send('w:action', 'paste');
  $('aReset').onclick = () => rt.send('w:action', 'reset');
  $('aMenu').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    rt.send('w:action', 'menu', { x: r.left, y: r.bottom });
  };
  $('slot').onclick = () => rt.send('w:action', 'par');
  $('ivuStat').onclick = () => rt.send('w:action', 'breakdown');
  // The orange "off the worklist" tab: a click says "this is work" (30 min).
  $('well').onclick = () => rt.send('w:action', last && last.leak && last.leak.on ? 'leak' : 'well');

  // The wellness tab: the workout countdown or a workout due, focus block
  // progress, a reward waiting, a reward break.
  function renderWell(w) {
    const el = $('well');
    if (!w) {
      el.hidden = true;
      return 0;
    }
    el.hidden = false;
    let cls = w.kind;
    let ic = 'target';
    let text = '';
    let pct = w.pct || 0;
    let tip = '';
    if (w.kind === 'focus') {
      if (!w.active) {
        cls = 'idle';
        text = 'FOCUS ' + w.text;
        tip = 'Deep focus: a block starts with your next study. Click for details.';
      } else if (w.paused) {
        cls = 'paused';
        text = 'PAUSED ' + w.text;
        tip = 'On a break: the focus block is paused, not lost. Click for details.';
      } else {
        cls = w.gapPct >= 60 ? 'gap' : 'focus';
        text = w.text;
        tip = w.gapPct >= 60 ? 'Focus block: the gap since the last study is getting long.' : 'Focus block in progress. Click for details.';
      }
    } else if (w.kind === 'ready') {
      ic = 'gift';
      text = w.n > 1 ? `${w.n} REWARDS READY` : `REWARD READY · ${w.min} MIN`;
      tip = 'You earned a reward break. Click to take it.';
    } else if (w.kind === 'workout') {
      ic = 'dumbbell';
      text = w.text;
      tip = 'Workout mode: desk time until the next workout. Click for details.';
    } else if (w.kind === 'wdue') {
      ic = 'dumbbell';
      text = w.text;
      if (w.snoozed) cls = 'wdue snoozed';
      tip = w.snoozed ? 'Workout snoozed. Click to do it now.' : 'Your workout is due. Click to open the card.';
    } else if (w.kind === 'leak') {
      ic = 'warn';
      const m = Math.floor(w.sec / 60);
      text = `OFF THE WORKLIST ${m}:${String(w.sec % 60).padStart(2, '0')}${w.dollars >= 0.5 ? ` · −$${Math.round(w.dollars)}` : ''}`;
      pct = 0;
      tip = `${w.app} during your shift.${w.todayMin >= 1 ? ` ${Math.round(w.todayMin)} min off the worklist today${w.todayDollars >= 1 ? ` (about $${Math.round(w.todayDollars)})` : ''}.` : ''}\nBack to PowerScribe or PACS and it stops. Click if this is work: it pauses for 30 min.`;
    } else if (w.kind === 'reward') {
      ic = 'clock';
      text = 'REWARD ' + w.text;
      tip = 'Reward break: time left. The card calls you back.';
    }
    el.className = 'wpill ' + cls;
    setHtml($('wellIcon'), icon(ic));
    $('wellText').textContent = text;
    $('wellBar').style.width = pct + '%';
    el.title = tip;
    return el.offsetWidth;
  }

  // Modality strip, built once.
  let modsBuilt = false;
  function buildMods(mods) {
    const host = $('mods');
    host.innerHTML = '';
    for (const m of mods) {
      const b = document.createElement('button');
      b.textContent = m.id;
      b.dataset.mod = m.id;
      b.style.setProperty('--mc', m.color);
      b.title = `Set the modality to ${m.id}`;
      b.setAttribute('role', 'radio');
      b.onclick = () => rt.send('w:action', 'mod', m.id);
      host.appendChild(b);
    }
    modsBuilt = true;
  }

  function render(v) {
    last = v;
    if (!modsBuilt) buildMods(v.mods);
    const leaking = !!(v.leak && v.leak.on);
    card.className = 'card ' + v.phase + (v.dot === 'away' ? ' away' : '') + (leaking ? ' leaking' : '');
    $('clock').textContent = v.clock;
    const st = $('status');
    const down = v.helperDown && v.phase === 'idle';
    st.textContent = down ? 'F4 / F12 NOT WATCHED' : v.status;
    st.className = 'status ' + (down ? 'warn' : v.tone || '');
    st.title = down ? 'The keyboard helper is not running, so F4 and F12 are not seen. Menu > Data & tools > Helper status.' : v.statusTip || '';
    $('dot').className = 'sdot ' + (v.dot || '');

    // EXAMS when idle; PAR (clickable) while a study runs.
    $('slotLabel').textContent = v.slot.label;
    $('slotValue').textContent = v.slot.value;
    $('slot').title = v.running ? 'Click to set this study’s par (or scroll over the timer)' : 'Today’s studies';

    $('ivu').textContent = v.ivu;
    const il = $('ivuLabel');
    if (v.goal > 0) {
      // During the shift a glyph says which side of the pace line the tally is on.
      const pc = v.pace;
      const g = pc && pc.state === 'ahead' ? '▲' : pc && pc.state === 'behind' ? '▼' : '';
      setHtml(il, `<span class="pill ${v.goalPct >= 100 ? 'met' : ''} ${pc ? 'p-' + pc.state : ''}">${v.goalPct}%${g ? `<i class="pg">${g}</i>` : ''}</span>`);
      let tip = `Today's IVU: ${v.goalPct}% of your ${v.goal} goal`;
      if (pc) {
        const side = pc.state === 'ahead' ? `${pc.diff.toFixed(1)} ahead of` : pc.state === 'behind' ? `${(-pc.diff).toFixed(1)} behind` : 'on';
        tip += `\n${side} your line (${pc.expected.toFixed(1)} by ${pc.now})`;
        if (pc.needPerHour != null) tip += `\n${pc.needPerHour.toFixed(1)} an hour gets ${pc.goalMet ? 'the next rung' : 'the goal'} by ${pc.end}`;
      }
      $('ivuStat').title = tip + ' - click for the breakdown';
    } else {
      setHtml(il, 'IVU');
      $('ivuStat').title = 'Today’s IVU - click for the breakdown';
    }

    for (const b of $('mods').children) {
      const on = b.dataset.mod === v.mod;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on);
    }

    const rb = $('aReset');
    rb.classList.toggle('undo', !!v.undo);
    setHtml(rb, v.undo ? icon('close') : icon('undo'));
    rb.title = v.undo ? 'Undo that sign (removes it from the log)' : 'Reset the current timer (nothing is logged)';

    const bar = $('bar');
    bar.style.width = (v.bar && v.bar.pct != null ? v.bar.pct : 100) + '%';
    bar.style.background = (v.bar && v.bar.color) || '#2b2b52';

    const ww = renderWell(leaking ? { kind: 'leak', ...v.leak } : v.well);
    banner.style.right = ww ? ww + 14 + 'px' : '';

    const bn = v.banner;
    if (bn && bn.text) {
      banner.hidden = false;
      banner.classList.toggle('signed', !!bn.signed);
      $('bannerText').textContent = bn.text;
      banner.title = bn.text;
      const mc = (v.mods.find((m) => m.id === v.mod) || {}).color;
      banner.style.setProperty('--mc', mc);
      const bi = $('bannerIvu');
      bi.textContent = bn.ivu > 0 ? `IVU ${bn.ivu.toFixed(2)}${bn.shaky ? ' ~' : ''}` : '';
      bi.classList.toggle('shaky', !!bn.shaky);
      bi.title = bn.shaky ? 'A weak match from the exam text, not the order code' : '';
    } else banner.hidden = true;
  }

  rt.on('w:state', render);
})();
