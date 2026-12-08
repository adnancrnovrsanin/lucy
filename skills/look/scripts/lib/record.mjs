// record.json: what one look run captured. Both drivers write this shape.
//
// {
//   version: 1,
//   scenarioDigest: <sha256 of scenario.md when the run started>,
//   driver: "playwright" | <host browser tool name>,
//   target: "web" | "electron",
//   viewports: ["desktop", "mobile"] | ["window"],
//   steps: { S1: { desktop: { status, screenshot }, mobile: {...} } },
//     status: "captured" | "timeout" | "error" | "not-run"; screenshot relative to the run dir or null
//   signals: [{ kind: "console" | "pageerror" | "request", step, viewport, text?, url?, status?, failure?, aborted?, expected }],
//   notCaptured: ["console" | "pageerror" | "requests"],
//   fingerprint: { head, changes },
//   timestamp: <ISO time>
// }

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { isAborted, signalDeclared } from "./signals.mjs";

export const RECORD_VERSION = 1;
export const WEB_VIEWPORTS = ["desktop", "mobile"];
export const ELECTRON_VIEWPORTS = ["window"];
const REQUIRED = ["version", "scenarioDigest", "driver", "target", "viewports", "steps", "signals", "notCaptured", "fingerprint", "timestamp"];

export function requiredViewports(record) {
  return record.target === "electron" ? ELECTRON_VIEWPORTS : WEB_VIEWPORTS;
}

export function readRecord(runDir) {
  let record;
  try {
    record = JSON.parse(readFileSync(join(runDir, "record.json"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("the run has no record.json");
    throw new Error("record.json is not valid JSON");
  }
  for (const field of REQUIRED) if (!(field in record)) throw new Error(`record.json is missing ${field}`);
  return record;
}

export function writeRecord(runDir, record) {
  writeFileSync(join(runDir, "record.json"), `${JSON.stringify(record, null, 2)}\n`);
}

// The viewports a target needs are fixed, so a record cannot pass by leaving one out.
export function coverageFailures(record, scenario) {
  const failures = [];
  for (const step of scenario.steps) {
    for (const viewport of requiredViewports(record)) {
      const capture = record.steps?.[step.id]?.[viewport];
      if (!capture) failures.push(`${step.id} has no ${viewport} capture`);
      else if (capture.status !== "captured") failures.push(`${step.id} ${viewport} is ${capture.status}`);
    }
  }
  return failures;
}

export function unexpectedSignals(record, scenario) {
  const declared = new Map(scenario.steps.map((step) => [step.id, step.signals]));
  return record.signals.filter((signal) => !isAborted(signal) && !signalDeclared(signal, declared.get(signal.step) ?? []));
}

export function describeSignal(signal) {
  const where = `${signal.step ?? "outside steps"} ${signal.viewport ?? ""}`.trim();
  if (signal.kind === "request") return `${where}: request ${signal.status ?? signal.failure} ${signal.url}`;
  return `${where}: ${signal.kind} ${String(signal.text ?? "").split("\n")[0]}`;
}
