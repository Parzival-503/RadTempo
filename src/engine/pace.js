// Goal pace through the shift: where today's IVU should be by now if the
// day's goal is spread over the hours of today's reading blocks, and how far
// ahead or behind the actual tally is.
//
// Two lines to measure against:
//  - even: the goal spread evenly over the shift's hours;
//  - rhythm: the goal spread the way this reader's own past days filled up
//    (slow first hour, a lunch dip...), learned from the log. Needs
//    RHYTHM_MIN_DAYS worked days with shift times, else the even line is used.
//
// Pure functions; times are decimal hours of today (13.5 = 1:30 PM).

const { num } = require('./util');

const GRID = 20; // the rhythm curve is sampled every 5% of the shift
const RHYTHM_MIN_DAYS = 5;
const RHYTHM_MIN_STUDIES = 5;
const PROJECT_AFTER = 0.15; // no end-of-shift projection before 15% of it

// The day's reading time: every primary block that carries times, merged.
// -> [{s, e}] sorted, or [] when the schedule gives no times.
function workWindows(plan) {
  if (!plan) return [];
  const w = plan.prims
    .filter((p) => p.win && p.e > p.s)
    .map((p) => ({ s: p.s, e: p.e }))
    .sort((a, b) => a.s - b.s);
  const out = [];
  for (const x of w) {
    const last = out[out.length - 1];
    if (last && x.s <= last.e) last.e = Math.max(last.e, x.e);
    else out.push({ ...x });
  }
  return out;
}

const totalHours = (wins) => wins.reduce((a, w) => a + (w.e - w.s), 0);

// Hours of the shift already behind us at hour t (gaps between blocks don't count).
function workedHours(wins, t) {
  let h = 0;
  for (const w of wins) if (t > w.s) h += Math.min(t, w.e) - w.s;
  return h;
}

// The clock hour at which `h` hours of the shift have gone by.
function clockAt(wins, h) {
  let left = h;
  for (const w of wins) {
    const len = w.e - w.s;
    if (left <= len + 1e-9) return w.s + left;
    left -= len;
  }
  return wins.length ? wins[wins.length - 1].e : 0;
}

// Sign time of a log row in decimal hours ("M/d/yyyy H:mm" in column 0,
// else the hour column).
function signHour(p) {
  const m = String(p[0] || '').trim().match(/\s(\d{1,2}):(\d{2})$/);
  if (m) return +m[1] + +m[2] / 60;
  return num(p[3]) + 0.5;
}

// Fraction of the line reached at fraction f of the shift.
function lineAt(curve, f) {
  const x = Math.max(0, Math.min(1, f));
  if (!curve) return x;
  const i = Math.min(GRID - 1, Math.floor(x * GRID));
  const t = x * GRID - i;
  return curve[i] + (curve[i + 1] - curve[i]) * t;
}

// The reader's own rhythm: for each past worked day with shift times, the
// share of that day's IVU signed by each 5% of the shift, averaged.
// -> { curve: number[GRID+1], days } or null.
function rhythmCurve(rows, shifts, today) {
  const byDate = new Map();
  for (const p of rows) {
    if (p.length < 10) continue;
    const d = (p[1] || '').trim();
    if (!d || d === today) continue;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d).push(p);
  }
  const sum = new Array(GRID + 1).fill(0);
  let days = 0;
  for (const [d, list] of byDate) {
    if (list.length < RHYTHM_MIN_STUDIES) continue;
    const wins = workWindows(shifts.dayPlan(d));
    const tot = totalHours(wins);
    if (!(tot > 0)) continue;
    let dayIvu = 0;
    const pts = [];
    for (const p of list) {
      const iv = num(p[9]);
      if (!(iv > 0)) continue;
      dayIvu += iv;
      pts.push({ f: workedHours(wins, signHour(p)) / tot, iv });
    }
    if (!(dayIvu > 0)) continue;
    for (let k = 0; k <= GRID; k++) {
      const at = k / GRID;
      let c = 0;
      for (const x of pts) if (x.f <= at + 1e-9) c += x.iv;
      sum[k] += c / dayIvu;
    }
    days++;
  }
  if (days < RHYTHM_MIN_DAYS) return null;
  const curve = sum.map((v) => v / days);
  curve[GRID] = 1;
  for (let k = 1; k <= GRID; k++) curve[k] = Math.max(curve[k], curve[k - 1]);
  return { curve, days };
}

