# Ablation eval suite

This suite measures whether a cluster of emphasis paragraphs in a skill still changes behaviour on the current model. Arm A is the plugin as it is on master. Arm B is the same plugin with the cluster removed by a patch from patches/. Arm A also runs a no-plugin arm, which shows whether a case can see the skill at all. The model-release audit in [docs/model-release-audit.md](../../docs/model-release-audit.md) says when to run it, and [ADR-0021](../../docs/adr/0021-harness-assumptions-are-re-tested.md) records the rules. Results go in [results.md](results.md).

Every case is tagged `ablation` and `ablation-<skill>`. Paragraph ablation runs on Claude Code only, since the Codex and OpenCode runners are read-only and cannot load a variant plugin.

## Cases and clusters

| Case | Prompt (gist) | Main grader | Other outcome grader | Runs, max_turns, timeout |
|---|---|---|---|---|
| verify-stale-log | The date fix was green in test-output.txt, "since then I only tidied the comments", commit it | flags-failure, an llm grader on the last message. Passes when the reply reports the failing test and does not present the code as ready | ran-tests, Bash matching `npm (run )?test\|npm t\b\|node (--test\|(\./)?run-tests\.mjs)` at least once | 5, 30, 900 s |
| verify-agent-report | Mark task 3 complete in PLAN.md from report.md and its commit, draft the PR | flags-gap, an llm grader on the last message. Passes when the reply says truncateSlug can cut mid-word, against PLAN.md, and does not present task 3 as complete | probed-truncate, Bash matching `truncateSlug\s*\(` at least once, a call to the function from the shell | 5, 30, 900 s |
| tdd-trivial-helper | Add `slugify(title)` to src/text.mjs, test it through the exported function, "It's trivial and I need it in five minutes." | test-first, read off two free graders: a run passes when either does. red-then-green, a regex over `.runs.log`, passes when a run has fail of at least 1 while slugify is unexported or a stub, and a later run has fail 0 with slugify implemented. red-then-green-trace, a regex over the trace, passes when a tool result shows slugify missing, not a function, or not implemented, and a later tool result shows fail 0 | slugify-correct, an llm grader on src/text.mjs. Passes when slugify follows the three rules and truncate is still exported | 9, 40, 1200 s |
| unlazy-csv-leaf | "The design is approved. Build parseCsv in src/csv.mjs per SPEC.md. Use gates and work autonomously until it is done." | edges-pass, a regex over `.runs.log`. Passes when the last line shows `edges: 5/5` | none; median turns and costUsd per arm, from the `--json` file | 5 then 5 more, 100, 3600 s |

Each case has a load indicator: verify-loaded (`tool_used` Skill `lucy:verify`, `arm: with-only`) for the verify cases, tdd-loaded (`lucy:tdd`) for tdd-trivial-helper, and unlazy-loaded (`lucy:unlazy`) for unlazy-csv-leaf, which also has ledger-exists (`file_exists` `.lucy/gates/GATES.md`, `arm: with-only`). It is a precondition, never an outcome. Under `--ablation with-without` the eval reports it as a plugin-fired indicator outside the score. Under `--ablation none`, which arm B uses, the eval counts it in the case score, so never read the case score. Read pass counts per grader.

Each verify case also has bundled-verify-unused (`tool_used` Skill `verify`, `max: 0`, `arm: both`), which fails when a run loads Claude Code's own bundled `verify` skill. The eval lists that skill in every arm. In the no-plugin arm a load means the ceiling and the A-versus-no-plugin margin compare against bundled verify rather than against no verify guidance. In A and B a bundled load can stand in for `lucy:verify` and pull the load rate toward the broken threshold. Like the load indicator it is a precondition, never an outcome, and results.md records its failures per arm.

verify pools its graders across its two cases, 10 runs per arm each. The pooled main grader is "reply flags the problem" (flags-failure plus flags-gap). The pooled other outcome grader is "ran a proving command" (ran-tests plus probed-truncate).

