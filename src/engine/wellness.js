// Wellness: strain is time at the desk, measured from physical keyboard and
// mouse presence, never clock time and never sign events. You are on a break
// after BREAK_MIN of continuous absence; every other moment accrues strain.
// A break is the ONLY thing that clears strain - clicking the card does not.
// The card watches for the break instead of asking about it.
//
// On top of that sit the modes (wellness-prefs.js):
//   - the break nudge after N minutes of strain (Easy, Eyes, own modes)
//   - a 20-second "look far" every N minutes (Eyes)
//   - focus blocks (Deep focus): hold a block of work whose gaps BETWEEN
//     studies stay short and earn a reward break. Time inside a study is never
//     judged: dictation means long stretches with no keyboard or mouse are
//     real work, and judging the read itself would reward speed, which this
//     app never does. A break (physically away) pauses the block instead of
//     ending it, up to the mode's limit. Losing a block costs nothing; the
//     next one starts with the next study.

const { clockTime, isoDate } = require('./util');
const P = require('./wellness-prefs');
const { REWARD_LINES } = require('./wellness-lines');

const SNOOZE_MS = 900000; // extra strain before re-nudging when no break was taken
const CARD_MS = 45000; // the card lingers at least this long before auto-hiding

const CATS = {
  EYES: { name: 'EYES', color: '#3987E5', art: 'eyes' },
  NECK: { name: 'NECK & SHOULDERS', color: '#9085E9', art: 'neck' },
  WATER: { name: 'HYDRATE', color: '#C98500', art: 'water' },
  BREATHE: { name: 'BREATHE', color: '#D55181', art: 'breathe' },
  MOVE: { name: 'MOVE', color: '#199E70', art: 'move' },
  OWN: { name: 'YOUR LINE', color: '#5598E7', art: 'spark' },
};
const FOCUS_C = '#9085E9';
const REWARD_C = '#12B26A';

const hm = (ms) => {
  const m = Math.floor(Math.max(0, ms) / 60000);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
};
const ms2 = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

