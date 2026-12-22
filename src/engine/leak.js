// The leak meter: time during the shift spent at the keyboard in a program
// that is not the work (a code editor, a terminal, a chat app), counted and
// priced at the hourly rate so the cost is visible while it happens.
//
// Only the NAME of the program in front is used (e.g. "Code.exe"), read by
// the helper. No window titles, no content, nothing kept but minutes.
//
// Rules:
//  - It counts only while you are at the keyboard (physical idle under a
//    minute) and only during the shift: dictating into PowerScribe never
//    counts, and neither does your own time after the shift.
//  - A quick look is free: nothing shows until a stretch passes GRACE_MS.
//    Then the whole stretch counts, first minute included.
//  - A stretch ends after BACK_MS back in other programs, so a glance at
//    PowerScribe does not reset the clock.
//  - "This is work" pauses it for EXCUSE_MS.

const GRACE_MS = 60 * 1000;
const BACK_MS = 20 * 1000;
const IDLE_MS = 60 * 1000;
const EXCUSE_MS = 30 * 60 * 1000;
const MAX_STEP_MS = 5000; // a sleeping PC must not add its whole nap

const DEFAULT_APPS = 'Code.exe|Cursor.exe|Windsurf.exe|Claude.exe|ChatGPT.exe|WindowsTerminal.exe|powershell.exe|pwsh.exe|cmd.exe|Discord.exe';

function parseApps(s) {
  return String(s == null ? DEFAULT_APPS : s)
    .split(/[|,;\n]/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
}

// "Code.exe" -> "Code"
const appName = (exe) => String(exe || '').replace(/\.exe$/i, '');

function createLeak({ now = () => Date.now(), idleMs = () => 0, inShift = () => true, cfg, onEnd = () => {}, today = () => '' }) {
  const st = { last: null, streak: 0, back: 0, todayMs: 0, date: '', exe: '', excusedUntil: 0 };
  let appsSrc = null;
  let apps = [];
  const listed = (exe) => {
    if (cfg.leakApps !== appsSrc) {
      appsSrc = cfg.leakApps;
      apps = parseApps(appsSrc);
    }
    return apps.includes(String(exe).toLowerCase());
  };

  function reset(date) {
    st.date = date;
    st.todayMs = 0;
    st.streak = 0;
    st.back = 0;
  }

  function endStreak() {
    if (st.streak >= GRACE_MS) {
      st.todayMs += st.streak;
      onEnd(st.streak / 60000, st.exe);
    }
    st.streak = 0;
    st.back = 0;
  }

  // Called about once a second with the program in front.
  // `stepMs` replaces the clock's own step (tests only).
  function tick(exe, stepMs) {
    const t = now();
    const raw = stepMs != null ? stepMs : st.last == null ? 0 : t - st.last;
    const dt = Math.max(0, Math.min(MAX_STEP_MS, raw));
    st.last = t;
    const d = today();
    if (d !== st.date) {
      if (st.date) endStreak();
      reset(d);
    }
    const off =
      cfg.leakOn !== false &&
      !!exe &&
      listed(exe) &&
      t >= st.excusedUntil &&
      idleMs() < IDLE_MS &&
      inShift();
    if (off) {
      st.streak += dt;
      st.back = 0;
      st.exe = exe;
    } else if (st.streak > 0) {
      st.back += dt;
      if (st.back >= BACK_MS || t < st.excusedUntil) endStreak();
    }
  }

  // "This is work": pause for EXCUSE_MS; the stretch so far does not count.
  function excuse(ms = EXCUSE_MS) {
    st.excusedUntil = now() + ms;
    st.streak = 0;
    st.back = 0;
    return st.excusedUntil;
  }

  const showing = () => st.streak >= GRACE_MS && st.back === 0;

  function view() {
    const rate = cfg.hourlyRate || 0;
    const todayMin = (st.todayMs + (st.streak >= GRACE_MS ? st.streak : 0)) / 60000;
    return {
      on: showing(),
      sec: Math.floor(st.streak / 1000),
      dollars: (st.streak / 3600000) * rate,
      app: appName(st.exe),
      todayMin,
      todayDollars: (todayMin / 60) * rate,
      excused: now() < st.excusedUntil ? Math.ceil((st.excusedUntil - now()) / 60000) : 0,
    };
  }

  // Minutes already logged today (after a restart), read back from the log.
  function seed(date, minutes) {
    if (st.date !== date) reset(date);
    st.todayMs = Math.max(st.todayMs, (Number(minutes) || 0) * 60000);
  }

  return { tick, excuse, view, seed, flush: endStreak, _st: st };
}

module.exports = { createLeak, parseApps, appName, DEFAULT_APPS, GRACE_MS, BACK_MS, IDLE_MS, EXCUSE_MS };
