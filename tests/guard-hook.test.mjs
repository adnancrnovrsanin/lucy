// Adapter tests for hooks/guard.mjs: pipe real hook JSON for Claude Code (Bash
// and PowerShell, each permission_mode) and Codex into the script and check the
// output shape. Payloads copy the shapes captured on 2026-12-04 (ADR-0020).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { respond } from "../hooks/guard.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const script = join(root, "hooks", "guard.mjs");
const CODEX_SENTENCE = "Codex cannot ask from a hook, so Lucy blocks this here. Show the user the command and the safer form; if they want it, they run it themselves. Do not retry it in another form.";
const hasGit = spawnSync("git", ["--version"]).status === 0;

function claudePayload(command, extra = {}) {
  return {
    session_id: "9fdc4db1-0000-4000-8000-000000000000",
    transcript_path: join(tmpdir(), "transcript.jsonl"),
    cwd: root,
    scratchpad_dir: tmpdir(),
    prompt_id: "bd5ca600-0000-4000-8000-000000000000",
    permission_mode: "default",
    effort: { level: "medium" },
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command, description: "probe" },
    tool_use_id: "toolu_01NzsC4JeWSBiQDc28EHU9Pb",
    ...extra,
  };
}

function codexPayload(command, extra = {}) {
  return {
    session_id: "01a240b6-a0a9-74b0-bb05-955ae8235570",
    turn_id: "01a240b6-a3b9-76a3-9a78-6fa67677e588",
    transcript_path: null,
    cwd: root,
    hook_event_name: "PreToolUse",
    model: "gpt-5.6-luna",
    permission_mode: "bypassPermissions",
    tool_name: "Bash",
    tool_input: { command },
    tool_use_id: "exec-7ca3d5fd-5692-4856-bfaa-3efa32dad186",
    ...extra,
  };
}

function hook(input, { args = [], env = {} } = {}) {
  const base = { ...process.env };
  delete base.PLUGIN_ROOT;
  delete base.CLAUDE_PLUGIN_ROOT;
  const result = spawnSync(process.execPath, [script, ...args], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    encoding: "utf8",
    env: { ...base, ...env },
  });
  assert.equal(result.status, 0, `exit ${result.status}: ${result.stderr}`);
  return result.stdout;
}

