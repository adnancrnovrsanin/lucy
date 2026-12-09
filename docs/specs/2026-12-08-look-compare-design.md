# look-compare: the judge for Recast's UI parity checks design

Date: 2026-12-08
Status: approved (Adnan in chat, 2026-12-08), built and merged on master as aafcb0c. Updated 2026-12-09 to describe the code as built: the Antigravity file-storage variable, the denied tool check, the accepted Claude Code builtin plugins, the size gate's viewport condition, and the end-to-end results.

Evidence: the Judge spike and the end-to-end checks, in `docs/notes/2026-12-08-look-compare-judges.md`. Recast's side: its ADR-0003 and the section "External `ui_check_cmd` contract" in its `docs/specs/recast-stage1.md`. Decision record: ADR-0028. Glossary: CONTEXT.md, section Look (Compare check, Baseline, Candidate, Rubric, Judge; Expectation reused unchanged). User-facing reference: `skills/look/references/compare.md`.

## Problem statement

Recast moves a Slice from build to check by running its Parity Checks. For a `kind: ui` check it calls an external command, `ui_check_cmd`, with a request file that names a Baseline screenshot of the original app, a Candidate screenshot of the new implementation, and a Rubric. It reads back one JSON response and an exit code: 0 for a match, 1 for a mismatch (the Slice goes back to the Builder, and the fourth mismatch in a row raises an Escalation), 2 for a tool error (the check halts and counts nothing). The contract is frozen at `schema_version: 1`, and Recast's ADR-0003 names Lucy as the side that implements it.

Nothing in Lucy does. The only implementation, the PuTTYgen pilot's Python script, checks image sizes and a color count, and its mismatch path prints plain-string findings that Recast rejects as a tool error. Without a real command, a UI Slice either skips its visual check or is judged by the Builder that drew the Candidate, which then grades its own work.

## Solution

look gains a second command, look-compare, which a Recast workspace registers as its `ui_check_cmd`. One compare check applies the Rubric's gates to the Candidate:

- its size against Recast's viewport, whenever the request sets one;
- a pixel diff against the Baseline, with a perceptual threshold and ignore rectangles, as a gate when the Rubric sets a maximum ratio and as information otherwise;
- expectations written before the Candidate existed, graded by a Judge: a fresh headless model session on Claude Code, OpenCode, or the Antigravity CLI that sees only the two images and the expectations, with no Lucy, no tools, and nothing from the Builder's session.

A Candidate that is a byte copy of the Baseline fails outright. Every check leaves a record and a diff image beside Recast's request file. Anything that cannot run is exit 2, never a pass. look's own flow, description, and tier do not change.

## User stories

