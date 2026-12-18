// Wellness: the three modes, the workout card, focus blocks, reward breaks and
// the line deck, on a fake clock. The rules pinned here are the design: the
// workout card never goes away by itself, only Done or Snooze; its clock is
// desk time and only Done resets it; gaps BETWEEN studies are what a focus
// block judges, never the time inside one; a break pauses a block; losing one
// costs nothing; the reward stays private.
const test = require('node:test');
const assert = require('node:assert');

const { createWellness } = require('../src/engine/wellness');
const P = require('../src/engine/wellness-prefs');
const { LINES, EYES_MICRO } = require('../src/engine/wellness-lines');
const A = require('../src/engine/analytics');

const MIN = 60000;

function rig(prefs = {}, opts = {}) {
  let t = new Date(2026, 11, 3, 8, 0, 0).getTime();
  let idle = 0;
  let running = false;
  const cards = [];
  const logs = [];
  const notes = [];
  let saved = { ...P.defaultsPrefs(), ...prefs };
  const cfg = { wellnessMinutes: 90, breakMs: 2 * MIN, ...(opts.cfg || {}) };
  let logged = 0;
  let seed = 7;
  const w = createWellness({
    cfg,
    idleMs: () => idle,
    now: () => t,
    onCard: (ev, v) => cards.push([ev, v]),
    studyRunning: () => running,
    prefsStore: { load: () => JSON.parse(JSON.stringify(saved)), save: (p) => (saved = JSON.parse(JSON.stringify(p))) },
    onLog: (k, m) => logs.push([k, m]),
    onNote: (x) => notes.push(x),
    loggedToday: () => logged,
    rand: () => ((seed = (seed * 16807) % 2147483647) / 2147483647),
  });
  // advance the clock in 5-second ticks, as main does
  const run = (ms, f) => {
    for (let x = 0; x < ms; x += 5000) {
      t += 5000;
      if (f) f();
      w.tick();
    }
  };
  w.tick();
  return {
    w,
    cfg,
    cards,
    logs,
    notes,
    run,
    saved: () => saved,
    set: (o) => {
      if ('idle' in o) idle = o.idle;
      if ('running' in o) running = o.running;
    },
    last: () => cards[cards.length - 1],
  };
}

test('about 200 work-safe lines, three tones, every category, no duplicates', () => {
  const total = LINES.length + EYES_MICRO.length;
  assert.ok(total >= 200, `lines: ${total}`);
  for (const tone of ['f', 'c', 't']) assert.ok(LINES.filter((l) => l[1] === tone).length >= 25, tone);
  for (const cat of ['EYES', 'NECK', 'WATER', 'BREATHE', 'MOVE']) assert.ok(LINES.some((l) => l[0] === cat), cat);
  assert.strictEqual(new Set(LINES.map((l) => l[3])).size, LINES.length);
  for (const l of LINES) {
    assert.ok(l[2].length > 3 && l[2].length <= 40, 'title fits the card: ' + l[2]);
    assert.ok(l[3].length <= 130, 'body fits the card: ' + l[3]);
    assert.ok(!/[\u{1F000}-\u{1FFFF}]/u.test(l[2] + l[3]), 'no emoji');
  }
});

test('the deck never repeats a line until every line in the tone was shown, across restarts', () => {
  const prefs = P.normalize({ tone: 'calm' });
  const pool = P.poolFor(prefs, 'card');
  assert.ok(pool.every((x) => /^l/.test(x.key)));
  const seen = new Set();
  for (let i = 0; i < pool.length; i++) {
    // a restart in the middle: the deck lives in the saved prefs
    const p2 = i === 10 ? P.normalize(JSON.parse(JSON.stringify(prefs))) : prefs;
    const { line } = P.deal(p2, 'card');
    if (p2 !== prefs) Object.assign(prefs, p2);
    assert.ok(!seen.has(line.key), 'repeat at ' + i);
    seen.add(line.key);
  }
  assert.strictEqual(seen.size, pool.length);
  // tip-only has no jokes; funny = funny + tips; own lines join every tone
  const tip = P.poolFor(P.normalize({ tone: 'tip' }), 'card');
  assert.ok(tip.length && tip.every((x) => LINES[+x.key.slice(1)][1] === 't'));
  const own = P.poolFor(P.normalize({ tone: 'tip', ownLines: [{ title: 'Crossword', body: 'Three chords.' }] }), 'card');
  assert.strictEqual(own[own.length - 1].body, 'Three chords.');
});

