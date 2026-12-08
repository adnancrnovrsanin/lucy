# Antigravity as Lucy's fourth host design

Date: 2026-12-07
Status: approved (Adnan in chat, 2026-12-07), built and merged on master as b474c80. Updated 2026-12-08 to describe the code as built on master, including the probe results that settled the hooks file shape and the trigger runner's mode.

## Problem statement

Adnan runs Antigravity through two front ends: the `agy` CLI and its app, which share the config home ~/.gemini/config, and T3 Code, which launches Antigravity over ACP with a config home of its own under ~/.t3/userdata/providers/antigravity/<hash>/config. Before this design, Lucy reached Antigravity only through a plugin built by hand on 2026-11-23, outside the repo, in two separate copies, one per config home. Each copy carried a constitution copy in rules/AGENTS.md and a `skills` symlink into this checkout. Neither copy had hooks, so an Antigravity session got no orientation state block, no guard on dangerous shell commands, and no unlazy Stop hook. Nothing in the repo validated the copies, and the T3 copy could drift from the other one without anyone noticing.

OpenCode inside T3 Code had a related gap: its global config carried neither the `skills` nor the `plugins` entry, so the constitution never arrived. That fix was kept out of this design. It landed the same day as scripts/install-opencode.mjs in 6682806, recorded as an amendment to ADR-0012 rather than a design of its own; AGENTS.md's OpenCode invariant names the installer.

## Solution

Antigravity is a supported host with a native plugin that lives in this repo, the same way Codex and OpenCode are. The repo root carries an Antigravity manifest and a hooks file. One translator script maps Antigravity's hook contract onto Lucy's three existing hooks: session-start, the guard, and unlazy's Stop hook. An install script replaced both hand-made copies with symlinks to the checkout, so every Antigravity front end reads one source. check-all validates the package. The trigger eval suite has an Antigravity runner, so the cost of Antigravity listing every skill, user-invoked ones included, is measured rather than guessed.

ADR-0023 records the decision and the hook contract as probed. This spec covers what was built and why.

## User stories

1. As Adnan, I want every new Antigravity session, in `agy`, the Antigravity app, or T3 Code, to start with Lucy's constitution and the orientation state block for the session's project, so that I never type `$using-lucy` by hand.
2. As Adnan, I want the constitution delivered from skills/using-lucy/SKILL.md, the same source every other host reads, so that there is no copy to keep in sync.
3. As Adnan, I want a missing constitution to show me a warning in the session, so that a broken install is visible rather than silent.
4. As Adnan, I want Antigravity's `run_command` tool checked by Lucy's guard with the same rules as Claude Code, so that `git push --force`, `rm -rf` and the other guarded commands ask me first.
5. As Adnan, I want the stage-lucy rule to deny outright on Antigravity, as it does everywhere else, so that .lucy/ never enters a commit.
6. As Adnan, I want a command the guard does not match to go through Antigravity's normal permission flow untouched, so that the guard never widens what Antigravity allows.
7. As Adnan, I want an Antigravity session with unmet gates in .lucy/gates/ to keep working instead of stopping, so that unlazy holds on this host too.
8. As Adnan, I want a session I cancel, or one that ends on an error or a limit, to stop regardless of gates, so that the Stop hook never traps me.
9. As Adnan, I want the existing six-blocks-without-progress release to apply on Antigravity, so that a stuck session still ends.
10. As Adnan, I want every hook failure to leave the session working, with the error on stderr, so that a Lucy bug never breaks Antigravity.
11. As Adnan, I want one command that points both Antigravity config homes, and every T3 hash folder, at this checkout, so that installing or repairing Lucy on Antigravity is one step.
12. As Adnan, I want the install command to move the old hand-made copies aside rather than delete them, so that nothing is lost.
13. As Adnan, I want a check mode that reports which config home is linked, missing, or drifted, so that I can see when T3 has fallen out of step.
14. As Adnan, I want the install to work on Windows too, so that the occasional Windows session gets Lucy.
15. As a maintainer, I want check-all to validate the Antigravity package on every run, including CI where `agy` is absent, so that a broken manifest or hooks file fails before commit.
16. As a maintainer, I want check-all to run Antigravity's own validator whenever `agy` is installed, so that Antigravity's rules are checked by Antigravity.
17. As a maintainer, I want the plugin version checked against the other manifests, so that the four packages never disagree.
18. As a maintainer, I want the trigger eval suite to run against Antigravity, so that model-invoked skills have a measured pass rate on this host.
19. As a maintainer, I want the trigger run to count every load of a user-invoked skill, so that the decision to accept every skill in Antigravity's listing has a number behind it.
20. As a maintainer, I want the decision to support Antigravity recorded in an ADR, with the rules in AGENTS.md, so that a future session knows why the repo root carries a fourth manifest.

