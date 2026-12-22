// What the day is worth, and what the next step is worth.
//
// Pay is in credits: one paid hour for every `goalStep` IVU above
// `goalBase` (analytics.goalCredits). So a dollar figure here is always an
// hour of credit, or an hour of time: never a single study. A study read
// faster is worth nothing extra, which is the line this app keeps.
//
// Pure functions over the log rows (see core.logStudy for the columns).

const { num, median, parseMdy } = require('./util');
const { goalCredits, nextRung } = require('./analytics');

const MIN_DAY_STUDIES = 3; // fewer than this is not a worked day
const MIN_DAYS = 5; // a forecast or a usual start needs this many days
const LOOKBACK = 60; // most recent worked days used

// Credits and dollars for a day's IVU. tax is a percent (0 = no take-home line).
function pay(ivu, cfg) {
  const credits = goalCredits(ivu, cfg.goalBase, cfg.goalStep);
  const gross = credits * (cfg.hourlyRate || 0);
  return { credits, gross, net: takeHome(gross, cfg) };
}

function takeHome(gross, cfg) {
  const t = Math.max(0, Math.min(90, Number(cfg.taxRate) || 0));
  return gross * (1 - t / 100);
}

// One credit in dollars: what every step is worth.
const stepDollars = (cfg) => cfg.hourlyRate || 0;

// Sign hour of a row ("M/d/yyyy H:mm" in column 0, else the hour column).
function signHour(p) {
  const m = String(p[0] || '').trim().match(/\s(\d{1,2}):(\d{2})$/);
  if (m) return +m[1] + +m[2] / 60;
  return num(p[3]) + 0.5;
}

// Past worked days, most recent first: IVU, when the first study opened and
// when the last was signed (decimal hours; past midnight is unwrapped).
function pastDays(rows, today, lookback = LOOKBACK) {
  const by = new Map();
  for (const p of rows) {
    if (!p || p.length < 10) continue;
    const d = (p[1] || '').trim();
    if (!d || d === today) continue;
    const h = signHour(p);
    const open = h - num(p[4]) / 3600;
    let x = by.get(d);
    if (!x) by.set(d, (x = { date: d, n: 0, ivu: 0, start: open, end: h }));
    x.n++;
    x.ivu += num(p[9]);
    if (open < x.start) x.start = open;
    if (h > x.end) x.end = h;
  }
  const out = [...by.values()].filter((x) => x.n >= MIN_DAY_STUDIES && x.ivu > 0);
  const t = (x) => {
    const dt = parseMdy(x.date);
    return dt ? dt.getTime() : 0;
  };
  out.sort((a, b) => t(b) - t(a));
  return out.slice(0, lookback);
}

function quantile(values, q) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const i = (v.length - 1) * q;
  const lo = Math.floor(i);
  return v[lo] + (v[Math.min(v.length - 1, lo + 1)] - v[lo]) * (i - lo);
}

// The filler exam (lung screening by default): its usual IVU and the usual
// engaged minutes it takes, from this reader's own log. `fallbackIvu` is the
// IVU table's value for someone who has never read one.
function fillerStats(rows, match, fallbackIvu = 0) {
  let re;
  try {
    re = new RegExp(match, 'i');
  } catch (_) {
    re = null;
  }
  const ivus = [];
  const secs = [];
  if (re)
    for (const p of rows) {
      if (!p || p.length < 10 || !re.test(p[8] || '')) continue;
      const iv = num(p[9]);
      if (iv > 0) ivus.push(iv);
      const act = num(p[12]);
      const s = act > 0 ? act : num(p[4]);
      if (s > 0) secs.push(s);
    }
  const ivu = ivus.length ? median(ivus) : Number(fallbackIvu) || 0;
  return { ivu, min: secs.length ? median(secs) / 60 : null, n: ivus.length };
}

// What it takes to get from `done` to `target`: the gap, that many filler
// exams, and the minutes they usually take.
function toReach(done, target, filler) {
  const gap = Math.max(0, target - done);
  if (!(gap > 0)) return { gap: 0, n: 0, min: 0 };
  const n = filler && filler.ivu > 0 ? Math.ceil(gap / filler.ivu - 1e-9) : null;
  const min = n != null && filler.min != null ? n * filler.min : null;
  return { gap, n, min };
}

