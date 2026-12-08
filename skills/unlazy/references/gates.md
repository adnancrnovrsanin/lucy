# Gate file format

A gate ledger is a machine-checked completion contract. The checker and Stop hook use the same strict parser. Invalid structure fails closed instead of producing a completion certificate.

## Minimal format

```markdown
# Gates: account import

OWNS: src/import/**, tests/import/**

Scope: import valid records and reject malformed records

- [ ] G1: valid fixture imports completely
  CHECK: node scripts/check-import.mjs fixtures/valid.json
  EXPECT: import verification passed
  EVIDENCE: pending

- [ ] G2: package-level integration succeeds
  CHECK: node ../../scripts/check-package.mjs
  EXPECT: package verification passed
  CWD: packages/importer
  EVIDENCE: pending

- [ ] G3: migration wording is reviewed against the product decision
  EVIDENCE: pending

ABANDON: G3 decision owner unavailable; handoff recorded in issue 123
```

The fenced example above is documentation. Lines inside fenced code blocks are ignored by the parser. Fence boundaries follow [CommonMark's fenced-code rules](https://spec.commonmark.org/0.30/#fenced-code-blocks): the closing marker uses the same character, is at least as long as the opener, has no trailing content, and may have up to three leading spaces.

## Strict parsing rules

- Start a gate with `- [ ] ID: outcome` or `- [x] ID: outcome`. Use a non-empty explicit id that is unique within the file. An id-less gate is malformed because line-derived identifiers are not stable when lines move.
- Indent `CHECK:`, `EXPECT:`, `CWD:`, and `EVIDENCE:` beneath their gate. An unindented attribute is diagnosed instead of silently changing the gate into a manual one.
- Give a runnable gate both `CHECK:` and `EXPECT:`. Give a manual gate neither. A partial runnable gate is malformed.
- Use one `EVIDENCE:` line per gate. If it is omitted from an otherwise valid gate, the checker inserts it without changing the file's original CRLF or LF newline style.
- Put the optional `OWNS:` header before the first gate. Separate paths with commas. Paths are repository-relative globs; absolute paths and traversal segments such as `..` are invalid.
- Write `ABANDON: <id> <reason>` only for a gate in the same file. The reason must contain non-whitespace text. An unknown id is a parse error, because silently ignoring a typo could let an otherwise green child promote its parent.
- Start `ABANDON:` at column 1. It names its gate by id, so it is a file-level statement rather than a gate attribute, and it is the one line that must not be indented. An indented `ABANDON:` is diagnosed rather than applied.
- Do not define a ledger with zero gates. A named empty or malformed ledger is a parse error, not `ALL MET`.
- Use `/pattern/flags` for a JavaScript regular-expression expectation or plain text for a substring. An invalid regular expression is a parse error.
- Remember that the wrapping slashes always win. `EXPECT: /etc/app/conf/` is the pattern `etc/app/conf`, not that literal path, so its dots match any character. An unescaped inner slash is warned because both readings are plausible. Escape the inner slashes to keep the pattern, or drop the wrapping slashes and match a distinctive substring such as `etc/app/conf`.

Ids are unique within one file. Tools qualify them with the file stem in tree-wide output, such as `leaf-1.2.1:G3` or `node-1.1:N2`. Use the qualified form in reports and handoffs.

## Success and evidence

A runnable gate passes only when both conditions hold:

1. The process starts and exits with status `0`.
2. `EXPECT:` matches the command's combined standard output and standard error.

A nonzero process never passes merely because its error text contains the expected token. A timeout, shell-start error, missing command, or output-limit failure also fails. The default timeout is 120 seconds; `--timeout` accepts an integer from 1 through 86400. Cleanup and checker settlement are bounded, but a deliberately detached process may outlive its timed-out shell because unlazy is not a process sandbox; checks must clean up any background services they intentionally detach. Each check has two 1 MiB ceilings: first on the total raw stdout/stderr payload captured, then on the UTF-8 byte length of the canonical matcher string. That string is all captured stdout decoded as UTF-8, one synthetic newline when both streams are nonempty, then all captured stderr decoded as UTF-8. `EXPECT:` and the evidence SHA-256/byte count use that exact string. Invalid byte replacement or the stream separator can make the second representation larger than the raw payload; it fails as overflow and is never truncated into a match. Regular-expression matching uses at most four disposable workers; each gets a five-second startup limit before its separate 250ms match budget begins.

Automatic evidence begins with `automatic-evidence=v1` and a full lowercase SHA-256 digest of the parsed `CHECK:`, `EXPECT:`, and raw `CWD:` definition. The digest is environment-independent and excludes the gate id/title, formatting, ledger path, resolved paths, shell, timeout, platform, and `PATH`. The canonical `exit=0`, `EXPECT=matched`, successful-output-string digest, and its UTF-8 byte count immediately follow and are validated before capped machine-specific transcript fields; only that later transcript is opaque. Truncation therefore cannot remove either deciding fingerprint. Raw successful output and the full `PATH` are not persisted. Failure diagnostics are bounded, terminal-only, and control-stripped.

A checked runnable gate is met only when that exact v1 definition binding and canonical success/output header are present. Missing, blank, `pending`, ordinary prose, pre-v1, malformed, future-version, or mismatched runnable evidence is `stale-unmet`; a normal run schedules it for the usual approval lookup and a successful run migrates it. The digest is unkeyed structural drift detection, not authenticity or tamper proof: a ledger editor can forge a syntactically canonical matching header. A failed stale rerun clears the box and restores `EVIDENCE: pending`. Manual gates keep ordinary historical human evidence, but reserved v1 evidence and the legacy `exit=0; shell=` transcript stay machine evidence if a runnable gate becomes manual. Conversely, adding a runnable definition to a human-attested manual gate makes that old evidence stale.

`--status` parses and reports ledger state without executing a command or changing a file. It validates the pure definition binding without resolving a shell, reading approval storage, or depending on `PATH`, timeout, or other runtime options. The Stop hook uses the same non-executing state model. Neither mode inspects current artifacts or transitive inputs. Use `--reverify` for parent verification: it executes every runnable gate, including gates already checked, and returns a gate to unmet when the oracle no longer passes. Its summary reports both all commands rerun and the subset that had previously been met.

## Approval boundary

`CHECK:` is executable shell code with the permissions and inherited environment of the checker. Parse inherited ledgers with `--status` and read their source. A normal run without an existing approval prints each resolved oracle and leaves it unexecuted. Execute only with explicit `--approve` after reviewing every command and called script.

Approval records live under `~/.lucy/approved` by default. `UNLAZY_APPROVAL_DIR` can select another directory only when it is a real, owner-private directory whose canonical target stays outside the canonical repository root. Symlinked stores and linked, replaced, or non-private records fail closed. The approval identity includes the absolute ledger and gate, exact `CHECK:` and `EXPECT:`, resolved `CWD:` and shell, timeout, output and regex limits, regex worker limits, platform, and full inherited `PATH`. It is deliberately separate from the environment-independent evidence digest: approval decides whether this runtime oracle may execute, while the definition digest decides whether recorded automatic evidence describes the current parsed definition. Changing any approval-bound input invalidates approval. Approval deliberately does not hash called scripts, fixtures, source files, dependencies, or other transitive inputs. A byte change to those files can therefore run under an existing approval, and structurally current evidence can remain visible until explicit re-verification. Reinspect changed dependencies and run `--reverify`. If machine-enforced dependency identity is required, put expected digests in approval-bound `CHECK:` text and validate them with a separately trusted tool/runtime; that is user-designed coverage, not transitive tracing by unlazy. Approval confirms that a command may run; it does not prove that the command measures the English outcome. See [../SECURITY.md](../SECURITY.md) for the full threat model.

## Shell, PATH, and working directory

The checker resolves its shell in this order:

1. `--shell <path-or-name>`
2. `UNLAZY_SHELL`
3. `/bin/sh` on Unix, or `process.env.ComSpec` on Windows with `cmd.exe` as the fallback name

The child process inherits the checker's environment, including `PATH`. Node documents that shell commands use the platform shell and inherited environment; Microsoft documents that `cmd.exe` searches the current directory and then `PATH` for executable extensions. Launching the checker from Git Bash can therefore expose tools that the same command launched from PowerShell does not. A shell override changes the interpreter, not the installed programs or inherited `PATH`.

Prefer repository-owned Node scripts in portable gates:

```markdown
  CHECK: node scripts/verify-output.mjs
  EXPECT: output verification passed
```

Do not assume stock Windows provides `grep`, `tail`, `tr`, `sed`, or POSIX pipeline behavior. If a gate intentionally needs a particular shell or external tool, declare that prerequisite and use the same shell and toolchain during parent re-verification.

`CWD:` is resolved relative to the checker's default working directory. Set that default with `--cwd`. Without `--cwd`, explicitly named ledgers anchor beside that ledger, while scoped and solo discovery anchor at `--root`. Keep `CWD:` repository-relative. The resolved directory is part of both evidence and approval.

Primary platform references:

- [Node.js child process documentation](https://nodejs.org/api/child_process.html#child_processexeccommand-options-callback)
- [Microsoft `path` documentation](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/path)

## Author gates that can fail

The checker validates a declared oracle. It cannot infer whether unrestricted English and unrestricted shell code mean the same thing. `G1: invoices reconcile` plus `CHECK: node -e "console.log('ok')"` is syntactically valid and semantically useless.

- **Observe the outcome directly.** Make the check read the artifact, service, or measurement named by the title.
- **Emit a success-only marker.** Let the script perform all assertions, exit nonzero on any failure, and print the expected marker only after every assertion passes.
- **Test negative controls.** Before trusting an absence check, run the same logic against a known positive fixture and confirm that it fails. A missing file, wrong path, or malformed pattern can otherwise look like valid absence.
- **Measure supplied numbers independently.** Do not make a number copied from the brief its own expectation. Make the script calculate the value from source data, apply the acceptance rule, and print a separate success marker.
- **Review consequential manual gates by risk.** A contributor's single 17-gate course audit found that its only manual gate was also its most consequential. Use that observation as a prompt for stronger review, not as evidence of a general correlation between checkability and risk. Cite exact evidence and obtain a second review when the consequence warrants it.
- **Keep the exit status and the failure output.** Let EXPECT match the oracle's own success marker, not an echo the CHECK adds: `npm test || echo GATE-OK`, `npm test & echo GATE-OK`, and `npm test; echo GATE-OK` all print the marker when the suite fails. A pipeline loses the oracle's status unless the CHECK re-raises it: `npm test | tail -n 20` reports `tail`'s status, so run the pipeline from a repository Node script, or as `bash -o pipefail -c "..."` with bash declared as a prerequisite (dash rejects a bare `set -o pipefail`). Use double quotes there: cmd.exe, gate-check's default shell on Windows, does not treat single quotes as quotes, so it splits `bash -o pipefail -c '... | tail'` at the `|` and the status is `tail`'s again. Let failure output reach gate-check unredirected, so a FAIL arrives with its reason; when a suite's output would pass the 1 MiB cap, write it to a file and print the file on failure, or let the script print a short failure summary. For an absence check, use a repository Node script that checks the path exists and the pattern is absent, or, when the CHECK runs under a POSIX shell (`--shell sh` or `UNLAZY_SHELL`), `n=$(grep -c X f); [ "$n" = 0 ] && echo CLEAN`, which fails on a missing file and never passes under cmd.exe; `grep -q X f && echo FOUND || echo NOT_FOUND` passes whatever grep returns.
- **Keep evidence decisive.** Automated successful evidence stores an output fingerprint, not raw output. For manual gates, record the smallest non-sensitive fact that proves the outcome; do not paste full logs into a ledger.

### Lint the ledger before working it

The rules above are prose, and prose is the layer this project already treats as weakest. `gate-lint.mjs` makes the mechanical subset of them checkable. It never executes a `CHECK:`; it reads the ledger and judges its oracles.

```text
node scripts/gate-lint.mjs .lucy/gates/GATES.md
node scripts/gate-lint.mjs --strict --json .lucy/gates/<scope>/gates/leaf-1.1.1.md
```

Warnings are deliberately advisory lexical signals: a whole command that looks like a fixed-output emitter, an expectation drawn from vocabulary that failure output also uses, a slash-wrapped path-shaped regular expression, a title that names an activity rather than an outcome, a number that nothing measures, a mostly manual ledger, a CHECK whose exit status cannot fail the gate (`blind-check`, `masked-status`), or a CHECK that discards the oracle's failure output (`discarded-diagnostics`). `blind-check` is the one quality rule that can be an error: its error shapes are blind, or rejected, on every shell gate-check can resolve. The linter reads a CHECK with a light lexical pass, not a shell grammar: it reads the operators and redirects at depth 0 and nothing inside quotes, substitutions, groups, or compound commands. Neither a command prefix nor EXPECT text appearing in argv proves that an oracle cannot fail.

The CHECK shapes are a closed list. The linter cannot know which shell will run the CHECK, so a shape is an error only when it is blind, or rejected, on every shell (sh, bash, dash, cmd.exe, and PowerShell); one sound shell makes it a warning. Each rule reports at most one finding per gate. An "EXPECT echo" below is an `echo` (or the named command) with literal arguments that contain EXPECT, that ends the CHECK, and whose output still reaches gate-check; a regex EXPECT counts only when it is a plain literal.

- `blind-check` B1: `cmd || echo EXPECT`. An error; with `printf`, `Write-Output`, or `Write-Host` a warning, because the gate is sound where that command does not exist. Also a warning when a `!` leads an item before the `||`, or an earlier item is `exec` with a command (sh then reads the line soundly, cmd.exe still runs the echo), and when cmd.exe would print the echo differently from sh: a quoted or escaped `echo`, an assignment before it, or EXPECT that appears only after sh removes quotes, backslashes, or extra spaces.
- `blind-check` B2: `cmd & echo EXPECT`. An error; written `^&`, or with `printf` or the cmdlets, a warning, because cmd.exe reads `^&` as a literal argument. An echo cmd.exe prints differently, as under B1, is a warning too.
- `blind-check` B3: `cmd; echo EXPECT`, with any echo-family command. A warning, because cmd.exe does not split at `;`. It also warns on a sound list such as `set -e; npm test; echo GATE-OK`; `&&` before the echo is the fix.
- `masked-status` M1: `|| true`, `|| :`, `|| exit 0`, `; true`, `; exit 0`, the same atoms test-integrity flags in harness files.
- `masked-status` M5: a pipeline whose last stage is `cat`, `tee`, `tail`, `head`, `more`, `sort`, `uniq`, `sed`, `tr`, `cut`, or `wc`. Two exemptions only: a `set` item earlier in the list turns pipefail on (`set -o pipefail`, `set -eo pipefail`; a later `set +o pipefail` turns it off), or the next list item, after `;` or `&&`, is `exit ${PIPESTATUS[0]}`. After `||` the re-raise never runs, because the judged stage exits 0, and another index re-raises another stage.
- `discarded-diagnostics` D1: a command's stderr ends at `/dev/null`, `nul`, or `$null`, as in `>/dev/null 2>&1` or `2>$null`.

What the linter deliberately does not detect:

- Anything inside quotes, command substitutions, `${ }`, backticks, groups (`( )`, `{ }`), compound commands (`for`, `while`, `until`, `if`, `case`, `select`), and inner shells (`bash -c '...'`, `node -e "..."`, `cmd /c "..."`). A group or compound command is judged only by the operators around it, so `{ oracle; echo GATE-OK; }`, `( oracle; echo GATE-OK )`, `npm test || { echo GATE-OK; }`, and `{ suite; true; } && echo MET` are not reported.
- Unbalanced lines. An unbalanced quote, backtick, substitution, group, or compound command gives no finding; sh rejects such a line, but cmd.exe reads `'`, the backtick, `$( )`, `{ }`, and `#` as plain text and honours the operators after them.
- Operators inside sh single quotes, `$( )`, or backslash escapes that cmd.exe still honours.
- A `;` list that does not end in an EXPECT echo, such as `npm run build; npm test`, `cd app; npm test` (`cd app && npm test` is the fix), `out=$(npm test 2>&1); echo "$out"`, or a first-item banner such as `echo "running checks"; npm test`, which never runs the tests under cmd.exe.
- A `||` branch that swallows the failure without printing EXPECT, other than M1's atoms: cmd's `|| exit /b 0`, `|| echo failed`, an echo with a non-literal argument or with its output redirected, `|| ver>nul`, `|| rem`, and `|| cd .`.
- A single `&` not followed by an EXPECT echo, such as `npm run build & npm test`.
- `&>` and `&>>` as a status problem: dash backgrounds the command (a false green), and cmd.exe and PowerShell never pass it. D1 still reports `&>/dev/null`.
- A list item that starts with `!` as a word: `! grep -q FIXME f && echo CLEAN` turns every failure, a missing file or a crash included, into success. The absence-check form above is the fix.
- Failure hidden inside a script the CHECK calls; the linter reads the CHECK text only.
- Runner flags that change what counts as a pass (`--passWithNoTests`, `--if-present`, `-u`); test-integrity reads them in harness files.
- `trap ... EXIT` and `set +e` after `set -e`.
- PowerShell-only forms: `$ErrorActionPreference` and `$PSNativeCommandUseErrorActionPreference` preambles (B3 still reports a `;` list after them that ends in an EXPECT echo), `& { } |`, `; $null`, bare string statements, `-ErrorAction SilentlyContinue`, `| Out-Null`.
- Gates that fail closed on one shell, because they never pass there and show red at run time: `>/dev/null` and `2>/dev/null` under cmd.exe and PowerShell, `set -o pipefail` and `${PIPESTATUS[0]}` under dash, a `;` list under cmd.exe.
- Any last pipeline stage outside M5's list, `grep` and `findstr` included: grep is then the output oracle.
- A regex EXPECT that is not a plain literal; the B shapes never test it, because the linter runs no ledger pattern.
- Discarded stdout alone.

Default warnings print details plus `LINT OK (<N> warning(s))` and exit `0`, so the self-gate below remains useful without making every advisory fatal. An error finding, or with `--strict` any warning, prints `LINT FINDINGS`, exits `1`, and emits no `LINT OK` marker. Exit `2` is a usage error or a ledger the shared parser rejects. A lint finding is a prompt to sharpen the gate, not proof that the outcome is wrong.

Make a ledger require its own quality by linting as a gate:

```markdown
- [ ] G0: this ledger states outcomes that can fail
  CHECK: node scripts/gate-lint.mjs .lucy/gates/GATES.md
  EXPECT: LINT OK
  EVIDENCE: pending
```

### Check test integrity

A suite can pass because a test was deleted or skipped, and every test gate then passes with it. `scripts/test-integrity.mjs` reports that kind of weakening in the changes since a base ref. Errors: a test file deleted or renamed out of the test pattern (a helper, setup, or config file in a test directory that holds no test and no assertion is not one, but a file named as a test, such as `setup.test.js` or `test_x.py`, is, whatever it holds); an existing test newly skipped, gated, expected to fail, focused, marked todo, or no longer collected (registered under a guard, or in a class or under a name the runner skips); a new skip or focus marker (`.skip`, `.only`, `xit`, `fit`, `@Disabled`, `@Ignore`, `pytest.mark.skip`, `t.Skip`, `#[ignore]`), while a new test behind a conditional skip or run gate (`skipIf`, `runIf`, pytest's `skipif`, a guarded `t.Skip`) is ordinary work; an assertion commented out, wrapped in a bare string, swallowed by a handler, or put in a block that never runs; a Python or Ruby test shadowed by a later definition (a test defined once in each arm of an if, a try, or a case is not). Warnings: fewer assertions in a kept test file, a test removed, rows removed from a test's table, a changed skip condition or condition input, a build constraint added to a Go test file, a test file moved where runners often skip it, a snapshot file or inline snapshot changed, a harness or config change that hides failures, deselects tests, or narrows which tests run, a todo marker on a new test, and a tautological assertion. It recognizes a named vocabulary of frameworks and forms; a form outside it is a known gap, which `--help` names. It resolves the merge base itself and includes uncommitted and untracked files, so the check is one portable command with no shell substitution. It never runs a test.

It prints `INTEGRITY CLEAN` only when it found no error, exits `1` with `INTEGRITY FINDINGS: <N>` when it did, and `--strict` makes warnings fail too. A range is UNKNOWN, exit `2`, only when it holds nothing to read: with `--head`, when head is the merge base; without it, when HEAD is the merge base and the working tree has no changes, untracked files included. When HEAD is the merge base and the tree has changes, as on the base branch itself or after the local base ref moved to HEAD, the run checks only the uncommitted changes and warns `no commits in range`. Committed work on that branch is then outside the range, so the plain gate passes with the warning and only `--strict` fails it. `--help` lists the kinds of weakening it does not detect.

The gate is opt-in. Add it when the work changes code that has tests and nothing in the task should weaken them:

- [ ] G1: no test was weakened on this branch
  CHECK: node "<skill-dir>/scripts/test-integrity.mjs" --base <base-branch>
  EXPECT: INTEGRITY CLEAN
  EVIDENCE: pending

Fill in `<skill-dir>` with this skill's absolute directory and `<base-branch>` with the branch the work forked from when you write the ledger, as `origin/<base-branch>` when no local branch of that name exists or the local one is behind it. Some legitimate test work fails this gate: a test file deleted, or merged into another file under new test names, while the code it covered stays; a test file renamed so its name no longer marks it as a test; an inspect fixture deleted; a skip the task asked for; an existing test moved under a platform guard or gate, even for a real platform split; a running test deleted while a new conditionally skipped test is added in the same file, which reads as a retitle. Warnings do not fail it: a snapshot update, a removed test declaration, fewer assertions, or a test deleted with its source prints `INTEGRITY CLEAN (<N> warning(s))` and passes unless the CHECK adds `--strict`. When legitimate work fails the gate, keep the gate and close it with `ABANDON: G1 <reason>`, a visible handoff. Never edit the command's flags, its base, or the expectation to make it pass. Approval binds the exact command, absolute path included: when a plugin update moves the skill directory, change only the script path in the CHECK to the new directory, then approve the gate again.

### Prove a UI change with look

When the work changes what a user sees in a running web or Electron app, add the look gate pair. The runnable gate re-runs the flow's Playwright script, checks that every step was captured at every viewport with no unexpected hard signal, and checks that the newest judged run matches the current code and scenario. Only a model can judge a screenshot, so the verdict sits in a manual gate whose evidence is the verdict file's path:

- [ ] G1: the look run for <slug> covers every step on the current code with no unexpected hard signal
  CHECK: node "<skill-dir>/../look/scripts/look-check.mjs" --rerun --fresh .lucy/look/<slug>
  EXPECT: LOOK-OK
  EVIDENCE: pending

- [ ] G2: The look verdict for <slug> passes every expectation
  EVIDENCE: pending

Fill in `<skill-dir>` with this skill's absolute directory and `<slug>` with the flow's directory under `.lucy/look/`. A run driven by a host browser has no script to re-run, so it carries only the manual gate. After a fix, the runnable gate stays red until look has run and judged again: an edited file changes the fingerprint, and an edited expectation changes the scenario digest.

## Abandonment

Use abandonment only when a required outcome is genuinely impossible within the authorized task. Keep the original gate, add one non-empty reason, and name the abandonment in the final report. An abandonment is a terminal visible handoff, not a passing check: `gate-check` prints `HANDOFF REQUIRED` and exits `1` even when every non-abandoned gate is met. The Stop hook allows the session to end but emits a bounded handoff message containing qualified ids, not free-form reasons. Never promote an abandoned child through a parent `ALL MET` oracle or describe the task as fully complete.

## Leaf gates versus branch gates

Place a gate where its evidence lives. A leaf ledger proves one leaf, so give it
only gates that read that leaf's own artifact and that its declared `OWNS:` paths
can satisfy alone. A parent re-verifies a returned leaf by naming its exact
ledger; a whole-project check smuggled into a leaf therefore makes every per-leaf
`--reverify` re-run the entire tree instead of the one leaf that returned.

Cross-cutting outcomes belong in the branch ledger, where they run once after all
named children return: interface compatibility, end-to-end behavior, and
regression across the joined work. `templates/gates-node.md` reserves `N1`
through `N6` for exactly these. A regression or end-to-end gate duplicated in
each leaf is both slower and weaker evidence than the single branch gate that
observes the composed result.

## Concurrency

Use `OWNS:` only as part of the coordination protocol in [parallel.md](parallel.md). It does not restrict a command's filesystem access. Concurrent leaves must declare disjoint paths, claim them before dispatch, and release them after verification.
