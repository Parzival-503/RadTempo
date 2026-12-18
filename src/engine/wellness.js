// Wellness: strain is time at the desk, measured from physical keyboard and
// mouse presence, never clock time and never sign events. You are on a break
// after BREAK_MIN of continuous absence; every other moment accrues strain.
//
// Three modes (wellness-prefs.js):
//   - Workout: a 5-10 minute workout every hour AT THE DESK. Its clock is
//     desk time since the last workout; only Done resets it (a walk to the
//     printer is not a workout), and an absence of 30 min or more starts it
//     again (you were not sitting). The card waits for the study on screen
//     to end, up to 10 min, then STAYS until Done or Snooze. It never goes
//     away by itself: a workout that hides itself gets missed.
//   - Light: a 20-second "look far" and an hourly stand-up nudge. A break
//     (physically away) answers the nudge.
//   - Deep focus: focus blocks. A block judges the gaps BETWEEN studies,
//     never time inside one: dictation means long stretches with no keyboard
//     or mouse are real work, and judging the read itself would reward speed,
//     which this app never does. A break pauses the block instead of ending
//     it, up to the mode's limit. Losing a block costs nothing. A held block
//     earns a reward break.

const { clockTime, isoDate } = require('./util');
const P = require('./wellness-prefs');
const { REWARD_LINES } = require('./wellness-lines');

const SNOOZE_MS = 900000; // Light: extra strain before re-nudging when no break was taken
const AWAY_RESET_MS = 30 * 60000; // Workout: this long away and the hour starts again
const STUDY_WAIT_MS = 10 * 60000; // Workout: wait at most this long for the study on screen to end
const RECHIME_MS = 5 * 60000; // Workout: chime again while it is unanswered and you are at the desk
const MOVE_MS = 60000; // one workout move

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
const WORKOUT_C = '#E8743B';

const hm = (ms) => {
  const m = Math.floor(Math.max(0, ms) / 60000);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
};
const ms2 = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

