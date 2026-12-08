# 0025: PROVENANCE.md summarizes how a skill differs, git log records each change

Date: 2026-12-08
Status: accepted; amends ADR-0003 (the PROVENANCE rule ADR-0019 added), ADR-0006 (unlazy's Changed line), and ADR-0021 (the deletion commit)

## Context

ADR-0019 made every later local change to a vendored or merged skill, and every passage later taken from its upstream, a dated entry in that skill's PROVENANCE.md Changed line. Over three weeks the dated entries grew into change logs: execute's Changed line reached about 1,900 words across five dated entries, and unlazy's about 800 across four. Each entry repeats what the commit that made the change already says, with the same date.

The Changed line still has one reader that git log cannot replace: the quarterly upstream diff (docs/model-release-audit.md, part 3) reads it to tell a deliberate local difference or an already declined change from a new upstream change. That reader needs the current state of the differences, not the order in which they arrived.

The component audit of 2026-12-07 proposed dropping the dated entries; Adnan approved it on 2026-12-08 in this form.

## Decision

- A vendored or merged skill's PROVENANCE.md keeps its source heading, license notice, `Pin:` and `Reviewed:` lines, its Taken line, and a Changed line that says, without dates, how the skill differs from that upstream now, including what was declined and why.
- A local change to such a skill, or a passage newly taken from its upstream, updates the Changed summary in the same commit. A difference that no longer exists leaves the summary. The commit message carries the date, the reason, and any ADR.
- execute's and unlazy's Changed lines were rewritten to this form on 2026-12-08. Every other PROVENANCE.md follows on its next edit; until then a dated entry there reads as part of the summary.
- The model-release audit's deletion and port steps update the Changed summary instead of appending a dated entry.

## Consequences

- PROVENANCE.md stays about as long as the skill's differences, not as long as its history. The history is `git log -- skills/<name>/`.
- The upstream diff reads one current summary per section instead of a log it has to replay.
- A summary rewrite can drop a fact the log held. git log keeps it, and the upstream diff asks of each upstream change only whether Lucy's copy already differs there, which the summary still answers.
