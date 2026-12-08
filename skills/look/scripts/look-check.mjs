#!/usr/bin/env node
// The look checker: the command-line seam unlazy and host browser runs use.
//
//   node look-check.mjs [--rerun] [--coverage] [--fresh] <scenario dir>
//   node look-check.mjs --record <run dir> --driver <name> [--signals <file.json>] [--coverage] [--fresh]
//
// --record    write record.json for a host browser run from the PNGs saved under
//             <run dir>/desktop and <run dir>/mobile; console, page errors, and
//             requests are listed as not captured unless --signals gives them
// --rerun     run the scenario's script.mjs through the helper, then check
//             coverage and unexpected hard signals on the new run
// --coverage  the newest run captured every scenario step at every viewport
// --fresh     the newest judged run (one with verdict.md) matches the current
//             code fingerprint and the current scenario.md
//
// Prints LOOK-OK only when every requested check holds; otherwise one
// "LOOK-FAIL <check>: <reason>" line per failure and exit 1. Usage errors exit 2.
// It never judges a screenshot: the verdict is the model's, in verdict.md.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { computeFingerprint, sameFingerprint } from "./lib/fingerprint.mjs";
import { coverageFailures, describeSignal, readRecord, RECORD_VERSION, unexpectedSignals, WEB_VIEWPORTS, writeRecord } from "./lib/record.mjs";
import { newestJudgedRun, newestRun, pruneRuns } from "./lib/runs.mjs";
import { parseScenario, scenarioDigest } from "./lib/scenario.mjs";
import { signalDeclared } from "./lib/signals.mjs";

const USAGE =
  "usage: node look-check.mjs [--rerun] [--coverage] [--fresh] <scenario dir>\n" +
  "       node look-check.mjs --record <run dir> --driver <name> [--signals <file.json>] [--coverage] [--fresh]";
const SIGNAL_KEYS = { console: "console", pageerror: "pageerror", requests: "request" };

class UsageError extends Error {}

function parseArgs(argv) {
  const options = { rerun: false, coverage: false, fresh: false, record: null, driver: null, signals: null, dir: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--rerun" || arg === "--coverage" || arg === "--fresh") options[arg.slice(2)] = true;
    else if (arg === "--record" || arg === "--driver" || arg === "--signals") {
      if (i + 1 >= argv.length) throw new UsageError(`${arg} needs a value`);
      options[arg.slice(2)] = argv[++i];
    } else if (arg.startsWith("--")) throw new UsageError(`unknown option: ${arg}`);
    else if (options.dir) throw new UsageError(`one scenario directory only: ${arg}`);
    else options.dir = arg;
  }
  if (options.record && !options.driver) throw new UsageError("--record needs --driver <name>");
  if (!options.record && (options.driver || options.signals)) throw new UsageError("--driver and --signals go with --record");
  if (!options.record && !options.dir) throw new UsageError("name a scenario directory");
  if (!options.record && !options.rerun && !options.coverage && !options.fresh) throw new UsageError("name at least one check");
  if (options.record) options.record = resolve(options.record);
  options.dir = options.dir ? resolve(options.dir) : options.record && dirname(dirname(options.record));
  return options;
}

const shown = (text) => String(text).replaceAll("\\", "/").replaceAll("LOOK-OK", "LOOK_OK");

function readScenario(dir) {
  const path = join(dir, "scenario.md");
  if (!existsSync(path)) throw new Error(`no scenario.md in ${dir}`);
  const text = readFileSync(path, "utf8");
  return { text, scenario: parseScenario(text) };
}

