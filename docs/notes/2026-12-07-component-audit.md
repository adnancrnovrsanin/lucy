# Component audit, 2026-12-07

On 2026-12-07 every Lucy component, 67 in all (27 skills, 3 hooks, 10 scripts, the test suite, 6 eval suites and their results directory, 3 provider packages, the CI workflow, 7 documents, and 8 repo rules), had to answer three questions: why is it here, what is it for, and does it contribute enough to justify its cost. Cost meant standing context, words loaded when it runs, maintenance, and the effort of remembering it exists. Two reviewers worked in parallel: the session's own agent, and Fable 5.2 reading blind from a written brief. Adnan decided every verdict on which they still differed, the same day. This synthesis is the kept record of the audit; the two reports, the brief, the usage measurements, the inventory, and the gate ledger were working notes and were not kept. What was decided now lives in [ADR-0024](../adr/0024-idea-and-resolve-conflicts-fold-in.md), [ADR-0025](../adr/0025-provenance-summarizes-git-log-records.md), [ADR-0026](../adr/0026-lucy-retires-codebase-design-leaves-the-listing.md), the amendments they name, and the commits listed under "What was decided". The probations still open are recorded only here.

The verdict scale was keep, trim, merge, demote, probation, and retire. Probation was for a component with no real use but a reasoned case: it gets a named trial and a date, and is retired if it has not earned its place by then. The final tally: 41 keep, 9 trim, 4 merge, 1 demote, 9 probation, 3 retire.

## Headline findings

