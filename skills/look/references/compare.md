# Compare check

look-compare is the command Recast runs as its `ui_check_cmd`. It judges one Candidate screenshot against its Baseline under a Rubric, outside the session that built the Candidate. It is not part of look's own flow: nothing in SKILL.md points here.

## What a compare check does

One check applies three gates to the Candidate:

1. Size, when the request sets a viewport (Recast's request makes it optional). The Candidate's width must equal the viewport width, and its height must equal the viewport height, or be at least that tall when the Rubric sets `full_page`.
2. Pixels. A pixel diff against the Baseline, with a perceptual threshold and ignore rectangles. It is a gate when the Rubric sets `max_diff_ratio` and information otherwise.
3. Expectations. A Judge, a fresh headless model session, sees only the two images and the expectations and says which hold. It has no Lucy, no tools, and nothing from the Builder's session.

The copy rule: a Candidate whose sha256 equals the Baseline's fails at once with `candidate-is-baseline`. No decoding, no Judge call.

Otherwise the Judge still runs after a failed size or pixel gate, so one check returns every finding. Exit 2 is never a pass. A Judge that cannot run is exit 2, never a pass on the pixel gate alone. One Judge call per check, never retried, never a fallback to another Judge.

PNG only. A JPEG or any other format is exit 2.

## Registration

In a Recast workspace:

```
recast project ui-check --timeout-secs 120 -- node "<lucy checkout>/skills/look/scripts/look-compare.mjs" [--judge <host>] [--model <model>] [--agy <path>]
recast slice check-add <slice> --kind ui --baseline-image <png> --candidate-image <png> --rubric <json> --viewport 1280x800
```

Use an absolute path into the Lucy checkout. On Windows `~/.claude/skills/look` is a copy, not a link, and a plugin cache path changes with every Lucy version. The 120 s timeout sits above the Judge's own 90 s default, so look-compare reports its timeout before Recast kills it.

Full command line:

```
node look-compare.mjs --input <request.json> [--judge claude|opencode|antigravity] [--model <model>]
       [--claude <path>] [--opencode <path>] [--agy <path>] [--judge-home <dir>] [--judge-timeout <seconds>]
```

Recast appends `--input` and runs the command from the workspace root, which is where the request's image paths resolve. A CLI is found on PATH unless its path flag names it. A path ending in `.js`, `.mjs`, or `.cjs` runs with node. A `.cmd` or `.bat` shim is exit 2: pass the real executable or its script.

## Rubric

The request's `rubric` object, which Recast reads from the Rubric file:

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
- `pixel.max_diff_ratio`: a number from 0 to 1. Present means the pixel gate is on. Leave it out on an `improve` Decision, where differing from the original is the point.
- `pixel.threshold`: a number from 0 to 1, default 0.1, passed to pixelmatch.
- `pixel.ignore`: rectangles in Baseline pixels with integer `x` and `y` of at least 0, integer `width` and `height` of at least 1, and a non-empty `reason`. A rectangle outside the Baseline's bounds is exit 2.
- `expectations`: objects with `id` and `text`, both non-empty strings. Ids are unique, made of letters, digits, `.`, `_`, and `-`, and never one of the fixed finding ids below.
- An unknown key at any level, or a value of the wrong type, is exit 2, so a typo never turns a gate off.

Write each expectation before the Candidate exists, as a statement a screenshot can prove false. [Writing expectations](scenario.md#writing-expectations) says how.

## Setup per Judge

The default Judge is `claude` with model `sonnet`.

- claude: nothing beyond being logged in to Claude Code. The call loads no setting sources, so no hooks, skills, plugins, or MCP servers from Lucy.
- opencode: `--model` is required and has no default. A free provider may keep prompts and images, so choose the model before any real screenshot is sent. The call runs with `--standalone` and an empty config home.
- antigravity: `--agy <path>` is required, because the agy that T3 Code installs sits in a versioned folder whose path changes with each update. The default model is `gemini-4-neon-medium`. The Judge runs from a judge-only home, `~/.lucy-judge/antigravity` unless `--judge-home` says otherwise, that holds its own sign-in, so no live credential is copied and T3 Code's sign-in is never touched. Sign in once, with no `SSH_CONNECTION` set so agy can open a browser. The commands below are what `signInCommand` prints, with the home and the agy path filled in.

PowerShell:

```
pwsh -NoProfile -Command { $env:HOME = '<judge home>'; $env:USERPROFILE = '<judge home>'; $env:AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'; & '<agy>' }
```

bash:

```
HOME='<judge home>' USERPROFILE='<judge home>' AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 '<agy>'
```

Without `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, agy silently signs in through the Windows keyring credential that other agy installs share and writes no token into the home. The Judge then fails its preflight, which looks for `<judge home>/.gemini/antigravity-cli/antigravity-oauth-token`. A home without that file is exit 2 and the summary prints the command.

## Findings

| id | severity | appears when |
| --- | --- | --- |
| `candidate-is-baseline` | error | the two files have the same sha256 |
| `viewport-width` | error | the Candidate's width differs from the viewport's |
| `viewport-height` | error | the height differs, or with `full_page` is smaller |
| `baseline-size` | error | the pixel gate is on and the sizes differ |
| `pixel-diff` | error | the diff ratio exceeds `max_diff_ratio` |
| `pixel-diff` | info | no pixel gate: the ratio, or that the diff was skipped because the sizes differ |
| an expectation id | error | the Judge says the expectation does not hold |

An expectation finding carries `expected` (the expectation text), and `actual` and `region` from the Judge. A `pixel-diff` finding names the diff image in `hint`. The summary is one line, for example "2 of 3 expectations hold; pixel diff 0.41% (gate 0.20%)". The Judge describes only what the two images show, so a finding never leaks implementation detail, which matters in a `clean-room` migration.

## Exit codes

- 0: every gate passed. `passed` is true exactly when the exit is 0.
- 1: a mismatch, at least one error finding. Recast sends the Slice back to the Builder.
- 2: a step could not run. 2 wins over 1. Recast halts the check and counts nothing.

Exit 2 covers: a bad command line; an unreadable request, a wrong `schema_version`, or a missing contract field; a missing image, a file that is not a decodable PNG, or a Rubric the parser rejects; pngjs and pixelmatch that cannot be fetched; a Judge CLI that is not found, exits non-zero, times out, or returns an invalid answer; an Antigravity run that tried a tool or took more than one turn; an artifact that cannot be written.

Every exit 2 still prints one valid response with `passed: false` and the reason as `summary`. stdout holds that one JSON line and nothing else. Diagnostics go to stderr, and every path in a summary, reason, or record uses `/`.

## Artifacts and the record

Beside the request file, overwritten on every run:

- `<check_id>-look.json`, the record, written whenever the request was readable, including on exit 2.
- `<check_id>-diff.png`, pixelmatch's output for the two images after the ignore rectangles were applied, written when the diff ran.

The record holds the request's ids, `isolation_mode` and viewport, both images' resolved paths with sha256 and dimensions, the parsed Rubric, the diff ratio and the diff image's file name, the Judge (host, model, CLI path, the prompt, the raw answer, exit status, wall time), each finding, the exit code, the reason on exit 2, and `look_compare_version` (`LOOK_COMPARE_VERSION` in `scripts/lib/compare.mjs`).

pngjs 7.0.0 and pixelmatch 8.0.0 load at run time from the npx cache at those exact versions, never from a project. The first run on a machine needs the network. On Windows every run prints a Node DEP0190 deprecation warning to stderr, because each check resolves the pinned packages through npm. stdout is unaffected.

## Known limits

- The full flakiness run, 10 matching and 10 mismatching calls per Judge on a dense dashboard with a two-digit swap in one value, gave no wrong verdict. claude on sonnet and antigravity were right 20 of 20 and can gate a real Slice. OpenCode on `opencode/deepseek-v4.1-flash-free` returned exit 2 on 5 of 20 calls, each a correct verdict in an answer without a valid `summary`, because OpenCode enforces no schema; it does not gate a real Slice until that is fixed. Spacing, font weight, and 1 px shifts are untested. docs/notes/2026-12-08-look-compare-judges.md has the numbers.
- A Judge downsizes large images, so a tall full-page capture loses small text. An image beyond the host's size limit fails the call, which is exit 2.
- OpenCode was checked on a free model under `--standalone`. A Go plan model is untested until the Go limit resets, about 2026-12-20.
- In print mode agy denies tool calls itself and lists them as `denied_actions` while the run still reports one turn. look-compare treats any denied tool attempt, or a run of more than one turn, as exit 2.
- The claude Judge's init line still lists four Claude Code builtin plugins (`"path":"builtin"`). Skills, MCP servers, slash commands, and hooks are empty.
- A stale Candidate that is not a byte copy of the Baseline is judged as given. Only its hash in the record shows which file was judged.
- No Codex Judge yet. It becomes a fourth adapter after its usage limit resets on 2026-12-30.