function recordHostRun(options) {
  const { text, scenario } = readScenario(options.dir);
  const steps = {};
  for (const viewport of WEB_VIEWPORTS) {
    const folder = join(options.record, viewport);
    if (!existsSync(folder)) continue;
    for (const file of readdirSync(folder).sort()) {
      const match = file.match(/^(S\d+)\.png$/);
      if (!match) continue;
      steps[match[1]] ??= {};
      steps[match[1]][viewport] = { status: "captured", screenshot: `${viewport}/${file}` };
    }
  }
  const given = options.signals ? JSON.parse(readFileSync(options.signals, "utf8")) : {};
  const declared = new Map(scenario.steps.map((step) => [step.id, step.signals]));
  const signals = [];
  for (const [key, kind] of Object.entries(SIGNAL_KEYS)) {
    for (const entry of given[key] ?? []) {
      const signal = { kind, step: entry.step ?? null, viewport: entry.viewport ?? null, ...entry };
      signal.kind = kind;
      signal.expected = signalDeclared(signal, declared.get(signal.step) ?? []);
      signals.push(signal);
    }
  }
  writeRecord(options.record, {
    version: RECORD_VERSION,
    scenarioDigest: scenarioDigest(text),
    driver: options.driver,
    target: "web",
    viewports: WEB_VIEWPORTS,
    steps,
    signals,
    notCaptured: Object.keys(SIGNAL_KEYS).filter((key) => !(key in given)),
    fingerprint: computeFingerprint(options.dir),
    timestamp: new Date().toISOString(),
  });
  pruneRuns(options.dir);
  return [];
}

async function rerun(options, runScenario) {
  if (!existsSync(join(options.dir, "script.mjs"))) {
    return ["no script.mjs; a host browser run yields only the manual gate"];
  }
  const { scenario } = readScenario(options.dir);
  const result = await runScenario(options.dir, {});
  if (result.status !== "ran") return [`Not verified: ${result.reason}`];
  const record = readRecord(result.runDir);
  return [
    ...coverageFailures(record, scenario).map((reason) => ({ check: "coverage", reason })),
    ...unexpectedSignals(record, scenario).map((signal) => ({ check: "signals", reason: describeSignal(signal) })),
  ];
}

function coverage(options) {
  const { scenario } = readScenario(options.dir);
  const run = newestRun(options.dir);
  if (!run) return ["no run yet"];
  return coverageFailures(readRecord(run.dir), scenario);
}

function fresh(options) {
  const { text } = readScenario(options.dir);
  const run = newestJudgedRun(options.dir);
  if (!run) return ["no judged run (a run with verdict.md)"];
  const record = readRecord(run.dir);
  const failures = [];
  if (record.scenarioDigest !== scenarioDigest(text)) {
    failures.push(`scenario.md changed after the judged run ${run.name}; run and judge it again`);
  }
  const current = computeFingerprint(options.dir);
  if (!sameFingerprint(record.fingerprint, current)) {
    failures.push(`the code changed since the judged run ${run.name} (run ${record.fingerprint?.head?.slice(0, 7)}, now ${current.head.slice(0, 7)})`);
  }
  return failures;
}

async function defaultRunScenario(dir, opts) {
  const helper = await import(new URL("./look.mjs", import.meta.url).href);
  return helper.runScenario(dir, opts);
}

// Each check returns failure reasons; a thrown error is that check's failure.
export async function runChecks(argv, { print = console.log, runScenario = defaultRunScenario } = {}) {
  const options = parseArgs(argv);
  const checks = [];
  if (options.record) checks.push(["record", () => recordHostRun(options)]);
  if (options.rerun) checks.push(["rerun", () => rerun(options, runScenario)]);
  if (options.coverage) checks.push(["coverage", () => coverage(options)]);
  if (options.fresh) checks.push(["fresh", () => fresh(options)]);

  const failures = [];
  for (const [name, run] of checks) {
    try {
      for (const failure of await run()) {
        failures.push(typeof failure === "string" ? { check: name, reason: failure } : failure);
      }
    } catch (error) {
      failures.push({ check: name, reason: error.message });
    }
  }
  for (const { check, reason } of failures) print(`LOOK-FAIL ${check}: ${shown(reason)}`);
  if (failures.length) return 1;
  print(`LOOK-OK ${checks.map(([name]) => name).join(", ")}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runChecks(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      if (error instanceof UsageError) {
        process.stderr.write(`${error.message}\n${USAGE}\n`);
        process.exit(2);
      }
      process.stdout.write(`LOOK-FAIL look-check: ${shown(error.stack ?? error.message)}\n`);
      process.exit(1);
    },
  );
}
