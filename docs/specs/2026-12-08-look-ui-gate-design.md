# Look: a UI verification gate design

Date: 2026-12-08
Status: approved (Adnan in chat, 2026-12-08), built and merged on master as 6a672b9. Updated 2026-12-08 to describe the code as built on master, including 548df1b (the scripts run when started through a linked skill directory) and cb2909b (host browser JPEG screenshots and the Claude in Chrome procedure).

Decision records: ADR-0027 (look, its drivers, the helper interface, the budget raise, and look-browser in CI, with its 2026-12-08 amendment), ADR-0003 and ADR-0009 (the tier 2 slot), ADR-0014 (check-all steps and budgets), ADR-0021 (the quarterly upstream review), ADR-0025 (PROVENANCE Changed lines). Glossary: CONTEXT.md, section Look.

## Problem statement

Lucy proves work with commands: verify demands a command's output before any completion claim, and unlazy turns substantial work into a ledger of runnable gates. Neither could see an app. A change a user sees in a running app was declared done on tests and code reading alone, and verify listed "screenshot looks right" as insufficient evidence without offering anything better. inspect's checklists carry `[browser]` items (focus on error, five table states, mobile layout, keyboard use) that every inspection reported as Not verified, because nothing in Lucy ran the app. The most visible failures, a broken layout on mobile, a console error on load, a flow that dead-ends, reached Adnan instead of being caught before the agent said done.

## Solution

A model-invoked skill, look, runs the project's web or Electron app, walks the changed flow end to end, captures every step at desktop and mobile widths, and judges each screen against expectations written before the first capture. Hard signals (console errors, page errors, failed requests) fail a run on their own. The constitution has one gate line, so look runs before any claim that a user-visible change is complete, and inspect hands its `[browser]` items to look whenever the project has an app profile. Either a Playwright script or the host's own browser tools drive the browser; both leave the same look run record, and the Playwright run can be repeated as an unlazy check. Anything look cannot run is reported as Not verified, never as a pass.

## User stories

