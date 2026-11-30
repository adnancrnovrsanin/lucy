# Lucy

Lucy is my personal plugin system: the home of my own skills, hooks, and agents. It supports Claude Code, Codex, and OpenCode.

Lucy replaces the superpowers plugin. Its skills are merged from superpowers 6.3.0, mattpocock/skills, and Leonxlnx/unlazy (all MIT, provenance in every skill directory) and adapted to my workflow. The design is in docs/superpowers/specs/2026-08-27-lucy-skill-system-design.md and docs/adr/.

## How it is organised

- The constitution (skills/using-lucy) is injected into every session by a SessionStart hook: the skills-first rule, the gates, the mode map. When the project's .lucy/ area has open work, a short <LUCY-STATE> block follows it: unmet gates, the latest execute run, and a recent handoff.
- Sixteen model-invoked skills are the only ones in the model's listing: tdd, diagnose, verify, writing-for-agents, review-feedback, grilling, domain-modeling, codebase-design, review-changes, worktree, finish, resolve-conflicts, unslop, unlazy, craft, inspect.
- craft holds playbooks for implementation areas where agents cut corners: forms, data tables, and details pages. A playbook ends by invoking inspect.
- inspect holds reviewers that judge an implementation against quality factors for forms, data tables, and details pages, on the current diff by default or a named scope such as all forms, all tables, or all details pages. Its scan, skills/inspect/scripts/scan.mjs, exits non-zero on error findings, and every finding names the craft section that fixes it.
- The remaining user-invoked skills are brainstorm, plan, execute, promote, handoff, wizard, idea, explore, teach, and lucy.
- Flows write under .lucy/ in the project (specs, plans, runs, notes, handoffs, ideas, gates, inspections). Only promote moves anything into the project's own files. unlazy's Stop hook keeps a session from ending while gates are unmet.

## Claude Code development machine

Clone, link every shipped and draft skill into ~/.claude/skills as symlinks, and wire the two hooks into ~/.claude/settings.json:

```bash
scripts/link-skills.sh
node scripts/install-dev-hooks.mjs
```

A git pull keeps skills current. New skills start in drafts/ (linked locally, not shipped) and pass scripts/check-skill.sh before moving into skills/. Retired skills go to deprecated/. List everything with scripts/list-skills.sh. Remove the hooks with `node scripts/install-dev-hooks.mjs --uninstall`. Do not also install the Claude Code plugin on this machine, because the symlinks would load every skill twice.

## Claude Code installation

```
/plugin marketplace add adnancrnovrsanin/lucy
/plugin install lucy@lucy
```

Skills arrive namespaced, for example /lucy:brainstorm, and the hooks come with the plugin. Lucy's hooks (SessionStart and Stop) and the unlazy checker need Node 16 or newer; without Node no constitution loads.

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

Invoke a Lucy skill in Codex with its plugin-qualified selector, for example `$lucy:brainstorm`.

## OpenCode installation

OpenCode needs two entries in `~/.config/opencode/opencode.jsonc`. The skills entry makes every Lucy skill resolve from this checkout, in every project on the machine. The plugin entry loads `.opencode-plugin`, which puts the constitution in front of every session, the job the SessionStart hook does for Claude Code.

```jsonc
{
  "skills": ["/absolute/path/to/lucy/skills"],
  "plugins": ["/absolute/path/to/lucy/.opencode-plugin"],
}
```

Invoke a skill by its ID, for example `@brainstorm`, or ask the agent to load one. Skills marked user-invoked stay out of the model's listing, as they do in the other hosts. Change a skill or the constitution and OpenCode picks it up on the next request; run `opencode reload` after changing the plugin code.

`opencode plugin add` installs npm and Git packages only, so a local checkout is wired through `plugins`. Do not copy Lucy's skills into `~/.config/opencode/skills` as well, because two sources would need to stay in sync.

The unlazy Stop hook has no OpenCode equivalent. OpenCode V2 has no hook at the end of a session, so a session there is not held back by an unmet gate ledger; the ledger and the checks in verify are what enforce the gates.

## Layout

- AGENTS.md: the rules for working in this repo, for any agent. .claude/CLAUDE.md only imports it.
- LICENSE and NOTICE: Lucy is Apache-2.0; vendored or adapted skills keep the licence in their own LICENSE file.
- .claude-plugin/: Claude Code plugin and marketplace manifests
- .codex-plugin/: Codex plugin manifest
- .opencode-plugin/: OpenCode plugin package, which injects the constitution
- .agents/plugins/marketplace.json: Codex marketplace manifest
- hooks/: hooks.json, session-start.mjs (constitution plus the <LUCY-STATE> block), lib/ (shared with .opencode-plugin)
- skills/: shipped skills, flat, one directory each with SKILL.md, agents/openai.yaml, PROVENANCE.md, and LICENSE where vendored
- drafts/: work in progress, never shipped
- deprecated/: retired, neither linked nor shipped
- scripts/: check-all.mjs (runs every repo check; run it before each commit), trigger-eval.mjs (the trigger suite on OpenCode and Codex), skill-usage.mjs (Lucy skill use in Claude Code sessions, 30 and 90 days), link-skills.sh, list-skills.sh, check-prose.sh, check-skill.sh, install-dev-hooks.mjs, validate-codex-plugin.mjs, validate-opencode-plugin.mjs
- docs/: ADRs and design specs