test('Light: a stand-up nudge after 60 min of desk time; it stays until answered or a break clears it', () => {
  const r = rig({ mode: 'light', settings: { light: { eyesMin: 0, eyesSec: 20, nudgeMin: 60 } } });
  r.run(59 * MIN);
  assert.ok(!r.w.isOpen());
  r.run(2 * MIN);
  assert.ok(r.w.isOpen() && r.w.state.card.mode === 'nudge');
  const v = r.w.cardView();
  assert.ok(v.title && v.body && v.art);
  assert.deepStrictEqual(v.buttons.map((b) => b.id), ['close', 'snooze']);
  // Ignored at the desk for an hour: still there.
  r.run(60 * MIN, () => r.w.cardTick());
  assert.strictEqual(r.w.state.card && r.w.state.card.mode, 'nudge');
  r.set({ idle: 3 * MIN });
  r.run(10000);
  assert.strictEqual(r.w.state.strainMs, 0);
  assert.strictEqual(r.w.cardView().mode, 'done');
});

test('Light: a 20-second look-far card every 20 minutes, small, and it goes by itself', () => {
  const r = rig({ mode: 'light' });
  r.run(20 * MIN);
  assert.strictEqual(r.w.state.card.mode, 'eyes');
  const v = r.w.cardView();
  assert.strictEqual(v.size, 'small');
  assert.ok(EYES_MICRO.includes(v.body));
  r.run(25000, () => r.w.cardTick());
  assert.ok(!r.w.isOpen(), 'gone after 20 s + a moment');
});

test('Deep focus: 2 h of studies with short gaps earns a reward; nudges stay quiet meanwhile', () => {
  const r = rig({ mode: 'focus' });
  // 7-minute studies with 30-second gaps, idle inside the study (dictation)
  for (let i = 0; i < 20; i++) {
    r.set({ running: true, idle: 3 * MIN });
    r.run(7 * MIN);
    r.set({ running: false, idle: 0 });
    r.run(30000);
    if (r.logs.length) break;
  }
  assert.deepStrictEqual(r.logs[0], ['block', 120]);
  assert.strictEqual(r.w.readyCount(), 1);
  assert.strictEqual(r.w.state.card.mode, 'reward');
  assert.ok(r.cards.every(([ev, v]) => ev !== 'show' || v.mode !== 'nudge'), 'no nudge during the block');
  assert.strictEqual(r.w.widgetView().kind, 'ready');
});

test('Deep focus: one gap over 5 min resets the block (and costs nothing)', () => {
  const r = rig({ mode: 'focus' });
  r.set({ running: true });
  r.run(30 * MIN);
  r.set({ running: false, idle: 0 });
  r.run(6 * MIN, () => r.set({ idle: 0 }));
  assert.ok(!r.w.state.focus.active);
  assert.ok(/reset/i.test(r.notes[0]));
  assert.strictEqual(r.logs.length, 0);
  assert.strictEqual(r.w.widgetView().text, '0:00 / 2:00');
});

test('Deep focus: gaps that add up past 15 min reset it', () => {
  const r = rig({ mode: 'focus' });
  for (let i = 0; i < 5; i++) {
    r.set({ running: true });
    r.run(5 * MIN);
    r.set({ running: false });
    r.run(4 * MIN);
  }
  assert.ok(/added up/.test(r.notes[0]), r.notes[0]);
});

test('Deep focus: a break pauses the block instead of resetting it; a long one ends it', () => {
  const r = rig({ mode: 'focus' });
  r.set({ running: true });
  r.run(60 * MIN);
  r.set({ running: false, idle: 0 });
  // walks away: the idle clock climbs past the 2-minute break mark
  let idle = 0;
  r.run(20 * MIN, () => r.set({ idle: (idle += 5000) }));
  const F = r.w.state.focus;
  assert.ok(F.active && F.paused, 'paused, not reset');
  assert.ok(F.gapMs < 1000, 'the walk-away minutes were given back: ' + F.gapMs);
  assert.ok(Math.abs(F.progMs - 60 * MIN) < 1000);
  r.set({ running: true, idle: 0 });
  r.run(MIN);
  assert.ok(!r.w.state.focus.paused);
  // a 40-minute absence is past the 30-minute pause limit
  r.set({ running: false });
  idle = 0;
  r.run(40 * MIN, () => r.set({ idle: (idle += 5000) }));
  assert.ok(!r.w.state.focus.active);
});