function createWellness({
  cfg,
  idleMs,
  now = Date.now,
  onCard = () => {},
  studyRunning = () => false,
  prefsStore = null,
  onLog = () => {},
  onNote = () => {},
  loggedToday = null, // (kind) => how many of that kind the log holds for today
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
    card: null, // { mode, at, done, doneAt, line, chimed, preview, ... }
    focus: { active: false, progMs: 0, gapMs: 0, curGapMs: 0, awayMs: 0, paused: false, startedAt: 0 },
    reward: null, // { endsAt, min, label, startedAt }
    workout: { deskMs: 0, snoozeUntil: 0, snoozes: 0, waitMs: 0, today: 0, date: '' },
    lastNote: '',
  };

  const mode = () => P.modeOf(prefs);
  const nudgeLimit = () => mode().nudgeMin * 60000;
  st.nextMs = nudgeLimit();
  const today = () => isoDate(new Date(now()));
  const readyCount = () => (prefs.ready.date === today() ? prefs.ready.n : 0);
  const setReady = (n) => {
    prefs.ready = { date: today(), n: Math.max(0, n) };
    savePrefs();
  };
  const workoutsToday = () => {
    const W = st.workout;
    if (W.date !== today()) {
      W.date = today();
      W.today = loggedToday ? loggedToday('workout') || 0 : 0;
    }
    return W.today;
  };
  const isWorkoutCard = () => !!(st.card && st.card.mode === 'workout');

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

  // ---------------------------------------------------------- the workout

  function workoutTick(delta, idle) {
    const m = mode();
    if (!(m.everyMin > 0)) return;
    const W = st.workout;
    const away = idle >= cfg.breakMs;
    if (isWorkoutCard()) {
      // Up and unanswered: it stays. Note how long you were away, so it can
      // ask "did you get it in?" when you come back.
      if (away) st.card.awayMax = Math.max(st.card.awayMax || 0, idle);
      return;
    }
    if (idle >= AWAY_RESET_MS) {
      W.deskMs = 0;
      W.waitMs = 0;
      return;
    }
    if (away) return;
    W.deskMs += delta;
    if (st.reward || W.deskMs < m.everyMin * 60000 || now() < W.snoozeUntil) return;
    // Due. Let the study on screen finish first, but not forever.
    if (studyRunning() && W.waitMs < STUDY_WAIT_MS) {
      W.waitMs += delta;
      return;
    }
    W.waitMs = 0;
    show('workout');
  }

  // Where the guided timer is: which move, how far into it, finished or not.
  function workoutRun(c) {
    if (!c.run) return null;
    const el = now() - c.run.startedAt + c.run.skipMs;
    const total = c.moves.length * MOVE_MS;
    if (el >= total) return { idx: c.moves.length, left: 0, el: total, total, finished: true };
    const idx = Math.floor(el / MOVE_MS);
    return { idx, left: MOVE_MS - (el - idx * MOVE_MS), el, total, finished: false };
  }

  function workoutDone() {
    const c = st.card;
    const m = mode();
    if (c && c.preview) return hide();
    const W = st.workout;
    workoutsToday();
    W.today++;
    W.deskMs = 0;
    W.snoozeUntil = 0;
    W.snoozes = 0;
    W.waitMs = 0;
    onLog('workout', m.lengthMin || (c && c.moves ? c.moves.length : 5));
    if (st.strainMs > 0) creditBreak();
    st.card = { mode: 'workoutdone', at: now(), done: false, doneAt: now(), line: null, chimed: true };
    onCard('show', cardView());
  }

  function workoutSnooze() {
    const c = st.card;
    if (c && c.preview) return hide();
    const W = st.workout;
    W.snoozes++;
    W.snoozeUntil = now() + (mode().snoozeMin || 10) * 60000;
    hide();
  }

  // ---------------------------------------------------------- the clock

  const inBlock = () => st.focus.active && !st.focus.paused;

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
    const idle = idleMs();
    workoutTick(delta, idle);
    const m = mode();
    if (idle >= cfg.breakMs) {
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
    const min = pick ? pick.min : mode().rewardMin || P.defaultsFor('focus').rewardMin;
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
    // A workout card that is waiting for an answer is never replaced: asking
    // for anything else brings it back to the front instead.
    if (isWorkoutCard() && !st.card.preview && kind !== 'workout' && kind !== 'workoutpreview') {
      onCard('show', cardView());
      return;
    }
    let line = null;
    let preview = false;
    if (kind === 'rewardpreview') {
      preview = true;
      kind = 'reward';
    }
    if (kind === 'workoutpreview') {
      preview = true;
      kind = 'workout';
    }
    if (kind === 'workout' && isWorkoutCard()) {
      onCard('show', cardView());
      return;
    }
    if (kind === 'nudge' || kind === 'eyes') {
      const r = P.deal(prefs, kind === 'eyes' ? 'eyes' : 'card', rand);
      line = r.line;
      if (r.changed) savePrefs();
    } else if (kind === 'reward') {
      line = { body: REWARD_LINES[Math.floor(rand() * REWARD_LINES.length)] };
    }
    if (kind === 'reward' && readyCount() < 1 && !preview) kind = 'status';
    st.card = { mode: kind, at: now(), done: false, doneAt: 0, line, chimed: false, preview };
    if (kind === 'workout') {
      const len = mode().lengthMin || P.defaultsFor('workout').lengthMin;
      Object.assign(st.card, { moves: P.routine(len, rand), run: null, awayMax: 0, lastChime: 0, lastIdx: -1 });
    }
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
    if (c.mode === 'workout') {
      // Only its own buttons answer it; nothing else closes it.
      if (id === 'wdone') return workoutDone();
      if (id === 'wsnooze') return workoutSnooze();
      if (id === 'wstart') {
        c.run = { startedAt: now(), skipMs: 0 };
        c.awayMax = 0;
        c.lastIdx = 0;
        return onCard('show', cardView());
      }
      if (id === 'wnext' && c.run) {
        const r = workoutRun(c);
        if (r && !r.finished) c.run.skipMs += r.left;
        return onCard('show', cardView());
      }
      return;
    }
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
  // Only cards that asked for nothing go by themselves: a confirmation, the
  // 20-second look far, a reward that waits on the timer. The workout card
  // and the stand-up nudge wait for an answer.
  function cardTick() {
    const c = st.card;
    if (!c) return null;
    const age = now() - c.at;
    const idle = idleMs();
    if (c.done || c.mode === 'workoutdone') {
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
    if (c.mode === 'workout' && idle >= cfg.breakMs) c.awayMax = Math.max(c.awayMax || 0, idle);
    return cardView();
  }

  function rewardChoices() {
    const list = prefs.rewards;
    const rm = mode().rewardMin || P.defaultsFor('focus').rewardMin;
    if (!list.length) return [{ id: 'go', label: `Start ${rm} min` }];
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

  function workoutView(c) {
    const m = mode();
    const W = st.workout;
    const n = c.moves.length;
    const idle = idleMs();
    const snooze = `Snooze ${m.snoozeMin || 10} min`;
    // Chime when it opens, and again every few minutes while it is
    // unanswered and you are at the desk; a chime per move while the timer runs.
    let chime = false;
    if (prefs.chime && !c.preview) {
      if (!c.chimed) {
        c.chimed = true;
        c.lastChime = now();
        chime = true;
      } else if (!c.run && idle < cfg.breakMs && now() - c.lastChime >= RECHIME_MS) {
        c.lastChime = now();
        chime = true;
      }
    }
    const list = c.moves.map((x) => x.name);
    const deskMin = Math.round(W.deskMs / 60000);
    const r = workoutRun(c);
    if (r) {
      if (prefs.chime && r.idx !== c.lastIdx) {
        c.lastIdx = r.idx;
        chime = true;
      }
      if (r.finished) {
        return {
          mode: 'workout',
          size: 'tall',
          art: 'done',
          color: WORKOUT_C,
          cat: `WORKOUT  •  ${n} MOVES`,
          title: 'All done. Press Done to log it.',
          body: 'That is the hour reset. Nice work.',
          list,
          cur: n,
          meter: 100,
          accent: 100,
          foot: '',
          chime,
          buttons: [{ id: 'wdone', label: 'Done' }],
        };
      }
      const mv = c.moves[r.idx];
      return {
        mode: 'workout',
        size: 'tall',
        art: 'workout',
        color: WORKOUT_C,
        cat: `WORKOUT  •  MOVE ${r.idx + 1} OF ${n}`,
        title: `${mv.name} · ${ms2(r.left)}`,
        body: mv.how,
        list,
        cur: r.idx,
        meter: Math.round((r.el / r.total) * 100),
        accent: 100,
        foot: r.idx + 1 < n ? `Next: ${c.moves[r.idx + 1].name}` : 'Last one.',
        chime,
        buttons: [
          { id: 'wdone', label: 'Done' },
          { id: 'wnext', label: 'Next move' },
        ],
      };
    }
    const back = (c.awayMax || 0) >= Math.max(cfg.breakMs, (m.lengthMin || 5) * 60000) && idle < cfg.breakMs;
    const snoozed = W.snoozes ? ` Snoozed ${times(W.snoozes)} so far.` : '';
    return {
      mode: 'workout',
      size: 'tall',
      art: back ? 'bell' : 'workout',
      color: WORKOUT_C,
      cat: c.preview ? 'WORKOUT  •  A PREVIEW' : `WORKOUT  •  ${deskMin} MIN AT THE DESK`,
      title: back ? 'Welcome back. Did you get it in?' : `Time for your ${n}-minute workout`,
      body: back ? 'Press Done if you worked out while you were away.' : `${n} moves, a minute each. Start runs a timer that calls out each move.`,
      list,
      cur: -1,
      meter: Math.min(100, Math.round((Math.min(idle, n * MOVE_MS) / (n * MOVE_MS)) * 100)),
      accent: 100,
      foot: c.preview ? 'A preview: nothing is logged.' : `This card stays until you press Done or Snooze.${snoozed}`,
      chime,
      buttons: back
        ? [
            { id: 'wdone', label: 'Done' },
            { id: 'wsnooze', label: `Not yet · ${snooze.toLowerCase()}` },
          ]
        : [
            { id: 'wstart', label: 'Start' },
            { id: 'wdone', label: 'Done' },
            { id: 'wsnooze', label: snooze },
          ],
    };
  }

  function cardView() {
    const c = st.card;
    if (!c) return null;
    const idle = idleMs();
    const mins = Math.round(st.strainMs / 60000);
    const m = mode();
    const meter = c.done ? 100 : Math.min(100, Math.round((idle / cfg.breakMs) * 100));
    if (c.mode === 'workout') return workoutView(c);
    if (c.mode === 'workoutdone') {
      const n = workoutsToday();
      return {
        mode: 'workoutdone',
        size: 'big',
        art: 'done',
        color: '#0CA30C',
        cat: 'WORKOUT LOGGED',
        title: n === 1 ? 'First workout today' : `Workout ${n} today`,
        body: `The next one is ${m.everyMin || 60} min of desk time away.`,
        meter: 100,
        accent: 100,
        foot: '',
        buttons: [{ id: 'close', label: 'Nice' }],
      };
    }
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
    const rm = m.rewardMin || P.defaultsFor('focus').rewardMin;
    if (c.mode === 'reward') {
      const n = readyCount();
      return {
        mode: 'reward',
        size: 'big',
        art: 'reward',
        color: REWARD_C,
        cat: 'FOCUS BLOCK COMPLETE',
        title: `Reward unlocked: ${rm} minutes`,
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
      if (m.everyMin > 0) {
        const W = st.workout;
        const left = Math.max(0, Math.ceil((m.everyMin * 60000 - W.deskMs) / 60000));
        lines.push(W.deskMs >= m.everyMin * 60000 ? 'A workout is due.' : `Next workout in ${left} min at the desk.`);
        const n = workoutsToday();
        lines.push(`${n} ${n === 1 ? 'workout' : 'workouts'} today.`);
      }
      if (m.blockMin > 0) {
        const F = st.focus;
        if (F.active) {
          lines.push(
            `Focus block ${hm(F.progMs)} of ${hm(m.blockMin * 60000)}${F.paused ? ' (paused while you are away)' : ''}.` +
              ` This gap ${ms2(F.curGapMs)} of ${m.maxGapMin}:00${m.totalGapMin > 0 ? `; gaps so far ${Math.round(F.gapMs / 60000)} of ${m.totalGapMin} min` : ''}.`
          );
        } else lines.push('A focus block starts with your next study.');
      }
      const n = readyCount();
      if (n) lines.push(`${n} reward ${n === 1 ? 'break' : 'breaks'} ready.`);
      if (m.nudgeMin > 0) {
        const left = Math.max(0, Math.round((lim - st.strainMs) / 60000));
        lines.push(st.strainMs >= lim ? `You are past the ${m.nudgeMin}-minute mark. Time to stand up.` : `${left} min of desk time until the stand-up nudge.`);
      }
      lines.push(`Last break ${st.lastBreak || 'not yet today'}, ${st.breaksToday} today.`);
      return {
        mode: 'status',
        size: 'big',
        art: m.blockMin > 0 ? 'focus' : m.everyMin > 0 ? 'workout' : 'gauge',
        color: m.blockMin > 0 ? FOCUS_C : m.everyMin > 0 ? WORKOUT_C : '#3987E5',
        cat: `WELLNESS   •   ${m.name.toUpperCase()}`,
        title: `${mins} min at the desk`,
        body: lines.join('  '),
        meter,
        accent: lim > 0 ? Math.min(100, Math.round((st.strainMs / lim) * 100)) : 0,
        foot: `Away ${ms2(idle)} of ${ms2(cfg.breakMs)} counts as a break.`,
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
        { id: 'close', label: 'Done' },
        { id: 'snooze', label: `Snooze ${SNOOZE_MS / 60000} min` },
      ],
    };
  }

  // What the timer widget shows: a running or waiting reward, the focus bar,
  // or the workout countdown. null = nothing (Light).
  function widgetView() {
    const m = mode();
    if (st.reward) {
      const left = st.reward.endsAt - now();
      return { kind: 'reward', text: ms2(left), pct: Math.round((1 - left / (st.reward.min * 60000)) * 100) };
    }
    const n = readyCount();
    if (n > 0) return { kind: 'ready', n, min: m.rewardMin || P.defaultsFor('focus').rewardMin };
    if (m.everyMin > 0) {
      const W = st.workout;
      const every = m.everyMin * 60000;
      if (W.deskMs >= every || isWorkoutCard()) {
        const snoozed = !isWorkoutCard() && now() < W.snoozeUntil;
        return { kind: 'wdue', snoozed, text: snoozed ? `WORKOUT IN ${Math.ceil((W.snoozeUntil - now()) / 60000)} MIN` : 'WORKOUT DUE', pct: 100 };
      }
      return { kind: 'workout', text: `WORKOUT IN ${Math.ceil((every - W.deskMs) / 60000)} MIN`, pct: Math.round((W.deskMs / every) * 100) };
    }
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

  // Clicking the wellness tab on the timer: whatever needs you first.
  function open() {
    if (isWorkoutCard()) return onCard('show', cardView());
    if (readyCount() > 0) return show('reward');
    const m = mode();
    if (m.everyMin > 0 && st.workout.deskMs >= m.everyMin * 60000) return show('workout');
    show('status');
  }

  // ---------------------------------------------------------- settings

  function setMode(id) {
    if (!P.MODE_IDS.includes(id)) return false;
    if (id === prefs.mode) return true;
    prefs.mode = id;
    savePrefs();
    resetFocus();
    Object.assign(st.workout, { deskMs: 0, snoozeUntil: 0, snoozes: 0, waitMs: 0 });
    if (st.card && !st.card.preview && st.card.mode !== 'rewardrun') hide();
    st.nextMs = Math.max(st.strainMs, nudgeLimit());
    if (mode().nudgeMin > 0 && st.strainMs >= nudgeLimit()) st.nextMs = st.strainMs + 60000;
    return true;
  }

  // One number of one mode, kept in its range.
  function setValue(id, key, value) {
    if (!P.MODE_IDS.includes(id)) return false;
    const next = P.cleanSettings(id, { ...prefs.settings[id], [key]: value });
    prefs.settings[id] = next;
    savePrefs();
    if (prefs.mode === id) st.nextMs = Math.max(st.strainMs + 60000, nudgeLimit());
    return true;
  }

  function resetMode(id) {
    if (!P.MODE_IDS.includes(id)) return false;
    prefs.settings[id] = P.defaultsFor(id);
    savePrefs();
    if (prefs.mode === id) st.nextMs = Math.max(st.strainMs + 60000, nudgeLimit());
    return true;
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

  // The classic's 60 / 90 minute setting; the app's modes carry their own.
  function setInterval(mins) {
    cfg.wellnessMinutes = mins;
  }

  function newDay() {
    st.breaksToday = 0;
    st.breaksDate = today();
    resetFocus();
    // Yesterday's unanswered workout is not today's.
    Object.assign(st.workout, { deskMs: 0, snoozeUntil: 0, snoozes: 0, waitMs: 0 });
    if (isWorkoutCard()) hide();
  }

  // The data folder moved: its own prefs come with it.
  function reload() {
    const was = prefs.mode;
    prefs = P.normalize(prefsStore ? prefsStore.load() : null);
    st.workout.date = '';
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
    open,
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
    setValue,
    resetMode,
    setRewards,
    setCard,
    mode,
    modes: () => P.allModes(prefs),
    prefs: () => prefs,
    readyCount,
    workoutsToday,
    state: st,
    isOpen: () => !!st.card,
  };
}

const PROMPTS = require('./wellness-lines').LINES.map(([cat, , title, body]) => [cat, title, body]);

module.exports = { createWellness, PROMPTS, CATS, SNOOZE_MS, AWAY_RESET_MS, STUDY_WAIT_MS };
