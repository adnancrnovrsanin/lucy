# 0019: gate-lint flags CHECKs whose status cannot fail the gate

Date: 2026-12-04
Status: accepted

## Context

A runnable gate passes only when its CHECK exits 0 and EXPECT matches the combined stdout and stderr (ADR-0006, references/gates.md). A CHECK that prints EXPECT from its own failure branch, as in `npm test || echo GATE-OK`, passes a failing oracle. Nothing caught that at authoring time: gate-lint judged EXPECT vocabulary, titles, and whole-command tautologies, never the operators inside a CHECK.

Upstream issue Leonxlnx/unlazy#43 reports the neighbouring case: a CHECK that sends the oracle's output to `/dev/null`, so a failure reaches gate-check without its reason. It is open with no fix as of upstream main 1667149. Issue 13's absence idiom, `grep -q X f && echo FOUND || echo NOT_FOUND`, passes whatever grep returns.

The linter cannot know the shell. gate-check resolves it at run time (`--shell`, `UNLAZY_SHELL`, then `/bin/sh`, which is dash on Debian and Ubuntu, or `%ComSpec%` on Windows). A shell lab ran every candidate shape under bash, sh, dash, cmd.exe, PowerShell 7, and Windows PowerShell 5.1, and real gate-check runs of ten fail-only gates under cmd.exe, sh, and dash. Two shapes were blind, or rejected, on every shell: `cmd || echo EXPECT` and `cmd & echo EXPECT`. Every other shape had at least one shell that read it soundly, or depended on the program the shell happened to run.

A private, uncommitted corpus of 2,618 CHECK lines (457 unique CHECKs, 464 unique CHECK and EXPECT pairs) from Adnan's projects, collected on 2026-12-04, measured the rule before it shipped. Before this ADR gate-lint gave none of the new findings on it. After it, `checkShapes` and the gate-lint CLI both give 0 errors, 0 `blind-check` warnings, 0 `masked-status` warnings, and 3 `discarded-diagnostics` warnings, each a real `> /dev/null 2>&1` CHECK whose failure output never reaches gate-check. The 10 CHECKs built on `for` or `if` give no finding. Six more CHECKs discard stdout alone (`> /dev/null && ...`); stderr still arrives and the status still gates the next command, so they are not reported.

## Decision

- gate-lint gains three rules through a Lucy-authored module, skills/unlazy/scripts/lib/check-shape.mjs, which reads a CHECK in one light lexical pass: quotes, substitutions, `${ }`, backticks, groups, compound commands, and comments are opaque, and only the operators and redirects at depth 0 are read. A line that ends inside an unbalanced opener gives no finding. It never runs a CHECK or a ledger's regular expression.
- `blind-check`: a branch that runs when the command fails prints EXPECT. B1 `cmd || echo EXPECT` and B2 `cmd & echo EXPECT` are errors; with `printf`, `Write-Output`, or `Write-Host`, or B2 written `^&`, they are warnings. So is an echo cmd.exe prints differently from sh (a quoted or escaped name, an assignment before it, or EXPECT that appears only after sh removes quotes, backslashes, or spaces), and B1 after a leading `!` or an earlier `exec`, which sh and dash read soundly. B3, a `;` list ending in the EXPECT echo, is a warning, because cmd.exe does not split at `;`.
- `masked-status` (warning): M1, the three failure-masking atoms of harness.mjs (`|| true`, `|| :`, `|| exit 0`, `; true`, `; exit 0`), and M5, a pipeline into `cat`, `tee`, `tail`, `head`, `more`, `sort`, `uniq`, `sed`, `tr`, `cut`, or `wc`, exempt only when an earlier `set` item turns pipefail on (`-o pipefail`, not `+o`) or the next item, after `;` or `&&`, is `exit ${PIPESTATUS[0]}`. The fix it names is a repository Node script, or `bash -o pipefail -c "..."` in double quotes, because cmd.exe splits a single-quoted pipeline at the `|`.
- `discarded-diagnostics` (warning, issue 43): D1, a command's stderr ends at `/dev/null`, `nul`, or `$null`.
- The error criterion is one: on every shell the shape is blind, or the shell rejects the line. One sound shell makes it a warning. The lab proved it for the two error shapes, and tests/check-shape-tests.mjs reruns both against a failing oracle under `sh` on PATH and, on Windows, cmd.exe; on the dev machine, run from Git Bash, it used `C:\Program Files\Git\usr\bin\sh.exe` and `C:\Windows\system32\cmd.exe`.
- Scope is the lean one Adnan chose on 2026-12-04: B1 and B2 as errors; B3, M1, M5, and D1 as warnings; groups and compound commands opaque; no cmd.exe reading of the CHECK. The shape list, M5's two exemptions, and the not-detected list are closed, and `--help` and references/gates.md print all three. The not-detected list names the shapes the cut removed: blind lines inside groups (`{ oracle; echo GATE-OK; }`), unbalanced lines that only cmd.exe reads as blind, `;` lists not ending in an EXPECT echo, `|| exit /b 0` and `|| echo failed`, a single `&` before another command, and a leading `!`.
- harness.mjs and check-shape.mjs keep two lists, aligned by a test rather than merged into a shared module, as ADR-0018 asked. check-shape.mjs carries a copy of the three atoms with the same regex source; both spell the `exit 0` atoms `exit\s*(?:\(\s*)?0`, which matches what harness.mjs's earlier `exit\s*\(?\s*0` did but stays linear on the long whitespace run a blanked quote leaves (the earlier form made a 1 MiB quoted argument after `exit` take minutes); tests/check-shape-tests.mjs checks the shared atoms against both, and checks that the pipeline forms stay out of harness.mjs.
- gate-lint's own change stays small: the import, the call, the HELP text and header comment, and `add()`, where an error arriving at a full report replaces the last stored warning, so a capped report still shows the line that failed it.

## Consequences

- The rules are advisory except `blind-check`'s two error shapes, which fail the lint gate (exit 1). Exit 2 stays a usage error or a ledger the shared parser rejects.
- 3 known real CHECKs get a diagnostics warning; a suite that needs the discard to stay under gate-check's 1 MiB output cap can keep it.
- Blind CHECKs inside groups or compound commands, and lines that only cmd.exe reads as blind, are not reported. They are pinned by no-finding tests, so detecting one later is a deliberate change.
- Growing the shape list, M5's command list, or M5's exemptions is an amendment to this ADR with a test. P8a's harness list does not gain the pipeline forms here; whether it should is a later ADR-0018 amendment.
- The shell run adds about a second to the unlazy suite.
- gate-lint.mjs now carries a local change, the first to a vendored file under scripts/, recorded in skills/unlazy/PROVENANCE.md (ADR-0006). A defect in check-shape.mjs is Lucy's to fix.
