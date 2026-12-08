# Provenance

Single source.

## https://github.com/mattpocock/skills, commit 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76, path skills/productivity/handoff and skills/in-progress/claude-handoff

Pin: mattpocock/skills 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76 skills/productivity/handoff skills/in-progress/claude-handoff
Reviewed: 5da0a4333732cf4228a9a8cdb3559d0032ae96ef 2026-12-04
Taken: the content rules shared by both SKILL.md files (a "suggested skills" section, reference specs, plans, commits, and diffs by path or URL instead of repeating them, redact secrets and personal data, treat the argument as the next session's focus) and the background-agent launch from claude-handoff (`claude --bg --name "<name>" "<prompt>"`, run from the current directory, managed with `claude agents`).
Changed: rewritten as one skill with a spawn question at the end instead of two skills; the document is saved to .lucy/handoffs/<YYYY-MM-DD>-<slug>.md and copied to .lucy/handoffs/latest.md inside a repository, with the OS temporary directory kept only for use outside a repository; the required contents of the document are listed explicitly; writing-for-agents is called first; the spawn command runs only when `claude --help` lists `--bg`, and otherwise the skill prints the command for a new session; the description and argument-hint were rewritten; agents/openai.yaml regenerated with the policy block; LICENSE and this file added.

## https://github.com/mattpocock/skills, commit 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76, path skills/engineering/ask-matt/PHASE-BOUNDARIES.md

Pin: mattpocock/skills 6654f6b60cd9d5be8b54c6fafe44346dabeb3b76 skills/engineering/ask-matt/PHASE-BOUNDARIES.md
Reviewed: 5da0a4333732cf4228a9a8cdb3559d0032ae96ef 2026-12-04
Taken: the ordered decision tree (the five options table, the five questions asked in order with the reasoning behind each, the primary and secondary sources table, the judgement-call closing).
Changed: flow names (the "grilling to implementation" example became brainstorm to plan, and the phase examples name the brainstorm); arrows written as words; the smart zone term defined inline next to its link; bold removed from words that carried stress only; connector colons split into sentences. It came here from the retired lucy skill (ADR-0026), and SKILL.md points to it at the session boundary.

## Tier

user-invoked (tier 3): typed by the user at a session boundary.