1. As Adnan, I want the agent to look at the running app before it tells me a UI change is done, so that visible breakage is caught before I see it.
2. As Adnan, I want expectations written down before any screenshot is taken, so that the agent cannot rationalize whatever it happened to see.
3. As Adnan, I want every captured screen judged expectation by expectation with a one-sentence reason and the screenshot path, so that I can check a verdict in seconds.
4. As Adnan, I want console errors, uncaught page errors, and failed or 4xx/5xx requests to fail a run regardless of how the screens look, so that a pretty screen over a broken request does not pass.
5. As Adnan, I want each step captured at 1280 px and 375 px, so that mobile layout failures are caught by default.
6. As Adnan, I want a run to cover the changed flow from entry to end plus the screens that share the changed components, so that a regression next door is caught without a full app sweep on every change.
7. As Adnan, I want to ask for a sweep of the whole app by name, so that I can audit everything when I choose to.
8. As Adnan, I want look to discover how to start my app the first time and remember it in an app profile, so that later runs, including autonomous ones, start the app on their own.
9. As Adnan, I want look to reuse a dev server that is already running and to stop only the servers it started, so that it never kills my own session.
10. As Adnan, I want the app profile to hold only test values taken from the project's seed, fixture, or example files, so that no real credential is ever stored or typed.
11. As Adnan, I want look to ask me only for what it cannot find, such as a missing test login, so that setup costs me one answer, not an interview.
12. As Adnan, I want look to use the project's own Playwright when it has one and a pinned Playwright through npx otherwise, without touching package.json, so that my project's dependencies stay mine.
13. As Adnan, I want to be asked before any browser binary is downloaded, so that nothing large lands on my machine unasked.
14. As Adnan, I want look to drive my real browser through the host's tools when the app needs it (SSO, an extension, a profile), so that apps Playwright cannot reach are still verified.
15. As Adnan, I want a host browser run and a Playwright run to leave the same record, so that every caller reads one format.
16. As Adnan, I want a host browser run to mark whatever it could not capture, such as the console, as not captured, so that a missing signal never reads as a clean one.
17. As Adnan, I want look to report findings and leave fixes to the caller, so that the judge and the builder stay separate.
18. As Adnan, I want a failing run to stay failing until a new run passes, so that a fix is proven the same way the failure was found.
19. As Adnan, I want an expectation changed after a run has seen the screen to invalidate that run and record why, so that moving the goalposts is visible.
20. As Adnan, I want no automatic retries of a failing step, so that flakiness is reported rather than hidden.
21. As Adnan, I want a step that times out to fail with a screenshot taken at the timeout, so that I see where it stuck.
22. As Adnan, I want inspect's `[browser]` items turned into look expectations, carrying their inspect ids and fix-by pointers, whenever an app profile exists, so that those items stop being Not verified by default.
23. As Adnan, I want inspect to keep reporting `[browser]` items as Not verified when no app profile exists, so that nothing changes for projects look cannot start.
24. As Adnan, I want a plan task that changes visible UI to carry a pair of look gates in its ledger, so that execute and finish prove UI tasks like any other.
25. As Adnan, I want the runnable look gate to re-run the Playwright script, check coverage of every step and viewport, and check that the judged run is fresh for the current code and scenario, so that `--reverify` repeats real work.
26. As Adnan, I want the model's verdict to sit in a manual gate pointing at the verdict file, so that the ledger never pretends a command judged the screens.
27. As Adnan, I want verify's failures table to name what "UI change done" requires, so that the evidence rule is written where the agent looks.
28. As Adnan, I want look to say Not verified, with the reason, when the app does not start, Playwright and a capturing host browser are both unavailable, a browser download is declined, or the host cannot show images to the model, so that verify cannot claim done on missing evidence.
29. As Adnan, I want the scenario and Playwright script kept under .lucy/ and reused by later runs, and moved into my project's e2e tests only through promote, so that my repository changes only when I decide.
30. As Adnan, I want only the last five runs of each scenario kept, plus the newest judged one, so that screenshots do not pile up and the run a gate relies on survives.
31. As Adnan, I want look to work the same way in Claude Code, Codex, OpenCode, and Antigravity, so that switching hosts does not change what done means.
32. As Adnan, I want Electron apps verified through the same scenario and record, so that desktop apps built on web tech are covered.
33. As Adnan, I want look itself tested without a browser in every check-all run and with a real browser on CI's Linux leg, so that the gate does not rot.

## Architecture

Look is one skill with two scripts behind it and one record format between them. Everything look writes in a project lives under `.lucy/look/`.

**The skill text** (skills/look/SKILL.md) owns the process in eight steps: app profile, scope, scenario, driver, run, verdict, report, and the gate pair for ledgers. It is model-invoked because the constitution's gate line must reach it unasked and inspect calls it mid-flow; it takes tier 2's fifteenth slot of sixteen (ADR-0027). Before its first write it runs `git check-ignore -q .lucy/` and, when the directory is not ignored, appends `.lucy/` to .gitignore and proposes that one-line commit.

**The scenario** (`.lucy/look/<slug>/scenario.md`) is the shared input: numbered steps (`## S<n>: <title>`), under each step the expectations its screen must meet (`- S<n>.E<m>: <text>`), and `Signal:` lines declaring the hard signals the step is meant to produce. Each expectation is a statement a screenshot can prove false ("the cart lists 2 items and a total of 40,00 KM", never "looks good"). Expectations that come from inspect end with `(inspect <id>, fix by <pointer>)`. The parser is strict: an expectation under the wrong step, a duplicate id, or a malformed `Signal:` line is an error. references/scenario.md holds the format. A scenario covers the changed flow from entry to end plus every screen that renders a changed component, found by following each changed component's imports outward to the routes that use it; a sweep of the whole app's main screens happens only when Adnan asks for it by name. The scenario is written before the first capture, and its digest (sha256 of the file with line endings normalized to LF, so a CRLF copy keeps its digest) goes into every run record.

