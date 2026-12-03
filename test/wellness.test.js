// Wellness modes, focus blocks, reward breaks and the line deck, on a fake
// clock. The rules pinned here are the design: gaps BETWEEN studies are what
// a focus block judges, never the time inside one; a break pauses a block;
// losing one costs nothing; the reward stays private.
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

test('Easy: a nudge after 90 min of desk time; a break clears it', () => {
  const r = rig();
  r.run(89 * MIN);
  assert.ok(!r.w.isOpen());
  r.run(2 * MIN);
  assert.ok(r.w.isOpen() && r.w.state.card.mode === 'nudge');
  const v = r.w.cardView();
  assert.ok(v.title && v.body && v.art && v.buttons.length === 2);
  r.set({ idle: 3 * MIN });
  r.run(10000);
  assert.strictEqual(r.w.state.strainMs, 0);
  assert.strictEqual(r.w.cardView().mode, 'done');
});

test('Eyes: a 20-second look-far card every 20 minutes, small, and it goes by itself', () => {
  const r = rig({ mode: 'eyes' });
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

test('modes: copy, edit within range, export, import, delete', () => {
  const r = rig();
  const id = r.w.copyMode('focus');
  assert.ok(/^my\d+$/.test(id));
  assert.strictEqual(r.w.mode().id, id);
  assert.strictEqual(r.w.mode().name, 'My deep focus');
  r.w.saveMode({ id, name: 'Ninety', blockMin: 90, maxGapMin: 999, totalGapMin: 0, rewardMin: 15 });
  const m = r.w.mode();
  assert.strictEqual(m.blockMin, 90);
  assert.strictEqual(m.maxGapMin, 30, 'clamped');
  assert.strictEqual(m.totalGapMin, 0, '0 = no limit');
  const file = r.w.exportMode(id);
  assert.ok(!/Crossword|rewards|ownLines/.test(file));
  const imp = r.w.importMode(file);
  assert.ok(imp.ok && imp.name === 'Ninety 2');
  assert.ok(r.w.importMode('{"hello":1}').error);
  assert.strictEqual(r.w.saveMode({ id: 'easy', nudgeMin: 30 }).error.length > 0, true, 'built-ins are read-only');
  assert.ok(r.w.deleteMode(id));
  assert.strictEqual(r.w.mode().id, 'easy');
  assert.strictEqual(r.saved().custom.length, 1);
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