1. **The usage script was blind.** scripts/skill-usage.mjs read only Claude Code transcripts and reported craft, inspect, finish, review-changes, and worktree at zero, while OpenCode had loaded them in 7 to 28 sessions each in November. Acting on it would have retired the skills that did the most work. Fable 5.2 found the missing data in OpenCode's `session_message` table, which moved craft, inspect, and the skills around them from probation to keep; with its other evidence (the upstream-diff log, ADR sizes, unslop's description, CI history, eval results) it changed 16 of the 23 verdicts on which the two reviewers first differed. One of Fable's claims did not hold: unlazy's test-integrity check does run, inside every execute review package (19 sessions), but writes to a file and leaves no trace in the transcript.
2. **Lucy is used as a pipeline.** Most real use in November was brainstorm, plan, and execute runs in OpenCode on a DeepSeek model, the host where Lucy is weakest (26 of 35 on the trigger suite, no Stop hook). One project alone holds 18 plans and 13 execute ledgers from that month. craft, inspect, finish, review-changes, and worktree are loaded by execute's subagents, not by Adnan; craft fires through plan's task wording, never through the constitution's gate in ad hoc sessions. In the two largest projects a project-specific flow plugin replaces brainstorm, plan, and execute, and Lucy serves as a discipline layer: verify, tdd, unlazy, writing-for-agents, review-feedback.
3. **The constitution's gate lines carry more than the skill bodies.** In the Haiku ablation of 2026-12-06 tdd never loaded, yet one gate line moved test-first behaviour from 0 of 9 to 6 of 9; verify loaded 1 of 10 and the no-plugin arm already passed 10 of 10. That ablation could not justify deleting anything, so under [ADR-0021](../adr/0021-harness-assumptions-are-re-tested.md) no emphasis paragraph can be pruned until an ablation reaches a delete verdict, and the cases have yet to measure the model in daily use.
4. **Lucy loaded twice on the Mac.** The desktop app synced the Lucy 0.6.0 plugin while the symlinks and dev hooks were also installed, so every session got two constitutions and two listings (`diagnose` and `lucy:diagnose`), the setup AGENTS.md forbids.
5. **Adnan reloaded the constitution by hand**: `/using-lucy` typed 20 times in Claude Code, `$using-lucy` 22 times in OpenCode. The OpenCode count had a cause, found later the same day: OpenCode on this Mac had no Lucy plugin configured, so it reached the skills through ~/.claude/skills but got no constitution, state block, or guard. The Claude Code count is still unexplained; there the constitution was injected, twice per session in fact.
6. **Quality signals were being ignored.** Master CI had been red on the Windows leg for 11 runs since 2026-12-04, check-all took about 280 s locally with 253 s in unlazy's suites, and the Stop-hook smoke test failed whenever the repo had its own open ledger.
7. **Seven components had no real use on any host**: idea, resolve-conflicts, lucy, wizard, explore, teach, and codebase-design (resolve-conflicts and codebase-design one OpenCode load each; Codex counts are upper bounds that include Lucy's own development). AGENTS.md still named Windows as the dev machine.

## Usage measured

All counts were taken on 2026-12-07 on the Mac where Adnan does most real work.

| Source | Window | What was counted | Main numbers |
|---|---|---|---|
| Claude Code, scripts/skill-usage.mjs | 30 and 90 days to 2026-12-07 | Skill tool calls and typed commands | 90 days: verify 12, writing-for-agents 8, diagnose 5, tdd 5, unlazy 4 model calls; codebase-design, craft, finish, inspect, resolve-conflicts, review-changes, worktree 0 |
| Claude Code transcripts outside the Lucy repo, by the skill-load line | 2026-07-03 to 2026-12-07 | Sessions that loaded the skill | verify 14, writing-for-agents 9, tdd 5, plan 5, diagnose 4, unlazy 3; execute, finish, craft, inspect, worktree, and every mode 0; `/using-lucy` typed 20; promote loaded 5 times from Cowork |
| OpenCode, `session_message` in opencode.db | 385 sessions, all in November; skill loads 2026-11-17 to 2026-11-25 | Distinct sessions per skill tool call | inspect 28, craft 21, finish 15, review-changes 14, tdd 9, unlazy 8, verify 8, worktree 7; execute's review package 19; `$using-lucy` typed 22; unslop and every mode 0 |
| Codex session logs | 623 files, June to October, none in November | Sessions whose log reads a Lucy SKILL.md, Lucy's own development included (an upper bound) | unslop 164, using-lucy 118, verify 88, unlazy 54, review-changes 50, writing-for-agents 44; craft and inspect 0 |
| .lucy/ in other projects | to 2026-12-07 | Artifacts on disk | 11 projects; specs in 7, plans in 5, execute runs in 5, handoffs in 5, gates in 8; inspections/ in none |

## What was decided

Adnan approved as written every verdict the two reviewers shared. On 2026-12-07 he decided the rest:

- wizard, explore, and teach go to probation, not retirement (trial below).
- idea merges into brainstorm; resolve-conflicts folds into the constitution.
- grilling asks through the host's ask tool, at most four questions a round, with prose rounds as the fallback.
- verify keeps its three craft rows.
- The double load ends with symlinks and dev hooks kept and the synced plugin disabled in the app.
- Codex keeps full support (package, validator, openai.yaml in every skill), overriding both reviewers' probation. Antigravity and OpenCode as run inside T3 Code were added as a separate task.
- Windows is still used sometimes: the Windows CI leg stays and gets fixed, and AGENTS.md names the Mac as primary.

What landed, in order:

| Change | Commit | Record |
|---|---|---|
| Antigravity as the fourth host; the hooks smoke test runs the Stop hook in a temp project | b474c80, 2026-12-07 | [ADR-0023](../adr/0023-antigravity-as-fourth-host.md) |
| OpenCode's global config points at this checkout | 6682806, 2026-12-07 | [ADR-0012](../adr/0012-opencode-plugin-package.md) amendment |
| Windows CI leg fixed | ea0e71f, 2026-12-07 | commit message |
| skill-usage counts Claude Code, OpenCode, Codex, and Antigravity; AGENTS.md names the Mac as primary | 6b37e5d, 2026-12-07 | commit message |
| idea becomes brainstorm's Idea path, resolve-conflicts the constitution's conflict gate, grilling asks through the ask tool | 0d24a7b, 2026-12-07 | [ADR-0024](../adr/0024-idea-and-resolve-conflicts-fold-in.md) |
| unlazy's slow suites move to an unlazy-full step | c967fec, 2026-12-08 | [ADR-0014](../adr/0014-quality-pipeline.md) amendment |
| ADR-0018 cut to 2.7k words with its rules moved to [the test integrity rules](2026-12-01-test-integrity-rules.md); docs/superpowers/specs becomes docs/specs and the two executed plans go; PROVENANCE Changed lines become undated summaries | b18ec7a, 2026-12-08 | [ADR-0025](../adr/0025-provenance-summarizes-git-log-records.md) |
| lucy retires, codebase-design leaves the listing, unslop gets a trigger, scripts/list-skills.sh goes | d918c34, 2026-12-08 | [ADR-0026](../adr/0026-lucy-retires-codebase-design-leaves-the-listing.md) |

Master CI has passed on every push since ea0e71f. The trigger suite ran after each of the audit's two constitution changes, and [the trigger baseline](../../evals/trigger/baseline.md) records every run. After ADR-0024 (33 cases): Claude Code and Antigravity 33, OpenCode 28 (26 of 35 before). After ADR-0026 (31 cases): Claude Code 30, Antigravity 31, OpenCode 26. After ADR-0027 (33 cases), Claude Code only: 32 of 33; OpenCode and Antigravity have not run since. Codex measured neither change: the first run read a stale cached Lucy 0.2.0, and the second waits on a usage limit that lifts 2026-12-30.

## Where the current state differs from the audit

- **Windows CI.** The audit blamed an unlazy perf ratio test. The failing test was the sparse-checkout warning test: git for Windows read a directory of rules as no rules. ea0e71f fixed the check rather than loosening any ratio.
- **check-all.** A local run with no unlazy changes takes about 55 s; CI and any change under skills/unlazy/ still run every suite.
- **Double load.** As of 2026-12-08 there is no synced Lucy copy on the Mac, and the dev settings point at this checkout. install-dev-hooks does not yet warn when a Lucy plugin is also installed.
- **codebase-design.** tdd, brainstorm (SKILL.md and its spec template), and explore read it by path. The audit named plan, which does not.
- **worktree.** The merge into execute did not land: worktree is still model-invoked, and execute invokes it at setup. With look added after the audit ([ADR-0027](../adr/0027-look-as-the-ui-gate.md), 6a672b9), tier 2 holds 15 of its 16 slots. The ceiling stays at 16; Fable's suggestion to lower it as slots free up was not taken.
- **eval:inspect.** The merge into the trigger suite and the scan tests did not land; evals/inspect/ remains.
- **eval:results.** Nothing to retire: evals/results/ has been git-ignored since 9d0fb98 (2026-11-30). The audit's "592 KB in git" was wrong.
- **inspect.** The URL rule still reads test and fixture files. The constitution still lists .lucy/inspections/, which inspect writes only for a scope with more than one item and which no project had; the audit's choice between making it real and dropping it from the list is still open.
- **ADRs.** ADR-0018 was cut; [ADR-0020](../adr/0020-guard-hook.md) was not and is still about 3.7k words.
- **Leftovers.** The token-reduction experiment's worktree is gone. The end-to-end checklist in .lucy/ from 2026-09-02 is still open.

## Open probations

Each has a trial and the date 2027-01-31. A component that has not earned its place by then is retired.

- **wizard, explore, teach.** Build test scenarios for each, and measure whether making it model-invoked would make it fire where it should. Then keep it user-invoked, move it into the listing, or retire it.
- **hook:guard.** Count its real asks and denies in transcripts. With no real catch by the date, cut it to the stage-lucy and no-verify rules and drop the shell-variable resolution, an amendment to ADR-0020 with a test.
- **eval:craft-forms, eval:craft-tables, eval:craft-details.** Run each once on the model in daily use and commit a baseline file like the trigger baseline. A suite with no baseline by the date is retired.
- **eval:ablation and ADR-0021's ablation-before-deletion rule.** Run the ablation once on the Opus model in daily use. If it cannot reach a delete or keep verdict, retire the suite and the rule together; deleting an emphasis paragraph then needs a green trigger suite and Adnan's yes. Retiring them also cuts the ablation half of docs/model-release-audit.md. Fable proposed 2027-02-28 for this pair; the audit kept 2027-01-31.
