# 0028: look implements Recast's ui_check_cmd v1

Date: 2026-12-08
Status: accepted; extends ADR-0027

## Context

Recast moves a Slice from build to check by running its Parity Checks. For a `kind: ui` check it calls an external command, `ui_check_cmd`, with a request that names a Baseline screenshot, a Candidate screenshot, and a Rubric, and reads one JSON response and an exit code: 0 match, 1 mismatch, 2 tool error. The contract is frozen at `schema_version: 1`, and Recast's ADR-0003 names Lucy as the side that implements it. Nothing did. Without it a UI Slice skips its visual check or is judged by the Builder that drew the Candidate. The look-compare spec, docs/specs/2026-12-08-look-compare-design.md, has the user stories; docs/notes/2026-12-08-look-compare-judges.md has the spike and end-to-end evidence behind the Judge decisions.

## Decision

- **The command is a second script in look, not a new skill.** It takes no tier 2 slot and the model never needs it listed. SKILL.md, the description, and the tier stay as ADR-0027 left them.
- **The Judge is a fresh headless session on a host CLI, outside the Builder's session, isolated from Lucy.** Claude Code runs with empty setting sources and no tools, OpenCode with `--standalone` and an empty config home, Antigravity from a judge-only home. A call costs about 7,000 input tokens instead of the 351,000 the spike measured without isolation.
- **pngjs 7.0.0 and pixelmatch 8.0.0 are pinned and fetched at run time through the npx cache, like Playwright.** Lucy keeps no package.json, ships no code from either, and a verdict depends only on look-compare's version.
- **The Antigravity judge home holds its own sign-in.** No live credential is copied and T3 Code's sign-in is never touched. agy's CLI otherwise reads the Windows keyring credential that other agy installs share, so `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` makes it keep the token in the home's file. The sign-in command sets it for that one run and the Judge call sets it too. The spec named `AGY_ACP_FORCE_FILE_STORAGE`, which the CLI ignores.
- **Antigravity denies tools in print mode, and a denied attempt is exit 2.** agy refuses a tool call itself and lists it as `denied_actions` while the run still reports one turn, so the end-to-end run showed that the turn count alone does not reveal an attempt. look-compare refuses a run with a denied tool attempt or with more than one turn, because a Judge that tried a tool did not judge from the two images alone.
- **One Judge call per check, never retried.** A verdict is the Judge's first answer, and flakiness shows as a measured rate.
- **Exit 2 is never a pass.** A Judge that cannot run never passes a check on the pixel gate alone, and a Candidate that is a byte copy of the Baseline fails.

## Consequences

- A flakiness run (10 calls per Judge on a matching pair of real screenshots, 10 on a subtle mismatch) gates real use. A wrong fail on the matching pair reopens the one-call decision. The full run on 2026-12-09 gave no wrong verdict, so the one-call decision stands: claude on sonnet and antigravity passed 20 of 20 and may gate real Slices. OpenCode's free model exited 2 on 5 of 20 calls with correct verdicts in malformed answers, and does not gate a real Slice until its answer format holds.
- Codex becomes a fourth adapter after its limit resets on 2026-12-30.
- OpenCode on a Go plan model stays unverified until its limit resets.
- The claude Judge's init line still lists four Claude Code builtin plugins; skills, MCP servers, slash commands, and hooks are empty.
- Recast's analyst brief needs its pointer to skills/look/references/compare.md. That is Recast's task, not Lucy's.
