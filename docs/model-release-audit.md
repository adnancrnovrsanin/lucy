# Model-release audit and quarterly upstream diff

Lucy's process text is a bet on how models behave. This document is the recipe for re-testing that bet: when a model Adnan uses ships, measure whether Lucy's emphasis paragraphs still change behaviour and delete the ones that make no measured difference; once a quarter, diff the three upstreams from the commits Lucy pins and port only what meets the bar. The rules behind it (the port bar, the deletion rule, the decision rule) are in [ADR-0021](adr/0021-harness-assumptions-are-re-tested.md).

## 1. Triggers

Adnan owns both triggers and keeps a calendar or scheduled reminder for them outside the repo. No agent can detect either.

- A model release on any harness Adnan uses (Claude Code, Codex, OpenCode, Antigravity) starts a model-release audit (part 2).
- Each quarter starts an upstream diff (part 3).

Adnan reads the plan usage view in Claude Code between sessions, since an agent cannot see it. Runs draw on the subscription, and `costUsd` is a notional list price, not a bill.

A Codex, OpenCode, or Antigravity model release runs only the trigger suite on that harness; paragraph ablation runs on Claude Code alone. For Codex, when the model Adnan uses fails in the CLI (gpt-5.6-sol fails with a ChatGPT sign-in today), use the nearest model that runs and say so in [baseline.md](../evals/trigger/baseline.md). [scripts/trigger-eval.mjs](../scripts/trigger-eval.mjs) fixes Codex reasoning effort at low, so a Codex row measures that effort whatever the interactive default is.

## 2. Model-release audit

1. On the harness whose model changed, run the trigger suite as [evals/trigger/README.md](../evals/trigger/README.md) shows, with `--model <exact id>`, and add a row to baseline.md naming that id. On Claude Code the eval child runs its own default model unless `--model` names one, whatever model your sessions use.
2. On Claude Code, then run the ablation recipe for each listed cluster, one session per skill so a rate-limit stall cannot cut a batch. The cases, clusters, commands, and caps arrive with the first audit.
3. Read each cluster under ADR-0021's decision rule. Record per arm the skill load rate, cap hits, pass counts per grader, median turns, and median cost, and the verdict: deleted, kept, broken, or not measurable on this model.
4. A deletion is its own commit that updates the skill's PROVENANCE.md Changed summary and whose message cites the results row and lists the scenarios it rests on. A kept cluster changes no file.
5. Add the audit's row to the log (part 5).

Every Claude Code invocation carries `--max-cost-usd`. After the first skill's session, Adnan compares the plan usage view with its reading before the session; if the share of the weekly limit it used projects past what the remaining skills can afford, stop and ask before running them. In the first audit that line is verify using more than 10 percent of the weekly limit, since verify holds about a quarter of the ablation caps.

## 3. Quarterly upstream diff

The three upstreams are obra/superpowers, mattpocock/skills, and Leonxlnx/unlazy. Sections that take from other sources (craft's and unslop's) are not part of this diff. Never run code from an upstream clone; read it with `git show` and `git diff` only. Classification is review work, so it runs on the strongest model tier.

### Pin format

Each PROVENANCE.md section that takes from one of the three upstreams carries hand-written lines below its heading:

- `Pin: <owner>/<repo> <full 40-character commit> <path> [<path> ...]`, one line per commit the section took text from, so a skill that later took lines from a newer commit has two or three.
- `Pin: none (shape only)` for a section that borrowed a shape and copied no text.
- `Reviewed: <full commit> <YYYY-MM-DD>`, the upstream head the last diff covered for that section. A shape-only section carries none, because it pins no path for the diff to read.

No script reads these lines and no check enforces their form. A missed pin shows in step 1's grep; enforcement follows only if a quarter misses one.

### Recipe

1. Collect pins:

   ```bash
   grep -n -E "^(## https://github.com/(obra/superpowers|mattpocock/skills|Leonxlnx/unlazy)|Pin:|Reviewed:)" skills/*/PROVENANCE.md
   ```

   Add drafts/ and deprecated/ when they hold skills. A section heading naming one of the three repos with no `Pin:` line under it is a missed pin. Fix it first. Read each section's Changed line for later takes and changes already declined.
2. Clone each upstream into the OS temp directory, never into the repo:

   ```bash
   git clone --filter=blob:none --no-checkout https://github.com/<owner>/<repo> "<temp>/<owner>_<repo>"
   ```

   Fetch instead when a clone is already there. `--no-checkout` never writes the upstream tree, so reserved names and long paths in it cannot break a Windows checkout.
3. For each `Pin:` path, start from the section's `Reviewed:` commit, or the pin when there is none:

   ```bash
   git -C <clone> log --format='%h %cs %s' <from>..origin/HEAD -- <path>
   git -C <clone> diff --stat <from> origin/HEAD -- <path>
   ```

   A path missing at HEAD is reported with its deleting commit (`git -C <clone> log --diff-filter=D -1 --format='%h %cs %s' origin/HEAD -- <path>`), never as an empty diff, but only when that commit is newer than the section's `Reviewed:` commit; an older deletion was reported by an earlier diff and is recorded in the Changed line. superpowers squashes main to one commit per release: read RELEASE-NOTES.md for those releases, and check `git diff origin/main origin/dev -- skills/` for unreleased skill changes. For mattpocock read the per-skill changesets and CHANGELOG.md. When comparing a Lucy file with an upstream one, pass `--strip-trailing-cr`.
4. List upstream skills added or removed since the oldest pin:

   ```bash
   git -C <clone> diff --name-status --diff-filter=AD <oldest pin> origin/HEAD -- skills | grep SKILL.md
   ```

   New skills that overlap Lucy are reading for a later phase, not ports.
