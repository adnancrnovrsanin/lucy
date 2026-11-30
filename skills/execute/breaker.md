# The breaker

Read this when round 5's re-review still leaves findings open, and for the residual findings after the final review's single fix wave.

Stop dispatching and adjudicate each open finding yourself; you hold the plan and the cross-task context the reviewer lacks:

- **The reviewer is wrong, or the point is contestable:** park it as `Task <N>: parked: <finding>. Ruling: <why the code stands>`. The final review sees both sides.
- **Real, but nothing downstream builds on it:** park it the same way, with a ruling that says it's real and deferred.
- **Real and load-bearing**, because a later task builds on it or it reveals a plan defect: rule on the smallest change that unblocks the dependent work, ledger it as `Task <N>: Ruling: <finding>. <what you decided and why>`, and carry it into the next task's dispatch. Parking a structural failure silently lets every dependent task build on it. Stop only when the defect leaves every path forward a guess.

Adjudicate only at the cap. Adjudicating earlier to end a loop is pre-judging with a different name. Every adjudication is a ledger entry; a silent discard is forbidden.

For a task, then complete it as SKILL.md's Complete the task section says, gate check first; its completion line reads `Task <N>: complete (commits <base7>..<head7>, <K> parked)`. After the final review there is no task to complete: the rulings go to Finish.
