---
name: look
description: "Use before claiming that a change a user sees in a running web or Electron app is done, or when inspect, craft, or execute hand over browser checks: write the scenario first, run it in a browser, capture desktop and mobile screens, judge each expectation from the screenshots."
---

# Look

Look is the gate between "the code is written" and "the user sees it working". It runs the app, walks the changed flow, captures every step at 1280 px and 375 px, and judges each screen against expectations written before the first capture. Console errors, uncaught page errors, and failed or 4xx/5xx requests fail a run however the screens look.

Look reports; the caller fixes. Anything look cannot observe is **Not verified**, with its reason, and Not verified is never a pass.

Paths below: `<skill-dir>` is this skill's directory, `<slug>` names the flow (`checkout`, `settings-profile`), and everything look writes lives under the project's `.lucy/look/`. Before the first write there, run `git check-ignore -q .lucy/`; if the directory is not ignored, append `.lucy/` to .gitignore and propose that one-line commit.

## 1. App profile

Read `.lucy/look/app.md`. Without one, discover the start command, URL, ready signal, Electron entry, and test values as [references/app-profile.md](references/app-profile.md) says, write the profile from [templates/app.md](templates/app.md), and ask the user only for what the project does not hold, such as a missing test login. Test values come from the project's seed, fixture, or example files and name the file each came from; a real credential never enters the profile.

Done when the profile names how to start the app, how to know it is ready, and every test value the flow needs.

## 2. Scope

The changed flow from its entry screen to its end, plus every screen that renders a changed component: follow the imports of each changed component file outward from the diff to the routes or pages that use them. Sweep the whole app's main screens only when the user asks for it by name.

Done when you can list the screens, for example "cart, checkout, confirmation, plus header (shared CartBadge)".

## 3. Scenario, before any capture

Write `.lucy/look/<slug>/scenario.md` from [templates/scenario.md](templates/scenario.md), in the format [references/scenario.md](references/scenario.md) defines: numbered steps, and under each the expectations its screen must meet, each a concrete observable statement. Declare on its step every hard signal the flow is meant to produce, such as the 404 of a not-found screen. Items handed over by inspect keep their inspect id and fix-by pointer.

Done when every screen in scope has a step and every step has at least one expectation. From here on an expectation changes only by invalidating the run (step 7).

## 4. Driver

Run `node "<skill-dir>/scripts/look.mjs" --probe .lucy/look/<slug>`.

- `LOOK-READY playwright <version> <source>`: the Playwright driver.
- `LOOK-NOT-VERIFIED browser download needed`: ask the user before running the install command the line names, where it says to run it; on a yes, run it and probe again; on a no, try a host browser.
- Any other `LOOK-NOT-VERIFIED`, or an app that needs the user's real browser (SSO, an extension, a profile): a host browser that saves screenshots to files, as [references/drivers.md](references/drivers.md) lists per host.
- Neither: the run is Not verified with the probe's reason; go to step 7.

An Electron app also reads [references/electron.md](references/electron.md).

## 5. Run

**Playwright.** Write `.lucy/look/<slug>/script.mjs` as [references/scenario.md](references/scenario.md) shows, one `step()` per scenario step, then run `node "<skill-dir>/scripts/look.mjs" .lucy/look/<slug>`. It prints `LOOK-RAN <run dir>`, then each step's status per viewport and every hard signal, marked expected or unexpected. `LOOK-NOT-VERIFIED <reason>` means nothing was observed; take the reason to step 7.

**Host browser.** Follow [references/drivers.md](references/drivers.md): save each step's screenshot as `desktop/S<n>.png` and `mobile/S<n>.png` (`.jpg` if the browser saves JPEG) under a new `runs/<time>/` directory, write what the browser let you capture of console and network to a signals file, then run `node "<skill-dir>/scripts/look-check.mjs" --record <run dir> --driver <tool> [--signals <file>] --coverage`.

Done when the run directory holds `record.json`. A step that timed out or threw is a failure with its screenshot; the run is never repeated to make it pass.

## 6. Verdict

Open every screenshot in the run directory with the host's image tool, one at a time, and judge each expectation against the screenshots of its step at every viewport. Write `<run dir>/verdict.md` from [templates/verdict.md](templates/verdict.md): per expectation, pass, fail, or not verifiable, a one-sentence reason drawn from what the screenshot shows, and the screenshot paths. Then the hard signals: every unexpected one is a failure, and every field `record.json` lists under `notCaptured` is Not verified. A host that cannot show an image file to you makes every expectation not verifiable.

Done when every expectation has a line, every screenshot was opened, and `node "<skill-dir>/scripts/look-check.mjs" --coverage --fresh .lucy/look/<slug>` has been run and its output read.

## 7. Report

Report the counts (expectations passed, failed, not verifiable; unexpected signals), every failure with its screenshot path and, for an inspect item, its id and fix-by pointer, and every Not verified with its reason. The run is green only when every expectation passes, no unexpected hard signal was seen, and look-check printed `LOOK-OK`.

Fix nothing and retry nothing here; the caller fixes, then runs look again, and a failure stays a failure until a new run passes. An expectation edited after its screen was captured invalidates that run: say so in the verdict's last section with the reason, and run again with the edited scenario.

## 8. Gates for a ledger

A plan task or unlazy ledger that changes what a user sees carries this pair, filled in for the flow:

```markdown
- [ ] G1: the look run for <slug> covers every step on the current code with no unexpected hard signal
  CHECK: node "<skill-dir>/scripts/look-check.mjs" --rerun --fresh .lucy/look/<slug>
  EXPECT: LOOK-OK
  EVIDENCE: pending

- [ ] G2: The look verdict for <slug> passes every expectation
  EVIDENCE: pending
```

The manual gate's evidence is the verdict path. A host browser run has no script to re-run, so it carries the manual gate only. Scenario, script, and runs stay under `.lucy/`; they move into the project's own e2e tests only through promote.
