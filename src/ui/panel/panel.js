// Every RadTempo dialog is one of these views. Main supplies plain data
// (p:get) and runs the actions (p:do); this page only draws and asks.
(function () {
  const VIEW = new URLSearchParams(location.search).get('view');
  const $ = (id) => document.getElementById(id);
  const P = $('p');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const f1 = (n) => Number(n || 0).toFixed(1);
  const f2 = (n) => Number(n || 0).toFixed(2);
  const money = (n) => '$' + Number(n || 0).toFixed(2);
  const MODC = { CR: 'var(--cr)', CT: 'var(--ct)', MR: 'var(--mr)', US: 'var(--us)', PET: 'var(--pet)' };
  const TONES = { good: 'var(--good)', warn: 'var(--warn)', violet: '#b9b2ff', amber: 'var(--run)' };

  const act = (action, payload) => rt.invoke('p:do', VIEW, action, payload || {});
  const close = (restore = true) => act('close', { restore });

  $('x').innerHTML = icon('close');
  $('x').onclick = () => close();
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && !e.shiftKey && document.activeElement && document.activeElement.tagName !== 'TEXTAREA') {
      const p = document.querySelector('.pf .primary, .pf .danger');
      if (p && document.activeElement.tagName !== 'BUTTON') {
        e.preventDefault();
        p.click();
      }
    }
  });

  function frame({ title, sub = '', icon: ic = 'info', tone = '' }) {
    $('title').textContent = title;
    $('sub').textContent = sub;
    $('badge').innerHTML = icon(ic);
    P.style.setProperty('--tone', TONES[tone] || '');
  }

  function footer(btns) {
    const f = $('foot');
    f.innerHTML = '';
    for (const b of btns) {
      if (b === '|') {
        f.appendChild(Object.assign(document.createElement('span'), { className: 'spacer' }));
        continue;
      }
      const el = document.createElement('button');
      el.className = 'btn ' + (b.kind || '');
      el.innerHTML = (b.icon ? icon(b.icon) : '') + esc(b.label);
      el.onclick = b.onClick;
      if (b.id) el.id = b.id;
      f.appendChild(el);
    }
  }

  // Size the window to the content: header + everything in the body + footer.
  function fit() {
    const measure = () => {
      const need = $('ph').offsetHeight + $('body').scrollHeight + $('foot').offsetHeight + 24;
      rt.send('p:size', window.innerWidth, Math.min(need, screen.availHeight - 40));
    };
    requestAnimationFrame(() => requestAnimationFrame(measure));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
  }

  const body = (html) => {
    $('body').innerHTML = html;
    fit();
  };

  // ------------------------------------------------------------ views

  const V = {};

  V.par = (d) => {
    frame({ title: 'Set par', sub: d.exam || 'exam not detected yet', icon: 'flag' });
    const adj = d.adjust === 0 ? 'no adjustment' : `${d.adjust > 0 ? '+' : '−'}${fmt(Math.abs(d.adjust))} vs suggested`;
    body(`
      <div class="bigpar"><span class="v">${esc(d.parSec > 0 ? d.par : '--:--')}</span></div>
      <div class="center muted">${d.parBase > 0 ? 'suggested ' + fmt(d.parBase) : 'suggested par not known yet'} &nbsp;·&nbsp; ${adj}</div>
      <div class="steps">
        <button class="btn" data-d="-60">−1:00</button><button class="btn" data-d="-15">−0:15</button>
        <button class="btn" data-s="1">Suggested</button>
        <button class="btn" data-d="15">+0:15</button><button class="btn" data-d="60">+1:00</button>
      </div>
      <div class="note">Par is engaged time - away time never counts against it. Scroll over the timer to nudge it too.</div>`);
    $('body').querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => act('parShift', { delta: +b.dataset.d }).then(render)));
    $('body').querySelector('[data-s]').onclick = () => act('parSuggested').then(render);
    footer([{ label: 'Done', kind: 'primary', onClick: () => close() }]);
    if (!d.running) close();
  };

  V.goal = (d) => {
    frame({ title: "Today's IVU goal", sub: d.date, icon: 'target' });
    const chips = d.rungs
      .map((r) => `<button class="chip ${Math.abs(d.goal - r.ivu) < 0.001 ? 'on' : ''}" data-v="${r.ivu}">${esc(r.label)} <small>${r.credits} cr</small></button>`)
      .join('');
    body(`
      <div class="cards">
        <div class="kpi blue"><div class="l">Today</div><div class="v">${f1(d.today)}</div><div class="s">${d.credits} ${d.credits === 1 ? 'credit' : 'credits'} so far</div></div>
        <div class="kpi"><div class="l">Typical day</div><div class="v">${f1(d.typical)}</div><div class="s">median of worked days</div></div>
      </div>
      <div class="field"><label for="g">Goal (IVU)</label><input id="g" class="inp big" inputmode="decimal" value="${esc(d.suggested)}"></div>
      <div class="muted" style="font-size:11.5px">Next rungs: ${d.upcoming.map(esc).join(' · ')}. Between two rungs pays the rung below, so pick one.</div>
      <div class="chips">${chips}</div>
      <div class="err" id="err"></div>`);
    const g = $('g');
    g.focus();
    g.select();
    $('body').querySelectorAll('.chip').forEach((c) => (c.onclick = () => {
      g.value = c.dataset.v;
      $('body').querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === c));
    }));
    footer([
      { label: 'Clear goal', onClick: () => act('goalSave', { value: 0 }) },
      '|',
      { label: 'Cancel', onClick: () => close() },
      { label: 'Set goal', kind: 'primary', icon: 'check', onClick: () => act('goalSave', { value: parseFloat(g.value) || 0 }) },
    ]);
  };

  V.calib = (d) => {
    frame({ title: "Correct today's total", sub: "Make the widget agree with PowerScribe", icon: 'delta' });
    body(`
      <p class="lead">Open <b>Dashboards → My productivity</b> (Time Frame = Today) in PowerScribe and type its <b>RVU Sum</b>. Today's tally becomes that number.</p>
      <div class="cards" style="margin-top:12px">
        <div class="kpi"><div class="l">From the IVU table</div><div class="v">${f2(d.logged)}</div></div>
        <div class="kpi blue"><div class="l">On the widget</div><div class="v">${f2(d.showing)}</div><div class="s">${Math.abs(d.adjust) > 0.001 ? 'corrected ' + (d.adjust >= 0 ? '+' : '') + f2(d.adjust) : 'not corrected'}</div></div>
      </div>
      <div class="field"><label for="v">PowerScribe RVU Sum</label><input id="v" class="inp big" inputmode="decimal" placeholder="0.00"></div>
      <div class="err" id="err"></div>
      <div class="note">Studies signed after this are added on top until you correct it again. 1 RVU = <b id="sc">${esc(d.scale)}</b> IVU <button class="btn small" id="scb" style="margin-left:6px">Change</button></div>`);
    $('v').focus();
    $('scb').onclick = () => {
      const n = document.querySelector('.note');
      n.innerHTML = `1 RVU = <input id="scv" class="inp" style="height:28px;width:80px;font-size:12px;display:inline-block;vertical-align:middle" value="${esc(d.scale)}"> IVU <button class="btn small" id="scs">Save</button>`;
      $('scv').focus();
      $('scs').onclick = async () => {
        const r = await act('calibScale', { value: parseFloat($('scv').value) });
        if (r && r.error) $('err').textContent = r.error;
        else render(r);
      };
    };
    footer([
      { label: 'Clear correction', onClick: () => act('calibClear') },
      '|',
      { label: 'Cancel', onClick: () => close() },
      {
        label: 'Apply',
        kind: 'primary',
        icon: 'check',
        onClick: async () => {
          const r = await act('calibApply', { value: parseFloat($('v').value) });
          if (r && r.error) $('err').textContent = r.error;
        },
      },
    ]);
  };

  V.examTitle = (d) => {
    frame({ title: 'Exam title', sub: 'For the study you are reading now', icon: 'edit' });
    body(`
      <div class="field"><label for="t">Exam description</label><input id="t" class="inp" value="${esc(d.exam)}" placeholder="e.g. CT CHEST WITH CONTRAST"></div>
      <div class="note">This feeds the log, the IVU lookup, the modality and par. PowerScribe is not read again for this study.</div>`);
    $('t').focus();
    $('t').select();
    footer([{ label: 'Cancel', onClick: () => close() }, { label: 'Use this title', kind: 'primary', icon: 'check', onClick: () => act('examTitle', { value: $('t').value }) }]);
  };

  V.paste = () => {
    frame({ title: 'Forecast from pasted text', sub: 'For PowerScribe and any list on screen', icon: 'paste' });
    body(`
      <ol class="lead" style="padding-left:18px;margin-bottom:10px;white-space:normal">
        <li>Press <b>Win+Shift+S</b> and drag a box around the procedure column.</li>
        <li>In the snip preview, click <b>Text actions → Copy all text</b>.</li>
        <li>Paste below (<b>Ctrl+V</b>) and click Forecast.</li>
      </ol>
      <textarea id="t" class="inp" placeholder="Paste here"></textarea>
      <div class="err" id="err"></div>`);
    $('t').focus();
    footer([
      { label: 'Cancel', onClick: () => close() },
      {
        label: 'Forecast',
        kind: 'primary',
        icon: 'sigma',
        onClick: async () => {
          const r = await act('pasteForecast', { text: $('t').value });
          if (r && r.error) $('err').textContent = r.error;
        },
      },
    ]);
  };

  V.forecast = (d) => {
    frame({ title: 'IVU forecast', sub: `${d.matched} ${d.matched === 1 ? 'study' : 'studies'}${d.unmatchedCount ? ` · ${d.unmatchedCount} not matched` : ''}`, icon: 'sigma', tone: 'good' });
    const max = 60;
    const rows = d.items
      .slice(0, max)
      .map((f) => `<div class="r"><span class="a" title="${esc(f.name)}">${esc(f.name)}</span><span class="b ${f.ivu > 0 ? '' : 'miss'}">${f.ivu > 0 ? f2(f.ivu) : '?'}</span></div>`)
      .join('');
    const blk = d.block
      ? `<div class="note ${d.block.pace >= 100 ? 'good' : d.block.pace >= 80 ? '' : 'warn'}">Typical ${esc(d.block.block)} block: ${f1(d.block.typical)} IVU (n=${d.block.n}) · this block so far ${f1(d.block.soFar)} · <b>block + forecast = ${d.block.pace}%</b></div>`
      : '';
    body(`
      <div class="cards">
        <div class="kpi green"><div class="l">Forecast</div><div class="v">${f1(d.total)}</div><div class="s">IVU from selection</div></div>
        <div class="kpi amber"><div class="l">Today</div><div class="v">${f1(d.today)}</div><div class="s">${d.count} studies signed</div></div>
        <div class="kpi violet"><div class="l">Projected</div><div class="v">${f1(d.projected)}</div><div class="s">today + forecast</div></div>
      </div>
      ${blk}
      <div style="display:flex;gap:8px;align-items:center;margin:12px 0 6px">
        <span class="muted" style="font-size:12px">Daily goal</span>
        <input id="g" class="inp" style="height:32px;width:90px;font-size:13px;text-align:center" inputmode="decimal" value="${esc(d.goalPrefill || '')}">
        <button class="btn small" id="calc">Check</button>
        <span id="res" class="muted" style="font-size:12px"></span>
      </div>
      <div class="list">${rows}${d.items.length > max ? `<div class="more">… and ${d.items.length - max} more</div>` : ''}</div>`);
    $('calc').onclick = async () => {
      const r = await act('forecastGoal', { goal: parseFloat($('g').value), total: d.total });
      $('res').textContent = r.msg;
      $('res').style.color = r.tone === 'good' ? 'var(--good)' : r.tone === 'warn' ? 'var(--run)' : '';
    };
    footer([{ label: 'Close', kind: 'primary', onClick: () => close() }]);
  };

  // Money at the top of Today: what the day has paid so far, where it is
  // likely to end, and what the next step is worth. Dollars are credits
  // (hours), never a study.
  function moneyHtml(m) {
    if (!m) return '';
    const usd = (x) => '$' + Math.round(Number(x) || 0).toLocaleString('en-US');
    const hasRate = m.rate > 0;
    const net = (x) => (hasRate && m.tax > 0 && x >= 0.5 ? `${usd(x)} take-home` : '');
    const fname = esc(m.filler.name);
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const cell = (l, v, sub, cls = '') => `<div class="mcell ${cls}"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
    const sofar = hasRate ? cell('So far', usd(m.now.gross), [net(m.now.net), plural(m.now.credits, 'credit')].filter(Boolean).join(' · ')) : cell('So far', f1(m.done) + ' IVU', plural(m.now.credits, 'credit'));
    let likely = cell('Likely today', '–', 'needs 5 worked days in the log');
    if (m.forecast) {
      const fc = m.forecast;
      const lo = Math.round(fc.low);
      const hi = Math.round(fc.high);
      const rng = `≈ ${Math.round(fc.likely)} IVU${lo < hi ? ` (${lo} to ${hi})` : ''}`;
      likely = hasRate ? cell('Likely today', usd(m.likely.gross), [rng, net(m.likely.net)].filter(Boolean).join(' · '), 'mlikely') : cell('Likely today', `${Math.round(fc.likely)} IVU`, `${lo < hi ? `${lo} to ${hi}, ` : ''}${fc.basis === 'pace' ? 'at today’s pace' : 'a usual day'}`, 'mlikely');
    }
    const st = m.step;
    const how = st.n != null ? `${plural(st.n, fname)}${m.stepMin != null ? ` · ~${Math.round(m.stepMin)} min` : ''}` : m.stepMin != null ? `~${Math.round(m.stepMin)} min` : '';
    const next = cell('Next step', hasRate && st.gross > 0 ? '+' + usd(st.gross) : f1(st.next), [`${f1(st.gap)} IVU`, how].filter(Boolean).join(' · '), 'mnext');
    const rows = [];
    if (m.toGoal && m.toGoal.gap > 0)
      rows.push([`To your goal of ${f1(m.goal)}`, m.toGoal.n != null ? `${plural(m.toGoal.n, fname)}${m.toGoal.min != null ? ` · ~${Math.round(m.toGoal.min)} min` : ''}` : `${f1(m.toGoal.gap)} IVU`]);
    if (m.early && Math.abs(m.early.min) >= 5)
      rows.push([m.early.min > 0 ? 'Started earlier than usual' : 'Started later than usual', `${Math.abs(m.early.min)} min${m.early.min > 0 && m.early.ivu ? ` · about +${f1(m.early.ivu)} IVU` : ''}`]);
    if (m.over) rows.push([`Past your shift end (${esc(m.shiftEnd)})`, `${m.over.min} min · +${f1(m.over.ivu)} IVU`]);
    if (m.leak && m.leak.todayMin >= 1) rows.push(['Off the worklist today', `${Math.round(m.leak.todayMin)} min${hasRate ? ` · about ${usd(m.leak.todayDollars)}` : ''}`, 'warn']);
    const fill = m.filler.ivu > 0 ? `One ${fname} ≈ ${f2(m.filler.ivu)} IVU${m.filler.min != null ? `, ~${Math.round(m.filler.min)} min` : ''}${m.filler.n ? ` (your last ${m.filler.n})` : ''}.` : '';
    const note = hasRate ? `One step = one paid hour = ${usd(m.rate)}${m.tax > 0 ? ` (${usd(m.rate * (1 - m.tax / 100))} after ${m.tax}% tax)` : ''}. ${fill}` : `Add your hourly rate in Settings › Money to see these in dollars. ${fill}`;
    return `<div class="mny"><div class="m3">${sofar}${likely}${next}</div>${rows.map((r) => `<div class="row"><span class="k">${r[0]}</span><span class="v" ${r[2] ? 'style="color:var(--run)"' : ''}>${r[1]}</span></div>`).join('')}<div class="psub mnote">${note}</div></div>`;
  }

  // Goal pace through the shift: the line (where the tally should be by
  // now), ahead / behind, what the rest of the shift needs, and the hourly
  // checkpoints. Direction is carried by a glyph as well as colour.
  function paceHtml(d) {
    const pc = d.pace;
    if (!(d.goal > 0)) return `<div class="note">Set a daily goal (right-click › Daily goal) to see where you should be at each hour of your shift.</div>`;
    if (!pc) return `<div class="note">${d.hasSchedule ? 'Today’s schedule has no shift times, so there is no pace line.' : 'No schedule for today, so there is no pace line. Paste your calendar link in Settings › Schedule.'}</div>`;
    const tgtName = pc.goalMet ? `next rung ${f1(pc.target)}` : `goal ${f1(pc.target)}`;
    const hrs = (h) => {
      const m = Math.round(h * 60);
      return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + String(m % 60).padStart(2, '0') + 'm' : ''}` : `${m} min`;
    };
    const mins = Math.abs(Math.round(pc.diffMin));
    const minTxt = mins >= 1 ? `about ${hrs(mins / 60)} of work at an even pace` : '';
    let head;
    if (pc.phase === 'before') head = `<div class="pbig"><b>Shift starts ${esc(pc.start)}</b></div><div class="psub">${esc(tgtName)} over ${hrs(pc.hoursTotal)}: ${f1(pc.evenRate)} IVU an hour on an even pace.</div>`;
    else if (pc.phase === 'after') {
      const pct = Math.round((d.total / d.goal) * 100);
      head = `<div class="pbig ${d.total >= d.goal ? 'ahead' : 'behind'}"><b>${d.total >= d.goal ? '✓ Goal met' : 'Shift over'}</b> · ${f1(d.total)} of ${f1(d.goal)} (${pct}%)</div><div class="psub">Your shift ended at ${esc(pc.end)}.</div>`;
    } else {
      const word = pc.state === 'ahead' ? `▲ ${f1(pc.diff)} IVU ahead` : pc.state === 'behind' ? `▼ ${f1(-pc.diff)} IVU behind` : '● On your line';
      head = `<div class="pbig ${pc.state}"><b>${word}</b>${pc.state === 'on' ? '' : `<small>${minTxt}</small>`}</div>
        <div class="psub">${pc.goalMet ? '✓ Goal met, now pacing for the next rung. ' : ''}By ${esc(pc.now)} the line is at <b>${f1(pc.expected)}</b>; you have <b>${f1(d.total)}</b>.</div>`;
    }
    // Bar: fill = the tally, tick = the line, both as a share of the target.
    const fillPct = Math.max(0, Math.min(100, (d.total / pc.target) * 100));
    const linePct = Math.max(0, Math.min(100, (pc.expected / pc.target) * 100));
    const bar = `<div class="ptrack" title="Filled: your ${f1(d.total)} IVU. Tick: where the line is now (${f1(pc.expected)})."><i style="width:${fillPct}%"></i>${pc.phase === 'during' ? `<u style="left:${linePct}%"></u>` : ''}</div>
      <div class="pends"><span>${esc(pc.start)}</span><span>${esc(tgtName)} by ${esc(pc.end)}</span></div>`;
    let rows = '';
    if (pc.phase !== 'after') {
      if (pc.needPerHour != null) rows += `<div class="row"><span class="k">Needed for the rest</span><span class="v">${f1(pc.needPerHour)} / hour · ${hrs(pc.hoursLeft)} left</span></div>`;
      else if (pc.remaining <= 0) rows += `<div class="row"><span class="k">Needed for the rest</span><span class="v">nothing, ${esc(tgtName)} reached</span></div>`;
      if (pc.ratePerHour != null) rows += `<div class="row"><span class="k">Your pace so far</span><span class="v">${f1(pc.ratePerHour)} / hour</span></div>`;
      if (pc.projected != null) rows += `<div class="row"><span class="k">Keep this up and by ${esc(pc.end)}</span><span class="v">≈ ${f1(pc.projected)}</span></div>`;
    }
    const cps = pc.checkpoints
      .map((c) => {
        const mark = c.had == null ? (c.now ? '<span class="cnext">next</span>' : '') : `<span class="chad">${f1(c.had)}</span><span class="cmk ${c.hit ? 'hit' : 'miss'}">${c.hit ? '✓' : '✗'}</span>`;
        return `<div class="cp ${c.now ? 'now' : ''} ${c.had != null ? 'past' : ''}"><span class="cat">${esc(c.at)}</span><span class="cwant">${f1(c.want)}</span>${mark}</div>`;
      })
      .join('');
    const rhythmOk = pc.rhythmDays > 0;
    const lineSeg = `<div class="pseg" role="radiogroup" aria-label="Pace line">
        <button data-mode="even" class="${pc.line === 'even' ? 'on' : ''}" title="The goal spread evenly over the shift's hours">Even</button>
        <button data-mode="rhythm" class="${pc.line === 'rhythm' ? 'on' : ''}" ${rhythmOk ? '' : 'disabled'} title="${rhythmOk ? `Spread the way your last ${pc.rhythmDays} shifts filled up (slower starts, lunch dips)` : 'Learned once 5 worked days with shift times are in the log'}">My rhythm${rhythmOk ? ` <small>${pc.rhythmDays} d</small>` : ''}</button>
      </div>`;
    const lineNote = pc.line === 'rhythm' ? `<div class="psub">The line follows how your last ${pc.rhythmDays} shifts usually filled up. Even spreads the ${esc(tgtName)} evenly (${f1(pc.evenRate)} an hour).</div>` : `<div class="psub">${esc(tgtName.charAt(0).toUpperCase() + tgtName.slice(1))} spread evenly: ${f1(pc.evenRate)} IVU an hour.${rhythmOk ? ' My rhythm bends the line the way your own shifts usually go.' : ''}</div>`;
    return `<div class="pace">${head}${bar}</div>${rows}
      <div class="sect pacehd"><span>By the hour</span>${lineSeg}</div>
      <div class="cps"><div class="cp hd"><span class="cat">Time</span><span class="cwant">Line</span><span class="chad">You had</span><span class="cmk"></span></div>${cps}</div>${lineNote}`;
  }

  V.breakdown = (d) => {
    frame({ title: 'Today', sub: `${d.count} ${d.count === 1 ? 'study' : 'studies'} · ${f1(d.total)} IVU${d.goal > 0 ? ` · ${Math.round((d.total / d.goal) * 100)}% of ${f1(d.goal)}` : ''}`, icon: 'chart', tone: 'violet' });
    const mods = ['CR', 'CT', 'MR', 'US', 'PET']
      .map((m) => `<div class="row"><span class="k"><span class="sw" style="--c:${MODC[m]}"></span>${m}</span><span class="v">${f1(d.byMod[m])}</span></div>`)
      .join('');
    let extra = '';
    if (d.goal > 0) extra += `<div class="row"><span class="k">Goal</span><span class="v">${f1(d.goal)} · ${Math.round((d.total / d.goal) * 100)}%</span></div>`;
    extra += `<div class="row"><span class="k">Credits</span><span class="v">${d.credits} · next rung ${f1(d.next)}</span></div>`;
    if (d.block)
      extra += `<div class="row" title="What you usually read in this block (average of ${d.block.n} past days) and how much of that you have done so far"><span class="k">Usual for ${esc(d.block.block)}</span><span class="v">${f1(d.block.soFar)} of ${f1(d.block.typical)} · ${d.block.pace}%</span></div>`;
    if (d.rate > 0)
      extra += `<div class="row"><span class="k">Engaged today</span><span class="v">$${Math.round(d.engagedDollars)}</span></div><div class="row"><span class="k">Idle inside studies</span><span class="v" style="color:${d.idleSec >= 900 ? 'var(--warn)' : ''}">$${Math.round(d.idleDollars)}</span></div>`;
    body(`${moneyHtml(d.money)}${paceHtml(d)}<div class="sect">By modality</div>${mods}<div class="row total"><span class="k">Total</span><span class="v">${f1(d.total)}</span></div><div style="height:6px"></div>${extra}`);
    for (const b of document.querySelectorAll('.pseg button'))
      b.onclick = async () => {
        if (b.disabled || b.classList.contains('on')) return;
        const nd = await act('paceLine', { mode: b.dataset.mode });
        if (nd) V.breakdown(nd);
      };
    footer([]);
  };

  V.shiftToday = (d) => {
    frame({ title: "Today's shift", sub: d.active ? `Active now: ${d.active}${d.extras ? ' + ' + d.extras : ''}` : 'No block active now', icon: 'calendar' });
    const day = (x, label) => {
      if (x.none) return `<div class="field"><label>${label} · ${esc(x.date)}</label><div class="muted">No schedule for this day.</div></div>`;
      const pr = x.prims.length ? x.prims.map((p) => `<div class="r"><span class="a"><b style="color:var(--ink)">${esc(p.name)}</b>${p.onsite ? ' <span class="tag">ON-SITE</span>' : ''}</span><span class="c">${esc(p.when)}</span></div>`).join('') : '<div class="r"><span class="a muted">No reading blocks</span></div>';
      const md = x.mods.map((m) => `<div class="r"><span class="a muted">+ ${esc(m.name)}</span><span class="c">${esc(m.when)}</span></div>`).join('');
      return `<div class="field"><label>${label} · ${esc(x.date)}</label><div class="list">${pr}${md}</div></div>`;
    };
    body(day(d.today, 'Today') + day(d.tomorrow, 'Tomorrow') + (d.lastFetch ? `<div class="note">Schedule refreshed ${esc(fmtStamp(d.lastFetch))} · ${d.count} dates cached</div>` : '<div class="note warn">The schedule has not been fetched yet.</div>'));
    footer([{ label: 'Close', kind: 'primary', onClick: () => close() }]);
  };

  V.shiftView = (d) => {
    frame({ title: 'Shift schedule', sub: '7 days back to 30 ahead', icon: 'list' });
    const rows = d.rows.map((r) => `<div class="r ${r.today ? 'today' : ''}"><span class="d"><b>${esc(r.day)}</b> ${esc(r.date.replace(/\/\d{4}$/, ''))}</span><span class="a" title="${esc(r.shifts)}">${esc(r.shifts)}</span>${r.today ? '<span class="tag">TODAY</span>' : ''}</div>`).join('');
    body(rows ? `<div class="list">${rows}</div>` : '<div class="muted">No shifts in this window.</div>');
    footer([{ label: 'Close', kind: 'primary', onClick: () => close() }]);
  };

  V.rewards = (d) => {
    frame({ title: 'Rewards', sub: d.enabled ? `$${f2(d.perPoint)} a point · cap $${d.weekCap} a week` : 'Rewards are off', icon: 'gift', tone: 'good' });
    const bar = (pct, cls = '') => `<div class="pbar ${cls}"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`;
    const wkPct = d.weekCap > 0 ? (d.weekEarned / d.weekCap) * 100 : 0;
    // Scaled to the busiest week, never below a fifth of the cap, so a quiet
    // stretch still shows bars; the cap is marked only when a week came near it.
    const maxW = Math.max(...d.weeks.map((w) => w.raw), (d.weekCap || 0) / 5, 1);
    const capPct = d.weekCap > 0 && d.weekCap <= maxW ? Math.round((d.weekCap / maxW) * 100) : 0;
    const weeks = d.weeks
      .map(
        (w) => `<div class="wk ${w.now ? 'now' : ''}" title="Week of ${esc(w.label)}: ${money(w.earned)}${w.raw - w.earned > 0.005 ? ` (${money(w.raw - w.earned)} over the cap)` : ''}">
          <div class="wcol"><i style="height:${Math.round((w.earned / maxW) * 100)}%"></i>${w.raw - w.earned > 0.005 ? `<b style="height:${Math.round(((w.raw - w.earned) / maxW) * 100)}%"></b>` : ''}${capPct ? `<u style="bottom:${capPct}%"></u>` : ''}</div>
          <span class="wv">${w.earned >= 1 ? '$' + Math.round(w.earned) : w.earned > 0 ? money(w.earned) : '–'}</span><span class="wl">${esc(w.label)}</span></div>`
      )
      .join('');
    const pts = (n) => `${Math.round(n)} pts`;
    body(`
      <div class="vault2">
        <div><div class="l">In the bank</div><div class="v">${money(d.balance)}</div><div class="s">${money(d.earned)} earned · ${money(d.cashed)} taken out</div></div>
        <div class="side">
          ${d.saving ? `<div class="l">Saving for</div><div class="sv"><b>${esc(d.saving.name)}</b><span>${money(Math.min(d.balance, d.saving.amount))} of ${money(d.saving.amount)}</span></div>${bar(d.saving.pct, 'good')}` : `<button class="btn small" id="sav">${icon('star')}Save up for something…</button>`}
          <div class="l" style="margin-top:10px">This week</div><div class="sv"><b>${money(d.weekEarned)}</b><span>of the ${money(d.weekCap)} cap</span></div>${bar(wkPct)}
        </div>
      </div>
      <div class="sect">Today · ${money(d.todayDollars)}</div>
      <div class="row"><span class="k">Under par ${d.wins} of ${d.bets}${d.best >= 2 ? `, best run ${d.best}` : ''}</span><span class="v">${pts(d.parPts)}</span></div>
      <div class="row"><span class="k">Goal rung ${d.rung} at ${f1(d.ivu)} IVU, × ${f2(d.focusMul)} focus</span><span class="v">${pts(d.goalPts)}</span></div>
      ${d.blockPts > 0 ? `<div class="row"><span class="k">Focus blocks ${d.blocks} × ${d.blockPts}</span><span class="v">${pts(d.focusPts)}</span></div>` : ''}
      <div class="row total"><span class="k">Today</span><span class="v">${pts(d.todayPts)} = ${money(d.todayDollars)}</span></div>
      <div class="sect">Last six weeks</div>
      <div class="weeks">${weeks}</div>
      ${d.recentCash.length ? `<div class="sect">Taken out</div>${d.recentCash.map((c) => `<div class="row"><span class="k">${esc(c.d)} · ${esc(c.n || 'gift card')}</span><span class="v">${money(c.a)}</span></div>`).join('')}` : ''}
      <div class="note">A par win pays a flat amount and streaks pay a bonus; a loss costs nothing. Rungs pay more each step, scaled by how focused the day was. A focus block pays flat too: it is about the gaps between studies, never how fast they were read.${d.capped > 0.005 ? ` The weekly cap has trimmed ${money(d.capped)} so far.` : ''}</div>`);
    const sv = $('sav');
    if (sv) sv.onclick = () => rt.send('m:pick', 'reward:saving');
    footer([
      { label: 'Gift card page', icon: 'globe', onClick: () => act('openStore') },
      { label: d.saving ? 'Saving for…' : '', icon: d.saving ? 'star' : '', onClick: () => rt.send('m:pick', 'reward:saving') },
      '|',
      { label: 'Close', onClick: () => close() },
      { label: 'Cash out…', kind: 'primary', icon: 'gift', onClick: () => rt.invoke('p:do', 'rewards', 'close', { restore: false }).then(() => rt.send('m:pick', 'reward:cashout')) },
    ].filter((b) => b === '|' || b.label));
  };

  V.saving = (d) => {
    frame({ title: 'Saving for', sub: 'Something the bank is saving up for', icon: 'star', tone: 'good' });
    body(`
      <div class="field"><label for="sn">What</label><input id="sn" class="inp" maxlength="40" placeholder="e.g. new headphones" value="${esc(d.saving ? d.saving.name : '')}"></div>
      <div class="field"><label for="sa">It costs ($)</label><input id="sa" class="inp" inputmode="decimal" value="${d.saving ? esc(d.saving.amount) : ''}"></div>
      <div class="err" id="err"></div>
      <div class="note">Shown with a progress bar against the bank in Rewards and on the dashboard. Buying it stays your move.</div>`);
    $('sn').focus();
    const save = async (clear) => {
      const r = await act('saving', clear ? { name: '', amount: 0 } : { name: $('sn').value, amount: parseFloat($('sa').value) });
      if (r && r.error) $('err').textContent = r.error;
    };
    footer([
      ...(d.saving ? [{ label: 'Clear', onClick: () => save(true) }] : []),
      '|',
      { label: 'Cancel', onClick: () => close() },
      { label: 'Save', kind: 'primary', icon: 'check', onClick: () => save(false) },
    ]);
  };

  // ------------------------------------------------------------ wellness

  let wellTab = 'Mode';
  V.wellness = (d) => {
    frame({ title: 'Wellness', sub: 'Modes, your rewards and what the card says', icon: 'heart', tone: 'violet' });
    const tabs = `<div class="tabs">${['Mode', 'Rewards', 'Card']
      .map((t) => `<button data-t="${t}" class="${t === wellTab ? 'on' : ''}">${t}</button>`)
      .join('')}</div>`;
    const cur = d.modes.find((m) => m.id === d.mode) || d.modes[0];
    let inner = '';
    if (wellTab === 'Mode') {
      const glyph = { workout: 'dumbbell', light: 'eye', focus: 'target' };
      const tiles = d.modes
        .map(
          (m) => `<button class="mtile wm ${m.id === d.mode ? 'on' : ''}" data-m="${esc(m.id)}"><b>${icon(glyph[m.id] || 'heart')}${esc(m.name)}</b><span>${esc(m.blurb)}</span></button>`
        )
        .join('');
      const det = cur.fields
        .map((f) => {
          const chips = f.chips
            ? `<div class="chips" style="margin-top:6px">${f.chips.map((c) => `<button class="chip ${cur[f.key] === c ? 'on' : ''}" data-chip="${f.key}:${c}">${c} min</button>`).join('')}</div>`
            : '';
          return `<div class="set" data-f="${f.key}"><div class="lbl">${esc(f.label)}</div><div class="ctl"><input class="inp num" inputmode="numeric" value="${cur[f.key]}"><span class="unit">${esc(f.unit)}</span></div><div class="help">${f.zero ? `0 = ${esc(f.zero)}. ` : ''}${f.min} to ${f.max}. Usually ${d.defaults[cur.id][f.key]}.</div>${chips}</div>`;
        })
        .join('');
      const how =
        cur.id === 'workout'
          ? `The clock counts only time at the desk; a break of ${d.breakMin} min or more pauses it, and 30 min away starts the hour again. When it is due the card waits for the study on screen to end (10 min at most), then stays until you press <b>Done</b> or <b>Snooze</b>. It never closes by itself, chimes every few minutes while it waits, and keeps itself above other windows. Start runs a timer through the moves. ${d.workoutsToday} ${d.workoutsToday === 1 ? 'workout' : 'workouts'} today.`
          : cur.id === 'light'
            ? `The look-far card closes after its countdown. The stand-up nudge stays until you press Done or Snooze, or step away for ${d.breakMin} min, which counts as the break.`
            : `Time inside a study is never judged: only the gaps between studies count. A break pauses the block. Losing a block costs nothing.`;
      const pv =
        cur.id === 'workout'
          ? `<button class="btn small" data-pv="workout">${icon('dumbbell')}Preview the workout card</button>`
          : cur.id === 'light'
            ? `<button class="btn small" data-pv="eyes">${icon('eye')}Look far</button><button class="btn small" data-pv="nudge">${icon('bell')}Stand-up nudge</button>`
            : `<button class="btn small" data-pv="reward">${icon('gift')}A reward</button>`;
      inner = `
        <div class="mtiles three">${tiles}</div>
        <div class="sect" style="display:flex;align-items:center;gap:8px"><span style="flex:1">${esc(cur.name)}: its numbers</span>
          ${cur.edited ? `<button class="btn small" id="mreset">${icon('undo')}Back to the usual numbers</button>` : ''}</div>
        ${det}
        <div class="note">${how}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${pv}</div>`;
    } else if (wellTab === 'Rewards') {
      const rows = (d.rewards.length ? d.rewards : [])
        .map(
          (r, i) => `<div class="rw" data-i="${i}"><input class="inp lab" maxlength="40" value="${esc(r.label)}" placeholder="e.g. Crossword"><input class="inp num min" inputmode="numeric" value="${r.min}"><span class="unit">min</span><button class="x2" data-del="${i}" title="Remove">${icon('close')}</button></div>`
        )
        .join('');
      inner = `
        <p class="lead">What you do with a reward break you earned in a focus block: an instrument, a language, a walk. When a block is done the card offers these.</p>
        <div class="rws">${rows || '<div class="muted" style="padding:8px 0">No rewards yet: the card offers one plain break of the mode\'s length.</div>'}</div>
        <button class="btn small" id="radd">${icon('plus')}Add a reward</button>
        <div class="set" style="margin-top:10px"><div class="lbl">Show my reward names on screen</div><div class="ctl"><button class="tg ${d.showLabel ? 'on' : ''}" id="rlab"></button></div>
          <div class="help">Off (the default): the card and the timer only say "Reward time" and the minutes, so nobody reading over your shoulder sees what it is. The log keeps only that a reward break was taken, never which.</div></div>
        <div class="set"><div class="lbl">Chime</div><div class="ctl"><button class="tg ${d.chime ? 'on' : ''}" id="rchime"></button></div>
          <div class="help">A soft two-note sound when a workout is due (again every few minutes while it waits), at each move of the workout timer, and when a reward break is over.</div></div>`;
    } else {
      inner = `
        <div class="sect">Tone</div>
        <div class="tones">${d.tones.map((t) => `<button class="mtile ${t.id === d.tone ? 'on' : ''}" data-tone="${t.id}"><b>${esc(t.name)}</b><span>${esc(t.blurb)}</span></button>`).join('')}</div>
        <div class="muted" style="font-size:11.5px;margin:6px 0 4px">${d.lineCount} lines in rotation. None repeats until every one has been shown.</div>
        <div class="sect">Your own lines</div>
        <div class="help muted" style="font-size:11.5px;margin-bottom:6px">One per line. "Title | what to do" or just a sentence. They join every tone.</div>
        <textarea id="own" class="inp" style="height:110px;width:100%;box-sizing:border-box;font-family:inherit;font-size:13px" spellcheck="true" placeholder="Shoulders | Drop them. Lower. There you go.">${esc(d.ownLines)}</textarea>
        <div style="display:flex;gap:8px;align-items:center;margin-top:8px"><button class="btn small" id="osave">${icon('check')}Save my lines</button><span class="saved" id="osaved" hidden>saved</span></div>
        <div class="sect">Try it</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small" data-pv="workout">${icon('dumbbell')}A workout</button><button class="btn small" data-pv="nudge">${icon('bell')}A stand-up nudge</button><button class="btn small" data-pv="eyes">${icon('eye')}Look far</button><button class="btn small" data-pv="reward">${icon('gift')}A reward</button></div>`;
    }
    body(tabs + inner);
    const B = $('body');
    const redo = (r) => r && typeof r === 'object' && V.wellness(r);
    B.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => {
      wellTab = b.dataset.t;
      V.wellness(d);
    }));
    B.querySelectorAll('[data-m]').forEach((b) => (b.onclick = async () => redo(await act('wellMode', { id: b.dataset.m }))));
    const on = (id, fn) => $(id) && ($(id).onclick = fn);
    on('mreset', async () => redo(await act('wellReset', { id: cur.id })));
    B.querySelectorAll('.set[data-f] input').forEach((i) =>
      i.addEventListener('change', async () => redo(await act('wellSet', { id: cur.id, key: i.closest('.set').dataset.f, value: Number(i.value) })))
    );
    B.querySelectorAll('[data-chip]').forEach((b) => (b.onclick = async () => {
      const [key, v] = b.dataset.chip.split(':');
      redo(await act('wellSet', { id: cur.id, key, value: +v }));
    }));
    // rewards
    const readRewards = () => [...B.querySelectorAll('.rw')].map((r) => ({ label: r.querySelector('.lab').value, min: Number(r.querySelector('.min').value) }));
    const saveRewards = async (list) => redo(await act('wellRewards', { rewards: list }));
    B.querySelectorAll('.rw input').forEach((i) => i.addEventListener('change', () => saveRewards(readRewards())));
    B.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => saveRewards(readRewards().filter((_, i) => i !== +b.dataset.del))));
    on('radd', () => {
      const host = B.querySelector('.rws');
      if (!host.querySelector('.rw')) host.innerHTML = '';
      const i = host.children.length;
      host.insertAdjacentHTML('beforeend', `<div class="rw" data-i="${i}"><input class="inp lab" maxlength="40" placeholder="e.g. Crossword"><input class="inp num min" inputmode="numeric" value="10"><span class="unit">min</span></div>`);
      const row = host.lastElementChild;
      row.querySelectorAll('input').forEach((x) => x.addEventListener('change', () => saveRewards(readRewards())));
      row.querySelector('.lab').focus();
      fit();
    });
    on('rlab', async () => redo(await act('wellRewards', { showLabel: !d.showLabel })));
    on('rchime', async () => redo(await act('wellRewards', { chime: !d.chime })));
    // card
    B.querySelectorAll('[data-tone]').forEach((b) => (b.onclick = async () => redo(await act('wellCard', { tone: b.dataset.tone }))));
    on('osave', async () => {
      const r = await act('wellCard', { ownLines: $('own').value });
      d.ownLines = r.ownLines;
      d.lineCount = r.lineCount;
      $('osaved').hidden = false;
      setTimeout(() => $('osaved') && ($('osaved').hidden = true), 1400);
    });
    B.querySelectorAll('[data-pv]').forEach((b) => (b.onclick = () => act('wellPreview', { kind: b.dataset.pv })));
    footer(['|', { label: 'Done', kind: 'primary', onClick: () => close() }]);
  };

  V.cashout = (d) => {
    frame({ title: 'Cash out', sub: `Bank balance ${money(d.balance)}`, icon: 'gift', tone: 'good' });
    body(`
      <div class="field"><label for="a">Amount ($)</label><input id="a" class="inp big" inputmode="decimal" value="${Math.floor(d.balance).toFixed(2)}"></div>
      <div class="err" id="err"></div>
      <div class="note">This records the withdrawal and copies the amount. Buying the card stays a step you take yourself.</div>`);
    $('a').focus();
    $('a').select();
    const go = async (openStore) => {
      const r = await act('cashout', { amount: parseFloat($('a').value), openStore });
      if (r && r.error) $('err').textContent = r.error;
    };
    footer([{ label: 'Cancel', onClick: () => close() }, { label: 'Record', onClick: () => go(false) }, { label: 'Record + open store', kind: 'primary', icon: 'globe', onClick: () => go(true) }]);
  };

  V.rate = (d) => {
    frame({ title: 'Dollars per point', sub: `Weekly cap $${d.weekCap}`, icon: 'coin' });
    body(`
      <div class="field"><label for="a">$ per point</label><input id="a" class="inp big" inputmode="decimal" value="${f2(d.perPoint)}"></div>
      <div class="err" id="err"></div>
      <div class="note">At $${f2(d.perPoint)}, a solid day (25 wins, rung 2) pays about $${f2(d.sample)}.</div>`);
    $('a').focus();
    $('a').select();
    footer([
      { label: 'Cancel', onClick: () => close() },
      {
        label: 'Save',
        kind: 'primary',
        icon: 'check',
        onClick: async () => {
          const r = await act('rate', { value: parseFloat($('a').value) });
          if (r && r.error) $('err').textContent = r.error;
        },
      },
    ]);
  };

  V.message = (d) => {
    frame({ title: d.title || 'RadTempo', icon: d.icon || 'info', tone: d.tone || '' });
    body(`<p class="lead">${esc(d.text)}</p>`);
    footer([{ label: 'OK', kind: 'primary', onClick: () => close() }]);
  };

  V.confirm = (d) => {
    frame({ title: d.title, icon: d.icon || 'warn', tone: d.danger ? 'warn' : '' });
    const list = d.list
      ? `<div class="list" style="margin-top:12px">${d.list.map((x) => `<div class="r"><span class="d"><b>${esc(x.a)}</b></span><span class="a" title="${esc(x.b)}">${esc(x.b)}</span><span class="c">${esc(x.c)}</span></div>`).join('')}</div>`
      : '';
    body(`<p class="lead">${esc(d.text)}</p>${list}`);
    footer([{ label: 'Cancel', onClick: () => close() }, { label: d.ok || 'OK', kind: d.danger ? 'danger' : 'primary', onClick: () => act('confirm') }]);
  };

  V.pacs = (d) => {
    frame({ title: 'PACS diagnostic', sub: 'Copied to the clipboard', icon: 'search' });
    body(`<pre class="mono">${esc(d.text)}</pre>`);
    footer([{ label: 'Close', kind: 'primary', onClick: () => close() }]);
  };

  V.status = (d) => {
    const h = d.helper || {};
    frame({ title: 'Helper status', sub: h.connected ? 'Connected - F4 and F12 are being watched' : 'Not connected', icon: 'pulse', tone: h.connected ? 'good' : 'warn' });
    const ev = (d.events || []).map((e) => `<div class="r"><span class="d">${new Date(e.t).toLocaleTimeString()}</span><span class="a">${esc(e.type)} ${esc(e.detail)}</span></div>`).join('');
    body(`
      <div class="row"><span class="k">Helper</span><span class="v">${h.running ? 'running' : 'stopped'}${h.mode ? ' (' + esc(h.mode) + ')' : ''}</span></div>
      <div class="row"><span class="k">Last heartbeat</span><span class="v">${h.lastPollAgoMs != null ? Math.round(h.lastPollAgoMs / 100) / 10 + ' s ago' : 'never'}</span></div>
      <div class="row"><span class="k">Classic RadTempo running</span><span class="v">${d.classicRunning ? 'yes' : 'no'}</span></div>
      <div class="row"><span class="k">Rows waiting for the log</span><span class="v">${d.pending}</span></div>
      <div class="row"><span class="k">Version</span><span class="v">${esc(d.version)}</span></div>
      ${h.lastError ? `<div class="note warn">${esc(h.lastError)}</div>` : ''}
      ${!h.connected && !h.lastError ? `<div class="note warn">The helper is not answering. If this stays, a security program on this PC may be blocking RadTempoHelper.exe. The details are in radtempo.log (Open the log).</div>` : ''}
      <div class="field"><label>Recent activity</label><div class="list">${ev || '<div class="r"><span class="a muted">Nothing yet</span></div>'}</div></div>`);
    footer([
      { label: 'Restart the helper', icon: 'refresh', onClick: () => act('restartHelper').then(render) },
      { label: 'Open the log', icon: 'folder', onClick: () => act('openFolder', { dir: d.appDir }) },
      '|',
      { label: 'Close', kind: 'primary', onClick: () => close() },
    ]);
  };

  // ------------------------------------------------------------ settings

  let settingsTab = 'General';
  V.settings = (d) => {
    frame({ title: 'Settings', sub: `RadTempo ${d.version}`, icon: 'sliders' });
    const groups = ['General', ...[...new Set(d.fields.map((f) => f.group))], 'Data'];
    const tabs = `<div class="tabs">${groups.map((g) => `<button data-t="${esc(g)}" class="${g === settingsTab ? 'on' : ''}">${esc(g)}</button>`).join('')}</div>`;
    let inner = '';
    if (settingsTab === 'General') {
      inner = `
        <div class="set"><div class="lbl">Start with Windows</div><div class="ctl"><button class="tg ${d.login ? 'on' : ''}" id="login" title="Start RadTempo when you sign in"></button></div><div class="help">Starts quietly in the tray when you sign in to Windows. No administrator rights needed.</div></div>
        <div class="set"><div class="lbl">Helper</div><div class="ctl"><span class="${d.helper && d.helper.connected ? 'saved' : 'muted'}">${d.helper && d.helper.connected ? 'connected' : 'not connected'}</span></div><div class="help">The helper watches F4 / F12 and reads PowerScribe. Diagnostics › Helper status has details.</div></div>
        <div class="set"><div class="lbl">IVU table</div><div class="ctl"><span class="${d.ivuRows ? 'saved' : 'muted'}">${d.ivuRows} rows</span><button class="btn small" id="ivu">Load…</button></div><div class="help">RadTempo_IVU.csv (Code, Description, IVU). Without it every study is valued at 0.</div></div>`;
    } else if (settingsTab === 'Data') {
      inner = `
        <div class="set wide"><div class="lbl">Data folder</div><div class="path">${esc(d.dataDir)}</div>
          <div class="help" id="reading">${d.reading && d.reading.studies ? `Reading <b>${d.reading.studies}</b> studies here, ${esc(d.reading.first)} to ${esc(d.reading.last)}.` : '<b>No studies in this folder.</b> If your history is elsewhere, use another folder below.'}</div>
          <div class="help">The log, goals, IVU table, rewards and settings live here, in the same files the classic RadTempo used. Point it at a OneDrive folder and every workstation shares one history.</div>
          <div class="ctl" style="justify-content:flex-start;gap:8px;margin-top:6px"><button class="btn small" id="open">${icon('folder')}Open</button><button class="btn small" id="choose">Use another folder…</button><button class="btn small" id="imp">Copy in from the classic version…</button></div></div>
        <div class="err" id="err"></div>`;
    } else {
      inner = d.fields
        .filter((f) => f.group === settingsTab)
        .map(
          (f) => `<div class="set ${f.type === 'text' ? 'wide' : ''}" data-k="${esc(f.key)}">
            <div class="lbl">${esc(f.label)}</div>
            <div class="ctl"><input class="inp ${f.type !== 'text' ? 'num' : ''} ${f.mono ? 'mono' : ''}" value="${esc(f.value)}" ${f.type !== 'text' ? 'inputmode="decimal"' : ''} spellcheck="false">${f.unit ? `<span class="unit">${esc(f.unit)}</span>` : ''}<span class="saved" hidden>saved</span></div>
            ${f.help ? `<div class="help">${esc(f.help)}</div>` : ''}<div class="help err" hidden></div></div>`
        )
        .join('');
    }
    body(tabs + inner);
    const B = $('body');
    B.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => {
      settingsTab = b.dataset.t;
      V.settings(d);
    }));
    B.querySelectorAll('.set[data-k] input').forEach((inp) => {
      const save = async () => {
        const row = inp.closest('.set');
        const r = await act('setting', { key: row.dataset.k, value: inp.value });
        const err = row.querySelector('.err');
        const ok = row.querySelector('.saved');
        if (r && r.error) {
          err.hidden = false;
          err.textContent = r.error;
          ok.hidden = true;
        } else {
          err.hidden = true;
          ok.hidden = false;
          setTimeout(() => (ok.hidden = true), 1400);
        }
      };
      inp.addEventListener('change', save);
    });
    const on = (id, fn) => $(id) && ($(id).onclick = fn);
    on('login', async () => {
      const r = await act('login', { on: !d.login });
      d.login = r.login;
      V.settings(d);
    });
    on('ivu', async () => render(await act('importIvu')));
    on('open', () => act('openFolder'));
    on('choose', async () => {
      const r = await act('chooseFolder');
      if (!r || r.canceled) return;
      render(await act('useFolder', { dir: r.dir }));
    });
    on('imp', async () => {
      const r = await act('chooseFolder');
      if (!r || r.canceled) return;
      if (!r.info) return ($('err').textContent = 'No RadTempo_Log.csv in that folder.');
      render(await act('importFrom', { dir: r.dir }));
    });
    footer([{ label: 'Done', kind: 'primary', onClick: () => close() }]);
  };

  // ------------------------------------------------------------ welcome

  V.welcome = (d) => {
    frame({ title: 'Welcome to the new RadTempo', sub: 'One app, nothing to install on top of it', icon: 'clock', tone: 'good' });
    const best = d.found[0];
    let html = '';
    if (d.current && d.current.studies > 0) {
      html += `<p class="lead">History found in the data folder: <b>${d.current.studies}</b> studies, last on ${esc(d.current.last)}.</p>`;
    } else if (best) {
      html += `<p class="lead">Found your history from the classic RadTempo:</p>
        <div class="found sel"><span class="fi">${icon('database')}</span><div class="ft"><b>${best.studies} studies · last ${esc(best.last)}</b><span title="${esc(best.dir)}">${esc(best.dir)}</span></div></div>
        <div class="opts">
          <button class="opt rec" id="use"><span class="oi">${icon('folder')}</span><div><b>Keep using that folder <span class="tag">RECOMMENDED</span></b><span>One history. The classic version still sees it if you ever go back.</span></div></button>
          <button class="opt" id="copy"><span class="oi">${icon('copy')}</span><div><b>Copy it into RadTempo's own folder</b><span>The original stays untouched.</span></div></button>
          <button class="opt" id="other"><span class="oi">${icon('search')}</span><div><b>It is somewhere else…</b><span>Choose the folder that has RadTempo_Log.csv.</span></div></button>
          <button class="opt" id="fresh"><span class="oi">${icon('sparkle')}</span><div><b>Start fresh</b><span>You can bring the history in later from Settings › Data.</span></div></button>
        </div>`;
    } else {
      html += `<p class="lead">No history from the classic RadTempo was found on this PC. If you have one (RadTempo_Log.csv), point at its folder - a OneDrive folder works and lets every workstation share it.</p>
        <div class="opts">
          <button class="opt rec" id="other"><span class="oi">${icon('folder')}</span><div><b>Use my existing folder…</b><span>Choose the folder with RadTempo_Log.csv and the IVU table.</span></div></button>
          <button class="opt" id="fresh"><span class="oi">${icon('sparkle')}</span><div><b>Start fresh</b><span>History starts today. Load the IVU table in Settings so studies get values.</span></div></button>
        </div>`;
    }
    if (d.classicRunning) html += `<div class="note warn">The classic RadTempo is running too. Quit it from its tray icon so studies are not logged twice.</div>`;
    html += `<div class="set" style="margin-top:10px"><div class="lbl">Start with Windows</div><div class="ctl"><button class="tg ${d.login ? 'on' : ''}" id="login"></button></div></div><div class="err" id="err"></div>`;
    body(html);
    const on = (id, fn) => $(id) && ($(id).onclick = fn);
    on('use', () => act('useFolder', { dir: best.dir }));
    on('copy', () => act('importFrom', { dir: best.dir }));
    on('fresh', () => act('startFresh'));
    on('other', async () => {
      const r = await act('chooseFolder');
      if (!r || r.canceled) return;
      if (!r.info) return ($('err').textContent = 'That folder has no RadTempo_Log.csv. Choose another, or start fresh.');
      act('useFolder', { dir: r.dir });
    });
    on('login', async () => {
      const r = await act('login', { on: !d.login });
      d.login = r.login;
      $('login').classList.toggle('on', d.login);
    });
    footer(d.current && d.current.studies > 0 ? [{ label: 'Start', kind: 'primary', onClick: () => act('startFresh') }] : []);
  };

  // ------------------------------------------------------------ helpers

  function fmt(sec) {
    sec = Math.round(sec);
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  function fmtStamp(st) {
    if (!st || st.length < 12) return st || '';
    return `${+st.slice(4, 6)}/${+st.slice(6, 8)} ${st.slice(8, 10)}:${st.slice(10, 12)}`;
  }

  function render(d) {
    if (!d || typeof d !== 'object') return;
    (V[VIEW] || V.message)(d);
    P.classList.add('on');
  }

  rt.on('p:reload', render);
  let lastLive = '';
  rt.on('p:live', (d) => {
    const k = JSON.stringify(d);
    if (k === lastLive) return;
    lastLive = k;
    if (VIEW === 'par' || VIEW === 'breakdown') {
      const a = document.activeElement;
      if (!a || a.tagName !== 'INPUT') render(d);
    }
  });
  rt.invoke('p:get', VIEW).then(render);
})();
