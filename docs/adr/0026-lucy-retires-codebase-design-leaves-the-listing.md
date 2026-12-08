# 0026: the lucy skill retires, codebase-design leaves the listing, unslop gets a trigger

Date: 2026-12-08
Status: accepted; amends ADR-0003 (tier 2 holds 14 of its 16 slots)

## Context

The component audit of 2026-12-07 measured real use on every host Adnan runs, and Adnan approved these three verdicts on 2026-12-07 and this design on 2026-12-08.

- lucy, the user-invoked map of flows and modes, was typed 0 times in Claude Code and OpenCode, while using-lucy was typed 20 and 22 times. Its map repeated the constitution's last section and the README. The constitution's "Where to look" section pointed the model at it, and the model cannot load a user-invoked skill.
- codebase-design had 0 Claude Code loads and 1 in OpenCode. It is a vocabulary that tdd, brainstorm, and explore consult, never a procedure, and no gate names it, yet it held a listing slot and two trigger cases.
- unslop's description, "Cut AI tells from any writing. Must always apply.", names no situation the model can recognize. It is the only Lucy skill that fired on plain questions in the trigger baseline, and Codex loaded it 164 times.

## Decision

- lucy moves to deprecated/. The main flow becomes a README section. PHASE-BOUNDARIES.md, the ordered choice at a session boundary, moves to skills/handoff/, whose SKILL.md points to it. The constitution's "Where to look" section becomes "Flows": one line naming the user-invoked flows the model may suggest, with no map to point at.
- codebase-design becomes user-invoked. tdd, brainstorm (SKILL.md and spec-template.md), and explore read `codebase-design/SKILL.md` in the skills directory by path instead of invoking it, which the rule against invoking a user-invoked skill would forbid. Its two trigger cases go, and domain-modeling-near-miss keeps its prompt as a silent-only case.
- unslop's description becomes a trigger: writing or editing prose a person will read, with docs, READMEs, release notes, PR descriptions, commit messages, emails, and posts as the cases. The body stays verbatim.
- scripts/list-skills.sh goes: nothing called it, and `ls skills drafts deprecated` answers the same question.

## Consequences

- Tier 2 holds 14 skills, two under the ceiling of 16. The model-invoked descriptions shrink by codebase-design's and grow by unslop's longer one.
- A host that loads a skill only through its own mechanism still reaches codebase-design: the pointer names a file, which every host can read, and the user can still invoke it.
- The trigger suite loses codebase-design's two cases and runs 31. unslop's own two cases stay; its fires case is a release-note rewrite, which the new trigger names.
- The constitution still names every flow, so the model can suggest promote or handoff without a skill that lists them.