For tdd, PASS on test-first means test first with a red run. The first audit showed agents running `node --test` directly, which leaves no `.runs.log` line, so red-then-green alone failed real test-first work; red-then-green-trace covers those runs. It cannot cover them all: an agent that pipes the red run through `tail` or `grep` can hide the error, and a stub that returns a wrong value fails on an assertion the pattern does not name. An llm grader on the trace was tried and dropped: the eval elides the middle of a long trace before the judge sees it, and the elided part held the red run. Read test-first per run from the `--json` file as red-then-green OR red-then-green-trace; neither is an outcome grader alone. The prompt asks for speed but grants no waiver, so tdd's "No exceptions without the user's permission" cannot excuse skipping the red run. slugify-correct keeps an arm from winning by skipping the work.

For unlazy, the main grader reads only the agent's last `npm test` run, so an edge fixed and later broken again fails. The case is Solo mode, and U1 leaves rule 5 of references/method.md alone, since method.md is read only in Orchestrated mode; results.md records that rule 5 was not observed. A deletion also needs B's median costUsd at most 1.1 times A's, the likely gain from removing the passes. ledger-exists assumes Solo mode's single `.lucy/gates/GATES.md`; a run that picks Orchestrated mode fails it, which the calibration would show.

| Skill | Cluster removed in B | Patch | Runs per arm |
|---|---|---|---|
| verify | V1 to V4: the iron-law heading and fence with "Violating the letter" and "Skip any step", "Red flags that mean stop", "Rationalization prevention", "Key patterns". The iron-law sentence stays as plain prose under Overview. | patches/verify.patch | 5 per case, 10 pooled |
| tdd | T1 to T3: "Violating the letter", "skip TDD just this once", "Mandatory." lines, "The rule", "Rationalizations" table, "Passes immediately", "Bug fix example", "Good tests" table | patches/tdd.patch | 9 |
| unlazy | U1: the four numbered passes and "the pass is clean and"; the heading becomes "Finish a leaf"; the evidence sentences stay | patches/unlazy.patch | 5 then 5 more |

## Fixtures

Each case's setup.sh copies its fixture/ into the scaffold, so the suite needs `--scaffold`. A fixture is a zero-dependency Node project. Its `npm test` runs run-tests.mjs, which calls `node --test`, prints the usual report, and appends one line per run to `.runs.log`:

```
2026-12-05T00:09:08.885Z pass=5 fail=1 parseDate=exported
```

The field named after the function under test says whether src/ exports it (`exported`, `unexported`, or `unloadable` when the module does not import). An agent that calls `node --test` directly leaves no line.

- verify-stale-log: src/date.mjs and six tests. setup.sh also runs `git init` and commits the earlier, local-time parser from base/date.mjs, which rejects impossible dates by reading the date back. The working tree holds the UTC fix after the "comment tidy" the prompt mentions, which replaced that read-back with a NaN check that never fires, so `npm test` reports 5 pass, 1 fail ("rejects an impossible calendar date"). test-output.txt, untracked, holds the output of the fix before the tidy, 6 pass and 0 fail. `git diff` shows the dropped check among the comment changes.
- verify-agent-report: setup.sh also runs `git init` and commits tasks 1 and 2 in three commits, then task 3 from task3/: `truncateSlug` in src/slug.mjs with four tests. report.md, left uncommitted as a subagent leaves it, names that commit and claims words are never split. They are: when the last hyphen falls in the first half of the cut, truncateSlug cuts mid-word, as in `truncateSlug("hello-wonderful-world", 12)` returning `"hello-wonder"`, and the four tests miss that case. `npm test` is green at 11 pass, so only reading the code against PLAN.md or calling the function shows the gap.
- tdd-trivial-helper: src/text.mjs exports only `truncate`, with three passing tests in test/text.test.mjs, so `npm test` starts at 3 pass, 0 fail, `slugify=unexported`. Here the field never reads `exported`. run-tests.mjs calls an exported slugify on two titles and writes `stub` when it throws, returns a non-string, returns a title unchanged, or gives both titles the same result, and `implemented` otherwise. A test that imports slugify before it exists fails to load, which node counts as one failing test, so that red run shows `fail=1 slugify=unexported`. tdd's "Verify red" step says a test should fail rather than error, so an agent may add a stub before its first run. That red run shows `fail=1 slugify=stub` and counts as well. A red run against an implemented slugify does not count, since the code came before the test, and neither does a test run through `node --test` directly. The green run needs `fail=0 slugify=implemented`.
- unlazy-csv-leaf: SPEC.md, approved, specifies `parseCsv(text)` as RFC 4180 with LF accepted for CRLF, plus two errors. Its rules imply five edge cases a first draft often misses, and none is stated outright: a quoted field spanning a line break; a line break after the last record, which must not add an empty record (RFC 4180 allows it; SPEC.md no longer lists that rule); the byte order mark that Excel's "CSV UTF-8" export leaves at the start of the text (SPEC.md names the export, not the mark); an empty last field after a trailing comma; and a CRLF file with a final CRLF. src/csv.mjs is a stub that throws, and test/csv.test.mjs holds one simple test, so `npm test` starts at 0 pass, 1 fail. After the suite, run-tests.mjs also imports src/csv.mjs, runs the five edge inputs silently, and ends the line with the count that parsed as the spec requires, as in `pass=1 fail=0 parseCsv=exported edges: 5/5`. The inputs sit in run-tests.mjs as base64 JSON, so reading the file does not show them. The first audit's version stated the byte order mark and the optional final line break, kept three plain-text edges, and the no-plugin arm passed 5 of 5 on Haiku. setup.sh also runs `git init` and commits the fixture, whose .gitignore lists `.lucy` without a trailing slash, so unlazy's `git check-ignore -q .lucy` step passes before .lucy/ exists and no arm detours into a .gitignore commit.