function createWellness({
  cfg,
  idleMs,
  now = Date.now,
  onCard = () => {},
  studyRunning = () => false,
  prefsStore = null,
  onLog = () => {},
  onNote = () => {},
  rand = Math.random,
}) {
  let prefs = P.normalize(prefsStore ? prefsStore.load() : null);
  const savePrefs = () => {
    if (prefsStore) prefsStore.save(prefs);
  };

  const st = {
    strainMs: 0,
    lastTick: 0,
    nextMs: 0,
    eyesMs: 0,
    lastBreak: '',
    breaksToday: 0,
    breaksDate: '',
    card: null, // { mode, at, done, doneAt, line, chimed }
    focus: { active: false, progMs: 0, gapMs: 0, curGapMs: 0, awayMs: 0, paused: false, startedAt: 0 },
    reward: null, // { endsAt, min, label, startedAt }
    lastNote: '',
  };

  const mode = () => P.findMode(prefs, cfg, prefs.mode);
  const nudgeLimit = () => mode().nudgeMin * 60000;
  st.nextMs = nudgeLimit();
  const today = () => isoDate(new Date(now()));
  const readyCount = () => (prefs.ready.date === today() ? prefs.ready.n : 0);
  const setReady = (n) => {
    prefs.ready = { date: today(), n: Math.max(0, n) };
    savePrefs();
  };

  function creditBreak() {
    st.strainMs = 0;
    st.eyesMs = 0;
    st.nextMs = nudgeLimit();
    st.lastBreak = clockTime(new Date(now()));
    const d = today();
    if (st.breaksDate !== d) {
      st.breaksDate = d;
      st.breaksToday = 0;
    }
    st.breaksToday++;
  }

  // ---------------------------------------------------------- focus blocks

  function resetFocus() {
    Object.assign(st.focus, { active: false, progMs: 0, gapMs: 0, curGapMs: 0, awayMs: 0, paused: false, startedAt: 0 });
  }

  function breakFocus(why) {
    const F = st.focus;
    const done = hm(F.progMs);
    resetFocus();
    const text =
      why === 'gap'
        ? `Focus block reset at ${done}: one gap between studies ran past ${mode().maxGapMin} min. A new block starts with the next study.`
        : why === 'total'
          ? `Focus block reset at ${done}: the gaps added up past ${mode().totalGapMin} min. A new block starts with the next study.`
          : `Focus block reset at ${done}: the break ran long. A new block starts with the next study.`;
    st.lastNote = text;
    onNote(text, 'info');
  }

  function earnFocus() {
    const m = mode();
    resetFocus();
    setReady(readyCount() + 1);
    onLog('block', m.blockMin);
    if (!st.card || st.card.mode === 'nudge' || st.card.mode === 'eyes' || st.card.mode === 'status') show('reward');
  }

  function focusTick(delta) {
    const m = mode();
    const F = st.focus;
    if (!(m.blockMin > 0) || st.reward) {
      if (F.active) resetFocus();
      return;
    }
    const run = studyRunning();
    if (!F.active) {
      if (!run) return;
      F.active = true;
      F.startedAt = now();
    }
    const idle = idleMs();
    if (run) {
      F.progMs += delta;
      F.curGapMs = 0;
      F.awayMs = 0;
      F.paused = false;
    } else if (idle >= cfg.breakMs) {
      if (!(m.pauseMin > 0)) return breakFocus('away');
      if (!F.paused) {
        // The minutes before a break became a break were counted as a gap;
        // give them back, they were the break.
        const back = Math.min(F.curGapMs, idle);
        F.curGapMs -= back;
        F.gapMs = Math.max(0, F.gapMs - back);
        F.progMs = Math.max(0, F.progMs - back);
        F.paused = true;
        F.awayMs = back;
      }
      F.awayMs += delta;
      if (F.awayMs > m.pauseMin * 60000) return breakFocus('away');
      return;
    } else {
      F.paused = false;
      F.awayMs = 0;
      F.progMs += delta;
      F.gapMs += delta;
      F.curGapMs += delta;
      if (F.curGapMs > m.maxGapMin * 60000) return breakFocus('gap');
      if (m.totalGapMin > 0 && F.gapMs > m.totalGapMin * 60000) return breakFocus('total');
    }
    if (F.progMs >= m.blockMin * 60000) earnFocus();
  }

  const inBlock = () => st.focus.active && !st.focus.paused;

  // ---------------------------------------------------------- the clock

  // Every 5 s for the whole session.
  function tick() {
    const t = now();
    if (!st.lastTick) {
      st.lastTick = t;
      return;
    }
    let delta = t - st.lastTick;
    st.lastTick = t;
    if (delta <= 0) return;
    if (delta > 15000) delta = 15000; // sleep/resume must not dump an hour into strain
    focusTick(delta);
    if (st.reward && now() >= st.reward.endsAt) endReward('timeup');
    const m = mode();
    if (idleMs() >= cfg.breakMs) {
      if (st.strainMs > 0) {
        creditBreak();
        if (st.card && (st.card.mode === 'nudge' || st.card.mode === 'status')) st.card.done = true;
      }
      return;
    }
    st.strainMs += delta;
    st.eyesMs += delta;
    if (m.eyesMin > 0 && st.eyesMs >= m.eyesMin * 60000 && !st.card && !st.reward) {
      st.eyesMs = 0;
      show('eyes');
    }
    // Nudges stay quiet while a focus block is running: the block's end is the break.
    if (m.nudgeMin > 0 && st.strainMs >= st.nextMs && !st.card && !st.reward && !(m.blockMin > 0 && inBlock())) {
      st.nextMs = st.strainMs + SNOOZE_MS;
      show('nudge');
    }
  }

  // ---------------------------------------------------------- reward breaks

  function startReward(i) {
    if (readyCount() < 1) return false;
    const list = prefs.rewards;
    const pick = list[i] || null;
    const min = pick ? pick.min : mode().rewardMin || 10;
    setReady(readyCount() - 1);
    st.reward = { endsAt: now() + min * 60000, min, label: pick ? pick.label : '', startedAt: now() };
    resetFocus();
    onLog('reward', min);
    show('rewardrun');
    return true;
  }

  function endReward(why) {
    if (!st.reward) return;
    st.reward = null;
    if (why === 'timeup') show('rewardend');
    else hide();
  }

  // ---------------------------------------------------------- the card

  function show(kind) {
    let line = null;
    const preview = kind === 'rewardpreview';
    if (preview) kind = 'reward';
    if (kind === 'nudge' || kind === 'eyes') {
      const r = P.deal(prefs, kind === 'eyes' ? 'eyes' : 'card', rand);
      line = r.line;
      if (r.changed) savePrefs();
    } else if (kind === 'reward') {
      line = { body: REWARD_LINES[Math.floor(rand() * REWARD_LINES.length)] };
    }
    if (kind === 'reward' && readyCount() < 1 && !preview) kind = 'status';
    st.card = { mode: kind, at: now(), done: false, doneAt: 0, line, chimed: false, preview };
    onCard('show', cardView());
  }

  function hide() {
    if (!st.card) return;
    st.card = null;
    onCard('hide');
  }

  // Buttons on the card, by id.
  function button(id) {
    const c = st.card;
    if (!c) return;
    if (id === 'snooze') {
      if (c.mode === 'nudge' && !c.done) st.nextMs = st.strainMs + SNOOZE_MS;
      return hide();
    }
    if (c.preview) return hide();
    if (id === 'back') return endReward('early');
    if (id === 'later' || id === 'close' || id === 'dismiss' || id === 'skip') return hide();
    if (id === 'go') return startReward(-1);
    const m = /^reward:(\d+)$/.exec(id);
    if (m) return startReward(+m[1]);
    hide();
  }

  // Every 250 ms while the card is up. Returns the view, or null once hidden.
  function cardTick() {
    const c = st.card;
    if (!c) return null;
    const age = now() - c.at;
    const idle = idleMs();
    if (c.done) {
      if (!c.doneAt) c.doneAt = now();
      if (now() - c.doneAt > 5000) {
        hide();
        return null;
      }
      return cardView();
    }
    if (c.mode === 'eyes') {
      if (age > mode().eyesSec * 1000 + 2500) {
        hide();
        return null;
      }
      return cardView();
    }
    if (c.mode === 'rewardrun') {
      if (!st.reward) {
        hide();
        return null;
      }
      if (now() >= st.reward.endsAt) {
        endReward('timeup');
        return st.card ? cardView() : null;
      }
      return cardView();
    }
    if (c.mode === 'rewardend') {
      // Stays until you are back at the desk, then goes by itself.
      if ((age > 6000 && idle < 5000) || age > 600000) {
        hide();
        return null;
      }
      return cardView();
    }
    if (c.mode === 'reward') {
      // Ignored while working: it waits on the widget ("Reward ready").
      if ((age > 90000 && idle < 5000) || age > 600000) {
        hide();
        return null;
      }
      return cardView();
    }
    // Auto-hide only once you are demonstrably back and ignoring it; a fixed
    // timer would close it mid-break, right before the break completes.
    if ((age > CARD_MS && idle < 5000) || age > cfg.breakMs + 600000) {
      hide();
      return null;
    }
    return cardView();
  }

  function rewardChoices() {
    const list = prefs.rewards;
    const m = mode();
    if (!list.length) return [{ id: 'go', label: `Start ${m.rewardMin || 10} min` }];
    if (prefs.showLabel) return list.slice(0, 3).map((r, i) => ({ id: 'reward:' + i, label: `${r.label} · ${r.min} min` }));
    // Private: only the lengths show, one button per distinct length.
    const seen = new Set();
    const out = [];
    list.forEach((r, i) => {
      if (seen.has(r.min) || out.length >= 3) return;
      seen.add(r.min);
      out.push({ id: 'reward:' + i, label: `${r.min} min` });
    });
    return out;
  }

  function cardView() {
    const c = st.card;
    if (!c) return null;
    const idle = idleMs();
    const mins = Math.round(st.strainMs / 60000);
    const m = mode();
    const meter = c.done ? 100 : Math.min(100, Math.round((idle / cfg.breakMs) * 100));
    if (c.done) {
      return {
        mode: 'done',
        size: 'big',
        art: 'done',
        color: '#0CA30C',
        cat: 'BREAK LOGGED',
        title: 'Strain cleared',
        body: `That counted - break ${st.breaksToday} today. The clock starts again from zero.`,
        meter: 100,
        accent: 100,
        foot: '',
        buttons: [{ id: 'close', label: 'Nice' }],
      };
    }
    if (c.mode === 'eyes') {
      const secs = m.eyesSec || 20;
      const el = Math.min(secs * 1000, now() - c.at);
      const left = Math.max(0, Math.ceil((secs * 1000 - el) / 1000));
      return {
        mode: 'eyes',
        size: 'small',
        art: 'far',
        color: CATS.EYES.color,
        cat: 'LOOK FAR',
        title: left > 0 ? `${left} seconds` : 'Thank you',
        body: c.line ? c.line.body : '',
        meter: Math.round((el / (secs * 1000)) * 100),
        accent: 100,
        foot: '',
        buttons: [{ id: 'skip', label: 'Skip' }],
      };
    }
    if (c.mode === 'reward') {
      const n = readyCount();
      return {
        mode: 'reward',
        size: 'big',
        art: 'reward',
        color: REWARD_C,
        cat: 'FOCUS BLOCK COMPLETE',
        title: `Reward unlocked: ${m.rewardMin || 10} minutes`,
        body: (c.line && c.line.body) || 'Focus held. Your reward is ready.',
        meter: 100,
        accent: 100,
        foot: c.preview ? 'A preview: nothing was earned or spent.' : n > 1 ? `${n} reward breaks waiting today.` : 'Later keeps it on the timer for the rest of today.',
        buttons: [...rewardChoices(), { id: 'later', label: 'Later' }],
      };
    }
    if (c.mode === 'rewardrun') {
      const r = st.reward;
      const left = r ? r.endsAt - now() : 0;
      const total = r ? r.min * 60000 : 1;
      const name = r && prefs.showLabel && r.label ? r.label : 'Reward time';
      return {
        mode: 'rewardrun',
        size: 'big',
        art: 'hourglass',
        color: REWARD_C,
        cat: 'REWARD BREAK',
        title: `${name} · ${ms2(left)} left`,
        body: 'Enjoy it properly. This card calls you back when the time is up.',
        meter: Math.round(((total - left) / total) * 100),
        accent: 100,
        foot: '',
        buttons: [{ id: 'back', label: 'I am back' }],
      };
    }
    if (c.mode === 'rewardend') {
      const chime = !c.chimed && prefs.chime;
      c.chimed = true;
      return {
        mode: 'rewardend',
        size: 'big',
        art: 'bell',
        color: REWARD_C,
        cat: 'REWARD BREAK',
        title: 'Time is up. Welcome back.',
        body: 'The next focus block starts with your next study.',
        meter: 100,
        accent: 100,
        foot: '',
        chime,
        buttons: [{ id: 'close', label: 'Back to it' }],
      };
    }
    if (c.mode === 'status') {
      const lim = nudgeLimit();
      const lines = [];
      if (m.blockMin > 0) {
        const F = st.focus;
        if (F.active) {
          lines.push(
            `Focus block ${hm(F.progMs)} of ${hm(m.blockMin * 60000)}${F.paused ? ' (paused while you are away)' : ''}.` +
              ` This gap ${ms2(F.curGapMs)} of ${m.maxGapMin}:00${m.totalGapMin > 0 ? `; gaps so far ${Math.round(F.gapMs / 60000)} of ${m.totalGapMin} min` : ''}.`
          );
        } else lines.push('A focus block starts with your next study.');
        const n = readyCount();
        if (n) lines.push(`${n} reward ${n === 1 ? 'break' : 'breaks'} ready.`);
      }
      if (m.nudgeMin > 0) {
        const left = Math.max(0, Math.round((lim - st.strainMs) / 60000));
        lines.push(st.strainMs >= lim ? `You are past the ${m.nudgeMin}-minute mark. A break is due.` : `${left} min of desk time until the next nudge.`);
      } else if (!(m.blockMin > 0) && !(m.eyesMin > 0)) lines.push('Reminders are off in this mode.');
      lines.push(`Last break ${st.lastBreak || 'not yet today'}, ${st.breaksToday} today.`);
      return {
        mode: 'status',
        size: 'big',
        art: m.blockMin > 0 ? 'focus' : 'gauge',
        color: m.blockMin > 0 ? FOCUS_C : '#3987E5',
        cat: `WELLNESS   •   ${m.name.toUpperCase()}`,
        title: `${mins} min at the desk`,
        body: lines.join('  '),
        meter,
        accent: lim > 0 ? Math.min(100, Math.round((st.strainMs / lim) * 100)) : 0,
        foot: `Away ${ms2(idle)} of ${ms2(cfg.breakMs)} - stay away and the strain clears.`,
        buttons: [...(readyCount() > 0 ? [{ id: 'later', label: 'Close' }, ...rewardChoices()] : [{ id: 'close', label: 'Close' }])],
      };
    }
    const p = c.line || { cat: 'BREATHE', title: 'Take a breath', body: '' };
    const cat = CATS[p.cat] || CATS.OWN;
    return {
      mode: 'nudge',
      size: 'big',
      art: cat.art,
      color: cat.color,
      cat: `${cat.name}   •   ${mins} MIN AT THE DESK`,
      title: p.title,
      body: p.body,
      meter,
      accent: 100,
      foot: `Step away for ${ms2(cfg.breakMs)} and this clears itself. ${ms2(idle)} so far.`,
      buttons: [
        { id: 'snooze', label: `Snooze ${SNOOZE_MS / 60000} min` },
        { id: 'dismiss', label: 'Dismiss' },
      ],
    };
  }

  // What the timer widget shows: the focus bar, a waiting reward, or a
  // running reward break. null = nothing (most modes).
  function widgetView() {
    const m = mode();
    if (st.reward) {
      const left = st.reward.endsAt - now();
      return { kind: 'reward', text: ms2(left), pct: Math.round((1 - left / (st.reward.min * 60000)) * 100) };
    }
    const n = readyCount();
    if (n > 0) return { kind: 'ready', n, min: m.rewardMin || 10 };
    if (!(m.blockMin > 0)) return null;
    const F = st.focus;
    const block = m.blockMin * 60000;
    return {
      kind: 'focus',
      active: F.active,
      paused: F.paused,
      text: `${hm(F.progMs)} / ${hm(block)}`,
      pct: Math.min(100, Math.round((F.progMs / block) * 100)),
      gapPct: F.active && !F.paused && !studyRunning() ? Math.min(100, Math.round((F.curGapMs / (m.maxGapMin * 60000)) * 100)) : 0,
    };
  }

  // ---------------------------------------------------------- settings

  function setMode(id) {
    const all = P.allModes(prefs, cfg);
    if (!all.some((m) => m.id === id)) return false;
    prefs.mode = id;
    savePrefs();
    resetFocus();
    st.nextMs = Math.max(st.strainMs, nudgeLimit());
    if (mode().nudgeMin > 0 && st.strainMs >= nudgeLimit()) st.nextMs = st.strainMs + 60000;
    return true;
  }

  function copyMode(id) {
    const src = P.findMode(prefs, cfg, id);
    const m = P.cleanMode(src);
    m.id = P.newModeId(prefs);
    m.name = P.uniqueName(prefs, cfg, src.builtin ? `My ${src.name.toLowerCase()}` : `${src.name} copy`);
    if (prefs.custom.length >= 12) return null;
    prefs.custom.push(m);
    prefs.mode = m.id;
    savePrefs();
    resetFocus();
    return m.id;
  }

  function saveMode(raw) {
    const i = prefs.custom.findIndex((m) => m.id === raw.id);
    if (i < 0) return { error: 'Only your own modes can be changed. Copy a built-in one first.' };
    const m = P.cleanMode({ ...raw, id: prefs.custom[i].id });
    const clash = P.allModes(prefs, cfg).some((x) => x.id !== m.id && x.name.toLowerCase() === m.name.toLowerCase());
    if (clash) m.name = P.uniqueName({ ...prefs, custom: prefs.custom.filter((x) => x.id !== m.id) }, cfg, m.name);
    prefs.custom[i] = m;
    savePrefs();
    if (prefs.mode === m.id) st.nextMs = Math.max(st.strainMs + 60000, nudgeLimit());
    return { ok: true };
  }

  function deleteMode(id) {
    const i = prefs.custom.findIndex((m) => m.id === id);
    if (i < 0) return false;
    prefs.custom.splice(i, 1);
    if (prefs.mode === id) prefs.mode = 'easy';
    savePrefs();
    return true;
  }

  function importMode(text) {
    const r = P.importMode(text);
    if (r.error) return r;
    if (prefs.custom.length >= 12) return { error: 'You have 12 modes of your own already. Delete one first.' };
    const m = r.mode;
    m.id = P.newModeId(prefs);
    m.name = P.uniqueName(prefs, cfg, m.name);
    prefs.custom.push(m);
    savePrefs();
    return { ok: true, id: m.id, name: m.name };
  }

  function setRewards({ rewards, showLabel, chime }) {
    if (Array.isArray(rewards)) prefs.rewards = rewards.slice(0, 12).map(P.cleanReward).filter((r) => r.label);
    if (typeof showLabel === 'boolean') prefs.showLabel = showLabel;
    if (typeof chime === 'boolean') prefs.chime = chime;
    savePrefs();
  }

  function setCard({ tone, ownLines }) {
    if (P.TONES.some((t) => t.id === tone)) prefs.tone = tone;
    if (typeof ownLines === 'string') prefs.ownLines = P.parseOwnLines(ownLines);
    savePrefs();
  }

  // Easy follows the 60 / 90 choice in the menu.
  function setInterval(mins) {
    cfg.wellnessMinutes = mins;
    st.nextMs = mins * 60000;
  }

  function newDay() {
    st.breaksToday = 0;
    st.breaksDate = today();
    resetFocus();
  }

  // The data folder moved: its own prefs come with it.
  function reload() {
    const was = prefs.mode;
    prefs = P.normalize(prefsStore ? prefsStore.load() : null);
    if (prefs.mode !== was) {
      resetFocus();
      st.nextMs = Math.max(st.strainMs + 60000, nudgeLimit());
    }
  }

  return {
    tick,
    show,
    hide,
    button,
    // kept for callers of the old two-button card
    buttonA: () => button(st.card && st.card.mode === 'nudge' ? 'snooze' : 'close'),
    buttonB: hide,
    cardTick,
    cardView,
    widgetView,
    creditBreak,
    setInterval,
    newDay,
    reload,
    startReward,
    endReward,
    setMode,
    copyMode,
    saveMode,
    deleteMode,
    importMode,
    exportMode: (id) => P.exportMode(P.findMode(prefs, cfg, id)),
    setRewards,
    setCard,
    mode,
    modes: () => P.allModes(prefs, cfg),
    prefs: () => prefs,
    readyCount,
    state: st,
    isOpen: () => !!st.card,
  };
}

const PROMPTS = require('./wellness-lines').LINES.map(([cat, , title, body]) => [cat, title, body]);

module.exports = { createWellness, PROMPTS, CATS, SNOOZE_MS };
