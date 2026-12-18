// The wellness card. Never takes focus (dictation keeps going). Nudges watch
// for the break instead of asking about it; the workout card waits for Done
// or Snooze.
(function () {
  const $ = (id) => document.getElementById(id);
  const card = $('card');
  let key = '';
  let art = '';

  // A soft two-note chime when a reward break is over: made here, no sound
  // file, quiet enough for a reading room.
  function chime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const notes = [659.25, 880];
      notes.forEach((f, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        const t = ctx.currentTime + i * 0.28;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.09, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
        o.connect(g).connect(ctx.destination);
        o.start(t);
        o.stop(t + 1.5);
      });
      setTimeout(() => ctx.close(), 2500);
    } catch (_) {}
  }

  rt.on('c:view', (v) => {
    if (!v) return;
    card.style.setProperty('--c', v.color);
    card.classList.toggle('small', v.size === 'small');
    card.classList.toggle('tall', v.size === 'tall');
    if (v.art !== art) {
      art = v.art;
      $('art').innerHTML = window.cardArt(v.art);
    }
    // Buttons are rebuilt only when they change, so a click is never lost to
    // a redraw between press and release.
    const k = v.mode + '|' + v.buttons.map((b) => b.id + b.label).join(',');
    if (k !== key) {
      key = k;
      const b = $('btns');
      b.innerHTML = '';
      for (const btn of v.buttons) {
        const el = document.createElement('button');
        el.textContent = btn.label;
        el.title = btn.label;
        el.onclick = () => rt.send('c:btn', btn.id);
        b.appendChild(el);
      }
    }
    $('cat').textContent = v.cat;
    $('title').textContent = v.title;
    $('body').textContent = v.body;
    // The workout's moves, the current one lit, the finished ones ticked.
    const mv = $('moves');
    if (v.list && v.list.length) {
      const lk = v.list.join('|');
      if (mv.dataset.k !== lk) {
        mv.dataset.k = lk;
        mv.innerHTML = '';
        for (const name of v.list) {
          const li = document.createElement('li');
          li.textContent = name;
          mv.appendChild(li);
        }
      }
      [...mv.children].forEach((li, i) => {
        li.classList.toggle('cur', i === v.cur);
        li.classList.toggle('past', v.cur >= 0 && i < v.cur);
      });
      mv.hidden = false;
    } else {
      mv.hidden = true;
      mv.dataset.k = '';
    }
    $('meter').style.width = v.meter + '%';
    $('accent').style.width = v.accent + '%';
    $('foot').textContent = v.foot;
    if (v.chime) chime();
    card.classList.add('on');
  });
  rt.on('c:hide', () => {
    card.classList.remove('on');
    key = '';
  });
})();
