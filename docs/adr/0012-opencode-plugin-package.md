# 0012: OpenCode loads Lucy as a local plugin directory plus a skills source

Date: 2026-11-30
Status: accepted; amended by ADR-0015 (shared constitution loader and the state block), ADR-0020 (guard hook), and the 2026-12-07 amendment below (the installer)

## Context

Claude Code reads Lucy as a plugin: the skills come from the marketplace package, and `hooks/hooks.json` adds a SessionStart hook that injects the constitution and a Stop hook that holds a session open while a gate ledger is unmet. Codex reads the same tree through its own manifest. OpenCode, the third host Adnan runs, has a different extension model. `opencode plugin add` installs npm and Git packages only, a local plugin is wired through the `plugins` array in `opencode.json(c)`, and the V2 plugin API has no SessionStart or Stop hook. Its `context` session hook can add text to the system prompt before each model request, which is the closest equivalent of the constitution injection.

Two shapes were considered: point OpenCode's `instructions` at `skills/using-lucy/SKILL.md`, or ship a small plugin that reads the same file. The instructions route needs no code, but it feeds the file's YAML frontmatter into the prompt, and that frontmatter carries `disable-model-invocation: true`, which the model would read as an instruction.

## Decision

- `.opencode-plugin/` is an OpenCode plugin package: a `package.json` with `type: module` and an `exports` entry pointing at `index.js`, and an `index.js` with no dependencies, so the directory loads without an install. It exports a plain plugin object with `id` and `setup` instead of importing `@opencode/plugin`, because a local directory has no `node_modules` to resolve that package from.
- `setup` registers one `context` hook. It strips the frontmatter from `skills/using-lucy/SKILL.md`, wraps the body in the same `<LUCY>` block the Claude Code hook prints, and adds it as one system part when no `<LUCY>` part is present yet. It rereads the file when its modification time changes.
- Skills reach OpenCode through the global `skills` array, not through the plugin. OpenCode's own discovery, precedence, and file watching stay in charge.
- The unlazy Stop hook is not ported, because OpenCode V2 has no hook at the end of a session.
- The plugin also registers Lucy's guard (ADR-0020) through `ctx.permission.hook("evaluate")`: on action `shell` it sets effect `ask`, or `deny` for staging `.lucy/`. It sits in its own try/catch after the context hook and fails open, and the project directory stands in for the command directory because the event carries no cwd.
- `scripts/validate-opencode-plugin.mjs` holds the package's invariants, and `tests/opencode-plugin.test.mjs` proves the validator rejects a constitution that is not wrapped and one that keeps its frontmatter. The package version stays equal to the Claude Code and Codex manifests.

## Consequences

- An OpenCode machine needs two entries in `~/.config/opencode/opencode.jsonc`: `skills` pointing at `skills/`, and `plugins` pointing at `.opencode-plugin`.
- The constitution reaches every OpenCode request, so a session keeps the gates across a context reload, and it costs its tokens on each request rather than once per session.
- OpenCode sessions are not held open by an unmet gate ledger. The ledger and the checks in verify carry the gate there.
- Three manifests now carry one version, and the validator fails when they drift.
- The guard's decision matches Claude Code's, but its display does not: the terminal shows the command without the reason, `--auto` approves every ask, and a `cd` that OpenCode folds into its own directory handling never reaches the guard. The temp exemption sees only absolute targets.

## Amendment, 2026-12-07

The two config entries were written by hand, and nothing checked them: the 2026-12-07 audit found them missing on the Mac, so no OpenCode session there, T3 Code's included, had the constitution, the state block, or the guard. `scripts/install-opencode.mjs` now writes both entries into the global config and `--check` reports them. It edits only a config that is plain JSON, keeps every other key and entry, and prints the entries instead when the file has comments, because rewriting JSONC would drop them. After a write it runs `opencode reload`, since T3 Code talks to OpenCode's background service, which reads the config once. A probe on OpenCode 2.2.5 confirmed both entries and the plugin's three effects; the same version dropped `opencode run --archived`, so the trigger runner no longer passes it.