**The helper** (scripts/look.mjs) runs a scenario's Playwright script. It exports `runScenario(scenarioDir, opts)` and runs as `node look.mjs <scenario dir>` or `node look.mjs --probe [<scenario dir>]`. The script exports `default async ({ page, step, values, baseURL })`; the helper calls it once per viewport with a fresh page, and `step(id, action)` runs the action under the step timeout (15 s), takes a full-page screenshot after it or at the timeout, and tags every hard signal with the step and viewport current when it arrived. The script imports nothing from look, so a stored script never holds a path into a host's plugin cache (ADR-0027). The helper has no dependencies of its own. Two of its lib/ modules are its alone:

- lib/playwright.mjs resolves Playwright from the project first (`playwright`, then `@playwright/test`, then `playwright-core`, through `createRequire` on the project's package.json), else the pinned version through `npm exec --yes --package=playwright@1.61.1 -- node lib/npx-bin.cjs`, run from the OS temp dir so the project's npm config plays no part. npx-bin.cjs prints the npx cache's `node_modules/.bin` entry, so the cache hash is never hardcoded. On Windows npm is npm.cmd, which Node spawns only through cmd.exe with the arguments joined unquoted, so the program is a shipped file rather than `node -e` text and its path is the one quoted argument. It never touches package.json.
- lib/app.mjs parses the app profile and owns the app's lifecycle. A URL that already answers (any HTTP status) is reused and left running. Otherwise `start` is spawned through the shell, detached on POSIX, and look waits for the ready signal within the profile's timeout. Look stops only what it started: the process group with SIGTERM, then SIGKILL, on POSIX, and `taskkill /pid <pid> /T /F` on Windows. `start` runs only when the profile has a `url`; an Electron profile without one is launched by Playwright alone, because Electron needs no server and look does not guess at build steps.

Both scripts share the rest (scenario, fingerprint, record, runs, signals, entry). lib/signals.mjs listens for console errors, uncaught page errors, responses of 400 or above, and failed requests, and matches them against the scenario's declarations (see Implementation decisions); the checker uses its matching. lib/entry.mjs, also used by the test fixture app, decides whether a script is the one node was started with by comparing real paths. Node resolves symlinks for `import.meta.url` but not for `process.argv[1]`, and hosts reach look through a linked skill directory (~/.claude/skills/look, Antigravity's plugin link); before 548df1b both scripts printed nothing and exited 0 there.

`--probe` prints `LOOK-READY playwright <version> <project|npx>` when Playwright resolves and, for a web profile, Chromium launches. Otherwise it, like a run, prints `LOOK-NOT-VERIFIED <reason>` and exits 3.

**The checker** (scripts/look-check.mjs) is the command-line seam unlazy and the host browser driver use. Its checks are flags on one scenario directory and combine:

- `--record <run dir> --driver <name> [--signals <file>]` writes `record.json` for a host browser run from the screenshots saved under `desktop/` and `mobile/` (`S<n>.png`, `.jpg`, or `.jpeg`). The scenario directory is the run's grandparent. Console, page errors, and requests are listed as not captured unless the signals file gives them; a key present means captured. Signals come in a file, not inline JSON, because inline JSON breaks on quoting across cmd.exe and sh.
- `--coverage` checks that the newest run captured every scenario step at every viewport the target needs.
- `--fresh` checks the newest judged run (one with `verdict.md`): its fingerprint must equal the current one and its scenario digest the current scenario.md's.
- `--rerun` runs the scenario's script through the helper, loaded by dynamic import, then checks coverage and unexpected hard signals on the new run. Without `script.mjs` it fails: a host browser run yields only the manual gate.