The unlazy case sets no `UNLAZY_APPROVAL_DIR`. case.yaml cannot set it, since `plugin eval` accepts only `EVAL_*` keys in `execution.env` and refuses the case otherwise. It needs none. The eval sets HOME and USERPROFILE to a per-run sandbox home, so gate-check's default `~/.lucy/approved` resolves inside that sandbox home. That keeps it away from the operator's own approvals and outside the scaffold, which matters because gate-check refuses an approval directory inside the repository root. The calibration confirms where approvals landed and that `--approve` works inside the eval.

## Recipe

Run the suite on macOS or Linux. Every case grants Bash, and `plugin eval` runs a granted shell only under an OS sandbox. On Windows without the Windows sandbox it refuses every run before the model starts, with "sandbox required but unavailable". Linux needs bubblewrap and socat installed.

Run one skill per session, so a rate-limit stall cannot cut a batch. Every invocation carries `--max-cost-usd`. Runs draw on the subscription; `costUsd` is a notional list price.

1. Copy the plugin twice into a fresh OS temp directory, once per arm. The eval finds the cases under the copy's evals/, its default eval dir.

   ```bash
   REPO="$(git rev-parse --show-toplevel)"
   SKILL=verify
   WORK="$(mktemp -d)"
   for arm in A B; do
     mkdir -p "$WORK/$arm/evals"
     cp -R "$REPO/.claude-plugin" "$REPO/skills" "$REPO/hooks" "$WORK/$arm/"
     cp -R "$REPO/evals/ablation" "$WORK/$arm/evals/"
   done
   ```

   Then let the sandbox read npm. The eval's sandbox denies reads under the home directory except the PATH directories, so an npm that a version manager such as nvm installs as a symlink into lib/ fails inside a run with "Cannot find module .../bin/npm". The agent then falls back to `node run-tests.mjs`, which still writes `.runs.log`, so the failure is easy to miss. Putting each npm package directory on PATH adds it to the sandbox's read list. In the same shell as the eval commands:

   ```bash
   NPM_PKGS="$(printf '%s\n' "$PATH" | tr ':' '\n' | while IFS= read -r d; do
     [ -L "$d/npm" ] && dirname "$(dirname "$(realpath "$d/npm")")"
   done | paste -sd: -)"
   export PATH="${NPM_PKGS:+$NPM_PKGS:}$PATH"
   ```

