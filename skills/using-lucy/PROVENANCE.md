# Provenance

Authored for Lucy on 2026-09-02.

## Shapes borrowed

Pin: none (shape only)

No text copied. Two skills gave the constitution its shape.

- https://github.com/obra/superpowers, version 6.3.0, commit b36e0829c6d0140e93cfef2ca599b1b07d4a7797, path skills/using-superpowers: the bootstrap document. One short skill, injected by a SessionStart hook into every session and readable again by typing its name, carries the skills-first rule: check for an applicable skill before any response or action, invoke it through the Skill tool, and let process skills run before implementation skills. Lucy keeps that shape and drops the shouting, the red-flag table, and the announce line. The gates that superpowers spread across skill descriptions live here as one line each.
- https://github.com/mattpocock/skills, commit 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76, path skills/engineering/ask-matt: the map. A user-invoked router that names every flow and says which situation it fits. The constitution borrowed only the idea of a single place to look. Since the lucy skill retired (ADR-0026), its Flows section names the user-invoked flows to suggest and points at no map.

## https://github.com/mattpocock/skills, commit 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76, path skills/engineering/resolving-merge-conflicts

Pin: mattpocock/skills 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76 skills/engineering/resolving-merge-conflicts
Reviewed: 5da0a4333732cf4228a9a8cdb3559d0032ae96ef 2026-12-04
Taken: the conflict gate's procedure, by way of Lucy's resolve-conflicts skill (now deprecated/resolve-conflicts): read both sides' history and intent, resolve each hunk preserving both intents, follow the merge's goal where they conflict and note the trade-off, invent nothing new, run the project's checks, finish the operation, never abort.
Changed: 2026-12-07, the five numbered steps compressed into the one gate line, replacing "apply resolve-conflicts" (audit decision, ADR-0024); LICENSE added with the upstream notice. Upstream deleted the skill at daa01d8aa68ad5c61b68970ec2018d0ce9567be6 (2026-09-24), so later diffs have nothing to report for this section.

## Tier

user-invoked (tier 3): injected by the SessionStart hook; typed by the user only to reload.