// "1 PM", "12:30 PM"
function clock(h) {
  let hh = Math.floor(h + 1e-9);
  let mm = Math.round((h - hh) * 60);
  if (mm === 60) {
    hh++;
    mm = 0;
  }
  hh %= 24;
  const ap = hh >= 12 ? 'PM' : 'AM';
  const h12 = hh % 12 || 12;
  return mm ? `${h12}:${String(mm).padStart(2, '0')} ${ap}` : `${h12} ${ap}`;
}

// Checkpoints: every clock hour inside the shift, plus its end. More than 9
// and they thin to every second hour (the end always stays).
function checkpoints(wins) {
  const out = [];
  for (const w of wins) {
    for (let h = Math.floor(w.s) + 1; h < w.e - 1e-9; h++) out.push(h);
    out.push(w.e);
  }
  if (out.length <= 9) return out;
  const last = out[out.length - 1];
  const thin = out.filter((_, i) => i % 2 === 1 && i < out.length - 1);
  thin.push(last);
  return thin;
}

// Everything the breakdown shows about pace. `signs` is today's logged
// studies as [{h, ivu}]; `done` is today's tally as the widget shows it
// (calibration included). `target` is what to pace against: the goal, or the
// next rung once the goal is met. -> null when there is no goal or no shift times.
function pace({ wins, t, goal, target, done, signs = [], rhythm = null, mode = 'even' }) {
  if (!(goal > 0) || !wins || !wins.length) return null;
  const tot = totalHours(wins);
  if (!(tot > 0)) return null;
  const tgt = target > 0 ? target : goal;
  const useRhythm = mode === 'rhythm' && rhythm && rhythm.curve;
  const curve = useRhythm ? rhythm.curve : null;
  const worked = workedHours(wins, t);
  const f = worked / tot;
  const phase = t < wins[0].s ? 'before' : t >= wins[wins.length - 1].e ? 'after' : 'during';
  const expected = tgt * lineAt(curve, f);
  const evenExpected = tgt * Math.max(0, Math.min(1, f));
  const diff = done - expected;
  const evenRate = tgt / tot; // IVU an hour on an even line
  const tol = Math.max(0.5, tgt * 0.02);
  const state = diff > tol ? 'ahead' : diff < -tol ? 'behind' : 'on';
  const hoursLeft = Math.max(0, tot - worked);
  const remaining = Math.max(0, tgt - done);
  // Logged tally vs the calibrated one: past checkpoints scale by the same
  // ratio, so a PowerScribe correction doesn't make the morning look worse.
  const logged = signs.reduce((a, x) => a + x.ivu, 0);
  const scale = logged > 0 && done > 0 ? done / logged : 1;
  const cps = checkpoints(wins).map((h) => {
    const want = tgt * lineAt(curve, workedHours(wins, h) / tot);
    const past = h <= t + 1e-9;
    let had = null;
    if (past) had = signs.reduce((a, x) => a + (x.h <= h + 1e-9 ? x.ivu : 0), 0) * scale;
    return { h, at: clock(h), want, had, hit: past ? had + 1e-9 >= want - tol : null, now: false };
  });
  const nextCp = cps.find((c) => c.h > t + 1e-9);
  if (nextCp) nextCp.now = true;
  let projected = null;
  if (phase === 'during' && f >= PROJECT_AFTER) {
    const share = lineAt(curve, f);
    if (share > 0) projected = done / share;
  }
  return {
    goal,
    target: tgt,
    goalMet: done >= goal,
    line: useRhythm ? 'rhythm' : 'even',
    rhythmDays: rhythm ? rhythm.days : 0,
    start: clock(wins[0].s),
    end: clock(wins[wins.length - 1].e),
    hoursTotal: tot,
    hoursLeft,
    frac: Math.max(0, Math.min(1, f)),
    phase,
    now: clock(t),
    expected,
    evenExpected,
    diff,
    diffMin: evenRate > 0 ? (diff / evenRate) * 60 : 0,
    state,
    evenRate,
    remaining,
    needPerHour: hoursLeft > 0.05 && remaining > 0 ? remaining / hoursLeft : null,
    ratePerHour: worked >= 0.5 ? done / worked : null,
    projected,
    checkpoints: cps,
  };
}

module.exports = { workWindows, workedHours, totalHours, clockAt, signHour, lineAt, rhythmCurve, checkpoints, clock, pace, GRID, RHYTHM_MIN_DAYS };
