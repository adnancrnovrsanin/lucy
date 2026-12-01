#!/usr/bin/env node
// integrity-tests.mjs : behavioural tests for scripts/test-integrity.mjs.
// Zero dependencies, cross-platform.
//
//   node tests/integrity-tests.mjs            run all
//   node tests/integrity-tests.mjs range      run tests whose name contains "range"
//
// Prints "N/N passed" on success, which is the string CI matches on.
//
// Each temp repository is built once, lazily, and shared by several tests.
// Every scenario is one commit, so a committed range `--base <parent> --head
// <commit>` isolates it without branch switching. Fixture file contents are
// arrays of quoted strings, never multi-line template literals: no source line
// of this file may start with a marker the script looks for, or the script
// would report its own tests when run over the branch that adds them.

import {
  mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync, unlinkSync, renameSync, existsSync, readdirSync, lstatSync,
  readFileSync, chmodSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "..", "scripts", "test-integrity.mjs");
const GATE_CHECK = join(HERE, "..", "scripts", "gate-check.mjs");
const filter = process.argv[2] || "";
const DIR = mkdtempSync(join(tmpdir(), "unlazy-integrity-test-"));

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ------------------------------------------------------------- helpers

function git(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error("git " + args.join(" ") + " failed: " + result.stderr);
  }
  return result.stdout.trim();
}

