#!/usr/bin/env node
// Runs every repo check that AGENTS.md requires, in one command.
// Usage: node scripts/check-all.mjs [--only a,b] [--skip a,b] [--full] [--root DIR]
// unlazy-full, the slow unlazy suites, and look-browser, look's real-browser suite,
// run in CI, with --full, when --only names them, or when their skill has
// uncommitted changes; otherwise they are skipped. look-browser warns on Windows
// CI, which installs no browser, and skips with the probe's reason when no
// browser can launch (CI turns that skip into a failure on Linux).
// Exit 0 when no step fails (warnings allowed), 1 when one fails, 2 on usage error.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { agyFindings, budgetFindings, evalFindings, failureExcerpt, linkFindings, readSkills } from "./lib/checks.mjs";

// Budgets and their reasons live in docs/adr/0014-quality-pipeline.md.
const LIMITS = { modelInvokedSkills: 16, descriptionChars: 3600, constitutionBytes: 2700, skillChars: 20000 };

function parseArgs(argv) {
  const options = { only: null, skip: [], full: false, root: resolve(fileURLToPath(new URL("..", import.meta.url))) };
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i + 1];
    if (argv[i] === "--only") options.only = value.split(","), i++;
    else if (argv[i] === "--skip") options.skip = value.split(","), i++;
    else if (argv[i] === "--root") options.root = resolve(value), i++;
    else if (argv[i] === "--full") options.full = true;
    else usage(`unknown argument: ${argv[i]}`);
  }
  return options;
}

function usage(message) {
  process.stderr.write(`${message}\nusage: node scripts/check-all.mjs [--only a,b] [--skip a,b] [--full] [--root DIR]\n`);
  process.exit(2);
}

function exec(root, command, args, opts = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", ...opts });
  if (result.error) return { status: "fail", output: String(result.error.message) };
  return { status: result.status === 0 ? "pass" : "fail", output: `${result.stdout}${result.stderr}` };
}

function fromFindings(findings) {
  const status = findings.some((f) => f.level === "fail") ? "fail" : findings.length ? "warn" : "pass";
  return { status, output: findings.map((f) => `${f.level}: ${f.message}`).join("\n") };
}

function hasCommand(name) {
  const probe = process.platform === "win32" ? "where" : "which";
  return spawnSync(probe, [name], { encoding: "utf8" }).status === 0;
}

function list(root, dir, filter) {
  return readdirSync(join(root, dir)).filter(filter).sort().map((name) => `${dir}/${name}`);
}

function markdownFiles(root) {
  const out = spawnSync("git", ["ls-files", "*.md"], { cwd: root, encoding: "utf8" }).stdout;
  return out.split("\n").filter(Boolean);
}

function hookSmoke(root) {
  const start = spawnSync(process.execPath, ["hooks/session-start.mjs"], { cwd: root, input: "{}", encoding: "utf8" });
  let parsed;
  try {
    parsed = JSON.parse(start.stdout);
  } catch {
    return { status: "fail", output: `session-start did not print hook JSON:\n${start.stdout}${start.stderr}` };
  }
  const context = parsed.hookSpecificOutput?.additionalContext ?? "";
  // The missing-constitution fallback is also a <LUCY> block, so check for the real one.
  if (!context.startsWith("<LUCY>\nThis machine runs Lucy.") || parsed.systemMessage) {
    return { status: "fail", output: `session-start did not load the constitution:\n${start.stdout}` };
  }
  // An empty temp project, never this checkout: its own .lucy/gates holds the
  // ledger of whatever session runs check-all, and an unmet gate there blocks.
  const project = mkdtempSync(join(tmpdir(), "lucy-check-all-stop-"));
  const stop = spawnSync(process.execPath, ["skills/unlazy/scripts/stop-hook.mjs"], {
    cwd: root,
    input: JSON.stringify({ session_id: "abcdefabcdefabcdefabcdef", cwd: project }),
    encoding: "utf8",
  });
  rmSync(project, { recursive: true, force: true });
  if (stop.status !== 0 || stop.stdout.trim() !== "") {
    return { status: "fail", output: `stop-hook should print nothing here:\n${stop.stdout}${stop.stderr}` };
  }
  return guardSmoke(root);
}

