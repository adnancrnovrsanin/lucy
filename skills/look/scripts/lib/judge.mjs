// Runs one Judge: a fresh headless model CLI that grades a Candidate screenshot
// against expectations. Each CLI (claude, opencode, agy) has an adapter module
// in lib/judges/ that knows only how to build that CLI's command line and read
// its answer; this module owns everything shared: the prompt, answer
// validation, finding the CLI, the isolated temp directory, the timeout and
// process-tree kill, and the result record.
//
// Adapter shape, one per module in lib/judges/:
//   {
//     host: string,                 name recorded in the result, e.g. "claude"
//     executable: string,           CLI name looked up on PATH, e.g. "claude"
//     flag: string,                 option that names the CLI by path, e.g. "--claude"
//     defaultModel: string | null,  model used when the caller names none
//     preflight?({ judgeHome, cli }) -> string | null
//         a reason the Judge cannot run (no sign-in, say), or null; cli is
//         the cliPath option
//     buildCall(input) -> Call
//         input = { model, prompt, schema, baseline: Buffer, candidate: Buffer,
//                   dir, env, judgeHome, timeoutSeconds }
//         Call  = { args: string[], env: object, stdin: string | null,
//                   files: { [name]: Buffer | string }, dirs?: string[] }
//         files are written and dirs created empty inside the temp directory
//         the CLI runs in; args follow the CLI's own fixed arguments
//     extractAnswer(stdout: string) -> unknown
//         pulls the answer object out of the CLI's stdout; throws Error when
//         it cannot find one
//   }
//
// The CLI starts without a shell, so prompt text reaches it through argv
// intact. One call per check, never retried.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const DEFAULT_JUDGE_TIMEOUT_SECONDS = 90;

export const ANSWER_SCHEMA = {
  type: "object",
  required: ["answers", "summary"],
  additionalProperties: false,
  properties: {
    answers: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "holds", "actual", "region"],
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          holds: { type: "boolean" },
          actual: { type: "string" },
          region: { type: "string" },
        },
      },
    },
    summary: { type: "string" },
  },
};

export function buildPrompt(expectations) {
  return [
    "You judge one UI parity check. Two screenshots come with this message: BASELINE (baseline.png) shows the original app and CANDIDATE (candidate.png) shows its new implementation.",
    "",
    "Judge the CANDIDATE against each expectation below. Where an expectation refers to the original, use the BASELINE as the reference.",
    "",
    "Describe only what the two images show: labels, positions, colors, counts. Never guess at code, internal names, or how either app is implemented. Use no tools.",
    "",
    'Answer with one JSON object and nothing else, in this shape: {"answers": [{"id": "<expectation id>", "holds": true or false, "actual": "<what the CANDIDATE shows>", "region": "<where on the screen>"}], "summary": "<one sentence>"}. Give exactly one answer per expectation.',
    "",
    "Expectations:",
    ...expectations.map((e) => `- ${e.id}: ${e.text}`),
  ].join("\n");
}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

export function validateAnswer(answer, expectations) {
  if (!isObject(answer)) throw new Error("judge answer must be a JSON object");
  if (!Array.isArray(answer.answers)) throw new Error("judge answer: answers must be a list");
  const known = new Set(expectations.map((e) => e.id));
  const byId = new Map();
  for (const item of answer.answers) {
    if (!isObject(item) || typeof item.id !== "string") throw new Error("judge answer: every answer needs a string id");
    if (!known.has(item.id)) throw new Error(`judge answer: ${item.id} is not an expectation`);
    if (byId.has(item.id)) throw new Error(`judge answer: ${item.id} is answered twice`);
    if (typeof item.holds !== "boolean") throw new Error(`judge answer: ${item.id}.holds must be true or false`);
    for (const field of ["actual", "region"]) {
      if (typeof item[field] !== "string") throw new Error(`judge answer: ${item.id}.${field} must be a string`);
    }
    byId.set(item.id, { id: item.id, holds: item.holds, actual: item.actual, region: item.region });
  }
  for (const e of expectations) {
    if (!byId.has(e.id)) throw new Error(`judge answer: no answer for ${e.id}`);
  }
  if (typeof answer.summary !== "string") throw new Error("judge answer: summary must be a string");
  return { answers: expectations.map((e) => byId.get(e.id)), summary: answer.summary };
}

const defaultIsFile = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

const slashed = (p) => p.replaceAll("\\", "/");

