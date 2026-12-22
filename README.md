# RadTempo

A per-study reading timer for the radiology workstation: F4 starts a study,
F12 signs it. It reads the exam from PowerScribe, shows your focus "par",
counts today's IVU against your goal, nudges you to take breaks, and keeps a
CSV history with an analytics dashboard.

## Get it

From the **[radtempo-latest](https://github.com/Parzival-503/radtempo/releases/tag/radtempo-latest)** release. Each is one file:

- **RadTempo-Setup.exe** - installs for your Windows user only. No
  administrator rights, a Start menu entry, starts with Windows.
- **RadTempo-Portable.exe** - nothing is installed. Put it somewhere
  permanent (Documents) and double-click it. For PCs that block installers.

The first time it runs it looks for the history of the classic AutoHotkey
version (Documents, Desktop, OneDrive) and offers to keep using it. History
and settings live in `%APPDATA%\RadTempo` unless you point it elsewhere
(Settings > Data); a OneDrive folder lets every workstation share one history.

Right-click the timer (or click the tray icon) for everything else. To show
your shift, paste your own QGenda calendar link in Settings > Schedule; your
hourly rate (for the dollar figures) goes in Settings > Money. Both stay on
your PC, in your settings file.

**Wellness** (right-click > Wellness) has three modes, switched with one
click. *Workout* (the default): after every hour at the desk, a card with a
5 or 10 minute workout, one move a minute. It waits for the study on screen
to end, then stays until you press Done or Snooze, chimes now and then while
it waits, and never closes by itself. Start runs a timer through the moves.
*Light*: nudges only, a 20-second "look far" every 20 minutes and a stand-up
nudge every hour. *Deep focus*: for grinding, a 2-hour block with short gaps
between studies earns a reward break, and nothing else interrupts. Each
mode's numbers can be changed in Wellness settings and put back with one
button. Your reward list stays private: the screen says "Reward time" unless
you choose to show the names.

**Goal pace**: with a daily goal and your schedule's shift times, click the
IVU on the timer to see where the goal says you should be by now, how far
ahead or behind you are, what each remaining hour needs, and a checkpoint for
every hour of the shift. *Even* spreads the goal evenly over the shift; *My
rhythm* spreads it the way your own past shifts usually went. The goal
percentage on the timer shows a small up or down arrow during the shift.

**Today & money** (click the IVU, or right-click > Today & money): what the
day has paid so far, where it is likely to end (your usual day before the
shift gets going, today's own pace after), and what the next step is worth,
before tax and take-home (Settings > Money: hourly rate and tax rate). Each
step is one paid hour, so the money follows the day's total, never how fast
one study was read. Counted in your filler exam too: "6 lung screenings to
the next step, about 30 minutes". Between studies the timer's status line
counts down: *12 MORE TO GOAL*, then *3 MORE TO NEXT STEP*. The first study
of the day brings a forecast; the last hour of the shift says when the next
step is within reach.

**Off the worklist**: during your shift, a minute or more at the keyboard in
a code editor, a terminal or a chat app turns the timer orange with a running
clock and what it is costing ("OFF THE WORKLIST 6:40 · −$17"). Dictating never
counts, and neither does your own time after the shift. Click the orange tab
if it is work, and it stays quiet for 30 minutes. The list of programs is in
Settings > Money; only the program's name is read, never what is in it.

**Rewards** (right-click > Rewards) pays a little for each study under par,
each rung of the daily goal and each focus block, up to a weekly cap. It can
track something you are saving for. Losing never costs anything.

For IT and security reviewers: [SECURITY.md](SECURITY.md) lists exactly what
the app watches, stores and connects to.

## Develop

```
npm install
npm start                                        # run the app (Windows; elsewhere without the helper)
npm test                                         # logic unit tests
python3 tools/helper_check.py                    # helper static checks
xvfb-run -a node tests-e2e/run.js                # the real app end to end, screenshots in e2e-shots/
```

`.github/workflows/build-windows.yml` compiles the helper, builds both exes,
tests them on Windows with real key presses, and publishes the release.

- `src/engine/` - the study-timer logic (pure JS, tested)
- `src/main/` - the Electron app: windows, tray, menu, the helper bridge
- `src/ui/` - the timer widget, menu, dialogs, toast, wellness card
- `helper/RadTempoHelper.ahk` - the AutoHotkey v1.1 helper (keys, PowerScribe, PACS, idle time)
- `tools/dashboard/` - the analytics dashboard (shared with the classic)
- `RadTempo.ahk` - the classic single-script version, kept working

See `CLAUDE.md` for how it fits together and the rules it follows.
