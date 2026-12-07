# 0024: idea folds into brainstorm, resolve-conflicts into the constitution

Date: 2026-12-07
Status: accepted; amends ADR-0003 (tier 2 holds 15 of its 16 slots) and ADR-0004 (two modes remain)

## Context

The component audit of 2026-12-07 counted real use on every host Adnan runs: Claude Code transcripts, OpenCode's session_message table, Codex session logs, and .lucy/ in 11 projects.

- idea, the mode for sharpening an idea before a repository exists, had no load on any host and no .lucy/ideas/ in any project. Its interview is grilling, the same one brainstorm runs, and brainstorm already classifies a request before it asks anything.
- resolve-conflicts had no Claude Code load, one in OpenCode, and eight in Codex, most likely trigger-eval runs. Its body is a 162-word, five-step procedure that fits in one gate line, while it held a listing slot, two trigger cases, and four files.
- grilling's prose round, which numbers the whole frontier, conflicted with how Adnan wants questions asked: through the host's ask tool, at most four a round, recommendation first.

## Decision

- idea becomes brainstorm's fourth path, Idea: restate the idea and the decision to reach, grilling rounds, a throwaway prototype when a question needs a runnable answer, and an idea brief the user accepts. The workspace stays opt-in at .lucy/ideas/<slug>/. The path stands apart from the other three: a brief that leads to building is a new request, classified again. The skill moves to deprecated/idea, and its mode line leaves the constitution and the lucy map, so explore and teach are the two modes.
- resolve-conflicts becomes the constitution's conflict gate, stated as the rule itself: read both sides' history and intent, keep both intents per hunk, follow the merge's goal and name the trade-off where they conflict, add no new behaviour, run the checks, finish, never abort. The skill moves to deprecated/resolve-conflicts. Its text came from mattpocock/skills, so skills/using-lucy gains that LICENSE and a provenance section. Tier 2 drops to 15 skills under the ceiling of 16. Its two trigger cases go, and worktree's near-miss, whose neighbour was resolve-conflicts, now uses a finish request.
- grilling asks each round through the host's ask tool when it has one: at most four questions, the ones that unblock the most, with the recommended option first; the prose format stays for hosts without such a tool. Its description is unchanged.

## Consequences

- One listing slot is free, and every session's listing is one entry shorter.
- The conflict procedure is always in context instead of loading on demand. It costs about 60 words in every session in place of a gate line that named a skill.
- A model that relied on loading resolve-conflicts now has only the gate. The trigger suite no longer measures conflict handling; a merge that goes wrong shows up in use, not in the suite.
- The constitution changed, so the trigger suite ran on all four hosts and baseline.md records the comparison.
