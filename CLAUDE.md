# RadTempo: working notes

This repository is public. Nothing that ships, and nothing in this file,
names a person, a hospital or a work link. Commits are made as Avecina Studio.
No real patient information goes into any file, test or commit: use invented
samples.

## Before handing over any change

```
npm test                                          # engine unit tests
python3 tools/helper_check.py                     # helper static checks, must print PASS
python3 tools/ahk_check.py RadTempo.ahk           # the classic script, must print PASS
node tools/dash_harness.js RadTempo.ahk           # must print PASS
python3 tools/build_dashboard.py --check          # the classic's dashboard block is up to date
xvfb-run -a -s "-screen 0 1600x1000x24" node tests-e2e/run.js   # every window; screenshots in e2e-shots/
```

Look at the screenshots before handing over a visual change. Then push and
read the Windows job of `.github/workflows/build-windows.yml`, which publishes
the `radtempo-latest` release only if everything passes.

The dashboard is edited in `tools/dashboard/{tpl.html,app.js}`, then
`python3 tools/build_dashboard.py` rewrites the classic's generated block.
app.js stays ASCII outside strings. Its CSS is one flat sheet: a new class
name must not reuse an existing one (`.cd` is the number tile; the calendar's
day cell is `.cday` since sharing `.cd` squashed every tile).

## Wellness

`src/engine/wellness.js` (the clock), `wellness-prefs.js` (modes, rewards,
tone, the line deck), `wellness-lines.js` (the card's lines);
`test/wellness.test.js` pins the rules below.

- **Strain is time at the desk**, from physical idle time. A break (idle past
  `breakMs`) is the only thing that clears it; dismissing a card does not.
- **Three modes, no more** (the owner found Easy / Eyes / Deep focus / Off
  plus own copies made no sense): **Workout** (default), **Light**, **Deep
  focus**. Each has its own numbers (`MODES[].fields`, clamped, 0 = off where
  the field says so), changed in place in Settings and reset with "Back to the
  usual numbers". No copies, no `.rtmode` files. Old saved prefs migrate in
  `normalize()`: easy -> workout, eyes -> light, off -> focus, an own mode by
  what it had (blockMin -> focus with its numbers).
- **The workout card never goes away by itself.** The owner missed workouts
  because the old card hid itself. Only its own Done / Snooze answer it
  (close / dismiss / skip do nothing), no other card replaces it (`show()`
  brings it back instead), it chimes every 5 min while unanswered at the
  desk, and main lifts it over other topmost windows every 15 s
  (`showInactive` + `moveTop`, never focus). Its clock is desk time since the
  last Done: a break pauses it (a walk is not a workout), 30 min away resets
  it, and when due it waits for the running study to end, 10 min at most.
  Done logs `workout` to `RadTempo_Focus.csv`. Start runs a timer, a move a
  minute (`routine()`: legs and upper body alternate, ends on a stretch).
  Workouts earn no bank points.
- **A focus block judges the gaps BETWEEN studies, never time inside one.**
  Dictation means long idle stretches inside a study are work. A gap longer
  than `maxGapMin`, or gaps adding up past `totalGapMin`, end the block with a
  gentle note and cost nothing. A break pauses the block (the gap minutes
  before it are given back); a pause longer than `pauseMin` ends it. Deep
  focus has no other reminders.
- **Rewards are private by default**: the card and the widget say "Reward
  time" and the minutes, never the label, unless `showLabel` is on. The log
  (`RadTempo_Focus.csv`: Date, Time, Kind, Minutes) records `block`,
  `reward` or `workout`, never which reward.
- **The card never takes focus** (dictation goes on) and is never a modal
  box. Only cards that ask for nothing close by themselves (look far, a
  confirmation, a waiting reward); the stand-up nudge waits for an answer or
  a break. Lines are dealt from a shuffled deck saved in the prefs, so none
  repeats until all in that tone were shown, across restarts. Tones: Funny
  (funny + tips), Calm (calm + tips), Just the tip. The person's own lines
  join every tone. Lines stay work-safe and no longer than the card fits
  (the test checks lengths).
- Drawings are inline SVG in `src/ui/card/art.js`, animated by CSS and still
  under reduced motion. No image files.

## Goal pace through the shift

Clicking the IVU on the timer opens **Today**, which leads with where the
day's goal says the tally should be by now (`src/engine/pace.js`,
`core.goalPace()`, `test/pace.test.js`).

- **The shift is today's reading blocks with times**, from the schedule,
  merged; a gap between two blocks is not shift time. No goal or no times:
  no pace, and the window says why.
- **Two lines.** *Even* (the default): the goal over the shift's hours.
  *My rhythm*: the goal spread the way past shifts filled up (share of the
  day's IVU signed by each 5% of the shift, averaged over every worked day
  with shift times; needs 5). INI `PaceLine=even|rhythm`, switched in the
  window.
