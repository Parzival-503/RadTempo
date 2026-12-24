# What RadTempo is for

A per-study reading timer for the radiology workstation. F4 starts a study,
F12 signs it. It shows a focus "par", counts the day's work against a goal,
nudges breaks, and keeps a history with a dashboard.

## Who uses it

The owner, during reading shifts, glancing at it between studies. It has to
be readable in a second and never get in the way.

## What matters most

1. **Never interfere with reading.** F4 and F12 always pass through to
   PowerScribe unchanged. The timer never steals focus or types anything.
2. **Counts are right.** Studies, time and IVU must match what really
   happened; a wrong count is worse than none.
3. **History is never lost.** The CSV history survives updates, and the
   classic AutoHotkey version's history is kept.
4. **Gentle, not nagging.** Wellness cards wait for the study to end and are
   easy to snooze. Three modes, no more.
5. **Nothing leaves the PC** except what the user sets up (their own shift
   calendar link). See SECURITY.md.

## What it is not

Not a productivity report for anyone else, not a store of patient data.
