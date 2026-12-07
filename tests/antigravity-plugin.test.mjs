// Tests for scripts/validate-antigravity-plugin.mjs (the check-all `antigravity`
// step) and agyFindings in scripts/lib/checks.mjs (the `agy-validate` step).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { agyFindings } from "../scripts/lib/checks.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const validator = join(root, "scripts/validate-antigravity-plugin.mjs");

function validate(dir) {
  return spawnSync(process.execPath, [validator, "--root", dir], { encoding: "utf8" });
}

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "lucy-antigravity-plugin-test-"));
  for (const path of [".claude-plugin", ".codex-plugin", ".opencode-plugin", ".antigravity-plugin", "assets", "hooks", "hooks.json"]) {
    cpSync(join(root, path), join(dir, path), { recursive: true });
  }
  return dir;
}

function edit(dir, path, change) {
  const file = join(dir, path);
  writeFileSync(file, change(readFileSync(file, "utf8")));
}

test("the repo's own Antigravity package is valid", () => {
  const result = validate(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Antigravity plugin package is valid\./);
});

test("a copy of the package is valid before any tampering", () => {
  const dir = fixture();
  try {
    assert.equal(validate(dir).status, 0, validate(dir).stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const [name, tamper, message] of [
  ["a version that differs from the other manifests", (dir) => edit(dir, ".antigravity-plugin/plugin.json", (t) => t.replace('"version": "', '"version": "9')), /version must be/],
  ["an OpenCode version that differs", (dir) => edit(dir, ".opencode-plugin/package.json", (t) => t.replace('"version": "', '"version": "9')), /version must be/],
  ["a manifest without a description", (dir) => edit(dir, ".antigravity-plugin/plugin.json", (t) => t.replace('"description"', '"summary"')), /description/],
  ["a hooks command that names a missing file", (dir) => edit(dir, "hooks.json", (t) => t.replace("node hooks/antigravity.mjs Stop", "node hooks/gone.mjs Stop")), /hooks\/gone\.mjs/],
  ["a missing Stop event", (dir) => edit(dir, "hooks.json", (t) => JSON.stringify({ lucy: { ...JSON.parse(t).lucy, Stop: undefined } })), /Stop/],
  ["a PreToolUse group that does not match run_command", (dir) => edit(dir, "hooks.json", (t) => t.replace('"matcher": "run_command"', '"matcher": "view_file"')), /run_command/],
  ["a bare map of events instead of a named hook", (dir) => edit(dir, "hooks.json", (t) => JSON.stringify(JSON.parse(t).lucy)), /named hook/],
  ["a stray rules/ directory", (dir) => mkdirSync(join(dir, "rules")), /rules\//],
  ["a logo that does not exist", (dir) => rmSync(join(dir, "assets"), { recursive: true }), /logo/],
]) {
  test(`fails on ${name}`, () => {
    const dir = fixture();
    try {
      tamper(dir);
      const result = validate(dir);
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stderr, message);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

const CLEAN = {
  manifest: ".antigravity-plugin/plugin.json",
  name: "lucy",
  components: { agents: 0, hooks: 1, mcpServers: 0, rules: 0, sidecars: 0, skills: 27 },
  findings: [
    { severity: "warning", file: "AGENTS.md", message: "never loaded: plugins load rules only from rules/. Move it to rules/AGENTS.md" },
    { severity: "warning", file: "hooks/hooks.json", message: "never loaded: plugin hooks are read only from hooks.json at the plugin root" },
    { severity: "note", file: "skills/x/SKILL.md", message: "a note is never a finding" },
  ],
};

test("agy report: the two shared-root warnings pass, with the components Lucy ships", () => {
  assert.deepEqual(agyFindings(CLEAN, 27), []);
});

test("agy report: any other warning, any error, or a wrong component count fails", () => {
  const other = { ...CLEAN, findings: [...CLEAN.findings, { severity: "warning", file: "hooks.json", message: "unknown hook event" }] };
  assert.match(agyFindings(other, 27)[0].message, /hooks\.json: unknown hook event/);
  const error = { ...CLEAN, findings: [{ severity: "error", file: "plugin.json", message: "broken" }] };
  assert.equal(agyFindings(error, 27)[0].level, "fail");
  assert.match(agyFindings({ ...CLEAN, components: { ...CLEAN.components, skills: 26 } }, 27)[0].message, /27 skills/);
  assert.match(agyFindings({ ...CLEAN, components: { ...CLEAN.components, rules: 1 } }, 27)[0].message, /rules/);
  assert.match(agyFindings({ ...CLEAN, components: { ...CLEAN.components, hooks: 0 } }, 27)[0].message, /hook/);
  assert.match(agyFindings({ ...CLEAN, manifest: "plugin.json" }, 27)[0].message, /\.antigravity-plugin/);
  assert.match(agyFindings(null, 27)[0].message, /JSON/);
});
