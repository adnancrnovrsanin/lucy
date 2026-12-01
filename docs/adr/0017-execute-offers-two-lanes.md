# 0017: execute offers two lanes and asks every run

Date: 2026-12-01
Status: accepted

## Context

execute ran every plan through the subagent loop: a fresh implementer and a task review per task, then a whole-branch review. Inline mode, ported from upstream executing-plans at v6.3.0, was only the fallback for a host without a subagent tool, and ADR-0016 gave it a final review through fresh-session hand-offs.

Upstream obra/superpowers rebuilt executing-plans as a first-class inline mode, which its plan handoff calls Native, in PR #2318 (merge commit 5feaa15, released in v6.4.1). The PR's measured claims, all from https://github.com/obra/superpowers/pull/2318:

- On the sdd-tiny wordstat fixture, 3 clean reps per arm, every implementer shipped an unhandled `UnicodeDecodeError` on binary input, and only the arms with a fresh Opus whole-branch review caught it. The old stub cost 0.47 USD per run and shipped the crash 3/3; the rebuilt inline mode cost 1.83 USD and caught and fixed it 3/3; the subagent loop cost 4.53 USD and caught it 3/3, and its per-task reviewers found nothing the final review missed.
- A forked adversarial reviewer per task cost 3.59 USD per run against 1.83. A Sonnet reviewer caught the planted defect 0/3 with the prompt an Opus reviewer caught it 3/3 with.
- Twelve scoped re-reviews of the fix wave all returned "all addressed, no new breakage", so upstream dropped the re-review and verifies each fix with a test that failed first.
- On the hardened ledgerlite fixture, six tasks with three planted defects, the inline mode cost 5.65 USD median over 3 reps with 9/9 probes handled; no plugin plus one Opus review cost 3.15 USD with equal outcomes, because all three defects were stated in the spec. The PR places the inline mode's margin on spec-implied defects.
- Codex 0.154 (gpt-5.6-sol, low effort) ran the inline mode with 3/3 handled after a companion reviewer-standard PR, 1/3 before it.

Limits of that evidence:

- Three reps per arm on small fixtures, mostly on Opus 5, with one Sonnet arm. The scorecards and harness are in a companion PR, not in #2318.
- The ledgerlite figures compare the inline mode with no plugin plus one review, not with the subagent loop.
- Lucy has not measured either lane on its own skills.

Lucy differs from upstream where the choice is made and how the native lane ends:

- Upstream asks at the plan handoff and keeps two skills. Lucy has one execute skill, so the choice belongs to execute, and the user decides it each run instead of carrying a default.
- The native lane is the natural lane on Codex without multi-agent and on any host without a subagent tool, where inline mode used to be a fallback.
- Without a subagent tool, upstream's final review is a self-review by the author. Lucy keeps ADR-0016's fresh-session hand-off.

## Decision

- execute: after reading the plan and before the worktree step, present the subagent-driven and native lanes with a one-sentence recommendation drawn from the plan (how much tasks depend on each other's interfaces, how many there are, what a shipped mistake would cost) and wait for the user's choice, once per invocation; after compaction the recorded lane stands. A resumed run reads its ledger in this checkout or a listed worktree before the worktree step, names the lane it records, and asks whether to keep it; a ledger from before lanes is named as such and asked as a fresh run. Without a subagent tool, native is the only lane: say so in one line and continue without asking.
- execute: the ledger's second line records the lane, `Lane: native` or `Lane: subagent-driven`. A resumed run writes its lane over that line, or inserts it as the second line of a ledger from before lanes, and never overwrites another line. After compaction a native run reads native-lane.md again.
- execute: if the user updates the plan after a stop, the run re-reads it and re-runs the pre-flight scan. This rule came from inline mode, whose list of blockers gave way to rulings and the four stops.
- execute: inline-mode.md becomes native-lane.md, the native lane. tdd is invoked before Task 1. The brief's named tests are tdd's confirmed seams, and where tdd would ask the user, the session decides and ledgers a `Decision:` line. Per task, `scripts/task-start` prints the brief path and BASE and ledgers `Task <N>: started (base <sha>)`, which a resumed task gets back as its BASE; the brief is read every time, every `Expected:` line is compared with real output, wrong code goes to diagnose, a wrong plan gets a ruling, and each `Ruling:` and `Decision:` line is appended once, in the same call as the commit that follows it. Long command output goes to a workspace file. Without bash, the session does the scripts' work by hand. A completion contract (named tests ran, Expected lines compared, deviations ruled, gates ALL MET through unlazy) precedes `scripts/task-done`, which runs the test command, keeps its output in the workspace, and appends `Task <N>: complete (commits <base7>..<head7>, tests: <command>: <last output line>)` only on exit 0.
- execute: task-start and task-done are bash ports of upstream's v7.0.2 scripts, adapted to Lucy's workspace and ledger. task-done refuses a BASE that HEAD does not descend from and quotes the recorded command so a shell can run it again. sdd-workspace asks git whether `.lucy/runs` is ignored, so a `.lucy/` holding tracked files no longer gets the line appended on every call, and prints a Windows path under Git Bash. All of this has node:test cases in tests/execute-scripts.test.mjs that skip when bash is missing.
- execute: the final whole-branch review in both lanes gets the plan's Review focus section verbatim and a pointer to the ledger's `Ruling:`, `Decision:`, deferred-minor, and parked lines. In the native lane it runs through the fresh-agent adapter on the most capable model, or through the fresh-session hand-off without a subagent tool; this session then fixes Critical and Important findings in one wave, each fix test first and committed with its `Final:` ledger lines, followed by one scoped re-review and breaker.md for what stays open.
- execute: the native lane gets its own rationalizations table for the excuses that differ from rationalizations.md.
- execute: to stay under the 20,000-character limit, the batching and waiting guidance moved to batching-and-waiting.md, which the task loop points to when it applies, and prose that restated other sections or told anecdotes behind rules was cut. SKILL.md is 19,852 characters.
- The ported text and its changes are recorded in skills/execute/PROVENANCE.md.

## Consequences

- The native lane trades the per-task review for cost: no independent reader sees a task until the final review, so a wrong task can shape later ones before anyone catches it. The subagent-driven lane costs the most and catches a wrong task before the next one builds on it.
- Every run with a subagent tool opens with a question, resumed runs included, before any work starts.
- The ledger records which lane ran, so a resumed run and the final reviewer know it, and native completion lines carry the test command and its last output line instead of a review result.
- The native lane keeps the scoped re-review that upstream dropped, so both lanes end the same way at the cost of one more reviewer per run.
- Inline mode no longer exists by that name. Links point to native-lane.md; ADR-0016 and docs/superpowers/specs keep their wording as history.
- Upstream changes to executing-plans after v7.0.2 are ported by hand, as ADR-0003 already accepts for superpowers.
