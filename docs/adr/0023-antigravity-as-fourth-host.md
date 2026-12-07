# 0023: Antigravity is Lucy's fourth host

Date: 2026-12-07
Status: accepted

## Context

Adnan runs Antigravity through two front ends. The `agy` CLI and the Antigravity app share the config home ~/.gemini/config. T3 Code launches Antigravity over ACP with a config home of its own under ~/.t3/userdata/providers/antigravity/<hash>/config. Until now Lucy reached Antigravity through two plugins built by hand on 2026-11-23, one per config home. Each held a copy of the constitution in rules/AGENTS.md and a `skills` symlink into this checkout. Neither had hooks, nothing in the repo validated them, and the two could drift apart.

Antigravity's plugin and hook contract, read from the documentation built into `agy` 1.5.15 and checked with a logging probe plugin on 2026-12-07:

- A native plugin keeps its manifest in plugin.json, .antigravity-plugin/plugin.json, or .gemini-plugin/plugin.json. Its hooks load only from hooks.json at the plugin root. Its rules load only from rules/.
- hooks.json maps a hook name to its events. A bare map of events fails to parse, and the loader skips the whole file.
- Hook commands run through `sh -c` (`cmd /c` on Windows) in the plugin directory. `PLUGIN_ROOT` is set in the environment and never substituted into the command. Every payload carries the agent's `cwd` and the `conversationId`.
- PreToolUse answers allow, deny, ask, or force_ask. `allow` skips Antigravity's own permission prompt. SessionStart injects steps, and a system message with empty text and `metadata.user_markdown` is shown to the user and never read by the model. Stop answers `continue` to keep the turn going and reports why the turn ended in `terminationReason`.
- There is no skill tool. The model reads a skill's SKILL.md with read_file, and it lists every skill in the plugin, user-invoked ones included.

## Decision

- **The package.** The repo root is the Antigravity plugin, as it already is the Claude Code and Codex plugin. The manifest is .antigravity-plugin/plugin.json, with name `lucy` and the shared version. Its logo and Claude Code's icon are one file, assets/icon.png, because Antigravity's marketplace bundle leaves out paths that start with a dot. hooks.json at the root holds one named hook, `lucy`, with SessionStart, PreToolUse matched to `run_command`, and Stop. There is no rules/ directory: the constitution arrives through SessionStart, from skills/using-lucy/SKILL.md like on every other host.
- **The translator.** hooks/antigravity.mjs is the only module that knows Antigravity's hook contract. It maps each event onto Lucy's existing hooks, whose contracts do not change:
  - **SessionStart** runs session-start.mjs with the payload's cwd.
  - **PreToolUse** calls the guard's `respond()` with `--host=antigravity`, and passes ask and deny through. It never prints `allow`.
  - **Stop** runs unlazy's stop hook only when the turn ended normally (`NO_TOOL_CALL`), and turns its block into `continue`.

  A payload without a cwd never falls back to the hook's own directory, which is this checkout with its own .lucy/. Every failure prints nothing.
- **The guard.** It accepts `--host=antigravity`, a host value, not a rule, so ADR-0020's closed rule list is unchanged. It maps like Claude Code (ask, and deny for stage-lucy) without the auto-mode branch. The flag wins over the `PLUGIN_ROOT` detection that would otherwise read Antigravity as Codex.
- **The install.** scripts/install-antigravity.mjs makes plugins/lucy a symlink to the checkout (a junction on Windows) in ~/.gemini/config and in every T3 Code hash folder. A real directory there moves to .lucy/backups/antigravity-<date>/ first. `--check` reports each home as linked, missing, or drifted. Antigravity reads Lucy only through these links, never through a copy.
- **The checks.** check-all gains two steps:
  - `antigravity` runs scripts/validate-antigravity-plugin.mjs on every run, CI included. It checks the manifest, the shared version, the hooks file, and the absence of rules/.
  - `agy-validate` runs `agy plugin validate . --json` when agy is installed, and warns rather than skips without it, because CI has no agy and fails a skip. It does not use `--strict`. The repo's AGENTS.md and Claude Code's hooks/hooks.json always raise "never loaded" warnings on this shared root, and agy cannot exclude a file. The step names those two warnings, fails on every other warning and on every error, and checks that agy loads one hook, no rules, and every skill.
- **The tier is measured.** The user-invoked tier cannot be enforced on Antigravity, which lists all 27 skills. scripts/trigger-eval.mjs gains an `antigravity` harness, which runs `agy -p` with `--sandbox`, because `--mode plan` denies reading a skill that resolves outside the workspace. On every harness, the runner now counts loads of user-invoked skills, and the trigger baseline records that number.

## Consequences

- Every Antigravity front end reads one source, so Lucy changes reach agy, the app, and T3 Code without a reinstall. A new T3 Code hash folder needs one more installer run, and `--check` shows when that is due.
- **Print mode.** `agy -p` approves an `ask` and runs the command, so on that path only stage-lucy, which denies, is enforced. Interactive sessions show the ask.
- **Unverified in print mode.** Empty PreToolUse output behaves like no hook there. Whether it also leaves an interactive prompt untouched could not be shown in print mode, so it stays an item on the e2e checklist.
- Antigravity's SessionStart fires once per conversation and it has no compact event, so the state block does not return after compaction there.
- agy updates itself (1.5.15 to 1.5.25 during the 2026-12-07 session), so a new release can turn `agy-validate` red with no change in the repo, as with Claude Code in CI.
- On Windows, the translator hands the guard a PowerShell command. This assumes Antigravity's run_command uses PowerShell there, which was not probed.
- A fourth manifest at the repo root means a version bump touches four files. The antigravity step fails when one differs.
