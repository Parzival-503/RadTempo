// Money, the day's forecast, the filler countdown and the leak meter
// (src/engine/money.js, leak.js). Invented data only.
const test = require('node:test');
const assert = require('node:assert');

const MN = require('../src/engine/money');
const { createLeak, parseApps, GRACE_MS, BACK_MS } = require('../src/engine/leak');
const { defaults } = require('../src/engine/settings');

const near = (a, b, eps = 0.05) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const cfgWith = (o = {}) => Object.assign(defaults(), { hourlyRate: 150, taxRate: 40 }, o);

// stamp, date, day, hour, seconds, h:mm:ss, mod, n, exam, IVU, shift, extras, active, par
const row = (date, hm, ivu, exam = 'CT CHEST', sec = 600, act = '') => [`${date} ${hm}`, date, 'Mon', hm.split(':')[0], String(sec), '', 'CT', '1', exam, ivu.toFixed(2), '', '', String(act), '', '', ''];

// n worked days, each `ivu` spread over 4 studies, first opening at startH.
function history(n, ivu, startH = 12) {
  const out = [];
  for (let i = 1; i <= n; i++) {
    const d = `11/${String(i).padStart(2, '0')}/2026`;
    for (let k = 0; k < 4; k++) out.push(row(d, `${startH + 1 + k}:00`, ivu / 4, 'CT CHEST', 3600));
  }
  return out;
}

test('pay: whole credits past the base, priced per hour, with take-home', () => {
  const cfg = cfgWith();
  const p = MN.pay(80, cfg); // (80 - 60) / 7 = 2.86 -> 2 credits
  assert.strictEqual(p.credits, 2);
  assert.strictEqual(p.gross, 300);
  near(p.net, 180);
  assert.strictEqual(MN.pay(59, cfg).gross, 0);
  assert.strictEqual(MN.takeHome(100, cfgWith({ taxRate: 0 })), 100);
});

test('a study read faster is worth nothing extra: only the day total pays', () => {
  const cfg = cfgWith();
  // Same IVU, any number of studies or minutes: same money.
  assert.deepStrictEqual(MN.pay(74, cfg), MN.pay(74, cfg));
  assert.strictEqual(MN.pay(73.9, cfg).credits, 1);
  assert.strictEqual(MN.pay(74, cfg).credits, 2);
});

test('past days: first open, last sign, today and thin days left out', () => {
  const rows = [...history(3, 80), row('11/20/2026', '13:00', 5), row('11/20/2026', '14:00', 5)];
  const days = MN.pastDays(rows, '11/03/2026');
  assert.strictEqual(days.length, 2); // 11/03 is today; 11/20 has only 2 studies
  near(days[0].start, 12); // first sign 13:00 minus a 3600 s study
  near(days[0].end, 16);
  near(days[0].ivu, 80);
});

test('filler: usual IVU and engaged minutes from the log; table value as fallback', () => {
  const cfg = cfgWith();
  const rows = [row('11/01/2026', '13:00', 1.2, 'CT LUNG SCREENING LDCT', 400, 300), row('11/01/2026', '13:10', 1.4, 'CT CHEST LUNG CANCER SCREEN', 500, 420), row('11/01/2026', '14:00', 3, 'CT ABD PELVIS')];
  const f = MN.fillerStats(rows, cfg.fillerMatch, 9);
  near(f.ivu, 1.3);
  near(f.min, 6); // median of 300 and 420 engaged seconds
  assert.strictEqual(f.n, 2);
  const none = MN.fillerStats([], cfg.fillerMatch, 1.1);
  assert.strictEqual(none.ivu, 1.1);
  assert.strictEqual(none.min, null);
});

test('to reach: whole filler exams, rounded up, and their minutes', () => {
  const r = MN.toReach(70, 74.1, { ivu: 1.2, min: 6 });
  near(r.gap, 4.1);
  assert.strictEqual(r.n, 4); // 4.1 / 1.2 = 3.4 -> 4
  assert.strictEqual(r.min, 24);
  assert.deepStrictEqual(MN.toReach(80, 74, { ivu: 1.2, min: 6 }), { gap: 0, n: 0, min: 0 });
  assert.strictEqual(MN.toReach(70, 72, { ivu: 0, min: null }).n, null);
});

