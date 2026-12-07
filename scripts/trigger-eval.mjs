#!/usr/bin/env node
// Runs the evals/trigger/ cases on OpenCode, Codex, or Antigravity, the harnesses
// `claude plugin eval` does not cover, and grades each run from the harness's JSON
// output. Every run also counts loads of user-invoked skills, which a model must
// not make on its own; Antigravity lists those skills too (ADR-0023).
// Usage: node scripts/trigger-eval.mjs --harness opencode|codex|antigravity --model M
//          [--runs N] [--case NAME[,NAME]] [-j N] [--bin PATH]
// --bin runs that executable directly, for a CLI that is not on PATH (codex.exe
// inside an npm install under another Node version, for example).
// Runs go through the local CLI and its subscription sign-in; see evals/trigger/README.md.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readSkills } from "./lib/checks.mjs";
import { gradeCase, parseCase, removeQuietly, runError, skillsFromAntigravity, skillsFromCodex, skillsFromOpenCode, userInvokedLoads } from "./lib/trigger.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const TIMEOUT_MS = 300_000;

// Every run gets the Claude suite's allowed_tools and nothing else. OpenCode v2 hands
// `run` to a shared background service that ignores the client's environment, so
// each run starts a private server (--standalone) that reads this config. It is an
// allowlist: a denylist missed the code-mode `execute` tool, which created git
// worktrees in real projects and moved sessions into them.
const OPENCODE_READ_ONLY = JSON.stringify({
  permission: { "*": "deny", read: "allow", glob: "allow", grep: "allow", list: "allow", skill: "allow" },
});

const HARNESSES = {
  // opencode is a native executable; the prompt goes as an argument.
  opencode: {
    command: "opencode",
    args: (model, prompt) => ["run", "--standalone", "--archived", "--format", "json", "-m", model, prompt],
    env: { OPENCODE_CONFIG_CONTENT: OPENCODE_READ_ONLY },
    stdin: () => null,
    shell: false,
    skills: skillsFromOpenCode,
  },
  // codex is an npm shim (a .cmd on Windows), so it runs through the shell and
  // takes the prompt on stdin ("-") to keep it out of shell quoting.
  codex: {
    command: "codex",
    args: (model) => ["exec", "--json", "--ephemeral", "--skip-git-repo-check", "-s", "read-only", "-m", model, "-c", "model_reasoning_effort=low", "-"],
    env: {},
    stdin: (prompt) => prompt,
    shell: process.platform === "win32",
    skills: skillsFromCodex,
  },
  // agy reads Lucy from the plugins/lucy link the installer makes, so a run checks
  // it first. --mode plan would be read-only but denies reading a skill outside
  // the workspace, which is where the link resolves; --sandbox allows the read
  // and restricts the terminal. Each run is a fresh temp directory, and agy adds
  // no project for it.
  antigravity: {
    command: "agy",
    args: (model, prompt) => ["-p", prompt, "--output-format", "stream-json", "--model", model, "--sandbox", "--print-timeout", "280s"],
    env: {},
    stdin: () => null,
    shell: false,
    skills: skillsFromAntigravity,
    precheck: () => {
      const check = spawnSync(process.execPath, [join(ROOT, "scripts", "install-antigravity.mjs"), "--check"], { encoding: "utf8" });
      return check.status === 0 ? null : `Antigravity does not read this checkout:\n${check.stdout}${check.stderr}Run node scripts/install-antigravity.mjs first.`;
    },
  },
};