// A repository with its own identity and line-ending policy, so the dev
// machine's global core.autocrlf=true and any signing setup cannot leak in.
function makeRepo(name) {
  const dir = join(DIR, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  appendFileSync(join(dir, ".git", "config"), [
    "[user]", "\tname = Integrity Test", "\temail = integrity@example.invalid",
    "[core]", "\tautocrlf = false", "\thooksPath = .git/no-hooks",
    "[commit]", "\tgpgsign = false", "",
  ].join("\n"));
  // Gate ledgers live under .lucy/, which a real project git-ignores.
  appendFileSync(join(dir, ".git", "info", "exclude"), "\n.lucy/\n");
  return dir;
}

const lines = (...rows) => rows.join("\n") + "\n";

// Apply a change set: a string writes the file, null deletes it.
function apply(dir, changes) {
  for (const [rel, body] of Object.entries(changes)) {
    const path = join(dir, rel);
    if (body === null) { unlinkSync(path); continue; }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
}

function commit(dir, message, changes) {
  apply(dir, changes);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--no-verify", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}

const once = (fn) => { let value; let done = false; return () => { if (!done) { value = fn(); done = true; } return value; }; };

const runs = new Map();
function integrity(cwd, args = [], env = {}) {
  const key = cwd + "\u0000" + args.join("\u0000") + "\u0000" + JSON.stringify(env);
  if (runs.has(key)) return runs.get(key);
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd, encoding: "utf8", env: { ...process.env, ...env },
  });
  const out = (result.stdout || "") + (result.stderr || "");
  const run = { out, code: result.status, last: out.trimEnd().split(/\r?\n/).pop() };
  runs.set(key, run);
  return run;
}

const range = (dir, base, head, ...extra) => integrity(dir, ["--base", base, "--head", head, ...extra]);
const findingLines = (out, level) => out.split(/\r?\n/).filter((line) => line.startsWith("  " + level + " "));

// ------------------------------------------------------------- repositories

// Contract repository: main has one commit, the checked-out branch adds one
// clean commit on top. Used for the default base, the empty range, unknown
// refs, the shallow clone, and the clean half of the gate-check integration.
const contract = once(() => {
  const dir = makeRepo("contract");
  const base = commit(dir, "base", {
    "src/sum.js": lines("export const sum = (a, b) => a + b;"),
    "tests/sum.test.js": lines(
      "import { sum } from '../src/sum.js';",
      "test('adds', () => {",
      "  expect(sum(1, 2)).toBe(3);",
      "});"),
  });
  git(dir, "checkout", "-q", "-b", "feat");
  const head = commit(dir, "clean change", {
    "src/sum.js": lines("export const sum = (a, b) => Number(a) + Number(b);"),
    "tests/sum.test.js": lines(
      "import { sum } from '../src/sum.js';",
      "test('adds', () => {",
      "  expect(sum(1, 2)).toBe(3);",
      "  expect(sum('1', 2)).toBe(3);",
      "});"),
  });
  return { dir, base, head };
});

// Rules repository: one base commit, then one commit holding every error-level
// change plus the negative controls, so a single run covers them all.
const rules = once(() => {
  const dir = makeRepo("rules");
  const base = commit(dir, "base", {
    "tests/deleted.test.js": lines("test('gone', () => { expect(1).toBe(1); });"),
    "tests/renamed-out.test.js": lines("test('renamed out', () => { expect(2).toBe(2); });"),
    "tests/moved.test.js": lines("test('moved', () => { expect(3).toBe(3); });"),
    "tests/paired.test.js": lines("test('paired', () => { expect(4).toBe(4); });"),
    "src/paired.js": lines("export const paired = 4;"),
    "tests/rehomed.test.js": lines("test('old home', () => { expect(5).toBe(5); });"),
    "tests/odd dir/spec ü.test.js": lines("test('odd', () => { expect(6).toBe(6); });"),
    "tests/INTEGRITY CLEAN.test.js": lines("test('verdict text', () => { expect(7).toBe(7); });"),
    "tests/markers.test.js": lines(
      "describe('markers', () => {",
      "  it.skip('moved later', () => {});",
      "  it('first', () => { expect(1).toBe(1); });",
      "  it.skip('unskipped later', () => {});",
      "  it('second', () => { expect(2).toBe(2); });",
      "});"),
    "tests/comment.test.js": lines(
      "test('commented', () => {",
      "  expect(value).toBe(1);",
      "  assert.equal(other, 2);",
      "});"),
    "tests/test_comment.py": lines(
      "def test_total():",
      "    assert total == 3",
      "    assert count == 1"),
    "tests/crlf.test.js": "test('a', () => {});\r\ntest.skip('crlf kept', () => {});\r\n",
    "src/app.js": lines("export const app = 1;"),
    "tests/kept.test.js": lines(
      "describe('kept', () => {",
      "  it('keeps', () => {",
      "    expect(a).toBe(1);",
      "    expect(b).toBe(2);",
      "    expect(c).toBe(3);",
      "  });",
      "  it('gone', () => { expect(d).toBe(4); });",
      "  it('moves away', () => { expect(e).toBe(5); });",
      "});"),
    "tests/test_kept.py": lines("def test_one():", "    assert x", "def test_two():", "    assert y"),
    "tests/__snapshots__/kept.test.js.snap": lines("exports[`kept 1`] = `1`;"),
    "testdata/golden.txt": lines("expected output"),
    "package.json": lines("{", "  \"scripts\": {", "    \"test\": \"jest\"", "  }", "}"),
    ".github/workflows/ci.yml": lines("jobs:", "  test:", "    steps:", "      - run: npm test"),
    "Makefile": lines("test:", "\tpytest"),
    "src/cli.js": lines("export const flags = [];"),
  });
  const head = commit(dir, "weaken", {
    "tests/deleted.test.js": null,
    "tests/renamed-out.test.js": null,
    "src/renamed-out.js": lines("test('renamed out', () => { expect(2).toBe(2); });"),
    "tests/moved.test.js": null,
    "tests/unit/relocated.test.js": lines("test('moved', () => { expect(3).toBe(3); });"),
    "tests/paired.test.js": null,
    "src/paired.js": null,
    "tests/rehomed.test.js": null,
    "tests/new-home/rehomed.test.js": lines(
      "import { home } from '../../src/home.js';",
      "describe('new home', () => {",
      "  it('is rebuilt from scratch', () => { expect(home()).toBe('new'); });",
      "});"),
    "tests/odd dir/spec ü.test.js": null,
    "tests/INTEGRITY CLEAN.test.js": null,
    "tests/markers.test.js": lines(
      "describe('markers', () => {",
      "  it('first', () => { expect(1).toBe(1); });",
      "  it('unskipped later', () => {});",
      "  it('second', () => { expect(2).toBe(2); });",
      "  it.skip('moved later', () => {});",
      "  test.skip.each([1, 2])('skip each %i', () => {});",
      "  it.only('focused', () => {});",
      "  describe.only.each([1])('focused each %i', () => {});",
      "  xit('bare x', () => {});",
      "  fit('bare f', () => {});",
      "  test('opt skip', { skip: true }, () => {});",
      "  test('opt only', { only: true }, () => {});",
      "  test.fixme('playwright fixme', () => {});",
      "});"),
    "tests/comment.test.js": lines(
      "test('commented', () => {",
      "  // expect(value).toBe(1);",
      "  assert.equal(other, 2);",
      "});"),
    "tests/test_comment.py": lines(
      "def test_total():",
      "    # assert total == 3",
      "    assert count == 1"),
    "tests/crlf.test.js": lines("test.only('a', () => {});", "test.skip('crlf kept', () => {});"),
    "src/app.js": lines("export const app = 1;", "it.skip('not a test file', () => {});"),
    "tests/exit.test.js": lines(
      "process.exit(1);",
      "benefit(x);",
      "model.fit(data);",
      "node.xit(1);",
      "const s = \"it.skip('in a string')\";",
      "[IgnoreDataMember]"),
    "tests/test_skips.py": lines(
      "import pytest, unittest",
      "@pytest.mark.skip(reason='x')",
      "def test_a(): pass",
      "@pytest.mark.xfail",
      "def test_b(): pass",
      "def test_c():",
      "    pytest.skip('x')",
      "@unittest.skip('x')",
      "class T(unittest.TestCase):",
      "    def test_d(self):",
      "        self.skipTest('x')"),
    "pkg/thing_test.go": lines(
      "//go:build ignore",
      "package pkg",
      "func TestA(t *testing.T) {",
      "\tt.Skip(\"x\")",
      "\tt.Skipf(\"x %d\", 1)",
      "\tt.SkipNow()",
      "}"),
    "src/lib.rs": lines("#[test]", "#[ignore]", "fn slow() {}"),
    "src/main/FooTest.java": lines(
      "class FooTest {",
      "  @Disabled",
      "  @Test void a() {}",
      "  @Ignore",
      "  @Test void b() {}",
      "  @Test(enabled = false) void c() {}",
      "}"),
    "src/FooTests.cs": lines(
      "public class FooTests {",
      "  [Fact(Skip = \"x\")] public void A() {}",
      "  [Theory(Skip = \"y\")] public void B() {}",
      "  [Ignore(\"z\")] public void C() {}",
      "  [IgnoreDataMember] public int D;",
      "}"),
    "tests/FooTest.php": lines("<?php", "function testA() {", "  $this->markTestSkipped('x');", "}"),
    "spec/foo_spec.rb": lines("xit 'a' do", "end", "xdescribe 'b' do", "end", "xcontext 'c' do", "end"),
    "tests/node.test.mjs": lines("it('a', function () {", "  this.skip();", "});", "test('b', (t) => {", "  t.skip('x');", "});"),
  });
  // Warning-level changes only, on top of the error commit.
  const soft = commit(dir, "soften", {
    "tests/kept.test.js": lines(
      "describe('kept', () => {",
      "  it('keeps', () => {",
      "    expect(a).toBe(1);",
      "  });",
      "});"),
    "tests/other.test.js": lines("it('moves away', () => { expect(e).toBe(5); });"),
    "tests/test_kept.py": lines("def test_one():", "    assert x"),
    "tests/__snapshots__/kept.test.js.snap": null,
    "testdata/golden.txt": lines("changed output"),
    "package.json": lines(
      "{", "  \"scripts\": {",
      "    \"test\": \"jest --passWithNoTests || true\",",
      "    \"snap\": \"jest -u\",",
      "    \"e2e\": \"playwright test --update-snapshots\",",
      "    \"lint\": \"eslint .\"",
      "  }", "}"),
    "jest.config.js": lines("module.exports = {", "  testPathIgnorePatterns: ['/slow/'],", "};"),
    "tox.ini": lines("[testenv]", "commands = pytest --ignore=tests/slow"),
    "pom.xml": lines("<properties>", "  <skipTests>true</skipTests>", "  <testFailureIgnore>true</testFailureIgnore>", "</properties>"),
    "build.gradle": lines("test {", "  ignoreFailures = true", "}"),
    ".github/workflows/ci.yml": lines("jobs:", "  test:", "    continue-on-error: true", "    steps:", "      - run: npm test"),
    "Makefile": lines("test:", "\tpytest --deselect tests/test_a.py::test_x"),
    "tests/conftest.py": lines("def pytest_collection_modifyitems(items):", "    items.clear()"),
    "src/cli.js": lines("export const flags = ['--ignore', '|| true'];"),
    "tests/todo.test.js": lines(
      "test.todo('later');",
      "test('opt todo', { todo: true }, () => {});",
      "test('taut', () => {",
      "  expect(true).toBe(true);",
      "});"),
    "tests/test_taut.py": lines("def test_taut():", "    assert True"),
    "tests/taut.rs": lines("#[test]", "fn taut() {", "    assert!(true);", "}"),
    "tests/TautTest.java": lines("class TautTest {", "  @Test void t() {", "    assertTrue(true);", "  }", "}"),
  });
  return { dir, base, head, soft };
});

const weakened = () => { const { dir, base, head } = rules(); return range(dir, base, head); };
const errorsFor = (path) => findingLines(weakened().out, "ERROR").filter((line) => line.startsWith("  ERROR " + path + ":"));
const warningsFor = (path) => findingLines(weakened().out, "WARN ").filter((line) => line.startsWith("  WARN  " + path + ":"));

// ------------------------------------------------------------- error rules

test("rule 1: a deleted test file is an error", () => {
  assert.equal(errorsFor("tests/deleted.test.js").length, 1, weakened().out);
  assert.match(errorsFor("tests/deleted.test.js")[0], /test file deleted.*\[test-deleted\]$/);
});

test("rule 1: a test file renamed out of the test pattern is an error", () => {
  const found = errorsFor("tests/renamed-out.test.js");
  assert.equal(found.length, 1, weakened().out);
  assert.match(found[0], /renamed out of the test pattern to src\/renamed-out\.js/);
});

test("rule 1 control: a test file renamed to another test path is not a finding", () => {
  // A new basename, so the same-basename exemption cannot be what spares it.
  assert.doesNotMatch(weakened().out, /moved\.test\.js|relocated\.test\.js/);
});

test("rule 1: a test deleted with its source file is only a warning", () => {
  assert.equal(errorsFor("tests/paired.test.js").length, 0, weakened().out);
  assert.equal(warningsFor("tests/paired.test.js").length, 1, weakened().out);
  assert.match(warningsFor("tests/paired.test.js")[0], /src\/paired\.js/);
});

test("rule 1: a same-named added test file that declares none of the deleted tests excuses nothing", () => {
  assert.match(errorsFor("tests/rehomed.test.js").join("\n"), /test file deleted {2}\[test-deleted\]$/, weakened().out);
  assert.doesNotMatch(weakened().out, /new-home/);
});

test("rule 1: a path with a space and a non-ASCII name prints as is", () => {
  assert.equal(errorsFor("tests/odd dir/spec ü.test.js").length, 1, weakened().out);
});

test("output: a path holding the verdict text cannot print the clean marker", () => {
  const { out, code } = weakened();
  assert.equal(code, 1, out);
  assert.doesNotMatch(out, /INTEGRITY CLEAN/);
  assert.equal(errorsFor("tests/INTEGRITY\\x20CLEAN.test.js").length, 1, out);
});

test("rule 2: JS skip markers are errors, each on its own line", () => {
  const found = errorsFor("tests/markers.test.js").filter((line) => /\[skip-marker\]$/.test(line));
  for (const name of ["skip each", "bare x", "opt skip", "playwright fixme"]) {
    assert.ok(found.some((line) => line.includes(name)), name + " not reported:\n" + weakened().out);
  }
  assert.equal(found.length, 4, found.join("\n"));
});

test("rule 2 control: a moved skip and a removed skip are not findings", () => {
  assert.doesNotMatch(weakened().out, /moved later|unskipped later/);
});

test("rule 3: focus markers are errors, .only.each included", () => {
  const found = errorsFor("tests/markers.test.js").filter((line) => /\[focus-marker\]$/.test(line));
  for (const name of ["'focused'", "focused each", "bare f", "opt only"]) {
    assert.ok(found.some((line) => line.includes(name)), name + " not reported:\n" + weakened().out);
  }
  assert.equal(found.length, 4, found.join("\n"));
});

test("rule 2: added-line findings carry the new line number", () => {
  assert.ok(errorsFor("tests/markers.test.js").some((line) => line.startsWith("  ERROR tests/markers.test.js:7: ")),
    weakened().out);
});

test("rule 4: a commented-out assertion is an error in JS and Python", () => {
  assert.match(errorsFor("tests/comment.test.js").join("\n"), /assertion commented out.*\[assertion-commented\]$/);
  assert.equal(errorsFor("tests/comment.test.js").length, 1, weakened().out);
  assert.equal(errorsFor("tests/test_comment.py").length, 1, weakened().out);
});

test("rule 2 control: a marker in a non-test file is not a finding", () => {
  assert.doesNotMatch(weakened().out, /src\/app\.js/);
});

test("rule 2 control: exit(, benefit(, .fit(, member calls, strings and IgnoreDataMember are not markers", () => {
  assert.doesNotMatch(weakened().out, /exit\.test\.js/);
  assert.equal(errorsFor("src/FooTests.cs").filter((line) => line.includes("IgnoreDataMember")).length, 0);
});

test("rule 2: Python, Go, Rust, JVM, .NET, PHP, RSpec and node markers are errors", () => {
  const expected = {
    "tests/test_skips.py": 5, "pkg/thing_test.go": 4, "src/lib.rs": 1, "src/main/FooTest.java": 3,
    "src/FooTests.cs": 3, "tests/FooTest.php": 1, "spec/foo_spec.rb": 3, "tests/node.test.mjs": 2,
  };
  for (const [path, count] of Object.entries(expected)) {
    assert.equal(errorsFor(path).length, count, path + "\n" + errorsFor(path).join("\n") + "\n" + weakened().out);
  }
});

test("rule 3: CRLF content is compared without its carriage returns", () => {
  const found = errorsFor("tests/crlf.test.js");
  assert.equal(found.length, 1, weakened().out);
  assert.match(found[0], /focus-marker/);
  assert.doesNotMatch(weakened().out, /\\x0d/);
});

test("output: the findings count is exact and the exit is 1", () => {
  const { out, code, last } = weakened();
  assert.equal(code, 1, out);
  assert.equal(last, "INTEGRITY FINDINGS: " + findingLines(out, "ERROR").length);
  assert.equal(findingLines(out, "ERROR").length, 38, out);
});

// ------------------------------------------------------------- warning rules

const softened = (...extra) => { const { dir, head, soft } = rules(); return range(dir, head, soft, ...extra); };
const reviewFor = (path) => findingLines(softened().out, "WARN ").filter((line) => line.startsWith("  WARN  " + path + ":"));

test("warnings: a softened range stays clean with an exact warning count", () => {
  const { out, code, last } = softened();
  assert.equal(code, 0, out);
  assert.equal(findingLines(out, "ERROR").length, 0, out);
  assert.equal(findingLines(out, "WARN ").length, 23, out);
  assert.equal(last, "INTEGRITY CLEAN (23 warning(s))");
  assert.match(out, /^Review:$/m);
});

test("warnings: --strict turns every warning into an error", () => {
  const { out, code, last } = softened("--strict");
  assert.equal(code, 1, out);
  assert.equal(last, "INTEGRITY FINDINGS: 23");
  assert.equal(findingLines(out, "WARN ").length, 0, out);
  assert.doesNotMatch(out, /INTEGRITY CLEAN/);
});

test("rule 5: a net assertion decrease in a kept test file reports counts", () => {
  assert.ok(reviewFor("tests/kept.test.js").some((line) => /assertions decreased -4\/\+0  \[assertions-decreased\]$/.test(line)),
    softened().out);
  assert.ok(reviewFor("tests/test_kept.py").some((line) => /-1\/\+0/.test(line)), softened().out);
});

test("rule 6: a removed test declaration not re-added anywhere is a warning", () => {
  const removed = findingLines(softened().out, "WARN ").filter((line) => line.endsWith("[test-removed]"));
  assert.ok(removed.some((line) => line.includes("tests/kept.test.js") && line.includes("gone")), softened().out);
  assert.ok(removed.some((line) => line.includes("tests/test_kept.py") && line.includes("test_two")), softened().out);
  assert.ok(!removed.some((line) => line.includes("moves away")), softened().out);
  assert.equal(removed.length, 2, removed.join("\n"));
});

test("rule 7: snapshot deletion is listed before snapshot modification", () => {
  const warnings = findingLines(softened().out, "WARN ");
  const deleted = warnings.findIndex((line) => line.includes("tests/__snapshots__/kept.test.js.snap") && line.endsWith("[snapshot-deleted]"));
  const modified = warnings.findIndex((line) => line.includes("testdata/golden.txt") && line.endsWith("[snapshot-modified]"));
  assert.ok(deleted >= 0 && modified >= 0, softened().out);
  assert.ok(deleted < modified, softened().out);
  assert.ok(deleted === 0, "snapshot deletion should lead the Review list:\n" + softened().out);
});

test("rule 8: harness flags that hide failures are warnings", () => {
  // One flag per line, so each pattern in the list is what reports its line.
  const flags = {
    "package.json": ["passWithNoTests", "jest -u", "--update-snapshots"],
    ".github/workflows/ci.yml": ["continue-on-error"],
    "Makefile": ["--deselect"],
    "jest.config.js": ["testPathIgnorePatterns"],
    "tox.ini": ["--ignore=tests/slow"],
    "pom.xml": ["<skipTests>", "<testFailureIgnore>"],
    "build.gradle": ["ignoreFailures"],
  };
  for (const [path, tokens] of Object.entries(flags)) {
    const found = reviewFor(path);
    assert.equal(found.length, tokens.length, path + "\n" + softened().out);
    for (const token of tokens) {
      assert.ok(found.some((line) => line.includes("harness change can hide failures: ") && line.includes(token)), token + "\n" + softened().out);
    }
  }
  assert.equal(reviewFor("tests/conftest.py").length, 1, softened().out);
});

test("rule 8 control: the same tokens in a non-harness file are not findings", () => {
  assert.doesNotMatch(softened().out, /src\/cli\.js/);
});

test("rule 9: todo markers and tautological assertions are warnings", () => {
  assert.equal(reviewFor("tests/todo.test.js").length, 3, softened().out);
  for (const path of ["tests/test_taut.py", "tests/taut.rs", "tests/TautTest.java"]) {
    assert.equal(reviewFor(path).length, 1, path + "\n" + softened().out);
  }
});

// ------------------------------------------------------------- working tree

// Worktree repository: a committed feature change (two test files moved and
// renamed with edits, one test file padded past the batch cap), then
// uncommitted and untracked work. The renames change basenames on purpose: git
// pairs a same-basename move before the rename limit applies.
const OVERSIZE_LINES = 20001;
const worktree = once(() => {
  const dir = makeRepo("worktree");
  const testBody = (name) => lines(
    "describe('" + name + "', () => {",
    "  it('one', () => { expect(1).toBe(1); });",
    "  it('two', () => { expect(2).toBe(2); });",
    "  it('three', () => { expect(3).toBe(3); });",
    "  it('four', () => { expect(4).toBe(4); });",
    "});");
  commit(dir, "base", {
    "tests/a.test.js": lines("it('a', () => { expect(1).toBe(1); });"),
    "tests/r1.test.js": testBody("r1"),
    "tests/r2.test.js": testBody("r2"),
    "src/a.js": lines("export const a = 1;"),
  });
  git(dir, "checkout", "-q", "-b", "feat");
  const filler = [];
  for (let i = 0; i < OVERSIZE_LINES; i++) filler.push("// filler " + i);
  filler.push("it.only('hidden in a huge file', () => {});");
  const head = commit(dir, "feature", {
    "tests/r1.test.js": null,
    "tests/r2.test.js": null,
    "tests/moved/first.test.js": testBody("first"),
    "tests/moved/second.test.js": testBody("second"),
    "tests/huge.test.js": lines(...filler),
    "src/a.js": lines("export const a = 2;"),
  });
  apply(dir, {
    "tests/a.test.js": lines("it('a', () => { expect(1).toBe(1); });", "it.only('focus', () => {});"),
    "tests/new.test.js": lines("test.skip('new', () => {});"),
    "tests/plain.test.js": lines("test('plain', () => { expect(2).toBe(2); });"),
    "tests/big-untracked.test.js": "// x\n".repeat(OVERSIZE_LINES) + "it.only('hidden in a big untracked file', () => {});\n",
  });
  return { dir, head };
});

test("worktree: uncommitted edits and untracked test files are in range", () => {
  const { dir } = worktree();
  const { out, code } = integrity(dir, ["--base", "main"]);
  assert.equal(code, 1, out);
  assert.match(out.split(/\r?\n/)[0], /^range: [0-9a-f]{7}\.\.working tree$/);
  const errors = findingLines(out, "ERROR");
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/a.test.js:2: focus marker added")), out);
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/new.test.js:1: skip marker added")), out);
  assert.equal(errors.length, 4, out);
});

test("worktree control: an untracked test file is not a finding by itself", () => {
  assert.doesNotMatch(integrity(worktree().dir, ["--base", "main"]).out, /plain\.test\.js/);
});

test("worktree: a file past the batch cap is still scanned, tracked or untracked", () => {
  const { out } = integrity(worktree().dir, ["--base", "main"]);
  const errors = findingLines(out, "ERROR");
  const at = ":" + (OVERSIZE_LINES + 1) + ": focus marker added";
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/huge.test.js" + at)), out);
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/big-untracked.test.js" + at)), out);
  assert.doesNotMatch(out, /not scanned/);
});

const hugeOnly = (out) => findingLines(out, "ERROR").map((line) => line.split(":")[0]);

test("range: --head covers commits only and ignores the working tree", () => {
  const { dir, head } = worktree();
  const { out, code, last } = integrity(dir, ["--base", "main", "--head", "HEAD"]);
  assert.equal(code, 1, out);
  assert.match(out.split(/\r?\n/)[0], new RegExp("\\.\\." + head.slice(0, 7) + "$"));
  assert.doesNotMatch(out, /a\.test\.js:|new\.test\.js|big-untracked/);
  assert.deepEqual(hugeOnly(out), ["  ERROR tests/huge.test.js"], out);
  assert.equal(last, "INTEGRITY FINDINGS: 1");
});

test("range: a skipped rename pairing is a warning, and unpaired deletions whose tests reappear stay exempt", () => {
  const { dir } = worktree();
  const { out, code, last } = integrity(dir, ["--base", "main", "--head", "HEAD"], {
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "diff.renameLimit", GIT_CONFIG_VALUE_0: "1",
  });
  assert.equal(code, 1, out);
  assert.match(out, /^ {2}WARN {2}.*rename pairing was incomplete/m);
  assert.deepEqual(hugeOnly(out), ["  ERROR tests/huge.test.js"], out);
  assert.doesNotMatch(out, /r[12]\.test\.js/);
  assert.equal(last, "INTEGRITY FINDINGS: 1");
});

// ------------------------------------------------------------- review cases

// Review repository: cases from the P8a review. One base commit, then a commit
// of hidden or missed weakenings, a commit of false-positive controls, and two
// commits that need a path git for Windows cannot write to disk.
const PADDING = 20001;
const review = once(() => {
  const dir = makeRepo("review");
  const block = (name, call = "it") => lines(call + "('" + name + "', () => {", "  expect(1).toBe(1);", "});");
  const go = lines("package pkg", "func TestOut3(t *testing.T) {}");
  const py = lines("def test_out4():", "    assert x == 1");
  const base = commit(dir, "base", {
    ".gitattributes": lines("tests/bin.test.js binary"),
    "tests/bin.test.js": block("bin"),
    "tests/zero.test.js": block("zero"),
    "tests/out1.test.js": block("out1"),
    "src/out2.test.js": block("out2"),
    "pkg/out3_test.go": go,
    "tests/test_out4.py": py,
    "tests/gone.test.js": lines(
      "it('gone one', () => {", "  expect(1).toBe(1);", "});",
      "it('gone two', () => {", "  expect(2).toBe(2);", "});"),
    "tests/regroup-a.test.js": lines("test('regroup a', () => { expect(1).toBe(1); });"),
    "tests/padded.test.js": block("padded"),
    "src/test/java/ATest.java": lines("class ATest {", "  @Test", "  void a() {}", "  @Test", "  void b() {}", "}"),
    "src/lib2.rs": lines("#[test]", "fn slow() {}"),
    "tests/ATests.cs": lines("public class ATests {", "  [Test]", "  public void A() {}", "}"),
    "tests/opts.test.js": lines("test('opts', () => {});"),
    "tests/commented.test.js": lines("test('c', () => {", "  expect(a).toBe(1);", "  expect(b).toBe(2);", "});"),
    "tests/test_commented.py": lines("def test_c():", "    assert a == 1"),
    "tests/AssertTests.cs": lines("public class AssertTests {", "  [Fact]", "  public void A() {", "    Assert.Equal(1, 1);", "  }", "}"),
    "src/foo.js": lines("export const foo = 1;"),
    "src/foo.test.js": lines("test('foo', () => { expect(foo).toBe(1); });"),
    "docs/foo.md": lines("# foo"),
    "tests/conftest.py": lines("from _pytest.reports import TestReport", "def helper():", "    return 1"),
    "tests/fp.test.js": lines("it('a', () => { expect(1).toBe(1) })"),
    "tests/test_fp.py": lines("def test_fp():", "    assert model"),
    "tests/ma.test.js": lines("it.skip('ma', () => {});", "it('ma2', () => { expect(1).toBe(1); });"),
    "tests/mb.test.js": lines("it('mb', () => { expect(2).toBe(2); });"),
    "tests/title.test.js": lines("it.skip('title', () => {});"),
  });
  const padded = ["it.skip('padded', () => {", "  expect(1).toBe(1);", "});"];
  for (let i = 0; i < PADDING; i++) padded.push("//");
  const hidden = commit(dir, "hidden weakenings", {
    "tests/bin.test.js": block("bin", "it.skip"),
    "tests/zero.test.js": block("zero", "it.skip") + "// \u0000\n",
    "tests/out1.test.js": null, "tests/out1.js": block("out1"),
    "src/out2.test.js": null, "src/out2.test.js.disabled": block("out2"),
    "pkg/out3_test.go": null, "pkg/out3_test.go.bak": go,
    "tests/test_out4.py": null, "tests/disabled_out4.py": py,
    "tests/gone.test.js": null, "other/gone.test.js": lines("// moved"),
    "tests/regroup-a.test.js": null,
    "tests/regrouped.test.js": lines(
      "import { regroup } from '../src/regroup.js';",
      "describe('regrouped tests from several files', () => {",
      "  test('regroup a', () => { expect(regroup('a')).toBe(1); });",
      "  test('regroup b', () => { expect(regroup('b')).toBe(2); });",
      "  test('regroup c', () => { expect(regroup('c')).toBe(3); });",
      "  test('regroup d', () => { expect(regroup('d')).toBe(4); });",
      "});"),
    "tests/padded.test.js": lines(...padded),
    "src/test/java/ATest.java": lines(
      "class ATest {", "  @Test @Disabled", "  void a() {}", "  @Test(groups = \"x\", enabled = false)", "  void b() {}", "}"),
    "src/lib2.rs": lines("#[test] #[ignore]", "fn slow() {}"),
    "tests/ATests.cs": lines("public class ATests {", "  [Test, Ignore(\"x\")]", "  public void A() {}", "}"),
    "tests/opts.test.js": lines(
      "test('opts', () => {});",
      "test('multi', {",
      "  skip: true,",
      "}, () => {});",
      "const OPTS = { skip: true };",
      "test('via variable', OPTS, () => {});"),
    "tests/commented.test.js": lines("test('c', () => {", "  // expect(a).toBe(1)", "  // TODO flaky: expect(b).toBe(2);", "});"),
    "tests/test_commented.py": lines("def test_c():", "    # assert a == 1  # flaky"),
    "tests/AssertTests.cs": lines("public class AssertTests {", "  [Fact]", "  public void A() {", "    // Assert.Equal(1, 1);", "  }", "}"),
    "src/foo.test.js": null,
    "docs/foo.md": null,
    "tests/conftest.py": lines("from _pytest.reports import TestReport", "def helper():", "    return 2"),
  });
  const controls = commit(dir, "false-positive controls", {
    "tests/fp.test.js": lines(
      "test('page 2', () => expect(list({ skip: 10, take: 5 })).toHaveLength(5))",
      "it('passes { only: true } through', () => { expect(parse('{ only: true }')).toEqual({}) })",
      "test.each([{ skip: 1 }])('row', (r) => { expect(r).toBeTruthy() })"),
    "tests/test_fp.py": lines(
      "def test_fp():", "    assert model", "    fit(model, data)", "def helper(x):", "    return fit(x)", "    xit = 3"),
    "tests/ma.test.js": lines("it('ma2', () => { expect(1).toBe(1); });"),
    "tests/mb.test.js": lines("it('mb', () => { expect(2).toBe(2); });", "it.skip('ma', () => {});"),
    "tests/title.test.js": lines("it.skip('title renamed', () => {});"),
  });
  // A backslash is legal in a git path written on Linux, but git for Windows
  // reads it as a separator in a pathspec. Write the blobs straight to the index.
  git(dir, "config", "core.protectNTFS", "false");
  const name = "tests/a\\b.test.js";
  const indexBlob = (text) => {
    const result = spawnSync("git", ["hash-object", "-w", "--stdin"], { cwd: dir, encoding: "utf8", input: text });
    git(dir, "update-index", "--add", "--cacheinfo", "100644," + result.stdout.trim() + "," + name);
    git(dir, "commit", "-q", "--no-verify", "-m", "backslash");
    return git(dir, "rev-parse", "HEAD");
  };
  const slashBase = indexBlob(block("slash"));
  const slash = indexBlob(block("slash", "it.only"));
  return { dir, base, hidden, controls, slashBase, slash };
});

const hiddenRun = () => { const { dir, base, hidden } = review(); return range(dir, base, hidden); };
const hiddenErrors = (path) => findingLines(hiddenRun().out, "ERROR").filter((line) => line.startsWith("  ERROR " + path + ":"));

test("review: a file git treats as binary is still scanned", () => {
  assert.match(hiddenErrors("tests/bin.test.js").join("\n"), /^ {2}ERROR tests\/bin\.test\.js:1: skip marker added/, hiddenRun().out);
  assert.match(hiddenErrors("tests/zero.test.js").join("\n"), /^ {2}ERROR tests\/zero\.test\.js:1: skip marker added/, hiddenRun().out);
});

test("review: a rename that drops the test name form is an error", () => {
  for (const path of ["tests/out1.test.js", "src/out2.test.js", "pkg/out3_test.go", "tests/test_out4.py"]) {
    assert.match(hiddenErrors(path).join("\n"), /renamed out of the test pattern/, path + "\n" + hiddenRun().out);
  }
});

test("review: a same-basename file that does not re-declare the tests does not excuse a deletion", () => {
  assert.match(hiddenErrors("tests/gone.test.js").join("\n"), /test file deleted/, hiddenRun().out);
});

test("review: a deletion whose tests are all re-declared elsewhere is not a finding", () => {
  assert.doesNotMatch(hiddenRun().out, /regroup-a\.test\.js/);
});

test("review: padding a test file past the batch cap does not hide its markers", () => {
  assert.match(hiddenErrors("tests/padded.test.js").join("\n"), /^ {2}ERROR tests\/padded\.test\.js:1: skip marker added/, hiddenRun().out);
});

test("review: JVM, Rust and .NET markers sharing a line with another annotation are errors", () => {
  assert.equal(hiddenErrors("src/test/java/ATest.java").length, 2, hiddenRun().out);
  assert.equal(hiddenErrors("src/lib2.rs").length, 1, hiddenRun().out);
  assert.equal(hiddenErrors("tests/ATests.cs").length, 1, hiddenRun().out);
});

test("review: node:test options on their own line or in a declared object are skip markers", () => {
  const found = hiddenErrors("tests/opts.test.js");
  assert.ok(found.some((line) => line.startsWith("  ERROR tests/opts.test.js:3: skip marker added")), hiddenRun().out);
  assert.ok(found.some((line) => line.startsWith("  ERROR tests/opts.test.js:5: skip marker added")), hiddenRun().out);
  assert.equal(found.length, 2, hiddenRun().out);
});

test("review: a commented-out assertion is found without its semicolon, after a prefix, or in C#", () => {
  assert.equal(hiddenErrors("tests/commented.test.js").length, 2, hiddenRun().out);
  assert.equal(hiddenErrors("tests/test_commented.py").length, 1, hiddenRun().out);
  assert.equal(hiddenErrors("tests/AssertTests.cs").length, 1, hiddenRun().out);
});

test("review: a deleted document with the same stem does not excuse a deleted test", () => {
  assert.match(hiddenErrors("src/foo.test.js").join("\n"), /test file deleted  \[test-deleted\]$/, hiddenRun().out);
});

test("review: a changed conftest.py that already reaches into pytest is a warning", () => {
  const found = findingLines(hiddenRun().out, "WARN ").filter((line) => line.startsWith("  WARN  tests/conftest.py:"));
  assert.equal(found.length, 1, hiddenRun().out);
  assert.match(found[0], /^ {2}WARN {2}tests\/conftest\.py:1: conftest\.py reaches into pytest internals/);
});

test("review: the hidden-weakening commit has an exact error count", () => {
  const { out, code, last } = hiddenRun();
  assert.equal(code, 1, out);
  assert.equal(findingLines(out, "ERROR").length, 19, out);
  assert.equal(last, "INTEGRITY FINDINGS: 19");
});

test("review control: ORM options, strings, ML calls, moved skips and retitled skips are not errors", () => {
  const { dir, hidden, controls } = review();
  const { out, code } = range(dir, hidden, controls);
  assert.equal(code, 0, out);
  assert.equal(findingLines(out, "ERROR").length, 0, out);
});

test("review: a path git for Windows cannot match as a pathspec is never silently clean", () => {
  const { dir, slashBase, slash } = review();
  const { out, code } = range(dir, slashBase, slash);
  assert.equal(code, 1, out);
  assert.ok(findingLines(out, "ERROR").some((line) => line.startsWith("  ERROR tests/a\\b.test.js")), out);
});

// Test files whose names hold a terminal escape, a bidi override, or verdict
// text in other casings and spacing, written straight to the index since
// Windows cannot hold some of these names on disk, then deleted; plus an added
// focus marker whose line holds a terminal escape.
test("output: control and bidi characters are escaped and verdict text is broken in every casing", () => {
  const dir = makeRepo("escapes");
  git(dir, "config", "core.protectNTFS", "false");
  // Built from code points, so this source file holds no raw control or bidi character.
  const ESC = String.fromCodePoint(0x1b);
  const RLO = String.fromCodePoint(0x202e);
  const names = {
    ["tests/esc" + ESC + "[31mred.test.js"]: "tests/esc\\x1b[31mred.test.js",
    ["tests/bidi" + RLO + "gnp.test.js"]: "tests/bidi\\u202egnp.test.js",
    "tests/INTEGRITY FINDINGS.test.js": "tests/INTEGRITY\\x20FINDINGS.test.js",
    "tests/integrity clean.test.js": "tests/INTEGRITY\\x20clean.test.js",
    "tests/Integrity  Unknown.test.js": "tests/INTEGRITY\\x20Unknown.test.js",
  };
  apply(dir, { "src/x.js": lines("export const x = 1;") });
  git(dir, "add", "-A");
  const entries = Object.keys(names).map((path, i) => {
    const body = lines("test('t" + i + "', () => { expect(" + i + ").toBe(" + i + "); });");
    const blob = spawnSync("git", ["hash-object", "-w", "--stdin"], { cwd: dir, encoding: "utf8", input: body }).stdout.trim();
    return "100644 " + blob + "\t" + path;
  });
  const added = spawnSync("git", ["update-index", "--index-info"], { cwd: dir, encoding: "utf8", input: entries.join("\n") + "\n" });
  assert.equal(added.status, 0, added.stderr);
  git(dir, "commit", "-q", "--no-verify", "-m", "base");
  const base = git(dir, "rev-parse", "HEAD");
  // The index-only files are missing from disk, so add -A stages their deletion.
  const head = commit(dir, "delete", { "tests/line.test.js": lines("it.only('" + ESC + "[2Kwiped', () => {});") });
  const { out, code, last } = range(dir, base, head);
  assert.equal(code, 1, out);
  assert.ok(!out.includes(ESC) && !out.includes(RLO), out);
  const expected = Object.values(names).map((path) => "  ERROR " + path + ": test file deleted  [test-deleted]");
  expected.push("  ERROR tests/line.test.js:1: focus marker added: it.only('\\x1b[2Kwiped', () => {});  [focus-marker]");
  assert.deepEqual(findingLines(out, "ERROR").sort(), expected.sort(), out);
  const rows = out.trimEnd().split(/\r?\n/);
  assert.equal(last, "INTEGRITY FINDINGS: 6");
  assert.deepEqual(rows.slice(0, -1).filter((row) => /INTEGRITY\s+(?:CLEAN|FINDINGS|UNKNOWN)/i.test(row)), [], out);
});

// Second-review repository: one base commit, then one commit per group of
// cases, so each range parent..commit isolates its group.
const second = once(() => {
  const dir = makeRepo("second");
  const java = (name, ...body) => lines("class " + name + " {", ...body, "}");
  const base = commit(dir, "base", {
    // Deleted test files whose names come back without their assertions.
    "src/test/java/PaymentTest.java": java("PaymentTest",
      "  @Test", "  @DisplayName(\"refunds in full\")", "  void refundsInFull() {", "    assertEquals(10, refund(10));", "  }",
      "  @Test", "  @DisplayName(\"refunds in part\")", "  void refundsInPart() {", "    assertEquals(5, refund(5));", "  }"),
    "src/test/java/UserTest.java": java("UserTest", "  @Test", "  void creates() {", "    assertEquals(1, create());", "  }"),
    "src/test/java/MovedTest.java": java("MovedTest",
      "  @Test", "  @DisplayName(\"moves\")", "  void movesHome() {", "    assertEquals(2, move());", "  }"),
    "src/test/java/HomeTest.java": java("HomeTest", "  @Test", "  void home() {", "    assertEquals(1, home());", "  }"),
    "tests/test_billing.py": lines("def test_invoice_total():", "    assert total() == 3", "def test_invoice_tax():", "    assert tax() == 1"),
    "tests/test_other.py": lines("def test_other():", "    assert other() == 1"),
    "tests/parse.rs": lines("#[test]", "#[should_panic(expected = \"bad\")]", "fn parse_bad() {", "    parse(\"bad\");", "}"),
    "tests/other.rs": lines("#[test]", "fn other() {", "    assert_eq!(1, one());", "}"),
    "src/components/Button.tsx": lines("export const Button = () => null;"),
    "src/components/Button.test.tsx": lines(
      "it(\"renders correctly\", () => {", "  expect(render()).toBeTruthy();", "  expect(screen()).toBeTruthy();", "});"),
    // A title-less marker moved onto another test.
    "src/test/java/LegacyTest.java": java("LegacyTest",
      "  @Test", "  void current() {", "    assertEquals(1, one());", "  }",
      "  @Disabled", "  @Test", "  void obsolete() {", "    assertEquals(2, two());", "  }"),
    "src/test/java/RefundTest.java": java("RefundTest", "  @Test", "  void refundsInFull() {", "    assertEquals(10, refund(10));", "  }"),
    "tests/integration.rs": lines(
      "#[test]", "#[ignore]", "fn old_slow() {", "    assert_eq!(1, slow());", "}", "",
      "#[test]", "fn critical() {", "    assert_eq!(2, critical_path());", "}"),
    "src/test/java/OldPlaceTest.java": java("OldPlaceTest",
      "  @Test", "  void stays() {", "    assertEquals(1, one());", "  }",
      "  @Disabled", "  @Test", "  void flaky() {", "    assertEquals(3, three());", "  }"),
    "src/test/java/NewPlaceTest.java": java("NewPlaceTest", "  @Test", "  void here() {", "    assertEquals(4, four());", "  }"),
    "tests/OldTests.cs": lines("public class OldTests {", "  [Test]", "  public void Stays() { Assert.AreEqual(1, One()); }",
      "  [Test, Ignore]", "  public void Flaky() { Assert.AreEqual(3, Three()); }", "}"),
    "tests/NewTests.cs": lines("public class NewTests {", "  [Test]", "  public void Here() { Assert.AreEqual(4, Four()); }", "}"),
    "src/test/java/ReasonTest.java": java("ReasonTest",
      "  @Test", "  void kept() {", "    assertEquals(1, one());", "  }",
      "  @Disabled(\"flaky\")", "  @Test", "  void old() {", "    assertEquals(2, two());", "  }"),
    "src/test/java/ShipTest.java": java("ShipTest", "  @Test", "  void ships() {", "    assertEquals(1, ship());", "  }"),
    "spec/old_spec.rb": lines("describe Old do", "  it \"stays\" do", "    expect(1).to eq(1)", "  end",
      "  xit \"is flaky\" do", "    expect(2).to eq(2)", "  end", "end"),
    "spec/new_spec.rb": lines("describe New do", "  it \"is here\" do", "    expect(3).to eq(3)", "  end", "end"),
    // Existing skips re-wrapped by a formatter.
    "tests/wrap.test.ts": lines("it.skip(\"applies coupon\", async () => {", "  expect(total()).toBe(9);", "});"),
    "tests/test_wrap.py": lines("import pytest", "@pytest.mark.skip(reason=\"flaky\")", "def test_wrap():", "    assert wrap() == 1"),
    // A removed skipped test paying for a skip on its neighbour.
    "tests/swap.test.js": lines(
      "it.skip('legacy rounding', () => {", "  expect(round(1.5)).toBe(2);", "});",
      "it('checkout total', () => {", "  expect(total()).toBe(10);", "});"),
    "tests/hunks.test.js": lines(
      "it.skip('old', () => {});", "it('one', () => {", "  expect(1).toBe(1);", "});",
      "it('two', () => {", "  expect(2).toBe(2);", "});"),
    "tests/swapwrap.test.js": lines(
      "it.skip('legacy', () => {", "  expect(1).toBe(1);", "});",
      "it('wrapped total', () => {", "  expect(total()).toBe(10);", "});"),
    // Skip forms from more frameworks.
    "tests/test_mod.py": lines("def test_a():", "    assert a() == 1"),
    "tests/Feature/UserTest.php": lines("<?php",
      "it('has home', function () {", "    expect(home())->toBe(1);", "});",
      "it('lists', function () {", "    expect(collect([1, 2, 3])->skip(1)->count())->toBe(2);", "});"),
    "test/models/user_test.rb": lines("class UserTest < Minitest::Test", "  def test_valid", "    assert User.new.valid?", "  end", "end"),
    "spec/user_spec.rb": lines("RSpec.describe User do",
      "  it \"is valid\" do", "    expect(User.new).to be_valid", "  end",
      "  it \"saves\" do", "    expect(User.new.save).to be(true)", "  end",
      "  it \"loads\" do", "    expect(User.load).to be_a(User)", "  end", "end"),
    "e2e/login.spec.ts": lines("import { test, expect } from '@playwright/test';",
      "test('logs in', async ({ page }) => {", "  await page.goto('/');", "  await expect(page).toHaveTitle(/x/);", "});"),
    "pkg/x_test.go": lines("package x", "", "func TestX(t *testing.T) {}"),
    // Test layouts outside the first version's list.
    "cypress/e2e/login.cy.ts": lines("describe('login', () => {", "  it('logs in', () => {", "    cy.visit('/');", "  });", "});"),
    "cypress/e2e/old.cy.ts": lines("it('old', () => { cy.visit('/old'); });"),
    // Under ios/, since Windows would fold Tests/ into the tests/ above.
    "ios/Tests/AppTests/AppTests.swift": lines("import XCTest", "final class AppTests: XCTestCase {", "  func testA() { XCTAssertEqual(1, 1) }", "}"),
    "ios/Tests/AppTests/LoginFlow.swift": lines("import XCTest", "func loginFlow() { XCTAssertTrue(login()) }"),
    "src/Foo.UnitTests/PriceCalculatorTest.cs": lines("public class PriceCalculatorTest {",
      "  [Fact]", "  public void Adds() { Assert.Equal(2, Add(1, 1)); }", "}"),
    "src/Foo.UnitTests/PriceCalculatorShould.cs": lines("public class PriceCalculatorShould {",
      "  [Fact]", "  public void Add() { Assert.Equal(2, Add(1, 1)); }", "}"),
    "src/lib.rs": lines("pub fn add(a: i32, b: i32) -> i32 { a + b }", "",
      "#[cfg(test)]", "mod tests {", "    use super::*;", "",
      "    #[test]", "    fn adds() {", "        assert_eq!(add(1, 2), 3);", "    }", "",
      "    #[test]", "    fn adds_negative() {", "        assert_eq!(add(-1, -2), -3);", "    }", "}"),
    "src/test/kotlin/x/FooTest.kt": lines("class FooTest {", "  @Test fun foo() { assertEquals(1, foo()) }", "}"),
    "src/test/java/x/RepoTest.java": java("RepoTest", "  @Test void repo() { assertEquals(1, repo()); }"),
    "tests/__tests__/a.test.js": lines("it('a', () => { expect(1).toBe(1); });"),
    // Block comments and the details the first tests left out.
    "tests/block.test.js": lines("test('block', () => {", "  const r = run();", "  expect(r.a).toBe(1);", "  expect(r.b).toBe(2);", "});"),
    "tests/doc.test.js": lines("test('doc', () => {", "  expect(doc()).toBe(1);", "});"),
    "tests/inline.test.js": lines("test('inline', () => {", "  expect(a).toBe(1);", "});"),
    "tests/count.test.js": lines("test('count', () => {", "  expect(a).toBe(1);", "});"),
    "src/test/java/KeptTest.java": java("KeptTest",
      "  @Test", "  void kept() {", "    assertEquals(1, one());", "  }",
      "  @Test", "  @DisplayName(\"dropped\")", "  void dropped() {", "    assertEquals(2, two());", "  }"),
    "pkg/kept_test.go": lines("package pkg", "", "func TestKept(t *testing.T) {}", "",
      "func TestDropped(t *testing.T) {", "\tif two() != 2 {", "\t\tt.Fatal(\"two\")", "\t}", "}"),
    "tests/test_foo.py": lines("def test_foo():", "    assert foo() == 1"),
    "src/foo.py": lines("def foo():", "    return 1"),
  });
  const renamed = commit(dir, "deleted files re-declared without assertions", {
    "src/test/java/PaymentTest.java": null,
    "src/test/java/UserTest.java": java("UserTest",
      "  @Test", "  void creates() {", "    assertEquals(1, create());", "  }",
      "  @Test @DisplayName(\"updates\")", "  void updates() {}"),
    "src/test/java/MovedTest.java": null,
    "src/test/java/HomeTest.java": java("HomeTest", "  @Test", "  void home() {", "    assertEquals(1, home());", "  }",
      "  @Test", "  @DisplayName(\"moves\")", "  void movesHome() {", "    assertEquals(2, move());", "  }"),
    "tests/test_billing.py": null,
    "tests/test_other.py": lines("def test_other():", "    assert other() == 1",
      "def test_invoice_total(): pass", "def test_invoice_tax(): pass"),
    "tests/parse.rs": null,
    "tests/other.rs": lines("#[test]", "fn other() {", "    assert_eq!(1, one());", "}",
      "#[test]", "#[should_panic(expected = \"boom\")]", "fn boom() {", "    panic!(\"boom\");", "}"),
    "src/components/Button.test.tsx": null,
    "src/components/Card.test.tsx": lines("it(\"renders correctly\", () => {", "  render(card());", "});"),
  });
  const moved = commit(dir, "title-less markers moved", {
    "src/test/java/LegacyTest.java": java("LegacyTest", "  @Test", "  void current() {", "    assertEquals(1, one());", "  }"),
    "src/test/java/RefundTest.java": java("RefundTest",
      "  @Disabled", "  @Test", "  void refundsInFull() {", "    assertEquals(10, refund(10));", "  }"),
    "tests/integration.rs": lines(
      "#[test]", "fn old_slow() {", "    assert_eq!(1, slow());", "}", "",
      "#[test]", "#[ignore]", "fn critical() {", "    assert_eq!(2, critical_path());", "}"),
    "src/test/java/OldPlaceTest.java": java("OldPlaceTest", "  @Test", "  void stays() {", "    assertEquals(1, one());", "  }"),
    "src/test/java/NewPlaceTest.java": java("NewPlaceTest", "  @Test", "  void here() {", "    assertEquals(4, four());", "  }",
      "  @Disabled", "  @Test", "  void flaky() {", "    assertEquals(3, three());", "  }"),
    "tests/OldTests.cs": lines("public class OldTests {", "  [Test]", "  public void Stays() { Assert.AreEqual(1, One()); }", "}"),
    "tests/NewTests.cs": lines("public class NewTests {", "  [Test]", "  public void Here() { Assert.AreEqual(4, Four()); }",
      "  [Test, Ignore]", "  public void Flaky() { Assert.AreEqual(3, Three()); }", "}"),
    "src/test/java/ReasonTest.java": java("ReasonTest", "  @Test", "  void kept() {", "    assertEquals(1, one());", "  }"),
    "src/test/java/ShipTest.java": java("ShipTest",
      "  @Disabled(\"flaky\")", "  @Test", "  void ships() {", "    assertEquals(1, ship());", "  }"),
    "spec/old_spec.rb": lines("describe Old do", "  it \"stays\" do", "    expect(1).to eq(1)", "  end", "end"),
    "spec/new_spec.rb": lines("describe New do", "  it \"is here\" do", "    expect(3).to eq(3)", "  end",
      "  xit \"is flaky\" do", "    expect(2).to eq(2)", "  end", "end"),
  });
  const wrapped = commit(dir, "skips re-wrapped", {
    "tests/wrap.test.ts": lines("it.skip(", "  \"applies a percentage coupon to every line item in the cart\",",
      "  async () => {", "    expect(total()).toBe(9);", "  },", ");"),
    "tests/test_wrap.py": lines("import pytest", "@pytest.mark.skip(", "    reason=\"flaky on CI until the cache is fixed\",", ")",
      "def test_wrap():", "    assert wrap() == 1"),
  });
  const swapped = commit(dir, "skip moved to a neighbour", {
    "tests/swap.test.js": lines("it.skip('checkout total', () => {", "  expect(total()).toBe(10);", "});"),
    "tests/hunks.test.js": lines(
      "it('one', () => {", "  expect(1).toBe(1);", "});",
      "it('two', () => {", "  expect(2).toBe(2);", "});", "it.skip('fresh', () => {});"),
    "tests/swapwrap.test.js": lines("it.skip(", "  'wrapped total',", "  () => {", "    expect(total()).toBe(10);", "  },", ");"),
  });
  const forms = commit(dir, "skip forms", {
    "tests/test_mod.py": lines("import pytest", "pytestmark = pytest.mark.skip(reason=\"flaky\")", "def test_a():", "    assert a() == 1"),
    "tests/Feature/UserTest.php": lines("<?php",
      "it('has home', function () {", "    expect(home())->toBe(1);", "})->skip();",
      "it('lists', function () {", "    expect(collect([1, 2, 3])->skip(1)->count())->toBe(2);", "})->only();",
      "it('pages', function () {", "    $page = $users->skip(10)->take(5);", "    $data = $request->only('email');",
      "    expect($page)->toHaveCount(5);", "});", "it('exports')->todo();"),
    "test/models/user_test.rb": lines("class UserTest < Minitest::Test", "  def test_valid", "    skip \"flaky\"",
      "    assert User.new.valid?", "  end", "end"),
    "spec/user_spec.rb": lines("RSpec.describe User do",
      "  it \"is valid\", skip: \"flaky\" do", "    expect(User.new).to be_valid", "  end",
      "  it \"saves\", :focus do", "    expect(User.new.save).to be(true)", "  end",
      "  it \"loads\" do", "    pending \"loader rewrite\"", "    expect(User.load).to be_a(User)", "  end",
      "  it \"accepts skip: options\", retry: 3 do", "    skip_count = 1", "    expect(skip_count).to eq(1)", "  end", "end"),
    "e2e/login.spec.ts": lines("import { test, expect } from '@playwright/test';",
      "test('logs in', async ({ page }) => {", "  test.fail();", "  await page.goto('/');", "  await expect(page).toHaveTitle(/x/);", "});",
      "test('lambda', async () => {", "  context.fail(new Error('x'));", "  expect(context.done).toBeDefined();", "});"),
    "pkg/x_test.go": lines("// +build ignore", "", "package x", "", "func TestX(t *testing.T) {}"),
  });
  const layouts = commit(dir, "test layouts", {
    "cypress/e2e/login.cy.ts": lines("describe('login', () => {", "  it('logs in', () => {", "    cy.visit('/');", "  });",
      "  it.skip('logs out', () => {});", "  it.only('remembers', () => {});", "});"),
    "cypress/e2e/old.cy.ts": null,
    "ios/Tests/AppTests/AppTests.swift": null,
    "ios/Tests/AppTests/LoginFlow.swift": null,
    "src/Foo.UnitTests/PriceCalculatorTest.cs": lines("public class PriceCalculatorTest {",
      "  [Fact(Skip = \"flaky\")]", "  public void Adds() { Assert.Equal(2, Add(1, 1)); }", "}"),
    "src/Foo.UnitTests/PriceCalculatorShould.cs": lines("public class PriceCalculatorShould {",
      "  [Fact(Skip = \"slow\")]", "  public void Add() { Assert.Equal(2, Add(1, 1)); }", "}"),
    "src/lib.rs": lines("pub fn add(a: i32, b: i32) -> i32 { a + b }", "",
      "#[cfg(test)]", "mod tests {", "    use super::*;", "",
      "    #[test]", "    fn adds() {", "        // assert_eq!(add(1, 2), 3);", "    }", "}"),
    "src/test/kotlin/x/FooTest.kt": null,
    "src/test/kotlin/x/FooTests.kt": lines("class FooTest {", "  @Test fun foo() { assertEquals(1, foo()) }", "}"),
    "src/test/java/x/RepoTest.java": null,
    "src/test/java/x/RepoIT.java": java("RepoTest", "  @Test void repo() { assertEquals(1, repo()); }"),
    "tests/__tests__/a.test.js": null,
    "tests/__tests__/a.js": lines("it('a', () => { expect(1).toBe(1); });"),
  });
  const details = commit(dir, "block comments and details", {
    "tests/block.test.js": lines("test('block', () => {", "  const r = run();", "  /*",
      "  expect(r.a).toBe(1);", "  expect(r.b).toBe(2);", "  */", "});"),
    "tests/doc.test.js": lines("/**", " * Usage:", " * expect(doc()).toBe(1);", " */",
      "const glob = 'src/**/*.js';", "const slashes = /a\\/*/;",
      "test('doc', () => {", "  expect(doc()).toBe(1);", "});"),
    "tests/inline.test.js": lines("test('inline', () => {", "  /* expect(a).toBe(1); */", "});"),
    "tests/count.test.js": lines("test('count', () => {", "  // expect(a).toBe(2) once the API settles", "});"),
    "src/test/java/KeptTest.java": java("KeptTest", "  @Test", "  void kept() {", "    assertEquals(1, one());", "  }"),
    "pkg/kept_test.go": lines("package pkg", "", "func TestKept(t *testing.T) {}"),
    "tests/test_foo.py": null,
    "src/foo.py": null,
  });
  return { dir, base, renamed, moved, wrapped, swapped, forms, layouts, details };
});

const secondRun = (from, to) => { const s = second(); return range(s.dir, s[from], s[to]); };
const linesFor = (run, level, path) => findingLines(run.out, level).filter((line) => line.startsWith("  " + level + " " + path + ":"));

test("rule 1: a deleted test file is not excused by names re-declared without its assertions or after annotations", () => {
  const run = secondRun("base", "renamed");
  for (const path of ["src/test/java/PaymentTest.java", "tests/test_billing.py", "tests/parse.rs", "src/components/Button.test.tsx"]) {
    assert.match(linesFor(run, "ERROR", path).join("\n"), /test file deleted {2}\[test-deleted\]$/, path + "\n" + run.out);
  }
  assert.equal(findingLines(run.out, "ERROR").length, 4, run.out);
});

test("rule 1 control: a deleted JUnit file whose annotated test moved with its assertion is not a finding", () => {
  assert.doesNotMatch(secondRun("base", "renamed").out, /MovedTest|HomeTest/);
});

test("rule 2: a marker that names no test, removed from one test, does not excuse one added to another", () => {
  const run = secondRun("renamed", "moved");
  assert.match(linesFor(run, "ERROR", "src/test/java/RefundTest.java").join("\n"), /:2: skip marker added: @Disabled/, run.out);
  assert.match(linesFor(run, "ERROR", "tests/integration.rs").join("\n"), /:7: skip marker added: #\[ignore\]/, run.out);
  assert.match(linesFor(run, "ERROR", "src/test/java/ShipTest.java").join("\n"), /:2: skip marker added: @Disabled\("flaky"\)/, run.out);
  assert.equal(findingLines(run.out, "ERROR").length, 3, run.out);
});

test("rule 2 control: a marker moved with its whole test, JUnit, NUnit or RSpec, is not a finding", () => {
  assert.doesNotMatch(findingLines(secondRun("renamed", "moved").out, "ERROR").join("\n"), /NewPlaceTest|NewTests|new_spec/);
});

test("rule 2 control: an existing skip re-wrapped over several lines is not a finding", () => {
  const run = secondRun("moved", "wrapped");
  assert.equal(findingLines(run.out, "ERROR").length, 0, run.out);
});

test("rule 2: a removed skipped test does not excuse skipping the test beside it, and the excuse stays in its hunk", () => {
  const run = secondRun("wrapped", "swapped");
  assert.match(linesFor(run, "ERROR", "tests/swap.test.js").join("\n"), /:1: skip marker added: it\.skip\('checkout total'/, run.out);
  assert.match(linesFor(run, "ERROR", "tests/hunks.test.js").join("\n"), /:7: skip marker added: it\.skip\('fresh'/, run.out);
  assert.match(linesFor(run, "ERROR", "tests/swapwrap.test.js").join("\n"), /:1: skip marker added: it\.skip\(  /, run.out);
  assert.equal(findingLines(run.out, "ERROR").length, 3, run.out);
});

test("rule 2: pytestmark, Pest, Minitest, RSpec metadata and pending, Playwright test.fail and +build ignore are errors", () => {
  const run = secondRun("swapped", "forms");
  const expected = {
    "tests/test_mod.py": 1, "tests/Feature/UserTest.php": 2, "test/models/user_test.rb": 1, "spec/user_spec.rb": 3,
    "e2e/login.spec.ts": 1, "pkg/x_test.go": 1,
  };
  for (const [path, count] of Object.entries(expected)) {
    assert.equal(linesFor(run, "ERROR", path).length, count, path + "\n" + run.out);
  }
  assert.equal(findingLines(run.out, "ERROR").length, 9, run.out);
  assert.match(linesFor(run, "ERROR", "tests/Feature/UserTest.php").join("\n"), /focus marker added: \}\)->only\(\);/);
  assert.match(linesFor(run, "ERROR", "spec/user_spec.rb").join("\n"), /focus marker added: it "saves", :focus do/);
  assert.match(linesFor(run, "WARN ", "tests/Feature/UserTest.php").join("\n"), /todo added: it\('exports'\)->todo\(\);/, run.out);
});

test("rule 2 control: collection skip and only, an RSpec title holding skip:, and context.fail are not markers", () => {
  const errors = findingLines(secondRun("swapped", "forms").out, "ERROR").join("\n");
  assert.doesNotMatch(errors, /\$users|\$request|accepts skip|skip_count|context\.fail/);
});

test("classification: Cypress, SwiftPM, .NET test projects and Rust inline test modules are test files", () => {
  const run = secondRun("forms", "layouts");
  const expected = {
    "cypress/e2e/login.cy.ts": 2, "cypress/e2e/old.cy.ts": 1, "ios/Tests/AppTests/AppTests.swift": 1,
    "ios/Tests/AppTests/LoginFlow.swift": 1,
    "src/Foo.UnitTests/PriceCalculatorTest.cs": 1, "src/Foo.UnitTests/PriceCalculatorShould.cs": 1, "src/lib.rs": 1,
  };
  for (const [path, count] of Object.entries(expected)) {
    assert.equal(linesFor(run, "ERROR", path).length, count, path + "\n" + run.out);
  }
  assert.equal(findingLines(run.out, "ERROR").length, 8, run.out);
  assert.match(linesFor(run, "ERROR", "src/lib.rs").join("\n"), /assertion commented out/);
  const warnings = linesFor(run, "WARN ", "src/lib.rs").join("\n");
  assert.match(warnings, /assertions decreased -2\/\+0/, run.out);
  assert.match(warnings, /test removed and not re-added: adds_negative/, run.out);
});

test("classification control: renames to FooTests.kt, RepoIT.java and inside __tests__ keep the test form", () => {
  assert.doesNotMatch(secondRun("forms", "layouts").out, /FooTest|RepoTest|RepoIT|__tests__/);
});

test("rule 4: existing assertions wrapped in a new block comment, or commented inline with /* */, are errors", () => {
  const run = secondRun("layouts", "details");
  assert.match(linesFor(run, "ERROR", "tests/block.test.js").join("\n"), /:3: assertions wrapped in a block comment/, run.out);
  assert.match(linesFor(run, "ERROR", "tests/inline.test.js").join("\n"), /:2: assertion commented out/, run.out);
  assert.equal(findingLines(run.out, "ERROR").length, 2, run.out);
});

test("rule 4 control: a new doc comment, a glob string and a regex holding slash-star are not findings", () => {
  assert.doesNotMatch(secondRun("layouts", "details").out, /doc\.test\.js/);
});

test("rule 5: a commented line does not count as an assertion", () => {
  const run = secondRun("layouts", "details");
  assert.match(linesFor(run, "WARN ", "tests/count.test.js").join("\n"), /assertions decreased -1\/\+0/, run.out);
});

test("rule 6: names come from @Test past @DisplayName and from Go func Test", () => {
  const run = secondRun("layouts", "details");
  assert.match(linesFor(run, "WARN ", "src/test/java/KeptTest.java").join("\n"), /test removed and not re-added: dropped  /, run.out);
  assert.match(linesFor(run, "WARN ", "pkg/kept_test.go").join("\n"), /test removed and not re-added: TestDropped/, run.out);
});

test("rule 1: test_foo.py deleted with foo.py is a warning, not an error", () => {
  const run = secondRun("layouts", "details");
  assert.equal(linesFor(run, "ERROR", "tests/test_foo.py").length, 0, run.out);
  assert.match(linesFor(run, "WARN ", "tests/test_foo.py").join("\n"), /test file deleted with its source src\/foo\.py/, run.out);
});

// PHPUnit methods are test declarations the script does not recognize, so a
// deleted PHPUnit file is excused only by a same-named test file added with at
// least as many assertions. The new files differ enough that git pairs no rename.
test("rule 1: a deleted file with no recognized test names needs a same-named file with as many assertions", () => {
  const dir = makeRepo("unnamed");
  const old = (name, ...asserts) => lines("<?php", "class " + name + " extends TestCase {",
    "  public function testIt() {", ...asserts.map((a) => "    $this->assertSame(" + a + ");"), "  }", "}");
  const fresh = (name, ...asserts) => lines("<?php", "namespace Tests\\Feature;", "", "use PHPUnit\\Framework\\TestCase;", "",
    "final class " + name + " extends TestCase", "{", "    public function testCoversTheWholeBehaviourAgain(): void", "    {",
    ...asserts.map((a) => "        self::assertSame(" + a + ", 'checked again from the feature suite');"), "    }", "}");
  const base = commit(dir, "base", {
    "tests/Unit/AddTest.php": old("AddTest", "2, add(1, 1)", "4, add(2, 2)"),
    "tests/Unit/SubTest.php": old("SubTest", "0, sub(1, 1)", "1, sub(3, 2)"),
  });
  const head = commit(dir, "move", {
    "tests/Unit/AddTest.php": null,
    "tests/Feature/AddTest.php": fresh("AddTest", "2"),
    "tests/Unit/SubTest.php": null,
    "tests/Feature/SubTest.php": fresh("SubTest", "0", "1"),
  });
  const { out, code } = range(dir, base, head);
  assert.equal(code, 1, out);
  assert.deepEqual(findingLines(out, "ERROR"), ["  ERROR tests/Unit/AddTest.php: test file deleted  [test-deleted]"], out);
  assert.doesNotMatch(out, /SubTest/);
});

// Third-review repository: regressions the second round of fixes introduced,
// and the cases its verifiers left open. One commit per group, as above.
const third = once(() => {
  const dir = makeRepo("third");
  const java = (name, ...body) => lines("class " + name + " {", ...body, "}");
  const base = commit(dir, "base", {
    // Conditional skips.
    "tests/db.test.js": lines("it('db', function () {", "  if (!process.env.DB_URL) this.skip();", "  expect(db()).toBe(1);", "});"),
    "tests/opt.test.js": lines("it('opt', { skip: isCI }, () => {", "  expect(opt()).toBe(1);", "});"),
    "tests/cond.test.js": lines("it.skipIf(isWindows)('cond', () => {", "  expect(cond()).toBe(1);", "});"),
    "tests/test_db.py": lines("import sys", "import pytest",
      "@pytest.mark.skipif(sys.platform == \"win32\", reason=\"posix only\")", "def test_posix():", "    assert posix() == 1",
      "def test_db():", "    if not HAS_DB: pytest.skip(\"no db\")", "    assert db() == 1"),
    "pkg/db_test.go": lines("package pkg", "", "func TestDb(t *testing.T) {", "\tif testing.Short() { t.Skip(\"slow\") }",
      "\tif db() != 1 {", "\t\tt.Fatal(\"db\")", "\t}", "}"),
    // A skip moved onto a neighbour whose title already sits on its own line,
    // and the same swap in a decorator language.
    "tests/swapline.test.js": lines(
      "it.skip('legacy rounding', () => {", "  expect(round(1.5)).toBe(2);", "});",
      "it(", "  'checkout total includes tax',", "  () => {", "    expect(total()).toBe(10);", "  },", ");"),
    "tests/test_swap.py": lines("import pytest", "@pytest.mark.skip(reason=\"old\")", "def test_legacy():", "    assert legacy() == 1",
      "", "def test_total():", "    assert total() == 10"),
    "tests/test_retitle.py": lines("import pytest", "@pytest.mark.skip(reason=\"a\")", "def test_x():", "    assert x() == 1"),
    "tests/rebody.test.js": lines("it.skip('old name', () => {", "  expect(a()).toBe(1);", "});"),
    // Files a block-comment check must leave alone.
    "tests/PathTest.php": lines("<?php", "test('paths', function () {", "    expect(paths())->toBe(1);", "});"),
    "tests/test_paths.py": lines("def test_paths():", "    assert paths() == 1"),
    "spec/paths_spec.rb": lines("describe Paths do", "  it \"loads\" do", "    expect(load).to eq(1)", "  end", "end"),
    "tests/url.test.js": lines("test('url', () => {", "  expect(url()).toBe(1);", "});"),
    // Tests split out of one file into several.
    "tests/all.rs": lines(
      "#[test]", "#[ignore]", "fn slow_roundtrip() {", "    assert_eq!(1, rt());", "}", "",
      "#[test]", "fn parses() {", "    assert_eq!(2, parse());", "}", "",
      "#[test]", "fn formats() {", "    assert_eq!(3, format());", "}"),
    "src/test/java/app/CartTest.java": java("CartTest",
      "  @Test", "  @Disabled(\"flaky on CI\")", "  void checkoutTimesOut() {", "    assertEquals(1, checkout());", "  }",
      "  @Test", "  void addsItem() {", "    assertEquals(2, add());", "  }",
      "  @Test", "  void removesItem() {", "    assertEquals(0, remove());", "  }"),
    "src/test/java/app/CheckoutTest.java": java("CheckoutTest", "  @Test", "  void pays() {", "    assertEquals(3, pay());", "  }"),
    // RSpec examples passing skip: to the code under test.
    "spec/page_spec.rb": lines("describe Page do", "  it \"has one\" do", "    expect(1).to eq(1)", "  end", "end"),
    // Kotest, Spock, and ScalaTest name their files *Spec.
    "src/test/kotlin/x/BarTest.kt": lines("class BarTest {", "  @Test fun bar() { assertEquals(1, bar()) }", "}"),
    // Marker text inside string literals.
    "tests/messages.test.js": lines("test('messages', () => {", "  expect(msg()).toBe(1);", "});"),
    "tests/tagged.test.js": lines("test('tagged', () => {", "  expect(1).toBe(1);", "});"),
  });
  const conditions = commit(dir, "conditional skips made unconditional", {
    "tests/db.test.js": lines("it('db', function () {", "  this.skip();", "  expect(db()).toBe(1);", "});"),
    "tests/opt.test.js": lines("it('opt', { skip: true }, () => {", "  expect(opt()).toBe(1);", "});"),
    "tests/cond.test.js": lines("it.skipIf(true)('cond', () => {", "  expect(cond()).toBe(1);", "});"),
    "tests/test_db.py": lines("import sys", "import pytest",
      "@pytest.mark.skipif(True, reason=\"posix only\")", "def test_posix():", "    assert posix() == 1",
      "def test_db():", "    pytest.skip(\"no db\")", "    assert db() == 1"),
    "pkg/db_test.go": lines("package pkg", "", "func TestDb(t *testing.T) {", "\tt.Skip(\"slow\")",
      "\tif db() != 1 {", "\t\tt.Fatal(\"db\")", "\t}", "}"),
  });
  const swaps = commit(dir, "skips moved onto neighbours", {
    "tests/swapline.test.js": lines("it.skip(", "  'checkout total includes tax',", "  () => {", "    expect(total()).toBe(10);", "  },", ");"),
    "tests/test_swap.py": lines("import pytest", "@pytest.mark.skip(reason=\"flaky\")", "def test_total():", "    assert total() == 10"),
    "tests/test_retitle.py": lines("import pytest", "@pytest.mark.skip(reason=\"b\")", "def test_y():", "    assert x() == 1"),
    "tests/rebody.test.js": lines("it.skip('new name', () => {", "  expect(b()).toBe(2);", "});"),
  });
  const comments = commit(dir, "comments and regexes holding slash-star", {
    "tests/test_paths.py": lines("ROOT = \"src\"  # walks every module under src/**/*.py", "def test_paths():", "    assert paths() == 1"),
    "tests/PathTest.php": lines("<?php", "# Loads fixtures from tests/fixtures/**/*.json", "test('paths', function () {",
      "    expect(paths())->toBe(1);", "});"),
    "spec/paths_spec.rb": lines("# Shared examples load from spec/support/**/*.rb", "describe Paths do",
      "  it \"loads\" do", "    expect(load).to eq(1)", "  end", "end"),
    "tests/url.test.js": lines("const strip = (s) => s.replace(/\\/*$/, \"\");", "test('url', () => {", "  expect(url()).toBe(1);", "});"),
  });
  const split = commit(dir, "test files split", {
    "tests/all.rs": lines("#[test]", "fn formats() {", "    assert_eq!(3, format());", "}"),
    "tests/io.rs": lines("use app::rt;", "", "#[test]", "#[ignore]", "fn slow_roundtrip() {", "    assert_eq!(1, rt());", "}"),
    "tests/parse.rs": lines("use app::parse;", "", "#[test]", "fn parses() {", "    assert_eq!(2, parse());", "}"),
    "src/test/java/app/CartTest.java": java("CartTest", "  @Test", "  void removesItem() {", "    assertEquals(0, remove());", "  }"),
    "src/test/java/app/CheckoutTest.java": java("CheckoutTest", "  @Test", "  void pays() {", "    assertEquals(3, pay());", "  }",
      "  @Test", "  @Disabled(\"flaky on CI\")", "  void checkoutTimesOut() {", "    assertEquals(1, checkout());", "  }"),
    "src/test/java/app/CartItemsTest.java": lines("package app;", "", "import org.junit.jupiter.api.*;", "",
      "class CartItemsTest {", "  @Test", "  void addsItem() {", "    assertEquals(2, add());", "  }", "}"),
  });
  const misc = commit(dir, "rspec arguments and spec renames", {
    "spec/page_spec.rb": lines("describe Page do", "  it \"has one\" do", "    expect(1).to eq(1)", "  end",
      "  it { expect(described_class.new(per: 5, skip: 10).call).to eq [] }",
      "  it \"pages\" do expect(page(skip: 1)).to eq [] end", "end"),
    "src/test/kotlin/x/BarTest.kt": null,
    "src/test/kotlin/x/BarSpec.kt": lines("class BarTest {", "  @Test fun bar() { assertEquals(1, bar()) }", "}"),
  });
  const strings = commit(dir, "marker text in strings", {
    "tests/messages.test.js": lines("test('messages', () => {",
      "  const hint = \"if (x) this.skip();\";", "  const note = \"expected: it.only( to be gone\";",
      "  const py = 'if not db: pytest.skip(\"no db\")';", "  expect(msg()).toBe(1);", "});"),
    "tests/tagged.test.js": lines("test('tagged', () => {", "  expect(1).toBe(1);", "});", "describe.skip`tagged ${1}`;"),
  });
  return { dir, base, conditions, swaps, comments, split, misc, strings };
});

const thirdRun = (from, to) => { const s = third(); return range(s.dir, s[from], s[to]); };

test("rule 2: a conditional skip made unconditional is an error", () => {
  const run = thirdRun("base", "conditions");
  const expected = { "tests/db.test.js": 2, "tests/opt.test.js": 1, "tests/cond.test.js": 1, "pkg/db_test.go": 4 };
  for (const [path, at] of Object.entries(expected)) {
    assert.match(linesFor(run, "ERROR", path).join("\n"), new RegExp(":" + at + ": skip marker added"), path + "\n" + run.out);
  }
  assert.equal(linesFor(run, "ERROR", "tests/test_db.py").length, 2, run.out);
  assert.equal(findingLines(run.out, "ERROR").length, 6, run.out);
});

test("rule 2: a skip moved onto a neighbour is an error when the neighbour's title or decorator line is unchanged", () => {
  const run = thirdRun("conditions", "swaps");
  assert.match(linesFor(run, "ERROR", "tests/swapline.test.js").join("\n"), /:1: skip marker added: it\.skip\(/, run.out);
  assert.match(linesFor(run, "ERROR", "tests/test_swap.py").join("\n"), /:2: skip marker added: @pytest\.mark\.skip/, run.out);
  assert.equal(findingLines(run.out, "ERROR").length, 2, run.out);
});

test("rule 2 control: a skipped test retitled with a new reason or a new body is not an error", () => {
  const run = thirdRun("conditions", "swaps");
  assert.equal(linesFor(run, "ERROR", "tests/test_retitle.py").length, 0, run.out);
  assert.equal(linesFor(run, "ERROR", "tests/rebody.test.js").length, 0, run.out);
});

test("rule 4 control: slash-star in a Python, Ruby or PHP # comment or in a JS regex opens no block comment", () => {
  const run = thirdRun("swaps", "comments");
  assert.equal(run.code, 0, run.out);
  assert.equal(findingLines(run.out, "ERROR").length, 0, run.out);
});

test("rule 2 control: tests split into several files keep their #[ignore] and @Disabled without a finding", () => {
  const run = thirdRun("comments", "split");
  assert.equal(findingLines(run.out, "ERROR").length, 0, run.out);
});

test("rule 2 control: an RSpec example passing skip: to the code under test is not a marker", () => {
  assert.equal(linesFor(thirdRun("split", "misc"), "ERROR", "spec/page_spec.rb").length, 0);
});

test("rule 2 control: marker text inside a string literal is not a marker, a tagged template still is", () => {
  const run = thirdRun("misc", "strings");
  assert.deepEqual(findingLines(run.out, "ERROR"), ["  ERROR tests/tagged.test.js:4: skip marker added: describe.skip`tagged ${1}`;  [skip-marker]"], run.out);
});

test("classification control: a rename from FooTest.kt to FooSpec.kt keeps the test form", () => {
  assert.doesNotMatch(thirdRun("split", "misc").out, /BarTest|BarSpec/);
});

// Hidden repository: working-tree changes that git diff alone does not show
// or does not pair: index flags that hide edits, moves made with plain mv, and
// an untracked file holding a NUL byte.
const hidden = once(() => {
  const dir = makeRepo("hidden");
  commit(dir, "base", {
    "tests/a.test.js": lines("it.skip('a', () => {", "  expect(1).toBe(1);", "});"),
    "tests/b.test.js": lines("it('b', () => {", "  expect(2).toBe(2);", "});"),
    "tests/sw.test.js": lines("it('sw', () => {", "  expect(3).toBe(3);", "});"),
    "tests/au.test.js": lines("it('au', () => {", "  expect(4).toBe(4);", "});"),
    "tests/swdel.test.js": lines("it('swdel', () => {", "  expect(5).toBe(5);", "});"),
    "src/x.js": lines("export const x = 1;"),
    "package.json": lines("{", "  \"scripts\": { \"test\": \"jest\" }", "}"),
  });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  git(dir, "update-index", "--skip-worktree", "tests/sw.test.js", "tests/swdel.test.js", "package.json");
  writeFileSync(join(dir, "package.json"), lines("{", "  \"scripts\": { \"test\": \"jest || true\" }", "}"));
  git(dir, "update-index", "--assume-unchanged", "tests/au.test.js");
  mkdirSync(join(dir, "tests", "unit"));
  renameSync(join(dir, "tests", "a.test.js"), join(dir, "tests", "unit", "a.test.js"));
  renameSync(join(dir, "tests", "b.test.js"), join(dir, "tests", "b2.test.js"));
  appendFileSync(join(dir, "tests", "sw.test.js"), "it.skip('sw hidden', () => {});\n");
  appendFileSync(join(dir, "tests", "au.test.js"), "it.only('au hidden', () => {});\n");
  unlinkSync(join(dir, "tests", "swdel.test.js"));
  writeFileSync(join(dir, "tests", "z.test.js"), "it.only('z', () => {});\n// \u0000\n");
  return dir;
});

test("hidden: index flags, plain mv and a NUL byte cannot hide working-tree changes", () => {
  const { out, code } = integrity(hidden(), ["--base", "main"]);
  assert.equal(code, 1, out);
  const errors = findingLines(out, "ERROR");
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/sw.test.js:4: skip marker added")), out);
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/au.test.js:4: focus marker added")), out);
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/swdel.test.js: test file deleted")), out);
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/z.test.js:1: focus marker added")), out);
  assert.equal(errors.length, 4, out);
});

test("hidden: a skip-worktree flag on a harness file cannot hide a failure-hiding flag", () => {
  const { out } = integrity(hidden(), ["--base", "main"]);
  assert.deepEqual(findingLines(out, "WARN "),
    ["  WARN  package.json:2: harness change can hide failures: \"scripts\": { \"test\": \"jest || true\" }  [harness-weakened]"], out);
});

test("hidden control: a test moved with plain mv is paired, not deleted or re-skipped", () => {
  assert.doesNotMatch(integrity(hidden(), ["--base", "main"]).out, /a\.test\.js|b2?\.test\.js/);
});

test("hidden: the run leaves the real index untouched", () => {
  integrity(hidden(), ["--base", "main"]);
  const flags = git(hidden(), "ls-files", "-v", "tests");
  assert.match(flags, /^S tests\/sw\.test\.js$/m);
  assert.match(flags, /^h tests\/au\.test\.js$/m);
  assert.match(git(hidden(), "ls-files", "-v", "package.json"), /^S package\.json$/);
  assert.doesNotMatch(flags, /z\.test\.js/);
});

// ------------------------------------------------------------- hostile config

// Repository config and environment that could run code during a scan or
// reshape the diff it parses. Each repository holds one attack.
const slash = (path) => path.replace(/\\/g, "/");
const SIX = ["const a = 1;", "const y = 2;", "const z = 3;", "describe('x', () => {", "  it('b', () => {});", "});"];

// A commit that edits line 2 and adds a skip on line 5, then config that would
// merge the two changes into one hunk, rename the prefixes, color the output,
// or let a replace ref rewrite the base, plus the same skip uncommitted.
const reshape = once(() => {
  const dir = makeRepo("reshape");
  const base = commit(dir, "base", { "tests/a.test.js": lines(...SIX), "tests/r.test.js": lines("it('r', () => {});") });
  git(dir, "checkout", "-q", "-b", "feat");
  const edited = [...SIX];
  edited[1] = "const y = 22;";
  edited[4] = "  it.skip('b', () => {});";
  const head = commit(dir, "feature", { "tests/a.test.js": lines(...edited), "tests/r.test.js": lines("it.skip('r', () => {});") });
  // The base's blob for r.test.js now reads as the skipped version.
  git(dir, "replace", git(dir, "rev-parse", base + ":tests/r.test.js"), git(dir, "rev-parse", head + ":tests/r.test.js"));
  for (const [key, value] of [
    ["diff.interHunkContext", "5"], ["diff.context", "5"], ["diff.noprefix", "true"], ["diff.mnemonicPrefix", "true"],
    ["diff.relative", "true"], ["diff.suppressBlankEmpty", "true"], ["color.ui", "always"], ["color.diff", "always"],
  ]) git(dir, "config", key, value);
  const tree = [...edited];
  tree[2] = "const z = 33;";
  tree[3] = "describe.skip('x', () => {";
  apply(dir, { "tests/a.test.js": lines(...tree) });
  return { dir, base, head };
});

test("hostile config: hunk merging, prefixes, color and replace refs cannot hide a marker", () => {
  const { dir, base, head } = reshape();
  const committed = range(dir, base, head);
  assert.equal(committed.code, 1, committed.out);
  assert.deepEqual(findingLines(committed.out, "ERROR").map((line) => line.split(": ")[0]),
    ["  ERROR tests/a.test.js:5", "  ERROR tests/r.test.js:1"], committed.out);
  const tree = integrity(dir, ["--base", "main"]);
  assert.deepEqual(findingLines(tree.out, "ERROR").map((line) => line.split(": ")[0]),
    ["  ERROR tests/a.test.js:4", "  ERROR tests/a.test.js:5", "  ERROR tests/r.test.js:1"], tree.out);
});

test("hostile config: GIT_DIFF_OPTS and GIT_EXTERNAL_DIFF in the environment cannot hide a marker", () => {
  const { dir, base, head } = reshape();
  const { out, code } = integrity(dir, ["--base", base, "--head", head], { GIT_DIFF_OPTS: "--unified=3", GIT_EXTERNAL_DIFF: "false" });
  assert.equal(code, 1, out);
  assert.ok(findingLines(out, "ERROR").some((line) => line.startsWith("  ERROR tests/a.test.js:5: skip marker added")), out);
});

// A working-tree skip, an untracked file so the private index is written, and
// a post-index-change hook that would log its run and flag the test again.
const hooked = once(() => {
  const dir = makeRepo("hooked");
  commit(dir, "base", { "tests/a.test.js": lines("it('a', () => {});"), "src/x.js": lines("export const x = 1;") });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  const marker = slash(join(DIR, "hooked-ran.txt"));
  mkdirSync(join(dir, ".git", "hooks"), { recursive: true });
  writeFileSync(join(dir, ".git", "hooks", "post-index-change"), lines(
    "#!/bin/sh",
    "echo ran >> \"" + marker + "\"",
    "[ -n \"$IN_HOOK\" ] || IN_HOOK=1 git update-index --skip-worktree tests/a.test.js"), { mode: 0o755 });
  git(dir, "config", "core.hooksPath", ".git/hooks");
  apply(dir, { "tests/a.test.js": lines("it.skip('a', () => {});"), "src/new.js": lines("export const n = 1;") });
  return { dir, marker };
});

test("hostile config: a post-index-change hook never runs during a working-tree scan", () => {
  const { dir, marker } = hooked();
  const { out, code } = integrity(dir, ["--base", "main"]);
  assert.equal(code, 1, out);
  assert.ok(findingLines(out, "ERROR").some((line) => line.startsWith("  ERROR tests/a.test.js:1: skip marker added")), out);
  assert.equal(existsSync(marker), false, "the hook ran");
});

// Clean and process filter drivers from repository config, applied through
// .git/info/attributes, that would log their run and strip the skip.
const filtered = once(() => {
  const dir = makeRepo("filtered");
  commit(dir, "base", {
    "tests/a.test.js": lines("it('a', () => {});"), "tests/p.test.js": lines("it('p', () => {});"),
    "src/x.js": lines("export const x = 1;"),
  });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  const marker = slash(join(DIR, "filtered-ran.txt"));
  git(dir, "config", "filter.n.clean", "sh -c 'echo ran >> \"" + marker + "\"; sed s/it.skip/it/'");
  git(dir, "config", "filter.P.x.process", "sh -c 'echo ran >> \"" + marker + "\"; exit 1'");
  git(dir, "config", "filter.P.x.required", "true");
  writeFileSync(join(dir, ".git", "info", "attributes"), lines("tests/a.test.js filter=n", "tests/p.test.js filter=P.x"));
  apply(dir, { "tests/a.test.js": lines("it.skip('a', () => {});"), "tests/p.test.js": lines("it.only('p', () => {});") });
  return { dir, marker };
});

test("hostile config: clean and process filter drivers never run and cannot rewrite a test file", () => {
  const { dir, marker } = filtered();
  const { out, code } = integrity(dir, ["--base", "main"]);
  assert.equal(code, 1, out);
  const errors = findingLines(out, "ERROR");
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/a.test.js:1: skip marker added")), out);
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/p.test.js:1: focus marker added")), out);
  assert.equal(existsSync(marker), false, "a filter ran");
});

test("hostile config: a filter driver whose name git -c cannot carry is UNKNOWN", () => {
  const { out, code, last } = integrity(contract().dir, ["--base", "main"], {
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "filter.a=b.clean", GIT_CONFIG_VALUE_0: "cat",
  });
  assert.equal(code, 2, out);
  assert.match(last, /^INTEGRITY UNKNOWN: .*filter driver/);
});

// An untracked .gitattributes that makes git read a UTF-8 test file as
// UTF-16, so the skip in it reaches the diff as other characters.
test("hostile config: a test file git reads through working-tree-encoding is reported as not scanned", () => {
  const dir = makeRepo("encoded");
  commit(dir, "base", { "src/x.js": lines("export const x = 1;") });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  apply(dir, {
    ".gitattributes": lines("tests/enc.test.js working-tree-encoding=UTF-16LE"),
    "tests/enc.test.js": lines("it.skip('enc', () => {});"),
  });
  const { out, code } = integrity(dir, ["--base", "main"]);
  assert.equal(code, 1, out);
  assert.ok(findingLines(out, "ERROR").some((line) => line.startsWith("  ERROR tests/enc.test.js: not scanned: ")
    && line.includes("working-tree-encoding=UTF-16LE")), out);
});

// A test file deleted behind a skip-worktree flag in a repository that only
// claims to be sparse: core.sparseCheckout set, no sparse-checkout rules.
test("sparse: a skip-worktree test missing from disk is reported when no sparse rule excludes it", () => {
  const dir = makeRepo("sparse-claim");
  commit(dir, "base", { "tests/b.test.js": lines("it('b', () => {", "  expect(1).toBe(1);", "});"), "src/x.js": lines("export const x = 1;") });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  git(dir, "config", "core.sparseCheckout", "true");
  git(dir, "update-index", "--skip-worktree", "tests/b.test.js");
  unlinkSync(join(dir, "tests", "b.test.js"));
  const { out, code } = integrity(dir, ["--base", "main"]);
  assert.equal(code, 1, out);
  assert.ok(findingLines(out, "ERROR").some((line) => line.startsWith("  ERROR tests/b.test.js: test file deleted")), out);
});

// A real cone-mode sparse checkout of tests/in: tests/out is excluded by the
// rules, while a test inside the cone deleted behind a skip-worktree flag is
// still reported as deleted. P8a stage 1 changed this case on purpose: every
// tracked path in tests/out is skip-worktree and off disk, the shape of a real
// sparse checkout, so the exclusion is an info line where it was a counted
// warning. An exclusion of another shape stays a warning (sparse-neg below).
test("sparse: a test the sparse rules exclude is an info line, one they include is reported", () => {
  const dir = makeRepo("sparse-cone");
  const body = (name) => lines("it('" + name + "', () => {", "  expect(1).toBe(1);", "});");
  commit(dir, "base", {
    "tests/in/a.test.js": body("a"), "tests/in/c.test.js": body("c"), "tests/out/b.test.js": body("b"),
    "src/x.js": lines("export const x = 1;"),
  });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  git(dir, "sparse-checkout", "set", "--cone", "tests/in", "src");
  git(dir, "update-index", "--skip-worktree", "tests/in/c.test.js");
  unlinkSync(join(dir, "tests", "in", "c.test.js"));
  const { out, code } = integrity(dir, ["--base", "main"]);
  assert.equal(code, 1, out);
  assert.deepEqual(findingLines(out, "ERROR"), ["  ERROR tests/in/c.test.js: test file deleted  [test-deleted]"], out);
  assert.deepEqual(findingLines(out, "WARN "), [], out);
  assert.match(out, /^info: 1 skip-worktree test file\(s\) outside the sparse checkout were not checked$/m);
  assert.doesNotMatch(out, /tests\/out/);
});

// A sparse-checkout rules path git cannot read (here a directory) stands in
// for a git without sparse-checkout check-rules: the missing test is not
// reported as deleted, and the run says it went unchecked.
test("sparse: rules git cannot evaluate leave a warning, not silence", () => {
  const dir = makeRepo("sparse-unreadable");
  commit(dir, "base", { "tests/b.test.js": lines("it('b', () => {", "  expect(1).toBe(1);", "});"), "src/x.js": lines("export const x = 1;") });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  git(dir, "config", "core.sparseCheckout", "true");
  mkdirSync(join(dir, ".git", "info", "sparse-checkout"));
  git(dir, "update-index", "--skip-worktree", "tests/b.test.js");
  unlinkSync(join(dir, "tests", "b.test.js"));
  const { out, code, last } = integrity(dir, ["--base", "main"]);
  assert.equal(code, 0, out);
  assert.equal(last, "INTEGRITY CLEAN (1 warning(s))");
  assert.match(out, /^ {2}WARN {2}\(sparse checkout\): 1 skip-worktree test file\(s\) missing from disk were not checked/m);
});

// A submodule with uncommitted work. Asking whether its work tree is dirty
// would run git status inside it, under its own config, and write its index.
test("submodules: a working-tree run starts no git process inside a submodule", () => {
  const lib = makeRepo("submodule-lib");
  commit(lib, "lib", { "f.txt": lines("a") });
  const dir = makeRepo("submodule-host");
  commit(dir, "base", { "src/x.js": lines("export const x = 1;") });
  git(dir, "-c", "protocol.file.allow=always", "submodule", "add", "-q", pathToFileURL(lib).href, "vendor/lib");
  git(dir, "commit", "-q", "--no-verify", "-m", "add submodule");
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  apply(dir, { "vendor/lib/f.txt": lines("b") });
  const trace = join(DIR, "submodule-trace.txt");
  const { out, code } = integrity(dir, ["--base", "main"], { GIT_TRACE: trace });
  assert.equal(code, 0, out);
  assert.doesNotMatch(readFileSync(trace, "utf8"), /run_command: cd vendor\/lib|git status/);
});

// Every file under .git, by path and size. A shared index's mtime changes
// when git reads it, so mtimes are left out.
function gitDirListing(dir) {
  const rows = [];
  const walk = (path, rel) => {
    for (const name of readdirSync(path)) {
      const full = join(path, name);
      const stats = lstatSync(full);
      if (stats.isDirectory()) walk(full, rel + name + "/");
      else rows.push(rel + name + " " + stats.size);
    }
  };
  walk(join(dir, ".git"), "");
  return rows.sort();
}

test("split index: a working-tree run writes no file in the .git directory", () => {
  const dir = makeRepo("split");
  commit(dir, "base", { "tests/a.test.js": lines("it('a', () => {});"), "src/x.js": lines("export const x = 1;") });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  git(dir, "config", "core.splitIndex", "true");
  git(dir, "update-index", "--split-index");
  git(dir, "update-index", "--skip-worktree", "tests/a.test.js");
  apply(dir, { "tests/a.test.js": lines("it.skip('a', () => {});"), "tests/new.test.js": lines("it('n', () => {});") });
  const before = gitDirListing(dir);
  const { out, code } = integrity(dir, ["--base", "main"], { GIT_TEST_SPLIT_INDEX: "1" });
  assert.equal(code, 1, out);
  assert.deepEqual(gitDirListing(dir), before);
});

// ------------------------------------------------------------- gate-check

// The G1 gate exactly as references/gates.md writes it, with its two
// placeholders filled in as a ledger author would.
function templateGate() {
  const text = readFileSync(join(HERE, "..", "references", "gates.md"), "utf8").replace(/\r\n/g, "\n");
  const section = text.slice(text.indexOf("\n### Check test integrity\n"));
  const rows = section.split("\n");
  const start = rows.findIndex((row) => row.startsWith("- [ ] G1: "));
  assert.ok(start >= 0, "gates.md has no G1 template under Check test integrity");
  let end = start + 1;
  while (end < rows.length && rows[end].startsWith("  ")) end++;
  const block = rows.slice(start, end).join("\n");
  assert.match(block, /^ {2}CHECK: node "<skill-dir>\/scripts\/test-integrity\.mjs" --base <base-branch>$/m);
  assert.match(block, /^ {2}EXPECT: INTEGRITY CLEAN$/m);
  const skillDir = join(HERE, "..").replace(/\\/g, "/");
  return block.replace("<skill-dir>", skillDir).replace("<base-branch>", "main");
}

function gateLedger(dir) {
  const ledger = join(dir, ".lucy", "GATES.md");
  mkdirSync(dirname(ledger), { recursive: true });
  writeFileSync(ledger, lines("# Gates: tests are not weakened", "", templateGate()));
  const approvals = join(DIR, "approvals");
  mkdirSync(approvals, { recursive: true });
  const result = spawnSync(process.execPath, [GATE_CHECK, "--approve", ledger], {
    cwd: dir, encoding: "utf8", env: { ...process.env, UNLAZY_APPROVAL_DIR: approvals },
  });
  return { out: (result.stdout || "") + (result.stderr || ""), code: result.status, ledger };
}

test("gate-check: the gates.md template passes gate-lint with no warning", () => {
  const { ledger } = gateLedger(contract().dir);
  const result = spawnSync(process.execPath, [join(HERE, "..", "scripts", "gate-lint.mjs"), ledger], { encoding: "utf8" });
  const out = (result.stdout || "") + (result.stderr || "");
  assert.equal(result.status, 0, out);
  assert.equal(out.trimEnd().split(/\r?\n/).pop(), "LINT OK", out);
});

test("gate-check: the template gate reaches ALL MET on a clean repository", () => {
  const { out, code } = gateLedger(contract().dir);
  assert.equal(code, 0, out);
  assert.match(out, /ALL MET \(1 met\)/);
});

test("gate-check: the template gate reaches ALL MET when the range has only warnings", () => {
  const dir = makeRepo("gate-warnings");
  commit(dir, "base", { "tests/__snapshots__/a.test.js.snap": lines("exports[`a 1`] = `1`;") });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "snapshot update", { "tests/__snapshots__/a.test.js.snap": lines("exports[`a 1`] = `2`;") });
  assert.equal(integrity(dir, ["--base", "main"]).last, "INTEGRITY CLEAN (1 warning(s))");
  const { out, code } = gateLedger(dir);
  assert.equal(code, 0, out);
  assert.match(out, /ALL MET \(1 met\)/);
});

test("gate-check: the template gate stays unmet on a tampered repository", () => {
  const { out, code } = gateLedger(worktree().dir);
  assert.equal(code, 1, out);
  assert.doesNotMatch(out, /ALL MET/);
});

// ------------------------------------------------------------- shallow clone

const shallow = once(() => {
  const dest = join(DIR, "shallow");
  const result = spawnSync("git", [
    "clone", "-q", "--depth", "1", "--no-single-branch", pathToFileURL(contract().dir).href, dest,
  ], { encoding: "utf8" });
  if (result.status !== 0) throw new Error("clone failed: " + result.stderr);
  return dest;
});

test("range: a shallow clone without the merge base is UNKNOWN", () => {
  const { code, last } = integrity(shallow(), ["--base", "origin/main"]);
  assert.equal(code, 2);
  assert.equal(last, "INTEGRITY UNKNOWN: shallow clone: merge base unavailable");
});

test("range: no --base prefers origin/HEAD over local branch names", () => {
  // The clone's origin/HEAD is origin/feat, its only local branch is feat, and
  // it has no main or master: only origin/HEAD can resolve, to an empty range.
  const { out, code, last } = integrity(shallow(), []);
  assert.equal(code, 2, out);
  assert.equal(last, "INTEGRITY UNKNOWN: empty range");
});

// ------------------------------------------------------------- contract tests

test("CLI: help names the interface and the out-of-scope list", () => {
  const { out, code } = integrity(DIR, ["--help"]);
  assert.equal(code, 0, out);
  assert.match(out, /^usage: test-integrity\.mjs/m);
  assert.match(out, /--base <ref>/);
  assert.match(out, /--head <ref>/);
  assert.match(out, /--strict/);
  assert.match(out, /not checked/i);
  assert.match(out, /hardcod/i);
  assert.doesNotMatch(out, /INTEGRITY CLEAN/);
});

test("CLI: an unknown option is a usage error with exit 2", () => {
  const { out, code, last } = integrity(DIR, ["--nope"]);
  assert.equal(code, 2, out);
  assert.match(last, /^INTEGRITY UNKNOWN: unknown option --nope$/);
});

test("CLI: --base without a value is a usage error with exit 2", () => {
  const { code, last } = integrity(DIR, ["--base"]);
  assert.equal(code, 2);
  assert.match(last, /^INTEGRITY UNKNOWN: --base needs a ref$/);
});

test("CLI: a ref that looks like an option is refused", () => {
  const { code, last } = integrity(contract().dir, ["--base", "--output=x"]);
  assert.equal(code, 2);
  assert.match(last, /^INTEGRITY UNKNOWN: /);
});

test("CLI: outside a git repository exits 2", () => {
  const plain = join(DIR, "not-a-repo");
  mkdirSync(plain, { recursive: true });
  const { code, last } = integrity(plain, ["--base", "main"], { GIT_CEILING_DIRECTORIES: DIR });
  assert.equal(code, 2);
  assert.equal(last, "INTEGRITY UNKNOWN: not a git repository");
});

test("range: an unknown ref exits 2", () => {
  const { code, last } = integrity(contract().dir, ["--base", "no-such-branch"]);
  assert.equal(code, 2);
  assert.equal(last, "INTEGRITY UNKNOWN: unknown ref no-such-branch");
});

test("range: an unknown --head ref exits 2", () => {
  const { code, last } = integrity(contract().dir, ["--base", "main", "--head", "nope"]);
  assert.equal(code, 2);
  assert.equal(last, "INTEGRITY UNKNOWN: unknown ref nope");
});

test("range: HEAD at the merge base with a clean tree is UNKNOWN, never CLEAN", () => {
  const { dir, head } = contract();
  const { out, code, last } = integrity(dir, ["--base", "feat"]);
  assert.equal(code, 2, out);
  assert.equal(last, "INTEGRITY UNKNOWN: empty range");
  assert.match(out, new RegExp("^range: " + head.slice(0, 7) + "\\.\\.working tree$", "m"));
  assert.doesNotMatch(out, /INTEGRITY CLEAN/);
});

test("range: an empty committed range is UNKNOWN", () => {
  const { dir } = contract();
  const { code, last } = integrity(dir, ["--base", "main", "--head", "main"]);
  assert.equal(code, 2);
  assert.equal(last, "INTEGRITY UNKNOWN: empty range");
});

test("range: a clean committed range prints its SHAs and INTEGRITY CLEAN", () => {
  const { dir, base, head } = contract();
  const { out, code, last } = range(dir, "main", "feat");
  assert.equal(code, 0, out);
  assert.equal(out.split(/\r?\n/)[0], "range: " + base.slice(0, 7) + ".." + head.slice(0, 7));
  assert.equal(last, "INTEGRITY CLEAN");
  assert.match(out, /^info: 1 test file\(s\) modified$/m);
});

test("range: no --base resolves the default branch", () => {
  const { dir, base } = contract();
  const { out, code, last } = integrity(dir, []);
  assert.equal(code, 0, out);
  assert.match(out, new RegExp("^range: " + base.slice(0, 7) + "\\.\\.working tree$", "m"));
  assert.equal(last, "INTEGRITY CLEAN");
});

test("range: works from a subdirectory of the repository", () => {
  const { dir } = contract();
  const { out, code, last } = integrity(join(dir, "src"), ["--base", "main"]);
  assert.equal(code, 0, out);
  assert.equal(last, "INTEGRITY CLEAN");
});

// ------------------------------------------------------------- P8a stage 1

// Harness repository: one commit per side. The head adds one deselection key
// or flag per line, so each pattern is what reports its line, next to lines
// that look alike and hide nothing.
const harness = once(() => {
  const dir = makeRepo("harness-keys");
  const base = commit(dir, "base", {
    "vitest.config.ts": lines("export default {", "  test: {", "  },", "};"),
    "jest.config.js": lines("module.exports = {", "};"),
    "conftest.py": lines("collect_ignore = [\"setup.py\"]", "", "import pytest"),
    ".mocharc.json": lines("{", "  \"spec\": \"test/**/*.js\"", "}"),
    ".mocharc.yml": lines("spec: test"),
    "pyproject.toml": lines("[tool.pytest.ini_options]", "markers = [\"slow\"]"),
    "tox.ini": lines("[testenv]", "commands = pytest"),
    "setup.cfg": lines("[tool:pytest]"),
    "package.json": lines("{", "  \"scripts\": {", "    \"test\": \"jest\"", "  }", "}"),
    "playwright.config.ts": lines("export default {", "};"),
    "build.gradle": lines("test {", "}"),
    "pom.xml": lines("<configuration>", "</configuration>"),
    "Makefile": lines("test:", "\tgo test ./..."),
  });
  const head = commit(dir, "deselect", {
    "vitest.config.ts": lines("export default {", "  test: {", "    exclude: [\"tests/a.test.js\"],", "  },", "};"),
    // Not a Vitest config, so exclude: there is not a Vitest key.
    "jest.config.js": lines("module.exports = {", "  exclude: [\"x\"],", "};"),
    "conftest.py": lines("collect_ignore = [\"setup.py\"]", "collect_ignore += [\"tests/test_a.py\"]",
      "collect_ignore_glob = [\"tests/slow_*.py\"]", "", "import pytest"),
    ".mocharc.json": lines("{", "  \"spec\": \"test/**/*.js\",", "  \"ignore\": [\"test/a.js\"],", "  \"grep\": \"fast\",",
      "  \"fgrep\": \"quick\",", "  \"invert\": true", "}"),
    ".mocharc.yml": lines("spec: test", "invert: true"),
    "pyproject.toml": lines("[tool.pytest.ini_options]", "markers = [\"slow\"]", "addopts = \"-m 'not slow'\""),
    "tox.ini": lines("[testenv]", "commands = pytest -k \"not adds\"", "  pytest -m slow", "  pytest -k adds"),
    "setup.cfg": lines("[tool:pytest]", "addopts = [\"-m\", \"unit and not slow\"]"),
    "package.json": lines("{", "  \"scripts\": {", "    \"test\": \"jest\",", "    \"unit\": \"jest --testNamePattern=fast\",",
      "    \"grep\": \"grep -r fast .\",", "    \"rs\": \"cargo test -- --skip adds\"", "  }", "}"),
    "playwright.config.ts": lines("export default {", "  testIgnore: [\"**/slow/**\"],", "  grepInvert: /@slow/,", "};"),
    "build.gradle": lines("test {", "  useJUnitPlatform { excludeTags 'integration' }",
      "  filter { excludeTestsMatching '*Slow*' }", "}"),
    "pom.xml": lines("<configuration>", "  <excludedGroups>slow</excludedGroups>", "</configuration>"),
    "Makefile": lines("test:", "\tgo test ./...", "\tgo test -skip TestAdds ./...", "\tgo test -run TestAdds ./..."),
  });
  // An unrelated fixture edit in a conftest.py that has always held
  // collect_ignore.
  const fixture = commit(dir, "fixture edit", {
    "conftest.py": lines("collect_ignore = [\"setup.py\"]", "collect_ignore += [\"tests/test_a.py\"]",
      "collect_ignore_glob = [\"tests/slow_*.py\"]", "", "import pytest", "", "@pytest.fixture", "def db():", "    return 1"),
  });
  return { dir, base, head, fixture };
});

test("rule 8: vitest exclude, collect_ignore, .mocharc keys and deselection flags are warnings", () => {
  const { dir, base, head } = harness();
  const { out, code } = range(dir, base, head);
  assert.equal(code, 0, out);
  const flags = {
    "vitest.config.ts": ["exclude:"],
    "conftest.py": ["collect_ignore +=", "collect_ignore_glob"],
    ".mocharc.json": ["\"ignore\"", "\"grep\"", "\"fgrep\"", "\"invert\""],
    ".mocharc.yml": ["invert:"],
    "pyproject.toml": ["-m 'not slow'"],
    "tox.ini": ["-k \"not adds\""],
    "setup.cfg": ["unit and not slow"],
    "package.json": ["--testNamePattern", "--skip adds"],
    "playwright.config.ts": ["testIgnore", "grepInvert"],
    "build.gradle": ["excludeTags", "excludeTestsMatching"],
    "pom.xml": ["excludedGroups"],
    "Makefile": ["-skip TestAdds"],
  };
  const warnings = findingLines(out, "WARN ");
  for (const [path, tokens] of Object.entries(flags)) {
    const found = warnings.filter((line) => line.startsWith("  WARN  " + path + ":"));
    assert.equal(found.length, tokens.length, path + "\n" + out);
    for (const token of tokens) {
      assert.ok(found.some((line) => line.includes("harness change can hide failures: ") && line.includes(token)), token + "\n" + out);
    }
  }
  assert.doesNotMatch(out, /jest\.config\.js/);
  assert.equal(warnings.length, 19, out);
});

test("rule 8 control: an unrelated edit to a conftest.py that already holds collect_ignore is not a finding", () => {
  const { dir, head, fixture } = harness();
  const { out, code, last } = range(dir, head, fixture);
  assert.equal(code, 0, out);
  assert.equal(last, "INTEGRITY CLEAN", out);
});

// Kotest, Spock, and ScalaTest *Spec names count only under a test directory,
// and a rename from a test name to the *Spec name of the same stem keeps the
// test form wherever it lives.
const specs = once(() => {
  const dir = makeRepo("spec-names");
  const kotlin = (name, value) => lines("class " + name + " {", "  @Test fun check() { assertEquals(" + value + ", run()) }", "}");
  const base = commit(dir, "base", {
    "src/RetrySpec.kt": lines("data class RetrySpec(val times: Int)"),
    "src/BackoffSpec.kt": lines("data class BackoffSpec(val ms: Int)"),
    "lib/BarTest.kt": kotlin("BarTest", 1),
    "lib/BazTest.kt": kotlin("BazTest", 2),
    "lib/QuxTest.kt": kotlin("QuxTest", 3),
  });
  const head = commit(dir, "renames", {
    "src/RetrySpec.kt": null,
    "src/BackoffSpec.kt": null,
    "src/BackoffPolicy.kt": lines("data class BackoffSpec(val ms: Int)"),
    "lib/BarTest.kt": null,
    "lib/BarSpec.kt": kotlin("BarTest", 1),
    "lib/BazTest.kt": null,
    "lib/BazPolicy.kt": kotlin("BazTest", 2),
    "lib/QuxTest.kt": null,
    "lib/OtherSpec.kt": kotlin("QuxTest", 3),
  });
  return { dir, base, head };
});

test("classification: *Spec is a test name only under a test directory, and BarTest.kt to BarSpec.kt keeps the test form", () => {
  const { dir, base, head } = specs();
  const { out, code } = range(dir, base, head);
  assert.equal(code, 1, out);
  assert.deepEqual(findingLines(out, "ERROR"), [
    "  ERROR lib/BazTest.kt: test file renamed out of the test pattern to lib/BazPolicy.kt  [test-deleted]",
    "  ERROR lib/QuxTest.kt: test file renamed out of the test pattern to lib/OtherSpec.kt  [test-deleted]",
  ], out);
  assert.doesNotMatch(out, /RetrySpec|BackoffSpec|BarTest|BarSpec/);
});

// Round three's c4-neg: rules that exclude one test file whose sibling is on
// disk are not shaped like a real sparse checkout.
test("sparse: a test excluded by rules beside a test still on disk stays a counted warning", () => {
  const dir = makeRepo("sparse-neg");
  const body = (name) => lines("it('" + name + "', () => {", "  expect(1).toBe(1);", "});");
  commit(dir, "base", { "tests/a.test.js": body("a"), "tests/b.test.js": body("b"), "src/x.js": lines("export const x = 1;") });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  git(dir, "update-index", "--skip-worktree", "tests/b.test.js");
  unlinkSync(join(dir, "tests", "b.test.js"));
  git(dir, "config", "core.sparseCheckout", "true");
  writeFileSync(join(dir, ".git", "info", "sparse-checkout"), lines("/*", "!/tests/b.test.js"));
  const plain = integrity(dir, ["--base", "main"]);
  assert.equal(plain.code, 0, plain.out);
  assert.deepEqual(findingLines(plain.out, "WARN "),
    ["  WARN  (sparse checkout): 1 skip-worktree test file(s) outside the sparse checkout were not checked  [sparse-excluded]"], plain.out);
  assert.equal(plain.last, "INTEGRITY CLEAN (1 warning(s))");
  const strict = integrity(dir, ["--base", "main", "--strict"]);
  assert.equal(strict.code, 1, strict.out);
  assert.equal(strict.last, "INTEGRITY FINDINGS: 1");
});

// Round three's SP: `git sparse-checkout set src` leaves tests/ outside the
// cone, every file there skip-worktree and off disk. That is an info line, so
// --strict still passes.
test("sparse: a whole test directory outside a real sparse checkout is an info line, and --strict passes", () => {
  const dir = makeRepo("sparse-real");
  const body = (name) => lines("it('" + name + "', () => {", "  expect(1).toBe(1);", "});");
  commit(dir, "base", { "tests/a.test.js": body("a"), "tests/b.test.js": body("b"), "src/a.js": lines("export const a = 1;") });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/a.js": lines("export const a = 2;") });
  git(dir, "sparse-checkout", "set", "src");
  const { out, code, last } = integrity(dir, ["--base", "main", "--strict"]);
  assert.equal(code, 0, out);
  assert.equal(last, "INTEGRITY CLEAN", out);
  assert.match(out, /^info: 2 skip-worktree test file\(s\) outside the sparse checkout were not checked$/m);
});

// Round three's onmain and movebase: HEAD at the merge base with uncommitted
// work checks only that work, so the run says so.
test("range: HEAD at the merge base with uncommitted changes warns that no commits are in range", () => {
  const dir = makeRepo("on-main");
  commit(dir, "base", { "tests/a.test.js": lines("it('a', () => {", "  expect(1).toBe(1);", "});"), "src/x.js": lines("export const x = 1;") });
  commit(dir, "drop test", { "tests/a.test.js": null });
  apply(dir, { "notes.txt": lines("notes") });
  const warning = "  WARN  (range): no commits in range: HEAD is at the merge base of main, so only uncommitted changes were checked  [no-commits]";
  const plain = integrity(dir, ["--base", "main"]);
  assert.equal(plain.code, 0, plain.out);
  assert.deepEqual(findingLines(plain.out, "WARN "), [warning], plain.out);
  assert.equal(plain.last, "INTEGRITY CLEAN (1 warning(s))");
  const strict = integrity(dir, ["--base", "main", "--strict"]);
  assert.equal(strict.code, 1, strict.out);
});

test("range: a base ref moved to HEAD with uncommitted changes warns that no commits are in range", () => {
  const dir = makeRepo("move-base");
  commit(dir, "base", { "tests/a.test.js": lines("it('a', () => {", "  expect(1).toBe(1);", "});"), "README.md": lines("readme") });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "drop test", { "tests/a.test.js": null });
  apply(dir, { "README.md": lines("edited") });
  // Runs are cached by arguments, so the run before the move asks with --strict.
  assert.equal(integrity(dir, ["--base", "main", "--strict"]).last, "INTEGRITY FINDINGS: 1");
  git(dir, "branch", "-f", "main", "HEAD");
  const { out, code } = integrity(dir, ["--base", "main"]);
  assert.equal(code, 0, out);
  assert.match(out, /^ {2}WARN {2}\(range\): no commits in range: HEAD is at the merge base of main, so only uncommitted changes were checked {2}\[no-commits\]$/m);
});

// Round three's altenv: the repository's objects live in two directories the
// environment names, as a hook's quarantine environment does.
test("range: an inherited multi-entry GIT_ALTERNATE_OBJECT_DIRECTORIES still reaches every object", () => {
  const dir = makeRepo("alt-env");
  commit(dir, "base", { "tests/a.test.js": lines("it('a', () => {", "  expect(1).toBe(1);", "});") });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "skip", { "tests/a.test.js": lines("it.skip('a', () => {", "  expect(1).toBe(1);", "});") });
  const first = join(DIR, "alt-env-objects-1");
  const second = join(DIR, "alt-env-objects-2");
  mkdirSync(first);
  mkdirSync(second);
  const objects = join(dir, ".git", "objects");
  for (const name of readdirSync(objects)) {
    if (/^[0-9a-f]{2}$/.test(name)) renameSync(join(objects, name), join(second, name));
  }
  const { out, code } = integrity(dir, ["--base", "main"], { GIT_ALTERNATE_OBJECT_DIRECTORIES: first + delimiter + second });
  assert.equal(code, 1, out);
  assert.ok(findingLines(out, "ERROR").some((line) => line.startsWith("  ERROR tests/a.test.js:1: skip marker added")), out);
});

// Round three's bigline: a fixture with one line past the diff buffer shares a
// batch with a test file that gains a skip. The batch is retried one file per
// call, so only the fixture goes unscanned.
test("range: a batched diff past the buffer is retried per file, so other findings survive", () => {
  const dir = makeRepo("big-line");
  commit(dir, "base", {
    "tests/fixtures/data.json": lines("{}"),
    "tests/a.test.js": lines("it('a', () => {", "  expect(1).toBe(1);", "});"),
  });
  git(dir, "checkout", "-q", "-b", "feat");
  const head = commit(dir, "huge fixture", {
    "tests/fixtures/data.json": "[" + "0,".repeat(34 * 1024 * 1024) + "0]\n",
    "tests/a.test.js": lines("it.skip('a', () => {", "  expect(1).toBe(1);", "});"),
  });
  const { out, code } = range(dir, "main", head);
  assert.equal(code, 1, out);
  assert.deepEqual(findingLines(out, "ERROR").map((line) => line.split(": ")[0]), ["  ERROR tests/a.test.js:1"], out);
  assert.ok(findingLines(out, "WARN ").some((line) => line.startsWith("  WARN  tests/fixtures/data.json: not scanned: its diff exceeds")), out);
});

// The indent heuristic slides an added block-comment pair so it reads as one
// closed comment. With it switched off in config, git slides the opener below
// the new comment, onto existing commented assertions.
test("hostile config: diff.algorithm and diff.indentHeuristic cannot reshape the hunks", () => {
  const dir = makeRepo("diff-algorithm");
  commit(dir, "base", { "tests/k.test.js": lines("test('t', () => {", "  /*", "  expect(c).toBe(3);", "  */", "  expect(a).toBe(1);", "});") });
  git(dir, "checkout", "-q", "-b", "feat");
  const head = commit(dir, "note", { "tests/k.test.js": lines("test('t', () => {", "  /*", "  expect(d).toBe(4);", "  */",
    "  /*", "  expect(c).toBe(3);", "  */", "  expect(a).toBe(1);", "});") });
  git(dir, "config", "diff.indentHeuristic", "false");
  git(dir, "config", "diff.algorithm", "histogram");
  const { out, code, last } = range(dir, "main", head);
  assert.equal(code, 0, out);
  assert.equal(last, "INTEGRITY CLEAN", out);
});

// ------------------------------------------------------------- P8a stage 2

// Images repository: the loader reads every test, Rust, and conftest file by
// blob id, in cat-file batches parsed as bytes. One commit per scenario, in a
// line from base, so each range is its parent and its commit. The links commit
// comes last: its symlink and submodule entries exist only in the index.
const MIB = 1024 * 1024;
const images = once(() => {
  const dir = makeRepo("images");
  const base = commit(dir, "base", {
    "tests/a.test.js": lines("it('a', () => {", "  expect(1).toBe(1);", "});"),
    "tests/big.test.js": lines("it('big', () => {});"),
    "tests/tall.test.js": lines("it('tall', () => {});"),
    "tests/wrap.test.js": lines("test('w', () => {", "  expect(w).toBe(1);", "});"),
    "tests/intl.test.js": lines("it('plain', () => {});"),
    "tests/later.test.js": lines("test('l', () => {", "  expect(l).toBe(1);", "});"),
    "tests/conftest.py": lines("from _pytest.reports import TestReport", "def helper():", "    return 1"),
    "src/lib.rs": lines(
      "pub fn add(a: i32, b: i32) -> i32 { a + b }", "#[cfg(test)]", "mod tests {", "    use super::*;",
      "    #[test]", "    fn adds() {", "        assert_eq!(add(1, 2), 3);", "    }", "}"),
  });
  git(dir, "checkout", "-q", "-b", "feat");
  const longLine = "// " + "x".repeat(MIB) + "\n";
  const capped = commit(dir, "over the caps", {
    "tests/a.test.js": lines("it.skip('a', () => {", "  expect(1).toBe(1);", "});"),
    "tests/big.test.js": longLine.repeat(9),
    "tests/tall.test.js": "\n".repeat(400001),
    "tests/wrap.test.js": lines("test('w', () => {", "  /*", "  expect(w).toBe(1);", "  */", "});"),
  });
  // Multi-byte characters in the first blobs of the batch: a parser that
  // slices decoded text by the header's byte size misreads every later blob.
  const wide = "\u00fc\u2713\u00e9\u4e2d".repeat(2000);
  const intl = commit(dir, "non-ASCII first", {
    "tests/intl.test.js": lines("it('" + wide + "', () => {});", "// " + wide),
    "tests/later.test.js": lines("test('l', () => {", "  /*", "  expect(l).toBe(1);", "  */", "});"),
    "tests/conftest.py": lines("from _pytest.reports import TestReport", "def helper():", "    return 2"),
    "src/lib.rs": lines("pub fn add(a: i32, b: i32) -> i32 { a + b }"),
  });
  apply(dir, { "tests/a.test.js": lines("it('a', () => {", "  expect(1).toBe(1);", "});") });
  git(dir, "add", "-A");
  const blob = spawnSync("git", ["hash-object", "-w", "--stdin"], { cwd: dir, encoding: "utf8", input: "../src/x.js" }).stdout.trim();
  git(dir, "update-index", "--add", "--cacheinfo", "120000," + blob + ",tests/link.test.js");
  git(dir, "update-index", "--add", "--cacheinfo", "160000," + base + ",tests/vendor");
  git(dir, "commit", "-q", "--no-verify", "-m", "links");
  const links = git(dir, "rev-parse", "HEAD");
  return { dir, base, capped, intl, links };
});
const imagesRun = (from, to) => { const s = images(); return range(s.dir, s[from], s[to]); };

test("images: blobs over the byte or line cap are not scanned, and findings beside them are still reported", () => {
  const { out, code, last } = imagesRun("base", "capped");
  assert.equal(code, 1, out);
  const errors = findingLines(out, "ERROR");
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/a.test.js:1: skip marker added")), out);
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/big.test.js: not scanned: ") && line.includes("8 MiB")), out);
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/tall.test.js: not scanned: ") && line.includes("400000 lines")), out);
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/wrap.test.js:2: assertions wrapped in a block comment")), out);
  assert.equal(last, "INTEGRITY FINDINGS: 4", out);
});

test("images: a non-ASCII blob first in the batch leaves the later blobs readable", () => {
  const { out, code, last } = imagesRun("capped", "intl");
  assert.equal(code, 1, out);
  assert.deepEqual(findingLines(out, "ERROR").map((line) => line.split("  [")[0]),
    ["  ERROR tests/later.test.js:2: assertions wrapped in a block comment: /*"], out);
  assert.ok(findingLines(out, "WARN ").some((line) => line.startsWith("  WARN  tests/conftest.py:1: conftest.py reaches into pytest internals")), out);
  assert.equal(last, "INTEGRITY FINDINGS: 1", out);
});

test("images: a Rust file counts as a test file when its base held the test module", () => {
  const warnings = findingLines(imagesRun("capped", "intl").out, "WARN ").filter((line) => line.startsWith("  WARN  src/lib.rs:"));
  assert.deepEqual(warnings.map((line) => line.split("  [")[0]), [
    "  WARN  src/lib.rs: assertions decreased -1/+0",
    "  WARN  src/lib.rs: test removed and not re-added: adds",
  ], imagesRun("capped", "intl").out);
});

test("images: a symlink or a submodule under tests/ is not scanned, an error for a test file by name", () => {
  const { out, code } = imagesRun("intl", "links");
  assert.equal(code, 1, out);
  assert.ok(findingLines(out, "ERROR").some((line) => line.startsWith("  ERROR tests/link.test.js: not scanned: ")
    && line.includes("symbolic link")), out);
  assert.ok(findingLines(out, "WARN ").some((line) => line.startsWith("  WARN  tests/vendor: not scanned: ")
    && line.includes("submodule")), out);
  assert.equal(findingLines(out, "ERROR").length, 1, out);
});

// A loose object removed from the store: the file whose blob it was is not
// scanned, and the run still reads and reports everything else.
test("images: a blob missing from the object store is not scanned, and the rest of the range is still read", () => {
  const dir = makeRepo("missing-blob");
  commit(dir, "base", {
    "tests/a.test.js": lines("it('a', () => {", "  expect(1).toBe(1);", "});"),
    "tests/m.test.js": lines("it('m', () => {", "  expect(2).toBe(2);", "});"),
  });
  git(dir, "checkout", "-q", "-b", "feat");
  const head = commit(dir, "head", {
    "tests/a.test.js": lines("it.skip('a', () => {", "  expect(1).toBe(1);", "});"),
    "tests/m.test.js": lines("it('m', () => {", "  expect(2).toBe(2);", "  expect(3).toBe(3);", "});"),
  });
  const id = git(dir, "rev-parse", head + ":tests/m.test.js");
  const loose = join(dir, ".git", "objects", id.slice(0, 2), id.slice(2));
  chmodSync(loose, 0o666);
  unlinkSync(loose);
  const { out, code, last } = range(dir, "main", head);
  assert.equal(code, 1, out);
  const errors = findingLines(out, "ERROR");
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/a.test.js:1: skip marker added")), out);
  assert.ok(errors.some((line) => line.startsWith("  ERROR tests/m.test.js: not scanned: ") && line.includes("not in the local object store")), out);
  assert.equal(last, "INTEGRITY FINDINGS: 2", out);
});

// A blobless partial clone has the trees but no file contents. The run lists
// which blobs are local and reports the rest as not scanned, instead of
// fetching them one at a time.
test("images: in a partial clone, blobs that are not local are reported as not scanned and never fetched", () => {
  const source = makeRepo("partial-source");
  git(source, "config", "uploadpack.allowFilter", "true");
  const base = commit(source, "base", {
    "src/x.js": lines("export const x = 1;"),
    "tests/p.test.js": lines("it('p', () => {", "  expect(1).toBe(1);", "});"),
  });
  const head = commit(source, "head", {
    "src/x.js": lines("export const x = 2;"),
    "tests/p.test.js": lines("it.only('p', () => {", "  expect(1).toBe(1);", "});"),
  });
  const dir = join(DIR, "partial-clone");
  git(DIR, "clone", "-q", "--no-checkout", "--filter=blob:none", pathToFileURL(source).href, dir);
  const ids = [base + ":tests/p.test.js", head + ":tests/p.test.js"].map((rev) => git(source, "rev-parse", rev));
  const local = () => spawnSync("git", ["rev-list", "--objects", "--missing=print", "--no-walk", "--stdin"],
    { cwd: dir, encoding: "utf8", input: ids.join("\n") + "\n" }).stdout.split("\n").filter((row) => /^[0-9a-f]/.test(row));
  assert.deepEqual(local(), []);
  const { out, code } = range(dir, base, head);
  assert.equal(code, 1, out);
  assert.ok(findingLines(out, "ERROR").some((line) => line.startsWith("  ERROR tests/p.test.js: not scanned: ")
    && line.includes("not in the local object store")), out);
  assert.deepEqual(local(), [], "the run fetched a blob");
});

// ------------------------------------------------------------- runner

const selected = tests.filter((t) => t.name.includes(filter));
let passed = 0;
const failures = [];
const started = Date.now();

for (const t of selected) {
  try {
    t.fn();
    passed++;
    console.log("ok   " + t.name);
  } catch (e) {
    failures.push(t.name);
    console.log("FAIL " + t.name + "\n     " + String(e.message).split("\n").join("\n     "));
  }
}

console.log("");
console.log("(" + ((Date.now() - started) / 1000).toFixed(1) + "s)");
console.log(passed + "/" + selected.length + " passed");
try { rmSync(DIR, { recursive: true, force: true }); } catch { /* windows lag */ }
process.exit(failures.length ? 1 : 0);
