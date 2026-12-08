# Lucy

Lucy is my personal plugin system: the home of my own skills, hooks, and agents. It supports Claude Code, Codex, OpenCode, and Antigravity.

Lucy replaces the superpowers plugin. Its skills are merged from superpowers 6.3.0, mattpocock/skills, and Leonxlnx/unlazy (all MIT, provenance in every skill directory) and adapted to my workflow. The design is in docs/specs/2026-08-27-lucy-skill-system-design.md and docs/adr/.

## How it is organised

- The constitution (skills/using-lucy) is injected into every session by a SessionStart hook: the skills-first rule, the gates, the mode map. When the project's .lucy/ area has open work, a short <LUCY-STATE> block follows it: unmet gates, the latest execute run, and a recent handoff.
- Fifteen model-invoked skills are the only ones in the model's listing: tdd, diagnose, verify, writing-for-agents, review-feedback, grilling, domain-modeling, review-changes, worktree, finish, unslop, unlazy, craft, inspect, look. A merge or rebase that stops on conflicts is handled by a gate in the constitution, not a skill.
- craft holds playbooks for implementation areas where agents cut corners: forms, data tables, and details pages. A playbook ends by invoking inspect.
- inspect holds reviewers that judge an implementation against quality factors for forms, data tables, and details pages, on the current diff by default or a named scope such as all forms, all tables, or all details pages. Its scan, skills/inspect/scripts/scan.mjs, exits non-zero on error findings, and every finding names the craft section that fixes it.
- look runs a web or Electron app before a change a user sees is called done: it writes the expected screens down first, captures every step at 1280 px and 375 px with Playwright or the host's browser, fails on console errors and failed requests, and judges each screenshot. inspect hands it the checks that need a browser. Anything it cannot run is Not verified.
- The remaining user-invoked skills are brainstorm, plan, execute, promote, handoff, wizard, explore, teach, and codebase-design. brainstorm's Idea path sharpens an idea before a repository exists. codebase-design is a vocabulary that tdd, brainstorm, and explore read by path.
- Flows write under .lucy/ in the project (specs, plans, runs, notes, handoffs, ideas, gates, inspections, look). Only promote moves anything into the project's own files. unlazy's Stop hook keeps a session from ending while gates are unmet.
- A PreToolUse guard asks before force pushes to main or master, `git reset --hard`, forced `git clean`, `git worktree remove --force`, `--no-verify`, and recursive deletes of a root, a home directory, a `.git` directory, or a `..` path, and refuses to stage `.lucy/`. It is a belt, not a sandbox: it reads only literal spellings and literal variables the same command assigns, and ADR-0020 lists what it does not see.

## The main flow

1. brainstorm sharpens an idea into an approved design: a short one in chat for a small change, a spec in .lucy/specs/ for a large one, or an idea brief before a repository exists.
2. plan turns the approved spec into bite-sized tasks in .lucy/plans/, with a contract inventory that maps every required outcome to a task and a check.
3. execute runs the plan task by task, in subagents or natively, with a ledger in .lucy/runs/ and unlazy gates where the plan declares them.
4. finish runs the suite, re-verifies the ledgers, then merges, opens a PR, or keeps the branch, and cleans up the worktree.
5. promote turns the spec and notes into project documentation, corrected against what was built.

Keep steps 1 and 2 in one context window; each execute run starts fresh from the plan. At a session boundary, handoff writes the document for the next session, and skills/handoff/PHASE-BOUNDARIES.md says when a handoff is the right move.

## Claude Code development machine

Clone, link every shipped and draft skill into ~/.claude/skills as symlinks, and wire the three hooks into ~/.claude/settings.json:

```bash
scripts/link-skills.sh
node scripts/install-dev-hooks.mjs
```

A git pull keeps skills current. New skills start in drafts/ (linked locally, not shipped) and pass scripts/check-skill.sh before moving into skills/. Retired skills go to deprecated/. Remove the hooks with `node scripts/install-dev-hooks.mjs --uninstall`. Do not also install the Claude Code plugin on this machine, because the symlinks would load every skill twice.

## Claude Code installation

```
/plugin marketplace add adnancrnovrsanin/lucy
/plugin install lucy@lucy
```

Skills arrive namespaced, for example /lucy:brainstorm, and the hooks come with the plugin. Lucy's hooks (SessionStart, Stop, and the PreToolUse guard) and the unlazy checker need Node 16 or newer; without Node no constitution loads.

## Codex installation

For a local checkout, add its marketplace and install Lucy:

```bash
codex plugin marketplace add /absolute/path/to/lucy
codex plugin add lucy@lucy-codex
```

For another machine, add the remote marketplace and install it:

```bash
codex plugin marketplace add adnancrnovrsanin/lucy
codex plugin add lucy@lucy-codex
```

After a remote update, refresh the marketplace, then reinstall the plugin:

```bash
codex plugin marketplace upgrade lucy-codex
codex plugin remove lucy@lucy-codex
codex plugin add lucy@lucy-codex
```

For a local checkout, rerun the remove and add commands after changing the plugin. Open `/hooks`, inspect Lucy's hook commands, and explicitly trust them only when they point to the expected files. Installing Lucy does not trust hooks automatically.