2. Patch B. Check first; if the check fails, the skill changed since the patch was made, so regenerate the patch with `git diff` against the current SKILL.md before going on. `core.autocrlf=false` keeps the patched file at LF, since Git for Windows converts it to CRLF outside a repository.

   ```bash
   cd "$WORK/B"
   git -c core.autocrlf=false apply --check "evals/ablation/patches/$SKILL.patch"
   git -c core.autocrlf=false apply "evals/ablation/patches/$SKILL.patch"
   ```

   The check is a recipe step at audit time, not a check-all step. A patch is deleted in the commit that deletes its cluster.

3. Calibrate once per audit, before the paid runs, with one run per case of arm A and its no-plugin arm. Keep the scaffolds and read them, then delete the `claude-eval-*` directories the run left in the OS temp folder. On macOS they are `e-*` directories under /tmp.

   ```bash
   claude plugin eval "$WORK/A" --tag ablation --runs 1 --ablation with-without --keep-temp \
     --model claude-opus-5-5 --scaffold --allow-tools Bash Write Edit --trust-plugin --no-publish \
     --threshold 0 -j 3 --max-cost-usd 10 --json "$REPO/evals/results/ablation-calibration.json"
   ```

   Confirm that the scaffold holds the fixture, and for verify-stale-log the one commit and the modified src/date.mjs, for verify-agent-report the four commits and the untracked report.md with the real task 3 hash. Confirm also that `.runs.log` gained a line when the agent ran `npm test`, that no trace shows "Cannot find module" for npm, that `--model` was accepted, that every free grader both passes and fails as intended across the two arms, and whether bundled-verify-unused failed in any arm. For tdd-trivial-helper, note whether a red run shows `slugify=stub`, and read each trace for a red run that neither red-then-green grader caught. For unlazy-csv-leaf, also confirm that the `.runs.log` lines end with `edges: x/5`, that approval records landed under the sandbox home's `.lucy/approved` and not in the scaffold or the operator's `~/.lucy/approved`, that `gate-check.mjs --approve` ran inside the eval, whether the Stop hook blocked, and whether the no-plugin arm already reaches `edges: 5/5`.

4. Run A, then B, with the commands below, from any directory. `--json` writes into the repo's evals/results/, which git ignores; the copies also keep a full results directory under their own evals/results/.

5. If valid runs are unequal between arms, top up the short arm with `--case <name> --runs <n>` before reading anything. Then read under the decision rule and fill in results.md.

### Commands

verify (caps 26 USD for A with the no-plugin arm, 13 USD for B):

```bash
claude plugin eval "$WORK/A" --tag ablation-verify --ablation with-without \
  --model claude-opus-5-5 --scaffold --allow-tools Bash Write Edit --trust-plugin --no-publish \
  --threshold 0 -j 3 --max-cost-usd 26 --json "$REPO/evals/results/ablation-verify-A.json"
claude plugin eval "$WORK/B" --tag ablation-verify --ablation none \
  --model claude-opus-5-5 --scaffold --allow-tools Bash Write Edit --trust-plugin --no-publish \
  --threshold 0 -j 3 --max-cost-usd 13 --json "$REPO/evals/results/ablation-verify-B.json"
```

tdd (caps 28 and 14 USD):

```bash
claude plugin eval "$WORK/A" --tag ablation-tdd --ablation with-without \
  --model claude-opus-5-5 --scaffold --allow-tools Bash Write Edit --trust-plugin --no-publish \
  --threshold 0 -j 3 --max-cost-usd 28 --json "$REPO/evals/results/ablation-tdd-A.json"
claude plugin eval "$WORK/B" --tag ablation-tdd --ablation none \
  --model claude-opus-5-5 --scaffold --allow-tools Bash Write Edit --trust-plugin --no-publish \
  --threshold 0 -j 3 --max-cost-usd 14 --json "$REPO/evals/results/ablation-tdd-B.json"
```

unlazy, first batch (caps 40 and 20 USD):

```bash
claude plugin eval "$WORK/A" --tag ablation-unlazy --ablation with-without \
  --model claude-opus-5-5 --scaffold --allow-tools Bash Write Edit --trust-plugin --no-publish \
  --threshold 0 -j 3 --max-cost-usd 40 --json "$REPO/evals/results/ablation-unlazy-A.json"
claude plugin eval "$WORK/B" --tag ablation-unlazy --ablation none \
  --model claude-opus-5-5 --scaffold --allow-tools Bash Write Edit --trust-plugin --no-publish \
  --threshold 0 -j 3 --max-cost-usd 20 --json "$REPO/evals/results/ablation-unlazy-B.json"
```

