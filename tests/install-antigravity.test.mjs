// Tests for scripts/install-antigravity.mjs against a temporary home. The
// script is copied into a temporary checkout, so the link target and the
// backups directory are that copy, never this repo.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/install-antigravity.mjs", import.meta.url));
const HASH_A = "ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32";
const HASH_B = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function setup({ gemini = true, t3 = [HASH_A, HASH_B] } = {}) {
  const base = mkdtempSync(join(tmpdir(), "lucy-install-antigravity-"));
  const repo = join(base, "lucy");
  const home = join(base, "home");
  mkdirSync(join(repo, "scripts"), { recursive: true });
  mkdirSync(join(repo, "skills"), { recursive: true });
  copyFileSync(script, join(repo, "scripts/install-antigravity.mjs"));
  if (gemini) mkdirSync(join(home, ".gemini/config"), { recursive: true });
  for (const hash of t3) mkdirSync(join(home, ".t3/userdata/providers/antigravity", hash, "config"), { recursive: true });
  mkdirSync(home, { recursive: true });
  return { base, repo, home, homes: [join(home, ".gemini/config"), ...t3.map((h) => join(home, ".t3/userdata/providers/antigravity", h, "config"))] };
}

function run(env, ...args) {
  return spawnSync(process.execPath, [join(env.repo, "scripts/install-antigravity.mjs"), ...args], {
    encoding: "utf8",
    env: { ...process.env, HOME: env.home, USERPROFILE: env.home },
  });
}

function linkedTo(path) {
  return lstatSync(path).isSymbolicLink() ? realpathSync(path) : null;
}

test("fresh install links plugins/lucy in every config home, T3 hash folders included", () => {
  const env = setup();
  try {
    const result = run(env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    for (const home of env.homes) assert.equal(linkedTo(join(home, "plugins/lucy")), realpathSync(env.repo));
    assert.match(result.stdout, /ALL LINKED \(3 homes\)/);
    const check = run(env, "--check");
    assert.equal(check.status, 0, check.stdout);
    assert.match(check.stdout, /ALL LINKED \(3 homes\)/);
  } finally {
    rmSync(env.base, { recursive: true, force: true });
  }
});

test("a second run changes nothing", () => {
  const env = setup();
  try {
    run(env);
    const before = env.homes.map((home) => lstatSync(join(home, "plugins/lucy")).mtimeMs);
    const result = run(env);
    assert.equal(result.status, 0);
    assert.equal(result.stdout.match(/already linked/g).length, 3);
    assert.deepEqual(env.homes.map((home) => lstatSync(join(home, "plugins/lucy")).mtimeMs), before);
    assert.equal(existsSync(join(env.repo, ".lucy")), false);
  } finally {
    rmSync(env.base, { recursive: true, force: true });
  }
});

test("a hand-made copy moves to .lucy/backups, its inner symlink kept as a link", () => {
  const env = setup({ t3: [HASH_A] });
  try {
    const copy = join(env.homes[0], "plugins/lucy");
    mkdirSync(join(copy, "rules"), { recursive: true });
    writeFileSync(join(copy, "plugin.json"), '{"name":"lucy"}\n');
    writeFileSync(join(copy, "rules/AGENTS.md"), "constitution copy\n");
    symlinkSync(join(env.repo, "skills"), join(copy, "skills"), "junction");
    const result = run(env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(linkedTo(copy), realpathSync(env.repo));
    const [dated] = readdirSync(join(env.repo, ".lucy/backups"));
    assert.match(dated, /^antigravity-\d{4}-\d{2}-\d{2}$/);
    const moved = join(env.repo, ".lucy/backups", dated, "gemini", "lucy");
    assert.ok(existsSync(join(moved, "plugin.json")));
    assert.ok(existsSync(join(moved, "rules/AGENTS.md")));
    assert.ok(lstatSync(join(moved, "skills")).isSymbolicLink());
    assert.match(result.stdout, /moved .* to .*antigravity-/);
  } finally {
    rmSync(env.base, { recursive: true, force: true });
  }
});

test("--check reports a missing or wrong link and exits 1; a run fixes it", () => {
  const env = setup({ t3: [HASH_A] });
  try {
    let check = run(env, "--check");
    assert.equal(check.status, 1);
    assert.equal(check.stdout.match(/^missing /gm).length, 2);
    run(env);
    const elsewhere = join(env.base, "old-lucy");
    mkdirSync(elsewhere);
    rmSync(join(env.homes[1], "plugins/lucy"), { recursive: true, force: true });
    symlinkSync(elsewhere, join(env.homes[1], "plugins/lucy"), "junction");
    check = run(env, "--check");
    assert.equal(check.status, 1);
    assert.match(check.stdout, /^drifted .*ac0a3dfd/m);
    assert.match(check.stdout, /^linked .*\.gemini/m);
    assert.match(check.stdout, /NOT LINKED: 1 of 2 homes/);
    assert.equal(run(env).status, 0);
    assert.equal(linkedTo(join(env.homes[1], "plugins/lucy")), realpathSync(env.repo));
    assert.ok(existsSync(elsewhere), "a wrong link is replaced, never followed and deleted");
    assert.equal(run(env, "--check").status, 0);
  } finally {
    rmSync(env.base, { recursive: true, force: true });
  }
});

test("a real directory is drifted under --check, and --check changes nothing", () => {
  const env = setup({ t3: [] });
  try {
    mkdirSync(join(env.homes[0], "plugins/lucy"), { recursive: true });
    const check = run(env, "--check");
    assert.equal(check.status, 1);
    assert.match(check.stdout, /^drifted /m);
    assert.equal(lstatSync(join(env.homes[0], "plugins/lucy")).isSymbolicLink(), false);
  } finally {
    rmSync(env.base, { recursive: true, force: true });
  }
});

test("no Antigravity config home is an error, and a T3 folder without config is not a home", () => {
  const env = setup({ gemini: false, t3: [] });
  try {
    mkdirSync(join(env.home, ".t3/userdata/providers/antigravity", HASH_A), { recursive: true });
    for (const args of [[], ["--check"]]) {
      const result = run(env, ...args);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /no Antigravity config home/);
    }
  } finally {
    rmSync(env.base, { recursive: true, force: true });
  }
});

test("an unknown option is a usage error", () => {
  const env = setup();
  try {
    assert.equal(run(env, "--force").status, 2);
  } finally {
    rmSync(env.base, { recursive: true, force: true });
  }
});
