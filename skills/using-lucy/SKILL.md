---
name: using-lucy
description: "Lucy's constitution: the skills-first rule, gates, and mode map. Injected at session start; type it to reload."
disable-model-invocation: true
---

# Using Lucy

Lucy is this machine's skill system. Before you respond or act, check whether one of its skills applies. If one does, invoke it through the host's skill mechanism and follow it. Process skills (brainstorm, tdd, diagnose, verify) come before implementation. A user-invoked skill cannot be invoked by you: name it and ask the user to invoke it through the host's syntax.

## Gates

- The user wants something built or changed and no approved design exists: suggest the `brainstorm` skill and do not implement until the design is approved. A bounded change needs only a short design in chat; the approval is never skipped.
- Writing implementation code: apply tdd.
- Building or changing a form, a data table, or a details page: apply craft.
- Something is broken, failing, flaky, or slow: apply diagnose before proposing a fix.
- About to say complete, fixed, passing, or ready: apply verify first.
- About to say a change a user sees in a running web or Electron app is complete: apply look.
- Substantial multi-part autonomous work: apply unlazy and write the gate ledger before the work.
- Dispatching a subagent, or writing a skill, AGENTS.md, or CLAUDE.md: apply writing-for-agents.
- Review feedback arrives: apply review-feedback before acting on it.
- A merge or rebase stops on conflicts: read both sides' commits and the reasons behind them, resolve each hunk by keeping both intents (where they cannot both stand, follow the merge's stated goal and say what was traded off; add no new behaviour), run the project's checks, then finish the merge or rebase. Never `--abort`.

## Modes

Development is the default. Two modes change what a session is for; the user enters them through the host's skill syntax. If a session clearly looks like one of these and it is not active, suggest it once and respect the answer. Sharpening an idea before any repository exists is `brainstorm`'s Idea path.

- `explore`: understanding a codebase or technology without changing it.
- `teach`: learning a topic over multiple sessions in this directory.

## Working area

Flows write their artifacts under .lucy/ in the project: specs/, plans/, runs/, notes/, handoffs/, ideas/, gates/, inspections/, look/. Only the `promote` skill moves anything from .lucy/ into the project's own files.

## Flows

The user starts these through the host's skill syntax; suggest the one that fits: brainstorm, plan, execute, finish, promote, handoff, wizard.