1. As Adnan running a Recast migration, I want UI Slices checked by a command outside the Builder's session, so that no Slice passes on the Builder's opinion of its own screen.
2. As Recast, I want a response that deserializes into my `UiCheckResponse`, with every finding an object, so that a real mismatch is never misread as a tool error.
3. As Recast, I want the exit code to agree with `passed` on every run, so that no check becomes a contract violation.
4. As Recast, I want exit 2 whenever an input, a package, or the Judge cannot be used, so that a broken tool never sends a Slice back to the Builder or toward an Escalation.
5. As the Analyst writing a Rubric during Decide, I want to write expectations before the Candidate exists, under look's rule that an expectation is a statement a screenshot can prove false, so that the Judge grades against intent fixed in advance.
6. As the Analyst on a `parity` Decision, I want a pixel gate with a maximum diff ratio, a perceptual threshold, and ignore rectangles that each carry a reason, so that a faithful port passes and a clock or a timestamp does not fail it.
7. As the Analyst on an `improve` Decision, I want to leave the pixel gate out and gate on expectations only, so that an intended redesign is not failed for differing from the original.
8. As the Analyst, I want a `full_page` flag, so that a full-page web capture may grow taller than the viewport without failing the size gate.
9. As the Analyst, I want a misspelled Rubric key to stop the check with exit 2, so that a typo never silently turns a gate off.
10. As the Builder receiving a mismatch, I want each finding to name the expectation or gate, what was expected, what the Judge saw, and where, so that I know what to change.
11. As the Builder on a pixel failure, I want a diff image beside the request, so that I can see which pixels differ.
12. As Adnan, I want a Candidate byte-identical to the Baseline to fail, so that copying the Baseline into the Candidate path cannot pass a Slice.
13. As Adnan, I want each check's record to hold both images' sha256 hashes, sizes, the diff ratio, the Judge, the model, the prompt, the raw answer, and timings, so that I can audit any verdict later.
14. As Adnan, I want to pick the Judge and its model in the registration, with Claude Code and sonnet by default, so that the Rubric's author never chooses who grades it.
15. As Adnan, I want the Judge to load no Lucy hooks, skills, plugins, MCP servers, or tools, so that it judges only the images, at about 7,000 input tokens a call instead of the 351,000 the spike measured without isolation.
16. As Adnan on OpenCode, I want the registration to name the model, with no default, so that sending real screenshots to a free provider is my explicit choice.
17. As Adnan on Antigravity, I want the Judge to run in a judge-only home I sign in to once, so that no live credential is copied and T3 Code's sign-in is never touched.
18. As Adnan in a `clean-room` migration, I want findings to describe only what the images show, so that no implementation detail reaches the Builder through a check.
19. As Adnan, I want one Judge call per check and no retries, so that a verdict is the Judge's first answer and flakiness shows up as a measured rate instead of being hidden.
20. As Adnan, I want a Recast workspace to register the command by an absolute path into my Lucy checkout, so that it always runs the current code.
21. As Adnan, I want the pixel layer's packages pinned and fetched the way look fetches Playwright, so that Lucy keeps no package.json and verdicts do not drift with a project's own dependency versions.
22. As Adnan, I want every exit 2 to still print a valid response and write the record when the request was readable, so that a failed check leaves evidence.

## Architecture

All code lives in `skills/look/scripts/`, beside look's helper and checker.

- **compareCheck** (`lib/compare.mjs`), the deep module. Interface: a parsed Recast request and the workspace root in; `{ exit, response, record, diffImage }` out. It owns every gate, every finding, the summary line, and the exit rules. Its dependencies are passed in: reading and decoding an image, diffing two images, hashing a file, and the Judge. Its tests drive every branch through those parameters, with in-memory images and a fake Judge.
- **Rubric parser** (`lib/rubric.mjs`). Turns the request's free-form `rubric` object into the typed Rubric, or fails with a reason that becomes exit 2.
- **Pixel layer** (`lib/pixels.mjs`). Loads the pinned `pngjs` and `pixelmatch` from the npx cache, decodes PNGs, applies ignore rectangles, runs the diff, and encodes the diff image. The npx resolution that `lib/playwright.mjs` does today for one package moves into a shared helper that takes a list of package specs; the Playwright loader keeps its behaviour and its tests.
- **Judge** (`lib/judge.mjs`) and its adapters (`lib/judges/claude.mjs`, `opencode.mjs`, `antigravity.mjs`). The Judge module holds the prompt, the answer schema, the validator, the temp directory, and the timeout. An adapter knows one CLI: how to build its call (command, arguments, environment, stdin) and how to pull the raw answer out of its output. Three real adapters plus the test fake make this a real seam.
- **look-compare.mjs**, the entry point. Parses arguments, reads the request, calls compareCheck, writes the two artifacts, prints the response, exits. A top-level handler turns any uncaught error into an exit 2 response.

### Data flow of one compare check