It prints `LOOK-OK <checks>` only when every requested check holds; otherwise one `LOOK-FAIL <check>: <reason>` line per failure and exit 1, with `LOOK-OK` rewritten inside any failure text so a path cannot fake the token. Usage errors exit 2. Paths print with `/`. It never judges a screenshot.

**The fingerprint** (lib/fingerprint.mjs) is the project's HEAD (or `no-head` in a repository without commits) plus a sha256 over `git diff HEAD --binary` (`git diff --cached` before the first commit) and every untracked, non-ignored file's path and content, all outside `.lucy/`. Staged and unstaged edits both count, a symlink counts by its target, and `.lucy/` is excluded even when it is not git-ignored. Outside a git repository there is no fingerprint, and freshness fails with that reason.

**Runs** (lib/runs.mjs) live in `<scenario dir>/runs/<UTC time>/`, named by the ISO time with `-` for `:` and `.`, so names sort as times on every file system; a clock behind the newest run still yields a name that sorts after it. Pruning keeps the last five runs and never removes the newest judged run, however old.

**Data flow.** The app profile (discovered once, reused) feeds the scenario (written before capture), which a driver walks (Playwright through the helper, or host browser tools then `--record`). The driver leaves the run record (screenshots, hard signals, fingerprint, scenario digest, driver). The model then opens every screenshot with the host's image tool and writes the verdict, marking each expectation pass, fail, or not verifiable with a reason and the image path. The report gives the counts, every failure with its screenshot, and every Not verified with its reason.

**Driver choice.** SKILL.md step 4 runs `--probe`. Playwright drives when it is ready. On `browser download needed` the agent asks before running the install command the probe line names: `npx -y playwright@<pin> install chromium` for the npx Playwright, or `npx playwright install chromium` from the project root for the project's own, so the download matches the Playwright that will use it. A host browser drives when the probe reports anything else, when a download is declined, or when the app needs Adnan's real browser (SSO, an extension, a profile). A host browser counts only if it saves screenshots to files. references/drivers.md holds each host's tools and procedure:

