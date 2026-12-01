# 0016: Plans record decisions, not code bodies

Date: 2026-12-01
Status: accepted

## Context

skills/plan came from upstream writing-plans at v6.3.0, which put the complete code in every code step. execute then treated a full-code task as transcription plus testing and gave its implementer the cheapest tier.

Upstream obra/superpowers changed writing-plans in v6.4.2 (squash commit 8ca22db, PR #2333): a plan records the decisions the implementer cannot make alone and leaves the bodies to the implementer. v6.4.1 (squash commit 5bf4e78, PR #2319) had already added the Review Focus section that lean plans build on. Upstream's measured claims:

- Field report: a 1,894-line spec became 19,393 plan lines, 13,259 of them Go inside code fences, in 5h14m with no code written. Source: https://github.com/obra/superpowers/pull/2333
- Replay of that field session on Opus 5.5, 5 reps per arm. The old skill wrote 10,175-12,155 plan lines in 47-67 minutes with 445-607K tokens, and in 5 of 5 runs it also implemented the whole product in a scratch directory while planning, unasked. The new skill wrote 901-1,360 lines in 12-16 minutes with about 175K tokens and did so in 0 of 5 runs. Plans went from 17-20x the 585-line design to 1.5-2x. Source: https://github.com/obra/superpowers/pull/2333#issuecomment-5835302470
- With the recipe and the proportion check together, a six-module design gave plans of 475-551 lines with 36-44 tests in 3.5-3.7 minutes. Source: PR #2333.
- Plans took a quarter of the time and about a third of the tokens, and every plan from the new skill executed 9/9 against planted-defect probes on Sonnet 5, the same as full-code plans. Source: https://raw.githubusercontent.com/obra/superpowers/v6.4.2/RELEASE-NOTES.md
- Review Focus: in 21 clean reps every implementer shipped the same decode crash; with the new standard a grader rated it Important 6/6 instead of Minor 6/6, and the five-line cap cut the list from 11-20 lines to 5-6. Source: https://github.com/obra/superpowers/pull/2319

Limits of that evidence:

- Every execution result used a Sonnet 5 executor. Nothing covers a cheap-tier executor or a Codex or OpenCode executor, and the author states that execution on Opus 5.5 was not measured.
- Lean plans were measured with Review Focus underneath them; the result that implied cases were still named 3/3 is a Review Focus result.
- The eval result directories the PRs cite are not in the upstream repo, and the dollar figures in the PR #2333 body are garbled.
- Upstream left its implementer model rule unchanged, so it still sends "complete code" tasks to the cheapest tier and has no rule for lean plans.
- Lucy's two earlier plans were 2.9x (Codex, 10,550 B against a 3,656 B spec) and 2.8x (foundation, 24,371 B against 8,572 B) their specs, far below upstream's 17-20x. Both were written by upstream writing-plans before skills/plan existed, so Lucy's own plan skill had no baseline.

Lucy executes plans differently from upstream, so the upstream text alone does not fit:

- execute hands an implementer only its own task through scripts/task-brief, so a pointer to another task's Interfaces block reaches nothing.
- The implementer prompt said not to guess and escalated on any choice with several valid approaches, so every open choice would go to the expensive controller.
- tdd requires the user to confirm seams before any test, and a subagent cannot ask the user.
- Inline mode had no review, so a cheap session model would write every body unreviewed.
- craft requires its field table, table plan, or page plan to be approved, and unlazy approvals bind the exact command a gate runs.
- Lucy plans carry Global constraints and a Contract inventory (ADR-0006), which a plain length check would count against the plan.

## Decision

- plan: the reader is an engineer who writes idiomatic code once they know the exact interface and test and makes a reasonable choice wherever the plan leaves one open; the plan records what they cannot know. Each step is one action with a checkable result. A task names files, functions by name rather than line range, the signatures it consumes, test names and assertions as code with the spec's exact values, and the signature to implement; a body appears only for an algorithm the signature and tests do not determine, or for exact copy the spec fixes.
- plan: "What a step contains" replaces "No placeholders". A signature carries its failure contract. Every task is self-contained: its own section holds the signatures it consumes, the spec values it pins, the paths, test names, and expected output its gates check, and for a craft task the complete field table, table plan, or page plan, worked out with craft while planning. The handoff asks the user to review the plan; invoking execute on it approves its decisions.
- plan: the header gains a Review focus section of at most five implied, untested input classes, each with a test added to its owning task. Self-review gains a step scan, a Review focus check, and a proportion check that excludes Global constraints, Review focus, and Contract inventory and never trims the inventory.
- execute: the implementer floor is the mid tier. The implementer honors every decision in its brief verbatim, writes the bodies test first, makes the choices the brief leaves open, and reports them under "Decisions I made", with the ones later tasks depend on in its short reply so the controller carries them forward; it escalates only when a choice would change what the brief or the global constraints fix, or when the brief contradicts itself. It adds test cases only at the named seams and never touches a gate ledger. Its dispatch gains the global constraints.
- execute: the task reviewer checks that every named test exists and asserts what the brief says, that signatures and values match, and that no reported decision contradicts the brief or the constraints. Pre-flight checks that each task is self-contained, and a craft task missing its artifact goes to the user for approval before Task 1 instead of becoming a ruling. Finish lists the implementers' decisions for the user.
- execute: inline mode records open choices as `Decision:` lines and runs the final whole-branch review before finish: the review and the scoped re-review of its fix wave each run in a fresh session the user opens on the strongest model, and their findings come back as files in the workspace.
- tdd: seams named in an approved spec or plan count as confirmed, so a subagent working from a brief does not ask the user again.
- The ported text and its changes are recorded in skills/plan/PROVENANCE.md and skills/execute/PROVENANCE.md.

## Consequences

- No implementer runs on the cheapest tier any more, fix-round resumes included; the cheapest tier stays for scoped re-reviews of small fix diffs and for a final-review fix dispatch whose findings are a single-file mechanical change. Part of the saving from shorter plans goes to implementer cost.
- Implementers make choices the planner used to make. Each one is reported, reviewed against the brief, and shown to the user at finish.
- Inline mode costs two fresh sessions on the strongest model per run, a review and a re-review, and no longer ships unreviewed bodies. The user carries each prompt across, so an inline run ends with two hand-offs.
- Tasks repeat the signatures they consume, by design, since an implementer sees only its own task.
- Pre-flight compares named tests with signatures instead of with code, so some conflicts surface later in the fix loop.
- Upstream changes to writing-plans after v6.4.2 are ported by hand, as ADR-0003 already accepts for superpowers.

## Measurement

Measured on 2026-12-01 through `claude -p` on the subscription, never an API key. The fixed spec was a 3,446-byte design for a zero-dependency Node.js duration library and CLI: an exact grammar, six error codes with a check order, formatting and rounding rules, and CLI exit codes. The before arm used master's skills (commit 7ff193c), the after arm this change. The planner was the account default (claude-fable-5, effort high), three plans per arm. Ratio is plan bytes outside Global constraints, Review focus, and Contract inventory, over spec bytes.

| Plans, 3 per arm | Before | After |
|---|---|---|
| Plan size | 28.5-34.2 KB, 805-891 lines | 21.8-23.6 KB, 500-523 lines |
| Ratio to spec | 7.5-8.5x | 5.3-5.7x |
| Fenced lines in implementation steps | 161-190 | 0-1 |
| Fenced lines in test steps | 275-335 | 200-236 |
| Output tokens | 32.4-32.7K | 21.3-25.8K |
| Notional cost | 3.69-3.79 USD | 2.50-3.01 USD |
| Wall time | 5.6-6.0 min | 4.0-4.8 min |

Then the median plan of each arm was executed the way execute dispatches implementers: one `task-brief` at a time, the arm's own implementer prompt, a Sonnet implementer, no task review in either arm. A held-back acceptance suite of 76 tests, written from the spec and proven against a reference implementation and five mutants, graded the result.

| Execution, 1 per arm | Before | After |
|---|---|---|
| Tasks, escalations | 5, 0 | 5, 0 |
| Acceptance tests passed | 76 of 76 | 76 of 76 |
| Implementer's own tests | 36 of 36 | 28 of 28 |
| Output tokens | 24.9K | 22.9K |
| Notional cost | 1.37 USD | 1.30 USD |
| Wall time | 6.4 min | 4.1 min |

On this spec the change removed the implementation bodies, cut planning tokens by about a third, and lost nothing in execution: a mid-tier implementer working from decisions passed every acceptance test and reported each open choice under "Decisions I made". The saving is smaller than upstream's because Lucy's plans were already close to their spec in size; most of what remains is test code, which plans keep on purpose.

Limits: one small spec, one planner model, one execution per arm, and an acceptance suite both arms pass in full, so it shows no loss rather than a gain in quality. Execution ran without task review, and the after arm's implementer loaded master's tdd skill, without the new seam sentence, because the run kept the machine's linked skills on master. Codex and OpenCode were not measured.
