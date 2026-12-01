# Native lane

Read this when the user chose the native lane, when no subagent tool exists, and again after compaction in a native run: this session implements every task itself, and the final whole-branch review is the one fresh context the run buys.

Setup is SKILL.md's: plan and spec read, worktree, workspace, ledger with `Lane: native`, pre-flight scan. Continuous execution, rulings, and the four stops are SKILL.md's too and hold unchanged. Before Task 1, invoke `tdd` through the host's skill mechanism; it governs every step of every task. The tests a brief names are tdd's confirmed seams: test at them without asking. Where tdd would ask the user (another seam, an exception such as configuration or generated code), make the call and record it as a `Decision:` line.

Every tool result stays in your context for the rest of the run. Read a brief, never the whole plan again. Redirect long command output to a file in the workspace and read its tail; `task-done` does this for the task's final run.

## Each task

1. Run this skill's `scripts/task-start PLAN_FILE N`. It prints the brief path and BASE, the commit the task's range is cut from, and ledgers `Task <N>: started (base <sha>)`. For a task already started, it prints the recorded BASE instead: run `git status` and `git log --oneline BASE..HEAD`. Steps those commits hold are done; uncommitted changes are this task's work from before compaction, so finish them. Read the brief for every task, including one you remember: memory holds a summary, the brief holds the exact values, signatures, and test cases. Mark the task's todo in progress.
2. Work the steps in order. The plan fixes signatures, exact values, and named tests; the bodies are yours to write, test first. A test that passes before its implementation exists is a finding about the test. Open choices are yours to make, never a blocker: word each as `Task <N>: Decision: <what you chose>. Why: <why>.` for step 4.
3. Compare every `Expected:` line with the real output of its command. Wrong code: invoke `diagnose` through the host's skill mechanism and fix the cause, never the symptom. Wrong plan (a step contradicts the spec, an earlier task's interface differs from what this one consumes, a command cannot work): rule on the smallest change the spec allows, worded as `Task <N>: ` plus SKILL.md's ruling format, for step 4, and continue. Later tasks read the ruling from the ledger.
4. Commit as the plan's commit steps say. In the same call as each commit, append every `Ruling:` and `Decision:` line made since the previous commit, each once. A task may span several commits; BASE cuts its range, never `HEAD~1`.

## Complete the task

Before the completion line, each of these holds, with evidence from this session:

- Every test the brief names exists and ran in this task, and you read its output.
- Every `Expected:` line was compared with real output.
- Every deviation from the brief has a `Ruling:` line.
- A task that declares a Gates: ledger shows ALL MET: invoke `unlazy` through the host's skill mechanism and run --reverify on that ledger. An unmet gate means the task is not complete: fix the gap test first in this session and re-check.

A task resumed after compaction re-runs the brief's named tests and every `Expected:` command that should pass now. A red-phase `Expected:` line for a step already committed is not observed again: the commit is its record.

Then run this skill's `scripts/task-done PLAN_FILE N BASE -- <test command>` with the BASE task-start printed and, as the test command, the brief's last verification command or the test command covering every test the brief names. It runs the command, keeps the full output in the workspace, prints its tail, and only on exit 0 appends `Task <N>: complete (commits <base7>..<head7>, tests: <command>: <last output line>)`. A failing run records nothing and the task is not complete: fix it and run task-done again. When it records, mark the todo complete and take the next task.

## Without bash

The scripts need bash. On Windows, where `bash` in PowerShell can be the WSL stub, run them with Git Bash's `bash.exe` by its full path (usually `C:/Program Files/Git/bin/bash.exe`). With no bash at all, do their work by hand in the workspace SKILL.md's Setup names, creating it with `.lucy/` in the repo's `.gitignore` if it is missing:

- task-start: write the plan's Task N section to `task-<N>-brief.md`. Take BASE from the ledger's `Task <N>: started` line, or, when there is none, from `git rev-parse HEAD`, and ledger that line.
- task-done: run the test command with its output redirected to `task-<N>-tests.log` and read its tail. Only on exit 0, append the completion line in the format above.

## Final review

Package the whole branch and brief the reviewer as SKILL.md's Final review says. Then:

- **With a subagent tool:** dispatch the reviewer through the fresh-agent adapter on the most capable available model, named explicitly. While it runs, and while the re-reviewer below runs, wait as [batching-and-waiting.md](batching-and-waiting.md) says.
- **Without one:** a session cannot review its own work fresh. Stop and give the user a prompt to paste into a fresh session they open on the strongest model, with every value resolved: the absolute path of code-reviewer.md in the `review-changes` skill's directory; "perform this review yourself, without dispatching a subagent"; the package path; the plan path as the spec source; the plan's Review focus section verbatim; the ledger path; the MERGE_BASE and HEAD SHAs; and `<workspace>/final-review.md` as the file to write the findings to. Wait for the user to resume you, then read that file.

Record FIX_BASE (`git rev-parse HEAD`), then fix every Critical and Important finding yourself in one wave. Each fix is test first: a test that reproduces the finding, watched red, then green, then the whole suite green. Commit the wave in the repo's commit style, and in the same call append `Final: fixed <finding>: <test name> red then green, suite passed` for each fix and `Final: minor (deferred): <one-liner>` for each Minor finding.

Then one scoped re-review, the same way: package FIX_BASE..HEAD and use [re-review-prompt.md](re-review-prompt.md) with the findings, the plan as the brief, and the ledger as the report file. A subagent reviewer gets these in its dispatch; without one, a second hand-off prompt names `<workspace>/final-re-review.md` as the output file. Adjudicate whatever stays open as [breaker.md](breaker.md) describes, with `Final:` in place of `Task <N>:` (`Final: parked: <finding>. Ruling: <why the code stands>`, `Final: Ruling: <finding>. <what you decided and why>`) so Finish collects them; there is no second fix wave. Then Finish as SKILL.md says.

## Rationalizations in this lane

[rationalizations.md](rationalizations.md) holds here too, except three rows that assume a separate implementer: "I'll fix it myself, dispatching is overhead", "The implementer spawned its own reviewer, free extra assurance", and "The implementer's report says the gates are green". These are the native lane's own:

| Excuse | Reality |
|--------|---------|
| "I remember what Task N says" | You remember a summary. The brief has the exact values. Run task-start and read it. |
| "The test is obviously right, skip watching it fail" | A test you never saw fail proves nothing. Watching it fail is one step. |
| "I'll write the ledger lines after a few tasks" | Compaction does not wait for a convenient moment. `Ruling:` and `Decision:` lines go in the same call as the commit. |
| "I read my own diff carefully; the final review is redundant" | Same author, same blind spots. The final review is the only fresh context this lane has; never skip it or replace it with your own read. |