1. Parse arguments: `--input <request>` (Recast appends it), `--judge claude|opencode|antigravity` (default `claude`), `--model`, `--claude`, `--opencode`, `--agy` (CLI paths), `--judge-home`, `--judge-timeout <seconds>`. Read the request and require `schema_version` 1 and every contract field. Resolve both image paths against the current directory, which Recast sets to the workspace root.
2. Parse the Rubric.
3. Hash both files. Equal hashes end the check: exit 1 with the `candidate-is-baseline` finding, no decoding and no Judge call.
4. Decode both PNGs.
5. Size gates: `viewport-width` whenever the request has a viewport; `viewport-height` likewise, exact, or at least the viewport's height when `full_page` is true; `baseline-size` only when the pixel gate is on.
6. Pixel diff, when the two sizes are equal: copy the Baseline's pixels into the Candidate inside each ignore rectangle, run pixelmatch with the Rubric's threshold (its anti-aliasing detection on), and keep the ratio of differing pixels and the diff image. With `max_diff_ratio` set, a ratio above it is an error finding `pixel-diff`; without it, the ratio is an info finding. When the sizes differ and no pixel gate is set, an info finding says the diff was skipped.
7. Judge, when the Rubric lists expectations: one call. Every expectation the Judge reports as not holding becomes an error finding.
8. Exit: 2 if any step could not run (2 takes precedence over 1, as Recast's contract states); otherwise 1 if any error finding exists; otherwise 0. `passed` is true exactly when the exit is 0.
9. Write `<check_id>-look.json` and, when the diff ran, `<check_id>-diff.png` into the request file's directory, then print the response. The diff image is written whenever the diff ran, also when a later step ends the check with exit 2; when the diff did not run, a `<check_id>-diff.png` left by an earlier run is removed, so the directory never holds another run's diff.

The Judge runs even when an earlier gate failed, so the Builder gets every finding from one check. Only the copy shortcut in step 3 skips it. A step that cannot run (an unreadable request, a bad Rubric, an undecodable image, packages that cannot be fetched) ends the check there with exit 2, and no later step runs.

### Error handling

Exit 2, with its reason, for:

- usage: an unknown argument, `--judge opencode` without `--model`, `--judge antigravity` without `--agy`;
- the request: unreadable, not JSON, `schema_version` other than 1, a contract field missing or of the wrong type;
- inputs: an image file missing, a file that is not a PNG pngjs can decode, a Rubric the parser rejects, a Rubric with no gate;
- the environment: the pinned packages cannot be fetched, the Judge CLI is not found, the Antigravity judge home has no token;
- the Judge: a non-zero exit, a timeout, an answer that fails validation, an Antigravity run that tried a tool (agy reports it in `denied_actions`) or took more than one turn;
- output: an artifact that cannot be written.

Every exit 2 prints one valid response (`schema_version` 1, `passed: false`, the reason as `summary`, and the findings computed before the failure), writes the reason and the tail of the Judge's stderr to stderr, and writes `<check_id>-look.json` whenever the request was readable and its `check_id` is usable as a file name (non-empty, no `/` or `\`, not `.` or `..`). An unexpected error caught by the top-level handler prints the response but writes no record. Every path in a summary, a reason, or the record uses `/`, including paths inside Node's own error messages. Nothing retries, nothing falls back to another Judge, and a Judge that cannot run never becomes a pass on the pixel gate alone.

## Implementation decisions

### Contract (Recast's `schema_version` 1, unchanged)

- Invocation: `<registered command...> --input <absolute request path>`, cwd the workspace root. The request sits at `<workspace>/.recast/slices/<slice_id>/runs/<check_id>-request.json`; Recast writes nothing else into that directory.
- Request fields: `schema_version`, `slice_id`, `check_id`, `baseline_image`, `candidate_image` (as registered, usually relative to the workspace root), `rubric_path`, `rubric` (parsed), optional `viewport` (`width`, `height`), `isolation_mode` (`legacy-port` or `clean-room`).
- Response: `schema_version` 1, `passed`, `summary`, `findings[]` of `{ id, severity, region?, expected?, actual?, hint? }` with severity `error`, `warning`, or `info`. look-compare uses `error` and `info` and sets no `score`.

### Rubric

```json
{
  "full_page": false,
  "pixel": {
    "max_diff_ratio": 0.002,
    "threshold": 0.1,
    "ignore": [{ "x": 0, "y": 0, "width": 200, "height": 40, "reason": "clock" }]
  },
  "expectations": [
    { "id": "E1", "text": "The form lists three labelled fields in order: Key type, Number of bits, Comment" }
  ]
}
```

- Every key is optional, but the Rubric needs at least one gate: `pixel.max_diff_ratio` or a non-empty `expectations`.
- `full_page`: boolean, default false.
- `pixel.max_diff_ratio`: a number from 0 to 1; present means the pixel gate is on. `pixel.threshold`: a number from 0 to 1, default 0.1, passed to pixelmatch. `pixel.ignore`: rectangles in Baseline pixels with integer `x`, `y`, `width`, `height` and a non-empty `reason`; a rectangle outside the Baseline's bounds is exit 2.
- `expectations`: objects with `id` and `text`, both non-empty strings. Ids are unique, made of letters, digits, `.`, `_`, and `-`, and never one of the fixed finding ids.
- An unknown key at any level, or a value of the wrong type, is exit 2.

### Findings

| id | severity | when |
| --- | --- | --- |
| `candidate-is-baseline` | error | the two files have the same sha256 |
| `viewport-width` | error | the Candidate's width differs from the viewport's |
| `viewport-height` | error | the height differs (or, with `full_page`, is smaller) |
| `baseline-size` | error | the pixel gate is on and the sizes differ |
| `pixel-diff` | error | the ratio exceeds `max_diff_ratio` |
| `pixel-diff` | info | no pixel gate: the ratio, or that the diff was skipped because the sizes differ |
| an expectation id | error | the Judge reports that the expectation does not hold |

An expectation finding carries `expected` (the expectation text), `actual` and `region` (from the Judge). A `pixel-diff` finding names the diff image in `hint`. The summary is one line, for example "2 of 3 expectations hold; pixel diff 0.41% (gate 0.20%)".

### Record (`<check_id>-look.json`)

The request's ids, both resolved paths with their sha256 and dimensions, the parsed Rubric, the diff ratio and the diff image's file name, the Judge (host, model, CLI path, the prompt, the raw answer, the exit status, wall time), each finding, the exit code, the exit-2 reason, look-compare's own version, the request file's path, and the run's wall time. Values a failed check never reached are null. It is overwritten on every run, like Recast's request file.

### Pixel layer

- `pngjs@7.0.0` (MIT) and `pixelmatch@8.0.0` (ISC), always these pinned versions from the npx cache and never a project's own, so a verdict depends only on look-compare's version. Both are loaded at run time and never shipped in Lucy.
- PNG only; any PNG pngjs decodes is accepted. A JPEG or any other format is exit 2.
- The diff image is pixelmatch's output for the two images after the ignore rectangles were applied.

### Judge

- Prompt: the Baseline image first and the Candidate second, each labelled; the expectations with their ids; the instruction to judge the Candidate against each expectation, using the Baseline as the reference wherever an expectation refers to the original; to describe only what the two images show (labels, positions, colors, counts) and never guess at code, internal names, or implementation; and to use no tools. One prompt for every isolation mode.
- Answer: `{ "answers": [{ "id", "holds", "actual", "region" }], "summary" }`. Valid only when every expectation id appears exactly once, `holds` is a boolean, and `actual`, `region`, and `summary` are strings. Anything else is exit 2.
- One call per check, never retried. Each call runs in a fresh temp directory that is deleted afterwards and is killed with its process tree after `--judge-timeout` (default 90 s). The registration example sets Recast's timeout to 120 s, so look-compare reports its own timeout before Recast kills it.
- CLIs are found on PATH unless a path flag names them. A path ending in `.js`, `.mjs`, or `.cjs` is run with node; a `.cmd` or `.bat` shim is exit 2 with the hint to pass the real executable or its script. CLIs are started without a shell.

| Judge | Call | Isolation | Answer from | Model |
| --- | --- | --- | --- | --- |
| `claude` | `claude -p --model <m> --input-format stream-json --output-format stream-json --verbose --json-schema <schema> --tools "" --disable-slash-commands --setting-sources "" --strict-mcp-config --no-session-persistence`; both images as base64 image blocks in one stdin message | empty setting sources: no hooks, skills, user or Lucy plugins, or MCP servers; no tools; temp cwd. The init line still lists four plugins that ship inside Claude Code (`"path":"builtin"`), which no setting source loads and no flag turns off; they are accepted as isolated. `--bare` is out because it accepts only an API key | `structured_output` on the final `result` line | `sonnet` by default |
| `opencode` | `opencode run --standalone --archived -m <m> --format json -f baseline.png -f candidate.png -- <prompt>`; the images copied into the temp directory under those names | `--standalone` (the background service already has Lucy loaded); env `XDG_CONFIG_HOME` an empty temp directory, `OPENCODE_DISABLE_CLAUDE_CODE=1`, `OPENCODE_DISABLE_PROJECT_CONFIG=1`, `OPENCODE_DISABLE_AUTOUPDATE=1` | the JSON object in the final text; no schema is enforced, so validation does all the work | none; `--model` required |
| `antigravity` | `agy --model <m> --output-format json --json-schema schema.json --disable-slash-commands --print-timeout <n>s -p "<prompt naming @baseline.png and @candidate.png>"`, `-p` last; images and schema file in the temp directory | `HOME` and `USERPROFILE` set to the judge home (`--judge-home`, default `~/.lucy-judge/antigravity`), which no Lucy installer touches; `AGY_CLI_DISABLE_AUTO_UPDATE=true`, `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` (the token comes from the judge home's file, never the shared keyring), `SSH_CONNECTION` set so agy never opens a browser. In print mode agy denies tool calls itself and lists each in `denied_actions` while still reporting one turn, so a non-empty `denied_actions`, or more than one turn, is exit 2 | `structured_output` in the JSON result | `gemini-4-neon-medium` by default |

- The Antigravity judge home holds its own sign-in at `<home>/.gemini/antigravity-cli/antigravity-oauth-token`, made once by running agy with `HOME` and `USERPROFILE` pointing at the home, `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, and no `SSH_CONNECTION`. Without that variable agy on Windows signs in silently through the Windows keyring that every agy install shares and writes no token into the home; the variable first named for this, `AGY_ACP_FORCE_FILE_STORAGE`, belongs to agy's ACP server and the CLI ignores it. A home without the token file is exit 2 naming the sign-in command, which `signInCommand` in `lib/judges/antigravity.mjs` prints for PowerShell and for POSIX shells. `--agy` is required because the only agy on this machine sits in T3 Code's versioned tools folder, whose path changes with T3 updates.

### Registration

```
recast project ui-check --timeout-secs 120 -- node "<lucy checkout>/skills/look/scripts/look-compare.mjs" [--judge <host>] [--model <model>] [--agy <path>]
recast slice check-add <slice> --kind ui --baseline-image <png> --candidate-image <png> --rubric <json> --viewport 1280x800
```

An absolute path into the checkout, because on this Windows machine `~/.claude/skills/look` is a copied directory, not a link, and a plugin cache path changes with every Lucy version.

### Docs and records

- `skills/look/references/compare.md` (new): what a compare check does, registration, the Rubric format with a pointer to scenario.md's "Writing expectations", one-time setup per Judge (the agy sign-in for bash and PowerShell; the OpenCode model choice and the note that a free provider may keep prompts and images), finding ids, exit codes, artifacts, known limits. look-compare's usage text names it.
- look's SKILL.md, description, and tier stay as they are; nothing in the look flow points at compare.md. The pointer for a Rubric's author belongs in Recast's analyst brief, which is Recast's task.
- look's PROVENANCE.md: look-compare and the two runtime packages with their licenses, loaded at run time and never shipped. Its Tier section is unchanged.
- ADR-0028: look implements Recast's `ui_check_cmd` v1. It records the command living in look rather than a new skill; the Judge running outside the session through host CLIs, isolated from Lucy; the pinned run-time packages; the Antigravity judge home; one call, never retried; and exit 2 never being a pass.
- CONTEXT.md: Compare check, Baseline, Candidate, Rubric, and Judge in the Look section.

## Testing decisions

Automated tests live in `skills/look/tests/compare-*.test.mjs`, so check-all's existing `look` step runs them on every platform and CI leg. No new check-all step.

1. **compareCheck with fake dependencies** (the main surface). In-memory images, a fake hash, a fake diff, and a fake Judge cover every gate, the split size rules, `full_page`, gate against info, the copy shortcut, exit precedence, each Judge failure mapping to exit 2, the Judge still running after a failed gate, and the record's contents. Catches logic errors; misses decoding and real CLIs.
2. **Rubric parser**: unknown keys at each level, wrong types, duplicate and reserved ids, ignore rectangles out of bounds, a Rubric with no gate.
3. **Pixel layer against the real pinned packages**: PNGs built in the test with pngjs, plus a few tiny committed fixtures made outside pngjs (palette, grayscale, 16-bit, interlaced) and one JPEG for the exit 2 path. Covers threshold, ignore rectangles, anti-aliasing skipping, and the diff image's size. Catches API drift when a pin moves. Needs the network on a machine's first run; CI has it.
4. **Judge adapters**: the pure call builders (command, arguments, environment, stdin) per host, and the answer extractors run against raw output recorded from each real CLI. Those outputs were recorded first, one live call per host, with `tests/fixtures/compare/record.mjs`, which replaces the home directory with `~` in four forms (plain, forward-slash, JSON-escaped, and the dash-encoded form Claude Code uses in project paths, such as `C--Users-name`) so no username reaches a committed fixture. Catches regressions in our flags and parsing; misses changes on the CLI side.
5. **Command-line contract tests**: spawn look-compare in a temp workspace laid out like Recast's, with request fixtures mirroring the four modes of Recast's `fixtures/stub_ui_check` (pass, mismatch, error, malformed). The Judge is reached through `--claude <fake.mjs>` replaying recorded answers: pass, fail, invalid answer, a hang past the timeout, a crash. Each test asserts that stdout parses into Recast's response shape, that every finding is an object with an allowed severity, that the exit code agrees with `passed`, and that the artifacts exist.

Prior art: look's `tests/helpers.mjs` and fixtures, the dependency injection in `lib/playwright.mjs` (`resolvePlaywright(root, deps)`), Recast's stub, and the Judge spike.

Manual checks spend subscription usage. Their results are in `docs/notes/2026-12-08-look-compare-judges.md`:

- Each Judge once on the spike's images, recording its raw output for test 4: done for all three.
- A flakiness run, reduced by Adnan's choice to 3 calls per Judge on a matching pair (same pixels, different bytes) and 3 on a one-word mismatch, on a screen of look's fixture app: 18 of 18 correct across claude, antigravity, and opencode. The full run, 10 and 10 per Judge on a denser real screen, is still required before any Judge gates a real Slice; any wrong fail on the matching pair reopens the one-call decision.
- `--sandbox` on agy: no observable effect, because print mode already denies tool calls (hence the `denied_actions` check).
- Recast end to end, in a scratch workspace outside both repos: `recast slice check` returned 0, then 1 with an object finding and the Slice routed to the Builder, then 2 as a tool error with the failure count unchanged when the Judge CLI was missing.

## Known limits

- Judges have been checked on drawn screenshots and on one simple real screen (3 and 3 runs each). Dense screens and subtle differences such as spacing, a font weight, or a 1 px shift are untested until the full flakiness run.
- A Judge downsizes large images, so a tall full-page capture loses small text. An image beyond the host's size limit fails the call, which is exit 2.
- OpenCode was checked on a free model only; a Go plan model under `--standalone` is untested until the Go limit resets, about 2026-12-20. A free provider may keep prompts and images.
- Antigravity tool use is refused after the fact (a denied attempt or a second turn is exit 2), not prevented by look-compare; agy's print mode is what denies the call. Only a shell tool attempt has been observed; whether agy allows a read-only tool without listing it was not probed.
- The Claude Judge's init line lists four Claude Code builtin plugins that no flag removes.
- On Windows every check prints Node's DEP0190 deprecation warning to stderr, from the npm call that resolves the pinned packages; stdout is unaffected.
- A stale Candidate that is not a byte copy of the Baseline is judged as given; only its hash in the record shows which file was judged.

## Out of scope

- Any change to Recast, its contract, or its docs, including the pointer to compare.md in its analyst brief.
- Capturing or re-capturing a Candidate.
- JPEG and other image formats.
- A Codex Judge; it becomes a fourth adapter after its usage limit resets on 2026-12-30 and the call can be verified.
- A `score` field, majority voting, and retries.
- Splitting tall screenshots into tiles for the Judge.
- look's own flow, description, and tier.
