// End-to-end test of the real app: every window, every dialog, a full study.
//
// Linux / cloud (default): the app runs under a virtual screen and this script
// plays the AutoHotkey helper over the bridge (F4, F12, PowerScribe reads).
// Windows CI (RT_APP_EXE set): the packaged app runs with its REAL compiled
// helper; real F4 / F12 key presses are injected with AutoHotkey and the
// exam is read from a stand-in PowerScribe window (tests-e2e/fake_ps.ahk).
//
// Screenshots land in e2e-shots/. Exits non-zero on the first failure.

const { _electron } = require('playwright');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { writeFixtures } = require('./fixtures');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'e2e-shots');
const WIN = !!process.env.RT_APP_EXE;
fs.mkdirSync(SHOTS, { recursive: true });

let failures = 0;
const ok = (c, msg) => {
  if (c) console.log('  ok  ' + msg);
  else {
    failures++;
    console.log('  FAIL ' + msg);
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch({ userData, dataDir, extraEnv = {} }) {
  const env = { ...process.env, RT_E2E: '1', RT_USER_DATA: userData, ...extraEnv };
  if (dataDir) env.RT_DATA_DIR = dataDir;
  delete env.NODE_OPTIONS;
  if (!WIN) env.RT_SOFTWARE_GL = '1';
  const opts = WIN ? { executablePath: process.env.RT_APP_EXE, args: [], env } : { args: ['--no-sandbox', '--disable-gpu', ROOT], env };
  const app = await _electron.launch({ ...opts, timeout: 60000 });
  app.process().stdout.on('data', (d) => process.env.RT_VERBOSE && process.stdout.write('    app: ' + d));
  return app;
}

async function win(app, pred, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (const w of app.windows()) {
      try {
        if (pred(w.url())) return w;
      } catch (_) {}
    }
    await sleep(100);
  }
  return null;
}

async function shot(page, name) {
  if (!page) return;
  try {
    await page.screenshot({ path: path.join(SHOTS, name + '.png') });
  } catch (e) {
    console.log('    (screenshot failed: ' + e.message + ')');
  }
}

// Esc closes a dialog before the key press call returns.
const esc = (page) => page.keyboard.press('Escape').catch(() => {});

const isWidget = (u) => u.includes('/widget/');
const isMenu = (u) => u.includes('/menu/');
const isPanel = (v) => (u) => u.includes('/panel/') && u.includes('view=' + v);

// ---------------------------------------------------------------- fake helper

function fakeHelper(userData) {
  const ini = fs.readFileSync(path.join(userData, 'bridge.ini'), 'utf8');
  const port = +ini.match(/Port=(\d+)/)[1];
  const token = ini.match(/Token=(\w+)/)[1];
  const st = { idle: 0, ps: { exam: '', code: '', desc: '' }, stop: false, reads: 0, cmds: [] };
  const req = (method, p, body = '') =>
    new Promise((resolve) => {
      const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { 'X-RT-Token': token } }, (res) => {
        let t = '';
        res.on('data', (c) => (t += c));
        res.on('end', () => resolve(t));
      });
      r.on('error', () => resolve(''));
      r.end(body);
    });
  const fields = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join('\n');
  (async function loop() {
    while (!st.stop) {
      const text = await req('GET', `/poll?idle=${st.idle}&classic=0`);
      for (const cmd of text.split('\n').filter(Boolean)) {
        st.cmds.push(cmd);
        const [name, id] = cmd.split(':');
        if (name === 'read') {
          st.reads++;
          await req('POST', `/reply?id=${id}`, fields(st.ps));
        } else if (name === 'rows') {
          await req('POST', `/reply?id=${id}`, fields({ rows: 'Doe\\tCTCHW\\tCT CHEST WITH CONTRAST\\nRoe\\tXRCH2V\\tXR CHEST 2 VIEWS\\nPoe\\t\\tMRI BRAIN WITHOUT AND WITH CONTRAST' }));
        } else if (name === 'diag') {
          await req('POST', `/reply?id=${id}`, fields({ text: 'PACS WINDOW DIAGNOSTIC\\nProcess: fake.exe\\nNo SysListView32 controls found.' }));
        }
      }
      await sleep(250);
    }
  })();
  return {
    st,
    key: (k, f = {}) => req('POST', `/key?k=${k}`, fields(f)),
  };
}