test('Reward break: private by default, timed, chimes once, logged without its name', () => {
  const r = rig({ mode: 'focus', rewards: [{ label: 'Crossword', min: 10 }, { label: 'Sketching', min: 5 }, { label: 'Walk', min: 10 }] });
  r.saved().ready = { date: '2026-12-03', n: 1 };
  r.w.reload();
  r.w.show('reward');
  const v = r.w.cardView();
  assert.ok(!JSON.stringify(v).includes('Crossword'), 'labels hidden');
  assert.deepStrictEqual(v.buttons.map((b) => b.label), ['10 min', '5 min', 'Later']);
  r.w.button('reward:1');
  assert.deepStrictEqual(r.logs.pop(), ['reward', 5]);
  assert.strictEqual(r.w.readyCount(), 0);
  assert.strictEqual(r.w.state.card.mode, 'rewardrun');
  assert.ok(!r.w.cardView().title.includes('Sketching'));
  r.run(5 * MIN + 5000);
  assert.strictEqual(r.w.state.card.mode, 'rewardend');
  assert.strictEqual(r.last()[1].chime, true, 'the card that opens chimes');
  assert.strictEqual(r.w.cardView().chime, false, 'once');
  // with names on, they show
  r.w.setRewards({ showLabel: true });
  r.saved().ready = { date: '2026-12-03', n: 1 };
  r.w.reload();
  r.w.show('reward');
  assert.ok(r.w.cardView().buttons[0].label.startsWith('Crossword'));
});

// ------------------------------------------------------------ the workout

const every = 60 * MIN;
const dueRig = (prefs = {}) => {
  const r = rig(prefs);
  r.run(every + 5000);
  return r;
};

test('Workout is the default mode, and three modes are all there is', () => {
  const r = rig();
  assert.strictEqual(r.w.mode().id, 'workout');
  assert.deepStrictEqual(r.w.modes().map((m) => m.name), ['Workout', 'Light', 'Deep focus']);
});

test('Workout: due after 60 min at the desk; the card never goes away by itself', () => {
  const r = rig();
  r.run(59 * MIN);
  assert.ok(!r.w.isOpen());
  assert.strictEqual(r.w.widgetView().kind, 'workout');
  r.run(2 * MIN);
  assert.strictEqual(r.w.state.card.mode, 'workout');
  const v = r.w.cardView();
  assert.strictEqual(v.size, 'tall');
  assert.strictEqual(v.list.length, 5, 'five moves, a minute each');
  assert.deepStrictEqual(v.buttons.map((b) => b.id), ['wstart', 'wdone', 'wsnooze']);
  assert.ok(/stays until you press Done or Snooze/.test(v.foot));
  // Three hours of being ignored, at the desk and away: still up.
  r.run(90 * MIN, () => r.w.cardTick());
  r.set({ idle: 40 * MIN });
  r.run(60 * MIN, () => r.w.cardTick());
  r.set({ idle: 0 });
  r.run(30 * MIN, () => r.w.cardTick());
  assert.strictEqual(r.w.state.card.mode, 'workout');
  // Nothing but its own buttons closes it, and no other card replaces it.
  for (const id of ['close', 'dismiss', 'skip', 'later', 'snooze', 'back', 'go']) r.w.button(id);
  r.w.show('status');
  r.w.show('eyes');
  r.w.show('reward');
  assert.strictEqual(r.w.state.card.mode, 'workout');
  assert.strictEqual(r.w.widgetView().kind, 'wdue');
});

test('Workout: Done logs it, resets the hour, and the confirmation goes', () => {
  const r = dueRig();
  r.w.button('wdone');
  assert.deepStrictEqual(r.logs.pop(), ['workout', 5]);
  assert.strictEqual(r.w.state.workout.deskMs, 0);
  assert.strictEqual(r.w.state.card.mode, 'workoutdone');
  assert.strictEqual(r.w.cardView().title, 'First workout today');
  r.run(6000, () => r.w.cardTick());
  assert.ok(!r.w.isOpen());
  r.run(59 * MIN);
  assert.ok(!r.w.isOpen(), 'the next one is a full hour of desk time away');
  r.run(2 * MIN);
  assert.strictEqual(r.w.state.card.mode, 'workout');
});

test('Workout: Snooze brings it back after 10 min and counts the snoozes', () => {
  const r = dueRig();
  r.w.button('wsnooze');
  assert.ok(!r.w.isOpen());
  assert.strictEqual(r.logs.length, 0, 'a snooze logs nothing');
  assert.ok(r.w.widgetView().snoozed);
  r.run(9 * MIN);
  assert.ok(!r.w.isOpen());
  r.run(2 * MIN);
  assert.strictEqual(r.w.state.card.mode, 'workout');
  assert.ok(/Snoozed once/.test(r.w.cardView().foot));
  r.w.button('wsnooze');
  r.run(11 * MIN);
  assert.ok(/Snoozed twice/.test(r.w.cardView().foot));
  // a snooze that ends while you are away waits for you
  r.w.button('wsnooze');
  r.set({ idle: 15 * MIN });
  r.run(12 * MIN);
  assert.ok(!r.w.isOpen());
  r.set({ idle: 0 });
  r.run(5000);
  assert.strictEqual(r.w.state.card.mode, 'workout');
});

