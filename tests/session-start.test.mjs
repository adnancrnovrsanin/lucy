import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

import { orientation } from "../hooks/lib/orientation.mjs";
import { automaticEvidencePrefix, gateDefinitionDigest } from "../skills/unlazy/scripts/lib/gates.mjs";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

function project(files) {
  const root = mkdtempSync(join(tmpdir(), "lucy-session-start-test-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

function age(root, path, days) {
  const when = new Date(NOW - days * DAY);
  utimesSync(join(root, path), when, when);
}

// Evidence gate-check would write for a passing run of this CHECK and EXPECT.
function passedEvidence(check, expect) {
  return `${automaticEvidencePrefix(gateDefinitionDigest({ check, expect, cwd: null }))} exit=0; EXPECT=matched; ` +
    `output-sha256=${"a".repeat(64)}; output-bytes=2; shell=bash`;
}

const LEDGER = [
  "# Gates: login form",
  "",
  "- [x] G1: the form submits",
  "  CHECK: node check.mjs",
  "  EXPECT: ok",
  `  EVIDENCE: ${passedEvidence("node check.mjs", "ok")}`,
  "",
  "- [ ] G2: errors are announced",
  "  CHECK: node check2.mjs",
  "  EXPECT: ok",
  "  EVIDENCE: pending",
  "",
].join("\n");

test("a passed gate whose CHECK was edited afterwards counts as unmet", () => {
  const ledger = [
    "# Gates: login form",
    "",
    "- [x] G1: the form submits",
    "  CHECK: node check-edited.mjs",
    "  EXPECT: ok",
    `  EVIDENCE: ${passedEvidence("node check.mjs", "ok")}`,
    "",
  ].join("\n");
  const root = project({ ".lucy/gates/GATES.md": ledger });

  assert.match(orientation(root, { now: NOW }), /\.lucy\/gates\/GATES\.md: 1 of 1 gates unmet \(G1\)/);
});

test("a project without .lucy has no state block", () => {
  assert.equal(orientation(project({ "README.md": "# app\n" }), { now: NOW }), "");
});

test("an open gate ledger names its unmet gates", () => {
  const root = project({ ".lucy/gates/GATES.md": LEDGER });

  const text = orientation(root, { now: NOW });

  assert.match(text, /^<LUCY-STATE>\n/);
  assert.match(text, /\.lucy\/gates\/GATES\.md: 1 of 2 gates unmet \(G2\)/);
  assert.match(text, /\n<\/LUCY-STATE>$/);
});

test("the most recent execute run shows its progress", () => {
  const root = project({
    ".lucy/runs/old-plan/progress.md": "Plan: .lucy/plans/old-plan.md\nTask 1: complete (commits a..b, review clean)\n",
    ".lucy/runs/login-form/progress.md": [
      "Plan: .lucy/plans/login-form.md",
      "Task 1: complete (commits 1a2b3c4..5d6e7f8, review clean)",
      "Task 2: complete (commits 5d6e7f8..9a0b1c2, review clean)",
      "Task 3: fix round 1",
      "",
    ].join("\n"),
  });
  age(root, ".lucy/runs/old-plan/progress.md", 3);
  age(root, ".lucy/runs/login-form/progress.md", 1);

  const text = orientation(root, { now: NOW });

  assert.match(text, /\.lucy\/runs\/login-form\/progress\.md: 2 tasks complete, last line "Task 3: fix round 1"/);
  assert.doesNotMatch(text, /old-plan/);
});

test("an execute run untouched for more than seven days is not shown", () => {
  const root = project({ ".lucy/runs/done/progress.md": "Plan: p.md\nTask 1: complete (commits a..b, review clean)\n" });
  age(root, ".lucy/runs/done/progress.md", 8);

  assert.equal(orientation(root, { now: NOW }), "");
});

test("a recent handoff is named with its date", () => {
  const root = project({ ".lucy/handoffs/latest.md": "# Handoff: login form\n" });
  age(root, ".lucy/handoffs/latest.md", 2);

  const text = orientation(root, { now: NOW });

  assert.match(text, /\.lucy\/handoffs\/latest\.md from 2026-11-28: read it before starting/);
});

test("a handoff older than fourteen days is not shown", () => {
  const root = project({ ".lucy/handoffs/latest.md": "# Handoff: old\n" });
  age(root, ".lucy/handoffs/latest.md", 15);

  assert.equal(orientation(root, { now: NOW }), "");
});

test("many open ledgers stay within the size cap", () => {
  const gates = Array.from({ length: 8 }, (_, i) => `- [ ] G${i + 1}: outcome ${i + 1}\n  EVIDENCE: pending\n`).join("\n");
  const files = {};
  for (let i = 1; i <= 10; i++) files[`.lucy/gates/scope-${i}/GATES.md`] = `# Gates: scope ${i}\n\n${gates}`;
  const root = project(files);

  const text = orientation(root, { now: NOW });

  assert.ok(text.length <= 600, `state block is ${text.length} characters`);
  assert.match(text, /\.lucy\/gates\/scope-1\/GATES\.md: 8 of 8 gates unmet \(G1, G2, G3, G4, G5, \+3 more\)/);
  assert.match(text, /- \+7 more ledgers with unmet gates under \.lucy\/gates\//);
  assert.match(text, /<\/LUCY-STATE>$/);
});

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

function runHook(hook, payload) {
  return spawnSync(process.execPath, [hook], { input: JSON.stringify(payload), encoding: "utf8" });
}

test("the hook prints the constitution and the state of the session's cwd as JSON", () => {
  const root = project({ ".lucy/gates/GATES.md": LEDGER });

  const result = runHook(join(repoRoot, "hooks/session-start.mjs"), { cwd: root });

  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout).hookSpecificOutput;
  assert.equal(output.hookEventName, "SessionStart");
  assert.match(output.additionalContext, /^<LUCY>\nThis machine runs Lucy\./);
  assert.match(output.additionalContext, /<\/LUCY>\n\n<LUCY-STATE>\n- \.lucy\/gates\/GATES\.md: 1 of 2/);
});

test("without a constitution the hook says so to the model and to the user", () => {
  const copy = mkdtempSync(join(tmpdir(), "lucy-hook-copy-"));
  cpSync(join(repoRoot, "hooks"), join(copy, "hooks"), { recursive: true });
  cpSync(join(repoRoot, "skills/unlazy/scripts/lib"), join(copy, "skills/unlazy/scripts/lib"), { recursive: true });

  const result = runHook(join(copy, "hooks/session-start.mjs"), { cwd: project({}) });

  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.match(parsed.hookSpecificOutput.additionalContext, /constitution file was not found/);
  assert.match(parsed.systemMessage, /constitution file was not found/);
});

test("an empty progress.md does not hide the ledger or the handoff", () => {
  const root = project({
    ".lucy/gates/GATES.md": LEDGER,
    ".lucy/runs/new-plan/progress.md": "",
    ".lucy/handoffs/latest.md": "# Handoff\n",
  });
  age(root, ".lucy/runs/new-plan/progress.md", 0);
  age(root, ".lucy/handoffs/latest.md", 1);

  const text = orientation(root, { now: NOW });

  assert.match(text, /GATES\.md: 1 of 2 gates unmet \(G2\)/);
  assert.match(text, /latest\.md from 2026-11-29/);
  assert.doesNotMatch(text, /new-plan/);
});

test("a .lucy/runs that is a file does not hide the ledger", () => {
  const root = project({ ".lucy/gates/GATES.md": LEDGER, ".lucy/runs": "not a directory\n" });

  assert.match(orientation(root, { now: NOW }), /GATES\.md: 1 of 2 gates unmet \(G2\)/);
});

test("when the state code cannot load, the hook still prints the constitution", () => {
  const copy = mkdtempSync(join(tmpdir(), "lucy-hook-no-state-"));
  cpSync(join(repoRoot, "hooks"), join(copy, "hooks"), { recursive: true });
  cpSync(join(repoRoot, "skills/using-lucy"), join(copy, "skills/using-lucy"), { recursive: true });

  const result = runHook(join(copy, "hooks/session-start.mjs"), { cwd: project({ ".lucy/gates/GATES.md": LEDGER }) });

  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.match(parsed.hookSpecificOutput.additionalContext, /^<LUCY>\nThis machine runs Lucy\.[\s\S]*<\/LUCY>$/);
  assert.equal(parsed.systemMessage, undefined);
});