function decision(stdout) {
  if (stdout === "") return "silent";
  const output = JSON.parse(stdout);
  assert.deepEqual(Object.keys(output), ["hookSpecificOutput"]);
  assert.deepEqual(Object.keys(output.hookSpecificOutput), ["hookEventName", "permissionDecision", "permissionDecisionReason"]);
  assert.equal(output.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.match(output.hookSpecificOutput.permissionDecisionReason, /^Lucy guard \([a-z-]+\): .+ Safer: .+/);
  return output.hookSpecificOutput.permissionDecision;
}

// A scratch repository under the OS temp directory; ignoreLucy adds .lucy/ to .gitignore.
function scratchRepo(ignoreLucy) {
  const dir = mkdtempSync(join(tmpdir(), "lucy-guard-hook-"));
  spawnSync("git", ["init", "-q"], { cwd: dir });
  mkdirSync(join(dir, ".lucy"));
  writeFileSync(join(dir, ".lucy", "x.md"), "note\n");
  if (ignoreLucy) writeFileSync(join(dir, ".gitignore"), ".lucy/\n");
  return dir;
}

test("Claude Code Bash, default mode: a force push asks with the reason and the safer form", () => {
  const stdout = hook(claudePayload("git push --force origin main"));
  const output = JSON.parse(stdout);
  assert.deepEqual(Object.keys(output), ["hookSpecificOutput"]);
  assert.equal(output.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal(output.hookSpecificOutput.permissionDecision, "ask");
  assert.match(output.hookSpecificOutput.permissionDecisionReason, /^Lucy guard \(force-push\): /);
  assert.match(output.hookSpecificOutput.permissionDecisionReason, / Safer: /);
});

test("Claude Code PowerShell and subagent payloads ask; Monitor is not a shell tool name", () => {
  assert.equal(decision(hook(claudePayload("git push --force origin main", { tool_name: "PowerShell" }))), "ask");
  assert.equal(decision(hook(claudePayload("git push --force origin main", { agent_id: "a1", agent_type: "general-purpose" }))), "ask");
  assert.equal(decision(hook(claudePayload("git push --force origin main", { tool_name: "Monitor" }))), "silent");
});

test("Claude Code auto mode: only no-verify asks and stage-lucy denies", { skip: !hasGit && "git not found" }, () => {
  const auto = { permission_mode: "auto" };
  assert.equal(decision(hook(claudePayload("git push --force origin main", auto))), "silent");
  assert.equal(decision(hook(claudePayload("rm -rf ..", auto))), "silent");
  assert.equal(decision(hook(claudePayload("git commit --no-verify -m x", auto))), "ask");
  assert.equal(decision(hook(claudePayload("git reset --hard && git commit --no-verify -m x", auto))), "ask");
  const repo = scratchRepo(true);
  try {
    assert.equal(decision(hook(claudePayload("git add .lucy/x.md", { ...auto, cwd: repo }))), "deny");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("Claude Code auto mode: stage-lucy wins over an earlier no-verify, and a no-verify beside another rule still asks", async () => {
  const { classify } = await import("../hooks/lib/guard.mjs");
  const answer = (command) => {
    const output = respond(JSON.stringify(claudePayload(command, { permission_mode: "auto" })), {
      argv: ["--host=claude-code"],
      classify,
      probe: { lucyState: () => "ignored" },
    });
    if (!output) return ["silent"];
    const { permissionDecision, permissionDecisionReason } = output.hookSpecificOutput;
    return [permissionDecision, /\(([a-z-]+)\)/.exec(permissionDecisionReason)[1]];
  };
  assert.deepEqual(answer("git commit -n -m a; git add .lucy/x.md"), ["deny", "stage-lucy"]);
  assert.deepEqual(answer("git commit --no-verify -m x && git add .lucy/x"), ["deny", "stage-lucy"]);
  assert.deepEqual(answer("git push --force --no-verify origin main"), ["ask", "no-verify"]);
  assert.deepEqual(answer("git push -f --no-verify"), ["ask", "no-verify"]);
  assert.deepEqual(answer("git -c core.hooksPath=x reset --hard"), ["ask", "no-verify"]);
  assert.deepEqual(answer("git push --force origin main"), ["silent"]);
});

test("Claude Code: bypassPermissions, acceptEdits, plan, and dontAsk each ask", () => {
  for (const mode of ["bypassPermissions", "acceptEdits", "plan", "dontAsk"]) {
    assert.equal(decision(hook(claudePayload("git push --force origin main", { permission_mode: mode }))), "ask", mode);
  }
});

test("Claude Code: a safe command prints nothing", () => {
  assert.equal(hook(claudePayload("git status")), "");
});

test("a Claude Code payload with a turn_id but no model is still Claude Code", () => {
  assert.equal(decision(hook(claudePayload("git push --force origin main", { turn_id: "t1" }))), "ask");
});

test("both installs: the dev entry and the plugin entry print the same bytes", { skip: !hasGit && "git not found" }, () => {
  const repo = scratchRepo(true);
  try {
    for (const payload of [
      claudePayload("git push --force origin main"),
      claudePayload("git add .lucy/x.md", { cwd: repo }),
      claudePayload("git status"),
    ]) {
      assert.equal(hook(payload, { args: ["--host=claude-code", "--lucy-hook-v1"] }), hook(payload));
    }
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("Codex: every rule denies, with only the fields Codex knows", () => {
  const stdout = hook(codexPayload("git push --force origin main"));
  assert.equal(decision(stdout), "deny");
  assert.ok(JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason.endsWith(CODEX_SENTENCE));
  assert.equal(decision(hook(claudePayload("git push --force origin main"), { env: { PLUGIN_ROOT: root } })), "deny");
});

test("--host overrides detection", () => {
  assert.equal(decision(hook(claudePayload("git push --force origin main"), { args: ["--host=codex"] })), "deny");
  assert.equal(decision(hook(codexPayload("git push --force origin main"), { args: ["--host=claude-code"] })), "ask");
});

test("--host=antigravity: asks like Claude Code, denies stage-lucy, never takes the auto-mode branch", { skip: !hasGit && "git not found" }, () => {
  const args = ["--host=antigravity"];
  // Antigravity sets PLUGIN_ROOT, which alone would read as Codex; the flag wins.
  const env = { PLUGIN_ROOT: root };
  const push = hook(claudePayload("git push --force origin main"), { args, env });
  assert.equal(decision(push), "ask");
  assert.ok(!JSON.parse(push).hookSpecificOutput.permissionDecisionReason.includes("Codex"));
  // In Claude Code auto mode a force push is left to the host's classifier; Antigravity sends no such field, so it still asks.
  assert.equal(decision(hook(claudePayload("git push --force origin main", { permission_mode: "auto" }), { args, env })), "ask");
  assert.equal(decision(hook(claudePayload("git status"), { args, env })), "silent");
  const repo = scratchRepo(true);
  try {
    assert.equal(decision(hook(claudePayload("git add .lucy/x.md", { cwd: repo }), { args, env })), "deny");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("stage-lucy with the real probe", { skip: !hasGit && "git not found" }, () => {
  const ignored = scratchRepo(true);
  const tracked = scratchRepo(false);
  try {
    assert.equal(decision(hook(claudePayload("git add .lucy/x.md", { cwd: ignored }))), "deny");
    assert.equal(decision(hook(codexPayload("git add .lucy/x.md", { cwd: ignored }))), "deny");
    assert.equal(decision(hook(claudePayload("git add .lucy/x.md", { cwd: tracked }))), "silent");
  } finally {
    rmSync(ignored, { recursive: true, force: true });
    rmSync(tracked, { recursive: true, force: true });
  }
});

test("locations: temp repositories pass, the checkout asks", () => {
  const lab = mkdtempSync(join(tmpdir(), "lucy-guard-lab-"));
  try {
    assert.equal(decision(hook(claudePayload("git reset --hard", { cwd: lab }))), "silent");
  } finally {
    rmSync(lab, { recursive: true, force: true });
  }
  assert.equal(decision(hook(claudePayload("git reset --hard"))), "ask");
  assert.equal(decision(hook(claudePayload("rm -rf ../x"))), "ask");
  assert.equal(decision(hook(claudePayload("rm -rf build"))), "silent");
  assert.equal(decision(hook(codexPayload("rm -rf .."))), "deny");
});

test("same-command variables: a lab reset through a variable passes, a root delete through one asks", () => {
  const lab = mkdtempSync(join(tmpdir(), "lucy-guard-vars-")).replace(/\\/g, "/");
  try {
    assert.equal(decision(hook(claudePayload(`D="${lab}"; cd "$D/x" && git reset -q --hard base`))), "silent");
    assert.equal(decision(hook(claudePayload(`$D = '${lab}'; Set-Location $D; git reset --hard`, { tool_name: "PowerShell" }))), "silent");
  } finally {
    rmSync(lab, { recursive: true, force: true });
  }
  assert.equal(decision(hook(claudePayload("D=/; rm -rf $D"))), "ask");
  assert.equal(decision(hook(claudePayload("D=/; rm -rf $D", { permission_mode: "auto" }))), "silent");
});

test("same-command variables: an assignment or cd that may not have run leaves the lab reset asking", () => {
  const lab = tmpdir().replace(/\\/g, "/");
  assert.equal(decision(hook(claudePayload(`false && D="${lab}/x"; cd "$D" && git reset -q --hard base`))), "ask");
  assert.equal(decision(hook(claudePayload(`D="${lab}/x" | cat; cd "$D" && git reset -q --hard base`))), "ask");
  assert.equal(decision(hook(claudePayload(`$D = '${lab}/x'\n| Split-Path -Leaf\nSet-Location $D; git reset --hard`, { tool_name: "PowerShell" }))), "ask");
  assert.equal(decision(hook(claudePayload(`D="${lab}/x"; cd "$D" || git reset -q --hard base`))), "ask");
});

test("fail open: bad input is silent and a thrown error names itself", () => {
  for (const input of ["", "not json", "{}", JSON.stringify(claudePayload(42))]) {
    assert.equal(hook(input), "", input);
  }
  assert.equal(hook(codexPayload("*** Begin Patch\n*** End Patch", { tool_name: "apply_patch" })), "");
  const output = respond(JSON.stringify(claudePayload("git push --force origin main")), {
    argv: [],
    env: {},
    classify: () => {
      throw new Error("boom");
    },
    probe: { lucyState: () => "unknown" },
  });
  assert.deepEqual(Object.keys(output), ["systemMessage"]);
  assert.match(output.systemMessage, /^Lucy guard failed \(boom\); this command was not checked\.$/);
});

test("bounds: a 1 MiB command answers within 2 s", () => {
  const started = Date.now();
  assert.equal(hook(claudePayload(`${"echo a | ".repeat(1024 * 1024 / 9)}git status`)), "");
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});