// Where the day is likely to end. Before the shift has gone a little way it
// is your usual day; after that it is today's own projection. The range is
// how much your days vary, shrinking as the day fills in.
// -> { likely, low, high, basis: 'typical'|'pace', days } or null
function forecast({ days, done = 0, projected = null }) {
  const ivus = days.map((d) => d.ivu);
  const med = ivus.length >= MIN_DAYS ? median(ivus) : null;
  const q1 = med != null ? quantile(ivus, 0.25) : null;
  const q3 = med != null ? quantile(ivus, 0.75) : null;
  if (projected != null && projected > 0) {
    const likely = Math.max(done, projected);
    const rest = likely - done;
    const lo = med ? q1 / med : 0.9;
    const hi = med ? q3 / med : 1.1;
    return { likely, low: done + rest * lo, high: done + rest * hi, basis: 'pace', days: ivus.length };
  }
  if (med == null) return null;
  return { likely: Math.max(done, med), low: Math.max(done, q1), high: Math.max(done, q3), basis: 'typical', days: ivus.length };
}

// Usual start: the median hour the first study opened, over the past days.
function usualStart(days) {
  if (days.length < MIN_DAYS) return null;
  return median(days.map((d) => d.start));
}

// Typical IVU an hour across a whole day (first open to last sign). Used only
// to put an IVU figure on minutes gained or lost at the edges of the day.
function dayRate(days) {
  const r = days.map((d) => (d.end - d.start > 0.5 ? d.ivu / (d.end - d.start) : null)).filter((x) => x != null);
  return r.length >= MIN_DAYS ? median(r) : null;
}

// Today's start against the usual: positive minutes = earlier than usual.
function earlyStart(todayStart, days, rate) {
  const usual = usualStart(days);
  if (usual == null || todayStart == null) return null;
  const min = Math.round((usual - todayStart) * 60);
  // Hours apart is a different kind of shift, not an early or late start.
  if (Math.abs(min) > 120) return null;
  const r = rate != null ? rate : dayRate(days);
  return { min, usual, ivu: r != null ? (Math.max(0, min) / 60) * r : null };
}

// The next step up from `done`: how far, what it pays, how long it takes.
function nextStep(done, cfg, filler) {
  // The next rung that PAYS: below the base that is base + one step.
  const have = goalCredits(done, cfg.goalBase, cfg.goalStep);
  let next = nextRung(done, cfg.goalBase, cfg.goalStep);
  for (let i = 0; i < 3 && goalCredits(next, cfg.goalBase, cfg.goalStep) <= have; i++) next = nextRung(next, cfg.goalBase, cfg.goalStep);
  const reach = toReach(done, next, filler);
  const credits = goalCredits(next, cfg.goalBase, cfg.goalStep) - goalCredits(done, cfg.goalBase, cfg.goalStep);
  const gross = credits * stepDollars(cfg);
  return { next, ...reach, credits, gross, net: takeHome(gross, cfg) };
}

// Minutes of work it would take, from the filler count or from today's rate.
function minutesFor(reach, ratePerHour) {
  if (reach.min != null) return reach.min;
  if (ratePerHour > 0) return (reach.gap / ratePerHour) * 60;
  return null;
}

// The end-of-shift push: in the last hour of the shift, or up to 90 min
// after it, when the next step is close enough to reach. One per step a day.
// -> the step, or null when there is nothing worth saying.
function pushNow({ done, cfg, filler, hoursLeft, after, ratePerHour }) {
  if (!(cfg.goalStep > 0)) return null;
  const step = nextStep(done, cfg, filler);
  const min = minutesFor(step, ratePerHour);
  if (min == null) return null;
  const inLastHour = hoursLeft != null && hoursLeft > 0 && hoursLeft <= 1;
  const justAfter = after != null && after >= 0 && after <= 1.5;
  if (!inLastHour && !justAfter) return null;
  const room = inLastHour ? hoursLeft * 60 + 30 : 45;
  if (min > room) return null;
  return { ...step, min, when: inLastHour ? 'last-hour' : 'after' };
}

// A minute off the worklist, priced at the hourly rate (time, not studies).
const perMinute = (cfg) => (cfg.hourlyRate || 0) / 60;

// "$1,240"
function usd(x) {
  const v = Math.round(Number(x) || 0);
  return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US');
}

module.exports = { pay, takeHome, stepDollars, pastDays, quantile, fillerStats, toReach, forecast, usualStart, dayRate, earlyStart, nextStep, minutesFor, pushNow, perMinute, usd, MIN_DAYS };