function usage(message) {
  process.stderr.write(`${message}\nusage: node scripts/trigger-eval.mjs --harness opencode|codex|antigravity --model M [--runs N] [--case NAME[,NAME]] [-j N] [--bin PATH]\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const options = { harness: null, model: null, runs: 3, cases: null, jobs: 3, bin: null };
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i + 1];
    if (argv[i] === "--harness") options.harness = value, i++;
    else if (argv[i] === "--model") options.model = value, i++;
    else if (argv[i] === "--runs") options.runs = Number(value), i++;
    else if (argv[i] === "--case") options.cases = value.split(","), i++;
    else if (argv[i] === "-j") options.jobs = Number(value), i++;
    else if (argv[i] === "--bin") options.bin = value, i++;
    else usage(`unknown argument: ${argv[i]}`);
  }
  if (!HARNESSES[options.harness]) usage("--harness must be opencode, codex, or antigravity");
  if (!options.model) usage("--model is required; runs bill whatever account the model belongs to");
  if (!(options.runs >= 1) || !(options.jobs >= 1)) usage("--runs and -j take a positive number");
  return options;
}

function loadCases(only) {
  const dir = join(ROOT, "evals", "trigger");
  return readdirSync(dir)
    .filter((name) => existsSync(join(dir, name, "prompt.md")))
    .filter((name) => !only || only.includes(name))
    .sort()
    .map((name) => ({ name, ...parseCase(readFileSync(join(dir, name, "prompt.md"), "utf8")) }));
}

// On Windows child.kill() ends only the wrapper (the npm shim, the bun launcher)
// and leaves the harness running, so a timeout ends the whole process tree.
function killTree(child) {
  if (process.platform === "win32" && child.pid) spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
  else child.kill();
}

const leftovers = [];

function runOnce(harness, model, prompt, bin) {
  const cwd = mkdtempSync(join(tmpdir(), "lucy-trigger-"));
  return new Promise((done) => {
    const env = { ...process.env, ...harness.env };
    let child;
    try {
      child = spawn(bin ?? harness.command, harness.args(model, prompt), { cwd, env, shell: bin ? false : harness.shell, windowsHide: true });
    } catch (error) {
      // Node throws EINVAL at once for a .cmd or .bat --bin run without a shell.
      if (!removeQuietly(cwd)) leftovers.push(cwd);
      done({ code: `spawn error: ${error.message}`, stdout: "", stderr: error.message });
      return;
    }
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => killTree(child), TIMEOUT_MS);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const input = harness.stdin(prompt);
    if (input !== null) child.stdin.write(input);
    child.stdin.end();
    const finish = (code) => {
      clearTimeout(timer);
      if (!removeQuietly(cwd)) leftovers.push(cwd);
      done({ code, stdout, stderr });
    };
    child.on("error", (error) => finish(`spawn error: ${error.message}`));
    child.on("close", finish);
  });
}

async function pool(tasks, size) {
  const results = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, worker));
  return results;
}

const options = parseArgs(process.argv.slice(2));
const harness = HARNESSES[options.harness];
const problem = harness.precheck?.();
if (problem) {
  process.stderr.write(`${problem}\n`);
  process.exit(1);
}
// Every shipped Lucy skill, user-invoked ones included: OpenCode, Codex, and
// Antigravity can load a skill the model is not meant to invoke, and
// silent:all-but-unslop must catch it.
const skills = readSkills(ROOT);
const lucySkills = skills.map((skill) => skill.name);
const cases = loadCases(options.cases);
if (!cases.length) usage("no trigger cases matched");

// A run that measured nothing (see runError) is retried; one that keeps failing is
// reported as an error and left out of the pass count.
const ATTEMPTS = 3;

const tasks = cases.flatMap((c) => Array.from({ length: options.runs }, (_, run) => async () => {
  for (let attempt = 1; ; attempt++) {
    const result = await runOnce(harness, options.model, c.prompt, options.bin);
    const loaded = harness.skills(result.stdout);
    const error = runError(result, loaded);
    if (error && attempt < ATTEMPTS) {
      process.stderr.write(`retry ${c.name} run ${run + 1}: ${error.slice(0, 120)}\n`);
      continue;
    }
    const grade = error ? { passed: null, failures: [] } : gradeCase(c.tags, loaded, lucySkills);
    process.stderr.write(`${error ? "ERROR" : grade.passed ? "pass" : "FAIL"} ${c.name} run ${run + 1}\n`);
    return { case: c.name, run: run + 1, attempts: attempt, exitCode: result.code, error, loaded, userInvokedLoads: userInvokedLoads(loaded, skills), ...grade, stdout: result.stdout, stderr: result.code === 0 ? undefined : result.stderr.slice(-2000) };
  }
}));

const started = new Date();
const runs = await pool(tasks, options.jobs);

console.log(`\n${options.harness} ${options.model}, ${options.runs} runs per case\n`);
let perfect = 0;
for (const c of cases) {
  const measured = runs.filter((r) => r.case === c.name && !r.error);
  const errors = runs.filter((r) => r.case === c.name && r.error).length;
  const passed = measured.filter((r) => r.passed).length;
  if (measured.length && passed === measured.length) perfect++;
  const why = [...new Set(measured.flatMap((r) => r.failures))].concat(errors ? [`${errors} harness error${errors > 1 ? "s" : ""}`] : []).join("; ");
  console.log(`${`${passed}/${measured.length}`.padEnd(5)} ${c.name.padEnd(30)} ${why}`);
}
const retried = runs.filter((r) => r.attempts > 1).length;
const errored = runs.filter((r) => r.error).length;
console.log(`\n${perfect} of ${cases.length} cases passed every measured run`);
const unasked = runs.filter((r) => !r.error).flatMap((r) => r.userInvokedLoads);
const byName = [...new Set(unasked)].sort().map((name) => `${name} ${unasked.filter((n) => n === name).length}`);
console.log(`${unasked.length} loads of user-invoked skills${byName.length ? ` (${byName.join(", ")})` : ""}`);
if (retried || errored) console.log(`${retried} runs were retried after a harness error; ${errored} still failed and are not counted`);
if (leftovers.length) console.log(`\n${leftovers.length} run directories were still locked and stay behind:\n${leftovers.map((dir) => `  ${dir}`).join("\n")}`);

const outDir = join(ROOT, "evals", "results");
mkdirSync(outDir, { recursive: true });
const stamp = started.toISOString().replace(/[:.]/g, "-");
const outFile = join(outDir, `trigger-${options.harness}-${stamp}.json`);
writeFileSync(outFile, `${JSON.stringify({ harness: options.harness, model: options.model, startedAt: started.toISOString(), runsPerCase: options.runs, runs }, null, 2)}\n`);
console.log(`results: ${outFile}`);
