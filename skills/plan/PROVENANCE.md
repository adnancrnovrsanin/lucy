# Provenance

Merged skill.

## https://github.com/obra/superpowers, version 6.3.0, commit b36e0829c6d0140e93cfef2ca599b1b07d4a7797, path skills/writing-plans

Pin: obra/superpowers b36e0829c6d0140e93cfef2ca599b1b07d4a7797 skills/writing-plans
Reviewed: 22f0b463e7a5e579904dd6211a520321035526f7 2026-12-04
Taken: the whole method: the overview (plans written for an engineer with zero context on the codebase, bite-sized tasks, DRY, YAGNI, TDD, frequent commits), the scope check, file structure, task right-sizing, bite-sized granularity, the plan document header with its global constraints block, the task structure template with files, interfaces, and five steps, the no-placeholders list, and the three self-review checks.
Changed: the save path moved from docs/superpowers/plans/ to .lucy/plans/, the user-preference override dropped since ADR-0005 fixes the working area, and the git check-ignore guard from ADR-0005 added before the first write; the header blockquote now names Lucy's execute skill; the execution handoff became "Tell the user to invoke `execute` with the path through the host's skill syntax" with the subagent-versus-inline choice removed, since execute decides; the worktree context line and the announce line dropped; plan-document-reviewer-prompt.md dropped; the "step" bullets rewritten as a plain list; em dashes and Title Case headings rewritten.

## https://github.com/obra/superpowers, version 6.4.2, commit 8ca22dba9a94f28898bbce59f2537ff4d87c747d (PR #2333), and version 6.4.1, commit 5bf4e78011075bcfc0dc295f0724994cd123ee71 (PR #2319), path skills/writing-plans

Pin: obra/superpowers 8ca22dba9a94f28898bbce59f2537ff4d87c747d skills/writing-plans
Pin: obra/superpowers 5bf4e78011075bcfc0dc295f0724994cd123ee71 skills/writing-plans
Reviewed: 22f0b463e7a5e579904dd6211a520321035526f7 2026-12-04
Taken from 6.4.2: lean plans that record decisions, not code bodies. The overview's reader (an engineer who has not seen the codebase or the spec, writes idiomatic code once the interface and test are exact, and makes reasonable choices where the plan leaves them open), step granularity as one action with a checkable result, Step 3 as a signature and file with a body only for an undetermined algorithm or fixed copy, the "What a step contains" section that replaced the no-placeholders list, the step scan, and the proportion check.
Taken from 6.4.1: the Review focus header section and its self-review item.
Changed: upstream's "a reference to another task: that task's Interfaces block says what to use" became a self-contained task rule, since execute hands each implementer only its own task; Consumes restates the consumed signatures. Modify names a function instead of a line range, which goes stale once implementers write bodies. Step 1 keeps the test's name and exact assertions, with the import that pins the module path. A code step and the Interfaces lines carry the failure contract. The Review focus section holds at most five lines instead of exactly five, sits between Global constraints and Contract inventory, and says "None found." when the check found nothing. The proportion check excludes the header sections and never trims the contract inventory (ADR-0006). A gated task pins the paths, test names, commands, and expected output its unlazy checks run and match, and a craft task carries its complete field table, table plan, or page plan in its own section, worked out with craft while planning. A task that changes what a user sees in a running web or Electron app carries the look gate pair in its ledger (ADR-0027). The handoff asks the user to review the plan, since invoking execute approves its decisions. The commit message follows the repo's commit style. The template example became a coherent `parse_duration` task. Upstream's Native-versus-Subagent handoff was not taken, since execute decides.

## https://github.com/mattpocock/skills, commit 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76, path skills/engineering/to-tickets

Pin: mattpocock/skills 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76 skills/engineering/to-tickets
Reviewed: 5da0a4333732cf4228a9a8cdb3559d0032ae96ef 2026-12-04
Taken: the vertical-slice rules (a narrow but complete path through every layer, demoable or verifiable on its own, sized to one fresh context window, prefactoring first), blocking edges with the frontier rule, and the expand-contract sequence for wide refactors.
Changed: folded into the Task shape section, the Blocked by line of the task template, and its explanation; the issue tracker, the triage label, the setup pointer, the quiz round, and the two ticket templates dropped, since plan writes one plan file.

## https://github.com/Leonxlnx/unlazy, commit 473d4b80421c36d733042434cd4b938f81a19ef1, path templates/PLAN.md

Pin: Leonxlnx/unlazy 473d4b80421c36d733042434cd4b938f81a19ef1 templates/PLAN.md
Reviewed: 16671491f6679ad9378f52604d3bc2415b4120c7 2026-12-04
Taken: the contract inventory idea and the table shape (ID, required outcome, owner, observing check).
Changed: reduced to four columns, without disposition and revision; the owner is a plan task and the check is a command or review; the leaf dispatch table, the state vocabulary, the tree, and the status log dropped. The Gates line of the task template points at an unlazy ledger under .lucy/gates/.

## Tier

user-invoked (tier 3): typed by the user after brainstorm.
