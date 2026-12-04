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

// The guard (ADR-0020): an evaluate hook on the shell action, with a fake ctx.
function guardContext(directory, extra = {}) {
  const registered = {};
  const ctx = {
    location: { directory, project: { directory } },
    session: { hook: async (name, callback) => { registered[`session:${name}`] = callback; } },
    permission: { hook: async (name, callback) => { registered[`permission:${name}`] = callback; } },
    tool: { hook: async (name, callback) => { registered[`tool:${name}`] = callback; } },
    ...extra,
  };
  return { ctx, registered };
}

async function evaluator(directory) {
  const { ctx, registered } = guardContext(directory);
  await plugin.setup(ctx);
  return registered["permission:evaluate"];
}

async function evaluate(directory, resources, extra = {}) {
  const event = { sessionID: "s1", action: "shell", resources, effect: "allow", ...extra };
  await (await evaluator(directory))(event);
  return event;
}

async function withShell(value, fn) {
  const saved = process.env.SHELL;
  if (value === undefined) delete process.env.SHELL;
  else process.env.SHELL = value;
  try {
    await fn();
  } finally {
    if (saved === undefined) delete process.env.SHELL;
    else process.env.SHELL = saved;
  }
}

const hasGit = spawnSync("git", ["--version"]).status === 0;
const tempProject = () => mkdtempSync(join(tmpdir(), "lucy-opencode-guard-"));

{
  const { ctx, registered } = guardContext(root);
  await plugin.setup(ctx);
  assert.deepEqual(Object.keys(registered).sort(), ["permission:evaluate", "session:context"],
    "setup registers the context and evaluate hooks and nothing on tool");
}

await withShell("/usr/bin/bash", async () => {
  const reset = await evaluate(root, ["git reset --hard"]);
  assert.equal(reset.effect, "ask");
  assert.match(reset.message, /^Lucy guard \(reset-hard\): .+ Safer: /);

  const lab = tempProject();
  try {
    assert.equal((await evaluate(lab, ["git reset --hard"])).effect, "allow", "a project under temp is exempt");
  } finally {
    rmSync(lab, { recursive: true, force: true });
  }

  const status = await evaluate(root, ["git status"]);
  assert.equal(status.effect, "allow");
  assert.equal(status.message, undefined);

  const read = await evaluate(root, ["git reset --hard"], { action: "read" });
  assert.equal(read.effect, "allow");
  assert.equal(read.message, undefined);
  const denied = await evaluate(root, ["git reset --hard"], { effect: "deny" });
  assert.equal(denied.effect, "deny");
  assert.equal(denied.message, undefined);

  const asked = await evaluate(root, ["git reset --hard"], { effect: "ask" });
  assert.equal(asked.effect, "ask");
  assert.match(asked.message, /^Lucy guard \(reset-hard\)/);

  // OpenCode folds a cd into its own directory handling, so the project directory stands in.
  assert.equal((await evaluate(root, ["rm -rf lucy-old"])).effect, "allow");
  assert.equal((await evaluate(root, ["rm -rf ../x"])).effect, "ask");
  const tempGit = `${tmpdir().replace(/\\/g, "/")}/x/.git`;
  assert.equal((await evaluate(root, [`rm -rf "${tempGit}"`])).effect, "allow");

  assert.equal((await evaluate(root, ["git status", "git push --force origin main"])).effect, "ask");
  assert.equal((await evaluate(root, ["cat <<'EOF'\nrm -rf /\nEOF"])).effect, "allow",
    "an unsplit heredoc body is not read as commands");
});

if (hasGit) {
  const repo = tempProject();
  try {
    spawnSync("git", ["init", "-q"], { cwd: repo });
    mkdirSync(join(repo, ".lucy"));
    writeFileSync(join(repo, ".lucy", "x.md"), "note\n");
    writeFileSync(join(repo, ".gitignore"), ".lucy/\n");
    const staged = await evaluate(repo, ["git add .lucy/x.md"]);
    assert.equal(staged.effect, "deny");
    assert.match(staged.message, /^Lucy guard \(stage-lucy\)/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
} else {
  console.log("# skipped the OpenCode stage-lucy check: git not found");
}

{
  const { shellDialect } = await import(new URL("../.opencode-plugin/index.js", import.meta.url));
  assert.equal(shellDialect(undefined, "win32"), "powershell", "without SHELL on Windows the guard reads PowerShell");
  assert.equal(shellDialect("C:\\Program Files\\Git\\usr\\bin\\bash.exe", "win32"), "sh");
  assert.equal(shellDialect("/bin/zsh", "win32"), "sh");
  assert.equal(shellDialect("/usr/bin/fish", "win32"), "powershell");
  assert.equal(shellDialect(undefined, "linux"), "sh");
  assert.equal(shellDialect("/usr/bin/fish", "darwin"), "sh");
}

if (process.platform === "win32") {
  await withShell(undefined, async () => {
    assert.equal((await evaluate(root, ["Remove-Item -Recurse ..\\x"])).effect, "ask",
      "without SHELL on Windows the guard reads PowerShell");
  });
}

{
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  try {
    const callbacks = [await evaluator(root), await evaluator(root)];
    for (const callback of [callbacks[0], callbacks[0], callbacks[1]]) {
      const event = {
        action: "shell",
        effect: "allow",
        get resources() {
          throw new Error("broken event");
        },
      };
      assert.doesNotThrow(() => callback(event));
      assert.equal(event.effect, "allow");
      assert.equal(event.message, undefined);
    }
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 1, "one console.error line per process, across setups and failing events");
  assert.match(errors[0], /^Lucy guard failed: broken event; shell commands are not checked$/);
}

{
  const project = tempProject();
  try {
    let context;
    await plugin.setup({
      location: { directory: project, project: { directory: project } },
      session: { hook: async (name, callback) => { context = callback; } },
    });
    const system = [];
    context({ system });
    assert.match(system[0].text, /^<LUCY>/, "a ctx without permission still gets the constitution");
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}