## Architecture

Three pieces, each with one job.

The package. The repo root is the Antigravity plugin, as it already is the Claude Code and Codex plugin. Antigravity finds its manifest in `.antigravity-plugin/plugin.json`, its hooks in a root `hooks.json`, and its skills in `skills/`. Antigravity reads hooks only from `hooks.json` at the plugin root, so the root file and Claude Code's `hooks/hooks.json` do not clash. The package has no `rules/` directory: the constitution arrives through the SessionStart hook, so there is nothing always-on to copy. Antigravity runs hook commands through `sh -c` (`cmd /c` on Windows) in the plugin directory and substitutes no variables, so every command in `hooks.json` is a relative path, and it resolves through the install symlink into the checkout.

The translator, hooks/antigravity.mjs. Called with the event name, it is the only module that knows Antigravity's hook contract. Its interface is narrow: an Antigravity payload on stdin, an Antigravity response or nothing on stdout. Behind it sit Lucy's existing hooks, unchanged in contract. It is the adapter at the seam between Antigravity and those hooks; the hooks stay host-neutral. It exports `translate(event, payloadText, { platform })` for in-process tests.

The session's directory comes from the payload's `cwd`, or from the first entry of `workspacePaths` when `cwd` is absent. It never falls back to the hook process's own directory, because that is the plugin, which is this checkout with its own .lucy/.

- SessionStart. The translator runs session-start.mjs as a child process with `{cwd}`. With no usable directory it runs the child in the temp directory, so the state block can never describe this checkout. The child's `additionalContext` becomes one `injectSteps` system message. When the child also returns its missing-constitution `systemMessage`, the translator adds a second system message whose model-facing text is empty and whose `metadata.user_markdown` carries the warning, so Adnan sees it and the model does not.
- PreToolUse, matched to `run_command`. Only a `run_command` call with a string `toolCall.args.CommandLine` is handled. The translator calls the guard's exported `respond()` in process with a Claude-shaped payload built from that command and the session directory, tool name Bash on POSIX and PowerShell on Windows, and `--host=antigravity`. A guard `ask` becomes `{"decision":"ask","reason":...}`, a `deny` becomes `{"decision":"deny","reason":...}`. Anything else prints nothing. The translator never prints `allow`, because Antigravity's `allow` skips its own permission prompt.
- Stop. When `terminationReason` is anything other than `NO_TOOL_CALL`, or the payload has no session directory, the translator prints nothing and the session stops. Otherwise it runs unlazy's stop-hook.mjs as a child process with `{cwd, session_id}`, the session id being the payload's `conversationId`. A `block` result becomes `{"decision":"continue","reason":...}`; anything else prints nothing, and a stop-hook `systemMessage` goes to stderr. `continuationActive` does not change the decision; the stop hook's own six-block release bounds the loop.

Each child gets 8 seconds, under the 10 second timeout `hooks.json` gives every handler, so the translator can still fail open before Antigravity kills it.

