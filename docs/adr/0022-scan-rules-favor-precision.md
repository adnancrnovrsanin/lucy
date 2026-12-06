# 0022: inspect scan rules favor precision over recall

Date: 2026-12-06
Status: accepted

## Context

The inspect scan (ADR-0009) is a set of pattern rules over source files, and an error finding counts as Critical in review-changes. Several first versions of the rules fired on valid code. In forms, enum-as-text flagged enums declared in other files that it could not see, `type="time"` was flagged in shadcn projects where it is the recipe's own control, and preselected-consent read places that were never a consent default. In tables, seven rules misfired on clean code. Examples: an interpolated LIMIT read as an ORDER BY, constant `sql.raw` read as an injection path, pass-through wrappers that spread props read as unnamed tables, and `aria-sort="none"` treated as an error although ARIA 1.2 allows it.

Two directions were possible. Rules could stay broad and catch every case at the cost of false findings. Or they could be narrowed to the patterns they read reliably, with the misses handed to a human or agent check. A scan whose findings are often wrong trains the reader to ignore them, and an ignored error finding is worse than a missing one.

## Decision

- A scan rule that fires on valid code is narrowed by a guard, or downgraded in severity, until it no longer does. The playbook rule it enforces stays as written.
- Whatever the narrowed rule no longer sees is covered by a checklist item in the reviewer, which the review step checks by hand. Examples are `enum-controls` for enums from other files, `named-table` for wrappers that spread props, and the sort-semantics item for `aria-sort`.
- A rule's boundaries are recorded with their reasons in the area's spec (the "Rule boundaries" list in the tables spec) and pinned by the rule's good examples, so widening a rule again is a deliberate change.

## Consequences

- A clean scan does not mean a clean item. The proof step and the reviewer's checklist remain required, and the scan alone never passes an item.
- Each new rule ships with good examples drawn from valid code in the supported stacks, not only bad examples.
- An error from the scan can be trusted enough to block a merge.
