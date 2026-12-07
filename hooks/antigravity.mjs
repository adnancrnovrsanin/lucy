#!/usr/bin/env node
// Antigravity hook translator (ADR-0023): the only module that knows
// Antigravity's hook contract. hooks.json at the repo root runs it with the
// event name; it reads Antigravity's payload on stdin and prints Antigravity's
// response or nothing. Behind it sit Lucy's own hooks, unchanged:
//
// SessionStart  hooks/session-start.mjs, as a child with the payload's cwd. Its
//               additionalContext becomes one injected system message; its
//               missing-constitution systemMessage becomes a second one that
//               only the user sees (metadata.user_markdown, empty model text).
// PreToolUse    respond() from hooks/guard.mjs, in process, for run_command
//               with --host=antigravity. ask and deny pass through; nothing
//               else prints, and "allow" never does, since Antigravity's allow
//               would skip its own permission prompt.
// Stop          skills/unlazy/scripts/stop-hook.mjs, as a child, only when the
//               turn ended normally (NO_TOOL_CALL). Its block becomes continue;
//               the stop hook's own six-block release bounds the loop.
//
// Antigravity runs hooks from the plugin directory, which is this checkout, so
// a payload without a cwd must never fall back to the process directory: that
// would read this repo's own .lucy/. Every failure prints nothing, writes the
// error to stderr, and exits 0, which Antigravity treats as default behavior.
// Usage: node hooks/antigravity.mjs <SessionStart|PreToolUse|Stop>

import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const SESSION_START = fileURLToPath(new URL("./session-start.mjs", import.meta.url));
const STOP_HOOK = fileURLToPath(new URL("../skills/unlazy/scripts/stop-hook.mjs", import.meta.url));
// hooks.json gives each handler 10 seconds; a child gets less so the translator
// can still fail open before Antigravity kills it.
const CHILD_TIMEOUT_MS = 8000;

function sessionCwd(payload) {
  if (typeof payload.cwd === "string" && isAbsolute(payload.cwd)) return payload.cwd;
  const first = Array.isArray(payload.workspacePaths) ? payload.workspacePaths[0] : null;
  return typeof first === "string" && isAbsolute(first) ? first : null;
}

// Runs one of Lucy's hooks with a Claude-shaped payload and returns its JSON
// output, or null when it printed nothing.
function child(script, input, cwd) {
  const run = spawnSync(process.execPath, [script], {
    cwd,
    input: JSON.stringify(input),
    encoding: "utf8",
    timeout: CHILD_TIMEOUT_MS,
    windowsHide: true,
  });
  if (run.error) throw run.error;
  if (run.stderr) process.stderr.write(run.stderr);
  const text = run.stdout.trim();
  return text ? JSON.parse(text) : null;
}

function sessionStart(payload) {
  const cwd = sessionCwd(payload);
  // With no cwd, session-start.mjs falls back to its process directory, so that
  // directory is the temp directory rather than this checkout.
  const output = child(SESSION_START, cwd ? { cwd } : {}, cwd ?? tmpdir());
  const steps = [];
  const context = output?.hookSpecificOutput?.additionalContext;
  if (typeof context === "string" && context) steps.push({ systemMessage: { systemMessage: context } });
  if (typeof output?.systemMessage === "string" && output.systemMessage) {
    steps.push({ systemMessage: { systemMessage: "", metadata: { user_markdown: output.systemMessage } } });
  }
  return steps.length ? { injectSteps: steps } : null;
}

async function preToolUse(payload, platform) {
  const call = payload.toolCall;
  const command = call?.args?.CommandLine;
  if (call?.name !== "run_command" || typeof command !== "string") return null;
  const { respond } = await import("./guard.mjs");
  const { classify } = await import("./lib/guard.mjs");
  const { defaultProbe, findProjectRoot, tempRoots } = await import("./lib/guard-probe.mjs");
  const guardPayload = {
    cwd: sessionCwd(payload),
    hook_event_name: "PreToolUse",
    tool_name: platform === "win32" ? "PowerShell" : "Bash",
    tool_input: { command },
  };
  const output = respond(JSON.stringify(guardPayload), {
    argv: ["--host=antigravity"], env: process.env, classify, probe: defaultProbe, tempRoots, findProjectRoot, platform,
  });
  const result = output?.hookSpecificOutput;
  if (!result) {
    // The guard's own failure object: PreToolUse has no message channel without
    // a decision, so it goes to stderr and the command keeps its normal flow.
    if (output?.systemMessage) process.stderr.write(`${output.systemMessage}\n`);
    return null;
  }
  if (result.permissionDecision !== "ask" && result.permissionDecision !== "deny") return null;
  return { decision: result.permissionDecision, reason: result.permissionDecisionReason };
}

function stop(payload) {
  if (payload.terminationReason !== "NO_TOOL_CALL") return null;
  const cwd = sessionCwd(payload);
  if (!cwd) return null;
  const input = { cwd };
  if (typeof payload.conversationId === "string" && payload.conversationId) input.session_id = payload.conversationId;
  const output = child(STOP_HOOK, input, cwd);
  if (output?.decision === "block" && typeof output.reason === "string") return { decision: "continue", reason: output.reason };
  if (typeof output?.systemMessage === "string") process.stderr.write(`${output.systemMessage}\n`);
  return null;
}

// Returns the object to print, or null for silence. Throws nothing.
export async function translate(event, payloadText, { platform = process.platform } = {}) {
  try {
    const payload = JSON.parse(payloadText);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    if (event === "SessionStart") return sessionStart(payload);
    if (event === "PreToolUse") return await preToolUse(payload, platform);
    if (event === "Stop") return stop(payload);
    return null;
  } catch (error) {
    process.stderr.write(`Lucy antigravity hook (${event}) failed: ${String((error && error.message) || error).slice(0, 300)}\n`);
    return null;
  }
}

function isMain() {
  try {
    const self = realpathSync(fileURLToPath(import.meta.url));
    const invoked = realpathSync(process.argv[1] || "");
    return process.platform === "win32" ? self.toLowerCase() === invoked.toLowerCase() : self === invoked;
  } catch {
    return false;
  }
}

if (isMain()) {
  let input = "";
  try {
    input = readFileSync(0, "utf8");
  } catch {
    // No stdin: the payload stays empty and translate prints nothing.
  }
  const output = await translate(process.argv[2], input);
  if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  process.exitCode = 0;
}