// The guard (ADR-0020). A force push has no temp exemption, so these hold
// wherever the checkout lives.
function guardSmoke(root) {
  const claude = (command) => ({ cwd: root, permission_mode: "default", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });
  const codex = { ...claude("git push --force origin main"), turn_id: "t1", model: "m", permission_mode: "bypassPermissions" };
  const env = { ...process.env };
  delete env.PLUGIN_ROOT;
  for (const [payload, expected] of [
    [claude("git push --force origin main"), "ask"],
    [claude("git status"), ""],
    [codex, "deny"],
  ]) {
    const run = spawnSync(process.execPath, ["hooks/guard.mjs"], { cwd: root, input: JSON.stringify(payload), encoding: "utf8", env });
    let decision = run.stdout.trim();
    try {
      if (decision) decision = JSON.parse(decision).hookSpecificOutput.permissionDecision;
    } catch {
      // Left as printed; the comparison below reports it.
    }
    if (run.status !== 0 || decision !== expected) {
      return { status: "fail", output: `guard should print ${expected || "nothing"} for ${payload.tool_input.command}:\n${run.stdout}${run.stderr}` };
    }
  }
  return antigravitySmoke(root);
}

// The Antigravity translator (ADR-0023), run as Antigravity runs it: from the
// plugin directory with the event as its argument.
function antigravitySmoke(root) {
  const payload = { cwd: root, conversationId: "smoke", hookEventName: "PreToolUse", toolCall: { name: "run_command", args: { CommandLine: "git push --force origin main" } } };
  const run = spawnSync(process.execPath, ["hooks/antigravity.mjs", "PreToolUse"], { cwd: root, input: JSON.stringify(payload), encoding: "utf8" });
  let decision = "";
  try {
    decision = JSON.parse(run.stdout).decision;
  } catch {
    // Reported below.
  }
  if (run.status !== 0 || decision !== "ask") {
    return { status: "fail", output: `antigravity translator should ask for a force push:\n${run.stdout}${run.stderr}` };
  }
  return { status: "pass", output: "" };
}

function pluginValidate(root) {
  if (!hasCommand("claude")) return { status: "skip", output: "claude CLI not found" };
  for (const target of [".", ".claude-plugin/plugin.json"]) {
    const result = exec(root, "claude", ["plugin", "validate", target, "--strict"], { shell: process.platform === "win32" });
    if (result.status === "fail") return result;
  }
  return { status: "pass", output: "" };
}

// Antigravity's own validator (ADR-0023). CI has no agy, and CI fails a skip,
// so a missing agy is a warning; the antigravity step still runs everywhere.
function agyValidate(root) {
  if (!hasCommand("agy")) return { status: "warn", output: "agy not found; Antigravity's own validator did not run" };
  const result = spawnSync("agy", ["plugin", "validate", ".", "--json"], { cwd: root, encoding: "utf8", shell: process.platform === "win32" });
  if (result.error) return { status: "fail", output: String(result.error.message) };
  let report = null;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    // agyFindings reports the missing report.
  }
  const findings = agyFindings(report, readSkills(root).length);
  if (!report) findings.push({ level: "fail", message: `${result.stdout}${result.stderr}`.trim() });
  return fromFindings(findings);
}

function unlazySuites(root, name) {
  const script = JSON.parse(readFileSync(join(root, "skills/unlazy/package.json"), "utf8")).scripts[name];
  return exec(join(root, "skills/unlazy"), script, [], { shell: true });
}

// Uncommitted includes untracked files, so a new suite or script also counts.
function skillChanged(root, name) {
  const status = spawnSync("git", ["status", "--porcelain", "--untracked-files=all", "--", `skills/${name}`], { cwd: root, encoding: "utf8" });
  return status.status !== 0 || status.stdout.trim() !== "";
}

function slowStepAsked(name) {
  return options.full || process.env.CI === "true" || options.only?.includes(name);
}

