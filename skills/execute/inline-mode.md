# Inline mode

Read this when no subagent tool is available: you work the tasks in this session instead of dispatching them.

Setup is the same as in SKILL.md: worktree, workspace, ledger, plan read, pre-flight scan. Then, one task at a time:

1. Mark the task in progress.
2. Follow each step exactly; the plan has bite-sized steps, and the exact values live in its text.
3. Run the verifications as the plan specifies. Skip none.
4. If the task declares a Gates: ledger, check it through unlazy as in the subagent loop; the task completes only on ALL MET.
5. Append the completion line to the ledger and mark the task complete.

Stop and ask when you hit a blocker: a missing dependency, a failing test you cannot explain, an instruction you do not understand, or a verification that fails repeatedly. Inline you have no reviewer to catch a wrong guess, so blockers stop you instead of becoming rulings. Do not force through a blocker. If the user updates the plan in response, return to the plan read and the pre-flight scan before continuing.

After every task is complete and verified, collect the rulings as in SKILL.md's Finish section, then invoke `finish` through the host's skill mechanism.
