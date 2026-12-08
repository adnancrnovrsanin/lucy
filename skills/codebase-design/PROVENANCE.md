# Provenance

Single source.

## https://github.com/mattpocock/skills, commit 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76, path skills/engineering/codebase-design

Pin: mattpocock/skills 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76 skills/engineering/codebase-design
Reviewed: 5da0a4333732cf4228a9a8cdb3559d0032ae96ef 2026-12-04
Taken: the whole SKILL.md body: the glossary (module, interface, implementation, depth, seam, adapter, leverage, locality), deep versus shallow, the principles, designing for testability, the relationships, the rejected framings, and the pointers to the two reference files; DEEPENING.md and DESIGN-IT-TWICE.md whole. The glossary terms leverage and locality stay: they are defined terms here.
Changed: the description, rewritten trigger-first; headings converted to sentence case (Codebase design, Design it twice, ports and adapters, mock); the en dash range for entry points in DESIGN-IT-TWICE.md written as "one to three entry points"; "ports & adapters" written as "ports and adapters"; agents/openai.yaml, regenerated. Seen in the upstream diff of 2026-12-04 and not taken: the CONTEXT.md to GLOSSARY.md rename (d80fa0f, merged at e484a80, v1.3.0), which changes the CONTEXT.md vocabulary line in DESIGN-IT-TWICE.md to GLOSSARY.md, and would change every Lucy skill that names CONTEXT.md. It is user-invoked: tdd, brainstorm, and explore read its SKILL.md by path instead of invoking it (ADR-0026).

## Tier

user-invoked (tier 3): a vocabulary that tdd, brainstorm, and explore read by path; the user can also invoke it. It left the model's listing on 2026-12-08 (ADR-0026): no gate names it and it is never a procedure.