export function resolveCli(executable, given, flag, deps = { env: process.env, platform: process.platform, isFile: defaultIsFile }) {
  const { env, platform, isFile } = { env: process.env, platform: process.platform, isFile: defaultIsFile, ...deps };
  const win = platform === "win32";
  const p = win ? path.win32 : path.posix;
  const shimError = (file) => new Error(`${slashed(file)} is a .cmd or .bat shim, which look-compare cannot start without a shell; pass the real executable or its script with ${flag}`);

  if (given) {
    if (!isFile(given)) throw new Error(`${flag}: no file at ${slashed(given)}`);
    const ext = p.extname(given).toLowerCase();
    if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return { command: process.execPath, args: [given], path: given };
    if (ext === ".cmd" || ext === ".bat") throw shimError(given);
    return { command: given, args: [], path: given };
  }

  const pathKey = win ? Object.keys(env).find((k) => k.toLowerCase() === "path") : "PATH";
  const dirs = (env[pathKey] ?? "").split(win ? ";" : ":").filter(Boolean);
  const first = (extensions) => {
    for (const dir of dirs) {
      for (const ext of extensions) {
        const candidate = p.join(dir, executable + ext);
        if (isFile(candidate)) return candidate;
      }
    }
    return null;
  };

  if (win) {
    const exe = first([".exe", ".com"]);
    if (exe) return { command: exe, args: [], path: exe };
    const shim = first([".cmd", ".bat"]);
    if (shim) throw shimError(shim);
  } else {
    const found = first([""]);
    if (found) return { command: found, args: [], path: found };
  }
  throw new Error(`${executable} CLI not found on PATH; pass ${flag} <path>`);
}

const defaultRemoveDir = (dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

const lastLines = (text, count) => text.split(/\r?\n/).filter((line, i, all) => line !== "" || i < all.length - 1).slice(-count).join("\n");

function killTree(child) {
  try {
    if (process.platform === "win32") {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      killer.on("error", () => {});
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // already gone
    }
  }
}

function execute({ command, args, cwd, env, stdin, timeoutMs }) {
  return new Promise((resolve) => {
    const out = { stdout: "", stderr: "", status: null, timedOut: false, startError: null };
    let settled = false;
    let timer = null;
    let backstop = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(backstop);
      resolve(out);
    };

    let child;
    try {
      child = spawn(command, args, { cwd, env, shell: false, windowsHide: true, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) {
      out.startError = error.message;
      finish();
      return;
    }
    child.on("error", (error) => {
      out.startError = error.message;
      finish();
    });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { out.stdout += chunk; });
    child.stderr.on("data", (chunk) => { out.stderr += chunk; });
    child.on("close", (code) => {
      out.status = code;
      finish();
    });

    // A Judge may exit without reading its stdin; the resulting EPIPE is not a failure.
    child.stdin.on("error", () => {});
    if (stdin !== null && stdin !== undefined) child.stdin.end(stdin);
    else child.stdin.end();

    timer = setTimeout(() => {
      out.timedOut = true;
      killTree(child);
      // Report even if a stray holder keeps the pipes open after the kill.
      backstop = setTimeout(() => {
        // Open pipes would keep look-compare's event loop alive after it reports.
        for (const stream of [child.stdin, child.stdout, child.stderr]) stream.destroy();
        finish();
      }, 5000);
    }, timeoutMs);
  });
}

export async function runJudge({ adapter, cliPath, model, expectations, baseline, candidate, timeoutMs, judgeHome, env = process.env, resolve = resolveCli, removeDir = defaultRemoveDir }) {
  const prompt = buildPrompt(expectations);
  const result = { host: adapter.host, model, cli: null, prompt, raw: null, stderr_tail: "", exit_status: null, wall_ms: 0, answer: null, error: null };
  const started = Date.now();
  let dir = null;
  try {
    const blocked = adapter.preflight?.({ judgeHome, cli: cliPath }) ?? null;
    if (blocked) {
      result.error = blocked;
      return result;
    }
    let cli;
    try {
      cli = resolve(adapter.executable, cliPath, adapter.flag);
    } catch (error) {
      result.error = error.message;
      return result;
    }
    result.cli = slashed(cli.path);

    dir = mkdtempSync(path.join(tmpdir(), "look-judge-"));
    const call = adapter.buildCall({ model, prompt, schema: ANSWER_SCHEMA, baseline, candidate, dir, env, judgeHome, timeoutSeconds: Math.ceil(timeoutMs / 1000) });
    for (const [name, content] of Object.entries(call.files ?? {})) writeFileSync(path.join(dir, name), content);
    for (const name of call.dirs ?? []) mkdirSync(path.join(dir, name), { recursive: true });

    const ran = await execute({ command: cli.command, args: [...cli.args, ...call.args], cwd: dir, env: call.env, stdin: call.stdin, timeoutMs });
    result.raw = ran.stdout;
    result.stderr_tail = lastLines(ran.stderr, 20);
    result.exit_status = ran.status;

    if (ran.timedOut) {
      result.error = `judge timed out after ${timeoutMs / 1000} s`;
    } else if (ran.startError !== null) {
      result.error = `could not start ${slashed(cli.path)}: ${slashed(ran.startError)}`;
    } else if (ran.status !== 0) {
      result.error = `judge exited with status ${ran.status}`;
    } else {
      let extracted;
      try {
        extracted = adapter.extractAnswer(ran.stdout);
      } catch (error) {
        result.error = `could not read the judge's answer: ${error.message}`;
      }
      if (result.error === null) {
        try {
          result.answer = validateAnswer(extracted, expectations);
        } catch (error) {
          result.error = error.message;
        }
      }
    }
  } catch (error) {
    result.error = result.error ?? `judge could not run: ${error.message}`;
    result.answer = null;
  } finally {
    if (dir) {
      try {
        removeDir(dir);
      } catch {
        // A locked temp directory never changes the verdict.
      }
    }
    result.wall_ms = Date.now() - started;
  }
  return result;
}
