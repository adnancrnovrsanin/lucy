# 0027: look is the gate for changes a user sees

Date: 2026-12-08
Status: accepted; amends ADR-0003 (tier 2 holds 15 of its 16 slots) and ADR-0014 (steps look and look-browser, constitution budget 2,700 bytes)

## Context

Lucy proves work with commands: verify wants a command's output before any completion claim, and unlazy turns substantial work into runnable gates. Neither can see a running app. A UI change was called done on tests and code reading, verify listed "screenshot looks right" as insufficient without naming what suffices, and inspect reported every `[browser]` checklist item as Not verified because nothing ran the app. The look spec (approved 2026-12-08; promote moves it from .lucy/specs/ to docs/specs/) has the user stories.

## Decision

- **A model-invoked skill, look, takes tier 2's fifteenth slot.** The constitution's gate line ("About to say a change a user sees in a running web or Electron app is complete: apply look.") has to reach it unasked, and inspect calls it mid-flow for its `[browser]` items. Both are ADR-0009's reasons for a listing slot.
- **Expectations are written before the first capture.** A scenario's steps and expectations are fixed before any screenshot exists, so the judge cannot fit the goal to whatever it saw. The scenario's digest is in every run record, and `look-check --fresh` fails when an expectation changed after the judged run.
- **Two drivers, one record.** The Playwright driver runs a script through look's helper and records console errors, page errors, and failed or 4xx/5xx requests itself. A host browser (Claude in Chrome, the Codex app's browser, OpenCode's, Antigravity's subagent) counts only when it saves screenshots to files; `look-check --record` writes the same record.json from them and lists each signal the host could not read as not captured. A browser that shows screenshots only inline, such as Claude Code's Browser pane, is for exploration.
- **Not verified is never a pass.** An app that does not start, no driver, a declined browser download, or a host that cannot show the model an image each end the run as Not verified with the reason. A step that times out fails with its screenshot. Nothing retries.
- **The helper calls the script.** script.mjs exports `default async ({ page, step, values, baseURL })`; the helper runs it once per viewport, and `step(id, action)` runs the action under the step timeout, screenshots after it, and tags every hard signal meanwhile with the step. This replaces the spec's open, page, shot, finish interface: the script imports nothing from look, so a stored script never holds a path into a host's plugin cache and runs wherever look is installed.
- **A command proves capture; the model proves the screens.** The runnable gate `look-check --rerun --fresh` re-runs the script, checks every step at every viewport and every hard signal, and checks the judged run's code fingerprint and scenario digest. The verdict stays a manual gate whose evidence is verdict.md, because no command can judge a screenshot.
- **The constitution budget rises from 2,600 to 2,700 bytes.** The gate line and `look/` in the working-area list take it from 2,529 to 2,630 bytes. A gate line is the only reach the constitution has, and cutting another gate to make room would trade one unprompted check for another.
- **look-browser runs on the Ubuntu CI leg only.** CI installs Chromium for the pinned Playwright (1.61.1) on Linux. On Windows CI the step warns rather than skips, because CI fails a skip. Locally it follows unlazy-full's rule: `--full`, `--only look-browser`, or uncommitted changes under skills/look/. The browserless `look` suite runs everywhere, every time. Electron is proven by a browserless unit test and one manual run on a real project; CI downloads no Electron.

## Consequences

- Tier 2 holds 15 skills, one under the ceiling. The next model-invoked skill means removing one or amending ADR-0003.
- verify's failures table names what "UI change done" requires, plan gives a UI task the look gate pair, and unlazy's gates reference carries it as a template. execute and finish need no change: they already re-verify ledgers.
- inspect's `[browser]` items become look expectations under their ids and fix-by pointers when the project has `.lucy/look/app.md`; without one they stay Not verified, so nothing changes for a project look cannot start.
- The Playwright pin in look.mjs and check.yml moves together; a look test fails when they differ. The quarterly upstream diff (docs/model-release-audit.md, part 3) reviews it.
- Everything look writes stays under `.lucy/look/`. A scenario or script reaches the project's own e2e tests only through promote.
- What only a live host can show is left to the e2e checklist: each host's real run with the model seeing the PNGs, Claude in Chrome's saved screenshot (taken here from its tool schema; the extension was not connected while this was built), and one Electron run.

## Amendment, 2026-12-08

The live Claude in Chrome run confirmed that `save_to_disk` saves a screenshot `look-check --record` can record, and showed three limits the tool schema did not. The saved file is a JPEG, so `--record` also counts `S<n>.jpg` and `S<n>.jpeg`. The window does not shrink below a 606 px viewport, so on Chrome the mobile expectations that need 375 px are not verifiable, which keeps Playwright the driver for phone layouts. Console and network tracking start at the first read, so the driver reads both once before opening the app. references/drivers.md carries the procedure.
