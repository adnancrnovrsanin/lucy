// Tests for scripts/install-opencode.mjs against a temporary config home. The
// script is copied into a temporary checkout, so the paths it writes are that
// copy's, never this repo's. --no-reload keeps it from touching a real
// OpenCode service on the machine running the tests.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/install-opencode.mjs", import.meta.url));

function setup(config) {
  const base = mkdtempSync(join(tmpdir(), "lucy-install-opencode-"));
  const repo = join(base, "lucy");
  const xdg = join(base, "xdg");
  mkdirSync(join(repo, "scripts"), { recursive: true });
  mkdirSync(join(repo, "skills"), { recursive: true });
  mkdirSync(join(repo, ".opencode-plugin"), { recursive: true });
  copyFileSync(script, join(repo, "scripts/install-opencode.mjs"));
  const dir = join(xdg, "opencode");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "opencode.jsonc");
  if (config !== undefined) writeFileSync(file, config);
  const real = realpathSync(repo);
  return { base, repo, xdg, file, skills: join(real, "skills"), plugin: join(real, ".opencode-plugin") };
}

function run(env, ...args) {
  return spawnSync(process.execPath, [join(env.repo, "scripts/install-opencode.mjs"), "--no-reload", ...args], {
    encoding: "utf8",
    env: { ...process.env, XDG_CONFIG_HOME: env.xdg },
  });
}

const read = (env) => JSON.parse(readFileSync(env.file, "utf8"));

function withEnv(config, body) {
  const env = setup(config);
  try {
    body(env);
  } finally {
    rmSync(env.base, { recursive: true, force: true });
  }
}

test("a fresh install adds both entries and keeps every other key", () => {
  const original = { $schema: "https://opencode.ai/config.json", mcp: { one: { type: "local", command: ["x"], enabled: true } } };
  withEnv(JSON.stringify(original, null, 2), (env) => {
    const result = run(env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const config = read(env);
    assert.deepEqual(config.mcp, original.mcp);
    assert.equal(config.$schema, original.$schema);
    assert.deepEqual(config.skills, [env.skills]);
    assert.deepEqual(config.plugins, [env.plugin]);
    const check = run(env, "--check");
    assert.equal(check.status, 0, check.stdout);
    assert.match(check.stdout, /INSTALLED/);
  });
});

test("existing entries in skills and plugins stay, and Lucy's are appended", () => {
  withEnv(JSON.stringify({ skills: ["/elsewhere/skills"], plugins: ["some-npm-plugin"] }), (env) => {
    assert.equal(run(env).status, 0);
    const config = read(env);
    assert.deepEqual(config.skills, ["/elsewhere/skills", env.skills]);
    assert.deepEqual(config.plugins, ["some-npm-plugin", env.plugin]);
  });
});

test("a second run changes nothing", () => {
  withEnv("{}", (env) => {
    run(env);
    const before = readFileSync(env.file, "utf8");
    const mtime = statSync(env.file).mtimeMs;
    const again = run(env);
    assert.equal(again.status, 0, again.stdout);
    assert.match(again.stdout, /already present/);
    assert.equal(readFileSync(env.file, "utf8"), before);
    assert.equal(statSync(env.file).mtimeMs, mtime);
  });
});

test("--check reports each missing entry, exits 1, and writes nothing", () => {
  const text = JSON.stringify({ skills: [] });
  withEnv(text, (env) => {
    const check = run(env, "--check");
    assert.equal(check.status, 1, check.stdout);
    assert.match(check.stdout, /missing skills/);
    assert.match(check.stdout, /missing plugins/);
    assert.equal(readFileSync(env.file, "utf8"), text);
  });
});

test("a config with comments is never rewritten; the script prints what to add and exits 1", () => {
  const text = '{\n  // my servers\n  "mcp": {}\n}\n';
  withEnv(text, (env) => {
    const result = run(env);
    assert.equal(result.status, 1, result.stdout);
    assert.equal(readFileSync(env.file, "utf8"), text);
    assert.ok(result.stdout.includes(JSON.stringify(env.skills)), result.stdout);
    assert.ok(result.stdout.includes(JSON.stringify(env.plugin)), result.stdout);
  });
});

test("no config file yet: the script creates opencode.jsonc with both entries", () => {
  withEnv(undefined, (env) => {
    assert.equal(existsSync(env.file), false);
    assert.equal(run(env).status, 0);
    const config = read(env);
    assert.deepEqual(config.skills, [env.skills]);
    assert.deepEqual(config.plugins, [env.plugin]);
  });
});

test("an existing opencode.json is used when there is no opencode.jsonc", () => {
  withEnv(undefined, (env) => {
    const json = join(env.xdg, "opencode", "opencode.json");
    writeFileSync(json, "{}");
    assert.equal(run(env).status, 0);
    assert.equal(existsSync(env.file), false);
    assert.deepEqual(JSON.parse(readFileSync(json, "utf8")).plugins, [env.plugin]);
  });
});

test("an unknown option is a usage error", () => {
  withEnv("{}", (env) => {
    assert.equal(run(env, "--bogus").status, 2);
  });
});
