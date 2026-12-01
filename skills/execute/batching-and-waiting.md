# Batching and waiting

Read this in the subagent-driven lane when several tasks are each the same small edit, and in either lane whenever you wait on a dispatched subagent.

**Batch small same-shape work.** Several tasks that are each the same small, independent edit (a one-line fix, constant change, or field addition repeated across files) go to a single subagent in ONE brief listing every file and its change, reviewed as one unit. One dispatch per task is for work that needs its own judgment, tests, or review.

**Waiting on dispatched subagents:** keep working while you have local work (ledger, next package, reports); child results arrive on their own. When genuinely idle, wait in bounded stretches (five to ten minutes, where your platform allows), never short polls and never one silent open-ended wait. Between stretches post one status line and reconcile your live children: list them, and chase any that finished without reporting.
