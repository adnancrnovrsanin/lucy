// Tests for hooks/antigravity.mjs, the translator between Antigravity's hook
// contract and Lucy's hooks (ADR-0023). Payloads start from the shapes agy
// sent on 2026-12-07 (tests/fixtures/antigravity/), with cwd pointed at a temp
// project. Every fixture project lives under the OS temp directory, never in
// this repo's own .lucy/.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const translator = join(repoRoot, "hooks", "antigravity.mjs");
const hasGit = spawnSync("git", ["--version"]).status === 0;

function fixture(event, overrides = {}) {
  const payload = JSON.parse(readFileSync(join(repoRoot, "tests/fixtures/antigravity", `${event}.json`), "utf8"));
  return { ...payload, ...overrides };
}

function project(files = {}) {
  const root = mkdtempSync(join(tmpdir(), "lucy-antigravity-test-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

// Runs the translator the way Antigravity does: from the plugin directory, with
// PLUGIN_ROOT set, the payload on stdin and the event as the only argument.
function run(event, payload, { script = translator, pluginDir = repoRoot } = {}) {
  const result = spawnSync(process.execPath, [script, event], {
    cwd: pluginDir,
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, PLUGIN_ROOT: pluginDir },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
}

const UNMET = [
  "# Gates: login form",
  "",
  "- [ ] G1: errors are announced",
  "  CHECK: node check.mjs",
  "  EXPECT: ok",
  "  EVIDENCE: pending",
  "",
].join("\n");

test("SessionStart: the constitution and the state block of the payload's cwd, as one system message", () => {
  const root = project({ ".lucy/specs/2026-12-07-thing.md": "# Thing\n", ".lucy/gates/GATES.md": UNMET });
  try {
    const output = run("SessionStart", fixture("SessionStart", { cwd: root, workspacePaths: [root] }));
    assert.deepEqual(Object.keys(output), ["injectSteps"]);
    assert.equal(output.injectSteps.length, 1);
    const text = output.injectSteps[0].systemMessage.systemMessage;
    assert.match(text, /^<LUCY>\nThis machine runs Lucy\./);
    assert.match(text, /<LUCY-STATE>/);
    assert.match(text, /\.lucy\/gates\/GATES\.md: 1 of 1 gates unmet \(G1\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("SessionStart: the state block never comes from the plugin directory", () => {
  // The plugin directory is this checkout, which has its own .lucy/; a project
  // with no .lucy/ must get the constitution and no state block.
  const root = project();
  try {
    const text = run("SessionStart", fixture("SessionStart", { cwd: root, workspacePaths: [root] })).injectSteps[0].systemMessage.systemMessage;
    assert.match(text, /^<LUCY>/);
    assert.doesNotMatch(text, /<LUCY-STATE>/);
    const noCwd = fixture("SessionStart");
    delete noCwd.cwd;
    delete noCwd.workspacePaths;
    assert.doesNotMatch(run("SessionStart", noCwd).injectSteps[0].systemMessage.systemMessage, /<LUCY-STATE>/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("SessionStart: a missing constitution warns the user in a message the model does not read", () => {
  const copy = mkdtempSync(join(tmpdir(), "lucy-antigravity-copy-"));
  const root = project();
  try {
    cpSync(join(repoRoot, "hooks"), join(copy, "hooks"), { recursive: true });
    cpSync(join(repoRoot, "skills/unlazy/scripts"), join(copy, "skills/unlazy/scripts"), { recursive: true });
    const output = run("SessionStart", fixture("SessionStart", { cwd: root }), { script: join(copy, "hooks/antigravity.mjs"), pluginDir: copy });
    assert.equal(output.injectSteps.length, 2);
    assert.match(output.injectSteps[0].systemMessage.systemMessage, /constitution file was not found/);
    assert.deepEqual(output.injectSteps[1], {
      systemMessage: { systemMessage: "", metadata: { user_markdown: "Lucy: the constitution file was not found. Invoke the using-lucy skill after installing Lucy." } },
    });
  } finally {
    rmSync(copy, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

function command(commandLine, cwd) {
  const payload = fixture("PreToolUse", { cwd });
  return { ...payload, toolCall: { ...payload.toolCall, args: { ...payload.toolCall.args, CommandLine: commandLine } } };
}

test("PreToolUse: a guarded command asks with the guard's reason", () => {
  const root = project();
  try {
    const output = run("PreToolUse", command("git push --force origin main", root));
    assert.deepEqual(Object.keys(output), ["decision", "reason"]);
    assert.equal(output.decision, "ask");
    assert.match(output.reason, /^Lucy guard \(force-push\): .+ Safer: /);
    assert.doesNotMatch(output.reason, /Codex/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("PreToolUse: staging .lucy/ is denied outright", { skip: !hasGit && "git not found" }, () => {
  const root = project({ ".lucy/x.md": "note\n", ".gitignore": ".lucy/\n" });
  try {
    spawnSync("git", ["init", "-q"], { cwd: root });
    const output = run("PreToolUse", command("git add .lucy/x.md", root));
    assert.equal(output.decision, "deny");
    assert.match(output.reason, /^Lucy guard \(stage-lucy\): /);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("PreToolUse: anything the guard does not match prints nothing, never allow", () => {
  const root = project();
  try {
    assert.equal(run("PreToolUse", command("git status", root)), null);
    assert.equal(run("PreToolUse", command("echo probe-ok", root)), null);
    const otherTool = fixture("PreToolUse", { cwd: root, toolCall: { id: "t", name: "view_file", args: { AbsolutePath: "/etc/hosts" } } });
    assert.equal(run("PreToolUse", otherTool), null);
    assert.equal(run("PreToolUse", "{not json"), null);
    assert.equal(run("PreToolUse", ""), null);
    assert.equal(run("PreToolUse", fixture("PreToolUse", { toolCall: { name: "run_command", args: {} } })), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Stop: a normal finish with an unmet gate continues with the unlazy reason", () => {
  const root = project({ ".lucy/gates/GATES.md": UNMET });
  try {
    const output = run("Stop", fixture("Stop", { cwd: root, workspacePaths: [root] }));
    assert.deepEqual(Object.keys(output), ["decision", "reason"]);
    assert.equal(output.decision, "continue");
    assert.match(output.reason, /^unlazy: 1 gate\/ledger\/dispatch item\(s\) need work: .*G1/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Stop: the six-blocks-without-progress release ends the session", () => {
  const root = project({ ".lucy/gates/GATES.md": UNMET });
  try {
    const payload = fixture("Stop", { cwd: root, continuationActive: true });
    for (let i = 1; i <= 6; i++) assert.equal(run("Stop", payload)?.decision, "continue", `block ${i}`);
    assert.equal(run("Stop", payload), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Stop: a cancel, an error, or a limit stops regardless of gates", () => {
  const root = project({ ".lucy/gates/GATES.md": UNMET });
  try {
    for (const terminationReason of ["USER_CANCELED", "ERROR", "MAX_INVOCATIONS", "MAX_TOKEN_BUDGET_EXCEEDED", "TERMINAL_CUSTOM_HOOK"]) {
      assert.equal(run("Stop", fixture("Stop", { cwd: root, terminationReason, error: terminationReason === "ERROR" ? "boom" : "" })), null, terminationReason);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Stop: no ledger, no cwd, or a broken payload prints nothing", () => {
  const root = project();
  try {
    assert.equal(run("Stop", fixture("Stop", { cwd: root, workspacePaths: [root] })), null);
    // Without a cwd the plugin directory (this checkout, with its own ledger) must not be read.
    const noCwd = fixture("Stop");
    delete noCwd.cwd;
    delete noCwd.workspacePaths;
    assert.equal(run("Stop", noCwd), null);
    assert.equal(run("Stop", "[]"), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unknown event or no event prints nothing", () => {
  assert.equal(run("PostToolUse", fixture("PreToolUse")), null);
  const result = spawnSync(process.execPath, [translator], { input: "{}", encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
});
