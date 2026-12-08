# Provenance

Merged skill.

## https://github.com/obra/superpowers, version 6.3.0, commit b36e0829c6d0140e93cfef2ca599b1b07d4a7797, path skills/brainstorming

Pin: obra/superpowers b36e0829c6d0140e93cfef2ca599b1b07d4a7797 skills/brainstorming
Reviewed: 22f0b463e7a5e579904dd6211a520321035526f7 2026-12-04
Taken: the overview and the hard gate; the three paths with the one-way upgrade rule; the "too simple to need approval" anti-pattern and five rows of the red flags table; the per-path checklists; exploring approaches; presenting the design; working in existing codebases; after the design, with the spec self-review and the user review gate.
Changed: the interview replaced by grilling and domain-modeling through the Skill tool, which removes the one-question-per-message rule and the bullets on question form; the visual companion section, visual-companion.md, spec-document-reviewer-prompt.md, and scripts/ dropped; the dot process graph, the terminal-states paragraph, and the elements-of-style pointer dropped; the design-for-isolation bullets replaced by a pointer to codebase-design; the spec path moved from docs/superpowers/specs/ to .lucy/specs/, with no commit of the spec, a git check-ignore step from ADR-0005, and promotion by /promote after finish; the handoff to writing-plans became "tell the user to run /plan"; "your human partner" became "the user"; em dashes, curly quotes, Title Case headings, and the HARD-GATE tags rewritten as plain prose. 2026-12-07: a fourth path, Idea, with its checklist and workspace paragraph, taken from Lucy's retired idea skill (now deprecated/idea); the red flags table gained one row for it; the interview paragraph leaves the round's form to grilling (audit decision, ADR-0024). The codebase-design pointer, here and in spec-template.md, reads that skill's SKILL.md by path instead of invoking it (ADR-0026).

## https://github.com/mattpocock/skills, commit 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76, paths skills/productivity/grill-me, skills/engineering/grill-with-docs, skills/engineering/to-spec

Pin: mattpocock/skills 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76 skills/productivity/grill-me skills/engineering/grill-with-docs skills/engineering/to-spec
Reviewed: 5da0a4333732cf4228a9a8cdb3559d0032ae96ef 2026-12-04
Taken: the interview through grilling (grill-me) and through grilling plus domain-modeling (grill-with-docs); the spec sections from to-spec: problem statement, solution, user stories, implementation decisions with the no-paths-no-code rule and its prototype exception, testing decisions, out of scope.
Changed: merged into spec-template.md together with superpowers' coverage list (architecture, components, data flow, error handling, testing) as an architecture section; "Further notes" became "Open questions" with the rule that it is empty before approval; a title, date, and status header added; the issue tracker publishing, the triage label, the setup pointer, and the no-interview rule dropped, since brainstorm interviews. On 2026-12-04 spec-template.md's testing decisions line gained what each seam catches and misses, to match tdd's ask line.

## Lucy's idea skill, authored 2026-09-02, retired into this skill 2026-12-07

Pin: none (shape only)
Taken: the Idea path's checklist (restate the idea and the decision, grilling rounds, a throwaway prototype for a runnable question, the idea brief) and its workspace paragraph. The idea skill took no text from upstream; its shapes came from mattpocock/skills 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76: grill-me (the stateless interview), prototype (the throwaway rules), and loop-me with writing-fragments (the append-only NOTES.md workspace). deprecated/idea/PROVENANCE.md records them in full.
Changed: "Run" became the Idea checklist; the mode framing and its constitution line dropped; "a brief to carry into brainstorm" became "into a later brainstorm".

## Tier

user-invoked (tier 3): typed by the user; the constitution suggests it when a build request has no approved design.
