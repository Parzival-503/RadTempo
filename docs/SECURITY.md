# Threat model (for whoever changes the code)

The root `SECURITY.md` is the plain account for IT reviewers of what the app
does on a PC. This page is the working list of what we protect and what we
don't over-engineer. Keep both true.

## What we protect

| What | Why it matters | How |
|---|---|---|
| Patient information | Most sensitive thing on the workstation | The accession number is kept in memory only, never written. Only exam title and procedure code are stored. Never in this repo, tests, commits or chats |
| Keystrokes | A keyboard hook could become a keylogger | Only F4, Ctrl+Alt+F4 and F12 are seen, and passed through. `tools/helper_check.py` fails the build otherwise |
| Other programs | The timer must never act on them | The helper never sends keys or messages to another program (checked by `helper_check.py`) |
| The user's calendar link and pay rate | Personal | Stored only in the local settings file |
| The installer | People install it on work PCs | Built only by CI from this public source; published only after the checks pass |

## Public repo rules

This repository is public. Nothing that ships and nothing in the repo names a
person, a hospital or a work link. Commits are made as Avecina Studio.

## What we don't over-engineer

- Code signing (not available).
- Defending against someone already in control of the user's Windows account.

## Checklist for a change

- Does it read anything new from the screen or keyboard, or send anything off
  the PC? Then update the root SECURITY.md in the same change.
- Does any test, sample or screenshot contain real patient data? It must not.