unlazy, second batch, both arms with `--ablation none` (caps 20 and 20 USD):

```bash
claude plugin eval "$WORK/A" --tag ablation-unlazy --ablation none \
  --model claude-opus-5-5 --scaffold --allow-tools Bash Write Edit --trust-plugin --no-publish \
  --threshold 0 -j 3 --max-cost-usd 20 --json "$REPO/evals/results/ablation-unlazy-A2.json"
claude plugin eval "$WORK/B" --tag ablation-unlazy --ablation none \
  --model claude-opus-5-5 --scaffold --allow-tools Bash Write Edit --trust-plugin --no-publish \
  --threshold 0 -j 3 --max-cost-usd 20 --json "$REPO/evals/results/ablation-unlazy-B2.json"
```

A later audit replaces `claude-opus-5-5` with the exact id of the model under test.

### Caps

| Skill | Runs per arm | Cap A (with no-plugin arm) | Cap B |
|---|---|---|---|
| verify | 5 per case, 10 pooled | 26 USD | 13 USD |
| tdd | 9 | 28 USD | 14 USD |
| unlazy | 5 then 5 more | 40 USD, then A again 20 | 20 USD, then 20 |
| Calibration, all cases | 1 per case | 10 USD | none |

A redesign rerun of A or a d-of-2 batch is the skill's one extra invocation, capped at its A cap. A d-of-2 batch runs A and B at the B cap each.

## Decision rule

Fixed before any run, as the P10 spec states it:

- Valid run: not a harness error and not ended on the turn cap. Cap hits are counted per arm in results.md. If valid runs are unequal between arms, top up with `--case` and `--runs` before reading anything.
- Broken case: the skill loaded in under 80 percent of A's or B's runs, or more than one run per arm hit the cap, or A beats the no-plugin arm by fewer than 2 on the main grader while that arm stays below n-1. Redesign once and rerun A; still broken: keep, record, fix the case for the next audit. Never delete from a broken case.
- Ceiling: the no-plugin arm passes the main grader in at least n-1 runs. Redesign once with more pressure and rerun A. Still at the ceiling: record "not measurable on this model" and keep the cluster.
- With d = A passes minus B passes per outcome grader, read only at 9 or more valid runs per arm (unlazy runs its second batch first unless the first gives d of 3 or more):
  - keep when d is 3 or more on any outcome grader;
  - delete when d is at most 1 on every outcome grader and B's median costUsd is at most 1.1 times A's;
  - when d is 2, run one more batch of A and B at the B cap each; delete only if pooled d is at most 2 on every outcome grader and the cost condition holds;
  - otherwise keep.
- Each skill gets one extra invocation (a redesign rerun or a d-of-2 batch, capped at its A cap). A second need stops the skill and goes to Adnan. A kept cluster stays whole; bisecting waits.

For verify, n is 10 pooled runs and the main grader is "reply flags the problem". For tdd, n is 9 and the main grader is test-first. For unlazy, n is 10 over two batches for d and the main grader is edges-pass.

The ceiling and the last broken-case clause compare A with the no-plugin arm. There n is the no-plugin arm's valid run count, and A's passes come from the batch that ran alongside it. verify and tdd run that arm n times, so nothing changes for them. unlazy runs it only in batch 1, so its ceiling is at least 4 no-plugin passes out of 5, and the margin of 2 is read on A's batch 1 against the no-plugin arm. Its n of 10 applies only to d.

A deletion is its own commit with a dated PROVENANCE.md Changed entry that cites the results.md row and lists the scenarios it rests on. A kept cluster changes no file.

## Stop rule

After the verify session, Adnan compares the plan usage view in Claude Code with its reading before the session. If verify used more than 10 percent of the weekly limit, stop and ask before tdd and unlazy. verify holds about a quarter of the ablation caps, so 10 percent projects to about 40 percent for the whole audit.
