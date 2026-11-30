#!/usr/bin/env node
// Prints how often each Lucy skill was used in Claude Code sessions on this
// machine: Skill tool calls the model made and skill commands the user typed,
// over the last 30 and 90 days. Reads ~/.claude/projects/**/*.jsonl, read-only.
// Usage: node scripts/skill-usage.mjs [--projects DIR]

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readSkills } from "./lib/checks.mjs";
import { countUsage } from "./lib/usage.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const WINDOWS = [30, 90];
const DAY = 24 * 60 * 60 * 1000;

const flag = process.argv.indexOf("--projects");
if (flag >= 0 && !process.argv[flag + 1]) {
  console.error("usage: node scripts/skill-usage.mjs [--projects DIR]");
  process.exit(2);
}
const projects = flag >= 0 ? resolve(process.argv[flag + 1]) : join(homedir(), ".claude", "projects");
if (!existsSync(projects)) {
  console.error(`no transcripts at ${projects}`);
  process.exit(2);
}

function* transcripts(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* transcripts(path);
    else if (entry.name.endsWith(".jsonl")) yield path;
  }
}

const now = Date.now();
const lines = [];
for (const file of transcripts(projects)) {
  if (now - statSync(file).mtimeMs > Math.max(...WINDOWS) * DAY) continue;
  lines.push(...readFileSync(file, "utf8").split("\n"));
}
const counts = countUsage(lines, { now, windows: WINDOWS });

const skills = readSkills(ROOT);
const zero = { model: WINDOWS.map(() => 0), typed: WINDOWS.map(() => 0) };
console.log(`Lucy skill use in Claude Code, last ${WINDOWS.join(" and ")} days (model calls / typed)\n`);
for (const tier of [true, false]) {
  console.log(tier ? "model-invoked" : "user-invoked");
  const rows = skills.filter((s) => s.modelInvoked === tier).map((s) => ({ name: s.name, ...(counts[s.name] ?? zero) }));
  rows.sort((a, b) => b.model[1] + b.typed[1] - (a.model[1] + a.typed[1]));
  for (const row of rows) {
    const cells = WINDOWS.map((days, i) => `${days}d ${String(row.model[i]).padStart(3)} / ${String(row.typed[i]).padEnd(3)}`);
    console.log(`  ${row.name.padEnd(20)} ${cells.join("   ")}`);
  }
}
const unused = skills.filter((s) => s.modelInvoked && !counts[s.name]).map((s) => s.name);
console.log(`\nmodel-invoked skills with no use in ${Math.max(...WINDOWS)} days: ${unused.join(", ") || "none"}`);
