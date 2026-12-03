// Wellness preferences: the modes, the private rewards list and what the card
// says. Kept as RadTempo_Wellness.json in the data folder, so a person's
// setup follows their history to every workstation that shares it.
//
// A mode is a handful of numbers. The four built in can't be edited; "Copy to
// make it mine" turns any of them into a person's own, which can be exported
// to a .rtmode file and imported on a colleague's PC.

const { LINES, EYES_MICRO } = require('./wellness-lines');

// What every number means, its range, and how it reads in Settings.
const MODE_FIELDS = [
  { key: 'nudgeMin', label: 'Nudge to take a break after', unit: 'min at the desk', min: 20, max: 240, zero: 'never' },
  { key: 'eyesMin', label: '"Look far" reminder every', unit: 'min at the desk', min: 10, max: 90, zero: 'never' },
  { key: 'eyesSec', label: 'Look far for', unit: 'seconds', min: 10, max: 60 },
  { key: 'blockMin', label: 'Focus block length', unit: 'min', min: 20, max: 240, zero: 'no focus blocks' },
  { key: 'maxGapMin', label: 'Longest gap between studies', unit: 'min', min: 1, max: 30, focus: true },
  { key: 'totalGapMin', label: 'Gaps allowed in a block, in all', unit: 'min', min: 1, max: 120, zero: 'no limit', focus: true },
  { key: 'pauseMin', label: 'A break up to this long pauses the block', unit: 'min', min: 1, max: 90, zero: 'breaks end the block', focus: true },
  { key: 'rewardMin', label: 'Reward break', unit: 'min', min: 1, max: 60, focus: true },
];

const BASE = { nudgeMin: 90, eyesMin: 0, eyesSec: 20, blockMin: 0, maxGapMin: 5, totalGapMin: 15, pauseMin: 30, rewardMin: 10 };

// The built-in modes. Easy follows the 60 / 90 minute choice in the menu.
function presets(cfg) {
  return [
    { id: 'easy', name: 'Easy', builtin: true, ...BASE, nudgeMin: cfg && cfg.wellnessMinutes === 60 ? 60 : 90,
      blurb: 'A nudge after a long stretch at the desk. Nothing else.' },
    { id: 'eyes', name: 'Eyes', builtin: true, ...BASE, nudgeMin: 60, eyesMin: 20, eyesSec: 20,
      blurb: 'A 20-second "look far" every 20 minutes, and a real break every hour.' },
    { id: 'focus', name: 'Deep focus', builtin: true, ...BASE, blockMin: 120,
      blurb: 'Hold a 2-hour block with short gaps between studies and earn a reward break. Nudges stay quiet during a block.' },
    { id: 'off', name: 'Off', builtin: true, ...BASE, nudgeMin: 0,
      blurb: 'No reminders at all. Strain is still measured.' },
  ];
}

const TONES = [
  { id: 'fun', name: 'Funny', blurb: 'Radiology and desk humour, with real stretches' },
  { id: 'calm', name: 'Calm', blurb: 'Quiet, gentle wording' },
  { id: 'tip', name: 'Just the tip', blurb: 'Plain instructions, nothing else' },
];

function defaultsPrefs() {
  return {
    v: 1,
    mode: 'easy',
    custom: [],
    rewards: [],
    showLabel: false,
    chime: true,
    tone: 'fun',
    ownLines: [],
    ready: { date: '', n: 0 },
    deck: {},
  };
}

const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.max(lo, Math.min(hi, n));
};
const cleanText = (s, max) =>
  String(s == null ? '' : s)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f]/g, '')
    .trim()
    .slice(0, max);

// One mode's numbers, each forced into its range. 0 is allowed where the
// field has a "zero" meaning (never / off / no limit).
function cleanMode(m, fallbackName = 'My mode') {
  const out = { id: '', name: cleanText(m && m.name, 40) || fallbackName };
  for (const f of MODE_FIELDS) {
    const v = m ? Number(m[f.key]) : NaN;
    if (f.zero && (v === 0 || (m && m[f.key] === 0))) out[f.key] = 0;
    else out[f.key] = clampInt(Number.isFinite(v) ? v : BASE[f.key], f.min, f.max, BASE[f.key]);
  }
  if (m && typeof m.id === 'string' && /^my[a-z0-9]{1,12}$/.test(m.id)) out.id = m.id;
  return out;
}

function cleanReward(r) {
  return { label: cleanText(r && r.label, 40), min: clampInt(r && r.min, 1, 60, 10) };
}

// Own lines are typed one per line, "Title | sentence" or just a sentence.
function parseOwnLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 200)
    .map((l) => {
      const i = l.indexOf('|');
      const title = cleanText(i >= 0 ? l.slice(0, i) : 'Take a moment', 60);
      const body = cleanText(i >= 0 ? l.slice(i + 1) : l, 200);
      return { title: title || 'Take a moment', body };
    })
    .filter((x) => x.body);
}
const ownLinesText = (list) => (list || []).map((x) => (x.title && x.title !== 'Take a moment' ? `${x.title} | ${x.body}` : x.body)).join('\n');