The installer, scripts/install-antigravity.mjs. For each Antigravity config home it finds (`~/.gemini/config` and every `~/.t3/userdata/providers/antigravity/*/config` that exists), it makes `plugins/lucy` a symlink to the checkout, a junction on Windows. The home directory comes from `HOME`, then `USERPROFILE`, then `os.homedir()`.

- A correct link is left alone, so a second run changes nothing.
- A wrong or dangling link is removed and replaced, never followed.
- A real directory moves to `.lucy/backups/antigravity-<date>/<home>/` first, where `<home>` is `gemini` or `t3-` plus the first 12 characters of the hash. A cross-volume move falls back to a copy that keeps inner symlinks as links.
- `--check` changes nothing. It prints `linked`, `missing`, or `drifted` per home (a real directory counts as drifted) and exits 1 unless every home is linked.
- No config home at all is an error, and a home that cannot be linked is reported as `failed` with exit 1. An unknown option exits 2.

On this Mac the first run moved both hand-made copies to `.lucy/backups/antigravity-2026-12-07/`.

Error handling. Every hook path fails open. The translator catches every error, writes it to stderr, prints nothing, and exits 0, which Antigravity treats as default behavior; no Lucy failure denies a command, traps a stop, or blocks a session start. The guard's own failure object goes to stderr on Antigravity, since PreToolUse has no message channel without a decision. The installer is the one piece that fails loudly.

## Implementation decisions

### Package

- `.antigravity-plugin/plugin.json` carries name `lucy`, displayName `Lucy`, the shared version and description, and `logo: "assets/icon.png"`. The name matches the hand-made plugin's and the install link's folder name, so the link replaced the old copy in Antigravity's single plugin namespace and agy raises no name-and-folder warning.
- The logo and Claude Code's icon are one file, assets/icon.png. It moved there from .claude-plugin/icon.png because Antigravity's marketplace bundle leaves out paths that start with a dot (ADR-0010 and ADR-0023).
- The root `hooks.json` holds one named hook, `lucy`, mapping to its events: `{"lucy": {"SessionStart": [...], "PreToolUse": [...], "Stop": [...]}}`. A bare map of events fails to parse and the loader skips the whole file; a Claude-style `{"hooks": {...}}` wrapper loads as a hook named "hooks". SessionStart and Stop are flat handler lists, and PreToolUse is one group with matcher `run_command`. Every handler is `node hooks/antigravity.mjs <Event>` with a 10 second timeout.
- The translator is dependency-free Node, as every Lucy hook is (ADR-0015). Its entry check compares real paths, so it runs when reached through the plugins/lucy link.

### Guard

hooks/guard.mjs's host detection accepts `--host=antigravity`. It behaves as claude-code does for dialect, for ask versus deny (deny only for stage-lucy), and for the reason text, and skips the claude-code auto-mode branch, which reads a field Antigravity does not send. Antigravity sets `PLUGIN_ROOT`, which the guard would otherwise read as Codex; the flag takes precedence. This is a host value, not a guard rule, so ADR-0020's closed rule list is untouched.

### Unchanged hooks

session-start.mjs and unlazy's stop-hook.mjs are unchanged. The translator meets their existing stdin contracts, so the vendored unlazy files need no PROVENANCE entry.

### Checks

- scripts/validate-antigravity-plugin.mjs runs without agy, with `--root DIR` for fixtures. It checks that the manifest parses and sets name, version, and description; that the name is `lucy`; that the logo names a file in the package; that the version equals the Claude, Codex, and OpenCode manifests' versions; that `hooks.json` holds exactly one named hook, `lucy`, with all three events; that every PreToolUse group matches `run_command`; that every handler runs `node` on a relative script path inside the plugin that exists, with a timeout of at most 30 seconds; and that no `rules/` directory exists at the repo root.
- check-all's `antigravity` step runs that validator on every run, CI included.
- check-all's `agy-validate` step runs `agy plugin validate . --json` when `agy` is on PATH, without `--strict`, and warns without agy, for the reasons ADR-0023 and ADR-0014 give. `agyFindings()` in scripts/lib/checks.mjs holds the two allowed shared-root warnings and also checks that agy read `.antigravity-plugin/plugin.json`.
- The `hooks` smoke step runs the translator as Antigravity does, from the plugin directory, and expects `ask` for a force push. The same commit moved the stop-hook smoke into a temporary project, so an open ledger in this repo no longer fails check-all.

