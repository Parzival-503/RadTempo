// Wellness preferences: the mode, its numbers, the private rewards list and
// what the card says. Kept as RadTempo_Wellness.json in the data folder, so a
// person's setup follows their history to every workstation that shares it.
//
// Three modes, no more:
//   Workout     a 5-10 minute workout every hour at the desk. The card stays
//               until Done or Snooze; it never goes away by itself.
//   Light       nudges only: a 20-second "look far" and an hourly stand-up.
//   Deep focus  for grinding: focus blocks that earn a reward break, and no
//               other reminders.
// Each mode's numbers can be changed in place and reset to the defaults.

const { LINES, EYES_MICRO, WORKOUT_MOVES } = require('./wellness-lines');

const MODES = [
  {
    id: 'workout',
    name: 'Workout',
    blurb: 'A 5 to 10 minute workout every hour at the desk. The card stays until you press Done or Snooze.',
    fields: [
      { key: 'everyMin', label: 'A workout every', unit: 'min at the desk', min: 30, max: 180, dflt: 60 },
      { key: 'lengthMin', label: 'Workout length', unit: 'min (one move a minute)', min: 3, max: 15, dflt: 5, chips: [5, 10] },
      { key: 'snoozeMin', label: 'Snooze for', unit: 'min', min: 5, max: 30, dflt: 10 },
    ],
  },
  {
    id: 'light',
    name: 'Light',
    blurb: 'Nudges only: look far for 20 seconds every 20 minutes, and stand up once an hour.',
    fields: [
      { key: 'eyesMin', label: '"Look far" every', unit: 'min at the desk', min: 10, max: 90, dflt: 20, zero: 'never' },
      { key: 'eyesSec', label: 'Look far for', unit: 'seconds', min: 10, max: 60, dflt: 20 },
      { key: 'nudgeMin', label: 'Stand-up nudge after', unit: 'min at the desk', min: 30, max: 240, dflt: 60, zero: 'never' },
    ],
  },
  {
    id: 'focus',
    name: 'Deep focus',
    blurb: 'For grinding. Hold a 2-hour block with short gaps between studies and earn a reward break. No other reminders.',
    fields: [
      { key: 'blockMin', label: 'Focus block length', unit: 'min', min: 20, max: 240, dflt: 120 },
      { key: 'maxGapMin', label: 'Longest gap between studies', unit: 'min', min: 1, max: 30, dflt: 5 },
      { key: 'totalGapMin', label: 'Gaps allowed in a block, in all', unit: 'min', min: 1, max: 120, dflt: 15, zero: 'no limit' },
      { key: 'pauseMin', label: 'A break up to this long pauses the block', unit: 'min', min: 1, max: 90, dflt: 30, zero: 'breaks end the block' },
      { key: 'rewardMin', label: 'Reward break', unit: 'min', min: 1, max: 60, dflt: 10 },
    ],
  },
];
const MODE_IDS = MODES.map((m) => m.id);

// Every number a mode does not use reads as 0 ("off"), so the engine can ask
// any mode for any number.
const ALL_KEYS = [...new Set(MODES.flatMap((m) => m.fields.map((f) => f.key)))];

const defaultsFor = (id) => Object.fromEntries((MODES.find((m) => m.id === id) || MODES[0]).fields.map((f) => [f.key, f.dflt]));

const TONES = [
  { id: 'fun', name: 'Funny', blurb: 'Radiology and desk humour, with real stretches' },
  { id: 'calm', name: 'Calm', blurb: 'Quiet, gentle wording' },
  { id: 'tip', name: 'Just the tip', blurb: 'Plain instructions, nothing else' },
];

