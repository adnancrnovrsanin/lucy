#!/usr/bin/env node
// SessionStart hook for Claude Code and Codex: prints one JSON object whose
// additionalContext is Lucy's constitution, followed by the <LUCY-STATE> block
// for the session's working directory when its .lucy/ area has open work.
// It fails open: a broken state block never costs the session its constitution.
// Ignores arguments (the dev-machine installer appends a marker argument).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { MISSING_MESSAGE, missing, readConstitution } from "./lib/constitution.mjs";

function sessionCwd() {
  try {
    const payload = JSON.parse(readFileSync(0, "utf8") || "{}");
    if (typeof payload.cwd === "string" && payload.cwd) return resolve(payload.cwd);
  } catch {
    // No payload or not JSON: fall back to the process directory.
  }
  return process.cwd();
}

async function state(root) {
  try {
    const { orientation } = await import("./lib/orientation.mjs");
    return orientation(root);
  } catch {
    return "";
  }
}

const constitution = readConstitution();
const block = await state(sessionCwd());
const context = [constitution ?? missing, block].filter(Boolean).join("\n\n");
const output = { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } };
if (constitution === null) output.systemMessage = MISSING_MESSAGE;
process.stdout.write(`${JSON.stringify(output)}\n`);