test('Workout: it waits for the study on screen to end, 10 min at most', () => {
  const r = rig();
  r.set({ running: true });
  r.run(every + 4 * MIN);
  assert.ok(!r.w.isOpen(), 'not in the middle of a read');
  r.set({ running: false });
  r.run(5000);
  assert.strictEqual(r.w.state.card.mode, 'workout');
  const r2 = rig();
  r2.set({ running: true });
  r2.run(every + 11 * MIN);
  assert.strictEqual(r2.w.state.card.mode, 'workout', 'a long read does not hold it off forever');
});

test('Workout: the clock is desk time; a short break pauses it, 30 min away starts it again', () => {
  const r = rig();
  r.run(40 * MIN);
  r.set({ idle: 10 * MIN });
  r.run(10 * MIN);
  assert.ok(Math.abs(r.w.state.workout.deskMs - 40 * MIN) < 6000, 'paused, not reset: a walk is not a workout');
  r.set({ idle: 0 });
  r.run(21 * MIN);
  assert.strictEqual(r.w.state.card.mode, 'workout');
  const r2 = rig();
  r2.run(40 * MIN);
  r2.set({ idle: 31 * MIN });
  r2.run(5000);
  assert.strictEqual(r2.w.state.workout.deskMs, 0, 'away 30 min: you were not sitting');
});

test('Workout: back from a long absence, the card asks whether it was done', () => {
  const r = dueRig();
  r.set({ idle: 7 * MIN });
  r.run(7 * MIN, () => r.w.cardTick());
  r.set({ idle: 0 });
  r.w.cardTick();
  const v = r.w.cardView();
  assert.ok(/Did you get it in/.test(v.title), v.title);
  assert.deepStrictEqual(v.buttons.map((b) => b.id), ['wdone', 'wsnooze']);
  assert.strictEqual(r.w.state.card.mode, 'workout', 'it still waits for the answer');
});

test('Workout: Start runs a timer through the moves, a chime each move, then Done', () => {
  const r = dueRig({ chime: true });
  assert.strictEqual(r.last()[1].chime, true, 'it chimes when it opens');
  r.w.button('wstart');
  let v = r.w.cardView();
  assert.strictEqual(v.cur, 0);
  assert.ok(/MOVE 1 OF 5/.test(v.cat));
  assert.ok(v.title.startsWith(v.list[0]));
  r.run(60000, () => r.w.cardTick());
  v = r.w.cardView();
  assert.strictEqual(v.cur, 1);
  r.w.button('wnext');
  v = r.w.cardView();
  assert.strictEqual(v.cur, 2, 'Next move skips ahead');
  r.run(4 * MIN, () => r.w.cardTick());
  v = r.w.cardView();
  assert.ok(/All done/.test(v.title));
  assert.deepStrictEqual(v.buttons.map((b) => b.id), ['wdone']);
  r.run(30 * MIN, () => r.w.cardTick());
  assert.strictEqual(r.w.state.card.mode, 'workout', 'even finished, it waits for Done');
  r.w.button('wdone');
  assert.deepStrictEqual(r.logs.pop(), ['workout', 5]);
});

test('Workout: an unanswered card chimes again every 5 min while you are at the desk', () => {
  const r = dueRig({ chime: true });
  let chimes = 0;
  r.run(16 * MIN, () => {
    const v = r.w.cardTick();
    if (v && v.chime) chimes++;
  });
  assert.strictEqual(chimes, 3);
});

test('Workout: a preview logs nothing and changes nothing', () => {
  const r = rig();
  r.run(10 * MIN);
  r.w.show('workoutpreview');
  r.w.button('wdone');
  assert.strictEqual(r.logs.length, 0);
  assert.ok(r.w.state.workout.deskMs > 9 * MIN);
});

test('a routine alternates legs and upper body and ends on a stretch', () => {
  const { WORKOUT_MOVES } = require('../src/engine/wellness-lines');
  const kind = Object.fromEntries(WORKOUT_MOVES.map(([k, n]) => [n, k]));
  for (const n of [3, 5, 10]) {
    const r = P.routine(n);
    assert.strictEqual(r.length, n);
    assert.strictEqual(kind[r[r.length - 1].name], 'S');
    assert.strictEqual(new Set(r.map((x) => x.name)).size, n, 'no move twice');
    assert.strictEqual(kind[r[0].name], 'L');
    assert.strictEqual(kind[r[1].name], 'U');
  }
  for (const [, name, how] of WORKOUT_MOVES) assert.ok(name.length <= 24 && how.length <= 100, name);
});

