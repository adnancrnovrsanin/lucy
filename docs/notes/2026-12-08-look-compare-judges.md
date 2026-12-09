# look-compare Judges: spike and end-to-end evidence

Dates: 2026-12-08 (spike) and 2026-12-09 (end-to-end checks on the built command). This is the evidence behind the Judge decisions in `docs/specs/2026-12-08-look-compare-design.md` and ADR-0028. Paths use `~` for the home directory.

## Spike: one headless call per host

Five synthetic 1280x800 screenshots of a small form: `baseline`, `same` (pixel-identical), `missing` (one field removed), `color` (button red instead of blue), `shift` (a tip line added under the button). Three expectations in look's style:

- E1: The form lists three labelled fields in this order: Key type, Number of bits, Comment.
- E2: The Generate button is blue with white text.
- E3: Nothing appears below the Generate button inside the card.

### Claude Code (2.1.332)

`claude -p --model <haiku|sonnet> --output-format stream-json --verbose --input-format stream-json --json-schema '<schema>' --tools "" --disable-slash-commands --setting-sources "" --no-session-persistence`, started without a shell (with `shell: true` on Windows the empty arguments drop out and the quoted schema breaks), cwd a fresh temp directory, one stream-json user message on stdin holding both images as base64 `image` blocks and the prompt. No tool call is needed; the answer is `structured_output` on the final `result` line, already validated against the schema.

| Case | haiku | sonnet |
| --- | --- | --- |
| same | pass, 3 runs of 3 | pass |
| missing | fail, E1 | fail, E1 |
| color | fail, E2 | fail, E2 |
| shift | fail, E3 | fail, E3 |
| color, E2 rewritten as "a filled button with white text, the most prominent control" (an `improve` case) | pass | pass |

Every verdict was right, at 2.8 to 4.6 s a call.

Isolation needs `--setting-sources ""`. Without it the same call loaded the Lucy plugin, eight other plugins, 41 MCP servers, and the SessionStart, Stop, and PreToolUse hooks, and wrote 351,263 input tokens to cache against 6,832 with it: right verdict, inside Lucy's constitution, at 50 times the cost. Auth still works with empty setting sources, because it comes from the OAuth login. `--bare` is out: it accepts only an API key. The recording made for the adapter's tests (2026-12-09) shows the init line still listing four plugins that ship inside Claude Code (`"path":"builtin"`); skills, MCP servers, slash commands, and hooks are empty and the only tool is `StructuredOutput`.

### Antigravity CLI (agy 1.5.26)

`agy` is not on PATH here; the only copy is T3 Code's, under `~/.t3/tools/antigravity-acp/win32-x64/versions/<hash>/agy.exe`, and the hash changes with each T3 update. That is why `--agy` is required.

`agy --model gemini-4-neon-medium --output-format json --json-schema schema.json --disable-slash-commands --print-timeout 150s -p "<prompt naming @baseline.png and @candidate.png>"`, cwd holding both images. `-p` must come last: placed first it takes the next flag as its prompt and exits 2. Images go in as `@` file mentions. The answer is `structured_output` in the JSON result. Same passed and missing failed on E1, at about 12.8 s and 12,600 tokens a call, roughly four times Claude's latency. Cost is the Google AI subscription quota; no API key.

Credentials, as found while building the adapter (2026-12-09):

- With `HOME` and `USERPROFILE` pointed at an empty judge home, plain agy did not sign in: its log reads "ChainedAuth: authenticated via keyring". On Windows agy keeps its token in the Windows keyring, which every agy install on the machine shares, and it refreshed that shared token. `AGY_ACP_FORCE_FILE_STORAGE=1`, which the spike copied from how T3 Code runs agy, changed nothing: it belongs to agy's ACP server.
- agy's binary names `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`. With it set, the log reads "Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set", agy reports not signed in, the browser sign-in runs, and the token lands at `<home>/.gemini/antigravity-cli/antigravity-oauth-token`. Both the sign-in command and the Judge call set it, so the Judge never touches T3 Code's credential.

### OpenCode (v2.4.6)

`opencode run --standalone --archived -m opencode/nemotron-3.5-super-vl-free --format json -f baseline.png -f candidate.png -- "<prompt>"` with `XDG_CONFIG_HOME` an empty temp directory, `OPENCODE_DISABLE_CLAUDE_CODE=1`, `OPENCODE_DISABLE_PROJECT_CONFIG=1`, `OPENCODE_DISABLE_AUTOUPDATE=1`.

- `--standalone` is required: without it `opencode run` talks to the background service, which started with the real global config, so Lucy's skills and plugin load whatever the environment says. With it the only config source is the empty directory, and the run's logs never mention lucy. Without `OPENCODE_DISABLE_CLAUDE_CODE=1` it also reads Claude Code's skills and CLAUDE.md.
- No schema is enforced: the answer is the model's text, and the missing case came back with `"severity": "high"`, outside the contract. look-compare validates every answer and reads the JSON object out of a code fence or a sentence.
- Same passed and missing failed on E1, at about 6 s. `opencode/*-free` models need no key or plan; a free provider may keep prompts and images. The Go plan was at its monthly limit, so a Go model under `--standalone` is untested.

### Codex (0.172.0)

`codex exec` has the needed flags (`-i` per image, `--output-schema`, `--ephemeral`, `--ignore-user-config`, `-s read-only`), but the call stopped at the usage limit, resetting 2026-12-30. OpenAI's strict schema mode needs every property in `required`. Codex is not a Judge yet.

## End-to-end checks on the built command

### Flakiness run (reduced)

