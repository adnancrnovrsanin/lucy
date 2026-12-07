# 0015: Hooks are Node scripts, fail open, and report open work at session start

Date: 2026-11-30
Status: accepted; amended by ADR-0020 (guard hook) and ADR-0023 (Antigravity)

## Context

The SessionStart hook was a bash script that escaped JSON by hand, running on a Windows dev machine. ADR-0003 already noted that when it fails, no constitution loads and nothing says so. Claude Code and Codex share hooks/hooks.json (ADR-0007), and OpenCode injects the constitution through a context hook in .opencode-plugin (ADR-0012), which kept its own copy of the loading code.

The 2026 harness research (Anthropic's long-running agent harness, the SessionStart compact recipe in the Claude Code hooks guide) points the same way: a session should start by reading the state of the work, and the harness, not prose, should hand it over. Lucy's state lives in .lucy/: gate ledgers under .lucy/gates/, execute ledgers under .lucy/runs/<plan>/progress.md, and handoffs under .lucy/handoffs/.

## Decision

- Every Lucy hook is a Node script with no dependencies, run as `node "<plugin root>/hooks/<name>.mjs"`. No hook needs bash.
- Events in use:

  | Host | Event | Script | On its own error |
  |---|---|---|---|
  | Claude Code, Codex | SessionStart (startup, resume, clear, compact) | hooks/session-start.mjs | fail open |
  | Claude Code, Codex | Stop | skills/unlazy/scripts/stop-hook.mjs | fail open; blocks only on unmet gates |
  | OpenCode | session context | .opencode-plugin/index.js | fail open |
  | Claude Code | PreToolUse (Bash, PowerShell; Monitor commands arrive as Bash) | hooks/guard.mjs | fail open; a systemMessage names the failure |
  | Codex (not shipped: probe 2 measured about 1.3 s per guarded call, ADR-0020) | PreToolUse (Bash) | hooks/guard.mjs | fail open; a systemMessage names the failure; denies where Claude Code asks |
  | OpenCode | permission evaluate (action shell) | .opencode-plugin/index.js with hooks/lib/guard.mjs | fail open (catches its own errors; one line in the server log) |
  | Antigravity | SessionStart | hooks/antigravity.mjs, which runs hooks/session-start.mjs | fail open; a missing constitution is a message only the user sees |
  | Antigravity | PreToolUse (run_command) | hooks/antigravity.mjs, which calls the guard's respond() | fail open; prints nothing, the error goes to stderr; never prints allow |
  | Antigravity | Stop (only when the turn ended with NO_TOOL_CALL) | hooks/antigravity.mjs, which runs skills/unlazy/scripts/stop-hook.mjs | fail open; continues only on unmet gates |

  A new hook adds a row here.
- session-start.mjs prints the constitution and, when there is open work, a `<LUCY-STATE>` block for the session's cwd. A missing constitution is reported in additionalContext and in systemMessage, so the user sees it too.
- The state block (hooks/lib/orientation.mjs) only reads files and never runs a gate's CHECK. It lists ledgers with unmet gates (at most 3 ledgers, 5 gate ids each), the execute run whose progress.md changed in the last 7 days, and .lucy/handoffs/latest.md when it is at most 14 days old. It is empty when none applies. Each of the three sources is read on its own, so an odd entry under .lucy/ drops only its own line.
- hooks/lib/constitution.mjs holds the constitution loader. session-start.mjs and the OpenCode plugin both import it, and the OpenCode plugin adds the same state block as a second system part, for the project directory in `ctx.location`.

## Consequences

- The constitution survives any failure in the state code, and a missing constitution is no longer silent.
- Node 16 or newer is now required for the constitution itself, not only for unlazy as ADR-0006 recorded. On a machine without Node the SessionStart command fails and no constitution loads; the hook cannot report that itself.
- The SessionStart matcher already includes compact, so the state block returns after compaction as well.
- Changing a hook command changes its hash, so Codex asks to trust Lucy's hooks again through /hooks.
- OpenCode builds the state block on every model request. It is a handful of small file reads; a session sees new gate results without a restart.
- The dev machine's settings point at the hook through scripts/install-dev-hooks.mjs, which must be re-run after a hook path changes (AGENTS.md).
- The guard (ADR-0020) runs on every shell call: about 117 ms median per call on Claude Code in shell form through Git Bash, in process on OpenCode, and not at all on Codex. With both Claude Code installs it runs twice in parallel, for about one hook's wall time, with the same answer.