function defaultsPrefs() {
  return {
    v: 2,
    mode: 'workout',
    settings: { workout: defaultsFor('workout'), light: defaultsFor('light'), focus: defaultsFor('focus') },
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
// field has a "zero" meaning (never / no limit).
function cleanSettings(id, raw) {
  const m = MODES.find((x) => x.id === id) || MODES[0];
  const out = {};
  for (const f of m.fields) {
    const v = raw ? Number(raw[f.key]) : NaN;
    if (f.zero && raw && (raw[f.key] === 0 || raw[f.key] === '0')) out[f.key] = 0;
    else out[f.key] = clampInt(Number.isFinite(v) ? v : f.dflt, f.min, f.max, f.dflt);
  }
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

// Saved prefs from the first design (Easy / Eyes / Deep focus / Off and a
// person's own copies) land on the nearest of the three modes; a copied focus
// mode keeps its numbers.
function migrateMode(p) {
  const old = typeof p.mode === 'string' ? p.mode : '';
  if (MODE_IDS.includes(old)) return { mode: old };
  if (old === 'eyes') return { mode: 'light' };
  if (old === 'off') return { mode: 'focus' };
  const own = Array.isArray(p.custom) ? p.custom.find((m) => m && m.id === old) : null;
  if (own && Number(own.blockMin) > 0) return { mode: 'focus', focus: own };
  if (own && Number(own.eyesMin) > 0) return { mode: 'light', light: own };
  return { mode: 'workout' };
}

function normalize(raw) {
  const d = defaultsPrefs();
  const p = raw && typeof raw === 'object' ? raw : {};
  const out = { ...d };
  const mig = migrateMode(p);
  out.mode = mig.mode;
  const set = p.settings && typeof p.settings === 'object' ? p.settings : {};
  out.settings = {};
  for (const id of MODE_IDS) out.settings[id] = cleanSettings(id, set[id] || mig[id] || null);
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

// The mode in use with its numbers: { id, name, blurb, fields, ...numbers }.
// Numbers the mode does not use are 0.
function modeOf(prefs, id = prefs.mode) {
  const m = MODES.find((x) => x.id === id) || MODES[0];
  const zeros = Object.fromEntries(ALL_KEYS.map((k) => [k, 0]));
  const v = { ...zeros, ...m, ...(prefs.settings[m.id] || defaultsFor(m.id)), edited: isEdited(prefs, m.id) };
  v.blurb = describe(v);
  return v;
}

// One plain sentence with the mode's own numbers.
function describe(m) {
  if (m.id === 'workout')
    return `A ${m.lengthMin}-minute workout every ${m.everyMin} min at the desk. The card stays until you press Done or Snooze.`;
  if (m.id === 'light') {
    const bits = [];
    if (m.eyesMin > 0) bits.push(`look far for ${m.eyesSec} seconds every ${m.eyesMin} min`);
    if (m.nudgeMin > 0) bits.push(`stand up after ${m.nudgeMin} min at the desk`);
    return bits.length ? `Nudges only: ${bits.join(', and ')}.` : 'Both nudges are set to never: nothing will show.';
  }
  return `For grinding. Hold a ${m.blockMin}-minute block with short gaps between studies and earn a ${m.rewardMin}-minute reward break. No other reminders.`;
}

function isEdited(prefs, id) {
  const d = defaultsFor(id);
  const s = prefs.settings[id] || {};
  return Object.keys(d).some((k) => s[k] !== d[k]);
}

function allModes(prefs) {
  return MODES.map((m) => modeOf(prefs, m.id));
}

// A workout: one move a minute, legs and upper body taking turns, ending on
// a stretch (two stretches in a long one).
function routine(lengthMin, rand = Math.random) {
  const n = Math.max(1, Math.min(15, Math.round(lengthMin)));
  const pools = { L: [], U: [], S: [] };
  WORKOUT_MOVES.forEach(([k, name, how]) => pools[k].push({ name, how }));
  const bags = {};
  const take = (k) => {
    if (!bags[k] || !bags[k].length) bags[k] = pools[k].slice().sort(() => rand() - 0.5);
    return bags[k].pop();
  };
  const stretches = n >= 8 ? 2 : 1;
  const out = [];
  for (let i = 0; i < n - stretches; i++) out.push(take(i % 2 ? 'U' : 'L'));
  for (let i = 0; i < stretches; i++) out.push(take('S'));
  return out;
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
  MODES,
  MODE_IDS,
  TONES,
  defaultsFor,
  defaultsPrefs,
  normalize,
  cleanSettings,
  cleanReward,
  modeOf,
  allModes,
  isEdited,
  routine,
  parseOwnLines,
  ownLinesText,
  poolFor,
  deal,
};
