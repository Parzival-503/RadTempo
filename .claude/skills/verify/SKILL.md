---
name: verify
description: Check a RadTempo change end to end before calling it done - engine tests, helper and classic-script checks, the dashboard, every window under a virtual screen, then the Windows job. Use after any change and before saying it works.
---

# Verify a RadTempo change

Run these in order from the repo root. Stop at the first failure, fix it, and
re-run only what failed.

```
npm test                                          # engine unit tests
python3 tools/helper_check.py                     # helper static checks, must print PASS
python3 tools/ahk_check.py RadTempo.ahk           # the classic script, must print PASS
node tools/dash_harness.js RadTempo.ahk           # must print PASS
python3 tools/build_dashboard.py --check          # the classic's dashboard block is up to date
xvfb-run -a -s "-screen 0 1600x1000x24" node tests-e2e/run.js   # every window; screenshots in e2e-shots/
```

Then **look at the screenshots** in `e2e-shots/` for every window you touched.
A passing run with a broken-looking window is not done.

Last, push and read the **Windows** job of `.github/workflows/build-windows.yml`,
which publishes the `radtempo-latest` release only if everything passes.

When you report back, say plainly which of these ran and passed, and which
could not run.
