# 0014: One command runs every repo check

Date: 2026-11-30
Status: accepted; amended by ADR-0023 (Antigravity steps), on 2026-12-08 (unlazy-full step), and by ADR-0027 (look and look-browser steps, constitution budget)

## Context

AGENTS.md carried seven rules of the form "after touching X, run Y". Each depended on the agent remembering it, and some checks had no rule at all: the unlazy test suite ran only by hand. Nothing measured the standing context cost that ADR-0003 caps, so the cap held only as long as someone counted.

Running every check on 2026-11-30 also found a real failure: 13 of 683 inspect tests failed on the Windows dev machine. Git's core.autocrlf checked files out with CRLF line endings, which broke the fix-by checklist parser, and scan.mjs reported paths with backslashes, which broke the CLI and inventory tests and the path matching behind them.

The P4 baseline from the same day, measured with /skill-doctor and /context on Claude Code 2.1.332 with a 1M context window: the skill listing uses 10k tokens, exactly its 1% budget, and plugin skills from other plugins are already cut to their names. Lucy's 16 model-invoked descriptions use about 1,100 tokens and all keep their full text. On a 200k window the budget would be about 2k tokens, and the least-used skills lose their descriptions first.

## Decision

- scripts/check-all.mjs runs every repo check in one command and exits 1 when any step fails. Its steps: skills (check-skill.sh over skills/), prose, budgets, links, evals, codex, opencode, antigravity, tests, inspect, inspect-scan, unlazy (its fast suites), unlazy-full (the hardening, stress, and integrity suites), look (its browserless suite), look-browser (its real-browser suite), hooks, plugin-validate (both `claude plugin validate --strict` runs, skipped when the claude CLI is missing), and agy-validate (`agy plugin validate . --json`, read as ADR-0023 says; it warns rather than skips when agy is missing, because CI has no agy). `--only` and `--skip` pick steps. unlazy-full runs when CI=true, with `--full`, when `--only` names it, or when `git status` shows changes under skills/unlazy/; otherwise it is skipped, so a commit that touches unlazy runs it without anyone remembering to. look-browser follows the same rule for skills/look/, warns on Windows CI, which installs no browser, and skips with the probe's reason when no browser can launch, a skip CI turns into a failure on Linux (ADR-0027).
- AGENTS.md replaces the per-area rules with one: run check-all before every commit.
- Budgets, checked without a model. Numbers in brackets are the 2026-11-30 values.

  | Check | Limit | Level |
  |---|---|---|
  | Model-invoked skills | 16 [16] | fail |
  | Model-invoked description text | 3,600 characters [2,888] | fail |
  | Constitution, skills/using-lucy/SKILL.md | 2,700 bytes [2,253; 2,630 after look's gate line, ADR-0027] | fail |
  | Any SKILL.md | 20,000 characters [largest: execute 19,852 after P7; 19,961 after P6a; 19,688 after P3; was 28,539] | fail |
  | Relative Markdown links outside frontmatter and code blocks | must resolve [0 broken] | fail |
  | Model-invoked skills with neither an eval suite nor a fires and a silent case in evals/trigger | none [14 of 16; 0 after the trigger suite] | fail |

  The SKILL.md limit sits under the 5,000 tokens per skill that Claude Code keeps after compaction. It warned until execute was shortened on 2026-11-30 and has failed since. The eval check warned until the trigger suite covered every model-invoked skill on 2026-11-30 and has failed since. The trigger suite runs by hand on the subscription, never in CI; evals/trigger/README.md says when.
- .gitattributes sets `* text=auto eol=lf`, and scan.mjs reports paths with `/` on every platform.

## Consequences

- A forgotten check no longer slips through. .github/workflows/check.yml runs check-all on every push to master and every pull request, on ubuntu-latest and windows-latest, with no secrets and no model. It installs the current Claude Code from npm, unpinned, so plugin-validate matches the Claude Code that loads the plugin; a new release can turn CI red with no change in the repo. With CI=true a skipped step fails, so a broken install cannot hide behind a skip.
- A full run takes about five minutes on the Mac, about 235 seconds of them in unlazy's hardening, stress, and integrity suites; the integrity cases (ADR-0018) alone take about 200. Amended 2026-12-08: those three suites moved to the unlazy-full step, so a local run with no unlazy changes takes about 45 seconds, and CI still runs every suite on every push. `--only` keeps the inner loop fast.
- Raising a budget is an edit to this ADR and to the limits in check-all.mjs, in the same commit.
- The P4 numbers above are the baseline; re-measure with /skill-doctor when a plugin is added or the default model's context window changes.
