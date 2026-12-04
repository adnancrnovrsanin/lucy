# Provenance

Single source.

## https://github.com/obra/superpowers, version 6.3.0, commit b36e0829c6d0140e93cfef2ca599b1b07d4a7797, path skills/finishing-a-development-branch/SKILL.md

Pin: obra/superpowers b36e0829c6d0140e93cfef2ca599b1b07d4a7797 skills/finishing-a-development-branch/SKILL.md
Reviewed: 22f0b463e7a5e579904dd6211a520321035526f7 2026-12-04
Taken: the whole skill: Step 1 test verification, Step 2 environment detection, Step 3 base branch, Step 4 the two menus, Step 5 the three options plus the explicit discard path, Step 6 worktree cleanup with the refused-removal handling, the quick reference table, and the common rationalizations table.
Changed: renamed to finish; description rewritten trigger-first; the "Announce at start" line removed; two steps inserted between Step 1 and Step 2 without renumbering, "Step 1b: Prove the ledgers" (call the Skill tool with "unlazy" and require ALL MET from `--reverify` before the menu) and "Step 1c: Count unpromoted artifacts" (count .lucy/specs/, .lucy/notes/, .lucy/ideas/ and add one preamble line pointing the user at /promote); Step 1 now continues to Step 1b instead of Step 2, and the core principle line lists the two new steps; "Superpowers created this worktree" became "Lucy created this worktree"; "your human partner" became "the user"; em dashes rewritten as periods, commas, or colons; headings set in sentence case. On 2026-12-01 (ADR-0018) "Step 3b: Check test integrity" was inserted between Step 3 and Step 4 without renumbering: it runs the unlazy skill's scripts/test-integrity.mjs against the confirmed base branch, or against `origin/<base-branch>` when no local base branch exists or the local one is behind it, lists errors and warnings above the menu under `Test integrity findings (judge before integrating):` or one `Test integrity not checked: <reason>` line, and removes no option; the core principle line lists the step, and the rationalizations table gained the row "The skip was temporary, no need to mention it". On 2026-12-04 (ADR-0020) Step 6 gained three sentences on the guard for option 3; the last tells the agent to hand the user the command where nobody can answer the guard's prompt (dontAsk mode, headless runs).

## Tier

model-invoked (tier 2): called mid-flow by execute at the end; typed by the user as /finish.