5. Classify every change as already in Lucy, irrelevant (with the reason), or a port candidate with its bar verdict under ADR-0021. A deterministic defect counts as observed only once it reproduces on Lucy's own files in a scratch directory; write the inputs and outputs down. A measured gain transfers only when Lucy's text at the insertion point matches upstream's and the measured model tier is one Lucy runs at that step. A candidate that fails either test joins the standing candidates (part 4). Write the classification to `.lucy/notes/<date>-upstream-diff.md`.
6. Port each candidate that meets the bar as its own commit: test first for code, with a test that fails before the port, and the skill's PROVENANCE.md Changed summary updated (ADR-0025). Add a `Pin:` line for the new commit the section now takes from.
7. Move every reviewed section's `Reviewed:` line to the upstream head the diff covered, with the date. Pin and Reviewed corrections are metadata, recorded once in the log row and never as Changed entries.
8. Check Playwright's latest release against `PLAYWRIGHT_VERSION` in skills/look/scripts/look.mjs. To move the pin, change it and the `npx -y playwright@<version>` line in .github/workflows/check.yml in one commit (a look test fails when they differ), run `node scripts/check-all.mjs --only look,look-browser`, and name the move in the log row.
9. Add the diff's row to the log (part 5).

## 4. Standing candidates

Each is measured upstream or plausible, and fails the bar today. The line after each says what would move it.

- E1, per-task review against one final review (execute, subagent lane). On the three-rep fixture ADR-0017 cites, the per-task reviewers found nothing the final review missed, and mattpocock's implement-spec now ships the one-final-review shape. Moves with a two-lane fixture: a multi-task plan with planted defects run through both lanes, counting defects caught and cost per lane.
- superpowers #2110, tdd: "other tests" means the project's suite, at the "Other tests fail? Fix them now." line. Lucy's text matches upstream's there, but the gain (1 of 12 to 8 of 12 sessions running the wider suite) was measured on Sonnet, Kimi, and GLM, below the mid tier where Lucy runs tdd. Moves with an addition arm: Lucy as it is against Lucy with the paragraph added, on a case with a broken neighbouring test, on the model Lucy runs tdd at; port when the arm with the paragraph wins by ADR-0021's keep margin (d of 3 or more on an outcome grader).
- superpowers #2319, code-reviewer: "the spec is a vision document", so behaviour the spec is silent on is graded by what a reasonable user expects. Measured on a gpt-6-astra reviewer (a planted crash graded Minor 6 of 6 without it, Important 6 of 6 with it); Lucy's reviewer runs on the strongest Claude tier and has its own severity definitions. Moves with an addition arm on a planted crash on an implied input, reviewer on Lucy's tier, or with an observed Lucy review that graded such a defect Minor.
- superpowers brainstorming interview changes (v7.0.0 to v7.0.2: ask why first, ask only when the answer changes what gets built, offer options with a recommendation, and the builder check). Measured against upstream's own interview, while Lucy's interview runs through grilling and domain-modeling, so the baseline does not transfer. Moves when brainstorm's questions draw a complaint, which earns a with and without trial in the audit.
- mattpocock fresh context per subagent (7739eae, #1341, "Some Codex models fork the parent conversation"). Lucy already has this rule for Codex in execute and review-changes (ADR-0007). Moves, as one sentence each, when a Codex fork is seen in grilling, codebase-design, or explore.

## 5. Audit log

One row per audit or diff. It is the committed record, since `.lucy/` is git-ignored. Record points at the results row for an audit, or at the classification note for a diff.

| Date | Trigger | Model or upstream range | Notional cost | Deleted or ported | Commits | Record |
|---|---|---|---|---|---|---|
| 2026-12-06 | First ablation audit, run on Haiku at Adnan's request to keep the cost down | claude-haiku-5-5 (calibration also on claude-opus-5-5) | 3.08 USD: 2.09 Opus calibration, 0.33 npm recheck, 0.99 Haiku runs, under 0.1 probes | Nothing deleted. verify and tdd broken (skill loaded in 1/10 and 0/9 runs), unlazy not measurable (no-plugin arm 5/5); all three clusters kept | 65a3b77 | [results.md](../evals/ablation/results.md), audit 2026-12-06 |
| 2026-12-04 | First quarterly upstream diff | obra/superpowers b36e0829 (v6.3.0) to 22f0b463 (v7.0.2); mattpocock/skills 6654f6b to 5da0a43; Leonxlnx/unlazy 473d4b8 to 16671491 | 0 USD, no model runs | Ported: unlazy gate evidence binding and Windows identity (#31, #30), pin moved to 16671491; diagnose example that no longer prints the secret (#2375); execute task-brief ID and unclosed-fence guards and review-package empty-range guard (#2459, #2496, #2436, #2136); wizard template.sh replaced with upstream's after #770 reproduced. Pin corrections: the 11 "version 6.3.0" pins now name commit b36e0829c6d0140e93cfef2ca599b1b07d4a7797, "plugin cache copy" is dropped, every upstream section gained a `Pin:` line and every section that pins paths a `Reviewed:` line (shape-only sections carry `Pin: none (shape only)` alone), domain-modeling, codebase-design, and resolve-conflicts record the GLOSSARY.md rename and the deleted upstream source, and unlazy's Pin line names its scripts one by one so scripts/install-hooks.mjs stays out. Not ported: #2110 and #2319, now standing candidates. | 34f3c71, 705a2b2, a683f00, 1849760, dcd3ac1, d6ddf62 | `.lucy/notes/2026-12-04-upstream-diff.md` |