function normalize(raw) {
  const d = defaultsPrefs();
  const p = raw && typeof raw === 'object' ? raw : {};
  const out = { ...d };
  out.custom = Array.isArray(p.custom) ? p.custom.slice(0, 12).map((m) => cleanMode(m)).filter((m) => m.id) : [];
  const ids = new Set(['easy', 'eyes', 'focus', 'off', ...out.custom.map((m) => m.id)]);
  out.mode = typeof p.mode === 'string' && ids.has(p.mode) ? p.mode : 'easy';
  out.rewards = Array.isArray(p.rewards) ? p.rewards.slice(0, 12).map(cleanReward).filter((r) => r.label) : [];
  out.showLabel = p.showLabel === true;
  out.chime = p.chime !== false;
  out.tone = TONES.some((t) => t.id === p.tone) ? p.tone : 'fun';
  out.ownLines = Array.isArray(p.ownLines)
    ? p.ownLines.slice(0, 200).map((x) => ({ title: cleanText(x && x.title, 60) || 'Take a moment', body: cleanText(x && x.body, 200) })).filter((x) => x.body)
    : [];
  out.ready = p.ready && typeof p.ready === 'object' ? { date: cleanText(p.ready.date, 10), n: clampInt(p.ready.n, 0, 20, 0) } : { date: '', n: 0 };
  out.deck = p.deck && typeof p.deck === 'object' ? p.deck : {};
  return out;
}

function allModes(prefs, cfg) {
  return [...presets(cfg), ...prefs.custom.map((m) => ({ ...m, builtin: false, blurb: describeMode(m) }))];
}

function findMode(prefs, cfg, id) {
  const all = allModes(prefs, cfg);
  return all.find((m) => m.id === id) || all[0];
}

// One plain sentence a person can read in the mode list.
function describeMode(m) {
  const bits = [];
  if (m.blockMin > 0) bits.push(`${m.blockMin}-minute focus blocks earn a ${m.rewardMin}-minute reward`);
  if (m.eyesMin > 0) bits.push(`look far every ${m.eyesMin} min`);
  if (m.nudgeMin > 0) bits.push(`a break nudge after ${m.nudgeMin} min at the desk`);
  if (!bits.length) return 'No reminders.';
  const s = bits.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1) + '.';
}

function newModeId(prefs) {
  let n = 1;
  const ids = new Set(prefs.custom.map((m) => m.id));
  while (ids.has('my' + n)) n++;
  return 'my' + n;
}

function uniqueName(prefs, cfg, name) {
  const names = new Set(allModes(prefs, cfg).map((m) => m.name.toLowerCase()));
  if (!names.has(name.toLowerCase())) return name;
  let n = 2;
  while (names.has(`${name} ${n}`.toLowerCase())) n++;
  return `${name} ${n}`;
}

// A shareable file: the numbers and a name, nothing personal.
function exportMode(m) {
  const c = cleanMode(m);
  const out = { radtempoMode: 1, name: c.name };
  for (const f of MODE_FIELDS) out[f.key] = c[f.key];
  return JSON.stringify(out, null, 2) + '\n';
}

function importMode(text) {
  let o;
  try {
    o = JSON.parse(String(text || '').replace(/^﻿/, ''));
  } catch (_) {
    return { error: 'That file is not a RadTempo mode.' };
  }
  if (!o || typeof o !== 'object' || o.radtempoMode !== 1) return { error: 'That file is not a RadTempo mode.' };
  const m = cleanMode(o, 'Imported mode');
  delete m.id;
  return { mode: m };
}

// ------------------------------------------------------------ the deck
// Each pool is dealt from a shuffled order kept in the prefs, so a line comes
// back only after every other line in that tone has been shown, restarts
// included.

function poolFor(prefs, kind) {
  if (kind === 'eyes') return EYES_MICRO.map((body, i) => ({ key: 'e' + i, cat: 'EYES', title: 'Look far', body }));
  const tones = prefs.tone === 'calm' ? ['c', 't'] : prefs.tone === 'tip' ? ['t'] : ['f', 't'];
  const out = [];
  LINES.forEach(([cat, tone, title, body], i) => {
    if (tones.includes(tone)) out.push({ key: 'l' + i, cat, title, body });
  });
  prefs.ownLines.forEach((x, i) => out.push({ key: 'o' + i, cat: 'OWN', title: x.title, body: x.body }));
  return out;
}

function shuffle(n, rand) {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Deal the next line. Returns { line, changed }; the deck state lives in
// prefs.deck[kind] = { sig, order, pos }.
function deal(prefs, kind, rand = Math.random) {
  const pool = poolFor(prefs, kind);
  if (!pool.length) return { line: null, changed: false };
  const sig = `${kind}:${prefs.tone}:${pool.length}:${pool[0].key}:${pool[pool.length - 1].key}`;
  let d = prefs.deck[kind];
  if (!d || d.sig !== sig || !Array.isArray(d.order) || d.order.length !== pool.length || !(d.pos >= 0)) {
    d = { sig, order: shuffle(pool.length, rand), pos: 0 };
  }
  if (d.pos >= d.order.length) {
    const last = d.order[d.order.length - 1];
    d.order = shuffle(pool.length, rand);
    // The new round never opens with the line that closed the last one.
    if (d.order.length > 1 && d.order[0] === last) [d.order[0], d.order[1]] = [d.order[1], d.order[0]];
    d.pos = 0;
  }
  const line = pool[d.order[d.pos]];
  d.pos++;
  prefs.deck[kind] = d;
  return { line, changed: true };
}

module.exports = {
  MODE_FIELDS,
  TONES,
  presets,
  defaultsPrefs,
  normalize,
  cleanMode,
  cleanReward,
  allModes,
  findMode,
  describeMode,
  newModeId,
  uniqueName,
  exportMode,
  importMode,
  parseOwnLines,
  ownLinesText,
  poolFor,
  deal,
};
