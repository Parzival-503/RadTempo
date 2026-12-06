// Goal pace through the shift (src/engine/pace.js). Invented data only.
const test = require('node:test');
const assert = require('node:assert');

const P = require('../src/engine/pace');
const { createShifts } = require('../src/engine/shifts');
const { defaults } = require('../src/engine/settings');

const near = (a, b, eps = 0.05) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

// A log row: stamp, date, ..., IVU in column 9.
const row = (date, hm, ivu) => [`${date} ${hm}`, date, 'Mon', hm.split(':')[0].padStart(2, '0'), '300', '0:05:00', 'CT', '1', 'CT CHEST', ivu.toFixed(2), 'BODY 12p-7p', '', '280', '', '', ''];

function shiftsFor(map) {
  const sh = createShifts(defaults());
  sh.loadCache(Object.entries(map).map(([d, v]) => `${d},${v}`));
  return sh;
}

test('a 12-to-7 shift: the goal spread evenly over its 7 hours', () => {
  const sh = shiftsFor({ '12/7/2026': 'BODY 12p-7p' });
  const wins = P.workWindows(sh.dayPlan('12/7/2026'));
  assert.deepEqual(wins, [{ s: 12, e: 19 }]);
  // 3:30 PM, 110 goal: half the shift gone -> the line is at 55.
  const pc = P.pace({ wins, t: 15.5, goal: 110, done: 48.2, mode: 'even' });
  assert.equal(pc.phase, 'during');
  assert.equal(pc.line, 'even');
  near(pc.expected, 55);
  near(pc.diff, -6.8);
  assert.equal(pc.state, 'behind');
  near(pc.evenRate, 110 / 7);
  near(pc.diffMin, (-6.8 / (110 / 7)) * 60, 0.5); // ~26 minutes of work
  near(pc.needPerHour, (110 - 48.2) / 3.5);
  near(pc.ratePerHour, 48.2 / 3.5);
  near(pc.projected, 96.4);
  assert.equal(pc.start, '12 PM');
  assert.equal(pc.end, '7 PM');
  assert.equal(pc.now, '3:30 PM');
  // Hourly checkpoints 1 PM ... 7 PM, the next one flagged.
  assert.deepEqual(pc.checkpoints.map((c) => c.at), ['1 PM', '2 PM', '3 PM', '4 PM', '5 PM', '6 PM', '7 PM']);
  near(pc.checkpoints[0].want, 110 / 7);
  assert.equal(pc.checkpoints.find((c) => c.now).at, '4 PM');
});

test('ahead, on the line, before and after the shift', () => {
  const wins = [{ s: 12, e: 19 }];
  assert.equal(P.pace({ wins, t: 15.5, goal: 110, done: 62, mode: 'even' }).state, 'ahead');
  assert.equal(P.pace({ wins, t: 15.5, goal: 110, done: 55.5, mode: 'even' }).state, 'on'); // within 2%
  const pre = P.pace({ wins, t: 10, goal: 110, done: 0, mode: 'even' });
  assert.equal(pre.phase, 'before');
  assert.equal(pre.expected, 0);
  near(pre.needPerHour, 110 / 7);
  const post = P.pace({ wins, t: 20, goal: 110, done: 104, mode: 'even' });
  assert.equal(post.phase, 'after');
  assert.equal(post.expected, 110);
  assert.equal(post.needPerHour, null);
  assert.equal(P.pace({ wins, t: 15, goal: 0, done: 5 }), null, 'no goal, no pace');
  assert.equal(P.pace({ wins: [], t: 15, goal: 110, done: 5 }), null, 'no shift times, no pace');
});

test('goal met: the line moves to the next rung', () => {
  const pc = P.pace({ wins: [{ s: 12, e: 19 }], t: 18, goal: 74, target: 81, done: 76, mode: 'even' });
  assert.equal(pc.goalMet, true);
  assert.equal(pc.target, 81);
  near(pc.expected, (81 * 6) / 7);
  near(pc.needPerHour, 5);
});