test('mode numbers: changed in place, kept in range, back to the usual', () => {
  const r = rig();
  r.w.setValue('workout', 'lengthMin', 10);
  r.w.setValue('workout', 'everyMin', 5);
  r.w.setValue('workout', 'snoozeMin', 999);
  const m = r.w.mode();
  assert.strictEqual(m.lengthMin, 10);
  assert.strictEqual(m.everyMin, 30, 'clamped');
  assert.strictEqual(m.snoozeMin, 30, 'clamped');
  assert.ok(m.edited);
  assert.ok(/10-minute workout every 30 min/.test(m.blurb));
  r.w.setValue('light', 'eyesMin', 0);
  assert.strictEqual(r.saved().settings.light.eyesMin, 0, '0 = never');
  r.w.resetMode('workout');
  assert.strictEqual(r.w.mode().everyMin, 60);
  assert.ok(!r.w.mode().edited);
  assert.strictEqual(r.w.setValue('nope', 'x', 1), false);
});

test('saved prefs from the old design land on the nearest of the three modes', () => {
  assert.strictEqual(P.normalize({ mode: 'easy' }).mode, 'workout');
  assert.strictEqual(P.normalize({ mode: 'eyes' }).mode, 'light');
  assert.strictEqual(P.normalize({ mode: 'off' }).mode, 'focus');
  assert.strictEqual(P.normalize({ mode: 'focus' }).mode, 'focus');
  assert.strictEqual(P.normalize(null).mode, 'workout');
  const own = P.normalize({ mode: 'my1', custom: [{ id: 'my1', name: 'Ninety', blockMin: 90, maxGapMin: 4, totalGapMin: 0, pauseMin: 20, rewardMin: 15 }] });
  assert.strictEqual(own.mode, 'focus');
  assert.deepStrictEqual(own.settings.focus, { blockMin: 90, maxGapMin: 4, totalGapMin: 0, pauseMin: 20, rewardMin: 15 });
  assert.ok(!('custom' in own), 'the old own-modes list is gone');
  const keep = P.normalize({ mode: 'eyes', rewards: [{ label: 'Crossword', min: 10 }], tone: 'calm' });
  assert.strictEqual(keep.rewards[0].label, 'Crossword');
  assert.strictEqual(keep.tone, 'calm');
});

test('the focus log reads workouts alongside blocks and rewards', () => {
  const f = A.parseFocus(['Date,Time,Kind,Minutes', '12/1/2026,10:00,workout,5', '12/1/2026,11:00,block,120', '12/1/2026,12:00,junk,1']);
  assert.strictEqual(f.length, 2);
  assert.strictEqual(A.focusByDate(f, 'workout').get('12/1/2026'), 1);
  assert.strictEqual(A.focusByDate(f, 'block').get('12/1/2026'), 1);
});

test('the bank: each focus block pays flat points, inside the weekly cap', () => {
  const cfg = { rewardStart: '', goalBase: 60, goalStep: 7, rewardStreakEvery: 5, rewardStreakBonus: 3, rewardRungPts: 10, rewardPerPoint: 0.2, rewardWeekCap: 150, rewardBlockPts: 4 };
  const row = (d, act, par) => ['x', d, 'Mon', '09', '100', '1:40', 'CT', '1', 'CT', '1.00', '', '', String(act), String(par)];
  const rows = [row('12/1/2026', 100, 200), row('12/1/2026', 300, 200), row('12/2/2026', 100, 200)];
  const focus = A.focusByDate(A.parseFocus(['Date,Time,Kind,Minutes', '12/1/2026,10:00,block,120', '12/1/2026,10:12,reward,10', '12/1/2026,13:00,block,120']));
  assert.strictEqual(focus.get('12/1/2026'), 2);
  const without = A.rewardLedger(rows, cfg, new Map());
  const withF = A.rewardLedger(rows, cfg, focus);
  assert.strictEqual(Math.round((withF.total - without.total) * 100) / 100, 2 * 4 * 0.2);
  assert.strictEqual(withF.days[0].blocks, 2);
  const tight = A.rewardLedger(rows, { ...cfg, rewardWeekCap: 1 }, focus);
  assert.strictEqual(tight.total, 1);
  assert.ok(tight.capped > 0);
});
