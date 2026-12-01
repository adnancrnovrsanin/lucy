# Model selection

Read this before choosing the model for any dispatch: implementer, task reviewer, scoped re-review, fix round, or final review.

Use the least powerful model that can handle each role to conserve cost and increase speed.

**Mechanical implementation tasks** (isolated functions, a complete brief, 1-2 files): use a standard (mid-tier) model. Plans record decisions, not code bodies, so even a mechanical task's implementer writes its own bodies.

**Integration and judgment tasks** (multi-file coordination, pattern matching, debugging): use a standard model.

**Architecture and design tasks**: use the most capable available model. The final whole-branch review is one of these: dispatch it on the most capable available model, not the session default.

**Review tasks**: choose the model with the same judgment, scaled to the diff's size, complexity, and risk. A small mechanical diff does not need the most capable model; a subtle concurrency change does. Scoped re-reviews of small fix diffs take a cheap-to-mid tier.

**Fix-loop escalation (rounds 4-5)**: use a model at least one tier above the implementer that got stuck.

**Always specify the model explicitly when dispatching a subagent.** An omitted model inherits your session's model, often the most capable and most expensive, which silently defeats this guidance.

**Turn count beats token price.** Wall-clock and context cost scale with how many turns a subagent takes, and the cheapest models routinely take two to three times the turns on multi-step work, costing more overall. Use a mid-tier model as the floor for task reviewers and for implementers, including the fix rounds that resume them. The cheapest tier is only for scoped re-reviews of small fix diffs and for the final review's fix dispatch when its findings are a single-file mechanical change; plan tasks never take it.

**Task complexity signals (implementation tasks):**
- Touches 1-2 files with a complete brief: standard model
- Touches multiple files with integration concerns: standard model
- Requires design judgment or broad codebase understanding: most capable model