test('two blocks with a gap: the gap is not shift time', () => {
  const sh = shiftsFor({ '12/7/2026': 'BODY 8a-12p / NEURO 1p-5p / POC' });
  const wins = P.workWindows(sh.dayPlan('12/7/2026'));
  assert.deepEqual(wins, [{ s: 8, e: 12 }, { s: 13, e: 17 }]);
  assert.equal(P.totalHours(wins), 8);
  assert.equal(P.workedHours(wins, 12.5), 4); // lunch gap: still 4 hours in
  near(P.pace({ wins, t: 12.5, goal: 80, done: 40, mode: 'even' }).expected, 40);
  // Overlapping blocks merge.
  assert.deepEqual(P.workWindows({ prims: [{ s: 12, e: 19, win: true }, { s: 12, e: 16, win: true }, { s: 0, e: 24, win: false }] }), [{ s: 12, e: 19 }]);
});

test('past checkpoints: what you had at each hour, scaled by a PowerScribe correction', () => {
  const wins = [{ s: 12, e: 19 }];
  const signs = [
    { h: 12.5, ivu: 10 },
    { h: 13.75, ivu: 10 },
    { h: 14.5, ivu: 10 },
  ];
  // Logged 30, the calibrated tally says 33: past hours scale by 1.1.
  const pc = P.pace({ wins, t: 14.75, goal: 70, done: 33, signs, mode: 'even' });
  const [one, two] = pc.checkpoints;
  near(one.had, 11);
  assert.equal(one.hit, true); // line 10 at 1 PM
  near(two.had, 22);
  assert.equal(two.hit, true); // line 20 at 2 PM
  assert.equal(pc.checkpoints[2].had, null); // 3 PM not here yet
  assert.equal(pc.checkpoints[2].now, true);
});

test('my rhythm: learned from past shifts, needs 5 days, bends the line', () => {
  const dates = ['11/2/2026', '11/3/2026', '11/4/2026', '11/5/2026', '11/6/2026'];
  const map = {};
  for (const d of dates) map[d] = 'BODY 12p-7p';
  const sh = shiftsFor(map);
  // Every past day: slow first half (20 IVU by 3:30), fast second half (60 more).
  const rows = [];
  for (const d of dates) {
    rows.push(row(d, '13:00', 10), row(d, '15:00', 10), row(d, '16:00', 20), row(d, '17:00', 20), row(d, '18:30', 20));
  }
  const four = P.rhythmCurve(rows.filter((r) => r[1] !== '11/6/2026'), sh, '12/7/2026');
  assert.equal(four, null, 'four days are not enough');
  const r = P.rhythmCurve(rows, sh, '12/7/2026');
  assert.equal(r.days, 5);
  assert.equal(r.curve.length, P.GRID + 1);
  assert.equal(r.curve[P.GRID], 1);
  near(P.lineAt(r.curve, 0.5), 0.25); // 20 of 80 by half way
  // Today at 3:30 PM with 40 IVU: behind an even line, ahead of this reader's own rhythm.
  const wins = [{ s: 12, e: 19 }];
  const even = P.pace({ wins, t: 15.5, goal: 100, done: 40, rhythm: r, mode: 'even' });
  const mine = P.pace({ wins, t: 15.5, goal: 100, done: 40, rhythm: r, mode: 'rhythm' });
  assert.equal(even.state, 'behind');
  assert.equal(mine.line, 'rhythm');
  assert.equal(mine.state, 'ahead');
  near(mine.expected, 25);
  near(mine.evenExpected, 50);
  near(mine.projected, 160);
  // Asking for the rhythm without one falls back to even.
  assert.equal(P.pace({ wins, t: 15.5, goal: 100, done: 40, rhythm: null, mode: 'rhythm' }).line, 'even');
});

test('long shifts thin the checkpoints to every second hour, keeping the end', () => {
  const cps = P.checkpoints([{ s: 7, e: 19 }]);
  assert.ok(cps.length <= 9);
  assert.equal(cps[cps.length - 1], 19);
  assert.equal(P.clock(12), '12 PM');
  assert.equal(P.clock(0.5), '12:30 AM');
  assert.equal(P.clock(19.25), '7:15 PM');
});
