---
name: execute
description: "Execute a plan task by task in a subagent-driven or native lane, with a ledger and a final review."
disable-model-invocation: true
argument-hint: "[plan path]"
---

# Execute

Execute a plan in one of two lanes the user picks every run: subagent-driven, where a fresh subagent implements each task and another reviews it, or native, where this session implements every task itself. Both share setup, the ledger, rulings, the four stops, the final whole-branch review, and finish. The plan is the file the user passed, usually one under `.lucy/plans/`. When they passed none, ask which plan to run before doing anything else.

**Fresh-agent adapter:** Create each fresh implementer or reviewer with no inherited controller history. In Codex, use `spawn_agent` with `fork_turns: "none"` and retain the returned agent id. Send rounds 1 to 3 through `followup_task` to that id; create the rounds 4 and 5 replacement with `fork_turns: "none"` again. On another host, use its equivalent no-history spawn and native follow-up controls. Never rely on a host default to make a worker fresh.

**Narration:** between tool calls, narrate at most one short line. The ledger and the tool results carry the record.

**Continuous execution:** Once the lane is chosen, execute every task without pausing to check in with the user; "Should I continue?" prompts and progress summaries waste their time. The only reasons to stop are the four named below, or all tasks complete.

**Rulings, not stalls.** A running plan does not wait on a human. Conflicts, ambiguities, plan defects, a cap you would have asked to exceed: decide them. The spec is the binding authority, the plan is its argument, and your judgment settles what neither answers. Record every decision in the ledger as `Ruling: <what you decided>. Why: <why>. If wrong: <what it costs>.` and keep going. A wrong ruling costs rework the user can see and undo; a session parked on a question costs their whole day and buys nothing.

Four things stop you, and only these: an irreversible or destructive operation; a security-sensitive action; a side effect outside this worktree that norms say you ask about first (a merge, a push to a shared branch, a publish); and a plan so broken that every path forward is a guess. For those, stop and ask. If the user updates the plan in response, re-read it and re-run the pre-flight scan before continuing.

When you catch yourself about to skip a review, a re-review, a ledger line, or a gate check, to settle a finding outside these rules, or to run past a cap, read [rationalizations.md](rationalizations.md).

## When to use

The user invoked `execute` with a plan whose tasks are mostly independent. The subagent-driven lane runs the task loop below; the native lane runs [native-lane.md](native-lane.md) in its place. Tightly coupled tasks mean the plan needs rework first: tell the user to invoke `plan`. Without a plan there is nothing to execute: tell the user to invoke `plan`, or `brainstorm` when there is no approved spec yet.

## The process

Lane choice, Setup (worktree, ledger, pre-flight scan), each task through the chosen lane, then the final review and Finish.

**Models:** read [model-selection.md](model-selection.md) before your first dispatch. Three of its rules apply to every dispatch: always name the model explicitly, since an omitted one inherits your session's most expensive model; the final whole-branch review runs on the most capable available model; fix rounds 4 and 5 run at least one tier above the implementer that got stuck.

**Review packages:** every reviewer reads its diff from a file. Run this skill's `scripts/review-package PLAN_FILE BASE HEAD`; it writes the commits, stat summary, test integrity report, and diff with context to a uniquely named file and prints its path for the reviewer. Without bash, write `git log --oneline`, `git diff --stat`, unlazy's `node scripts/test-integrity.mjs --base BASE --head HEAD` under `## Test integrity`, and `git diff -U10` for the range to one such file. BASE is the commit recorded before the work under review, never `HEAD~1`, which drops all but a multi-commit task's last commit. Its output never enters your context.

## Lane choice

Read the plan once, note its context and global constraints, and create a todo per task. If the plan names a spec, read that too: the spec is the authority the plan argues from, and conflicts inside the plan resolve against it. Without a reachable spec, rulings are provisional.

Then, before the worktree step, present both lanes and wait for the user's choice. Ask once per invocation of execute: after compaction, the ledger's `Lane:` line is the choice already made.

- **Subagent-driven:** a fresh implementer and a task review on every task, then the final review. Costs the most; catches a wrong task before the next one builds on it.
- **Native:** this session implements every task test first, with the same ledger, rulings, and stop rules, then one fresh whole-branch review on the most capable model. Cheapest and fastest; no independent review until the end; runs well on a mid-tier session model because the plan carries the design.

