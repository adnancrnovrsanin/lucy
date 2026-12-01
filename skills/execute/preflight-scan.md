# Pre-flight scan

Read this once, after reading the plan and before dispatching Task 1.

Scan the plan once for conflicts, writing down what you checked as you check it:

- tasks that contradict each other or the plan's global constraints
- anything the plan explicitly mandates that the review rubric treats as a defect (a mandated assertion that checks nothing, a mandated signature that duplicates another)
- tasks that depend on text outside their own section, which their implementer never sees: `scripts/task-brief` hands over one task

The scan's output is a table, not a verdict. One row for every pair of tasks that share a file or an interface: the two tasks, what one produces against what the other consumes, and what you found. One row for every task: whether its own text agrees with itself, the tests and assertions it names against the signatures and values it specifies, the files it creates against the files it later touches, and whether it is self-contained (it restates the signatures it consumes, a craft task carries its field table, table plan, or page plan, a gated task pins the paths, test names, and output its checks run and match). When the plan has a `## Contract inventory` section, one row for every contract in it: the ID, the owning task, the observing check, and whether that task's text delivers the outcome and runs the check. "The scan is clean" without those rows is not a scan you ran.

Write the table to the ledger. Rule on everything you find before execution begins, each finding against the plan text that mandates it, with the spec as the binding authority, and record each ruling beside its row. One finding is the user's, not yours: a craft task that lacks its field table, table plan, or page plan, unless craft exempts it from approval (a small form, a small read-only table, a small reference page). A ruling cannot stand in for craft's approval, and nothing is running yet, so invoke `craft` through the host's skill mechanism to draft the artifact, ask the user to approve it, and write it into that task's section of the plan, all before dispatching Task 1. If the scan is clean, proceed without comment. Then dispatch Task 1. The review loop remains the net for conflicts that only emerge from implementation.