// ---------------------------------------------------------------- the test

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-e2e-'));
  const userData = path.join(tmp, 'app');
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(userData, { recursive: true });
  const fx = writeFixtures(dataDir);
  console.log(`fixtures: ${fx.studies} invented studies in ${dataDir}`);

  const app = await launch({ userData, dataDir });
  const errors = [];
  app.on('window', (w) => {
    w.on('pageerror', (e) => errors.push(`${w.url()}: ${e.message}`));
    w.on('console', (m) => m.type() === 'error' && errors.push(`${w.url()}: ${m.text()}`));
  });
  for (const w of app.windows()) w.on('pageerror', (e) => errors.push(`${w.url()}: ${e.message}`));

  console.log('widget');
  const widget = await win(app, isWidget);
  ok(!!widget, 'the widget window opened');
  await widget.waitForSelector('#clock');
  await sleep(800);
  const state = () => widget.evaluate(() => rt.invoke('e2e:state'));
  let s = await state();
  ok(s && s.view.status === 'READY', 'idle widget says READY');
  ok(s.view.count === 0, 'no studies yet today');
  await shot(widget, '01-widget-idle');

  let helper = null;
  if (!WIN) {
    for (let i = 0; i < 50 && !fs.existsSync(path.join(userData, 'bridge.ini')); i++) await sleep(100);
    helper = fakeHelper(userData);
    await sleep(800);
    s = await state();
    ok(s.helper.connected, 'the (stand-in) helper is connected over the bridge');
  }

  console.log('a study: F4, exam read from PowerScribe, F12');
  let fakePS = null;
  if (!WIN) {
    helper.st.ps = { exam: 'CT CHEST WITH CONTRAST', code: 'CTCHW', desc: '' };
    await helper.key('start');
  } else {
    // A stand-in PowerScribe (compiled as Nuance.PowerScribe360.exe) for the
    // real helper to read, then a real F4.
    fakePS = spawn(process.env.RT_FAKE_PS, [], { detached: true, stdio: 'ignore' });
    for (let i = 0; i < 40; i++) {
      s = await state();
      if (s.helper && s.helper.connected) break;
      await sleep(500);
    }
    ok(s.helper && s.helper.connected, 'the real helper started and is connected');
    await sleep(1500);
    await injectKeys('start');
  }
  await sleep(3200);
  s = await state();
  ok(s.view.running, 'F4 started the timer');
  ok(s.view.mod === 'CT', 'modality detected from the exam text');
  ok(s.view.banner && /CT CHEST/.test(s.view.banner.text), 'exam banner shows the exam');
  ok(s.view.slot.label === 'PAR' && s.view.slot.value !== '--', `par is on screen (${s.view.slot.value})`);
  await shot(widget, '02-widget-running');

  if (!WIN) {
    helper.st.idle = 120000;
    await sleep(1200);
    s = await state();
    ok(/^AWAY/.test(s.view.status), 'away from the keyboard shows AWAY');
    await shot(widget, '03-widget-away');
    helper.st.idle = 0;
  }

  // the par popover from the PAR slot
  await widget.click('#slot');
  const par = await win(app, isPanel('par'));
  ok(!!par, 'clicking PAR opens Set par');
  if (par) {
    await par.waitForSelector('.bigpar');
    await sleep(300);
    await shot(par, '10-panel-par');
    await par.click('[data-d="60"]');
    await sleep(300);
    s = await state();
    ok(s.view.parAdjust === 60, 'par moved +1:00');
    await esc(par);
  }

  if (!WIN) await helper.key('stop', { exam: 'CT CHEST WITH CONTRAST', code: 'CTCHW', desc: '' });
  else await injectKeys('stop');
  await sleep(800);
  s = await state();
  ok(!s.view.running && s.view.phase === 'signed', 'F12 signed the study');
  ok(s.view.count === 1, 'today counts one study');
  ok(s.view.undo === true, 'the reset button offers undo');
  const log = fs.readFileSync(path.join(dataDir, 'RadTempo_Log.csv'), 'utf8').trim().split('\n');
  const last = log[log.length - 1].split(',');
  ok(last[8] === 'CT CHEST WITH CONTRAST' && last[9] === '1.50' && last[14] === 'CTCHW' && last[15] === 'code', 'the log row: exam, IVU from the order code');
  await shot(widget, '04-widget-signed');

  if (fakePS) {
    try {
      process.kill(fakePS.pid);
    } catch (_) {}
  }

  console.log('menu');
  await widget.dispatchEvent('#card', 'contextmenu', { clientX: 40, clientY: 60 });
  const menu = await win(app, isMenu);
  ok(!!menu, 'right-click opens the menu');
  await menu.waitForSelector('.item');
  await sleep(400);
  await shot(menu, '20-menu');
  const labels = await menu.$$eval('.view:not(.leaving) .item .lb', (els) => els.map((e) => e.textContent));
  const quitBtn = await menu.$('.view:not(.leaving) .bb[title="Quit RadTempo"]');
  ok(labels.includes('Dashboard') && labels.includes('Settings') && !!quitBtn, 'menu lists Dashboard ... Settings, and Quit');
  await menu.click('.item:has-text("Daily goal")');
  await sleep(450);
  await shot(menu, '21-menu-goal');
  await menu.click('.item:has-text("74 IVU")');
  await sleep(500);
  s = await state();
  ok(s.view.goal === 74, 'picking a rung sets the goal (menu stays open)');
  await shot(menu, '22-menu-goal-set');
  await menu.keyboard.press('ArrowLeft');
  await sleep(400);
  await menu.click('.item:has-text("Settings")');
  await sleep(400);
  await shot(menu, '23-menu-settings');
  await menu.keyboard.press('ArrowLeft');
  await sleep(400);
  await menu.click('.view:not(.leaving) .item:has-text("Wellness")');
  await sleep(400);
  await shot(menu, '24-menu-wellness');
  const modeLabels = await menu.$$eval('.view:not(.leaving) .item .lb', (els) => els.map((e) => e.textContent));
  ok(
    ['Workout', 'Light', 'Deep focus'].every((m) => modeLabels.includes(m)) && !['Easy', 'Eyes', 'Off'].some((m) => modeLabels.includes(m)),
    'Wellness lists the three modes: Workout, Light, Deep focus'
  );
  let s0 = await state();
  ok(s0.view.well && s0.view.well.kind === 'workout' && /^WORKOUT IN \d+ MIN$/.test(s0.view.well.text), 'Workout is the default and the timer counts down to it');
  await menu.click('.view:not(.leaving) .item:has-text("Work out now")');
  const card = await win(app, (u) => u.includes('/card/'));
  ok(!!card, 'wellness card opens');
  await sleep(900);
  await shot(card, '30-wellness-card');
  const cardText = card ? await card.$eval('#title', (e) => e.textContent) : '';
  const moves = card ? await card.$$eval('#moves li', (e) => e.length) : 0;
  ok(/workout/i.test(cardText) && moves === 5 && !!(card && (await card.$('#art svg'))), 'the workout card lists five moves under a drawing');
  ok(card && (await card.$$eval('#btns button', (e) => e.map((b) => b.textContent).join('|'))) === 'Start|Done|Snooze 10 min', 'its buttons are Start, Done and Snooze');
  await sleep(3000);
  s0 = await state();
  ok(s0.card === 'workout' && s0.cardShown, 'the workout card stays up on its own');
  if (card) {
    await card.click('#btns button:has-text("Start")');
    await sleep(1300);
    await shot(card, '30b-card-workout-run');
    ok((await card.$$eval('#moves li.cur', (e) => e.length)) === 1 && /MOVE 1 OF 5/.test(await card.$eval('#cat', (e) => e.textContent)), 'Start runs the timer through the moves');
    await card.click('#btns button:has-text("Done")');
    await sleep(500);
    s0 = await state();
    const flog = fs.existsSync(path.join(dataDir, 'RadTempo_Focus.csv')) ? fs.readFileSync(path.join(dataDir, 'RadTempo_Focus.csv'), 'utf8') : '';
    ok(s0.card === 'workoutdone' && /,workout,5\b/.test(flog), 'Done logs the workout');
    ok(s0.view.well && s0.view.well.text === 'WORKOUT IN 60 MIN', 'and the hour starts again');
    await sleep(5800);
  }

  // Windows can hand focus back a moment after a dialog closes; the menu
  // closes on blur, so a right-click straight after a dialog can be undone.
  // Wait until the menu window is really shown, retry, and say what every
  // window was doing if it never shows.
  const windows = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => `${w.getTitle()} visible=${w.isVisible()} focused=${w.isFocused()}`)
    );
  const menuShown = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.getTitle() === 'RadTempo menu' && w.isVisible()));
  const openFromMenu = async (path_) => {
    for (let i = 0; i < 4; i++) {
      await widget.dispatchEvent('#card', 'contextmenu', { clientX: 40, clientY: 60 });
      await sleep(400);
      if (await menuShown()) break;
      console.log(`    (menu not shown on try ${i + 1}: ${(await windows()).join('; ')})`);
      await sleep(700);
    }
    for (const p of path_) {
      await menu.click(`.view:not(.leaving) .item:has-text("${p}")`);
      await sleep(380);
    }
  };

  const panelShots = [
    [['Daily goal', 'Set today'], 'goal', '11-panel-goal'],
    [["Correct today"], 'calib', '12-panel-calib'],
    [['Rewards', "Today's reward"], 'rewards', '13-panel-rewards'],
    [['Shifts', "Today's shift"], 'shiftToday', '14-panel-shift-today'],
    [['Shifts', 'View schedule'], 'shiftView', '15-panel-schedule'],
    [['Data & tools', 'Helper status'], 'status', '16-panel-status'],
    [['Settings', 'All settings'], 'settings', '17-panel-settings'],
    [['Data & tools', 'Remove outliers'], null, null],
  ];
  for (const [p, view, name] of panelShots) {
    await openFromMenu(p);
    if (!view) continue;
    const w = await win(app, isPanel(view));
    ok(!!w, `${p.join(' > ')} opens its dialog`);
    if (!w) continue;
    await sleep(500);
    await shot(w, name);
    if (view === 'settings') {
      for (const tab of ['Par', 'Goals', 'Rewards', 'Schedule', 'Data']) {
        await w.click(`.tabs [data-t="${tab}"]`);
        await sleep(250);
        await shot(w, `17-panel-settings-${tab.toLowerCase()}`);
      }
      await w.click('.tabs [data-t="Goals"]');
      await sleep(200);
      const inp = await w.$('.set[data-k="GoalStep"] input');
      await inp.fill('8');
      await inp.press('Tab');
      await sleep(400);
      ok(/GoalStep=8/.test(fs.readFileSync(path.join(dataDir, 'RadTempo.ini'), 'utf8')), 'a setting is saved to RadTempo.ini');
      await inp.fill('7');
      await inp.press('Tab');
      await sleep(300);
    }
    if (view === 'goal') {
      await w.fill('#g', '81');
      await w.click('.pf .primary');
      await sleep(400);
      s = await state();
      ok(s.view.goal === 81, 'the goal dialog saves the goal');
    } else await esc(w);
    await sleep(300);
  }
  // outliers confirm (fixtures may or may not have any; either dialog is fine)
  const conf = (await win(app, isPanel('confirm'), 2500)) || (await win(app, isPanel('message'), 2500));
  ok(!!conf, 'Remove outliers answers with a dialog');
  if (conf) {
    await sleep(300);
    await shot(conf, '18-panel-outliers');
    await esc(conf);
  }

  console.log('dragging the card');
  {
    // A fast drag leaves the pointer outside the card. The card must keep the
    // mouse (not turn click-through) until the button comes up.
    const c = await widget.locator('#clock').boundingBox();
    await widget.mouse.move(c.x + 10, c.y + 8);
    await widget.mouse.down();
    await sleep(150);
    let ds = await state();
    ok(ds.dragging && ds.widgetMouse, 'pressing on the card starts a drag');
    await widget.mouse.move(c.x + 1400, c.y + 900, { steps: 2 });
    await widget.evaluate(() => document.dispatchEvent(new MouseEvent('mouseleave')));
    await sleep(200);
    ds = await state();
    ok(ds.dragging && ds.widgetMouse, 'the drag holds when the pointer runs past the card');
    await widget.mouse.up();
    await sleep(200);
    ds = await state();
    ok(!ds.dragging, 'letting go ends the drag');
    await widget.mouse.move(c.x + 10, c.y + 8);
    await sleep(100);
  }

  console.log('widget buttons');
  await widget.click('#ivuStat');
  const bd = await win(app, isPanel('breakdown'));
  ok(!!bd, 'clicking IVU opens the breakdown');
  if (bd) {
    await sleep(400);
    ok((await bd.locator('.pace .pbig').count()) === 1, 'the breakdown shows where the goal line is in the shift');
    ok((await bd.locator('.cps .cp:not(.hd)').count()) >= 7, 'the breakdown lists the hourly checkpoints');
    ok((await bd.locator('.pseg button[data-mode="rhythm"]:not([disabled])').count()) === 1, 'my rhythm is learned from the past shifts');
    ok((await bd.locator('.mny .mcell').count()) === 3, 'Today opens with so far, likely today and the next step');
    const mtxt = await bd.locator('.mny').innerText();
    ok(/\$\d/.test(mtxt) && /take-home|after 40% tax/.test(mtxt), 'Today shows dollars before tax and after tax');
    ok(/lung cancer screening|lung screening/i.test(mtxt), 'Today counts the next step in lung screenings');
    await shot(bd, '19-panel-breakdown');
    await bd.click('.pseg button:not(.on)');
    await sleep(300);
    await shot(bd, '19b-panel-breakdown-line');
    await esc(bd);
  }
  // Off the worklist: a code editor in front during the shift, at the keys.
  {
    let lv = await widget.evaluate(() => rt.invoke('e2e:leak', 'Code.exe', 30));
    ok(lv && !lv.on, 'a quick look at another program is free');
    lv = await widget.evaluate(() => rt.invoke('e2e:leak', 'Code.exe', 45));
    ok(lv && lv.on && lv.sec >= 75, 'past a minute in a code editor the timer says off the worklist');
    await sleep(300);
    ok(/OFF THE WORKLIST/.test(await widget.locator('#well').innerText()), 'the orange tab reads OFF THE WORKLIST with the minutes');
    ok(/leaking/.test(await widget.locator('#card').getAttribute('class')), 'the timer glows orange while off the worklist');
    await shot(widget, '05c-widget-off-worklist');
    await widget.click('#well');
    await sleep(400);
    s = await state();
    ok(!(s.view.leak && s.view.leak.on), 'clicking the tab counts it as work');
    await widget.evaluate(() => rt.invoke('e2e:leak', null, 0));
  }
  await widget.click('#aForecast');
  const fc = WIN ? null : await win(app, isPanel('forecast'));
  if (WIN) {
    const m = await win(app, isPanel('message'));
    ok(!!m, 'the forecast button answers (no PACS worklist on the build machine)');
    if (m) await esc(m);
  }
  if (!WIN) ok(!!fc, 'the forecast button reads the worklist and shows a forecast');
  if (fc) {
    await sleep(400);
    await shot(fc, '24-panel-forecast');
    const t = await fc.textContent('.list');
    ok(/CT CHEST WITH CONTRAST/.test(t) && /MRI BRAIN/.test(t), 'forecast lists the selected studies');
    await esc(fc);
  }
  await widget.click('#aPaste');
  const pp = await win(app, isPanel('paste'));
  ok(!!pp, 'the paste button opens the paste forecast');
  if (pp) {
    await pp.fill('#t', 'Doe  CT HEAD WITHOUT CONTRAST 10/29/2026\nRoe  US ABDOMEN COMPLETE');
    await sleep(200);
    await shot(pp, '25-panel-paste');
    await pp.click('.pf .primary');
    const fc2 = await win(app, isPanel('forecast'));
    ok(!!fc2, 'pasted text becomes a forecast');
    if (fc2) await esc(fc2);
  }

  if (!WIN) {
    console.log('a second study, cancelled with reset');
    helper.st.ps = { exam: 'XR CHEST 2 VIEWS', code: 'XRCH2V', desc: '' };
    await helper.key('start');
    await sleep(2600);
    s = await state();
    ok(s.view.running && s.view.mod === 'CR', 'second study detected as CR');
    // A slow click: pressed, held while the widget redraws (once a second),
    // then released. It used to be lost, so reset took several tries.
    {
      const r = await widget.$eval('#aReset', (e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
      await widget.mouse.move(r.x, r.y);
      await widget.mouse.down();
      await sleep(1300);
      await widget.mouse.up();
    }
    await sleep(400);
    s = await state();
    ok(!s.view.running && s.view.count === 1, 'reset cancels the study without logging it, even with a slow click across a redraw');
  }

  console.log('wellness');
  await openFromMenu(['Wellness', 'Wellness settings']);
  const wp = await win(app, isPanel('wellness'));
  ok(!!wp, 'Wellness > Wellness settings opens');
  if (wp) {
    await sleep(500);
    await shot(wp, '26-panel-wellness-mode');
    await wp.click('.mtile[data-m="focus"]');
    await sleep(500);
    s = await state();
    ok(s.view.well && s.view.well.kind === 'focus' && s.view.well.text === '0:00 / 2:00', 'one click switches to Deep focus and the timer shows the block');
    await shot(wp, '26-panel-wellness-focus');
    const blk = await wp.$('.set[data-f="blockMin"] input');
    if (blk) {
      await blk.fill('90');
      await blk.press('Tab');
      await sleep(400);
    }
    s = await state();
    ok(s.view.well && s.view.well.text === '0:00 / 1:30', 'an edited block length reaches the timer');
    await shot(widget, '05-widget-focus');
    await wp.click('#mreset');
    await sleep(400);
    s = await state();
    ok(s.view.well && s.view.well.text === '0:00 / 2:00' && !(await wp.$('#mreset')), 'Back to the usual numbers');
    await wp.click('.tabs [data-t="Rewards"]');
    await sleep(300);
    await wp.click('#radd');
    await sleep(200);
    await wp.fill('.rw:last-child .lab', 'Crossword');
    await wp.press('.rw:last-child .lab', 'Tab');
    await sleep(500);
    await shot(wp, '27-panel-wellness-rewards');
    const wj = JSON.parse(fs.readFileSync(path.join(dataDir, 'RadTempo_Wellness.json'), 'utf8'));
    ok(wj.rewards.length === 1 && wj.rewards[0].label === 'Crossword' && wj.showLabel === false, 'a reward is saved, private by default');
    await wp.click('.tabs [data-t="Card"]');
    await sleep(300);
    await shot(wp, '28-panel-wellness-card');
    await wp.click('[data-pv="reward"]');
    await sleep(900);
    await shot(card, '31-card-reward');
    const rText = card ? await card.$eval('#card', (e) => e.innerText) : '';
    ok(/Reward unlocked/.test(rText) && !/Crossword/.test(rText), 'the reward card keeps the reward private');
    await wp.click('[data-pv="eyes"]');
    await sleep(900);
    await shot(card, '32-card-eyes');
    ok(card && (await card.$eval('#card', (e) => e.classList.contains('small'))), 'the look-far card is the small one');
    await card.click('#btns button').catch(() => {});
    await wp.click('.tabs [data-t="Mode"]');
    await sleep(300);
    await wp.click('.mtile[data-m="workout"]');
    await sleep(400);
    await wp.click('[data-chip="lengthMin:10"]');
    await sleep(400);
    await shot(wp, '26b-panel-wellness-workout');
    const wj2 = JSON.parse(fs.readFileSync(path.join(dataDir, 'RadTempo_Wellness.json'), 'utf8'));
    ok(wj2.mode === 'workout' && wj2.settings.workout.lengthMin === 10, 'the 10-minute chip sets the workout length');
    await wp.click('#mreset');
    await sleep(300);
    // An hour at the desk: the timer says the workout is due.
    await widget.evaluate(() => rt.invoke('e2e:deskMin', 61));
    await sleep(700);
    s = await state();
    ok(s.view.well && s.view.well.kind === 'wdue' && s.view.well.text === 'WORKOUT DUE', 'after an hour at the desk the timer says WORKOUT DUE');
    await shot(widget, '05b-widget-workout-due');
    if (s.card === 'workout') {
      await card.click('#btns button:has-text("Snooze")');
      await sleep(400);
    }
    await widget.evaluate(() => rt.invoke('e2e:deskMin', 0));
    await esc(wp);
  }

  console.log('dashboard');
  await openFromMenu(['Dashboard']);
  const dash = await win(app, (u) => u.endsWith('RadTempo_Dashboard.html'), 10000);
  ok(!!dash, 'the dashboard window opens');
  if (dash) {
    await dash.waitForLoadState('load');
    await sleep(2500);
    const err = await dash.evaluate(() => document.body.innerText.includes('Dashboard error'));
    ok(!err, 'the dashboard renders without its error banner');
    const charts = await dash.evaluate(() => document.querySelectorAll('canvas').length);
    ok(charts > 3, `the dashboard draws its charts (${charts})`);
    // the number tiles keep their labels: a calendar style once shared their
    // class name and squashed every tile to the height of a calendar day
    const tileH = await dash.evaluate(() => Math.min(...[...document.querySelectorAll('.cd')].filter((e) => e.offsetParent).map((e) => e.offsetHeight)));
    ok(tileH > 60, `the number tiles keep their labels (shortest ${tileH}px)`);
    await shot(dash, '40-dashboard');
    await dash.click('#tabs [data-p="calendar"]');
    await sleep(800);
    const marks = await dash.evaluate(() => document.querySelectorAll('.cday .fb').length);
    ok(marks > 0, `the calendar marks days with a focus block (${marks})`);
    await shot(dash, '41-dashboard-calendar');
    await dash.click('#tabs [data-p="bank"]');
    await sleep(800);
    const fRow = await dash.evaluate(() => document.getElementById('bkFormula').innerText);
    ok(/Focus blocks/.test(fRow), 'the bank shows what focus blocks paid');
    await shot(dash, '42-dashboard-bank');
  }

  if (helper) helper.st.stop = true;
  await app.close();
  if (WIN) return finish(errors);

  console.log('first run: the welcome screen finds the classic history');
  const home = path.join(tmp, 'home');
  const classic = path.join(home, 'OneDrive - Example', 'Script Vault', 'RadTempo');
  writeFixtures(classic);
  const ud2 = path.join(tmp, 'app2');
  fs.mkdirSync(ud2, { recursive: true });
  const app2 = await launch({ userData: ud2, extraEnv: { HOME: home, USERPROFILE: home } });
  app2.on('window', (w) => w.on('pageerror', (e) => errors.push(`${w.url()}: ${e.message}`)));
  const wel = await win(app2, isPanel('welcome'), 10000);
  ok(!!wel, 'first run shows the welcome screen');
  if (wel) {
    await wel.waitForSelector('.found');
    await sleep(500);
    await shot(wel, '50-welcome');
    ok(/Script Vault/.test(await wel.textContent('.found')), 'it found the classic folder in OneDrive');
    await wel.click('#use');
    await sleep(800);
    const w2 = await win(app2, isWidget);
    const s2 = await w2.evaluate(() => rt.invoke('e2e:state'));
    ok(s2 && !(await win(app2, isPanel('welcome'), 500)), 'choosing it closes the welcome screen');
    const loc = JSON.parse(fs.readFileSync(path.join(ud2, 'location.json'), 'utf8'));
    ok(loc.dataDir === classic && !!loc.setUp, 'the data folder now points at the classic history');
  }
  await app2.close();
  return finish(errors);
}

function finish(errors) {
  const real = errors.filter((e) => !/Autofill|DevTools|favicon/.test(e));
  ok(real.length === 0, 'no page errors' + (real.length ? ':\n      ' + real.join('\n      ') : ''));
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
}

// Windows: real key presses through AutoHotkey (tests-e2e/inject.ahk).
function injectKeys(which) {
  return new Promise((resolve) => {
    execFile(process.env.AHK_EXE, [path.join(__dirname, 'inject.ahk'), which], { timeout: 20000 }, () => resolve());
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
