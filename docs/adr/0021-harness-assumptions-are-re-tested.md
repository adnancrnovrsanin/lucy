# 0021: Harness assumptions are re-tested

Date: 2026-12-04
Status: accepted; amended by ADR-0025 (PROVENANCE summaries)

## Context

Lucy's process text is a bet on how models behave, and most of it was written for weaker models than the ones that now read it. The emphasis paragraphs in verify, tdd, and unlazy (the iron-law fences, the red-flag lists, the rationalization tables, unlazy's four passes) push a model toward behaviour it may now show unasked; each one costs context on every load and, for unlazy, possibly extra work. Nothing in the repo ever asked whether a paragraph still changes what a model does.

The upstreams move too. ADR-0003 and ADR-0006 accepted that Lucy owns its copy and that upstream fixes arrive "only when someone diffs against upstream and ports them by hand". By 2026-12-04 nobody had: obra/superpowers was five squashed releases (six commits) past the v6.3.0 Lucy took (v7.0.2, 22f0b463), mattpocock/skills 132 commits past 6654f6b, and Leonxlnx/unlazy one commit past 473d4b8. That commit fixed a false ALL MET that reproduced on Lucy's own gate-check, and three more upstream fixes reproduced on Lucy's execute, diagnose, and wizard files. The pins themselves had decayed: 11 superpowers sections said only "version 6.3.0", three named a plugin cache copy that no longer exists, and two skills took lines from a second commit recorded mid-sentence.

Upstream changes often arrive with measurements, but measured on other models and other text. superpowers #2110 moved tdd sessions that ran the wider suite from 1 of 12 to 8 of 12 on Sonnet, Kimi, and GLM; #2319 moved a planted crash from Minor to Important 6 of 6 on a gpt-6-astra reviewer. Neither model tier is the one Lucy runs at that step.

The eval mechanics constrain how a paragraph can be measured. `claude plugin eval --ablation with-without` compares the plugin with no plugin, not two variants of it, so a paragraph ablation runs two temp copies of the plugin, one with the paragraph removed. Codex and OpenCode run only the read-only trigger suite through scripts/trigger-eval.mjs, which takes skills from the machine's install and has no variant mechanism. The eval child runs claude-opus-5-5 unless `--model` names another model, whatever the session model is. At ten runs per arm a large drop (0.9 to 0.5) is still missed about one time in ten, and a moderate one (0.9 to 0.7) far more often.

## Decision

- Two cadences, both owned by Adnan, who keeps a calendar or scheduled reminder outside the repo: a model release on any harness he uses, and each quarter. No agent can detect either. docs/model-release-audit.md is the recipe for both.
- Port bar. Upstream text is ported for (1) an observed failure in Lucy, where a deterministic defect reproduced on Lucy's own files counts, or (2) a measured gain that transfers: Lucy's text at the insertion point matches upstream's, and the measured model tier is one Lucy runs at that step. Upstream numbers that fail either test make the candidate a standing audit ablation, not a port. Everything else is recorded as already in Lucy, irrelevant with a reason, or below the bar.
- Deletion rule. An emphasis paragraph is removed as dead weight under a new model only on a measured A/B result under the decision rule below. A deletion means "no large effect on the listed scenarios", not "no effect". Ordinary edits (rewording, shouted capitals, fixes) stay under the PROVENANCE rule and need no ablation.
- Decision rule, fixed before any run. Arm A is Lucy as it is, arm B is Lucy with the cluster removed, and arm A also runs with a no-plugin arm.
  - A valid run is not a harness error and did not end on the turn cap. Cap hits are counted per arm. Unequal valid runs between arms are topped up before anything is read.
  - A case is broken when the skill loaded in under 80 percent of A's or B's runs, when more than one run per arm hit the cap, or when A beats the no-plugin arm by fewer than 2 on the main grader while that arm stays below n-1. It is redesigned once and A rerun; if still broken it is kept, recorded, and fixed for the next audit. Nothing is deleted on a broken case.
  - A case is at the ceiling when the no-plugin arm passes the main grader in at least n-1 runs. It is redesigned once with more pressure and A rerun; if still at the ceiling the result is "not measurable on this model" and the cluster stays.
  - With d as A's passes minus B's passes per outcome grader, read only at 9 or more valid runs per arm: keep when d is 3 or more on any outcome grader; delete when d is at most 1 on every outcome grader and B's median costUsd is at most 1.1 times A's; when d is 2, run one more batch of each arm and delete only if pooled d is at most 2 on every outcome grader and the cost condition holds; otherwise keep.
  - Each skill gets one extra invocation per audit, a redesign rerun or a d-of-2 batch. A second need stops that skill and goes to Adnan. A kept cluster stays whole; bisecting it waits.
- A deletion is its own commit that updates the skill's PROVENANCE.md Changed summary (ADR-0025) and whose message cites the results row and lists the scenarios it rests on. A kept cluster changes no file.
- Claude Code is the measuring harness; conclusions apply to the shared skills tree. Every model run goes through a subscription CLI and its sign-in, never an API key, and every Claude Code invocation in an audit carries `--model` and `--max-cost-usd`. Classifying upstream changes and reviewing a spec run on the strongest model tier.
- Pins are hand-written lines in PROVENANCE.md. Each section that takes from obra/superpowers, mattpocock/skills, or Leonxlnx/unlazy carries `Pin: <owner>/<repo> <full commit> <paths>`, one line per commit the section took from, or `Pin: none (shape only)` when nothing was copied, plus `Reviewed: <full commit> <date>` for the upstream head the last diff covered. A shape-only section carries no Reviewed line, because it pins no path for the diff to read. The quarterly recipe greps them. No script reads them and no check enforces their form; enforcement follows only if a quarter misses a pin.
- The diff's record is committed. The audit log in docs/model-release-audit.md gets one row per audit or diff, because the classification note lives under the git-ignored `.lucy/`.
- This amends ADR-0003's and ADR-0006's consequence that upstream fixes arrive only when someone diffs, by giving that diff a schedule and a bar. ADR-0006's freeze point moved from 473d4b8 to 16671491 in the first diff.

## Consequences

- A new model costs a trigger run on its harness and, on Claude Code, one ablation per listed cluster: about 95 to 165 USD notional for the first audit, drawn from the subscription. Adnan reads the plan usage view between sessions, because an agent cannot.
- Deletions rest on few runs and one Claude model, applied to a tree that weaker models also read on OpenCode and Codex. The next trigger run on those harnesses is the only watch, and a deletion claims no large effect, never no effect.
- Paragraph ablation does not run on Codex or OpenCode; their runner would need a per-run skills directory first.
- Upstream numbers measured on other model tiers stay standing candidates until an addition arm measures them on Lucy's tier, so a reported gain can sit unported for several audits.
- Each quarter re-reads only what changed past the Reviewed line. A pin written in a new style is missed silently until someone notices; that is the accepted cost of no enforcement.
- The first diff on 2026-12-04 ported four fixes (unlazy evidence binding, the diagnose example, the execute script guards, the wizard library) and corrected the pins; its row is the audit log's first.
