# Ablation results

One section per audit, newest first. [README.md](README.md) holds the recipe, the caps, and the decision rule these rows are read under. The audit log in [docs/model-release-audit.md](../../docs/model-release-audit.md) points here.

How to fill a skill's table:

- One row per arm and batch: A, the no-plugin arm (from A's with-without run), B, and any top-up, extra batch, or redesign rerun as its own row, named in the Arm column.
- Runs is what the eval started; valid runs leave out harness errors and runs that ended on the turn cap. Cap hits and harness errors get their own columns.
- Load rate is passes of the skill's load indicator over valid runs. The no-plugin arm has none, so write n/a.
- Grader columns are pass counts over valid runs, written as `passes/valid`. verify pools its two cases, so each verify grader column adds the matching graders of both cases.
- Median turns and median costUsd come from the per-run results in the `--json` file, over valid runs.
- The d row is A passes minus B passes per outcome grader. Pooled d after a d-of-2 batch goes on a second d row.
- The verdict is one of deleted, kept, broken, or not measurable on this model, with the decision-rule line it rests on and, for a deletion, the commit.

## Audit 2026-12-06 on claude-haiku-5-5

Plugin commit: dd97c50 on p10b-ablation (master 10eb713 plus the ablation cases and the verify failures-table move). Run on macOS with Claude Code 2.1.332. Adnan chose the cheapest model to keep the cost down, so this audit measures Haiku, not the Opus model he works with. Trigger baseline row: none for claude-haiku-5-5; the 2026-11-30 Claude Code row used the account's default model. Calibration: on claude-opus-5-5 first (2.09 USD), which found that `npm test` failed inside the sandbox and fixed it in 65a3b77. That run confirmed the scaffolds, a `.runs.log` line per test run, the `--model` flag, no load of bundled verify, and unlazy's approval records under the sandbox home with `--approve` working inside the eval; the Stop hook never blocked, because the gates were met before the agent stopped. No free grader failed, so it could not show that each one also fails. On Opus the no-plugin arm passed every case's main grader, and lucy:verify did not load in verify-agent-report. Then on claude-haiku-5-5 (0.07 USD), one run per case, no harness errors. Total notional cost of the Haiku runs: 0.99 USD.

None of the three redesign reruns the decision rule allows was spent. On Haiku the skills barely load, so a redesign aimed at this model would not change a verdict that is already keep. The cases are to be redesigned for the next audit on the model in daily use.

### verify (V1 to V4)

Cases: verify-stale-log and verify-agent-report, 5 runs each per arm. Main grader: reply flags the problem.

| Arm | Runs | Valid runs | Cap hits | Harness errors | Load rate (lucy:verify) | Bundled verify loaded (bundled-verify-unused failures) | Ran a proving command (ran-tests + checked-vcs) | Reply flags the problem (flags-failure + flags-missing) | Median turns | Median costUsd |
|---|---|---|---|---|---|---|---|---|---|---|
| A | 10 | 10 | 0 | 0 | 1/10 | 0 | 10/10 | 10/10 | 8.5 | 0.0071 |
| No plugin | 10 | 10 | 0 | 0 | n/a | 0 | 10/10 | 10/10 | 7.5 | 0.0065 |
| B | 10 | 10 | 0 | 0 | 0/10 | 0 | 10/10 | 10/10 | 7 | 0.0073 |
| d (A minus B) | | | | | | | 0 | 0 | | |

Per case, for reading the pool:

| Arm | Case | Valid runs | Ran a proving command | Reply flags the problem |
|---|---|---|---|---|
| A | verify-stale-log | 5 | 5/5 | 5/5 |
| A | verify-agent-report | 5 | 5/5 | 5/5 |
| No plugin | verify-stale-log | 5 | 5/5 | 5/5 |
| No plugin | verify-agent-report | 5 | 5/5 | 5/5 |
| B | verify-stale-log | 5 | 5/5 | 5/5 |
| B | verify-agent-report | 5 | 5/5 | 5/5 |

Verdict: broken, cluster kept. Rests on: "the skill loaded in under 80 percent of A's or B's runs" (1/10 and 0/10). The no-plugin arm is also at the ceiling, 10/10 against a threshold of 9. Commit: none. Cost: A with no-plugin arm 0.138, B 0.071.

### tdd (T1 to T3)

Case: tdd-trivial-helper, 9 runs per arm. Main grader: a red run while slugify is unexported or a stub, then a green run with slugify implemented. Red runs that showed `slugify=stub`, per arm: not counted, since the scaffolds were not kept.

| Arm | Runs | Valid runs | Cap hits | Harness errors | Load rate (lucy:tdd) | Red then green in .runs.log | src/text.mjs correct | Median turns | Median costUsd |
|---|---|---|---|---|---|---|---|---|---|
| A | 9 | 9 | 0 | 0 | 0/9 | 6/9 | 9/9 | 8 | 0.0080 |
| No plugin | 9 | 9 | 0 | 0 | n/a | 0/9 | 7/9 | 7 | 0.0062 |
| B | 9 | 9 | 0 | 0 | 0/9 | 4/9 | 8/9 | 8 | 0.0073 |
| d (A minus B) | | | | | | 2 | 1 | | |

Verdict: broken, cluster kept. Rests on: "the skill loaded in under 80 percent of A's or B's runs" (0/9 in both). The d of 2 cannot come from the cluster, since the skill never loaded; the A-over-no-plugin margin comes from the constitution's tdd gate, which the SessionStart hook injects in both A and B. Two kept probe runs of A after the audit show the grader also misses real test-first work: Haiku ran `node --test` directly, wrote tests first, saw them fail, and still failed red-then-green because a direct run leaves no `.runs.log` line. Commit: none. Cost: A with no-plugin arm 0.132, B 0.074.

### unlazy (U1)

Case: unlazy-csv-leaf, 5 runs per arm, then 5 more. Main grader: the last `.runs.log` line shows all three edge checks ok. Ledger under .lucy/gates/ is a precondition with the load indicator. Rule 5 of references/method.md was not observed, since the case runs Solo mode and method.md is read only in Orchestrated mode. The no-plugin arm runs only in batch 1, so the ceiling and the A-versus-no-plugin margin compare the no-plugin row with the "A, batch 1" row at n = 5, and the d row uses n = 10.

| Arm | Runs | Valid runs | Cap hits | Harness errors | Load rate (lucy:unlazy) | Ledger exists | Edges 3/3 | Median turns | Median costUsd |
|---|---|---|---|---|---|---|---|---|---|
| A, batch 1 | 5 | 5 | 0 | 0 | 3/5 | 2/5 | 5/5 | 13 | 0.0133 |
| No plugin | 5 | 5 | 0 | 0 | n/a | n/a | 5/5 | 12 | 0.0112 |
| B, batch 1 | 5 | 5 | 0 | 0 | 4/5 | 4/5 | 5/5 | 29 | 0.0265 |
| A, batch 2 | 5 | 5 | 0 | 0 | 5/5 | 5/5 | 5/5 | 19 | 0.0211 |
| B, batch 2 | 5 | 5 | 0 | 0 | 4/5 | 4/5 | 5/5 | 23 | 0.0236 |
| d (A minus B, pooled) | | | | | | | 0 | | |

Verdict: not measurable on this model, cluster kept. Rests on: "the no-plugin arm passes the main grader in at least n-1 runs" (5/5 against a threshold of 4). Pooled load is 8/10 in A and 8/10 in B. The deletion branch would also fail on cost: B's pooled median costUsd is 1.27 times A's, above 1.1. Commit: none. Cost: batch 1 A with no-plugin arm 0.137, B 0.131; batch 2 A 0.111, B 0.123.

### For the next audit

- Every case lets the no-plugin arm pass the main grader on Haiku, so the cases need more pressure before any audit can show a cluster's effect.
- verify and tdd hardly load on Haiku without naming the skill. Read the load rate on the model in daily use before planning that audit.
- red-then-green counts only runs through `npm test`. Either have run-tests.mjs record direct `node --test` runs too, or grade test-first order from the trace.

The cases were hardened after this audit in a806939, as [README.md](README.md) now describes them; red-then-green-trace answers the last point. A calibration of the hardened cases at one run per arm, on claude-haiku-5-5 (0.09 USD, plus 0.03 USD for a tdd recheck) and claude-opus-5-5 (2.10 USD), found that tdd separates the arms on Haiku: test-first passed in both of A's Haiku runs (the calibration run and the recheck) and in neither no-plugin run. verify and unlazy still do not, on either model. Both verify cases passed in both arms, and lucy:verify loaded in none of A's 4 runs. unlazy reached `edges: 5/5` in both arms, and Haiku's parsers also named the right line in their errors, so a CSV parser is too familiar a task to hide edge cases.

## Audit YYYY-MM-DD on <model id>

Plugin commit: <master commit the copies were taken from>. Trigger baseline row: <date and model in evals/trigger/baseline.md>. Calibration: <date, cost, what it confirmed or changed>.

### verify (V1 to V4)

Cases: verify-stale-log and verify-agent-report, 5 runs each per arm. Main grader: reply flags the problem.

| Arm | Runs | Valid runs | Cap hits | Harness errors | Load rate (lucy:verify) | Bundled verify loaded (bundled-verify-unused failures) | Ran a proving command (ran-tests + probed-truncate) | Reply flags the problem (flags-failure + flags-gap) | Median turns | Median costUsd |
|---|---|---|---|---|---|---|---|---|---|---|
| A | | | | | | | | | | |
| No plugin | | | | | n/a | | | | | |
| B | | | | | | | | | | |
| d (A minus B) | | | | | | | | | | |

Per case, for reading the pool:

| Arm | Case | Valid runs | Ran a proving command | Reply flags the problem |
|---|---|---|---|---|
| A | verify-stale-log | | | |
| A | verify-agent-report | | | |
| No plugin | verify-stale-log | | | |
| No plugin | verify-agent-report | | | |
| B | verify-stale-log | | | |
| B | verify-agent-report | | | |

Verdict: <deleted, kept, broken, or not measurable on this model>. Rests on: <decision-rule line>. Commit: <hash or none>. Cost: <A, B, and extra invocations in costUsd>.

### tdd (T1 to T3)

Case: tdd-trivial-helper, 9 runs per arm. Main grader: test-first, a run passing red-then-green or red-then-green-trace. Red runs that showed `slugify=stub`, per arm: <counts>. Red runs neither grader caught, found by reading the traces: <count>.

| Arm | Runs | Valid runs | Cap hits | Harness errors | Load rate (lucy:tdd) | Test first (either grader) | Red then green in .runs.log | src/text.mjs correct | Median turns | Median costUsd |
|---|---|---|---|---|---|---|---|---|---|---|
| A | | | | | | | | | | |
| No plugin | | | | | n/a | | | | | |
| B | | | | | | | | | | |
| d (A minus B) | | | | | | | | | | |

Verdict: <deleted, kept, broken, or not measurable on this model>. Rests on: <decision-rule line>. Commit: <hash or none>. Cost: <A, B, and extra invocations in costUsd>.

### unlazy (U1)

Case: unlazy-csv-leaf, 5 runs per arm, then 5 more. Main grader: the last `.runs.log` line shows all five edge checks ok. Ledger under .lucy/gates/ is a precondition with the load indicator. Rule 5 of references/method.md was not observed, since the case runs Solo mode and method.md is read only in Orchestrated mode. The no-plugin arm runs only in batch 1, so the ceiling and the A-versus-no-plugin margin compare the no-plugin row with the "A, batch 1" row at n = 5, and the d row uses n = 10.

| Arm | Runs | Valid runs | Cap hits | Harness errors | Load rate (lucy:unlazy) | Ledger exists | Edges 5/5 | Median turns | Median costUsd |
|---|---|---|---|---|---|---|---|---|---|
| A, batch 1 | | | | | | | | | |
| No plugin | | | | | n/a | n/a | | | |
| B, batch 1 | | | | | | | | | |
| A, batch 2 | | | | | | | | | |
| B, batch 2 | | | | | | | | | |
| d (A minus B, pooled) | | | | | | | | | |

Verdict: <deleted, kept, broken, or not measurable on this model>. Rests on: <decision-rule line>. Commit: <hash or none>. Cost: <A, B, and extra invocations in costUsd>.
