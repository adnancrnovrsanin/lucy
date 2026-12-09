#!/usr/bin/env node
// look-compare: Recast's ui_check_cmd. It checks a Candidate screenshot against
// a Baseline under a rubric (a pixel gate and expectations a Judge grades) and
// prints one response line.
//
//   node look-compare.mjs --input <request.json> [--judge claude|opencode|antigravity] [--model <model>]
//          [--claude <path>] [--opencode <path>] [--agy <path>] [--judge-home <dir>] [--judge-timeout <seconds>]
//
// --input          the request Recast wrote; image paths resolve from the working directory
// --judge          the Judge host (default claude)
// --model          the Judge model (claude: sonnet, antigravity: gemini-4-neon-medium; opencode needs one)
// --claude, --opencode   the Judge CLI by path, overriding the lookup on PATH
// --agy            the antigravity Judge's CLI by path; required, agy is never looked up on PATH
// --judge-home     the antigravity Judge's home (default ~/.lucy-judge/antigravity)
// --judge-timeout  seconds the Judge may take (default 90)
//
// stdout carries exactly one JSON response line; diagnostics go to stderr.
// Beside the request it writes <check_id>-look.json (the record) and, when the
// pixel diff ran, <check_id>-diff.png.
// Exit 0 when the check passes, 1 for a mismatch, 2 when any step could not run.
// See skills/look/references/compare.md.

import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { compareCheck, LOOK_COMPARE_VERSION } from "./lib/compare.mjs";
import { isEntry } from "./lib/entry.mjs";
import { DEFAULT_JUDGE_TIMEOUT_SECONDS, runJudge } from "./lib/judge.mjs";
import { antigravity, DEFAULT_JUDGE_HOME } from "./lib/judges/antigravity.mjs";
import { claude } from "./lib/judges/claude.mjs";
import { opencode } from "./lib/judges/opencode.mjs";
import { loadPixels } from "./lib/pixels.mjs";

const USAGE =
  "usage: node look-compare.mjs --input <request.json> [--judge claude|opencode|antigravity] [--model <model>]\n" +
  "       [--claude <path>] [--opencode <path>] [--agy <path>] [--judge-home <dir>] [--judge-timeout <seconds>]\n" +
  "Recast's ui_check_cmd; see skills/look/references/compare.md";
const ADAPTERS = { claude, opencode, antigravity };
const CLI_FLAG = { claude: "claude", opencode: "opencode", antigravity: "agy" };
const VALUE_FLAGS = ["--input", "--judge", "--model", "--claude", "--opencode", "--agy", "--judge-home", "--judge-timeout"];

const slash = (path) => path.replaceAll("\\", "/");

// Returns the options; a bad command line is kept as options.usageError so the
// command can still answer in Recast's shape.
export function parseArgs(argv) {
  const options = { input: null, judge: "claude", model: null, claude: null, opencode: null, agy: null, judgeHome: null, judgeTimeout: DEFAULT_JUDGE_TIMEOUT_SECONDS, usageError: null };
  const fail = (reason) => {
    options.usageError ??= reason;
  };
  const named = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!VALUE_FLAGS.includes(arg)) {
      fail(`unknown option: ${arg}`);
      continue;
    }
    if (i + 1 >= argv.length) {
      fail(`${arg} needs a value`);
      continue;
    }
    const value = argv[++i];
    named.add(arg);
    if (arg === "--judge-home") options.judgeHome = value;
    else if (arg === "--judge-timeout") options.judgeTimeout = value;
    else options[arg.slice(2)] = value;
  }
  if (!named.has("--input")) fail("--input is required");
  if (!Object.hasOwn(ADAPTERS, options.judge)) fail("--judge must be claude, opencode, or antigravity");
  else if (options.judge === "opencode" && !options.model) fail("--judge opencode needs --model");
  else if (options.judge === "antigravity" && !options.agy) fail("--judge antigravity needs --agy <path to agy>");
  if (named.has("--judge-timeout")) {
    const seconds = Number(options.judgeTimeout);
    if (!(Number.isFinite(seconds) && seconds > 0)) fail("--judge-timeout must be a positive number of seconds");
    else options.judgeTimeout = seconds;
  }
  return options;
}

const failureResponse = (summary) => ({ schema_version: 1, passed: false, summary, findings: [] });