Codex has no guard. It hashes the whole plugin bundle before every hook run, which put the guard at about 1.3 s per shell call, so the Codex manifest names hooks/codex-hooks.json, which holds only SessionStart and Stop (ADR-0020). After a reinstall that changes the hooks, trust them again in `/hooks`.

Invoke a Lucy skill in Codex with its plugin-qualified selector, for example `$lucy:brainstorm`.

## OpenCode installation

OpenCode needs two entries in its global config, `~/.config/opencode/opencode.jsonc`. The skills entry makes every Lucy skill resolve from this checkout, in every project on the machine. The plugin entry loads `.opencode-plugin`, which puts the constitution in front of every session, the job the SessionStart hook does for Claude Code. T3 Code runs the same `opencode` binary with the same global config, so one install covers it too.

```sh
node scripts/install-opencode.mjs
```

It adds both entries and leaves every other key alone; a second run changes nothing. It then runs `opencode reload`, so the background service that T3 Code talks to rereads the config. A config with comments is never rewritten: the script prints the entries to add by hand. `node scripts/install-opencode.mjs --check` reports each entry as present or missing and exits 1 unless both are present.

```jsonc
{
  "skills": ["/absolute/path/to/lucy/skills"],
  "plugins": ["/absolute/path/to/lucy/.opencode-plugin"],
}
```

Invoke a skill by its ID, for example `@brainstorm`, or ask the agent to load one. Skills marked user-invoked stay out of the model's listing, as they do in the other hosts. Change a skill or the constitution and OpenCode picks it up on the next request; run `opencode reload` after changing the plugin code.

`opencode plugin add` installs npm and Git packages only, so a local checkout is wired through `plugins`. Do not copy Lucy's skills into `~/.config/opencode/skills` as well, because two sources would need to stay in sync.

The unlazy Stop hook has no OpenCode equivalent. OpenCode V2 has no hook at the end of a session, so a session there is not held back by an unmet gate ledger; the ledger and the checks in verify are what enforce the gates.

The plugin also runs Lucy's guard on shell commands through OpenCode's permission hook: it asks before the commands listed above and refuses to stage `.lucy/`. The terminal shows the command but not the guard's reason, and `--auto` approves its asks.

## Antigravity installation

Antigravity reads plugins from a config home: ~/.gemini/config for the `agy` CLI and the Antigravity app, and one folder per profile under ~/.t3/userdata/providers/antigravity/ when T3 Code launches it. One command points every home it finds at this checkout:

```sh
node scripts/install-antigravity.mjs
```

It makes `plugins/lucy` in each home a symlink to the checkout (a junction on Windows), so a change to a skill or a hook reaches every Antigravity front end at once. A real directory already there, such as a hand-made copy, moves to `.lucy/backups/antigravity-<date>/` first, and a correct link is left alone. `node scripts/install-antigravity.mjs --check` reports each home as linked, missing, or drifted and exits 1 unless all are linked; run the installer again when T3 Code adds a profile.

The root `hooks.json` runs hooks/antigravity.mjs, which translates Antigravity's hooks onto Lucy's: the constitution and the `<LUCY-STATE>` block at session start, the guard on `run_command`, and the unlazy Stop hook when a turn ends normally. In print mode (`agy -p`) Antigravity approves the guard's asks; only its refusal to stage `.lucy/` holds there. Antigravity lists every skill, user-invoked ones included; ask the agent to load one by name, for example "use the brainstorm skill".

## Layout

- AGENTS.md: the rules for working in this repo, for any agent. .claude/CLAUDE.md only imports it.
- LICENSE and NOTICE: Lucy is Apache-2.0; vendored or adapted skills keep the licence in their own LICENSE file.
- .claude-plugin/: Claude Code plugin and marketplace manifests
- .codex-plugin/: Codex plugin manifest
- .opencode-plugin/: OpenCode plugin package, which injects the constitution and runs the guard
- .antigravity-plugin/: Antigravity plugin manifest; hooks.json at the root is its hooks file
- assets/: the plugin icon, shared by the Claude Code and Antigravity manifests
- .agents/plugins/marketplace.json: Codex marketplace manifest
- hooks/: hooks.json, codex-hooks.json (Codex, without the guard), session-start.mjs (constitution plus the <LUCY-STATE> block), guard.mjs (the PreToolUse guard), antigravity.mjs (Antigravity's hooks translated onto these), lib/ (shared with .opencode-plugin)
- skills/: shipped skills, flat, one directory each with SKILL.md, agents/openai.yaml, PROVENANCE.md, and LICENSE where vendored
- drafts/: work in progress, never shipped
- deprecated/: retired, neither linked nor shipped
- scripts/: check-all.mjs (runs every repo check; run it before each commit), trigger-eval.mjs (the trigger suite on OpenCode, Codex, and Antigravity), skill-usage.mjs (sessions that used each Lucy skill in Claude Code, OpenCode, Codex, and Antigravity, 30 and 90 days), link-skills.sh, check-prose.sh, check-skill.sh, install-dev-hooks.mjs, install-antigravity.mjs, install-opencode.mjs, validate-codex-plugin.mjs, validate-opencode-plugin.mjs, validate-antigravity-plugin.mjs
- docs/: ADRs and design specs
