#!/usr/bin/env node
// Prints how many sessions on this machine used each Lucy skill over the last
// 30 and 90 days, per host: Claude Code, OpenCode, Codex, and Antigravity.
// Every store is read, never written. A host whose store is missing shows as
// not found. Cowork keeps no transcripts on this machine, so it is not counted.
// Usage: node scripts/skill-usage.mjs

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readSkills } from "./lib/checks.mjs";
import { antigravityEvents, claudeEvents, codexEvents, openCodeEvents, tally } from "./lib/usage.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const HOME = homedir();
const WINDOWS = [30, 90];
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const CUTOFF = NOW - Math.max(...WINDOWS) * DAY;

if (process.argv.length > 2) {
  console.error("usage: node scripts/skill-usage.mjs");
  process.exit(2);
}

const shown = (path) => path.replace(HOME, "~").replace(/\\/g, "/");
const recent = (path) => statSync(path).mtimeMs >= CUTOFF;

function* files(dir, suffix) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path, suffix);
    else if (entry.name.endsWith(suffix)) yield path;
  }
}

// node:sqlite ships with Node 22.13 and later; an older Node leaves the
// SQLite stores unread rather than failing the whole report.
let sqlite = null;
try {
  sqlite = await import("node:sqlite");
} catch {
  sqlite = null;
}

function readClaude() {
  const dir = join(HOME, ".claude", "projects");
  if (!existsSync(dir)) return { status: `not found (${shown(dir)})`, events: [] };
  const seen = new Set();
  const events = [];
  let count = 0;
  for (const file of files(dir, ".jsonl")) {
    if (!recent(file)) continue;
    count++;
    events.push(...claudeEvents(readFileSync(file, "utf8").split("\n"), seen));
  }
  return { status: `${count} transcripts in ${shown(dir)}`, events };
}

function readOpenCode() {
  const data = process.env.XDG_DATA_HOME || join(HOME, ".local", "share");
  const path = join(data, "opencode", "opencode.db");
  if (!existsSync(path)) return { status: `not found (${shown(path)})`, events: [] };
  if (!sqlite) return { status: `not read: this Node has no node:sqlite (${shown(path)})`, events: [] };
  const db = new sqlite.DatabaseSync(path, { readOnly: true });
  try {
    const rows = db.prepare(
      "SELECT session_id, type, time_created, data FROM session_message WHERE time_created >= ? AND (type = 'user' OR (type = 'assistant' AND data LIKE '%\"name\":\"skill\"%'))",
    ).all(CUTOFF);
    const sessions = db.prepare("SELECT COUNT(DISTINCT session_id) AS n FROM session_message WHERE time_created >= ?").get(CUTOFF).n;
    return { status: `${sessions} sessions in ${shown(path)}`, events: openCodeEvents(rows) };
  } finally {
    db.close();
  }
}

function readCodex() {
  const dirs = ["sessions", "archived_sessions"].map((name) => join(HOME, ".codex", name)).filter(existsSync);
  if (!dirs.length) return { status: `not found (${shown(join(HOME, ".codex", "sessions"))})`, events: [] };
  const events = [];
  let count = 0;
  for (const dir of dirs) {
    for (const file of files(dir, ".jsonl")) {
      if (!recent(file)) continue;
      count++;
      events.push(...codexEvents(readFileSync(file, "utf8").split("\n")));
    }
  }
  return { status: `${count} sessions in ${shown(join(HOME, ".codex"))}`, events };
}

// Every Antigravity home keeps conversations/<id>.db: the agy CLI and the app
// under ~/.gemini, and T3 Code under ~/.t3/userdata/providers/antigravity/<hash>/.
function antigravityConversationDirs() {
  const dirs = [];
  const children = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(dir, e.name)) : []);
  for (const home of children(join(HOME, ".gemini"))) dirs.push(join(home, "conversations"));
  for (const hash of children(join(HOME, ".t3", "userdata", "providers", "antigravity"))) {
    for (const home of children(hash)) dirs.push(join(home, "conversations"));
  }
  return dirs.filter(existsSync);
}

function readAntigravity() {
  const dirs = antigravityConversationDirs();
  if (!dirs.length) return { status: `not found (${shown(join(HOME, ".gemini"))} or T3 Code homes)`, events: [] };
  if (!sqlite) return { status: "not read: this Node has no node:sqlite", events: [] };
  const events = [];
  let count = 0;
  let unread = 0;
  for (const dir of dirs) {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".db")) continue;
      const path = join(dir, name);
      const { mtimeMs } = statSync(path);
      if (mtimeMs < CUTOFF) continue;
      try {
        const db = new sqlite.DatabaseSync(path, { readOnly: true });
        try {
          const blobs = db.prepare("SELECT step_payload FROM steps").all().map((row) => row.step_payload);
          events.push(...antigravityEvents(join(dir, name), mtimeMs, blobs));
          count++;
        } finally {
          db.close();
        }
      } catch {
        unread++;
      }
    }
  }
  const skipped = unread ? `, ${unread} unreadable` : "";
  return { status: `${count} conversations in ${dirs.length} homes${skipped}`, events };
}

const HOSTS = [
  { label: "Claude Code", read: readClaude },
  { label: "OpenCode", read: readOpenCode },
  { label: "Codex", read: readCodex },
  { label: "Antigravity", read: readAntigravity },
];

const results = HOSTS.map((host) => {
  try {
    const { status, events } = host.read();
    return { ...host, status, counts: tally(events, { now: NOW, windows: WINDOWS }) };
  } catch (error) {
    return { ...host, status: `not read: ${error.message}`, counts: {} };
  }
});

const width = 14;
console.log(`Lucy skill use: sessions that used each skill, last ${WINDOWS.join(" / ")} days\n`);
for (const r of results) console.log(`  ${r.label.padEnd(12)} ${r.status}`);
console.log(`\n  ${"".padEnd(20)} ${results.map((r) => r.label.padEnd(width)).join("")}`);
const skills = readSkills(ROOT);
const total = (name) => results.reduce((sum, r) => sum + (r.counts[name]?.[WINDOWS.length - 1] ?? 0), 0);
for (const tier of [true, false]) {
  console.log(tier ? "model-invoked" : "user-invoked");
  const rows = skills.filter((s) => s.modelInvoked === tier).map((s) => s.name).sort((a, b) => total(b) - total(a) || a.localeCompare(b));
  for (const name of rows) {
    const cells = results.map((r) => (r.counts[name] ?? WINDOWS.map(() => 0)).join(" / ").padEnd(width));
    console.log(`  ${name.padEnd(20)} ${cells.join("")}`);
  }
}
const unused = skills.filter((s) => s.modelInvoked && total(s.name) === 0).map((s) => s.name);
console.log(`\nmodel-invoked skills no host used in ${Math.max(...WINDOWS)} days: ${unused.join(", ") || "none"}`);
console.log(`
What a session counts as on each host:
  Claude Code  a Skill call, a typed skill command, or a skill load in the transcript
  OpenCode     a skill tool call or a $skill typed in a message; each subagent is its own session
  Codex        a session whose log names a Lucy SKILL.md path; an upper bound
  Antigravity  a conversation whose steps name a Lucy SKILL.md path; an upper bound`);