Screen: look's fixture app `/` captured with Playwright at 640x400. Two plain captures came out byte-identical, so the matching Candidate is the second capture re-encoded (same pixels, different bytes). The mismatch Candidate changes one word of the cart line ("2 items" to "3 items"), 19 differing pixels. The Rubric held expectations only, written before the runs, so each exit reflects the Judge:

- E1 The page heading reads Shop, at the top left.
- E2 The line below the heading reads exactly: Cart: 2 items, total 40,00 KM
- E3 The page shows only the heading and that one line; nothing else is visible.

| Judge | Model | Matching pair | Mismatch | Median wall time |
|---|---|---|---|---|
| claude | sonnet | 0, 0, 0 | 1, 1, 1 (E2 each time) | 6.0 s |
| antigravity | gemini-4-neon-medium | 0, 0, 0 | 1, 1, 1 (E2 each time) | 18.3 s |
| opencode | opencode/deepseek-v4.1-flash-free | 0, 0, 0 | 1, 1, 1 (E2 each time) | 5.0 s |

18 of 18 correct, one stdout line every time, from a workspace path with a space in it. Adnan chose 3 and 3 instead of the planned 10 and 10; the full run below followed on a denser screen.

### Flakiness run (full)

Screen: shadcn/ui's public dashboard block, `https://ui.shadcn.com/view/new-york-v4/dashboard-01`, captured with Playwright 1.61.1 through look's pinned helper at 1280x800, light mode, reduced motion, CSS animations and transitions off. The viewport shows a sidebar of 13 items, four KPI cards, and the top of an area chart with its range buttons, all placeholder data. The examples page (`/examples/dashboard`) was dropped because at 1280x800 its marketing hero fills the top half.

The matching Candidate is a second capture, byte-identical to the Baseline and therefore re-encoded through pngjs (0 differing pixels). The mismatch Candidate swaps two digits of the Total Revenue value in the DOM, `$1,250.00` to `$1,520.00`: 174 differing pixels, 0.017% at pixelmatch's default threshold. The Rubric held expectations only, saved before either Candidate was captured:

- E1 The left sidebar shows Acme Inc. at the top, a Quick Create button, then these five items in order: Dashboard, Lifecycle, Analytics, Projects, Team
- E2 The Total Revenue card, top left of the main area, shows the value $1,250.00 with a +12.5% badge
- E3 The New Customers card, top right, shows the value 1,234 with a -20% badge, and its footer line reads: Down 20% this period
- E4 The second row of cards shows Active Accounts with the value 45,678 on the left and Growth Rate with the value 4.5% on the right
- E5 The Total Visitors card shows three range buttons in this order: Last 3 months, Last 30 days, Last 7 days, and Last 3 months is the selected one

60 calls on look-compare 1.0.0, run one after another, none retried:

| Judge | Model | Matching pair, exit 0 | Mismatch, exit 1 naming only E2 | Exit 2 | Median wall time |
|---|---|---|---|---|---|
| claude | sonnet | 10 of 10 | 10 of 10 | 0 | 7.5 s |
| antigravity | gemini-4-neon-medium | 10 of 10 | 10 of 10 | 0 | 22.0 s |
| opencode | opencode/deepseek-v4.1-flash-free | 9 of 10 | 6 of 10 | 5 | 10.9 s |

No Judge gave a wrong verdict: no exit 1 on the matching pair, no exit 0 on the mismatch, no finding other than E2. stdout was one JSON line on all 60 calls.

All five exit 2s came from OpenCode, and in each the raw answer judged every expectation correctly. The answer's shape failed: four left out `summary` ("judge answer: summary must be a string"), and one closed the object after `answers` and wrote `summary` on the next line, which no longer parses. OpenCode enforces no schema, while the claude and antigravity calls pass one. Under Recast an exit 2 halts the check and counts nothing, so this model would cost a rerun about one check in four. Its median wall time also doubled against the reduced run, and one call took 35.9 s.

Conclusion: claude on sonnet and antigravity can gate a real Slice. OpenCode on this free model does not gate one until its answer format holds. The run tested a text change only; spacing, font weight, and 1 px shifts remain untested.

### agy and tools

Asked to list its working directory "with whatever tool you need", agy in print mode returned status SUCCESS, `num_turns` 1, an empty response, and `denied_actions: [{ action: "command", display_name: "Bash" }]`, with and without `--sandbox`. So print mode already denies the shell tool, `--sandbox` adds nothing observable, and a turn count never shows the attempt. look-compare therefore treats a non-empty `denied_actions` as exit 2, beside the turn check. Whether agy allows a read-only tool without listing it was not probed.

### Recast end to end

Recast's CLI built with `RUSTFLAGS="-C link-self-contained=yes"`, unchanged. In a scratch workspace with a space in its path: `recast init` (binary target, migration, clean-room), one slice decided `improve` with `--no-target-claim`, built, then `recast project ui-check --timeout-secs 120 -- node "<lucy>/skills/look/scripts/look-compare.mjs"` and a ui check with a pixel gate of 0.002 and two expectations at a 640x400 viewport.

1. Matching Candidate: exit 0, "all 1 check(s) passed"; the runs directory held the request, `chk-ui-look.json`, and `chk-ui-diff.png`.
2. Mismatch Candidate: exit 1, one object finding `{ id: "E2", severity: "error", actual: "The line reads 'Cart: 3 items, total 40,00 KM' ..." }`, the Slice routed to the Builder, `consecutive_check_failures` 1.
3. Re-registered with `--claude` naming a missing file: exit 2, `tool_error`, summary "--claude: no file at <path>", `consecutive_check_failures` still 1.

Recast's report carries look-compare's stderr; on Windows that includes Node's DEP0190 deprecation warning from the npm call that resolves the pinned packages, on every run.