End with a one-sentence recommendation drawn from the plan: how much its tasks depend on each other's interfaces, how many there are, and what a shipped mistake would cost. Every invocation first looks for this plan's ledger, a `.lucy/runs/<plan-basename>/progress.md` whose first line names this plan file, under this checkout or a worktree `git worktree list` shows, before `sdd-workspace` runs; when it is in another worktree, Setup continues there instead of creating one. A new invocation on a plan with a ledger names the lane its `Lane:` line records and asks whether to keep it. A ledger with no `Lane:` line predates lanes: say so and ask as for a fresh run. Without a subagent tool, native is the only lane: say so in one line and continue without asking.

## Setup

Ensure the work happens in an isolated workspace: invoke `worktree` through the host's skill mechanism to create one or verify the existing one. Never start implementation on a main/master branch without the user's explicit consent.

Conversation memory does not survive compaction, so track progress in a ledger file, not only in todos.

- Each plan owns a workspace: in the worktree, run this skill's `scripts/sdd-workspace PLAN_FILE`. It prints the plan's git-ignored directory (`<repo-root>/.lucy/runs/<plan-basename>/`), home to every artifact for THIS plan: ledger, briefs, reports, review packages. Another plan's directory is never yours to read or write. When the script reports that it added `.lucy/` to the repo's `.gitignore`, commit that one line before Task 1.
- Check for this plan's ledger at `<workspace>/progress.md`. If its first line names your plan file, tasks with a `Task <N>: complete` line are DONE. Do not re-dispatch them; resume at the first task without one. A task whose last line is a fix round is mid-loop: resume the loop at the next round. A ledger whose first line names a different plan file is another plan's progress: leave it in place and start your own, fresh.
- Create the ledger with its identity as the first line, `# execute ledger, plan: <plan file path>`, and the lane as the second, `Lane: native` or `Lane: subagent-driven`, then a note if the plan has no reachable spec. A new invocation writes its lane over the `Lane:` line, or inserts it as the second line when there is none; never overwrite another line.
- The ledger is your recovery map: the commits it names exist in git even when your context no longer remembers creating them. After compaction, trust the ledger and `git log` over your own recollection; when its `Lane:` line says native, read [native-lane.md](native-lane.md) again before the next task.
- `git clean -fdx` will destroy the workspace (it's git-ignored scratch); if that happens, recover from `git log`.

Before Task 1, run the pre-flight scan in [preflight-scan.md](preflight-scan.md): a table of conflicts written to the ledger, each finding ruled on before execution begins.

## Final review

When no tasks remain, package the whole branch: `scripts/review-package PLAN_FILE MERGE_BASE HEAD`, where MERGE_BASE is the commit the branch started from (e.g. `git merge-base main HEAD`). Dispatch it on the most capable available model: invoke `review-changes` through the host's skill mechanism and fill its code-reviewer.md, handing it the package path, the plan as the spec source, and the plan's Review focus section verbatim if it has one, so it checks each listed input class deliberately. Point it at the ledger's `Ruling:`, `Decision:`, deferred-minor, and parked lines so it can weigh your calls and triage which must be fixed before merge. In the native lane, [native-lane.md](native-lane.md) says how this review runs without a subagent tool and who fixes its findings.

In the subagent-driven lane, if the final whole-branch review returns findings, dispatch ONE fix subagent with the complete findings list, not one fixer per finding. Then run exactly one scoped re-review of the fix wave (a review package over FIX_BASE..HEAD, with [re-review-prompt.md](re-review-prompt.md)). Adjudicate any residual findings as [breaker.md](breaker.md) describes. Only the four stop conditions stop you here. There is no second fix wave; residual load-bearing findings reach the user when finish presents the options.

## Finish

Before you delete anything, collect every ledger line containing `Ruling:` (preflight rulings, parked findings, breaker adjudications, all of them) into your final message under "Rulings I made", in the order you made them, each with what it costs if wrong. The list is exhaustive: if the ledger holds a ruling, the list holds it. It is the only place the decisions you took on the user's behalf reach them. Then list every report's "Decisions I made" lines and every ledger `Decision:` line, by task, under "Choices made without you".

When the final whole-branch review is clean and its fixes are merged, delete this plan's briefs, reports, test logs, review packages, `final-review.md`, and `final-re-review.md` from the workspace; the git history is their record now. Keep `progress.md`: promote reads its `Ruling:` lines to reconcile the spec with what was built. Sibling directories belong to other plans; leave them alone.

Invoke `finish` through the host's skill mechanism.

## The task loop

This is the subagent-driven lane. Each subagent gets exactly the context you construct for it, never your session's history, so it stays on its task and your context stays free for coordination.

Invoke `writing-for-agents` through the host's skill mechanism before composing the first dispatch. Every brief, dispatch, and report contract below is a document for an agent and follows it.

Everything you paste into a dispatch prompt, and everything a subagent prints back, stays resident in your context for the rest of the session and is re-read on every later turn. Hand artifacts over as files.

When several tasks are each the same small edit, and whenever you wait on a dispatched subagent, read [batching-and-waiting.md](batching-and-waiting.md).

### 1. Dispatch the implementer

Template: [implementer-prompt.md](implementer-prompt.md). Record BASE (`git rev-parse HEAD`) before dispatching; the review package and fix-round diffs need it.

- **Task brief:** run this skill's `scripts/task-brief PLAN_FILE N`. It extracts the task's full text to a uniquely named file and prints the path. Compose the dispatch so the brief stays the single source of requirements. Your dispatch should contain: (1) one line on where this task fits in the project; (2) the brief path, introduced as "read this first; it is your requirements, with the exact values to use verbatim"; (3) interfaces and decisions from earlier tasks that the brief cannot know; (4) your resolution of any ambiguity you noticed in the brief; (5) the plan's global constraints, verbatim; (6) the report-file path and report contract. Exact values (numbers, magic strings, signatures, test cases) appear only in the brief and the global constraints. Never make a subagent read the whole plan file.
- **Report file:** name the implementer's report file after the brief (brief `.../task-N-brief.md`, report `.../task-N-report.md`) and put it in the dispatch prompt. The implementer writes the full report there and returns only status, commits, a one-line test summary, concerns, and the decisions later tasks may depend on, which item (3) carries forward.
- A dispatch prompt describes one task, not the session's history. Do not paste accumulated prior-task summaries ("state after Tasks 1-3") into later dispatches. A fresh subagent needs its task, the interfaces it touches, and the global constraints. Nothing else.
- Keep the implementer template's no-subagents contract in the dispatch: the implementer dispatches no helpers and no reviewer; review arrives from you, after the report. A report showing a reviewer the implementer spawned is a defect to flag, not extra assurance: it duplicates the task review.
- If an earlier task parked a finding in the area this task touches, carry a pointer to that ledger entry in the dispatch.
- Record the implementer's agent identity from the dispatch result; fix-loop rounds 1-3 resume this agent.
- Never dispatch multiple implementation subagents in parallel (conflicts).

### 2. Handle the report

Implementer subagents report one of four statuses:

**DONE:** generate the review package from the BASE you recorded and dispatch the task reviewer with the printed path.

**DONE_WITH_CONCERNS:** read the concerns first. Concerns about correctness or scope are addressed before review; observations (e.g., "this file is getting large") are noted, and review proceeds.

**NEEDS_CONTEXT:** provide the missing context and re-dispatch.

**BLOCKED:** assess the blocker. A context problem gets more context and the same model; a task that needs more reasoning gets a more capable model; a task too large is broken into smaller pieces; a wrong plan gets a ruling on the correction, ledgered and carried in the re-dispatch. Never ignore an escalation or force the same model to retry without changes.

Answer an implementer's questions, before or mid-task, clearly and completely, with any context it lacks, and don't rush it into implementation.

### 3. Review the task

Template: [task-reviewer-prompt.md](task-reviewer-prompt.md). Never skip the task review, and never accept a report missing either verdict, spec compliance or task quality. Implementer self-review never replaces the task review. Never dispatch a task reviewer without a review package.

- **Reviewer inputs:** the task reviewer gets three paths, the same brief file, the report file, and the review package, plus the global constraints that bind the task.
- The global-constraints block you hand the reviewer is its attention lens. Copy the binding requirements verbatim from the plan's global constraints section or the spec: exact values, exact formats, and the stated relationships between components ("same layout as X", "matches Y"). The reviewer's template already carries the process rules (YAGNI, test hygiene, review method); the constraints block is for what THIS project's spec demands.
- Add no open-ended directives like "check all uses" or "run race tests if useful" without a concrete, task-specific reason, and do not ask a reviewer to re-run tests the implementer already ran on the same code; the implementer's report carries the test evidence.
- Never pre-judge findings: a finding you expect to be a false positive is raised by the reviewer and adjudicated in the loop. A dispatch containing "do not flag," "don't treat X as a defect," "at most Minor," or "the plan chose" is pre-judging, usually to spare yourself a review loop; rewrite it.

The task reviewer may report "cannot verify from diff" items: requirements that live in unchanged code or span tasks. These do not block the rest of the review, but you must resolve each one yourself before marking the task complete: you hold the plan and cross-task context the reviewer lacks. An item you confirm as a real gap enters the fix loop with the other findings.

### 4. The fix loop

The loop triggers when the review reports spec issues, any Critical or Important finding, or a "cannot verify from diff" item you confirmed as a real gap. Two routes leave it immediately:

- Record Minor findings in the progress ledger as you go (`Task <N>: minor (deferred): <one-liner>`); the final review triages them. A roll-up nobody reads is a silent discard. Minor findings never enter the loop.
- A finding labeled plan-mandated, or any finding that conflicts with what the plan's text requires, is yours to rule on: weigh the finding against the plan text, decide with the spec as the binding authority, and ledger the ruling before you act on it. Do not dismiss the finding because the plan mandates it, and do not dispatch a fix that contradicts the plan without a recorded ruling.

Everything else enters the loop. A fix round is one fix dispatch plus one scoped re-review. Five rounds maximum per task:

**Rounds 1-3: resume the original implementer.** Send it the open findings verbatim. Its context is intact: it knows the task, the code, and its own choices. If your harness cannot send another message to a live subagent, dispatch a fresh implementer carrying the brief path, the report-file path, and the findings; the report file is the persistent memory either way.

**Rounds 4-5: dispatch a fresh implementer on a more capable model**, with the brief path, the report-file path, the open findings, and this framing: "A prior implementer attempted this task [N] times; you own it now. Read the report file for what was tried."

**Every round, either way:** the implementer fixes, re-runs the tests covering the amended code, appends its fix report to the same report file, and returns the short contract. Before the re-review, confirm the fix report contains the covering tests, the command run, and the output. Name the covering test files in the fix message; a one-line fix does not need the whole suite.

**The re-review is scoped.** Package FIX_BASE..HEAD, where FIX_BASE is the head the previous review saw, and dispatch [re-review-prompt.md](re-review-prompt.md) with the findings list, the brief, the report file, and the package path. The re-reviewer verdicts each finding ADDRESSED or NOT ADDRESSED and flags new breakage in the fix diff only. New Critical/Important breakage in the fix diff joins the open findings list. Out-of-scope observations go to the ledger as deferred minors; they never extend the loop.

**After each round,** append to the ledger:
`Task <N>: fix round <R>/5 (<X> addressed, <Y> open: <finding one-liners>; commits <a7>..<b7>)`

Never fix findings yourself in the controller session. Your context stays clean for coordination, and controller fixes skip review.

**The breaker.** When round 5's re-review still leaves findings open, stop dispatching and adjudicate each open finding as [breaker.md](breaker.md) describes.

### 5. Complete the task

When the review comes back clean, or every open finding is parked with a ruling at the cap, check the task's gates. If the task declares a Gates: ledger, invoke `unlazy` through the host's skill mechanism and run --reverify on that ledger; the task completes only on ALL MET. execute drives, unlazy proves. An unmet gate is a finding: it enters the fix loop like a confirmed spec gap, and the round count continues from where the review left it.

Then append the completion line to the ledger in the same message as your other bookkeeping:

- `Task <N>: complete (commits <base7>..<head7>, review clean)`
- `Task <N>: complete (commits <base7>..<head7>, <K> parked)` after a tripped breaker

Then mark the todo complete and move on.