- Ahead / behind has a tolerance (2% of the target, at least 0.5 IVU) and is
  also said in minutes of work at the even rate. The widget's goal pill
  carries a glyph (up / down) during the shift, never colour alone.
- **Once the goal is met the line moves to the next rung**, like the goal
  dialog: a met goal is not a ceiling.
- Past hourly checkpoints show what was signed by then, scaled by today's
  PowerScribe correction (calibrated tally / logged tally) so a correction
  does not make the morning look worse than the afternoon.
- It paces the day's goal, never a study: nothing here touches par.

## Money and the push to read more

`src/engine/money.js` (pure), `leak.js` (the meter), wired in `core.js`
(`moneyInfo()`, `morningLine()`, `countdown()`, `pushCheck()`, `leakTick()`),
`test/money.test.js` and the money test in `test/core.test.js`.

- **Dollars price hours, never a study.** Pay is credits: one paid hour per
  `goalStep` IVU past `goalBase`. So the next step is "+$150", a forecast is
  credits at the likely total, and time off the worklist is minutes at the
  hourly rate. Nothing pays more for a study read faster.
- **The next step is the next rung that pays.** Below the base that is the
  base plus one step: the base itself pays nothing (the first cut showed
  "Next step 60" worth $0).
- Counts are in the **filler exam** (lung screening): its IVU and engaged
  minutes are medians from the log (`fillerStats`), the INI `FillerIVU`
  wins when set, the IVU table is the fallback. Rounded up, never a fraction.
- **Forecast**: before 15% of the shift it is the median of the last 60
  worked days (needs 5), with the middle half as the range; after that
  today's own projection, with the range shrinking as the day fills in.
- Take-home is gross times (1 - `TaxRate`%), shown only when a rate is set.
- **The status line between studies counts down** ("12 MORE TO GOAL", then
  "3 MORE TO NEXT STEP"), but only after a sign's verdict has had 20 s.
- **The morning line** comes at the first F4 of the day; **the push** comes
  once per step, in the last hour of the shift or up to 90 min after it,
  only when the step is reachable (minutes left + 30, or 45 after the end)
  and only to someone at the desk. Early or late start is against the
  median first-open time; more than 2 h apart is a different shift, not
  shown.

### Off the worklist (`leak.js`)

- The helper sends the **name** of the program in front with every poll
  (`&fg=`), never a title. `LeakApps` (INI, Settings > Money) lists what is
  not the work; browsers are left off by default because the work uses them.
- Counts only during the shift (inside today's reading blocks; without shift
  times, while a study is open or within an hour of the last sign) and only
  at the keyboard (physical idle under a minute): **dictating never counts**.
- A quick look is free: nothing shows for 60 s, then the whole stretch
  counts. A stretch ends after 20 s back in other programs, so a glance at
  PowerScribe does not reset it. Each finished stretch is a `leak` row in
  `RadTempo_Focus.csv`; `focusEntries()` leaves them out of the dashboard.
- Clicking the orange tab means "this is work": 30 min of quiet, and the
  stretch so far does not count. Right-click > Settings switches the meter off.

## The reward bank

`analytics.rewardLedger()` is the single place earnings are computed:

```
parPts   = wins + streakBonus * floor(bestStreak / streakEvery)
goalPts  = rungPts * n(n+1)/2            n = goal rungs cleared
focusMul = 0.75 + 0.5 * winRate          scales the goal half only
blockPts = rewardBlockPts * focus blocks earned that day
points   = parPts + goalPts * focusMul + blockPts
dollars  = points * perPoint, capped per ISO week
```

- **Every payout is flat.** A par win never pays more for a bigger margin, a
  focus block never pays more for more studies: either would put a price on
  reading faster, which this app exists to avoid. Losing costs nothing.
- **Earnings are derived from the logs, never stored.** Only cash-outs are
  written (`RadTempo_Rewards.csv`). Nothing counts before `REWARD_START`.
  Nothing is bought automatically.
- The dashboard's `rwDays()` in app.js repeats the same arithmetic; keep the
  two in step. Focus blocks are logged only by the app, so the classic
  `RadTempo.ahk` bank does not include them (its dashboard reads an empty
  focus list and shows 0 blocks).
- "Saving for" (`RewardGoalName`, `RewardGoalAmount` in the INI) only draws a
  progress bar against the balance.

## Checking your work, principles and automatic review

- **Check your work:** run the `verify` skill (`.claude/skills/verify/`) before
  handing over. It is the "Before handing over" list above plus looking at the
  screenshots and the Windows job.
- **Principles:** `docs/PRODUCT.md` (what the app is for), `docs/DESIGN.md`
  (how it should look and behave) and `docs/SECURITY.md` (threat model; the
  root `SECURITY.md` stays the IT-facing account). Read the relevant one
  before product, UI or safety work.
- **Automatic review:** `.github/workflows/claude-review.yml` reviews every PR;
  `claude.yml` answers `@claude` in PR comments. Both need the
  `CLAUDE_CODE_OAUTH_TOKEN` repo secret and skip or fail without it.
