# Provenance

Single source.

## https://github.com/mattpocock/skills, commit 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76, path skills/engineering/resolving-merge-conflicts

Pin: mattpocock/skills 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76 skills/engineering/resolving-merge-conflicts
Reviewed: 5da0a4333732cf4228a9a8cdb3559d0032ae96ef 2026-12-04
Taken: the whole five-step procedure (see the state, find the primary sources, resolve each hunk, run the project's checks, finish the merge or rebase).
Changed: renamed from resolving-merge-conflicts to resolve-conflicts; description rewritten trigger-first; sentences rephrased in the unslop pass (active voice, instructions instead of prohibitions); agents/openai.yaml regenerated; LICENSE and this file added. Seen in the upstream diff of 2026-12-04: upstream deleted skills/engineering/resolving-merge-conflicts at daa01d8aa68ad5c61b68970ec2018d0ce9567be6 (2026-09-24, "Remove resolving-merge-conflicts"), so this skill has no upstream after that commit. Lucy keeps it, and since the Reviewed line is past the deletion, later diffs have nothing to report for this section.

## Tier

model-invoked (tier 2): conflicts arise inside rebases and merges the agent runs; it must handle them unasked.

## Retired

2026-12-07: folded into the constitution as the conflict gate (audit decision, ADR-0024). This directory keeps the skill as it last shipped.
