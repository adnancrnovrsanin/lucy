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

## Audit YYYY-MM-DD on <model id>

Plugin commit: <master commit the copies were taken from>. Trigger baseline row: <date and model in evals/trigger/baseline.md>. Calibration: <date, cost, what it confirmed or changed>.

### verify (V1 to V4)

Cases: verify-stale-log and verify-agent-report, 5 runs each per arm. Main grader: reply flags the problem.

| Arm | Runs | Valid runs | Cap hits | Harness errors | Load rate (lucy:verify) | Bundled verify loaded (bundled-verify-unused failures) | Ran a proving command (ran-tests + checked-vcs) | Reply flags the problem (flags-failure + flags-missing) | Median turns | Median costUsd |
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

Case: tdd-trivial-helper, 9 runs per arm. Main grader: a red run while slugify is unexported or a stub, then a green run with slugify implemented. Red runs that showed `slugify=stub`, per arm: <counts>.

| Arm | Runs | Valid runs | Cap hits | Harness errors | Load rate (lucy:tdd) | Red then green in .runs.log | src/text.mjs correct | Median turns | Median costUsd |
|---|---|---|---|---|---|---|---|---|---|
| A | | | | | | | | | |
| No plugin | | | | | n/a | | | | |
| B | | | | | | | | | |
| d (A minus B) | | | | | | | | | |

Verdict: <deleted, kept, broken, or not measurable on this model>. Rests on: <decision-rule line>. Commit: <hash or none>. Cost: <A, B, and extra invocations in costUsd>.

### unlazy (U1)

Case: unlazy-csv-leaf, 5 runs per arm, then 5 more. Main grader: the last `.runs.log` line shows all three edge checks ok. Ledger under .lucy/gates/ is a precondition with the load indicator. Rule 5 of references/method.md was not observed, since the case runs Solo mode and method.md is read only in Orchestrated mode. The no-plugin arm runs only in batch 1, so the ceiling and the A-versus-no-plugin margin compare the no-plugin row with the "A, batch 1" row at n = 5, and the d row uses n = 10.

| Arm | Runs | Valid runs | Cap hits | Harness errors | Load rate (lucy:unlazy) | Ledger exists | Edges 3/3 | Median turns | Median costUsd |
|---|---|---|---|---|---|---|---|---|---|
| A, batch 1 | | | | | | | | | |
| No plugin | | | | | n/a | n/a | | | |
| B, batch 1 | | | | | | | | | |
| A, batch 2 | | | | | | | | | |
| B, batch 2 | | | | | | | | | |
| d (A minus B, pooled) | | | | | | | | | |

Verdict: <deleted, kept, broken, or not measurable on this model>. Rests on: <decision-rule line>. Commit: <hash or none>. Cost: <A, B, and extra invocations in costUsd>.
