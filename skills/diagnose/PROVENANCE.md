# Provenance

Merged skill.

## https://github.com/mattpocock/skills, commit 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76, path skills/engineering/diagnosing-bugs

Pin: mattpocock/skills 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76 skills/engineering/diagnosing-bugs
Pin: mattpocock/skills d1478fcb140db0b93c0c8df17bcfd311844749d0 skills/engineering/diagnosing-bugs
Reviewed: 5da0a4333732cf4228a9a8cdb3559d0032ae96ef 2026-12-04
Taken: the redact rule; phases 1 to 6 (build a feedback loop, reproduce and minimise, hypothesise, instrument, fix and regression test, cleanup) as the spine; scripts/hitl-loop.template.sh verbatim.
Changed: renamed to diagnose with a trigger-first description; item 0 (read the whole error and stack trace, check recent changes) added to the phase 1 constructions; phase 2b inserted between phases 2 and 3; the breaker inserted between phases 5 and 6; headings set in sentence case; the en dash in the hypothesis range and the multiplication glyph in the loop count written as words ("3 to 5", "100 times"); the "debugging superpower" aside dropped from the tighten-the-loop paragraph. On 2026-12-04 Lucy took from v1.3.2 (tag commit d1478fcb140db0b93c0c8df17bcfd311844749d0, change f3fc5632f401156837ee3872f14fe33ccf1024ea) Phase 5's forced-mutation check, reworded: the file is copied outside the source tree before the mutation, the comparison is named as `git diff --no-index <copy> <file>` and must show the changed lines (a bare `diff` is Compare-Object in PowerShell), "a pristine copy" became that copy, "trust it" became "trust the red", and the reason was added that an edit command can exit 0 and change nothing. Phase 6's checklist gained a line to restore forced mutations and delete the copies. Not taken from the range 6654f6b..v1.3.2: the CONTEXT.md to GLOSSARY.md rename (d80fa0f, v1.3.0), which would change domain-modeling and every skill that names CONTEXT.md.

## https://github.com/obra/superpowers, version 6.3.0, commit b36e0829c6d0140e93cfef2ca599b1b07d4a7797, path skills/systematic-debugging

Pin: obra/superpowers b36e0829c6d0140e93cfef2ca599b1b07d4a7797 skills/systematic-debugging
Pin: obra/superpowers 22f0b463e7a5e579904dd6211a520321035526f7 skills/systematic-debugging/SKILL.md
Reviewed: 22f0b463e7a5e579904dd6211a520321035526f7 2026-12-04
Taken: the root-cause principle as one sentence in the opening; pattern analysis as phase 2b; the multi-layer instrumentation example under phase 4; the breaker (three failed fixes put the architecture in question); the no-root-cause handling; the rationalization table trimmed to five rows; the reference files root-cause-tracing.md, condition-based-waiting.md, condition-based-waiting-example.ts, and defense-in-depth.md.
Changed: the single-hypothesis rule replaced by Matt's ranked hypotheses; the Iron Law, red flags, partner signals, quick reference, and the phase 4 implementation steps (with their references to the upstream tdd and verification skills) dropped in favour of Matt's phases 5 and 6; CREATION-LOG.md, test-academic.md, test-pressure-1.md to test-pressure-3.md, and find-polluter.sh dropped, with the polluter section of root-cause-tracing.md rewritten as prose that no longer names the script; reference file headings set in sentence case; arrow, check, and cross glyphs written as words; hyphens used as dashes replaced by punctuation. On 2026-12-04 Lucy took from v7.0.2 (commit 22f0b463e7a5e579904dd6211a520321035526f7, change #2375) the two replacement lines in the phase 4 multi-layer example, verbatim: layer 1 tests the variable with `[ -n "${IDENTITY:-}" ]` and layer 2 uses `printenv IDENTITY >/dev/null`, so with IDENTITY set the example prints SET and "IDENTITY in environment" and never the value, which the old `${IDENTITY:+SET}${IDENTITY:-UNSET}` and `env | grep IDENTITY` printed against the Redact section. tests/diagnose-example.test.mjs runs layers 1 and 2 with a sentinel IDENTITY and fails when the value is printed.

## Tier

model-invoked (tier 2): the model must apply it unasked when anything is broken, failing, or slow.