test('forecast: a usual day before the shift moves, today\'s own pace after', () => {
  const days = [70, 75, 80, 85, 90].map((ivu) => ({ ivu, start: 12, end: 19 }));
  const before = MN.forecast({ days, done: 0 });
  assert.strictEqual(before.basis, 'typical');
  assert.strictEqual(before.likely, 80);
  assert.strictEqual(before.low, 75);
  assert.strictEqual(before.high, 85);
  const mid = MN.forecast({ days, done: 40, projected: 100 });
  assert.strictEqual(mid.basis, 'pace');
  assert.strictEqual(mid.likely, 100);
  assert.ok(mid.low < 100 && mid.high > 100 && mid.low >= 40);
  // The range shrinks as the day fills in.
  const late = MN.forecast({ days, done: 90, projected: 100 });
  assert.ok(late.high - late.low < mid.high - mid.low);
  // Too little history and no projection: no number at all.
  assert.strictEqual(MN.forecast({ days: days.slice(0, 3), done: 0 }), null);
  // Never below what is already done.
  assert.strictEqual(MN.forecast({ days, done: 95 }).likely, 95);
});

test('early start: minutes against the usual start, and the IVU they are worth', () => {
  const days = [12, 12, 12.25, 12, 11.75].map((start) => ({ ivu: 70, start, end: start + 7 }));
  const e = MN.earlyStart(11.7, days, 10);
  assert.strictEqual(e.min, 18);
  near(e.ivu, 3);
  assert.strictEqual(MN.earlyStart(12.5, days, 10).min, -30);
  assert.strictEqual(MN.earlyStart(12, days.slice(0, 2), 10), null);
  // Hours apart is a different shift, not a late start.
  assert.strictEqual(MN.earlyStart(18, days, 10), null);
});

test('next step: the gap, the filler count, and one credit in dollars', () => {
  const cfg = cfgWith();
  const st = MN.nextStep(72, cfg, { ivu: 1.2, min: 6 });
  assert.strictEqual(st.next, 74);
  near(st.gap, 2);
  assert.strictEqual(st.n, 2);
  assert.strictEqual(st.gross, 150);
  near(st.net, 90);
  // Below the base the next step is the first one that pays: base + one step.
  assert.strictEqual(MN.nextStep(50, cfg, null).next, 67);
  assert.strictEqual(MN.nextStep(50, cfg, null).gross, 150);
  assert.strictEqual(MN.nextStep(60, cfg, null).next, 67);
});

test('end-of-shift push: only in the last hour or just after, only when reachable', () => {
  const cfg = cfgWith();
  const filler = { ivu: 1.2, min: 6 };
  // 2 IVU to the next step, 2 lung screenings, 12 min, 40 min left: say it.
  const p = MN.pushNow({ done: 72, cfg, filler, hoursLeft: 40 / 60, after: null });
  assert.ok(p);
  assert.strictEqual(p.when, 'last-hour');
  assert.strictEqual(p.min, 12);
  // Three hours left: too early to push.
  assert.strictEqual(MN.pushNow({ done: 72, cfg, filler, hoursLeft: 3, after: null }), null);
  // Just after the end: within 45 min of work, yes; 6 screenings at 9 min, no.
  assert.ok(MN.pushNow({ done: 72, cfg, filler, hoursLeft: null, after: 0.2 }));
  assert.strictEqual(MN.pushNow({ done: 67.1, cfg, filler: { ivu: 1.2, min: 9 }, hoursLeft: null, after: 0.2 }), null);
  // Two hours after the shift: leave it.
  assert.strictEqual(MN.pushNow({ done: 72, cfg, filler, hoursLeft: null, after: 2 }), null);
  // No filler data: today's rate decides the minutes.
  const r = MN.pushNow({ done: 72, cfg, filler: { ivu: 0, min: null }, hoursLeft: 0.5, after: null, ratePerHour: 10 });
  assert.strictEqual(Math.round(r.min), 12);
});

test('usd formats whole dollars', () => {
  assert.strictEqual(MN.usd(1240.4), '$1,240');
  assert.strictEqual(MN.usd(-38.6), '-$39');
});

// ---------------------------------------------------------------- leak