// The real-browser suite. CI installs Chromium on Linux only (ADR-0027).
function lookBrowser(root) {
  if (process.env.CI === "true" && (process.env.RUNNER_OS === "Windows" || (!process.env.RUNNER_OS && process.platform === "win32"))) {
    return { status: "warn", output: "Windows CI installs no browser; look-browser runs on the Linux leg" };
  }
  if (!slowStepAsked("look-browser") && !skillChanged(root, "look")) {
    return { status: "skip", output: "no uncommitted changes under skills/look/; --full runs the browser suite" };
  }
  const probe = exec(root, process.execPath, ["skills/look/scripts/look.mjs", "--probe"]);
  if (probe.status === "fail") return { status: "skip", output: probe.output.trim() };
  // A glob, not a directory: Node 22 treats a directory argument as a file.
  return exec(root, process.execPath, ["--test", "skills/look/tests/browser/*.test.mjs"]);
}

const STEPS = {
  skills: (root) => exec(root, "bash", ["scripts/check-skill.sh", ...list(root, "skills", (n) => !n.startsWith("."))]),
  prose: (root) =>
    exec(root, "bash", [
      "scripts/check-prose.sh",
      "README.md",
      "AGENTS.md",
      "CONTEXT.md",
      ...list(root, "docs/adr", (n) => n.endsWith(".md")),
      ...list(root, "docs/specs", (n) => n.endsWith(".md")),
    ]),
  budgets: (root) => fromFindings(budgetFindings(root, LIMITS)),
  links: (root) => fromFindings(linkFindings(root, markdownFiles(root))),
  evals: (root) => fromFindings(evalFindings(root)),
  codex: (root) => exec(root, process.execPath, ["scripts/validate-codex-plugin.mjs"]),
  opencode: (root) => exec(root, process.execPath, ["scripts/validate-opencode-plugin.mjs"]),
  antigravity: (root) => exec(root, process.execPath, ["scripts/validate-antigravity-plugin.mjs", "--root", root]),
  // A glob, not a directory: Node 22 treats a directory argument as a file.
  tests: (root) => exec(root, process.execPath, ["--test", "tests/*.test.mjs"]),
  inspect: (root) => exec(root, process.execPath, ["--test", "skills/inspect/tests/*.test.mjs"]),
  "inspect-scan": (root) => exec(root, process.execPath, ["skills/inspect/scripts/scan.mjs", "--self-test"]),
  unlazy: (root) => unlazySuites(root, "test:fast"),
  "unlazy-full": (root) => {
    if (!slowStepAsked("unlazy-full") && !skillChanged(root, "unlazy")) {
      return { status: "skip", output: "no uncommitted changes under skills/unlazy/; --full runs the integrity, stress, and hardening suites" };
    }
    return unlazySuites(root, "test:slow");
  },
  look: (root) => exec(root, process.execPath, ["--test", "skills/look/tests/*.test.mjs"]),
  "look-browser": lookBrowser,
  hooks: hookSmoke,
  "plugin-validate": pluginValidate,
  "agy-validate": agyValidate,
};

// check-all's suites are top-level runs. When check-all itself runs under
// node --test, an inherited NODE_TEST_CONTEXT makes a child node --test report
// to that runner and exit 0 whatever its tests did.
delete process.env.NODE_TEST_CONTEXT;

const options = parseArgs(process.argv.slice(2));
for (const name of [...(options.only ?? []), ...options.skip]) {
  if (!(name in STEPS)) usage(`unknown step: ${name}`);
}
const selected = Object.keys(STEPS).filter(
  (name) => (!options.only || options.only.includes(name)) && !options.skip.includes(name),
);

let failed = 0;
for (const name of selected) {
  const started = Date.now();
  let { status, output } = STEPS[name](options.root);
  if (status === "skip" && process.env.CI === "true") {
    status = "fail";
    output = `${output}\nCI must run every step, so a skip fails here`;
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`${status.toUpperCase().padEnd(5)} ${name.padEnd(16)} ${seconds}s`);
  if (status !== "pass" && output.trim()) {
    const shown = status === "fail" ? failureExcerpt(output, 25) : output.trim();
    console.log(shown.split("\n").map((line) => `      ${line}`).join("\n"));
  }
  if (status === "fail") failed++;
}
console.log(failed ? `\n${failed} of ${selected.length} steps failed` : `\nall ${selected.length} steps passed`);
process.exit(failed ? 1 : 0);
