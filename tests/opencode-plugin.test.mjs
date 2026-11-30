import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const validatorPath = resolve(root, "scripts/validate-opencode-plugin.mjs");

function runValidator(script) {
  return spawnSync(process.execPath, [script], { encoding: "utf8" });
}

function copyPluginFixture() {
  const fixture = mkdtempSync(join(tmpdir(), "lucy-opencode-plugin-test-"));

  for (const path of [".claude-plugin", ".codex-plugin", ".opencode-plugin"]) {
    cpSync(resolve(root, path), resolve(fixture, path), { recursive: true });
  }
  for (const path of ["skills/using-lucy", "hooks", "skills/unlazy/scripts/lib"]) {
    cpSync(resolve(root, path), resolve(fixture, path), { recursive: true });
  }
  mkdirSync(resolve(fixture, "scripts"), { recursive: true });
  copyFileSync(validatorPath, resolve(fixture, "scripts/validate-opencode-plugin.mjs"));
  copyFileSync(resolve(root, "README.md"), resolve(fixture, "README.md"));

  return fixture;
}

function tamper(fixture, relativePath, edit) {
  const path = resolve(fixture, relativePath);
  writeFileSync(path, edit(readFileSync(path, "utf8")));
}

const plugin = (await import(new URL("../.opencode-plugin/index.js", import.meta.url))).default;

assert.equal(plugin.id, "lucy", "the OpenCode plugin id must stay lucy");
assert.equal(typeof plugin.setup, "function", "the OpenCode plugin must define setup");

const validator = runValidator(validatorPath);
assert.equal(validator.status, 0, validator.stderr || validator.stdout);

const unwrapped = copyPluginFixture();
try {
  tamper(unwrapped, "hooks/lib/constitution.mjs", (source) =>
    source.replace(/<LUCY>/g, "<NOT-LUCY>"));

  const invalid = runValidator(resolve(unwrapped, "scripts/validate-opencode-plugin.mjs"));
  assert.notEqual(invalid.status, 0,
    "validator must reject a constitution that is not wrapped in <LUCY> tags");
} finally {
  rmSync(unwrapped, { recursive: true, force: true });
}

const frontmatter = copyPluginFixture();
try {
  tamper(frontmatter, "hooks/lib/constitution.mjs", (source) =>
    source.replace("stripFrontmatter(source).trim()", "source.trim()"));

  const invalid = runValidator(resolve(frontmatter, "scripts/validate-opencode-plugin.mjs"));
  assert.notEqual(invalid.status, 0,
    "validator must reject a constitution that keeps its frontmatter");
} finally {
  rmSync(frontmatter, { recursive: true, force: true });
}

const readme = readFileSync(resolve(root, "README.md"), "utf8");
assert.match(readme, /\.opencode-plugin/,
  "README must show how the OpenCode plugin is installed");

// The project's open work rides in a second system part, as hooks/session-start.mjs
// adds it for Claude Code and Codex.
const stateProject = mkdtempSync(join(tmpdir(), "lucy-opencode-state-"));
try {
  mkdirSync(join(stateProject, ".lucy", "gates"), { recursive: true });
  writeFileSync(join(stateProject, ".lucy", "gates", "GATES.md"),
    "# Gates: demo\n\n- [ ] G1: it works\n  EVIDENCE: pending\n");
  let registration;
  await plugin.setup({
    location: { directory: stateProject, project: { directory: stateProject } },
    session: { hook: async (name, callback) => { registration = { name, callback }; } },
  });
  const system = [];
  registration.callback({ system });
  assert.equal(system.length, 2, "the context hook adds the constitution and the state block");
  assert.match(system[0].text, /^<LUCY>[\s\S]*<\/LUCY>$/);
  assert.match(system[1].text, /^<LUCY-STATE>\n- \.lucy\/gates\/GATES\.md: 1 of 1 gates unmet \(G1\)/);
  registration.callback({ system });
  assert.equal(system.length, 2, "the context hook must not inject twice");
} finally {
  rmSync(stateProject, { recursive: true, force: true });
}