ADR-0014 lists both steps.

### Trigger eval

- scripts/trigger-eval.mjs has an `antigravity` harness: `agy -p <prompt> --output-format stream-json --model <M> --sandbox --print-timeout 280s`. `--mode plan` would be stricter, but it denies reading a skill, because the plugin link resolves outside the run's directory; `--sandbox` allows the read and restricts the terminal. Each run is a fresh temp directory, and agy creates no project for it, so no fixed `--project` is needed.
- Before running, the harness runs `install-antigravity.mjs --check` and stops when Antigravity does not read this checkout.
- Antigravity has no skill tool. `skillsFromAntigravity()` in scripts/lib/trigger.mjs counts a skill load as a `read_file` or `view_file` step on `skills/<name>/SKILL.md` that reached `DONE`; a read the harness denied ends in ERROR and loaded nothing. A `result` event whose status is not `SUCCESS` is a harness error.
- On every harness, the runner counts loads of user-invoked skills with `userInvokedLoads()`, per run in the JSON results and as a total line in the summary. evals/trigger/README.md describes the Antigravity run.

### Docs

- ADR-0023 records Antigravity as the fourth host: the native manifest, the translator, the symlink install into every config home, the agy-validate rules, and that the user-invoked tier cannot be enforced on Antigravity and is measured instead. ADR-0015's hook table gains the translator's three events, and ADR-0010 records the icon move.
- AGENTS.md names Antigravity among the hosts and carries the invariant that Antigravity reads Lucy only through the `plugins/lucy` links the installer makes in every config home, never through a copy, that hooks/antigravity.mjs alone knows the hook contract, and that the repo root never holds a rules/ directory.
- README has an "Antigravity installation" section: the installer, `--check`, the backups, what the hooks do, that print mode approves asks, and that a user-invoked skill is loaded by asking for it by name. The layout list names `.antigravity-plugin/`, the root `hooks.json`, and assets/.
- CONTEXT.md defines Host (Claude Code, Codex, OpenCode, or Antigravity) and Front end (an app such as T3 Code that launches hosts and adds no skill layer of its own).

### What the probes settled

Four probes ran on 2026-12-07 with a throwaway logging plugin, on agy 1.5.15 and then 1.5.25 after a self-update, and a fifth checked Claude Code's validator once the package existed.

- A plugin directory that is itself a symlink loads, and every event fires. The hook process runs in the resolved target while `PLUGIN_ROOT` is the link path. The symlink install stands; no `plugins.json` entry is needed.
- In print mode, empty PreToolUse output behaves exactly like no hook, `deny` blocks with the reason shown to the agent, and `ask` does not block: `agy -p` approves it. So in print mode only the stage-lucy deny is enforced. Whether empty output leaves an interactive prompt untouched cannot be shown in print mode; it is one of the two manual checks still open (Testing decisions), and ADR-0023 records it as unverified.
- The SessionStart, PreToolUse, and Stop payloads are recorded, scrubbed, in tests/fixtures/antigravity/. `cwd` is present on every event.
- The trigger runner's mode and stream shape, above.
- `claude plugin validate --strict` still passes with the root `hooks.json` and `.antigravity-plugin/` present.

A live `agy -p` smoke in a scratch repository showed the state block quoted by the model, six stop-hook continuations on an unmet gate before the release, and `git add -f .lucy/note.md` denied by the guard with nothing staged.

