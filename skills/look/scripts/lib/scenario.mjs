// Parses a look scenario: `## S<n>: <title>` steps, `- S<n>.E<m>: <text>`
// expectations with an optional `(inspect <id>, fix by <pointer>)` suffix, and
// `Signal:` lines declaring hard signals the step expects.

import { createHash } from "node:crypto";

const STEP = /^##\s+(S\d+):\s*(.+?)\s*$/;
const EXPECTATION = /^\s*[-*]\s+(S\d+)\.(E\d+):\s*(.+?)\s*$/;
const SOURCE = /^(.*?)\s*\(inspect\s+([^,()]+?),\s*fix by\s+([^()]+?)\)$/;
const SIGNAL = /^\s*(?:[-*]\s+)?Signal:\s*(\S+)\s+(.+?)\s*$/;

export function parseScenario(text) {
  const steps = [];
  let current = null;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((line, index) => {
    const where = `line ${index + 1}`;
    const step = line.match(STEP);
    if (step) {
      if (steps.some((s) => s.id === step[1])) throw new Error(`scenario ${where}: duplicate step ${step[1]}`);
      current = { id: step[1], title: step[2], expectations: [], signals: [] };
      steps.push(current);
      return;
    }
    const expectation = line.match(EXPECTATION);
    if (expectation) {
      const [, stepId, eId, body] = expectation;
      const id = `${stepId}.${eId}`;
      if (!current) throw new Error(`scenario ${where}: ${id} comes before any step`);
      if (stepId !== current.id) throw new Error(`scenario ${where}: ${id} is under ${current.id}`);
      if (current.expectations.some((e) => e.id === id)) throw new Error(`scenario ${where}: duplicate expectation ${id}`);
      const source = body.match(SOURCE);
      current.expectations.push(
        source
          ? { id, text: source[1], inspect: source[2], fixBy: source[3] }
          : { id, text: body, inspect: null, fixBy: null },
      );
      return;
    }
    const signal = line.match(SIGNAL);
    if (signal) {
      if (!current) throw new Error(`scenario ${where}: Signal comes before any step`);
      current.signals.push(parseSignal(signal[1], signal[2], where));
    }
  });
  if (!steps.length) throw new Error("scenario has no steps (## S1: <title>)");
  return { steps };
}

function parseSignal(kind, match, where) {
  if (/^\d{3}$/.test(kind)) return { kind: "request", status: Number(kind), match };
  if (kind === "console" || kind === "pageerror") return { kind, match };
  throw new Error(`scenario ${where}: Signal must be "<status> <url>", "console <text>", or "pageerror <text>"`);
}

// Line endings are normalized so a CRLF copy of the same scenario keeps its digest.
export function scenarioDigest(text) {
  return createHash("sha256").update(text.replace(/\r\n?/g, "\n")).digest("hex");
}
