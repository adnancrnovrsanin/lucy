// The <LUCY-STATE> block the SessionStart hook adds after the constitution:
// what is open in this project's .lucy/ working area. It only reads files,
// never runs a gate's CHECK, and is empty when there is nothing to report.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import {
  gateState, legacyFiles, listScopes, parseGates, scopeFiles,
} from "../../skills/unlazy/scripts/lib/gates.mjs";

const MAX_IDS = 5;
const MAX_LEDGERS = 3;
const DAY = 24 * 60 * 60 * 1000;
const RUN_DAYS = 7;
const HANDOFF_DAYS = 14;
const LAST_LINE_CHARS = 120;

const display = (root, file) => relative(root, file).split(sep).join("/");

function gateLines(root) {
  const files = [...legacyFiles(root), ...listScopes(root).flatMap((scope) => scopeFiles(root, scope))];
  const lines = [];
  for (const file of files) {
    let doc;
    try {
      doc = parseGates(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    if (doc.errors.length) {
      lines.push(`${display(root, file)}: the ledger does not parse`);
      continue;
    }
    // Every state but met and abandoned is unmet, stale-unmet included, the
    // same test the Stop hook applies.
    const unmet = doc.gates.filter((gate) => !["met", "abandoned"].includes(gateState(gate, doc.abandoned)));
    if (!unmet.length) continue;
    const ids = unmet.slice(0, MAX_IDS).map((gate) => gate.id).join(", ");
    const more = unmet.length > MAX_IDS ? `, +${unmet.length - MAX_IDS} more` : "";
    lines.push(`${display(root, file)}: ${unmet.length} of ${doc.gates.length} gates unmet (${ids}${more})`);
  }
  return lines;
}

function latestRun(root, now) {
  const runs = join(root, ".lucy", "runs");
  let latest = null;
  for (const name of existsSync(runs) ? readdirSync(runs) : []) {
    const file = join(runs, name, "progress.md");
    if (!existsSync(file)) continue;
    const { mtimeMs } = statSync(file);
    if (now - mtimeMs > RUN_DAYS * DAY) continue;
    if (!latest || mtimeMs > latest.mtimeMs) latest = { file, mtimeMs };
  }
  if (!latest) return [];
  const lines = readFileSync(latest.file, "utf8").split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return [];
  const complete = lines.filter((line) => /^Task \d+: complete\b/.test(line)).length;
  const last = lines[lines.length - 1].slice(0, LAST_LINE_CHARS);
  return [`${display(root, latest.file)}: ${complete} tasks complete, last line "${last}"`];
}

function handoff(root, now) {
  const file = join(root, ".lucy", "handoffs", "latest.md");
  if (!existsSync(file)) return [];
  const { mtimeMs } = statSync(file);
  if (now - mtimeMs > HANDOFF_DAYS * DAY) return [];
  const date = new Date(mtimeMs).toISOString().slice(0, 10);
  return [`${display(root, file)} from ${date}: read it before starting`];
}

// Each source is read on its own, so one odd entry under .lucy/ (an empty or
// unreadable file, a file where a directory belongs) drops only its own line.
function safely(read) {
  try {
    return read();
  } catch {
    return [];
  }
}

export function orientation(root, options = {}) {
  const now = options.now ?? Date.now();
  const ledgers = safely(() => gateLines(root));
  const shown = ledgers.slice(0, MAX_LEDGERS);
  if (ledgers.length > MAX_LEDGERS) {
    shown.push(`+${ledgers.length - MAX_LEDGERS} more ledgers with unmet gates under .lucy/gates/`);
  }
  const lines = [...shown, ...safely(() => latestRun(root, now)), ...safely(() => handoff(root, now))];
  if (!lines.length) return "";
  return ["<LUCY-STATE>", ...lines.map((line) => `- ${line}`), "</LUCY-STATE>"].join("\n");
}