function leakRig(o = {}) {
  let t = 0;
  let idle = 0;
  let shift = true;
  const ended = [];
  const cfg = cfgWith({ hourlyRate: 120, ...o });
  const lk = createLeak({ now: () => t, idleMs: () => idle, inShift: () => shift, cfg, today: () => '11/03/2026', onEnd: (min, exe) => ended.push([min, exe]) });
  const run = (exe, sec) => {
    for (let i = 0; i < sec; i++) {
      t += 1000;
      lk.tick(exe);
    }
  };
  return { lk, run, ended, setIdle: (v) => (idle = v), setShift: (v) => (shift = v), cfg };
}

test('leak: a quick look is free; past a minute the whole stretch counts and is priced', () => {
  const r = leakRig();
  r.lk.tick('Code.exe');
  r.run('Code.exe', 50);
  assert.strictEqual(r.lk.view().on, false);
  r.run('Code.exe', 20);
  const v = r.lk.view();
  assert.strictEqual(v.on, true);
  assert.strictEqual(v.app, 'Code');
  assert.strictEqual(v.sec, 70);
  near(v.dollars, (70 / 3600) * 120, 0.01);
});

test('leak: a glance back at work does not reset it; 20 s back ends it and logs it', () => {
  const r = leakRig();
  r.lk.tick('Code.exe');
  r.run('Code.exe', 90);
  r.run('Nuance.PowerScribe360.exe', 10);
  assert.strictEqual(r.ended.length, 0);
  r.run('Code.exe', 30);
  assert.strictEqual(r.lk.view().sec, 120);
  r.run('Nuance.PowerScribe360.exe', BACK_MS / 1000);
  assert.strictEqual(r.ended.length, 1);
  near(r.ended[0][0], 2, 0.01);
  assert.strictEqual(r.lk.view().on, false);
  near(r.lk.view().todayMin, 2, 0.01);
});

test('leak: a short look is never logged', () => {
  const r = leakRig();
  r.lk.tick('cmd.exe');
  r.run('cmd.exe', 30);
  r.run('explorer.exe', 30);
  assert.strictEqual(r.ended.length, 0);
  assert.strictEqual(r.lk.view().todayMin, 0);
});

test('leak: only at the keyboard, only in the shift, only listed programs', () => {
  const r = leakRig();
  r.setIdle(90 * 1000); // dictating, hands off
  r.lk.tick('Code.exe');
  r.run('Code.exe', 120);
  assert.strictEqual(r.lk.view().on, false);
  r.setIdle(0);
  r.setShift(false); // own time after the shift
  r.run('Code.exe', 120);
  assert.strictEqual(r.lk.view().on, false);
  r.setShift(true);
  r.run('chrome.exe', 120); // browsers are work by default
  assert.strictEqual(r.lk.view().on, false);
  r.cfg.leakApps = 'chrome.exe'; // the list is read live
  r.run('chrome.exe', 70);
  assert.strictEqual(r.lk.view().on, true);
  r.cfg.leakOn = false;
  r.run('chrome.exe', 30);
  assert.strictEqual(r.lk.view().on, false);
});

test('leak: "this is work" pauses it for 30 minutes and drops the stretch', () => {
  const r = leakRig();
  r.lk.tick('Code.exe');
  r.run('Code.exe', 90);
  r.lk.excuse();
  assert.strictEqual(r.lk.view().on, false);
  assert.strictEqual(r.lk.view().excused, 30);
  r.run('Code.exe', 29 * 60);
  assert.strictEqual(r.lk.view().on, false);
  assert.strictEqual(r.ended.length, 0);
  r.run('Code.exe', 2 * 60);
  assert.strictEqual(r.lk.view().on, true);
});

test('leak: a sleeping PC adds at most a few seconds', () => {
  let t = 0;
  const lk = createLeak({ now: () => t, cfg: cfgWith(), today: () => 'd' });
  lk.tick('Code.exe');
  t += 3 * 3600 * 1000;
  lk.tick('Code.exe');
  assert.ok(lk.view().sec <= 5);
});

test('leak: minutes logged earlier today come back after a restart', () => {
  const r = leakRig();
  r.lk.seed('11/03/2026', 12.5);
  r.lk.tick('x');
  near(r.lk.view().todayMin, 12.5, 0.01);
});

test('leak app list: any separator, any case', () => {
  assert.deepStrictEqual(parseApps('Code.exe | CMD.exe;pwsh.exe'), ['code.exe', 'cmd.exe', 'pwsh.exe']);
  assert.ok(parseApps(undefined).includes('code.exe'));
  assert.ok(!parseApps(undefined).some((x) => /chrome|edge|firefox|powerscribe/i.test(x)));
});
