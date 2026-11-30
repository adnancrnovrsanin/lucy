# 0013: verify keeps its name after Claude Code bundled /verify

Date: 2026-11-30
Status: accepted

## Context

ADR-0003 names Lucy's skills so that none collides with a skill Claude Code already exposes, because the dev machine loads them un-namespaced from ~/.claude/skills. When verify was named, Claude Code had no skill by that name. Claude Code now bundles /verify, which builds and runs the app to confirm a change, alongside /run.

A test on 2026-11-30 with Claude Code 2.1.332 on the dev machine showed the result of the collision. The skill listing holds one verify entry, carrying Lucy's description. Typing /verify loads Lucy's SKILL.md from ~/.claude/skills/verify, not the bundled skill. The desktop app's harness instruction to run /verify before a commit therefore reaches Lucy's verify. With the plugin installed instead of symlinks, Lucy's skill is lucy:verify and the bundled /verify stays reachable.

## Decision

- verify keeps its name.
- On the dev machine, Lucy's verify shadows the bundled /verify on purpose. The bundled app-driving check stays reachable through the bundled /run.

## Consequences

- The constitution gate, the process skills, and the evals that name verify (33 files) stay as they are.
- The harness's "run /verify before commit" step applies Lucy's evidence rule: run the command that proves the claim and read its output before committing.
- The naming check in AGENTS.md applies when a skill is named. A later collision with a newly bundled Claude Code skill is decided case by case in an ADR like this one, by testing which skill the name reaches.
