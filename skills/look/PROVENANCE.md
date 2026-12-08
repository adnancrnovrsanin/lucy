# Provenance

Authored for Lucy on 2026-12-08 (ADR-0027), from the approved look spec. No upstream: the skill text, the checker (scripts/look-check.mjs), the helper (scripts/look.mjs), lib/, the references, the templates, the tests, and the fixture app were written for Lucy. The helper loads Playwright (Apache-2.0) at run time, from the project or the pinned npx package; no Playwright code is shipped here. look-compare (scripts/look-compare.mjs and lib/compare, rubric, pixels, judge, judges/, npx) is also authored for Lucy (ADR-0028). It loads pngjs 7.0.0 (MIT) and pixelmatch 8.0.0 (ISC) at run time from the npx cache and ships no code from either.

## Tier

model-invoked (tier 2): the constitution's gate line must reach it unasked before a user-visible change is called complete, and inspect calls it mid-flow to verify its [browser] checklist items (ADR-0027).
