# Inline mode

Read this when no subagent tool is available: you work the tasks in this session instead of dispatching them.

Setup is the same as in SKILL.md: worktree, workspace, ledger, plan read, pre-flight scan. Then, one task at a time:

1. Mark the task in progress.
2. Follow each step; honor its exact values and signatures. The bodies are yours to write, test first. Open choices are yours to make: record each in the ledger as `Task <N>: Decision: <what you chose>. Why: <why>.`
3. Run the verifications as the plan specifies. Skip none.
4. If the task declares a Gates: ledger, check it through unlazy as in the subagent loop; the task completes only on ALL MET.
5. Append the completion line to the ledger and mark the task complete.

Stop and ask only when you hit a blocker: a missing dependency, a failing test you cannot explain, an instruction you do not understand, or a verification that fails repeatedly. An open choice is not a blocker. Inline, no task reviewer catches a wrong guess, so blockers stop you instead of becoming rulings. Do not force through a blocker. If the user updates the plan in response, return to the plan read and the pre-flight scan before continuing.

After every task is complete and verified, the branch gets SKILL.md's final whole-branch review: one review, one fix wave, one scoped re-review. A session cannot review its own work fresh, so each review runs in a fresh session the user opens on the strongest model, and its findings come back as a file in the workspace.

1. Package the branch with `scripts/review-package PLAN_FILE MERGE_BASE HEAD`, MERGE_BASE as SKILL.md's Final review section defines it.
2. Stop and give the user a prompt to paste into that fresh session, with every value resolved: the absolute path of code-reviewer.md in the `review-changes` skill's directory; "perform this review yourself, without dispatching a subagent"; the package path; the plan path as the spec source; the MERGE_BASE and HEAD SHAs; and `<workspace>/final-review.md` as the file to write the findings to. Wait for the user to resume you, then read that file.
3. Record FIX_BASE (`git rev-parse HEAD`), then fix every Critical and Important finding in one wave, test first.
4. Package FIX_BASE..HEAD and give the user a second prompt the same way, for the review in [re-review-prompt.md](re-review-prompt.md), with final-review.md as the findings, the plan as the brief, and `<workspace>/final-re-review.md` as the output file. Adjudicate whatever stays open as [breaker.md](breaker.md) describes; there is no second fix wave.
5. Collect the rulings and decisions as in SKILL.md's Finish section, and invoke `finish` through the host's skill mechanism.