function buildDeps(options) {
  const adapter = ADAPTERS[options.judge];
  return {
    readFile: (path) => readFileSync(path),
    hash: (buffer) => createHash("sha256").update(buffer).digest("hex"),
    loadPixels,
    judge: (expectations, { baseline, candidate }) =>
      runJudge({
        adapter,
        cliPath: options[CLI_FLAG[options.judge]],
        model: options.model ?? adapter.defaultModel,
        expectations,
        baseline,
        candidate,
        timeoutMs: options.judgeTimeout * 1000,
        judgeHome: options.judgeHome ?? DEFAULT_JUDGE_HOME,
      }),
  };
}

const usableCheckId = (value) => typeof value === "string" && value.length > 0 && !/[/\\]/.test(value) && value !== "." && value !== "..";

// The record for a check that never reached compareCheck (a usage error).
function usageRecord(request, reason) {
  return {
    look_compare_version: LOOK_COMPARE_VERSION,
    slice_id: typeof request.slice_id === "string" ? request.slice_id : null,
    check_id: request.check_id,
    isolation_mode: request.isolation_mode ?? null,
    viewport: request.viewport ?? null,
    baseline: null,
    candidate: null,
    rubric: null,
    pixel: null,
    judge: null,
    findings: [],
    exit: 2,
    reason,
  };
}

function readRequest(inputPath) {
  let text;
  try {
    text = readFileSync(inputPath, "utf8");
  } catch (error) {
    return { error: `could not read the request ${slash(inputPath)}: ${slash(error.message)}` };
  }
  try {
    return { request: JSON.parse(text) };
  } catch (error) {
    return { error: `the request ${slash(inputPath)} is not JSON: ${slash(error.message)}` };
  }
}

// Writes the diff image, then the record. A write that fails turns the result
// into exit 2 and keeps the findings.
function writeArtifacts(dir, result) {
  const { record, diffImage } = result;
  const id = record.check_id;
  const steps = [];
  const diffPath = join(dir, `${id}-diff.png`);
  // Without a diff this run, an image from an earlier run would sit beside a record that names none.
  if (diffImage) steps.push([diffPath, () => writeFileSync(diffPath, diffImage)]);
  else steps.push([diffPath, () => rmSync(diffPath, { force: true })]);
  const recordPath = join(dir, `${id}-look.json`);
  steps.push([recordPath, () => writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`)]);
  for (const [path, action] of steps) {
    try {
      action();
    } catch (error) {
      const reason = `could not write ${slash(path)}: ${slash(error.message)}`;
      result.exit = 2;
      result.response.passed = false;
      result.response.summary = reason;
      record.exit = 2;
      record.reason = reason;
    }
  }
}

async function run(argv) {
  const started = Date.now();
  const options = parseArgs(argv);
  const inputPath = options.input ? resolve(options.input) : null;
  const { request, error: readError } = inputPath ? readRequest(inputPath) : {};

  let result;
  if (options.usageError) {
    process.stderr.write(`${USAGE}\n`);
    const reason = `usage error: ${options.usageError}`;
    const record = request && typeof request === "object" && usableCheckId(request.check_id) ? usageRecord(request, reason) : null;
    result = { exit: 2, response: failureResponse(reason), record, diffImage: null };
  } else if (readError) {
    result = { exit: 2, response: failureResponse(readError), record: null, diffImage: null };
  } else {
    result = await compareCheck(request, process.cwd(), buildDeps(options));
  }

  if (result.record) {
    result.record.request_path = slash(inputPath);
    result.record.wall_ms = Date.now() - started;
    writeArtifacts(dirname(inputPath), result);
  }

  if (result.exit === 2) {
    process.stderr.write(`look-compare: ${result.response.summary}\n`);
    const tail = result.record?.judge?.stderr_tail;
    if (tail) process.stderr.write(`judge stderr:\n${tail}\n`);
  }
  process.stdout.write(`${JSON.stringify(result.response)}\n`);
  return result.exit;
}

export async function main(argv) {
  try {
    return await run(argv);
  } catch (error) {
    process.stderr.write(`look-compare: ${slash(error.message)}\n`);
    process.stdout.write(`${JSON.stringify(failureResponse(`look-compare failed: ${slash(error.message)}`))}\n`);
    return 2;
  }
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
