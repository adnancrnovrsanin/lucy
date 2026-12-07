#!/usr/bin/env node
// PreToolUse guard for Claude Code, Codex, and Antigravity (ADR-0020, ADR-0023).
// Reads the hook payload on stdin, runs hooks/lib/guard.mjs on a Bash or
// PowerShell command, and prints one JSON object or nothing. It always exits 0:
// Claude Code turns exit 2 into a hard deny, and every failure must leave the
// command to the host's own flow.
//
// Mapping: Claude Code denies stage-lucy, asks on no-verify, and asks on the
// other five rules except in auto mode, where its own classifier decides them.
// Codex cannot ask from a hook, so every rule denies there. Antigravity maps like
// Claude Code without the auto-mode branch; hooks/antigravity.mjs calls respond()
// with --host=antigravity and translates the result. It never prints "allow".
// Usage: node hooks/guard.mjs [--host=claude-code|--host=codex|--host=antigravity]
// (the dev-machine installer appends a marker argument, which is ignored).

import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CODEX_SENTENCE = "Codex cannot ask from a hook, so Lucy blocks this here. Show the user the command and the safer form; if they want it, they run it themselves. Do not retry it in another form.";

function failed(error) {
  const message = String((error && error.message) || error).slice(0, 200);
  return { systemMessage: `Lucy guard failed (${message}); this command was not checked.` };
}

function hostOf(payload, argv, env) {
  const flag = argv.find((a) => a.startsWith("--host="));
  if (flag === "--host=codex" || flag === "--host=claude-code" || flag === "--host=antigravity") return flag.slice(7);
  if (typeof payload.turn_id === "string" && typeof payload.model === "string") return "codex";
  return env.PLUGIN_ROOT ? "codex" : "claude-code";
}

// Returns the object to print, or null for silence.
export function respond(payloadText, options) {
  const { argv = [], env = {}, classify, probe, platform = process.platform } = options;
  const { tempRoots = () => [], findProjectRoot = () => null } = options;
  let payload;
  try {
    payload = JSON.parse(payloadText);
  } catch {
    return null;
  }
  try {
    const command = payload && payload.tool_input && payload.tool_input.command;
    if (typeof command !== "string" || (payload.tool_name !== "Bash" && payload.tool_name !== "PowerShell")) return null;
    const host = hostOf(payload, argv, env);
    const cwd = typeof payload.cwd === "string" && payload.cwd ? payload.cwd : null;
    const dialect = host === "codex" ? (platform === "win32" ? "powershell" : "sh") : payload.tool_name === "PowerShell" ? "powershell" : "sh";
    const result = classify(
      { command, dialect, cwd, projectRoot: cwd && findProjectRoot(cwd), tempRoots: tempRoots(env, platform), platform: platform === "win32" ? "win32" : "posix" },
      probe,
    );
    let match = result.rule ? result : null;
    if (host === "claude-code" && payload.permission_mode === "auto") {
      // stage-lucy wins wherever it sits; otherwise any no-verify, even one beside a silent rule.
      const pool = result.matches || [result];
      match = pool.find((m) => m.rule === "stage-lucy") || pool.find((m) => m.rule === "no-verify") || null;
    }
    if (!match) return null;
    const deny = host === "codex" || match.rule === "stage-lucy";
    const reason = `Lucy guard (${match.rule}): ${match.reason} Safer: ${match.suggestion}${host === "codex" ? ` ${CODEX_SENTENCE}` : ""}`;
    return {
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: deny ? "deny" : "ask", permissionDecisionReason: reason },
    };
  } catch (error) {
    return failed(error);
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
  let output;
  try {
    let input = "";
    try {
      input = readFileSync(0, "utf8");
    } catch {
      // No stdin: silent.
    }
    const { classify } = await import("./lib/guard.mjs");
    const { defaultProbe, findProjectRoot, tempRoots } = await import("./lib/guard-probe.mjs");
    output = respond(input, { argv: process.argv.slice(2), env: process.env, classify, probe: defaultProbe, tempRoots, findProjectRoot });
  } catch (error) {
    output = failed(error);
  }
  if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  process.exitCode = 0;
}