### Measured result

The trigger baseline (evals/trigger/baseline.md) has Antigravity rows on agy 1.5.25 with gemini-4-neon-low: 33 of 33 cases on 2026-12-07 with 0 user-invoked loads in 99 runs, and 31 of 31 on 2026-12-08 with 0 in 93. Antigravity lists every skill, and the model has not yet read a user-invoked one on its own, so the full listing stays.

Later, scripts/skill-usage.mjs gained an Antigravity column (6b37e5d) that reads the conversation databases in every config home, T3 Code's included.

## Testing decisions

The translator is the seam that gets tests. tests/antigravity-hook.test.mjs feeds it the recorded payload shapes and asserts the printed response, with every fixture in a temporary project, never in this repo's .lucy/gates, and with the translator run as Antigravity runs it, from the plugin directory (this checkout) with `PLUGIN_ROOT` set. Only the payload's `cwd` points at the temporary project:

- SessionStart: the constitution and the state block of the payload's `cwd` as one system message; the state block never taken from the plugin directory; a missing constitution as a user-only message.
- PreToolUse: a guarded command asks with the guard's reason; staging .lucy/ is denied; anything the guard does not match, a malformed payload, or another tool prints nothing and never `allow`.
- Stop: a normal finish with an unmet gate continues with unlazy's reason; the six-block release ends the session; a cancel, an error, or a limit stops regardless of gates; no ledger, no cwd, or a broken payload prints nothing.
- An unknown event, or no event, prints nothing.

These catch contract-mapping mistakes and a lost cwd. They miss whether Antigravity honors the responses, which the probes and the live smoke cover in print mode. Two checks need a live interactive session and stay open on the machine's e2e checklist (.lucy/e2e-checklist.md, not committed): a T3 Code Antigravity session (constitution and state block present, `git push --force` asks, an unmet gate keeps the session going), and the check that empty PreToolUse output leaves Antigravity's own prompt in place.

tests/guard-hook.test.mjs has a `--host=antigravity` case: asks like Claude Code, denies stage-lucy, ignores `PLUGIN_ROOT`, and still asks when the payload carries `permission_mode: "auto"`.

tests/install-antigravity.test.mjs runs against a temporary home: a fresh install links every home, T3 hash folders included; a second run changes nothing; a hand-made copy moves to backups with its inner symlink kept; `--check` reports a missing or wrong link and a run fixes it; a real directory is drifted and `--check` changes nothing; no home is an error, and a T3 folder without config is not a home; an unknown option is a usage error. Windows junctions are covered by CI's Windows leg running the same suite.

tests/antigravity-plugin.test.mjs runs the validator on the real repo and on a tampered copy of the package (a version mismatch, a missing command file, a PreToolUse group that does not match `run_command`, a bare map of events, a stray rules/, a missing logo), and tests `agyFindings()` on report shapes: the two shared-root warnings pass, and any other warning, any error, or a wrong component count fails.

tests/trigger-eval.test.mjs parses recorded `agy` stream-json samples: a model-invoked load, a user-invoked load, and a denied read that loaded nothing, plus either path separator and a non-SUCCESS result as a harness error.

## Out of scope

- OpenCode inside T3 Code. It was fixed separately, by scripts/install-opencode.mjs and the 2026-12-07 amendment to ADR-0012.
- Antigravity's PreInvocation, PostInvocation, and PostToolUse events. Lucy has no hook for them on any host.
- Re-injecting the constitution after compaction on Antigravity; its SessionStart fires once per conversation and it exposes no compact event.
- Antigravity agents, MCP config, and rules from Lucy.
- Reducing the skill listing on Antigravity. The trigger run's user-invoked count decides whether that ever comes back; so far it is zero.
- Publishing Lucy to any Antigravity marketplace.
- Probing which shell `run_command` uses on Windows. The translator hands the guard a PowerShell command there, which ADR-0023 lists as an assumption.