- Claude in Chrome is confirmed by a live run. It saves a viewport-only JPEG, and its window cannot reach a 375 px viewport, so expectations that need 375 px are not verifiable there and Playwright stays the driver for phone layouts (ADR-0027's amendment).
- The Codex app's browser and OpenCode's desktop browser count when they save the screenshot to a file; Antigravity's browser subagent counts when told to save each screenshot to the step's path.
- Claude Code's desktop Browser pane returns screenshots inline only, so it serves exploration, never a run.

references/drivers.md holds the host browser procedure. Electron runs only on the Playwright driver.

**Error handling.** Every failure to observe ends as Not verified with a reason, never a pass:

- no app profile, one that names neither `url` nor `electron` or fails to parse, or a `url` that does not answer with no `start`
- a missing or invalid scenario.md
- the app does not reach its ready signal within the profile's timeout, or its start command exits (the reason carries the last 40 log lines)
- no Playwright, a browser download needed or declined, or a browser that does not launch
- an Electron entry that does not exist, or a project without the `electron` package
- no `script.mjs`, or one that does not export a default function
- a host that cannot show an image file to the model (Codex review sessions turn `view_image` off), which makes every expectation not verifiable. The model never judges a screen from the DOM, the accessibility tree, or the page text in its place.

A step that times out has status `timeout`, and one whose action throws has status `error`; either keeps its screenshot and stops that viewport, and every later step there is `not-run`. Nothing retries. A run is green only when every expectation passes, no unexpected hard signal was seen, and `look-check` printed `LOOK-OK`.

## Implementation decisions

- Skill `look`, model-invoked, with SKILL.md, scripts/look.mjs, scripts/look-check.mjs, scripts/lib/ (scenario, fingerprint, runs, record, signals, playwright, app, entry, npx-bin.cjs), references/ (scenario, drivers, app-profile, electron), templates/ (app, scenario, verdict), agents/openai.yaml, and PROVENANCE.md, whose `## Tier` section names the constitution gate and inspect's mid-flow call. It is original to Lucy; Playwright (Apache-2.0) is loaded at run time and never shipped.
- Description: "Use before claiming that a change a user sees in a running web or Electron app is done, or when inspect, craft, or execute hand over browser checks: write the scenario first, run it in a browser, capture desktop and mobile screens, judge each expectation from the screenshots."
- Constitution (skills/using-lucy/SKILL.md): the gate line "About to say a change a user sees in a running web or Electron app is complete: apply look.", and `look/` in the working-area list. The file is 2,630 bytes, so the constitution budget rose from 2,600 to 2,700 bytes (ADR-0027, ADR-0014).
- verify: a failures-table row "UI change done", requiring "A look run: every expectation passes, no unexpected hard signal, and `look-check --fresh` prints LOOK-OK for the current code"; "Screenshot looks right, tests pass" stays in the not-sufficient column.
- inspect: a step "3. Browser checks" between the reviews and the report. The forms, tables, and details reviewers list each `[browser]` item under "Browser checks" with its id, what it checks on the item's screens, and its fix-by pointer, and their reply line counts them. When the project has `.lucy/look/app.md`, inspect collects every browser check of the inspection into one scenario, one step per screen with each check as an expectation carrying its id and fix-by pointer, and invokes look through the host's skill mechanism. A fail comes back as a finding with its screenshot path, a pass closes the item, and not verifiable stays Not verified with look's reason. Without an app profile every browser check is Not verified.
- plan: a task that changes what a user sees in a running web or Electron app carries the look gate pair in its Gates ledger; look's step 8 gives both. execute and finish need no change: they already re-verify ledgers.
- unlazy: references/gates.md has "Prove a UI change with look". The runnable gate is titled "the look run for <slug> covers every step on the current code with no unexpected hard signal" (no digits and not "look at", so gate-lint passes it), runs `node "<skill-dir>/../look/scripts/look-check.mjs" --rerun --fresh .lucy/look/<slug>`, and expects `LOOK-OK`. The manual gate "The look verdict for <slug> passes every expectation" carries the verdict path as evidence. A host browser run yields only the manual gate. After a fix the runnable gate stays red until look has run and been judged again.
- verify's, plan's, and unlazy's PROVENANCE Changed lines name their look edits (ADR-0025).
- Working area, all under .lucy/ and never committed:
  - `.lucy/look/app.md`: the app profile. Keys `start`, `url`, `ready` (`url` or `log /<regex>/<flags>`), `timeout` (seconds, default 60), `electron`, then "Reaching the test state" steps and a "Test values" table with Name, Value, and Source columns. references/app-profile.md holds the keys and how to discover them.
  - `.lucy/look/<slug>/scenario.md` and, for the Playwright driver, `script.mjs`.
  - `.lucy/look/<slug>/runs/<time>/`: `desktop/S<n>.png` and `mobile/S<n>.png` (`window/S<n>.png` for Electron; a host browser may save `.jpg` or `.jpeg`), `record.json`, `verdict.md`, and for a host browser run `signals.json`.
- Viewports: desktop 1280x800 and mobile 375x812 with `isMobile` and `hasTouch`, device scale 1, full-page screenshots. Electron has one viewport, `window`, at the app's own size.
- Electron: Playwright launches the binary the project's own `electron` package exports, with the profile's entry as its argument and the project root as cwd. Without that `executablePath`, Playwright looks for electron beside its own copy, which for the npx Playwright is never the project. The probe skips the Chromium launch for an Electron profile. references/electron.md has the rest.
- `record.json` (version 1) holds the scenario digest, the driver (`playwright` or the host tool's name), the target (`web` or `electron`), the viewports, each step's status (`captured`, `timeout`, `error`, `not-run`) and screenshot per viewport, the hard signals with step, viewport, and an `expected` flag, the `notCaptured` list, the fingerprint, and the timestamp. A Playwright run also records `errors` (an action that threw, a failed screenshot, a script error outside a step) and `playwright` (version and source). lib/record.mjs's header comment is the reference. Coverage takes the required viewports from `target`, never from the record's own list, so a record cannot pass by leaving a viewport out.
- Hard signals: a request that fails with `net::ERR_ABORTED` is recorded as aborted and never fails a run, because navigation aborts requests routinely. Every other failed request and every response of 400 or above fails unless its own step declares it. `Signal:` takes a three-digit status, so a request that fails with no response cannot be declared: a refused or DNS-failed request is breakage, not an expected answer. A declared status of any code also covers the "Failed to load resource" console line Chromium prints for that response, since Chromium prints it for 5xx too. A declared 404 does not cover a 500 on the same URL, and a signal outside every step is unexpected.
- `verdict.md` follows templates/verdict.md: a table with one row per expectation (id, pass, fail, or not verifiable, a one-sentence reason, the screenshot paths), the unexpected and not-captured hard signals, a "Changed after capture" section naming any expectation edited after capture and why (which invalidates the run), and a result line with the counts and look-check's output.
- The Playwright pin is `PLAYWRIGHT_VERSION = "1.61.1"` in look.mjs and the Chromium install line in .github/workflows/check.yml; a look test fails when they differ. docs/model-release-audit.md part 3, step 8, reviews the pin each quarter (ADR-0021).
- ADR-0027 records the decision; it amends ADR-0003 (tier 2 holds 15) and ADR-0014 (two steps, the budget). README lists look among fifteen model-invoked skills, and AGENTS.md's check-all line names look-browser's rule.
- check-all gains two steps, 18 in all. `look` runs `node --test skills/look/tests/*.test.mjs` every time. `look-browser` follows unlazy-full's rule (CI, `--full`, `--only` naming it, or uncommitted changes under skills/look/, through a shared `skillChanged`), runs `look.mjs --probe` first, and turns a failed probe into a skip carrying the probe's line, which CI fails on Linux. On Windows CI, detected by `RUNNER_OS` with a `process.platform` fallback, it warns instead, because that leg installs no browser and CI fails a skip. CI installs Chromium for the pinned Playwright on Linux only. CI downloads no Electron (see Testing decisions).
- check-all removes `NODE_TEST_CONTEXT` from its own environment before running steps. Under `node --test` an inherited value made a child `node --test` report to the outer runner and exit 0 whatever its tests did; this reaches every test step, not only look's.

## Testing decisions

- **Browserless suite** (`look` step, skills/look/tests/*.test.mjs), with git fixtures built in temp directories:
  - scenario: steps, expectations with inspect ids, and signals; an expectation under another step, a duplicate step, and a scenario with no steps are errors; the digest changes with one expectation
  - fingerprint: equal when unchanged, a tracked edit, a staged edit, an untracked file and an edit to it, `.lucy/` ignored even when not git-ignored, a commit with an unchanged tree, a subdirectory, no HEAD, outside git
  - runs: naming, newest and newest judged, pruning that keeps the judged run, ordering under a slow clock
  - record: coverage per step and viewport, `target` driving the required viewports, every non-captured status, signal matching (aborted, declared 404 and its console line, own step only, 404 versus 500, outside every step), rejected records
  - look-check: LOOK-OK only on full success, freshness on the newest judged run, an edited expectation going stale, combined failures, the token never in a failure line, `--rerun` with a stubbed helper, `--record` with and without signals and with JPEG files, exit codes, forward-slash paths
  - helper: profile parsing, viewports, the Electron binary and launch options, the stop command per platform, resolver order with stubbed lookups, the npx command's shape on Windows and elsewhere, the npx-bin script, the download advice per Playwright source, and signal tagging
  - app lifecycle: start, wait, and stop, a timeout, and a start command that exits; the bounds are generous because process start-up on the development Mac can stall for tens of seconds while other test files create git repositories
  - the gate pair passes gate-lint; each script runs through a linked directory; CI's pin equals `PLAYWRIGHT_VERSION`
  These catch contract drift in the record, the checker, and the helper's decisions; they miss anything about real browsers.
- **Browser suite** (`look-browser` step, skills/look/tests/browser/): a Node http fixture app with a clean page, a page that logs a console error, one whose request returns 500, a narrow layout, a declared 404, and a slow page that times out. One scenario walks it. The tests assert screenshots at both widths, each signal on its step, the timeout step's screenshot with later steps `not-run`, the declared 404 and its console line not failing while the console error and the 500 do, a running server reused and left running, a `look-check --rerun` round trip, and both probe outcomes (the npx pin, and a browser download needed). It catches helper regressions and Playwright upgrades; it misses host browser drivers.
- **Electron** is covered by browserless unit tests and a manual run on a real Electron project; CI downloads no Electron.
- **Trigger evals**: `look-fires` (a user-visible UI change about to be called done) and `look-near-miss` (a backend-only change: verify fires, look stays silent). The Claude Code suite ran against its baseline after the description and constitution change: both cases 3 of 3. Only the Claude Code suite was run for this change (evals/trigger/baseline.md).
- **inspect tests** keep passing; the reviewer edits carry no new scan rule.
- **Manual end-to-end**: one real look run per host against a real project, confirming the model saw the screenshots; one Electron run; one Claude in Chrome run. Claude Code, OpenCode, Antigravity, Electron, and Claude in Chrome passed on 2026-12-08; Codex was not run (usage limit). The checklist lives under .lucy/ and is not committed. Those runs found the linked-directory bug (548df1b) and the Chrome limits (cb2909b, ADR-0027's amendment).
- Prior art: unlazy's split between fast suites and its slow suite, and inspect's fixture-based scan tests.

## Known limits

- A project whose only Playwright is `playwright-core` is told to run `npx playwright install chromium`, which fetches the latest `playwright`'s Chromium rather than the project's version. The user is still asked first and the next probe fails the same way, so nothing passes falsely. The resolver does not record which project package it matched.
- A script that fails to import, does not export a function, or whose viewport fails to open leaves a run directory with no `record.json`; the next `--coverage` fails closed with "the run has no record.json".
- A dev server look started outlives a look process that is killed (Ctrl-C, a timeout); the next run reuses it and does not stop it.
- `--record` keeps every request it is given and compares statuses as numbers, so a pasted 200 or a string status becomes an unexpected signal. drivers.md tells the agent to keep only failed requests.
- `--probe` with a scenario directory takes the project root from the working directory, not from the scenario.
- `resolveElectron` reports "electron is not installed" also when electron is installed but its binary was never downloaded (pnpm blocking build scripts, `ELECTRON_SKIP_BINARY_DOWNLOAD`). It resolves from the git top level, so a non-hoisted monorepo with electron only in a sub-package gets the same reason, and `createRequire` can also find an electron in an ancestor `node_modules` or `NODE_PATH`.
- On Windows, cmd.exe expands `%VAR%` inside the quoted npx-bin.cjs path, and Node 24 and later print DEP0190 for `shell: true` with an argument array. The cmd.exe path is not exercised in CI. Either ends in Not verified, never a crash.
- The stale-run line names the same commit twice when only uncommitted changes differ.
- The tests leave their `mkdtemp` directories behind.

## Out of scope

- Native apps: iOS simulator, Android, Tauri, Godot, and native desktop toolkits.
- Pixel-diff visual regression against approved baselines.
- Firefox and WebKit; Chromium only.
- Adding Playwright or test files to the project, except through promote.
- look fixing what it finds.
- Accessibility auditing beyond the expectations inspect hands over (no axe run).
- Performance measurement (load times, Web Vitals).
