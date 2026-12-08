# Provenance

Merged skill.

## https://github.com/obra/superpowers, version 6.3.0, commit b36e0829c6d0140e93cfef2ca599b1b07d4a7797, path skills/test-driven-development

Pin: obra/superpowers b36e0829c6d0140e93cfef2ca599b1b07d4a7797 skills/test-driven-development
Reviewed: 22f0b463e7a5e579904dd6211a520321035526f7 2026-12-04
Taken: the overview, when to use, the loop (red, verify red, green, verify green, refactor, repeat) with its TypeScript examples, the good tests table, the when stuck table, the rationalizations table, the bug fix example, the final rule, and writing-good-tests.md as the base of the reference file.
Changed: glyphs and emoji replaced with words; the dot graph dropped, with one sentence of prose carrying its edges; the rationalizations table trimmed to six rows; the iron law, red flags, verification checklist and debugging integration sections dropped, their substance kept in the rationalizations table and the rule; "your human partner" replaced with "the user"; the writing-skills pointer in writing-good-tests.md replaced with a plain mention of writing-for-agents; em dashes removed; headings set in sentence case.

## https://github.com/mattpocock/skills, commit 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76, path skills/engineering/tdd

Pin: mattpocock/skills 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76 skills/engineering/tdd
Pin: mattpocock/skills d1478fcb140db0b93c0c8df17bcfd311844749d0 skills/engineering/tdd
Reviewed: 5da0a4333732cf4228a9a8cdb3559d0032ae96ef 2026-12-04
Taken: the CONTEXT.md sentence, the seams section with its codebase-design pointer, the three anti-patterns, the refactoring rule, tests.md and mocking.md.
Changed: tests.md and mocking.md merged into writing-good-tests.md as the sections "Examples of tests at seams" and "Mocking"; the tautological-test example from tests.md dropped because the reference file already states that rule under "Derive expectations independently"; the call-count red flag narrowed to internal collaborators so it agrees with "Make doubles specific"; arrows replaced with words; the code-review pointer in the refactoring rule replaced with the word "review"; "Don't mock" list renamed "Keep real". On 2026-12-04 Lucy took from v1.3.2 (tag commit d1478fcb140db0b93c0c8df17bcfd311844749d0, change 3f599139104dfceabc7754eeb91319802f85e042) the seam-note sentence on the ask line, verbatim. Not taken from the range 6654f6b..v1.3.2: the CONTEXT.md to GLOSSARY.md rename (d80fa0f, v1.3.0), which would change domain-modeling and every skill that names CONTEXT.md. The codebase-design pointer reads that skill's SKILL.md by path instead of invoking it, since codebase-design is user-invoked (ADR-0026).

## Tier

model-invoked (tier 2): the model must apply it unasked whenever it writes implementation code.
