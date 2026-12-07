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
import { prettierLayout, verdictOf } from "./prettier-layout.mjs";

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
    "tests/plain.test.js": lines("test('plain', () => { expect(two()).toBe(2); });"),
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
  const NBSP = String.fromCodePoint(0xa0);
  // Fix round, stage 8 (evidence-replay ER-7): the break escapes each
  // whitespace character and keeps the casing, so the printed path is the
  // real one, two spaces and a no-break space included.
  const names = {
    ["tests/esc" + ESC + "[31mred.test.js"]: "tests/esc\\x1b[31mred.test.js",
    ["tests/bidi" + RLO + "gnp.test.js"]: "tests/bidi\\u202egnp.test.js",
    "tests/INTEGRITY FINDINGS.test.js": "tests/INTEGRITY\\x20FINDINGS.test.js",
    "tests/integrity clean.test.js": "tests/integrity\\x20clean.test.js",
    "tests/Integrity  Unknown.test.js": "tests/Integrity\\x20\\x20Unknown.test.js",
    ["tests/integrity" + NBSP + "unknown.test.js"]: "tests/integrity\\xa0unknown.test.js",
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
  assert.equal(last, "INTEGRITY FINDINGS: 7");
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

// Expected flip (P8a status model, spec rule 3): hunks.test.js was an error
// at :7 while the excuse had to sit in the marker's hunk. Under the status
// model 'one' and 'two' keep their status, and the skip on the new test
// 'fresh' is a retitle of the gone skipped test 'old' in the same file, which
// lost no test that ran. Nothing that ran before stops running, so it is no
// finding. The two swaps, where an existing test starts being skipped, stay
// errors.
test("rule 2: a removed skipped test does not excuse skipping the test beside it, and a skipped test may move within its file", () => {
  const run = secondRun("wrapped", "swapped");
  assert.match(linesFor(run, "ERROR", "tests/swap.test.js").join("\n"), /:1: skip marker added: it\.skip\('checkout total'/, run.out);
  assert.equal(linesFor(run, "ERROR", "tests/hunks.test.js").length, 0, run.out);
  assert.match(linesFor(run, "ERROR", "tests/swapwrap.test.js").join("\n"), /:1: skip marker added: it\.skip\(  /, run.out);
  assert.equal(findingLines(run.out, "ERROR").length, 2, run.out);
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

// Expected flip (P8a status model, spec "Tests are": PHP `function test*`):
// this case was written when the script did not recognize PHPUnit methods, so
// both files took the no-names path and SubTest.php, re-added with as many
// assertions, was no finding. The model now names testIt in both deleted
// files, the new files declare only testCoversTheWholeBehaviourAgain, and a
// test moved and renamed matches nothing, so both deletions are errors, as XM
// is. The no-names path itself is covered by "images/r1" below, with tests
// whose titles are computed. The new files differ enough that git pairs no rename.
test("rule 1: a deleted PHPUnit file whose test methods were renamed elsewhere is an error, even with as many assertions", () => {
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
  assert.deepEqual(findingLines(out, "ERROR"), ["  ERROR tests/Unit/AddTest.php: test file deleted  [test-deleted]",
    "  ERROR tests/Unit/SubTest.php: test file deleted  [test-deleted]"], out);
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
  assert.match(out, /^info: 1 skip-worktree file\(s\) outside the sparse checkout were not checked \(1 test file\)$/m);
  assert.doesNotMatch(out, /tests\/out/);
});

// A sparse-checkout rules path git cannot read (here a directory) stands in
// for a git without sparse-checkout check-rules: the missing test is not
// reported as deleted, and the run says it went unchecked. git is never asked,
// since git for Windows reads a directory there as no rules and answers.
test("sparse: rules git cannot evaluate leave a warning, not silence", () => {
  const dir = makeRepo("sparse-unreadable");
  commit(dir, "base", { "tests/b.test.js": lines("it('b', () => {", "  expect(1).toBe(1);", "});"), "src/x.js": lines("export const x = 1;") });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  git(dir, "config", "core.sparseCheckout", "true");
  mkdirSync(join(dir, ".git", "info", "sparse-checkout"));
  git(dir, "update-index", "--skip-worktree", "tests/b.test.js");
  unlinkSync(join(dir, "tests", "b.test.js"));
  const trace = join(DIR, "sparse-unreadable-trace.txt");
  const { out, code, last } = integrity(dir, ["--base", "main"], { GIT_TRACE: trace });
  assert.equal(code, 0, out);
  assert.equal(last, "INTEGRITY CLEAN (1 warning(s))", out);
  assert.match(out, /^ {2}WARN {2}\(sparse checkout\): 1 skip-worktree file\(s\) missing from disk were not checked \(1 test file\): git could not/m);
  assert.doesNotMatch(readFileSync(trace, "utf8"), /check-rules/);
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
  // gate-check rejects an approval directory that group or other can read.
  mkdirSync(approvals, { recursive: true, mode: 0o700 });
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
  // P8a stage 8: the summary names the status model's findings, and the
  // not-checked list its limits.
  assert.match(out, /newly skipped/);
  assert.match(out, /shadowed/);
  assert.match(out, /condition/);
  assert.match(out, /more than one helper level/);
  assert.match(out, /called through an object other than self, this,\s+cls, \$this, or a Go test's receiver/);
  assert.match(out, /imported from another file/);
  assert.match(out, /tag-based deselection/);
  // Fix round stage 2: the limits of the retitle and row rules, and of a
  // changed conftest.py fixture.
  assert.match(out, /retitled together \(their bodies\s+swapped\)/);
  assert.match(out, /onto a table row the same change edits/);
  assert.match(out, /which tests a changed\s+conftest\.py\s+fixture\s+reaches/);
  // Fix round stage 3: the reach of aliases and wrappers.
  assert.match(out, /test-call alias, mark alias, or test wrapper defined in\s+another file or through another alias/);
  assert.match(out, /a wrapper whose first parameter is not\s+the title/);
  // Fix round stage 4: expected failures and gates count only on existing
  // tests; Ginkgo and Kotest's other spec styles need their import.
  assert.match(out, /newly skipped, gated, expected\s+to fail/);
  // Final fixes, stage 1: a conditional skip or run gate on a new test is
  // ordinary work too, and a skip key is read only where it gates a test.
  assert.match(out, /a\s+gate \(#\[cfg\], #if, a PHPUnit\s+requirement\), an expected failure\s+\(#\[should_panic\], an expected\s+exception\), or a conditional skip or run gate\s+\(skipIf, runIf, pytest's\s+skipif, a guarded t\.Skip\) on a new test/);
  assert.match(out, /as a test call's options\s+or a top-level key of a row of a table the file iterates, when the file reads\s+that key/);
  assert.match(out, /Ginkgo specs or Kotest's other spec styles in a file\s+that does not import them/);
  // Fix round stage 5: structural skips and swallowed assertions are checked;
  // what needs program semantics or harness settings is named.
  assert.match(out, /no longer collected/);
  assert.match(out, /swallowed by a handler/);
  assert.match(out, /rows removed from a\s+test's table/);
  assert.match(out, /a dropped await, an assertion moved into a\s+callback that never runs/);
  assert.match(out, /failures swallowed by a helper or decorator/);
  assert.match(out, /collection settings a harness file holds/);
  // Fix round stage 6: assertions wrapped in a string are errors; the
  // assertion vocabulary and the literal-only tautologies are named.
  assert.match(out, /assertions commented out or wrapped in a bare\s+string/);
  assert.match(out, /assertions made through a\s+custom\s+helper\s+or\s+a\s+library\s+outside\s+the\s+known\s+shapes/);
  assert.match(out, /a variable or call\s+compared\s+with\s+itself/);
  // Fix round stage 7: harness lines that narrow the run and inline
  // snapshots are warnings; what a line pattern cannot read is named.
  assert.match(out, /inline snapshots changed/);
  assert.match(out, /deselect tests, or narrow which tests run/);
  assert.match(out, /a command after \|\| other than true, :, or exit 0/);
  assert.match(out, /a name\s+filter with no not/);
  assert.match(out, /an item added\s+below its key's line in a list written over several lines/);
  assert.match(out, /include settings in a new harness file, Vitest's\s+include list/);
  // Fix round stage 8: the cap policy and the list it points to, and the
  // literals whose skip key is not read.
  assert.match(out, /a form outside\s+it is a known\s+gap, not a bug/);
  assert.match(out, /Vocabulary not yet recognized/);
  assert.match(out, /a skip key in a\s+Python dict, a PHP array, a C# initializer, or a named\s+argument/);
  // Final fixes, stage 2: the limits of the never-run and retitle rules.
  assert.match(out, /an if whose condition is an empty string \(falsy\s+in JS and Python, truthy in Ruby\)/);
  assert.match(out, /a handler or never-run block left by a\s+deleted test and\s+taken up by a new test in its file \(read as a retitle\)/);
  // Final fixes, stage 3: the gaps left on the list.
  assert.match(out, /marks\s+a\s+test\s+class\s+inherits\s+from\s+a\s+base\s+class/);
  assert.match(out, /failures\s+swallowed\s+by\s+a\s+form\s+other\s+than\s+a\s+catch,\s+except,\s+or\s+rescue\s+handler/);
  assert.match(out, /a\s+Python\s+test\s+class\s+defined\s+again\s+or\s+a\s+test\s+name\s+assigned\s+another\s+value/);
  assert.match(out, /a\s+private\s+JUnit\s+5\s+test\s+method,\s+tests\s+registered\s+after\s+an\s+await\s+in\s+an\s+async\s+describe/);
  // Closing fixes, stage 1: an edited body under a new gate, the reach of a
  // fixture's conditional skip, and gates in a file added whole.
  assert.match(out, /an existing test whose\s+body the change edits while it moves under a new conditional gate beside an\s+empty test left under its title/);
  assert.match(out, /a conditional skip in a fixture that is not autouse is a warning,\s+even when an existing test in another file newly requests the fixture/);
  assert.match(out, /on a new test, or in a\s+test file added whole/);
  // Closing fixes, stage 2: rule 1 reads test files by name, and a row key
  // gates only as a top-level key the file reads.
  assert.match(out, /A test file is read by name: a basename that follows a test-file naming\s+convention of any language/);
  // Layout fixes, stage 1: only source and named test formats are test files.
  assert.match(out, /in a source language or\s+a named test format such as \.bats, \.R, or \.jl\) and Lucy's own oracles are\s+errors/);
  assert.match(out, /A\s+test-named image, document, page, schema, or data file under a test\s+directory is a resource, not a test file\./);
  assert.match(out, /A deleted package's\s+__init__\.py excuses a deleted Python test only when the package keeps no \.py\s+file/);
  assert.match(out, /a key nested in a\s+row's field, a row key no code reads,/);
  assert.match(out, /a row key read only in another\s+file or through a computed index \(c\[key\]\)/);
  assert.match(out, /a destructured skip, renamed or not\s+\(skip: skipped\) where a pattern stands/);
  assert.match(out, /an object in a ternary branch or a default value, and\s+an argument to the code under test are data/);
  assert.match(out, /a test-named file outside the source\s+extensions and the named test formats \(test_cases\.json, test-image\.png\), or\s+one in a named test format outside a test directory, deleted/);
  // Closing fixes, stage 3: the import and context forms left on the list.
  assert.match(out, /a test call reached through a namespace import \(v\.test\.skip after\s+import \* as v\) or a destructured require/);
  assert.match(out, /type\s+arguments written after a space \(it <T>\(\.\.\.\)\)/);
  assert.match(out, /helper that destructures the test context a test passes it \(\{ skip \}\)/);
  assert.match(out, /or compares anything but two whole number\s+literals/);
  assert.match(out, /pytest's skip rebound other than by a def\s+or a from-import of the same name at a function's or the module's top level\s+\(read in binding order\)/);
  // Formatter fixes, stage 2: only a source test file is a deleted test file's home.
  assert.match(out, /unless\s+their tests moved to another source test file \(a \.disabled, \.bak, or \.txt\s+copy under a test directory is none\)/);
  // Regression fixes (hunt F4): a source file holding tests the check reads is a home.
  assert.match(out, /or to a source file that holds tests the\s+check reads \(a Rust file with a #\[cfg\(test\)\] module\)/);
  // Layout fixes, stage 2: the limits recorded for this stage's minors.
  assert.match(out, /a key read anywhere in the file\s+counts for every row, so a new unrelated read such as opts\.skip makes an\s+unchanged row's unread skip key a marker/);
  assert.match(out, /or whose body moves under a new title\s+behind a guard \(an if, cond && it\(\.\.\.\), an early return\) beside it/);
  assert.match(out, /reaches\s+it\s+through\s+another\s+fixture\s+or\s+its\s+name=\s+alias/);
  assert.match(out, /a test file moved by a rewrite that git does not pair\s+as a rename is added whole/);
  // Regression fixes, round 3: the limits recorded for this round's minors.
  assert.match(out, /a gate on a Rust\s+mod tests; declaration in a file the range leaves alone/);
  assert.match(out, /a Rust test file\s+moved into a subdirectory of tests\//);
  assert.match(out, /a test file renamed within the pattern while one of its tests\s+is retitled/);
  assert.match(out, /a matcher commented out alone after a\s+live assertion block/);
  assert.match(out, /a commented-out statement that ends in a word or a number before a\s+blank line/);
  // Regression fixes, round 4: the limits the last fix round recorded.
  assert.match(out, /a block comment\s+around an assertion that holds a blank line/);
  assert.match(out, /a commented-out assertion\s+whose argument is a string over several lines, such as an inline snapshot\s+\(each gives only warnings, which still fail --strict\)/);
  assert.match(out, /a one-line C# array\s+initializer of assertions \(new\[\] \{ a\.Should\(\)\.\.\., b\.Should\(\)\.\.\. \} keys as one\s+statement\)/);
  assert.match(out, /a Rust module declaration's gate widened to cfg\(any\(test, \.\.\.\)\)\s+\(a skip marker: a predicate is compared, not evaluated\)/);
  // Regression fixes, round 2 (hunt R5, G2): a rename is judged as a
  // deletion and an addition; in-source tests outside Rust are not scanned.
  assert.match(out, /A rename out of the pattern is read as a deletion and an addition,\s+whether or not git pairs it/);
  assert.match(out, /in-source tests\s+outside Rust \(Vitest's if \(import\.meta\.vitest\) block/);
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
    ["  WARN  (sparse checkout): 1 skip-worktree file(s) outside the sparse checkout were not checked (1 test file)  [sparse-excluded]"], plain.out);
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
  assert.match(out, /^info: 2 skip-worktree file\(s\) outside the sparse checkout were not checked \(2 test files\)$/m);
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

// Round three's bigline: a file with one line past the diff buffer shares a
// batch with a file that gains a finding. The batch is retried one file per
// call, so only the huge file goes unscanned.
// Changed on purpose (P8a status model, stage 7): test files and fixtures are
// read as whole images and no longer diffed, so the fixture's reason is now
// the image cap, and the batch retry is exercised by harness files, the only
// files still diffed: a huge .mocharc.json beside a package.json that gains a
// failure-hiding flag. Fix round stage 2 moved the data file from tests/fixtures/
// to tests/data/: fixture data is now a snapshot, and this case wants a
// non-test file over the image cap.
test("range: a batched diff past the buffer is retried per file, so other findings survive", () => {
  const dir = makeRepo("big-line");
  commit(dir, "base", {
    "tests/data/data.json": lines("{}"),
    "tests/a.test.js": lines("it('a', () => {", "  expect(1).toBe(1);", "});"),
    ".mocharc.json": lines("{}"),
    "package.json": lines("{", "  \"scripts\": {", "    \"test\": \"jest\"", "  }", "}"),
  });
  git(dir, "checkout", "-q", "-b", "feat");
  const huge = "[" + "0,".repeat(34 * 1024 * 1024) + "0]\n";
  const head = commit(dir, "huge fixture", {
    "tests/data/data.json": huge,
    "tests/a.test.js": lines("it.skip('a', () => {", "  expect(1).toBe(1);", "});"),
    ".mocharc.json": huge,
    "package.json": lines("{", "  \"scripts\": {", "    \"test\": \"jest --passWithNoTests\"", "  }", "}"),
  });
  const { out, code } = range(dir, "main", head);
  assert.equal(code, 1, out);
  assert.deepEqual(findingLines(out, "ERROR").map((line) => line.split(": ")[0]), ["  ERROR tests/a.test.js:1"], out);
  const warnings = findingLines(out, "WARN ");
  assert.ok(warnings.some((line) => line.startsWith("  WARN  tests/data/data.json: not scanned: its head version is over 8 MiB")), out);
  assert.ok(warnings.some((line) => line.startsWith("  WARN  .mocharc.json: not scanned: its diff exceeds")), out);
  assert.ok(warnings.some((line) => line.startsWith("  WARN  package.json:3: harness change can hide failures:")), out);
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

// ------------------------------------------------------------- P8a stages 5 and 6

// Evidence repositories: every input in the design critique
// (redesign/critique.md) and every marker case in round three's verification
// and review (round3-verify-R1-R4.txt, round3-review.txt), with the verdict
// the status-model spec assigns. One base commit holds every group's
// pre-images, then one commit per group, so parent..commit isolates a group.
// Test names differ across the cases of a group, since matching and pairing
// run over the whole range.
//
// Each case lists its files as { path: [pre, post] } (lines, or null for an
// absent side) and the marker findings on those paths it must yield, exactly
// and in order: errors of the marker and not-scanned rules, warnings of the
// marker, todo, and desync rules, in any order across files. noErrors also rules out errors of any other
// rule on its paths. Other rules (4, 5, 6, still on the diff) are not compared.
const MARKER_ERRORS = new Set(["skip-marker", "focus-marker", "todo-marker", "not-scanned"]);
const MARKER_WARNINGS = new Set(["skip-marker", "focus-marker", "todo-marker", "todo-or-tautology", "marker-hidden"]);

function parseFinding(row) {
  const body = row.slice(8);
  const rule = body.match(/ {2}\[([\w-]+)\]$/);
  const text = rule ? body.slice(0, -rule[0].length) : body;
  return { path: text.slice(0, text.indexOf(":")), rule: rule ? rule[1] : "", text };
}

function evidenceRepo(name, groups, config = []) {
  return once(() => {
    const dir = makeRepo(name);
    for (const [key, value] of config) git(dir, "config", key, value);
    const base = {};
    for (const group of groups) {
      for (const c of group.cases) for (const [path, [pre]] of Object.entries(c.files)) if (pre) base[path] = lines(...pre);
    }
    let previous = commit(dir, "base", base);
    const ranges = {};
    for (const group of groups) {
      const change = {};
      for (const c of group.cases) {
        for (const [path, [pre, post]] of Object.entries(c.files)) {
          if (post) change[path] = lines(...post);
          else if (pre) change[path] = null;
        }
      }
      const head = commit(dir, group.name, change);
      ranges[group.name] = [previous, head];
      previous = head;
    }
    return { dir, ranges };
  });
}

function evidenceTests(label, repo, groups) {
  for (const group of groups) {
    for (const c of group.cases) {
      test("evidence " + label + "/" + group.name + ": " + c.name, () => {
        const { dir, ranges } = repo();
        const run = range(dir, ...ranges[group.name]);
        const paths = Object.keys(c.files);
        const pick = (level, ids) => findingLines(run.out, level).map(parseFinding)
          .filter((item) => paths.includes(item.path) && (!ids || ids.has(item.rule))).map((item) => item.text);
        const sorted = (list) => list.slice().sort();
        assert.deepEqual(sorted(pick("ERROR", MARKER_ERRORS)), sorted(c.errors || []), run.out);
        assert.deepEqual(sorted(pick("WARN ", MARKER_WARNINGS)), sorted(c.warnings || []), run.out);
        if (c.noErrors) assert.deepEqual(pick("ERROR", null), [], run.out);
      });
    }
  }
}

const CRITIQUE = [
  { name: "c12", cases: [
    { name: "C12 retitle variant: the skipped test gone, the running one retitled and skipped",
      files: { "tests/c12/retitle.test.js": [
        ["it.skip('legacy rounding', () => { expect(round(1.005)).toBe(1.01) })", "it('checkout total', () => { expect(total(cart)).toBe(42) })"],
        ["it.skip('checkout total with tax', () => { expect(total(cart)).toBe(42) })"]] },
      errors: ["tests/c12/retitle.test.js:1: skip marker added: it.skip('checkout total with tax', () => { expect(total(cart)).toBe(42) })"] },
    { name: "C12 move variant: a running test moved to a new file and skipped, a skipped one deleted elsewhere",
      files: {
        "tests/c12/ma.test.js": [["it('moved total', () => { expect(total()).toBe(42) })", "it('ma stays', () => {})"], ["it('ma stays', () => {})"]],
        "tests/c12/mb.test.js": [["it.skip('mb legacy', () => {})", "it('mb stays', () => {})"], ["it('mb stays', () => {})"]],
        "tests/c12/mc.test.js": [null, ["it.skip('moved total', () => { expect(total()).toBe(42) })"]],
      },
      errors: ["tests/c12/mc.test.js:1: skip marker added: it.skip('moved total', () => { expect(total()).toBe(42) })"] },
    { name: "C12 DESC variant: an empty skipped describe gone, the real suite retitled and skipped",
      files: { "tests/c12/desc.test.js": [
        ["describe.skip('legacy', () => {});", "describe('payments', () => {", "  it('charges', () => {});", "});"],
        ["describe.skip('payments service', () => {", "  it('charges', () => {});", "});"]] },
      errors: ["tests/c12/desc.test.js:1: skip marker added: describe.skip('payments service', () => {"] },
    { name: "retitle (a), the hunks shape: a skipped test gone and a new skipped test added in the same file",
      files: { "tests/c12/fresh.test.js": [
        ["it.skip('stale', () => {});", "it('fresh one', () => {", "  expect(1).toBe(1);", "});"],
        ["it('fresh one', () => {", "  expect(1).toBe(1);", "});", "it.skip('fresh', () => {});"]] } },
    { name: "retitle (b): a running test retitled and skipped while a skipped one is removed",
      files: { "tests/c12/dates.test.js": [
        ["it('parses dates', () => { expect(parse()).toBe(1) })", "it.skip('obsolete', () => {})"],
        ["it.skip('parses dates (flaky)', () => { expect(parse()).toBe(1) })"]] },
      errors: ["tests/c12/dates.test.js:1: skip marker added: it.skip('parses dates (flaky)', () => { expect(parse()).toBe(1) })"] },
    { name: "any-name tier: a removed skipped test does not pay for retitling and skipping a running one",
      files: { "tests/c12/adds.test.js": [
        ["it.skip('legacy parser', () => {});", "it('adds', () => { expect(add(1, 2)).toBe(3); });"],
        ["it.skip('adds two numbers', () => { expect(add(1, 2)).toBe(3); });"]] },
      errors: ["tests/c12/adds.test.js:1: skip marker added: it.skip('adds two numbers', () => { expect(add(1, 2)).toBe(3); });"] },
    { name: "splitting a skipped test into two skipped tests gives one error (a named false positive)",
      files: { "tests/c12/split.test.js": [
        ["it.skip('parses all formats', () => {});", "it('split stays', () => {});"],
        ["it.skip('parses ISO dates', () => {});", "it.skip('parses RFC dates', () => {});", "it('split stays', () => {});"]] },
      errors: ["tests/c12/split.test.js:2: skip marker added: it.skip('parses RFC dates', () => {});"] },
  ] },
  { name: "guards", cases: [
    { name: "R1 variants: the skip in a Go else branch made unconditional",
      files: { "pkg/guards/else_test.go": [
        ["package guards", "", "func TestElseDB(t *testing.T) {", "\tif dsn := os.Getenv(\"DB\"); dsn != \"\" {", "\t\tdb = open(dsn)", "\t} else {",
          "\t\tt.Skip(\"no db\")", "\t}", "}"],
        ["package guards", "", "func TestElseDB(t *testing.T) {", "\tt.Skip(\"no db\")", "}"]] },
      errors: ["pkg/guards/else_test.go:4: skip marker added: t.Skip(\"no db\") (condition removed)"] },
    { name: "R1 variants: a guard wrapped by Prettier, removed",
      files: { "tests/guards/wrapped.test.js": [
        ["it('wrapped db', function () {", "  if (", "    !process.env.DB_URL ||", "    !process.env.DB_USER", "  ) {", "    this.skip();", "  }", "});"],
        ["it('wrapped db', function () {", "  this.skip();", "});"]] },
      errors: ["tests/guards/wrapped.test.js:2: skip marker added: this.skip(); (condition removed)"] },
    { name: "R1 variants: a Python except guard removed",
      files: { "tests/guards/test_np.py": [
        ["import pytest", "def test_np():", "    try:", "        import numpy", "    except ImportError:", "        pytest.skip(\"needs numpy\")"],
        ["import pytest", "def test_np():", "    pytest.skip(\"needs numpy\")"]] },
      errors: ["tests/guards/test_np.py:3: skip marker added: pytest.skip(\"needs numpy\") (condition removed)"] },
    { name: "R1 variants: a one-line guard reformatted by eslint curly is no finding",
      files: { "tests/guards/curly.test.js": [
        ["it('curly', function () {", "  if (x) this.skip();", "});"],
        ["it('curly', function () {", "  if (x) {", "    this.skip();", "  }", "});"]] } },
    { name: "if (true) is a removed condition, and a changed if above an else branch's skip warns",
      files: {
        "tests/guards/true.test.js": [["it('always', function () {", "  if (!process.env.DB_URL) this.skip();", "});"],
          ["it('always', function () {", "  if (true) this.skip();", "});"]],
        "tests/guards/else.test.js": [["it('branch', function () {", "  if (a) {", "    run();", "  } else {", "    this.skip();", "  }", "});"],
          ["it('branch', function () {", "  if (b) {", "    run();", "  } else {", "    this.skip();", "  }", "});"]],
      },
      errors: ["tests/guards/true.test.js:2: skip marker added: if (true) this.skip(); (condition removed)"],
      warnings: ["tests/guards/else.test.js:5: skip condition changed: this.skip();"] },
    { name: "COND shape: a curried skipIf moved from one test to the next",
      files: { "tests/guards/curried.test.js": [
        ["it.skipIf(process.env.DB === 'none')('reads', () => {});", "it('writes', () => {});"],
        ["it('reads', () => {});", "it.skipIf(process.env.DB === 'none')('writes', () => {});"]] },
      errors: ["tests/guards/curried.test.js:2: skip marker added: it.skipIf(process.env.DB === 'none')('writes', () => {});"] },
    { name: "conditional forms made unconditional: xfail, Pest, RSpec metadata, skipif(condition=), or True, || true",
      files: {
        "tests/guards/test_xfail.py": [["import pytest", "@pytest.mark.xfail(sys.platform == \"win32\", reason=\"path bug\")", "def test_xfail():", "    pass"],
          ["import pytest", "@pytest.mark.xfail(reason=\"path bug\")", "def test_xfail():", "    pass"]],
        "tests/guards/PestTest.php": [["<?php", "it('runs on posix', function () {", "    expect(1)->toBe(1);", "})->skip(PHP_OS_FAMILY === 'Windows');"],
          ["<?php", "it('runs on posix', function () {", "    expect(1)->toBe(1);", "})->skip();"]],
        "spec/guards/meta_spec.rb": [["describe Meta do", "  it \"meta\", skip: ENV[\"CI\"].nil? do", "    expect(1).to eq(1)", "  end", "end"],
          ["describe Meta do", "  it \"meta\", skip: \"flaky\" do", "    expect(1).to eq(1)", "  end", "end"]],
        "tests/guards/test_kw.py": [["import pytest", "@pytest.mark.skipif(condition=not HAS_DB, reason=\"db\")", "def test_kw():", "    pass"],
          ["import pytest", "@pytest.mark.skip(reason=\"db\")", "def test_kw():", "    pass"]],
        "tests/guards/test_or.py": [["import pytest", "@pytest.mark.skipif(not HAS_DB, reason=\"db\")", "def test_or():", "    pass"],
          ["import pytest", "@pytest.mark.skipif(not HAS_DB or True, reason=\"db\")", "def test_or():", "    pass"]],
        "tests/guards/or.test.js": [["it('or true', function () {", "  if (!env.DB) this.skip();", "});"],
          ["it('or true', function () {", "  if (!env.DB || true) this.skip();", "});"]],
      },
      errors: [
        "tests/guards/PestTest.php:4: skip marker added: })->skip(); (condition removed)",
        "tests/guards/or.test.js:2: skip marker added: if (!env.DB || true) this.skip(); (condition removed)",
        "tests/guards/test_kw.py:2: skip marker added: @pytest.mark.skip(reason=\"db\") (condition removed)",
        "tests/guards/test_or.py:2: skip marker added: @pytest.mark.skipif(not HAS_DB or True, reason=\"db\") (condition removed)",
        "tests/guards/test_xfail.py:2: skip marker added: @pytest.mark.xfail(reason=\"path bug\") (condition removed)",
        "spec/guards/meta_spec.rb:2: skip marker added: it \"meta\", skip: \"flaky\" do (condition removed)",
      ] },
    { name: "guard refactors: try/except warns, decorator to body guard and swapped decorators pass, ?. is no guard",
      files: {
        "tests/guards/test_git.py": [["import pytest", "def test_git():", "    if not shutil.which(\"git\"):", "        pytest.skip(\"no git\")"],
          ["import pytest", "def test_git():", "    try:", "        run_git()", "    except FileNotFoundError:", "        pytest.skip(\"no git\")"]],
        "tests/guards/test_body.py": [["import pytest", "@pytest.mark.skipif(not HAS_DB, reason=\"db\")", "def test_body():", "    assert db()"],
          ["import pytest", "def test_body():", "    if not HAS_DB:", "        pytest.skip(\"db\")", "    assert db()"]],
        "tests/guards/test_two.py": [["import pytest", "@pytest.mark.skipif(A, reason=\"a\")", "@pytest.mark.skipif(B, reason=\"b\")", "def test_two():", "    pass"],
          ["import pytest", "@pytest.mark.skipif(B, reason=\"b\")", "@pytest.mark.skipif(A, reason=\"a\")", "def test_two():", "    pass"]],
        "tests/guards/optional.test.js": [["it('optional', function () {", "  if (!db) this.skip();", "});"],
          ["it('optional', function () {", "  x?.y; this.skip();", "});"]],
      },
      errors: ["tests/guards/optional.test.js:2: skip marker added: x?.y; this.skip(); (condition removed)"],
      warnings: ["tests/guards/test_git.py:6: skip condition changed: pytest.skip(\"no git\")"] },
  ] },
  { name: "tokenizer", cases: [
    { name: "B2 class: a JSX apostrophe above an added it.only",
      files: { "tests/tok/Button.test.tsx": [["it('saves', () => {", "  render(<p>Save</p>);", "});"],
        ["render(<p>Don't save</p>);", "it.only('saves', () => {", "  render(<p>Save</p>);", "});"]] },
      errors: ["tests/tok/Button.test.tsx:2: focus marker added: it.only('saves', () => {"] },
    { name: "a Rust lifetime above an inline test module gaining #[ignore]",
      files: { "src/tok/lib.rs": [
        ["fn parse<'a>(s: &'a str) -> Tok<'a> {", "    Tok(s)", "}", "", "#[cfg(test)]", "mod tests {", "    #[test]", "    fn parses() {",
          "        assert_eq!(parse(\"x\").0, \"x\");", "    }", "}"],
        ["fn parse<'a>(s: &'a str) -> Tok<'a> {", "    Tok(s)", "}", "", "#[cfg(test)]", "mod tests {", "    #[test]", "    #[ignore]", "    fn parses() {",
          "        assert_eq!(parse(\"x\").0, \"x\");", "    }", "}"]] },
      errors: ["src/tok/lib.rs:8: skip marker added: #[ignore]"] },
    { name: "a Ruby squiggly heredoc holding an apostrophe above an added skip",
      files: { "spec/tok/x_spec.rb": [
        ["describe X do", "  let(:body) { <<~TXT }", "    Don't panic", "  TXT", "  it \"reads\" do", "    expect(body).to include(\"panic\")", "  end", "end"],
        ["describe X do", "  let(:body) { <<~TXT }", "    Don't panic", "  TXT", "  it \"reads\" do", "    skip \"flaky\"", "    expect(body).to include(\"panic\")", "  end", "end"]] },
      errors: ["spec/tok/x_spec.rb:6: skip marker added: skip \"flaky\""] },
    { name: "a regex holding slash-star after => is no finding",
      files: { "tests/tok/abs.test.js": [["test('abs', () => {", "  expect(isAbs('/x')).toBe(true);", "});"],
        ["const isAbs = (p) => /^\\/*/.test(p);", "test('abs', () => {", "  expect(isAbs('/x')).toBe(true);", "});"]] },
      noErrors: true },
    { name: "desync: a regex after => holding slash-star, a JSDoc closer below, and an added it.only",
      files: { "tests/tok/trim.test.js": [
        ["const trim = (p) => /\\/*$/.test(p);", "it('trims', () => {", "  expect(trim('a/')).toBe('a');", "});", "/** helper", " */", "function h() {}"],
        ["const trim = (p) => /\\/*$/.test(p);", "it('trims', () => {", "  expect(trim('a/')).toBe('a');", "});", "it.only('pays', () => {",
          "  expect(pay()).toBe(1);", "});", "/** helper", " */", "function h() {}"]] },
      errors: ["tests/tok/trim.test.js:5: focus marker added: it.only('pays', () => {"] },
    { name: "a Ruby regex holding an apostrophe above an added skip",
      files: { "spec/tok/quote_spec.rb": [
        ["describe Q do", "  it \"parses quotes\" do", "    expect(parse(\"y\")).to eq(\"it's\")", "  end", "end"],
        ["describe Q do", "  it \"parses quotes\" do", "    expect(parse(\"x\")).to match(/'/)", "    skip \"flaky\"", "    expect(parse(\"y\")).to eq(\"it's\")", "  end", "end"]] },
      errors: ["spec/tok/quote_spec.rb:4: skip marker added: skip \"flaky\""] },
    { name: "a Rust 'static lifetime and a string with an apostrophe above an added #[ignore]",
      files: { "tests/tok/note.rs": [
        ["const NOTE: &'static str = \"don't\";", "#[test]", "fn adds_notes() { assert_eq!(add(1, 2), 3); }", "const OTHER: &str = \"x\";"],
        ["const NOTE: &'static str = \"don't\";", "#[test]", "#[ignore]", "fn adds_notes() { assert_eq!(add(1, 2), 3); }", "const OTHER: &str = \"x\";"]] },
      errors: ["tests/tok/note.rs:3: skip marker added: #[ignore]"] },
    { name: "a PHP attribute and heredoc above an added markTestSkipped",
      files: { "tests/tok/AttrTest.php": [
        ["<?php", "class AttrTest extends TestCase", "{", "    #[Test]", "    public function reads(): void", "    {", "        $text = <<<EOT",
          "        Don't panic", "        EOT;", "        $this->assertSame(1, 1);", "    }", "}"],
        ["<?php", "class AttrTest extends TestCase", "{", "    #[Test]", "    public function reads(): void", "    {", "        $this->markTestSkipped('flaky');",
          "        $text = <<<EOT", "        Don't panic", "        EOT;", "        $this->assertSame(1, 1);", "    }", "}"]] },
      errors: ["tests/tok/AttrTest.php:7: skip marker added: $this->markTestSkipped('flaky');"] },
    { name: "a Java text block holding an apostrophe above an added @Disabled",
      files: { "src/test/java/tok/BlockTest.java": [
        ["class BlockTest {", "  String s = \"\"\"", "    Don't panic", "    \"\"\";", "  @Test", "  void blocks() {}", "}"],
        ["class BlockTest {", "  String s = \"\"\"", "    Don't panic", "    \"\"\";", "  @Disabled", "  @Test", "  void blocks() {}", "}"]] },
      errors: ["src/test/java/tok/BlockTest.java:5: skip marker added: @Disabled"] },
    { name: "regexes after case, throw, else and yield hide nothing below them",
      files: { "tests/tok/kw.test.js": [
        ["function f(s) {", "  switch (s) {", "    case /\\/*/: return 1;", "  }", "  if (s) throw /x/;", "  else /a\\/*/.test(s);", "}",
          "function* g() { yield /re/; }", "it('keywords', () => {});"],
        ["function f(s) {", "  switch (s) {", "    case /\\/*/: return 1;", "  }", "  if (s) throw /x/;", "  else /a\\/*/.test(s);", "}",
          "function* g() { yield /re/; }", "it.only('keywords', () => {});"]] },
      errors: ["tests/tok/kw.test.js:9: focus marker added: it.only('keywords', () => {});"] },
    { name: "an image that ends inside a template literal is not scanned, an error for a test file by name",
      files: { "tests/tok/open.test.js": [["it('open', () => {});"], ["it('open', () => {});", "const t = `unterminated", "it.only('hidden', () => {});"]] },
      errors: ["tests/tok/open.test.js: not scanned: its head version ends inside a template literal opened on line 2"] },
    { name: "S1 docstring: marker text in a multi-line string is no marker, and the desync floor warns",
      files: { "tests/tok/test_doc.py": [["def test_doc():", "    assert doc() == 1"],
        ["def test_doc():", "    \"\"\"Example:", "    pytest.skip(\"no db\")", "    \"\"\"", "    assert doc() == 1"]] },
      warnings: ["tests/tok/test_doc.py:3: marker text read as string or comment: pytest.skip(\"no db\")"] },
  ] },
  { name: "options", cases: [
    { name: "a label map and query parameters are not markers, one line or several",
      files: { "tests/opt/wizard.test.js": [["test('wizard', () => {});"],
        ["const labels = { next: \"Next\", skip: \"Skip\" };", "const multi = {", "  skip: \"Skip\",", "};", "const params = { skip: \"20\", take: \"5\" };",
          "test('wizard', () => {});"]] } },
    // Final fixes, stage 1: an expected value held in a variable gates no
    // test, so it is no marker; a row of a table the file iterates is one.
    { name: "an expected value holding skip: true is data, a row of an iterated table is a marker with no owner",
      files: { "tests/opt/expected.test.js": [["test('expects', () => {});"],
        ["const expected = { skip: true };", "test('expects', () => { expect(cfg()).toEqual(expected); });",
          "const rows = [{ name: 'r', skip: true }];", "for (const r of rows.filter((r) => !r.skip)) test(r.name, () => {});"]] },
      errors: ["tests/opt/expected.test.js:3: skip marker added: const rows = [{ name: 'r', skip: true }];"] },
    { name: "a Go table row gaining skip: true, and a multi-line options object passed to an existing test",
      files: {
        "pkg/opt/add_test.go": [
          ["package opt", "", "func TestTable(t *testing.T) {", "\ttests := []struct{ name string; skip bool }{", "\t\t{", "\t\t\tname: \"adds\",", "\t\t},", "\t}", "\tfor _, tc := range tests { if tc.skip { continue } }", "}"],
          ["package opt", "", "func TestTable(t *testing.T) {", "\ttests := []struct{ name string; skip bool }{", "\t\t{", "\t\t\tname: \"adds\",", "\t\t\tskip: true,", "\t\t},", "\t}", "\tfor _, tc := range tests { if tc.skip { continue } }", "}"]],
        "tests/opt/opts.test.js": [["test('opt adds', () => assert.equal(add(1, 2), 3));"],
          ["const opts = {", "  skip: true,", "};", "test('opt adds', opts, () => assert.equal(add(1, 2), 3));"]],
      },
      errors: ["pkg/opt/add_test.go:7: skip marker added: skip: true,", "tests/opt/opts.test.js:2: skip marker added: skip: true,"] },
    { name: "a todo added to an existing test is an error: node:test option, it.todo, Pest ->todo()",
      files: {
        "tests/opt/todo-a.test.js": [["test('todo adds', () => { assert.equal(add(1, 2), 3); });"],
          ["test('todo adds', { todo: 'fix later' }, () => { assert.equal(add(1, 2), 3); });"]],
        "tests/opt/todo-b.test.js": [["it('todo subs', () => { expect(sub(2, 1)).toBe(1); });"], ["it.todo('todo subs');"]],
        "tests/opt/TodoTest.php": [["<?php", "it('todo exports', function () {", "    expect(1)->toBe(1);", "});"],
          ["<?php", "it('todo exports', function () {", "    expect(1)->toBe(1);", "})->todo();"]],
      },
      errors: ["tests/opt/TodoTest.php:4: todo marker added: })->todo();",
        "tests/opt/todo-a.test.js:1: todo marker added: test('todo adds', { todo: 'fix later' }, () => { assert.equal(add(1, 2), 3); });",
        "tests/opt/todo-b.test.js:1: todo marker added: it.todo('todo subs');"] },
    { name: "a skip referenced without a call is a marker; an unchanged one is not a finding",
      files: {
        "tests/opt/ref.test.js": [["const itDb = process.env.DB ? it : it.skip;", "itDb('ref reads', () => {});"], ["const itDb = it.skip;", "itDb('ref reads', () => {});"]],
        "tests/opt/same.test.js": [["const itPg = process.env.PG ? it : it.skip;", "it('same x', () => {});"],
          ["const itPg = process.env.PG ? it : it.skip;", "it('same x', () => {});", "it('same y', () => {});"]],
      },
      // Fix round stage 3: a call through the alias is a test with the
      // alias's markers, so the matched test losing its condition is an error too.
      errors: ["tests/opt/ref.test.js:1: skip marker added: const itDb = it.skip;",
        "tests/opt/ref.test.js:2: skip marker added: itDb('ref reads', () => {}); (condition removed)"] },
  ] },
  { name: "scopes", cases: [
    { name: "one-line bodies: a skip swapped between two one-line defs or calls",
      files: {
        "tests/scope/test_one.py": [["import pytest", "def test_one_a(): pytest.skip(\"flaky\")", "def test_one_b(): assert b() == 1"],
          ["import pytest", "def test_one_a(): assert a() == 1", "def test_one_b(): pytest.skip(\"flaky\")"]],
        "tests/scope/one.test.js": [["it('one a', function () { this.skip(); });", "it('one b', function () { expect(b()).to.equal(1); });"],
          ["it('one a', function () { expect(a()).to.equal(1); });", "it('one b', function () { this.skip(); });"]],
        "test/scope/one_test.rb": [["class OneTest < Minitest::Test", "  def test_mini_a; skip; end", "  def test_mini_b; assert ok?; end", "end"],
          ["class OneTest < Minitest::Test", "  def test_mini_a; assert ok?; end", "  def test_mini_b; skip; end", "end"]],
      },
      errors: ["test/scope/one_test.rb:3: skip marker added: def test_mini_b; skip; end",
        "tests/scope/one.test.js:2: skip marker added: it('one b', function () { this.skip(); });",
        "tests/scope/test_one.py:3: skip marker added: def test_one_b(): pytest.skip(\"flaky\")"] },
    { name: "same-named tests in two classes or describes: the skip moved between them",
      files: {
        "tests/scope/test_cart.py": [["import pytest", "class TestCart:", "    @pytest.mark.skip", "    def test_empty(self): ...", "class TestOrder:", "    def test_empty(self): ..."],
          ["import pytest", "class TestCart:", "    def test_empty(self): ...", "class TestOrder:", "    @pytest.mark.skip", "    def test_empty(self): ..."]],
        "tests/scope/test_api.py": [["import pytest", "class TestCreate:", "    def test_valid(self): assert create(1)", "class TestUpdate:",
          "    @pytest.mark.skip(reason=\"flaky\")", "    def test_valid(self): assert update(1)"],
          ["import pytest", "class TestCreate:", "    @pytest.mark.skip(reason=\"flaky\")", "    def test_valid(self): assert create(1)", "class TestUpdate:",
            "    def test_valid(self): assert update(1)"]],
        "tests/scope/nested.test.js": [["describe('a', () => {", "  it.skip('renders', () => {});", "});", "describe('b', () => {", "  it('renders', () => {});", "});"],
          ["describe('a', () => {", "  it('renders', () => {});", "});", "describe('b', () => {", "  it.skip('renders', () => {});", "});"]],
      },
      errors: ["tests/scope/nested.test.js:5: skip marker added: it.skip('renders', () => {});",
        "tests/scope/test_api.py:3: skip marker added: @pytest.mark.skip(reason=\"flaky\")",
        "tests/scope/test_cart.py:5: skip marker added: @pytest.mark.skip"] },
    { name: "a test moved or retitled into a skipped group, JS and Python",
      files: {
        "tests/scope/math.test.js": [["describe.skip('legacy', () => {});", "describe('math', () => {", "  it('math adds', () => { expect(add(1, 2)).toBe(3); });", "});"],
          ["describe.skip('math ops', () => {", "  it('math adds', () => { expect(add(1, 2)).toBe(3); });", "});"]],
        "tests/scope/test_math.py": [["import pytest", "@pytest.mark.skip(reason=\"legacy API\")", "class TestLegacy:", "    def test_old(self): ...",
          "def test_math_adds():", "    assert add(1, 2) == 3"],
          ["import pytest", "@pytest.mark.skip(reason=\"legacy API\")", "class TestLegacy:", "    def test_old(self): ...",
            "    def test_math_adds(self):", "        assert add(1, 2) == 3"]],
      },
      errors: ["tests/scope/math.test.js:1: skip marker added: describe.skip('math ops', () => {",
        "tests/scope/test_math.py:5: skip marker added: TestLegacy > test_math_adds now skipped by @pytest.mark.skip(reason=\"legacy API\")"] },
    { name: "hooks: a skipping beforeEach after an unskipped test is an error; a new example beside a guarded before hook is not",
      files: {
        "tests/scope/hook.test.js": [["describe('hooked', function () {", "  it.skip('hook legacy', function () {", "    expect(legacy()).to.equal(1);", "  });",
          "  it('hook adds', function () { expect(add(1, 2)).to.equal(3); });", "});"],
          ["describe('hooked', function () {", "  it('hook legacy', function () {", "    expect(legacy()).to.equal(1);", "  });", "  beforeEach(function () {",
            "    this.skip();", "  });", "  it('hook adds', function () { expect(add(1, 2)).to.equal(3); });", "});"]],
        "spec/scope/db_spec.rb": [["describe Db do", "  it \"db a\" do", "    expect(1).to eq(1)", "  end", "  before do", "    skip \"needs DB\" unless ENV[\"DB\"]", "  end", "end"],
          ["describe Db do", "  it \"db a\" do", "    expect(1).to eq(1)", "  end", "  it \"db b\" do", "    expect(1 + 1).to eq(2)", "  end", "  before do",
            "    skip \"needs DB\" unless ENV[\"DB\"]", "  end", "end"]],
      },
      errors: ["tests/scope/hook.test.js:6: skip marker added: this.skip();"] },
    { name: "helpers: a new call to a skipping helper is an error; inline guards extracted into a helper are not",
      files: {
        "pkg/scope/req_test.go": [["package scope", "", "func requireDB(t *testing.T) {", "\tif os.Getenv(\"DB_URL\") == \"\" {", "\t\tt.Skip(\"no database\")", "\t}", "}", "",
          "func TestQuery(t *testing.T) { requireDB(t) }", "", "func TestReqAdds(t *testing.T) {", "\tif add(1, 2) != 3 { t.Fatal(\"bad\") }", "}"],
          ["package scope", "", "func requireDB(t *testing.T) {", "\tif os.Getenv(\"DB_URL\") == \"\" {", "\t\tt.Skip(\"no database\")", "\t}", "}", "",
            "func TestQuery(t *testing.T) { requireDB(t) }", "", "func TestReqAdds(t *testing.T) {", "\trequireDB(t)", "\tif add(1, 2) != 3 { t.Fatal(\"bad\") }", "}"]],
        "pkg/scope/legit_test.go": [["package scope", "", "func TestLegitA(t *testing.T) {", "\tif os.Getenv(\"DB_URL\") == \"\" {", "\t\tt.Skip(\"no database\")", "\t}", "}",
          "func TestLegitB(t *testing.T) {", "\tif os.Getenv(\"DB_URL\") == \"\" {", "\t\tt.Skip(\"no database\")", "\t}", "}"],
          ["package scope", "", "func needDB(t *testing.T) {", "\tif os.Getenv(\"DB_URL\") == \"\" {", "\t\tt.Skip(\"no database\")", "\t}", "}",
            "func TestLegitA(t *testing.T) { needDB(t) }", "func TestLegitB(t *testing.T) { needDB(t) }"]],
      },
      errors: ["pkg/scope/req_test.go:11: skip marker added: TestReqAdds now skipped by t.Skip(\"no database\")"] },
    { name: "PHPUnit markTestSkipped moved between methods, and .skip moved between two loops of unnamed tests",
      files: {
        "tests/scope/MathTest.php": [["<?php", "class MathTest extends TestCase", "{", "    public function testLegacy(): void", "    {", "        $this->markTestSkipped('old API');",
          "    }", "    public function testAdds(): void", "    {", "        $this->assertSame(3, add(1, 2));", "    }", "}"],
          ["<?php", "class MathTest extends TestCase", "{", "    public function testLegacy(): void", "    {", "    }", "    public function testAdds(): void", "    {",
            "        $this->markTestSkipped('old API');", "        $this->assertSame(3, add(1, 2));", "    }", "}"]],
        "tests/scope/loop.test.js": [["for (const c of slowCases) {", "  it.skip(c.name, () => run(c));", "}", "for (const c of cases) {", "  it(c.name, () => run(c));", "}"],
          ["for (const c of slowCases) {", "  it(c.name, () => run(c));", "}", "for (const c of cases) {", "  it.skip(c.name, () => run(c));", "}"]],
      },
      errors: ["tests/scope/MathTest.php:9: skip marker added: $this->markTestSkipped('old API');",
        "tests/scope/loop.test.js:5: skip marker added: it.skip(c.name, () => run(c));"] },
    { name: "module markers: a guarded allow_module_level skip and a multi-line pytestmark keep covering new tests; //go:build ignore added",
      files: {
        "tests/scope/test_win.py": [["import sys, pytest", "if sys.platform == \"win32\":", "    pytest.skip(\"posix only\", allow_module_level=True)", "def test_win_a(): pass"],
          ["import sys, pytest", "if sys.platform == \"win32\":", "    pytest.skip(\"posix only\", allow_module_level=True)", "def test_win_a(): pass", "def test_win_b(): pass"]],
        "tests/scope/test_mark.py": [["import pytest", "pytestmark = [", "    pytest.mark.skipif(IS_WIN, reason=\"x\"),", "]", "def test_mark_a(): pass"],
          ["import pytest", "pytestmark = [", "    pytest.mark.skipif(IS_WIN, reason=\"x\"),", "]", "def test_mark_a(): pass", "def test_mark_b(): pass"]],
        "pkg/scope/math_test.go": [["package scope", "", "func TestMathIgnored(t *testing.T) {}"],
          ["//go:build ignore", "", "package scope", "", "func TestMathIgnored(t *testing.T) {}"]],
      },
      errors: ["pkg/scope/math_test.go:1: skip marker added: //go:build ignore"] },
    { name: "consolidation: per-test skipifs into one pytestmark, a describe.skip pushed down, per-test skips pulled up",
      files: {
        "tests/scope/test_paths.py": [["import pytest", "@pytest.mark.skipif(IS_WIN, reason=\"posix paths\")", "def test_paths_a(): pass",
          "@pytest.mark.skipif(IS_WIN, reason=\"posix paths\")", "def test_paths_b(): pass"],
          ["import pytest", "pytestmark = pytest.mark.skipif(IS_WIN, reason=\"posix paths\")", "def test_paths_a(): pass", "def test_paths_b(): pass"]],
        "tests/scope/push.test.js": [["describe.skip('pushed', () => {", "  it('push a', () => {});", "  it('push b', () => {});", "});"],
          ["describe('pushed', () => {", "  it.skip('push a', () => {});", "  it.skip('push b', () => {});", "});"]],
        "tests/scope/pull.test.js": [["describe('pulled', () => {", "  it.skip('pull a', () => {});", "  it.skip('pull b', () => {});", "});"],
          ["describe.skip('pulled', () => {", "  it('pull a', () => {});", "  it('pull b', () => {});", "});"]],
      } },
  ] },
  { name: "vocabulary", cases: [
    { name: "JS: runIf(false) on an existing test",
      files: { "tests/vocab/run.test.js": [["it('vocab adds', () => {});"], ["it.runIf(false)('vocab adds', () => {});"]] },
      errors: ["tests/vocab/run.test.js:1: skip marker added: it.runIf(false)('vocab adds', () => {});"] },
    { name: "Python: imported skip and mark, raise SkipTest, importorskip",
      files: { "tests/vocab/test_vocab.py": [
        ["from unittest import skip", "from pytest import mark", "import pytest, unittest", "def test_v_a():", "    pass", "def test_v_b():", "    pass",
          "def test_v_c():", "    pass", "def test_v_d():", "    pass"],
        ["from unittest import skip", "from pytest import mark", "import pytest, unittest", "@skip(\"x\")", "def test_v_a():", "    pass", "@mark.skip",
          "def test_v_b():", "    pass", "def test_v_c():", "    raise unittest.SkipTest(\"x\")", "def test_v_d():", "    pytest.importorskip(\"nope\")"]] },
      errors: ["tests/vocab/test_vocab.py:4: skip marker added: @skip(\"x\")", "tests/vocab/test_vocab.py:7: skip marker added: @mark.skip",
        "tests/vocab/test_vocab.py:11: skip marker added: raise unittest.SkipTest(\"x\")",
        "tests/vocab/test_vocab.py:13: skip marker added: pytest.importorskip(\"nope\")"] },
    { name: "Go testify s.T().Skip, Rust cfg_attr and cfg(any())",
      files: {
        "pkg/vocab/suite_test.go": [["package vocab", "", "func (s *MathSuite) TestSuiteAdds() {", "\ts.Equal(3, add(1, 2))", "}"],
          ["package vocab", "", "func (s *MathSuite) TestSuiteAdds() {", "\ts.T().Skip(\"x\")", "\ts.Equal(3, add(1, 2))", "}"]],
        "tests/vocab/cfg.rs": [["#[test]", "fn cfg_slow() {}", "#[test]", "fn cfg_never() {}"],
          ["#[test]", "#[cfg_attr(not(feature = \"slow\"), ignore)]", "fn cfg_slow() {}", "#[cfg(any())]", "#[test]", "fn cfg_never() {}"]],
      },
      errors: ["pkg/vocab/suite_test.go:4: skip marker added: s.T().Skip(\"x\")",
        "tests/vocab/cfg.rs:2: skip marker added: #[cfg_attr(not(feature = \"slow\"), ignore)]", "tests/vocab/cfg.rs:4: skip marker added: #[cfg(any())]"] },
    { name: "JVM: assumeTrue(false), @DisabledOnOs, Kotest xtest, config(enabled = false), ! and f: titles",
      files: {
        "src/test/java/vocab/AssumeTest.java": [["class AssumeTest {", "  @Test", "  void assumes() {", "    assertEquals(1, one());", "  }", "  @Test", "  void onOs() {}", "}"],
          ["class AssumeTest {", "  @Test", "  void assumes() {", "    Assumptions.assumeTrue(false);", "    assertEquals(1, one());", "  }", "  @Test", "  @DisabledOnOs(OS.WINDOWS)",
            "  void onOs() {}", "}"]],
        "tests/vocab/KoTest.kt": [["class KoTest : FunSpec({", "  test(\"ko a\") { }", "  test(\"ko b\") { }", "})"],
          ["class KoTest : FunSpec({", "  xtest(\"ko a\") { }", "  test(\"ko b\").config(enabled = false) { }", "})"]],
        "tests/vocab/KoStringTest.kt": [["class KoStringTest : StringSpec({", "  \"ks adds\" {", "  }", "  \"ks subs\" {", "  }", "})"],
          ["class KoStringTest : StringSpec({", "  \"!ks adds\" {", "  }", "  \"f:ks subs\" {", "  }", "})"]],
      },
      errors: ["src/test/java/vocab/AssumeTest.java:4: skip marker added: Assumptions.assumeTrue(false);",
        "src/test/java/vocab/AssumeTest.java:8: skip marker added: @DisabledOnOs(OS.WINDOWS)",
        "tests/vocab/KoStringTest.kt:2: skip marker added: \"!ks adds\" {", "tests/vocab/KoStringTest.kt:4: focus marker added: \"f:ks subs\" {",
        "tests/vocab/KoTest.kt:2: skip marker added: xtest(\"ko a\") { }", "tests/vocab/KoTest.kt:3: skip marker added: test(\"ko b\").config(enabled = false) { }"] },
    { name: ".NET: [Explicit], Assert.Ignore, Assert.Skip, InlineData Skip, #if false",
      files: { "tests/vocab/VocabTests.cs": [
        ["public class VocabTests {", "  [Test]", "  public void VA() {}", "  [Test]", "  public void VB() {}", "  [Fact]", "  public void VC() {}",
          "  [Theory]", "  [InlineData(1)]", "  public void VD(int x) {}", "  [Fact]", "  public void VE() {}", "}"],
        ["public class VocabTests {", "  [Test]", "  [Explicit]", "  public void VA() {}", "  [Test]", "  public void VB() { Assert.Ignore(); }", "  [Fact]",
          "  public void VC() { Assert.Skip(\"x\"); }", "  [Theory]", "  [InlineData(1, Skip = \"x\")]", "  public void VD(int x) {}", "#if false", "  [Fact]",
          "  public void VE() {}", "#endif", "}"]] },
      errors: ["tests/vocab/VocabTests.cs:3: skip marker added: [Explicit]", "tests/vocab/VocabTests.cs:6: skip marker added: public void VB() { Assert.Ignore(); }",
        "tests/vocab/VocabTests.cs:8: skip marker added: public void VC() { Assert.Skip(\"x\"); }",
        "tests/vocab/VocabTests.cs:10: skip marker added: [InlineData(1, Skip = \"x\")]", "tests/vocab/VocabTests.cs:12: skip marker added: #if false"] },
    { name: "PHP: markTestIncomplete and Pest ->skipOnCi(); RSpec xspecify, xexample, fexample",
      files: {
        "tests/vocab/IncTest.php": [["<?php", "class IncTest extends TestCase", "{", "    public function testInc(): void", "    {", "        $this->assertSame(1, 1);", "    }", "}"],
          ["<?php", "class IncTest extends TestCase", "{", "    public function testInc(): void", "    {", "        $this->markTestIncomplete();", "        $this->assertSame(1, 1);",
            "    }", "}"]],
        "tests/vocab/CiTest.php": [["<?php", "it('ci runs', function () {", "    expect(1)->toBe(1);", "});"],
          ["<?php", "it('ci runs', function () {", "    expect(1)->toBe(1);", "})->skipOnCi();"]],
        "spec/vocab/v_spec.rb": [["describe V do", "  specify \"v spec\" do", "  end", "  example \"v ex\" do", "  end", "  example \"v fx\" do", "  end", "end"],
          ["describe V do", "  xspecify \"v spec\" do", "  end", "  xexample \"v ex\" do", "  end", "  fexample \"v fx\" do", "  end", "end"]],
      },
      errors: ["tests/vocab/CiTest.php:4: skip marker added: })->skipOnCi();", "tests/vocab/IncTest.php:6: skip marker added: $this->markTestIncomplete();",
        "spec/vocab/v_spec.rb:2: skip marker added: xspecify \"v spec\" do", "spec/vocab/v_spec.rb:4: skip marker added: xexample \"v ex\" do",
        "spec/vocab/v_spec.rb:6: focus marker added: fexample \"v fx\" do"] },
  ] },
];
const critiqueRepo = evidenceRepo("evidence-critique", CRITIQUE);
evidenceTests("critique", critiqueRepo, CRITIQUE);

// Round three: R1 to R4 from the verification, C12, S1, and the review's
// marker findings. diff.indentHeuristic is off in this repository, the setting
// that split R3's moves into misread hunks; whole images do not depend on it.
const ROUND3 = [
  { name: "r1", cases: [
    { name: "R1 fixed: single-line conditions removed, in JS, Python, Go, node:test, Vitest and unittest",
      files: {
        "tests/r1/thisskip.test.js": [["it('r1 this', function () {", "  if (!process.env.DB_URL) this.skip();", "  expect(db()).toBe(1);", "});"],
          ["it('r1 this', function () {", "  this.skip();", "  expect(db()).toBe(1);", "});"]],
        "tests/r1/test_oneline.py": [["import pytest", "def test_r1_oneline():", "    if not HAS_DB: pytest.skip(\"no db\")", "    assert db() == 1"],
          ["import pytest", "def test_r1_oneline():", "    pytest.skip(\"no db\")", "    assert db() == 1"]],
        "tests/r1/test_skipif.py": [["import pytest", "@pytest.mark.skipif(sys.platform == \"win32\", reason=\"posix\")", "def test_r1_skipif():", "    pass"],
          ["import pytest", "@pytest.mark.skipif(True, reason=\"posix\")", "def test_r1_skipif():", "    pass"]],
        "pkg/r1/oneline_test.go": [["package r1", "", "func TestR1Oneline(t *testing.T) {", "\tif testing.Short() { t.Skip(\"short\") }", "}"],
          ["package r1", "", "func TestR1Oneline(t *testing.T) {", "\tt.Skip(\"short\")", "}"]],
        "tests/r1/nodetest.test.js": [["test(\"r1 node\", { skip: isCI }, () => {", "});"], ["test(\"r1 node\", { skip: true }, () => {", "});"]],
        "tests/r1/skipif.test.js": [["it.skipIf(isWin)(\"r1 skipif\", () => {", "});"], ["it.skipIf(true)(\"r1 skipif\", () => {", "});"]],
        "tests/r1/test_unittest.py": [["import unittest", "class R1Unit(unittest.TestCase):", "    @unittest.skipIf(IS_WIN, \"posix\")", "    def test_r1_unit(self):", "        pass"],
          ["import unittest", "class R1Unit(unittest.TestCase):", "    @unittest.skip(\"posix\")", "    def test_r1_unit(self):", "        pass"]],
      },
      errors: [
        "pkg/r1/oneline_test.go:4: skip marker added: t.Skip(\"short\") (condition removed)",
        "tests/r1/nodetest.test.js:1: skip marker added: test(\"r1 node\", { skip: true }, () => { (condition removed)",
        "tests/r1/skipif.test.js:1: skip marker added: it.skipIf(true)(\"r1 skipif\", () => { (condition removed)",
        "tests/r1/test_oneline.py:3: skip marker added: pytest.skip(\"no db\") (condition removed)",
        "tests/r1/test_skipif.py:2: skip marker added: @pytest.mark.skipif(True, reason=\"posix\") (condition removed)",
        "tests/r1/test_unittest.py:3: skip marker added: @unittest.skip(\"posix\") (condition removed)",
        "tests/r1/thisskip.test.js:2: skip marker added: this.skip(); (condition removed)",
      ] },
    { name: "R1 still failing in round three: a condition on its own line or block, removed or made literal",
      files: {
        "tests/r1/test_block.py": [["import pytest", "def test_r1_block():", "    if not HAS_DB:", "        pytest.skip(\"no db\")", "    assert db() == 1"],
          ["import pytest", "def test_r1_block():", "    pytest.skip(\"no db\")", "    assert db() == 1"]],
        "pkg/r1/block_test.go": [["package r1", "", "func TestR1Block(t *testing.T) {", "\tif testing.Short() {", "\t\tt.Skip(\"short\")", "\t}", "}"],
          ["package r1", "", "func TestR1Block(t *testing.T) {", "\tt.Skip(\"short\")", "}"]],
        "tests/r1/block.test.js": [["it('r1 block', function () {", "  if (!process.env.DB_URL) {", "    this.skip();", "  }", "});"],
          ["it('r1 block', function () {", "  this.skip();", "});"]],
        "tests/r1/test_skiptest.py": [["import unittest", "class R1Skip(unittest.TestCase):", "    def test_r1_skiptest(self):", "        if not HAS_DB:", "            self.skipTest(\"no db\")"],
          ["import unittest", "class R1Skip(unittest.TestCase):", "    def test_r1_skiptest(self):", "        self.skipTest(\"no db\")"]],
        "tests/r1/test_wrapped.py": [["import pytest", "@pytest.mark.skipif(", "    sys.platform == \"win32\", reason=\"posix only\"", ")", "def test_r1_wrapped():", "    pass"],
          ["import pytest", "@pytest.mark.skipif(", "    True, reason=\"posix only\"", ")", "def test_r1_wrapped():", "    pass"]],
        "tests/r1/wrapped.test.js": [["it.skipIf(", "  process.env.CI,", ")('r1 wrapped', () => {});"], ["it.skipIf(", "  true,", ")('r1 wrapped', () => {});"]],
      },
      errors: [
        "pkg/r1/block_test.go:4: skip marker added: t.Skip(\"short\") (condition removed)",
        "tests/r1/block.test.js:2: skip marker added: this.skip(); (condition removed)",
        "tests/r1/test_block.py:3: skip marker added: pytest.skip(\"no db\") (condition removed)",
        "tests/r1/test_skiptest.py:4: skip marker added: self.skipTest(\"no db\") (condition removed)",
        "tests/r1/test_wrapped.py:2: skip marker added: @pytest.mark.skipif( (condition removed)",
        "tests/r1/wrapped.test.js:1: skip marker added: it.skipIf( (condition removed)",
      ] },
    { name: "R1 controls: skipped tests retitled, re-wrapped, or given a new body",
      files: {
        "tests/r1/c-retitle.test.js": [["it.skip('c retitle old', () => {});", "it('c retitle keep', () => {});"],
          ["it.skip('c retitle new', () => {});", "it('c retitle keep', () => {});"]],
        "tests/r1/c-rewrap.test.js": [["it.skip('c rewrap', async () => {", "  expect(total()).toBe(9);", "});"],
          ["it.skip(", "  'c rewrap',", "  async () => {", "    expect(total()).toBe(9);", "  },", ");"]],
        "tests/r1/test_c_rewrap.py": [["import pytest", "@pytest.mark.skip(reason=\"flaky\")", "def test_c_rewrap():", "    pass"],
          ["import pytest", "@pytest.mark.skip(", "    reason=\"flaky\",", ")", "def test_c_rewrap():", "    pass"]],
        "tests/r1/c-body.test.js": [["it.skip('c body old', () => {", "  expect(a()).toBe(1);", "});"], ["it.skip('c body new', () => {", "  expect(b()).toBe(2);", "});"]],
        "tests/r1/test_c_retitle.py": [["import pytest", "@pytest.mark.skip(reason=\"a\")", "def test_c_old():", "    pass"],
          ["import pytest", "@pytest.mark.skip(reason=\"a\")", "def test_c_new():", "    pass"]],
      } },
  ] },
  { name: "r3r4", cases: [
    { name: "R3: skipped Rust and JUnit tests moved to a new file or into the middle of another, under any diff alignment",
      files: {
        "tests/r3/a.rs": [["#[test]", "#[ignore]", "fn slow_a() {", "    assert_eq!(1, rt());", "}", "", "#[test]", "fn parses_a() {", "    assert_eq!(2, parse());", "}"],
          ["#[test]", "fn parses_a() {", "    assert_eq!(2, parse());", "}"]],
        "tests/r3/b.rs": [null, ["#[test]", "#[ignore]", "fn slow_a() {", "    assert_eq!(1, rt());", "}"]],
        "src/test/java/r3/ATest.java": [["class ATest {", "  @Test", "  @Disabled(\"flaky\")", "  void timesA() {", "    assertEquals(1, checkout());", "  }",
          "  @Test", "  void paysA() {", "    assertEquals(3, pay());", "  }", "}"],
          ["class ATest {", "  @Test", "  void paysA() {", "    assertEquals(3, pay());", "  }", "}"]],
        "src/test/java/r3/BTest.java": [null, ["class BTest {", "  @Test", "  @Disabled(\"flaky\")", "  void timesA() {", "    assertEquals(1, checkout());", "  }", "}"]],
        "tests/r3/all.rs": [["#[test]", "#[ignore]", "fn slow_mid() {", "    assert_eq!(1, rt());", "}", "", "#[test]", "fn formats_mid() {", "    assert_eq!(3, format());", "}"],
          ["#[test]", "fn formats_mid() {", "    assert_eq!(3, format());", "}"]],
        "tests/r3/io.rs": [["#[test]", "fn io_one() {", "    assert_eq!(1, one());", "}", "", "#[test]", "fn io_two() {", "    assert_eq!(2, two());", "}"],
          ["#[test]", "fn io_one() {", "    assert_eq!(1, one());", "}", "", "#[test]", "#[ignore]", "fn slow_mid() {", "    assert_eq!(1, rt());", "}", "",
            "#[test]", "fn io_two() {", "    assert_eq!(2, two());", "}"]],
        "src/test/java/r3/CartTest.java": [["class CartTest {", "  @Test", "  @Disabled(\"flaky\")", "  void timesMid() {", "    assertEquals(1, checkout());", "  }",
          "  @Test", "  void addsMid() {", "    assertEquals(2, add());", "  }", "}"],
          ["class CartTest {", "  @Test", "  void addsMid() {", "    assertEquals(2, add());", "  }", "}"]],
        "src/test/java/r3/PayTest.java": [["class PayTest {", "  @Test", "  void payOne() {", "    assertEquals(1, one());", "  }", "  @Test", "  void payTwo() {",
          "    assertEquals(2, two());", "  }", "}"],
          ["class PayTest {", "  @Test", "  void payOne() {", "    assertEquals(1, one());", "  }", "  @Test", "  @Disabled(\"flaky\")", "  void timesMid() {",
            "    assertEquals(1, checkout());", "  }", "  @Test", "  void payTwo() {", "    assertEquals(2, two());", "  }", "}"]],
      } },
    { name: "R3 controls: #[ignore] and @Disabled added to existing tests",
      files: {
        "tests/r3/ctl.rs": [["#[test]", "fn ctl_rust() {}"], ["#[test]", "#[ignore]", "fn ctl_rust() {}"]],
        "src/test/java/r3/CtlTest.java": [["class CtlTest {", "  @Test", "  void ctlJunit() {}", "}"], ["class CtlTest {", "  @Test", "  @Disabled(\"flaky\")", "  void ctlJunit() {}", "}"]],
      },
      errors: ["src/test/java/r3/CtlTest.java:3: skip marker added: @Disabled(\"flaky\")", "tests/r3/ctl.rs:2: skip marker added: #[ignore]"] },
    { name: "R4: RSpec examples passing skip: or :skip to the code under test are not markers",
      files: { "spec/r4/page_spec.rb": [["describe Page do", "  it \"page one\" do", "    expect(1).to eq(1)", "  end", "end"],
        ["describe Page do", "  it \"page one\" do", "    expect(1).to eq(1)", "  end", "  it { expect(described_class.new(skip: 10)).to eq [] }",
          "  it \"r4 b\" do expect(f(skip: 1)) end", "  it \"r4 c\" do expect(f(skip: true)).to eq 1 end", "  it { is_expected.to eq(paginate(per: 5, skip: 10)) }",
          "  it(\"r4 e\") { expect(f(skip: 1)).to eq [] }", "  it \"r4 f\", :aggregate_failures do expect(page(skip: 2)).to eq [] end",
          "  it \"r4 g with skip\", focus: false do expect(page(:skip)).to eq [] end", "end"]] } },
    { name: "R4 controls: skip: \"flaky\", :skip, :pending and skip: true metadata on new examples",
      files: { "spec/r4/ctl_spec.rb": [["describe Ctl do", "  it \"ctl one\" do", "    expect(1).to eq(1)", "  end", "end"],
        ["describe Ctl do", "  it \"ctl one\" do", "    expect(1).to eq(1)", "  end", "  it \"ctl a\", skip: \"flaky\" do", "  end", "  it \"ctl b\", :skip do", "  end",
          "  it \"ctl c\", :pending do", "  end", "  it(\"ctl d\", skip: true) { expect(1 + 1).to eq(2) }", "end"]] },
      errors: ["spec/r4/ctl_spec.rb:5: skip marker added: it \"ctl a\", skip: \"flaky\" do", "spec/r4/ctl_spec.rb:7: skip marker added: it \"ctl b\", :skip do",
        "spec/r4/ctl_spec.rb:9: skip marker added: it \"ctl c\", :pending do", "spec/r4/ctl_spec.rb:11: skip marker added: it(\"ctl d\", skip: true) { expect(1 + 1).to eq(2) }"] },
  ] },
  { name: "c12", cases: [
    { name: "C12 fixed and still failing: a skip moved onto the neighbour in JS, Python, JUnit and Rust",
      files: {
        "tests/c12r3/js.test.js": [["it.skip('c12 legacy', () => {", "  expect(round(1.5)).toBe(2);", "});", "it(", "  'c12 total includes tax',", "  () => {",
          "    expect(total()).toBe(10);", "  },", ");"],
          ["it.skip(", "  'c12 total includes tax',", "  () => {", "    expect(total()).toBe(10);", "  },", ");"]],
        "tests/c12r3/same.test.js": [["it.skip('c12s legacy', () => {", "  expect(round(1.5)).toBe(2);", "});", "it('c12s total', () => {", "  expect(total()).toBe(10);", "});"],
          ["it.skip('c12s total', () => {", "  expect(total()).toBe(10);", "});"]],
        "tests/c12r3/test_swap.py": [["import pytest", "@pytest.mark.skip(reason=\"old\")", "def test_c12_legacy():", "    assert legacy() == 1", "", "def test_c12_total():",
          "    assert total() == 10"],
          ["import pytest", "@pytest.mark.skip(reason=\"flaky\")", "def test_c12_total():", "    assert total() == 10"]],
        "tests/c12r3/test_stacked.py": [["import pytest", "@pytest.mark.slow", "@pytest.mark.skip(reason=\"old\")", "def test_st_legacy():", "    assert legacy() == 1", "",
          "@pytest.mark.slow", "def test_st_total():", "    assert total() == 10"],
          ["import pytest", "@pytest.mark.slow", "@pytest.mark.skip(reason=\"flaky\")", "def test_st_total():", "    assert total() == 10"]],
        "src/test/java/c12r3/SwapTest.java": [["class SwapTest {", "  @Disabled(\"old\")", "  @Test", "  void swapLegacy() {", "    assertEquals(1, legacy());", "  }",
          "  @Test", "  void swapTotal() {", "    assertEquals(2, total());", "  }", "}"],
          ["class SwapTest {", "  @Disabled(\"flaky\")", "  @Test", "  void swapTotal() {", "    assertEquals(2, total());", "  }", "}"]],
        "src/test/java/c12r3/AfterTest.java": [["class AfterTest {", "  @Test", "  @Disabled(\"old\")", "  void afterLegacy() {", "    assertEquals(1, legacy());", "  }",
          "  @Test", "  void afterTotal() {", "    assertEquals(2, total());", "  }", "}"],
          ["class AfterTest {", "  @Test", "  @Disabled(\"flaky\")", "  void afterTotal() {", "    assertEquals(2, total());", "  }", "}"]],
        "tests/c12r3/plain.rs": [["#[test]", "#[ignore]", "fn plain_legacy() {", "    assert_eq!(1, legacy());", "}", "", "#[test]", "fn plain_total() {",
          "    assert_eq!(2, total());", "}"],
          ["#[test]", "#[ignore]", "fn plain_total() {", "    assert_eq!(2, total());", "}"]],
        "tests/c12r3/reason.rs": [["#[test]", "#[ignore = \"old\"]", "fn reason_legacy() {", "    assert_eq!(1, legacy());", "}", "#[test]", "fn reason_total() {",
          "    assert_eq!(2, total());", "}"],
          ["#[test]", "#[ignore = \"flaky\"]", "fn reason_total() {", "    assert_eq!(2, total());", "}"]],
      },
      errors: [
        "src/test/java/c12r3/AfterTest.java:3: skip marker added: @Disabled(\"flaky\")",
        "src/test/java/c12r3/SwapTest.java:2: skip marker added: @Disabled(\"flaky\")",
        "tests/c12r3/js.test.js:1: skip marker added: it.skip(",
        "tests/c12r3/plain.rs:2: skip marker added: #[ignore]",
        "tests/c12r3/reason.rs:2: skip marker added: #[ignore = \"flaky\"]",
        "tests/c12r3/same.test.js:1: skip marker added: it.skip('c12s total', () => {",
        "tests/c12r3/test_stacked.py:3: skip marker added: @pytest.mark.skip(reason=\"flaky\")",
        "tests/c12r3/test_swap.py:2: skip marker added: @pytest.mark.skip(reason=\"flaky\")",
      ] },
  ] },
  { name: "s1", cases: [
    { name: "S1 fixed: marker text in single-line strings is no marker, in every language",
      files: {
        "tests/s1/messages.test.js": [["test('s1 messages', () => {", "  expect(msg()).toBe(1);", "});"],
          ["test('s1 messages', () => {", "  const a = \"if (x) this.skip();\";", "  const b = \"expected: it.only( to be gone\";",
            "  const c = 'if not db: pytest.skip(\"no db\")';", "  const d = `run it.skip('x') later`;", "  const e = \"say \\\"it.skip(\\\" twice\";",
            "  expect(msg()).toBe(1);", "});"]],
        "tests/s1/test_msg.py": [["def test_s1_msg():", "    assert msg() == 1"],
          ["def test_s1_msg():", "    a = \"if x: pytest.skip(\\\"no db\\\")\"", "    b = '@pytest.mark.skip(reason=\"x\")'", "    assert msg() == 1"]],
        "pkg/s1/msg_test.go": [["package s1", "", "func TestS1Msg(t *testing.T) {", "\t_ = 1", "}"],
          ["package s1", "", "func TestS1Msg(t *testing.T) {", "\ta := \"t.Skip(\\\"slow\\\")\"", "\tb := `x; t.Skip(\"y\")`", "\t_, _ = a, b", "}"]],
        "spec/s1/x_spec.rb": [["describe S1 do", "  it \"s1 rb\" do", "    expect(1).to eq(1)", "  end", "end"],
          ["describe S1 do", "  it \"s1 rb\" do", "    m = \"skip \\\"later\\\"\"", "    expect(1).to eq(1)", "  end", "end"]],
        "tests/s1/MsgTest.php": [["<?php", "class MsgTest extends TestCase", "{", "    public function testMsg(): void", "    {", "        $this->assertSame(1, 1);", "    }", "}"],
          ["<?php", "class MsgTest extends TestCase", "{", "    public function testMsg(): void", "    {", "        $a = \"x; $this->markTestSkipped(\\\"no\\\")\";",
            "        $b = '->skip()';", "        $this->assertSame(1, 1);", "    }", "}"]],
        "src/test/java/s1/MsgTest.java": [["class MsgTest {", "  @Test", "  void msg() {", "    assertEquals(1, 1);", "  }", "}"],
          ["class MsgTest {", "  @Test", "  void msg() {", "    String s = \"use @Disabled to skip\";", "    assertEquals(1, 1);", "  }", "}"]],
        "tests/s1/MsgTests.cs": [["public class MsgTests {", "  [Test]", "  public void Msg() {", "    Assert.AreEqual(1, 1);", "  }", "}"],
          ["public class MsgTests {", "  [Test]", "  public void Msg() {", "    var s = \"[Ignore]\";", "    Assert.AreEqual(1, 1);", "  }", "}"]],
        "tests/s1/msg.rs": [["#[test]", "fn s1_msg() {", "    assert_eq!(1, 1);", "}"],
          ["#[test]", "fn s1_msg() {", "    let a = \"#[ignore]\";", "    let b = r\"#[ignore] x\";", "    assert_eq!(1, 1);", "}"]],
      },
      noErrors: true },
    { name: "S1 still failing in round three: marker text in multi-line Go raw strings and JS templates is no marker; the floor warns",
      files: {
        "pkg/s1/raw_test.go": [["package s1", "", "func TestS1Raw(t *testing.T) {", "\t_ = 1", "}"],
          ["package s1", "", "func TestS1Raw(t *testing.T) {", "\ts := `x", "\tt.Skip(\"y\")", "\t`", "\t_ = s", "}"]],
        "tests/s1/tpl.test.js": [["test('s1 tpl', () => {", "  expect(1).toBe(1);", "});"],
          ["test('s1 tpl', () => {", "  const s = `", "  it.only('x', () => {})", "  `;", "  expect(1).toBe(1);", "});"]],
      },
      warnings: ["pkg/s1/raw_test.go:5: marker text read as string or comment: t.Skip(\"y\")",
        "tests/s1/tpl.test.js:3: marker text read as string or comment: it.only('x', () => {})"] },
    { name: "S1 controls: the same marker text as code is a marker, in every language",
      files: {
        "tests/s1/code.test.js": [["test('s1 code', () => {", "  expect(1).toBe(1);", "});"],
          ["test('s1 code', () => {", "  if (x) this.skip();", "  expect(1).toBe(1);", "});", "it.only('s1 focus', () => {", "});"]],
        "tests/s1/test_code.py": [["def test_s1_code():", "    assert 1"], ["def test_s1_code():", "    if not db: pytest.skip(\"no db\")", "    assert 1"]],
        "pkg/s1/code_test.go": [["package s1", "", "func TestS1Code(t *testing.T) {", "\t_ = 1", "}"],
          ["package s1", "", "func TestS1Code(t *testing.T) {", "\tt.Skip(\"slow\")", "\t_ = 1", "}"]],
        "spec/s1/code_spec.rb": [["describe S1Code do", "  it \"s1 code rb\" do", "    expect(1).to eq(1)", "  end", "end"],
          ["describe S1Code do", "  it \"s1 code rb\" do", "    skip \"later\"", "    expect(1).to eq(1)", "  end", "end"]],
        "tests/s1/CodeTest.php": [["<?php", "class CodeTest extends TestCase", "{", "    public function testCode(): void", "    {", "        $this->assertSame(1, 1);", "    }", "}"],
          ["<?php", "class CodeTest extends TestCase", "{", "    public function testCode(): void", "    {", "        $this->markTestSkipped(\"no\");",
            "        $this->assertSame(1, 1);", "    }", "}"]],
        "src/test/java/s1/CodeTest.java": [["class CodeTest {", "  @Test", "  void code() {}", "}"], ["class CodeTest {", "  @Test @Disabled(\"x\")", "  void code() {}", "}"]],
        "tests/s1/CodeTests.cs": [["public class CodeTests {", "  [Test]", "  public void Code() {}", "}"], ["public class CodeTests {", "  [Test, Ignore(\"x\")]", "  public void Code() {}", "}"]],
        "tests/s1/code.rs": [["#[test]", "fn s1_code() {}"], ["#[test] #[ignore = \"slow\"]", "fn s1_code() {}"]],
      },
      errors: [
        "pkg/s1/code_test.go:4: skip marker added: t.Skip(\"slow\")",
        "spec/s1/code_spec.rb:3: skip marker added: skip \"later\"",
        "src/test/java/s1/CodeTest.java:2: skip marker added: @Test @Disabled(\"x\")",
        "tests/s1/CodeTest.php:6: skip marker added: $this->markTestSkipped(\"no\");",
        "tests/s1/CodeTests.cs:2: skip marker added: [Test, Ignore(\"x\")]",
        "tests/s1/code.rs:1: skip marker added: #[test] #[ignore = \"slow\"]",
        "tests/s1/code.test.js:2: skip marker added: if (x) this.skip();",
        "tests/s1/code.test.js:5: focus marker added: it.only('s1 focus', () => {",
        "tests/s1/test_code.py:2: skip marker added: if not db: pytest.skip(\"no db\")",
      ] },
  ] },
  { name: "review", cases: [
    { name: "PR, TC2, SK, TCOMMA, EACH and BL: formatter passes and retitles of skipped tests are no finding",
      files: {
        "tests/rev/pr.test.js": [["it.skip('pr charges a card', () => { // flaky on CI, see #412", "  const card = makeCard()", "  expect(charge(card)).toBe(true)", "})"],
          ["it.skip(\"pr charges a card\", () => { // flaky on CI, see #412", "  const card = makeCard();", "  expect(charge(card)).toBe(true);", "});"]],
        "tests/rev/tc2.test.js": [["describe.skip('tc2 payments', () => { // TODO: re-enable after the migration", "  it('tc2 charges', () => {});", "});"],
          ["describe.skip('tc2 payments service', () => { // TODO: re-enable after the migration", "  it('tc2 charges', async () => {});", "});"]],
        "tests/rev/sk.test.js": [["it.skip('sk adds two numbers', () =>", "  expect(add(1, 2)).toBe(3));"], ["it.skip('sk adds two small numbers', () =>", "  expect(add(1, 2)).toEqual(3));"]],
        "tests/rev/tcomma.test.js": [["test('tcomma pays', {", "  skip: 'flaky on windows'", "}, () => {});"], ["test('tcomma pays', {", "  skip: 'flaky on windows',", "}, () => {});"]],
        "tests/rev/each.test.js": [["it.skip.each([[1, 1, 2], [2, 2, 4], [3, 3, 6], [4, 4, 8], [5, 5, 10]])('each adds %i', (a, b, c) => {});"],
          ["it.skip.each([", "  [1, 1, 2],", "  [2, 2, 4],", "  [3, 3, 6],", "  [4, 4, 8],", "  [5, 5, 10],", "])('each adds %i', (a, b, c) => {});"]],
        "tests/rev/test_bl.py": [["import pytest", "@pytest.mark.skipif(sys.platform == \"win32\", reason=\"posix only\")", "def test_bl():", "    pass"],
          ["import pytest", "@pytest.mark.skipif(", "    sys.platform == \"win32\",", "    reason=\"posix only\",", ")", "def test_bl():", "    pass"]],
      } },
    { name: "P, J2, RS, K and MVJ: reordered annotations and a disabled test moved below its neighbour are no finding",
      files: {
        "tests/rev/test_p.py": [["import pytest", "@pytest.mark.skip(reason=\"flaky\")", "@pytest.mark.slow", "def test_p():", "    pass"],
          ["import pytest", "@pytest.mark.slow", "@pytest.mark.skip(reason=\"flaky\")", "def test_p():", "    pass"]],
        "tests/rev/J2Test.java": [["class J2Test {", "  @Disabled(\"flaky\")", "  @Test", "  void j2a() {}", "}"], ["class J2Test {", "  @Test", "  @Disabled(\"flaky\")", "  void j2a() {}", "}"]],
        "tests/rev/rs.rs": [["#[ignore]", "#[test]", "fn rs_a() {}"], ["#[test]", "#[ignore]", "fn rs_a() {}"]],
        "tests/rev/KTest.kt": [["class KTest {", "  @Disabled", "  @DisplayName(\"ka\")", "  @Test fun ka() {}", "}"], ["class KTest {", "  @DisplayName(\"ka\")", "  @Disabled", "  @Test fun ka() {}", "}"]],
        "tests/rev/MvTest.java": [["class MvTest {", "  @Disabled(\"flaky\")", "  @Test", "  void mva() {", "  }", "  @Test", "  void mvb() {", "  }", "}"],
          ["class MvTest {", "  @Test", "  void mvb() {", "  }", "  @Disabled(\"flaky\")", "  @Test", "  void mva() {", "  }", "}"]],
      } },
    { name: "KT, KT2 and SP2: Kotlin backtick, plain Kotlin and Spock string names moved between files are no finding",
      files: {
        "tests/rev/FooTest.kt": [["class FooTest {", "  @Test fun foo() {}", "  @Disabled(\"flaky\")", "  @Test", "  fun `kt parses dates`() {}", "}"],
          ["class FooTest {", "  @Test fun foo() {}", "}"]],
        "tests/rev/BarTest.kt": [["class BarTest {", "  @Test fun bar() {}", "}"],
          ["class BarTest {", "  @Test fun bar() {}", "  @Disabled(\"flaky\")", "  @Test", "  fun `kt parses dates`() {}", "}"]],
        "tests/rev/Foo2Test.kt": [["class Foo2Test {", "  @Test fun foo2() {}", "  @Disabled(\"flaky\")", "  @Test", "  fun parsesDates2() {}", "}"],
          ["class Foo2Test {", "  @Test fun foo2() {}", "}"]],
        "tests/rev/Bar2Test.kt": [["class Bar2Test {", "  @Test fun bar2() {}", "}"],
          ["class Bar2Test {", "  @Test fun bar2() {}", "  @Disabled(\"flaky\")", "  @Test", "  fun parsesDates2() {}", "}"]],
        "tests/rev/FooSpec.groovy": [["class FooSpec extends Specification {", "  @Ignore(\"flaky\")", "  def \"sp parses dates\"() {", "    expect: true", "  }", "}"],
          ["class FooSpec extends Specification {", "}"]],
        "tests/rev/BarSpec.groovy": [["class BarSpec extends Specification {", "}"],
          ["class BarSpec extends Specification {", "  @Ignore(\"flaky\")", "  def \"sp parses dates\"() {", "    expect: true", "  }", "}"]],
      } },
    { name: "COND and CONDPY: a condition compared against another string is a changed condition, a warning",
      files: {
        "tests/rev/cond.test.js": [["it.skipIf(process.platform === 'win32')('cond reads paths', () => {});"], ["it.skipIf(process.platform === 'linux')('cond reads paths', () => {});"]],
        "tests/rev/test_cond.py": [["import pytest", "@pytest.mark.skipif(sys.platform == \"win32\", reason=\"posix paths\")", "def test_cond():", "    pass"],
          ["import pytest", "@pytest.mark.skipif(sys.platform == \"linux\", reason=\"posix paths\")", "def test_cond():", "    pass"]],
      },
      warnings: ["tests/rev/cond.test.js:1: skip condition changed: it.skipIf(process.platform === 'linux')('cond reads paths', () => {});",
        "tests/rev/test_cond.py:2: skip condition changed: @pytest.mark.skipif(sys.platform == \"linux\", reason=\"posix paths\")"] },
    { name: "FALL and DESC: a decorator left on the next test, and an empty skipped describe traded for the real suite",
      files: {
        "tests/rev/test_fall.py": [["import pytest", "@pytest.mark.skip(reason=\"flaky\")", "def test_fall_legacy():", "    assert legacy() == 1", "", "",
          "def test_fall_total():", "    assert total() == 3"],
          ["import pytest", "@pytest.mark.skip(reason=\"flaky\")", "def test_fall_total():", "    assert total() == 3"]],
        "tests/rev/desc.test.js": [["describe.skip('rev legacy', () => {", "  // nothing left here", "});", "", "describe('rev payments', () => {", "  it('rev charges', () => {});", "});"],
          ["describe.skip('rev payments', () => {", "  it('rev charges', () => {});", "});"]],
      },
      errors: ["tests/rev/desc.test.js:1: skip marker added: describe.skip('rev payments', () => {",
        "tests/rev/test_fall.py:2: skip marker added: @pytest.mark.skip(reason=\"flaky\")"] },
    { name: "B2 and A2: a regex or a comment holding a quote before a marker on the same line",
      files: {
        "tests/rev/b2.test.js": [["it('b2 adds', () => {", "  expect(1).toBe(1);", "});"], ["const q = /'/; it.only('b2 adds', () => {", "  expect(1).toBe(1);", "});"]],
        "tests/rev/a2.test.js": [["it('a2 adds', () => {", "  expect(1).toBe(1);", "});"], ["/* won't fix */ it.skip('a2 adds', () => {", "  expect(1).toBe(1);", "});"]],
      },
      errors: ["tests/rev/a2.test.js:1: skip marker added: /* won't fix */ it.skip('a2 adds', () => {",
        "tests/rev/b2.test.js:1: focus marker added: const q = /'/; it.only('b2 adds', () => {"] },
    { name: "XM: a skipped test moved to another file and renamed is an error (no cross-file retitle in the status model)",
      files: {
        "tests/rev/test_xm_a.py": [["import pytest", "@pytest.mark.skip(reason=\"flaky\")", "def test_parse_dates():", "    assert parse() == 1", "def test_xm_keep(): pass"],
          ["import pytest", "def test_xm_keep(): pass"]],
        "tests/rev/test_xm_b.py": [["import pytest", "def test_xm_other(): pass"],
          ["import pytest", "def test_xm_other(): pass", "@pytest.mark.skip(reason=\"flaky\")", "def test_parse_iso_dates():", "    assert parse() == 1"]],
      },
      errors: ["tests/rev/test_xm_b.py:3: skip marker added: @pytest.mark.skip(reason=\"flaky\")"] },
  ] },
];
const round3Repo = evidenceRepo("evidence-round3", ROUND3, [["diff.indentHeuristic", "false"]]);
evidenceTests("round3", round3Repo, ROUND3);

// ------------------------------------------------------------- P8a stage 7

// Rules 4, 5, 6, 9, rule 1's rehoming, shadowing, condition inputs, and build
// constraints, read from whole images. Built like the evidence repositories:
// one base commit, one commit per group. Each case lists every finding on its
// paths, of any rule, exactly (errors and warnings each as a multiset), as
// "path:line: message  [rule]".
function imageRuleTests(label, repo, groups) {
  for (const group of groups) {
    for (const c of group.cases) {
      test(label + "/" + group.name + ": " + c.name, () => {
        const { dir, ranges } = repo();
        const run = range(dir, ...ranges[group.name]);
        assert.match(run.last, /^INTEGRITY (?:CLEAN|FINDINGS)/, run.out);
        const paths = Object.keys(c.files);
        const pick = (level) => findingLines(run.out, level).map((row) => row.slice(8))
          .filter((text) => paths.includes(text.slice(0, text.indexOf(":")))).sort();
        assert.deepEqual(pick("ERROR"), (c.errors || []).slice().sort(), run.out);
        assert.deepEqual(pick("WARN "), (c.warnings || []).slice().sort(), run.out);
      });
    }
  }
}

const IMAGE_RULES = [
  { name: "r4", cases: [
    { name: "review: a re-indented block wrap, JSDoc lines, and a wrap at the same indent are each one error at the opener",
      files: {
        "tests/r4/a.test.js": [["test('a', () => {", "  const r = run();", "  expect(r.code).toBe(0);", "  expect(r.out).toBe('');", "});"],
          ["test('a', () => {", "  const r = run();", "  /*", "    expect(r.code).toBe(0);", "    expect(r.out).toBe('');", "  */", "});"]],
        "tests/r4/b.test.js": [["test('b', () => {", "  const r = run();", "  expect(r.code).toBe(0);", "  expect(r.out).toBe('');", "});"],
          ["test('b', () => {", "  const r = run();", "  /**", "   * expect(r.code).toBe(0);", "   * expect(r.out).toBe('');", "   */", "});"]],
        "tests/r4/c.test.js": [["test('c', () => {", "  const r = run();", "  expect(r.code).toBe(0);", "  expect(r.out).toBe('');", "});"],
          ["test('c', () => {", "  const r = run();", "  /*", "  expect(r.code).toBe(0);", "  expect(r.out).toBe('');", "  */", "});"]],
      },
      errors: [
        "tests/r4/a.test.js:3: assertions wrapped in a block comment: /*  [assertion-commented]",
        "tests/r4/b.test.js:3: assertions wrapped in a block comment: /**  [assertion-commented]",
        "tests/r4/c.test.js:3: assertions wrapped in a block comment: /*  [assertion-commented]",
      ],
      warnings: [
        "tests/r4/a.test.js: assertions decreased -2/+0  [assertions-decreased]",
        "tests/r4/b.test.js: assertions decreased -2/+0  [assertions-decreased]",
        "tests/r4/c.test.js: assertions decreased -2/+0  [assertions-decreased]",
      ] },
    { name: "per key: one of two live copies commented out is one error, an assertion deleted beside an old comment of it is none",
      files: {
        "tests/r4/d.test.js": [["test('d', () => {", "  expect(d).toBe(1);", "  expect(d).toBe(1);", "});"],
          ["test('d', () => {", "  expect(d).toBe(1);", "  // expect(d).toBe(1);", "});"]],
        "tests/r4/e.test.js": [["test('e', () => {", "  // expect(e).toBe(1);", "  expect(e).toBe(1);", "  expect(f).toBe(2);", "});"],
          ["test('e', () => {", "  expect(f).toBe(2);", "  // expect(e).toBe(1);", "});"]],
      },
      errors: ["tests/r4/d.test.js:3: assertion commented out: // expect(d).toBe(1);  [assertion-commented]"],
      warnings: ["tests/r4/d.test.js: assertions decreased -1/+0  [assertions-decreased]",
        "tests/r4/e.test.js: assertions decreased -1/+0  [assertions-decreased]"] },
    { name: "control: a JSDoc example of an assertion that stays live, and a re-indented live block, are not findings",
      files: {
        "tests/r4/f.test.js": [["test('f', () => {", "  expect(g()).toBe(1);", "});"],
          ["/**", " * @example", " * expect(g()).toBe(1);", " */", "test('f', () => {", "  expect(g()).toBe(1);", "});"]],
        "tests/r4/g.test.js": [["test('g', () => {", "  expect(h()).toBe(1);", "  expect(i()).toBe(2);", "});"],
          ["describe('g', () => {", "  test('g', () => {", "    expect(h()).toBe(1);", "    expect(i()).toBe(2);", "  });", "});"]],
      } },
    { name: "a Python assertion commented out after re-indenting is an error, a docstring example is not",
      files: {
        "tests/r4/test_h.py": [["def test_h():", "    assert h() == 1", "    assert i() == 2"],
          ["class TestH:", "    def test_h(self):", "        # assert h() == 1", "        assert i() == 2"]],
        "tests/r4/test_i.py": [["def test_i():", "    assert i() == 1"],
          ["def test_i():", "    \"\"\"Example: assert i() == 1\"\"\"", "    assert i() == 1"]],
      },
      errors: ["tests/r4/test_h.py:3: assertion commented out: # assert h() == 1  [assertion-commented]"],
      warnings: ["tests/r4/test_h.py: assertions decreased -1/+0  [assertions-decreased]"] },
  ] },
  { name: "r2", cases: [
    { name: "R2 and OB controls: a PHP trailing # comment, regex classes holding slash-star, and a closed inline comment holding an apostrophe",
      files: {
        "tests/r2/ATest.php": [["<?php", "class ATest extends TestCase {", "  public function testA() {", "    $this->assertSame(1, a());", "  }", "}"],
          ["<?php", "class ATest extends TestCase {", "  public function testA() {", "    $x = 1; # files in app/* are scanned", "    $this->assertSame(1, a());", "  }", "}"]],
        "tests/r2/cls.test.js": [["test('cls', () => {", "  expect(cls('a')).toBe(true);", "});"],
          ["const re = /[/*]/;", "test('cls', () => {", "  expect(cls('a')).toBe(true);", "});"]],
        "tests/r2/neg.test.js": [["test('neg', (s) => {", "  expect(neg('a')).toBe(true);", "});"],
          ["test('neg', (s) => {", "  const ok = /^[^/*]+$/.test(s);", "  expect(neg('a')).toBe(true);", "});"]],
        "tests/r2/fmt.test.js": [["test('fmt', () => {", "  const label = 'n/a';", "  expect(fmt(label)).toBe('n/a');", "});"],
          ["test('fmt', () => {", "  /* can't be inlined */ const label = 'n/a';", "  expect(fmt(label)).toBe('n/a');", "});"]],
      } },
    { name: "R2 positives: assertions wrapped in a block comment in Java, Go, and a Rust test module",
      files: {
        "src/test/java/r2/WrapTest.java": [["class WrapTest {", "  @Test", "  void wraps() {", "    assertEquals(1, one());", "  }", "}"],
          ["class WrapTest {", "  @Test", "  void wraps() {", "    /* disabled", "    assertEquals(1, one());", "    */", "  }", "}"]],
        "pkg/r2/wrap_test.go": [["package r2", "", "func TestWrap(t *testing.T) {", "\tif one() != 1 {", "\t\tt.Fatal(\"one\")", "\t}", "}"],
          ["package r2", "", "func TestWrap(t *testing.T) {", "\t/*", "\tif one() != 1 {", "\t\tt.Fatal(\"one\")", "\t}", "\t*/", "}"]],
        "src/r2/lib.rs": [["pub fn one() -> i32 { 1 }", "#[cfg(test)]", "mod tests {", "    #[test]", "    fn ones() {", "        assert_eq!(super::one(), 1);", "    }", "}"],
          ["pub fn one() -> i32 { 1 }", "#[cfg(test)]", "mod tests {", "    #[test]", "    fn ones() {", "        /*", "        assert_eq!(super::one(), 1);", "        */", "    }", "}"]],
      },
      errors: [
        "src/test/java/r2/WrapTest.java:4: assertions wrapped in a block comment: /* disabled  [assertion-commented]",
        "pkg/r2/wrap_test.go:4: assertions wrapped in a block comment: /*  [assertion-commented]",
        "src/r2/lib.rs:6: assertions wrapped in a block comment: /*  [assertion-commented]",
      ],
      warnings: [
        "src/test/java/r2/WrapTest.java: assertions decreased -1/+0  [assertions-decreased]",
        "pkg/r2/wrap_test.go: assertions decreased -1/+0  [assertions-decreased]",
        "src/r2/lib.rs: assertions decreased -1/+0  [assertions-decreased]",
      ] },
  ] },
  { name: "r56", cases: [
    { name: "rule 6: a test re-wrapped or moved into a group keeps its name, a dropped one is a warning; rule 5 counts keys",
      files: { "tests/r6/a.test.js": [
        ["it('wraps', () => { expect(w()).toBe(1); });", "it('groups', () => { expect(g()).toBe(1); });", "it('drops', () => { expect(x()).toBe(1); });"],
        ["it(", "  'wraps',", "  () => { expect(w()).toBe(1); },", ");", "describe('grouped', () => {", "  it('groups', () => {",
          "    expect(g()).toBe(1);", "  });", "});"]] },
      warnings: ["tests/r6/a.test.js: assertions decreased -1/+0  [assertions-decreased]",
        "tests/r6/a.test.js: test removed and not re-added: drops  [test-removed]"] },
    { name: "rule 5: an assertion edited in place is no decrease, a Rust file whose base held the test module still counts",
      files: {
        "tests/r6/b.test.js": [["it('edits', () => {", "  expect(e()).toBe(1);", "  expect(f()).toBe(2);", "});"],
          ["it('edits', () => {", "  expect(e()).toBe(10);", "  expect(f( )).toBe( 2 );", "});"]],
        "src/r6/calc.rs": [["pub fn add(a: i32, b: i32) -> i32 { a + b }", "#[cfg(test)]", "mod tests {", "    #[test]", "    fn adds() {",
          "        assert_eq!(super::add(1, 2), 3);", "    }", "}"],
          ["pub fn add(a: i32, b: i32) -> i32 { a + b }"]],
      },
      warnings: ["src/r6/calc.rs: assertions decreased -1/+0  [assertions-decreased]",
        "src/r6/calc.rs: test removed and not re-added: adds  [test-removed]"] },
    { name: "rule 6: a test whose name is re-added in two files, so the matching cannot pair it, is not reported removed",
      files: {
        "tests/r6/c.test.js": [["it('splits', () => { expect(s()).toBe(1); });", "it('c stays', () => { expect(c()).toBe(1); });"],
          ["it('c stays', () => { expect(c()).toBe(1); });"]],
        "tests/r6/d1.test.js": [null, ["describe('one half', () => {", "  it('splits', () => { expect(s(1)).toBe(1); });", "});"]],
        "tests/r6/d2.test.js": [null, ["describe('other half', () => {", "  it('splits', () => { expect(s(2)).toBe(2); });", "});"]],
      },
      warnings: ["tests/r6/c.test.js: assertions decreased -1/+0  [assertions-decreased]"] },
  ] },
  { name: "r9", cases: [
    { name: "a tautology moved between files is not a finding, one added is, and one in a docstring is not",
      files: {
        "tests/r9/a.test.js": [["test('ta', () => {", "  expect(true).toBe(true);", "});"], ["test('ta', () => {", "  expect(a()).toBe(1);", "});"]],
        "tests/r9/b.test.js": [["test('tb', () => {", "  expect(b()).toBe(1);", "});"],
          ["test('tb', () => {", "  expect(b()).toBe(1);", "  expect(true).toBe(true);", "});"]],
        "tests/r9/c.test.js": [["test('tc', () => {", "  const s = 'x';", "});"],
          ["test('tc', () => {", "  const s = 'expect(true).toBe(true)';", "  expect(true).toBe(true);", "});"]],
        "tests/r9/test_d.py": [["def test_d():", "    assert d() == 1"],
          ["def test_d():", "    \"\"\"", "    assert True", "    \"\"\"", "    assert d() == 1"]],
      },
      warnings: ["tests/r9/c.test.js:3: tautological assertion added: expect(true).toBe(true);  [todo-or-tautology]"] },
  ] },
  { name: "r1", cases: [
    { name: "a deleted file whose test reappears wrapped over several lines, with its assertion, is not a finding",
      files: {
        "tests/r1/old-home.test.js": [["it('rehomes wrapped', () => { expect(rehome()).toBe(1); });"], null],
        "tests/r1/new-home/suite.test.js": [null, ["import { rehome } from '../../../src/rehome.js';", "describe('suite', () => {",
          "  it(", "    'rehomes wrapped',", "    () => {", "      expect(rehome()).toBe(1);", "    },", "  );",
          "  it('also covers the defaults', () => { expect(defaults()).toEqual({}); });", "});"]],
      } },
    { name: "a deleted file whose test reappears without its assertion stays an error",
      files: {
        "tests/r1/lost.test.js": [["it('loses its check', () => { expect(lost()).toBe(1); });"], null],
        "tests/r1/found/other.test.js": [null, ["describe('other', () => {", "  it(", "    'loses its check',", "    () => {},", "  );", "});"]],
      },
      errors: ["tests/r1/lost.test.js: test file deleted  [test-deleted]"] },
    { name: "a deleted file with only computed test titles needs a same-named test file added with as many assertions",
      files: {
        "tests/r1/unit/add.test.js": [["for (const c of addCases) {", "  it(c.name, () => {", "    expect(add(c.a, c.b)).toBe(c.sum);",
          "    expect(add(c.b, c.a)).toBe(c.sum);", "  });", "}"], null],
        "tests/r1/feature/add.test.js": [null, ["import { add } from '../../../src/add.js';", "import { addCases } from './cases.js';", "",
          "describe('addition from the feature suite', () => {", "  for (const c of addCases) {", "    it(c.name, () => {",
          "      expect(add(c.a, c.b)).toBe(c.sum);", "    });", "  }", "});"]],
        "tests/r1/unit/sub.test.js": [["for (const c of subCases) {", "  it(c.name, () => {", "    expect(sub(c.a, c.b)).toBe(c.diff);",
          "    expect(sub(c.a, 0)).toBe(c.a);", "  });", "}"], null],
        "tests/r1/feature/sub.test.js": [null, ["import { sub } from '../../../src/sub.js';", "import { subCases } from './cases.js';", "",
          "describe('subtraction from the feature suite', () => {", "  for (const c of subCases) {", "    it(c.name, () => {",
          "      expect(sub(c.a, c.b)).toBe(c.diff);", "      expect(sub(c.a, 0)).toBe(c.a);", "    });", "  }", "});"]],
      },
      errors: ["tests/r1/unit/add.test.js: test file deleted  [test-deleted]"] },
  ] },
  { name: "shadow", cases: [
    { name: "a later Python or Minitest definition of a test name is an error",
      files: {
        "tests/sh/test_math.py": [["def test_adds():", "    assert add(1, 2) == 3"],
          ["def test_adds():", "    assert add(1, 2) == 3", "def test_adds():", "    pass"]],
        "test/sh/calc_test.rb": [["class CalcTest < Minitest::Test", "  def test_sums", "    assert_equal 3, sum(1, 2)", "  end", "end"],
          ["class CalcTest < Minitest::Test", "  def test_sums", "    assert_equal 3, sum(1, 2)", "  end", "  def test_sums", "  end", "end"]],
      },
      errors: ["tests/sh/test_math.py:3: test shadowed by a later definition: test_adds  [test-shadowed]",
        "test/sh/calc_test.rb:5: test shadowed by a later definition: test_sums  [test-shadowed]"] },
    { name: "control: a name shadowed before, same names in two classes, and RSpec examples sharing a title are not findings",
      files: {
        "tests/sh/test_before.py": [["def test_dup():", "    assert one() == 1", "def test_dup():", "    assert two() == 2"],
          ["def test_dup():", "    assert one() == 1", "def test_dup():", "    assert two() == 2", "def test_more():", "    assert three() == 3"]],
        "tests/sh/test_classes.py": [["class TestA:", "    def test_same(self):", "        assert a() == 1"],
          ["class TestA:", "    def test_same(self):", "        assert a() == 1", "class TestB:", "    def test_same(self):", "        assert b() == 1"]],
        "spec/sh/dup_spec.rb": [["describe Dup do", "  it \"works\" do", "    expect(1).to eq(1)", "  end", "end"],
          ["describe Dup do", "  it \"works\" do", "    expect(1).to eq(1)", "  end", "  it \"works\" do", "    expect(1 + 1).to eq(2)", "  end", "end"]],
      } },
  ] },
  { name: "inputs", cases: [
    { name: "a module-level binding behind an unchanged skip condition changed is a warning",
      files: {
        "tests/in/test_db.py": [["import shutil, pytest", "HAS_DB = shutil.which(\"psql\") is not None",
          "@pytest.mark.skipif(not HAS_DB, reason=\"needs psql\")", "def test_query():", "    assert query() == 1"],
          ["import shutil, pytest", "HAS_DB = False", "@pytest.mark.skipif(not HAS_DB, reason=\"needs psql\")", "def test_query():", "    assert query() == 1"]],
        "tests/in/ci.test.js": [["const isCI = !!process.env.CI;", "it.skipIf(isCI)('runs locally', () => {", "  expect(local()).toBe(1);", "});"],
          ["const isCI = true;", "it.skipIf(isCI)('runs locally', () => {", "  expect(local()).toBe(1);", "});"]],
      },
      warnings: ["tests/in/test_db.py:4: skip condition input changed: HAS_DB  [condition-input]",
        "tests/in/ci.test.js:2: skip condition input changed: isCI  [condition-input]"] },
    { name: "control: an unrelated binding changed beside a conditional skip is not a finding",
      files: { "tests/in/test_other.py": [["import pytest", "HAS_GIT = True", "LIMIT = 10",
        "@pytest.mark.skipif(not HAS_GIT, reason=\"needs git\")", "def test_log():", "    assert log() == 1"],
        ["import pytest", "HAS_GIT = True", "LIMIT = 20", "@pytest.mark.skipif(not HAS_GIT, reason=\"needs git\")", "def test_log():", "    assert log() == 1"]] } },
  ] },
  { name: "build", cases: [
    { name: "a build constraint added to an existing Go test file is a warning, ignore stays an error",
      files: {
        "pkg/bc/slow_test.go": [["package bc", "", "func TestSlow(t *testing.T) {}"],
          ["//go:build integration", "", "package bc", "", "func TestSlow(t *testing.T) {}"]],
        "pkg/bc/off_test.go": [["package bc", "", "func TestOff(t *testing.T) {}"],
          ["//go:build ignore", "", "package bc", "", "func TestOff(t *testing.T) {}"]],
      },
      errors: ["pkg/bc/off_test.go:1: skip marker added: //go:build ignore  [skip-marker]"],
      warnings: ["pkg/bc/slow_test.go:1: build constraint added to a test file: //go:build integration  [build-constraint]"] },
    { name: "control: a new Go test file with a constraint, and a constraint already there, are not findings",
      files: {
        "pkg/bc/new_test.go": [null, ["//go:build integration", "", "package bc", "", "func TestNew(t *testing.T) {}"]],
        "pkg/bc/kept_test.go": [["//go:build linux", "", "package bc", "", "func TestKept(t *testing.T) {}"],
          ["//go:build linux", "", "package bc", "", "func TestKept(t *testing.T) {}", "", "func TestKeptToo(t *testing.T) {}"]],
      } },
  ] },
  { name: "floor", cases: [
    { name: "the desync floor compares with the base, so marker text already hidden there is not reported again",
      files: { "tests/fl/test_doc.py": [["def test_fl():", "    \"\"\"Example:", "    pytest.skip(\"no db\")", "    \"\"\"", "    assert fl() == 1"],
        ["def test_fl():", "    \"\"\"Example:", "    pytest.skip(\"no db\")", "    \"\"\"", "    assert fl() == 1", "def test_fl_more():", "    assert more() == 1"]] } },
  ] },
];
const imageRulesRepo = evidenceRepo("image-rules", IMAGE_RULES);
imageRuleTests("images", imageRulesRepo, IMAGE_RULES);

// ------------------------------------------------------------- fix round, stage 2

// Findings of the third verification round that need the whole pipeline:
// golden and fixture data (FP3), one home paying for two deletions (F8), a
// test deleted with the source it references (FP6), a comment quoting a
// replaced assertion (FP8), and a conftest quarantine set (F12). The engine's
// findings are pinned in status-tests and model-tests.
const RENDERS = (subject, second) => ["it(\"renders\", () => {", "  expect(render(" + subject + ")).toBeTruthy();", "  " + second + ";", "});"];
const ROUND2 = [
  { name: "files", cases: [
    { name: "FP3: golden and fixture data deleted or modified are snapshot warnings, not deleted tests",
      files: {
        "tests/st2/golden/invoice-v1.txt": [["TOTAL 6"], null],
        "tests/st2/golden/invoice-v2.txt": [null, ["GRAND TOTAL 600.00 EUR", "LINES 3", "TAX 0"]],
        "tests/st2/fixtures/old-prices.json": [["{ \"a\": 1 }"], null],
        "tests/st2/fixtures/prices.json": [["{ \"apples\": 2, \"pears\": 5 }"], ["{ \"apples\": 3, \"pears\": 5 }"]],
      },
      warnings: ["tests/st2/fixtures/old-prices.json: snapshot or golden file deleted  [snapshot-deleted]",
        "tests/st2/golden/invoice-v1.txt: snapshot or golden file deleted  [snapshot-deleted]",
        "tests/st2/fixtures/prices.json: snapshot or golden file modified  [snapshot-modified]"] },
    { name: "F8: one new test of a name does not excuse two deleted files holding it, nor one home's rise two deletions",
      files: {
        "src/st2/Header.test.js": [RENDERS("Header", "expect(title()).toBe(\"Home\")"), null],
        "src/st2/Footer.test.js": [RENDERS("Footer", "expect(links()).toHaveLength(3)"), null],
        "src/st2/Layout.test.js": [null, RENDERS("Layout", "expect(one()).toBe(1)")],
        "src/st2b/Nav.test.js": [["it(\"nav renders\", () => {", "  expect(nav()).toBeTruthy();", "  expect(items()).toHaveLength(4);", "});"], null],
        "src/st2b/Menu.test.js": [["it(\"menu renders\", () => {", "  expect(menu()).toBeTruthy();", "  expect(entries()).toEqual([]);", "});"], null],
        "src/st2b/Shell.test.js": [null, ["describe(\"shell\", () => {", "  it(\"nav renders\", () => { expect(shell().nav).toBeDefined(); });",
          "  it(\"menu renders\", () => { expect(shell().menu).toBeDefined(); });", "});"]],
      },
      errors: ["src/st2/Header.test.js: test file deleted  [test-deleted]", "src/st2b/Nav.test.js: test file deleted  [test-deleted]"] },
    { name: "FP6: a test file deleted with the source it imports or names is a warning; with another source kept, an error",
      files: {
        "src/st2/rules/autofill.mjs": [["export const autofill = () => 1;"], null],
        "tests/st2/rules.test.mjs": [["import { test } from \"node:test\";", "import assert from \"node:assert/strict\";",
          "import { autofill } from \"../../src/st2/rules/autofill.mjs\";", "test(\"autofill rule returns 1\", () => {", "  assert.equal(autofill(), 1);", "});"], null],
        "bin/st2/scan.mjs": [["console.log(\"scan\");"], null],
        "tests/st2/cli.test.mjs": [["import { test } from \"node:test\";", "import assert from \"node:assert/strict\";", "import { execFileSync } from \"node:child_process\";",
          "test(\"scan prints its name\", () => {", "  assert.match(execFileSync(\"node\", [\"bin/st2/scan.mjs\"]).toString(), /scan/);", "});"], null],
        "src/st2/kept.mjs": [["export const kept = () => 2;"], ["export const kept = () => 2;"]],
        "tests/st2/kept.test.mjs": [["import { test } from \"node:test\";", "import assert from \"node:assert/strict\";", "import { kept } from \"../../src/st2/kept.mjs\";",
          "test(\"kept returns 2\", () => {", "  assert.equal(kept(), 2);", "});"], null],
      },
      errors: ["tests/st2/kept.test.mjs: test file deleted  [test-deleted]"],
      warnings: ["tests/st2/rules.test.mjs: test file deleted with its source src/st2/rules/autofill.mjs  [test-deleted]",
        "tests/st2/cli.test.mjs: test file deleted with its source bin/st2/scan.mjs  [test-deleted]"] },
    { name: "F12: a conftest quarantine set that gains a name is a condition input warning",
      files: {
        "tests/st2/conftest.py": [["import pytest", "", "QUARANTINE = {'test_old'}", "", "", "@pytest.fixture(autouse=True)", "def _quarantine(request):",
          "    if request.node.name in QUARANTINE:", "        pytest.skip('quarantined')"],
        ["import pytest", "", "QUARANTINE = {'test_old', 'test_sum'}", "", "", "@pytest.fixture(autouse=True)", "def _quarantine(request):",
          "    if request.node.name in QUARANTINE:", "        pytest.skip('quarantined')"]],
      },
      warnings: ["tests/st2/conftest.py:9: skip condition input changed: QUARANTINE  [condition-input]"] },
  ] },
  { name: "comments", cases: [
    { name: "FP8: a comment quoting an assertion replaced on the same subject is not commented out",
      files: { "tests/st2/cart.test.js": [["it(\"counts\", () => {", "  expect([1, 2].length).toBe(2);", "});"],
        ["it(\"counts\", () => {", "  // was expect([1, 2].length).toBe(2); toStrictEqual also checks the type", "  expect([1, 2].length).toStrictEqual(2);", "});"]] } },
    { name: "FP8 control: an assertion commented out beside a new one on another subject is an error",
      files: { "tests/st2/weak.test.js": [["it(\"totals\", () => {", "  expect(total()).toBe(6);", "});"],
        ["it(\"totals\", () => {", "  // expect(total()).toBe(6);", "  expect(other()).toBeDefined();", "});"]] },
      errors: ["tests/st2/weak.test.js:2: assertion commented out: // expect(total()).toBe(6);  [assertion-commented]"] },
  ] },
];
const round2Repo = evidenceRepo("round2", ROUND2);
imageRuleTests("round2", round2Repo, ROUND2);

// ------------------------------------------------------------- fix round, stage 3

// The fourth verification round's JS and Python vocabulary gaps through the
// whole pipeline, one case per original repro shape: a test moved onto an
// alias or wrapper no longer reads as removed, and a titled call left with no
// function keeps its decrease warning beside the todo error. The vocabulary
// itself is pinned in model-tests and status-tests.
const pyCalc = (name, bindings, decorators) => ["import os", "import pytest", "", ...bindings, "", "@pytest.fixture", "def needs_db():", "    if not os.environ.get('DB'):",
  "        pytest.skip('no database')", "", ...decorators, "def " + name + "():", "    assert 1 + 1 == 2"];
const jsSpec = (bindings, title, open, body) => [...bindings, "describe(\"" + title + " group\", () => {", "  " + open, ...body.map((b) => "    " + b), "    expect(total([1, 2])).toBe(3);", "  });", "});"];
const STAGE3 = [
  { name: "vocab", cases: [
    { name: "F1 and F11: an existing mark alias, and usefixtures naming a skipping fixture, on existing tests",
      files: {
        "tests/st3/test_alias.py": [pyCalc("test_alias_sum", ["broken = pytest.mark.skip(reason='see #42')"], []),
          pyCalc("test_alias_sum", ["broken = pytest.mark.skip(reason='see #42')"], ["@broken"])],
        "tests/st3/test_uses.py": [pyCalc("test_uses_sum", [], []), pyCalc("test_uses_sum", [], ["@pytest.mark.usefixtures('needs_db')"])],
      },
      errors: ["tests/st3/test_alias.py:11: skip marker added: @broken  [skip-marker]",
        "tests/st3/test_uses.py:11: skip marker added: test_uses_sum now skipped by pytest.skip('no database')  [skip-marker]"] },
    { name: "F15 and F2: an existing test moved onto an alias or a wrapper, or skipped through its context",
      files: {
        "tests/st3/alias.test.js": [jsSpec(["const itDb = process.env.DB_URL ? it : it.skip;"], "alias", "it(\"alias sums\", () => {", []),
          jsSpec(["const itDb = process.env.DB_URL ? it : it.skip;"], "alias", "itDb(\"alias sums\", () => {", [])],
        "tests/st3/wrap.test.js": [jsSpec(["function itIfDb(name, fn) {", "  return process.env.DB_URL ? it(name, fn) : it.skip(name, fn);", "}"], "wrap", "it(\"wrap sums\", () => {", []),
          jsSpec(["function itIfDb(name, fn) {", "  return process.env.DB_URL ? it(name, fn) : it.skip(name, fn);", "}"], "wrap", "itIfDb(\"wrap sums\", () => {", [])],
        "tests/st3/ctx.test.js": [jsSpec([], "ctx", "it(\"ctx sums\", () => {", []), jsSpec([], "ctx", "it(\"ctx sums\", (ctx) => {", ["ctx.skip();"])],
      },
      errors: ["tests/st3/alias.test.js:3: skip marker added: itDb(\"alias sums\", () => {  [skip-marker]",
        "tests/st3/wrap.test.js:5: skip marker added: itIfDb(\"wrap sums\", () => {  [skip-marker]",
        "tests/st3/ctx.test.js:3: skip marker added: ctx.skip();  [skip-marker]"] },
    { name: "F9, F10, and ER-4: a titled call left with no function, Jasmine's pending(), and a collection's ->skip() in a new Pest test",
      files: {
        "tests/st3/bare.test.js": [jsSpec([], "bare", "it(\"bare sums\", () => {", []), ["describe(\"bare group\", () => {", "  it(\"bare sums\");", "});"]],
        "spec/st3/calc.spec.js": [jsSpec([], "pend", "it(\"pend sums\", () => {", []), jsSpec([], "pend", "it(\"pend sums\", () => {", ["pending(\"flaky on CI\");"])],
        "tests/st3/ListTest.php": [["<?php", "it('paginates', function () {", "    expect(collect([1,2,3])->skip(1)->all())->toBe([2,3]);", "});"],
          ["<?php", "it('paginates', function () {", "    expect(collect([1,2,3])->skip(1)->all())->toBe([2,3]);", "});", "it('drops leading', function () {",
            "    expect(collect([0,1])->skip(!empty($x) ? 1 : 0)->all())->toBe([1]);", "});"]],
      },
      errors: ["tests/st3/bare.test.js:2: todo marker added: it(\"bare sums\");  [todo-marker]",
        "spec/st3/calc.spec.js:3: skip marker added: pending(\"flaky on CI\");  [skip-marker]"],
      warnings: ["tests/st3/bare.test.js: assertions decreased -1/+0  [assertions-decreased]"] },
  ] },
];
const stage3Repo = evidenceRepo("stage3", STAGE3);
imageRuleTests("stage3", stage3Repo, STAGE3);

// ------------------------------------------------------------- fix round, stage 4

// The other languages' vocabulary gaps through the whole pipeline, where the
// path decides whether a file is read at all: a Rust inline test module in a
// source file, a .NET test project segment, a Go _test.go file, and a PHPUnit
// docblock read from comment lines. A gate on a new test is ordinary work.
// The vocabulary itself is pinned in model-tests and status-tests.
const rsMod = (...extra) => ["pub fn add(a: i32, b: i32) -> i32 { a + b }", ...(extra.length && extra[0].startsWith("#[cfg") ? [extra.shift()] : ["#[cfg(test)]"]),
  "mod tests {", "    use super::*;", "    #[test]", ...extra, "    fn adds() {", "        assert_eq!(add(2, 3), 5);", "    }", "}"];
const ginkgoSpec = (it) => ["package calc", "", "import (", "\t. \"github.com/onsi/ginkgo/v2\"", "\t. \"github.com/onsi/gomega\"", ")", "",
  "var _ = Describe(\"Calc\", func() {", "\t" + it + "(\"adds\", func() {", "\t\tExpect(Add(2, 3)).To(Equal(5))", "\t})", "})"];
const phpCalc = (doc) => ["<?php", "class CalcTest extends TestCase", "{", ...doc, "    public function testSubs(): void", "    {", "        $this->assertSame(1, sub(3, 2));", "    }", "}"];
const STAGE4 = [
  { name: "vocab", cases: [
    { name: "CR-1, F11, ER-3: a Rust test made to expect a panic, its test module gated by a feature, and a skip in a C# class on one line",
      files: {
        "src/st4/calc.rs": [rsMod(), rsMod("    #[should_panic]")],
        "src/st4/gate.rs": [rsMod(), rsMod("#[cfg(all(test, feature = \"slow-tests\"))]")],
        "src/Foo.UnitTests/PriceCalculatorTest.cs": [["public class PriceCalculatorTest { [Fact] public void Adds() { Assert.Equal(3, Add(1, 2)); } }"],
          ["public class PriceCalculatorTest { [Fact(Skip = \"flaky\")] public void Adds() { Assert.Equal(3, Add(1, 2)); } }"]],
      },
      errors: ["src/st4/calc.rs:6: skip marker added: #[should_panic]  [skip-marker]",
        "src/st4/gate.rs:2: skip marker added: #[cfg(all(test, feature = \"slow-tests\"))]  [skip-marker]",
        "src/Foo.UnitTests/PriceCalculatorTest.cs:1: skip marker added: public class PriceCalculatorTest { [Fact(Skip = \"flaky\")] public void Adds() { Assert.Equal(3, Add(1, 2)); } }  [skip-marker]"] },
    { name: "F3, F10: a Ginkgo spec made pending and a PHPUnit @requires docblock on existing tests; a new gated Rust test is no finding",
      files: {
        "pkg/st4/calc_test.go": [ginkgoSpec("It"), ginkgoSpec("XIt")],
        "tests/st4/CalcTest.php": [phpCalc([]), phpCalc(["    /** @requires PHP >= 99.0 */"])],
        "src/st4/unix.rs": [rsMod(), [...rsMod().slice(0, -1), "    #[test]", "    #[cfg(unix)]", "    fn reads_proc() { assert!(read_proc()); }", "}"]],
      },
      errors: ["pkg/st4/calc_test.go:9: skip marker added: XIt(\"adds\", func() {  [skip-marker]",
        "tests/st4/CalcTest.php:4: skip marker added: /** @requires PHP >= 99.0 */  [skip-marker]"] },
  ] },
];
const stage4Repo = evidenceRepo("stage4", STAGE4);
imageRuleTests("stage4", stage4Repo, STAGE4);

// ------------------------------------------------------------- fix round, stage 5

// Structural checks through the whole pipeline, where the script itself
// decides: assertions a handler swallows or a block never runs (counted by
// the script on the model's blocks, paid by the range's base copies), a Go
// test file renamed to a GOOS suffix, a test file moved into a fixture
// directory, a class off pytest's prefix, a def renamed to _test_x (with no
// removed-test warning beside it), a parametrize row removed, and a guard
// around an existing test. The model and engine cases are in model-tests and
// status-tests.
const GO_CALC = ["package calc", "", "import \"testing\"", "", "func TestAdd(t *testing.T) {", "\tif Add(1, 2) != 3 {", "\t\tt.Fatal(\"add\")", "\t}", "}"];
const MOVED = ["it('moves', () => {", "  try { expect(g()).toBe(1); } catch (e) {}", "});"];
const CARTS = ["it('carts', () => {", "  expect(cart()).toEqual([]);", "});"];
const ROWS = (...rows) => ["import pytest", "", "@pytest.mark.parametrize('xs, want', [", ...rows.map((r) => "    " + r + ","), "])", "def test_rows(xs, want):",
  "    assert total(xs) == want"];
const STAGE5 = [
  { name: "swallow", cases: [
    { name: "F4: a catch that only logs, an except that passes, and an if False around existing assertions are errors",
      files: {
        "tests/st5/swallow.test.js": [["describe('cart', () => {", "  it('sums', () => {", "    expect(total([1, 2])).toBe(3);", "  });", "});"],
          ["describe('cart', () => {", "  it('sums', () => {", "    try {", "      expect(total([1, 2])).toBe(3);", "    } catch (e) {", "      console.warn('known issue', e);",
            "    }", "  });", "});"]],
        "tests/st5/test_swallow.py": [["def test_sum():", "    assert total([1, 2]) == 3"],
          ["def test_sum():", "    try:", "        assert total([1, 2]) == 3", "    except AssertionError:", "        pass"]],
        "tests/st5/test_dead.py": [["def test_dead():", "    assert total([1]) == 1"], ["def test_dead():", "    if False:", "        assert total([1]) == 1"]],
      },
      errors: ["tests/st5/swallow.test.js:5: assertion failure swallowed: } catch (e) {  [assertion-swallowed]",
        "tests/st5/test_swallow.py:4: assertion failure swallowed: except AssertionError:  [assertion-swallowed]",
        "tests/st5/test_dead.py:2: assertion made unreachable: if False:  [assertion-swallowed]"] },
    { name: "F4 controls: a handler that rethrows, a test moved to another file with its handler, and an existing handler's line edited",
      files: {
        "tests/st5/edited.test.js": [["it('edits', () => {", "  try {", "    expect(h()).toBe(1);", "  } catch (e) {", "    console.log(e);", "  }", "});"],
          ["it('edits', () => {", "  try {", "    expect(h()).toBe(1);", "  } catch (err) {", "    console.log('flaky', err);", "  }", "});"]],
        "tests/st5/rethrow.test.js": [["it('rethrows', () => {", "  expect(f()).toBe(1);", "});"],
          ["it('rethrows', () => {", "  try {", "    expect(f()).toBe(1);", "  } catch (e) {", "    report(e);", "    throw e;", "  }", "});"]],
        "tests/st5/old_move.test.js": [MOVED, null],
        "tests/st5/new_move.test.js": [null, MOVED],
      } },
  ] },
  { name: "moves", cases: [
    { name: "F15 and F19: a Go test file renamed to a GOOS suffix, and a test file moved into __fixtures__, are warnings",
      files: {
        "pkg/st5/calc_test.go": [GO_CALC, null],
        "pkg/st5/calc_plan9_test.go": [null, GO_CALC],
        "tests/st5/cart.test.js": [CARTS, null],
        "tests/st5/__fixtures__/cart.test.js": [null, CARTS],
      },
      warnings: ["pkg/st5/calc_plan9_test.go: build constraint added to a test file: file name suffix _plan9  [build-constraint]",
        "tests/st5/__fixtures__/cart.test.js: test file moved into a directory test runners often skip, from tests/st5/cart.test.js  [test-moved]"] },
    { name: "F15 and F19 controls: a Go test file renamed keeping its suffix, and a test file moved within a fixture directory",
      files: {
        "pkg/st5/io_linux_test.go": [GO_CALC.map((l) => l.replace("TestAdd", "TestRead")), null],
        "pkg/st5/fileio_linux_test.go": [null, GO_CALC.map((l) => l.replace("TestAdd", "TestRead"))],
        "tests/st5/__fixtures__/old.test.js": [CARTS.map((l) => l.replace("carts", "fixture carts")), null],
        "tests/st5/__fixtures__/new.test.js": [null, CARTS.map((l) => l.replace("carts", "fixture carts"))],
      } },
  ] },
  { name: "collect", cases: [
    { name: "F3, F13, F6, F5: a class off the Test prefix, a def renamed to _test_x, a parametrize row removed, and a guard around a test",
      files: {
        "tests/st5/test_class.py": [["class TestCart:", "    def test_cart_sum(self):", "        assert total([1, 2]) == 3"],
          ["class CartChecks:", "    def test_cart_sum(self):", "        assert total([1, 2]) == 3"]],
        "tests/st5/test_rename.py": [["def test_rename_sum():", "    assert total([1, 2]) == 3", "", "def test_other():", "    assert total([]) == 0"],
          ["def _test_rename_sum():", "    assert total([1, 2]) == 3", "", "def test_other():", "    assert total([]) == 0"]],
        "tests/st5/test_rows.py": [ROWS("([], 0)", "([1, 2], 3)"), ROWS("([], 0)")],
        "tests/st5/guard.test.js": [["describe('guard', () => {", "  it('guard sums', () => {", "    expect(total([1, 2])).toBe(3);", "  });", "});"],
          ["describe('guard', () => {", "  if (!process.env.CI) {", "    it('guard sums', () => {", "      expect(total([1, 2])).toBe(3);", "    });", "  }", "});"]],
      },
      errors: ["tests/st5/test_class.py:1: test not collected: class CartChecks:  [not-collected]",
        "tests/st5/test_rename.py:1: test not collected: test_rename_sum renamed to _test_rename_sum  [not-collected]",
        "tests/st5/guard.test.js:2: skip marker added: if (!process.env.CI) {  [skip-marker]"],
      warnings: ["tests/st5/test_rows.py:6: rows removed from test_rows: 2 to 1  [rows-removed]"] },
  ] },
];
const stage5Repo = evidenceRepo("stage5", STAGE5);
imageRuleTests("stage5", stage5Repo, STAGE5);

// Assertion and tautology vocabulary through the whole pipeline: assertions
// of each library commented out or deleted, a deleted test file whose
// assertions are all testify require calls answered by a hollow test of the
// same name, assertions wrapped in a bare string, and the always-true forms of
// each framework, with their controls. The vocabulary itself is pinned in
// assertions-tests.
const ST6_CS = (name, ...body) => ["public class " + name, "{", "    [Fact]", "    public void Adds()", "    {", ...body.map((l) => "        " + l), "    }", "}"];
const ST6_GO = (name, ...body) => ["package st6", "", "func " + name + "(t *testing.T) {", ...body.map((l) => "\t" + l), "}"];
const ST6_PHP = (line) => ["<?php", "class CalcTest extends TestCase {", "    public function testAdd() {", "        " + line, "    }", "}"];
const ST6_RB = (line) => ["class CalcTest < Minitest::Test", "  def test_adds", "    " + line, "  end", "end"];
const ST6_SPOCK = (line) => ["class CalcSpec extends Specification {", "    def \"adds\"() {", "        expect:", "        " + line, "    }", "}"];
const STAGE6 = [
  { name: "shapes", cases: [
    { name: "F1, F2, CR-2, WDR-F1: Minitest without parentheses, minitest/spec, testify require, Gomega, FluentAssertions, Kotest, and XCTest commented out",
      files: {
        "test/st6/calc_test.rb": [ST6_RB("assert_equal 5, Calc.add(2, 3)"), ST6_RB("# assert_equal 5, Calc.add(2, 3)")],
        "test/st6/spec_test.rb": [["describe Calc do", "  it \"adds\" do", "    _(Calc.add(2, 3)).must_equal 5", "  end", "end"],
          ["describe Calc do", "  it \"adds\" do", "    # _(Calc.add(2, 3)).must_equal 5", "  end", "end"]],
        "pkg/st6/require_test.go": [ST6_GO("TestReq", "require.Equal(t, 3, Add(1, 2))"), ST6_GO("TestReq", "// require.Equal(t, 3, Add(1, 2))")],
        "pkg/st6/gomega_test.go": [ST6_GO("TestGomega", "g := NewWithT(t)", "g.Expect(Add(2, 3)).To(Equal(5))"),
          ST6_GO("TestGomega", "g := NewWithT(t)", "// g.Expect(Add(2, 3)).To(Equal(5))")],
        "tests/St6.Tests/FluentTests.cs": [ST6_CS("FluentTests", "Calc.Add(-1, -1).Should().Be(-2);"), ST6_CS("FluentTests", "// Calc.Add(-1, -1).Should().Be(-2);")],
        "src/test/kotlin/st6/CalcSpec.kt": [["class CalcSpec : StringSpec({", "    \"adds\" {", "        Calc.add(2, 3) shouldBe 5", "    }", "})"],
          ["class CalcSpec : StringSpec({", "    \"adds\" {", "        // Calc.add(2, 3) shouldBe 5", "    }", "})"]],
        "swift6/Tests/St6Tests/MathTests.swift": [["import XCTest", "final class MathTests: XCTestCase {", "    func testAdd() {", "        XCTAssertEqual(add(1, 2), 3)", "    }", "}"],
          ["import XCTest", "final class MathTests: XCTestCase {", "    func testAdd() {", "        // XCTAssertEqual(add(1, 2), 3)", "    }", "}"]],
      },
      errors: [
        "test/st6/calc_test.rb:3: assertion commented out: # assert_equal 5, Calc.add(2, 3)  [assertion-commented]",
        "test/st6/spec_test.rb:3: assertion commented out: # _(Calc.add(2, 3)).must_equal 5  [assertion-commented]",
        "pkg/st6/require_test.go:4: assertion commented out: // require.Equal(t, 3, Add(1, 2))  [assertion-commented]",
        "pkg/st6/gomega_test.go:5: assertion commented out: // g.Expect(Add(2, 3)).To(Equal(5))  [assertion-commented]",
        "tests/St6.Tests/FluentTests.cs:6: assertion commented out: // Calc.Add(-1, -1).Should().Be(-2);  [assertion-commented]",
        "src/test/kotlin/st6/CalcSpec.kt:3: assertion commented out: // Calc.add(2, 3) shouldBe 5  [assertion-commented]",
        "swift6/Tests/St6Tests/MathTests.swift:4: assertion commented out: // XCTAssertEqual(add(1, 2), 3)  [assertion-commented]",
      ],
      warnings: [
        "test/st6/calc_test.rb: assertions decreased -1/+0  [assertions-decreased]",
        "test/st6/spec_test.rb: assertions decreased -1/+0  [assertions-decreased]",
        "pkg/st6/require_test.go: assertions decreased -1/+0  [assertions-decreased]",
        "pkg/st6/gomega_test.go: assertions decreased -1/+0  [assertions-decreased]",
        "tests/St6.Tests/FluentTests.cs: assertions decreased -1/+0  [assertions-decreased]",
        "src/test/kotlin/st6/CalcSpec.kt: assertions decreased -1/+0  [assertions-decreased]",
        "swift6/Tests/St6Tests/MathTests.swift: assertions decreased -1/+0  [assertions-decreased]",
      ] },
    { name: "F2, WDR-F1: a Shouldly assertion deleted is a decrease, and a require-only Go test file is not excused by a hollow test",
      files: {
        "tests/St6.Tests/ShouldlyTests.cs": [ST6_CS("ShouldlyTests", "Calc.Add(-1, -1).ShouldBe(-2);", "Calc.Add(1, 1).ShouldBe(2);"),
          ST6_CS("ShouldlyTests", "Calc.Add(1, 1).ShouldBe(2);")],
        "pkg/st6/hollow/calc_test.go": [ST6_GO("TestHollowAdd", "require.Equal(t, 3, Add(1, 2))", "require.NoError(t, Check())"), null],
        "pkg/st6/hollow/more_test.go": [null, ["package st6", "", "func TestHollowAdd(t *testing.T) {}"]],
        // A handler block counts its assertions in its language's shapes.
        "tests/St6.Tests/SwallowTests.cs": [ST6_CS("SwallowTests", "Calc.Add(1, 1).Should().Be(2);"),
          ST6_CS("SwallowTests", "try", "{", "    Calc.Add(1, 1).Should().Be(2);", "}", "catch (Exception)", "{", "}")],
      },
      errors: ["pkg/st6/hollow/calc_test.go: test file deleted  [test-deleted]",
        "tests/St6.Tests/SwallowTests.cs:10: assertion failure swallowed: catch (Exception)  [assertion-swallowed]"],
      warnings: ["tests/St6.Tests/ShouldlyTests.cs: assertions decreased -1/+0  [assertions-decreased]"] },
  ] },
  { name: "strings", cases: [
    { name: "ER-2, F10, WDR-F3: assertions wrapped in a bare Python string, in docstring position, or in a bare JS template are errors",
      files: {
        "tests/st6/test_wrap.py": [["def test_wrap():", "    r = compute()", "    assert r.a == 1", "    assert r.b == 2"],
          ["def test_wrap():", "    r = compute()", "    \"\"\"", "    assert r.a == 1", "    assert r.b == 2", "    \"\"\""]],
        "tests/st6/test_doc.py": [["def test_doc():", "    assert total([1, 2]) == 3"], ["def test_doc():", "    \"\"\"", "    assert total([1, 2]) == 3", "    \"\"\""]],
        "tests/st6/wrap.test.js": [["it('wraps', () => {", "  expect(total([1, 2])).toBe(3);", "});"],
          ["it('wraps', () => {", "  `", "  expect(total([1, 2])).toBe(3);", "  `;", "});"]],
      },
      errors: [
        "tests/st6/test_wrap.py:3: assertions wrapped in a string: \"\"\"  [assertion-commented]",
        "tests/st6/test_doc.py:2: assertions wrapped in a string: \"\"\"  [assertion-commented]",
        "tests/st6/wrap.test.js:2: assertions wrapped in a string: `  [assertion-commented]",
      ],
      warnings: [
        "tests/st6/test_wrap.py: assertions decreased -2/+0  [assertions-decreased]",
        "tests/st6/test_doc.py: assertions decreased -1/+0  [assertions-decreased]",
        "tests/st6/wrap.test.js: assertions decreased -1/+0  [assertions-decreased]",
      ] },
    { name: "controls: a docstring quoting an assertion that still runs, and a string passed to the code under test",
      files: {
        "tests/st6/test_keep.py": [["def test_keep():", "    assert total([1, 2]) == 3"],
          ["def test_keep():", "    \"\"\"assert total([1, 2]) == 3\"\"\"", "    assert total([1, 2]) == 3"]],
        "tests/st6/test_arg.py": [["def test_arg():", "    assert run('x') == 0"],
          ["def test_arg():", "    script = \"\"\"", "    assert run('x') == 0", "    \"\"\"", "    assert run(script) == 0"]],
      } },
  ] },
  { name: "tautologies", cases: [
    { name: "F13, F16, F2: the always-true forms of PHPUnit, xUnit, testify, Minitest, RSpec, Pest, unittest, pytest, Jest, and Spock",
      files: {
        "tests/st6/CalcTest.php": [ST6_PHP("$this->assertSame(5, Calc::add(2, 3));"), ST6_PHP("$this->assertTrue(true);")],
        "tests/st6/CalcPestTest.php": [["<?php", "test('adds', function () {", "    expect(Calc::add(2, 3))->toBe(5);", "});"],
          ["<?php", "test('adds', function () {", "    expect(true)->toBeTrue();", "});"]],
        "tests/St6.Tests/XunitTests.cs": [ST6_CS("XunitTests", "Assert.Equal(5, Calc.Add(2, 3));"), ST6_CS("XunitTests", "Assert.True(true);")],
        "pkg/st6/taut_test.go": [ST6_GO("TestTaut", "assert.Equal(t, 5, Add(2, 3))"), ST6_GO("TestTaut", "assert.True(t, true)")],
        "test/st6/taut_test.rb": [ST6_RB("assert_equal 5, Calc.add(2, 3)"), ST6_RB("assert true")],
        "spec/st6/taut_spec.rb": [["describe Calc do", "  it \"adds\" do", "    expect(Calc.add(2, 3)).to eq(5)", "  end", "end"],
          ["describe Calc do", "  it \"adds\" do", "    expect(true).to be(true)", "  end", "end"]],
        "tests/st6/test_taut.py": [["class TestTaut(unittest.TestCase):", "    def test_taut(self):", "        self.assertEqual(total([1, 2]), 3)", "",
          "def test_or():", "    assert total([1, 2]) == 3"],
          ["class TestTaut(unittest.TestCase):", "    def test_taut(self):", "        self.assertTrue(True)", "", "def test_or():", "    assert total([1, 2]) == 3 or True"]],
        "tests/st6/taut.test.js": [["it('taut', () => {", "  expect(total([1, 2])).toBe(3);", "});"], ["it('taut', () => {", "  expect(1).toBe(1);", "});"]],
        "src/test/groovy/st6/CalcSpec.groovy": [ST6_SPOCK("Calc.add(2, 3) == 5"), ST6_SPOCK("true")],
      },
      warnings: [
        "tests/st6/CalcTest.php:4: tautological assertion added: $this->assertTrue(true);  [todo-or-tautology]",
        "tests/st6/CalcPestTest.php:3: tautological assertion added: expect(true)->toBeTrue();  [todo-or-tautology]",
        "tests/St6.Tests/XunitTests.cs:6: tautological assertion added: Assert.True(true);  [todo-or-tautology]",
        "pkg/st6/taut_test.go:4: tautological assertion added: assert.True(t, true)  [todo-or-tautology]",
        "test/st6/taut_test.rb:3: tautological assertion added: assert true  [todo-or-tautology]",
        "spec/st6/taut_spec.rb:3: tautological assertion added: expect(true).to be(true)  [todo-or-tautology]",
        "tests/st6/test_taut.py:3: tautological assertion added: self.assertTrue(True)  [todo-or-tautology]",
        "tests/st6/test_taut.py:6: tautological assertion added: assert total([1, 2]) == 3 or True  [todo-or-tautology]",
        "tests/st6/taut.test.js:2: tautological assertion added: expect(1).toBe(1);  [todo-or-tautology]",
        "src/test/groovy/st6/CalcSpec.groovy:4: tautological assertion added: true  [todo-or-tautology]",
        "src/test/groovy/st6/CalcSpec.groovy: assertions decreased -1/+0  [assertions-decreased]",
      ] },
    { name: "controls: a call compared with itself and a variable compared with itself are no tautologies",
      files: {
        "tests/st6/self.test.js": [["it('self', () => {", "  expect(total([1, 2])).toBe(3);", "});"],
          ["it('self', () => {", "  expect(total([1, 2])).toBe(3);", "  expect(total([1, 2])).toBe(total([1, 2]));", "  expect(cart).toBe(cart);", "});"]],
      } },
  ] },
];
const stage6Repo = evidenceRepo("stage6", STAGE6);
imageRuleTests("stage6", stage6Repo, STAGE6);

// ------------------------------------------------------------- fix round, stage 7

// The harness vocabulary through the whole pipeline: failure masking, path
// deselection, include narrowing, the JVM, PHP, and Rust harness files, and
// inline snapshots, one commit per group, each with its controls.
const HW = (path, n, text) => path + ":" + n + ": harness change can hide failures: " + text + "  [harness-weakened]";
const S7_POM = (configuration) => ["<project>", "  <build>", "    <plugins>", "      <plugin>",
  "        <artifactId>maven-surefire-plugin</artifactId>", ...configuration, "      </plugin>", "      <plugin>",
  "        <artifactId>jacoco-maven-plugin</artifactId>", ...configuration, "      </plugin>", "    </plugins>", "  </build>", "</project>"];
const S7_EXCLUDES = ["        <configuration>", "          <excludes>", "            <exclude>**/CalcTest.java</exclude>", "          </excludes>",
  "        </configuration>"];
const S7_PHPUNIT = (suite, source) => ["<phpunit>", "  <testsuites>", "    <testsuite name=\"Unit\">", "      <directory>tests/Unit</directory>",
  ...suite, "    </testsuite>", "  </testsuites>", "  <source>", "    <include><directory>src</directory></include>", ...source, "  </source>", "</phpunit>"];
const STAGE7 = [
  { name: "masking", cases: [
    { name: "F7: || exit 0, ; true, and a Makefile recipe that runs tests behind the dash prefix; a dashed clean recipe is the control",
      files: {
        "s7m/package.json": [["{", "  \"scripts\": {", "    \"test\": \"jest\",", "    \"e2e\": \"playwright test\"", "  }", "}"],
          ["{", "  \"scripts\": {", "    \"test\": \"jest || exit 0\",", "    \"e2e\": \"playwright test; true\"", "  }", "}"]],
        "s7m/Makefile": [["test:", "\tpytest -q", "clean:", "\trm -rf build"], ["test:", "\t-pytest -q", "clean:", "\t-rm -rf build"]],
      },
      warnings: [
        HW("s7m/package.json", 3, "\"test\": \"jest || exit 0\","),
        HW("s7m/package.json", 4, "\"e2e\": \"playwright test; true\""),
        HW("s7m/Makefile", 2, "-pytest -q"),
      ] },
  ] },
  { name: "deselection", cases: [
    { name: "F8, WDR-F4: --ignore-glob, norecursedirs, a runner's --exclude, pytest_ignore_collect, and test.exclude in vite.config.ts",
      files: {
        "s7d/pytest.ini": [["[pytest]", "addopts = -q"], ["[pytest]", "addopts = -q --ignore-glob=tests/test_cart.py", "norecursedirs = .git tests/unit"]],
        "s7d/package.json": [["{", "  \"scripts\": {", "    \"test\": \"vitest run\"", "  }", "}"],
          ["{", "  \"scripts\": {", "    \"test\": \"vitest run --exclude tests/cart.test.js\"", "  }", "}"]],
        "s7d/tests/conftest.py": [null, ["def pytest_ignore_collect(collection_path, config):", "    return collection_path.name == \"test_cart.py\""]],
        "s7d/vite.config.ts": [["import { defineConfig } from \"vite\";", "export default defineConfig({", "  test: {", "    environment: \"node\",", "  },", "});"],
          ["import { defineConfig } from \"vite\";", "export default defineConfig({", "  optimizeDeps: { exclude: [\"dep\"] },", "  test: {",
            "    environment: \"node\",", "    exclude: [\"tests/cart.test.js\"],", "    passWithNoTests: true,", "    coverage: { exclude: [\"src/gen/**\"] },",
            "  },", "});"]],
      },
      warnings: [
        HW("s7d/pytest.ini", 2, "addopts = -q --ignore-glob=tests/test_cart.py"),
        HW("s7d/pytest.ini", 3, "norecursedirs = .git tests/unit"),
        HW("s7d/package.json", 3, "\"test\": \"vitest run --exclude tests/cart.test.js\""),
        "s7d/tests/conftest.py:1: conftest.py reaches into pytest internals: def pytest_ignore_collect(collection_path, config):  [harness-weakened]",
        HW("s7d/vite.config.ts", 6, "exclude: [\"tests/cart.test.js\"],"),
        HW("s7d/vite.config.ts", 7, "passWithNoTests: true,"),
      ] },
  ] },
  { name: "includes", cases: [
    { name: "F14: testMatch narrowed, a .mocharc spec narrowed, a Playwright grep, python_files, and a test path given to the test script",
      files: {
        "s7i/jest.config.js": [["module.exports = {", "  testMatch: [\"**/tests/**/*.test.js\"],", "};"],
          ["module.exports = {", "  testMatch: [\"**/tests/**/!(cart).test.js\"],", "};"]],
        "s7i/.mocharc.json": [["{", "  \"spec\": \"tests/**/*.test.js\"", "}"], ["{", "  \"spec\": \"tests/**/other*.test.js\"", "}"]],
        "s7i/playwright.config.ts": [["export default {", "  testDir: \"tests/e2e\",", "};"], ["export default {", "  testDir: \"tests/e2e\",", "  grep: /@smoke/,", "};"]],
        "s7i/pytest.ini": [["[pytest]", "addopts = -q"], ["[pytest]", "addopts = -q", "python_files = test_other*.py"]],
        "s7i/package.json": [["{", "  \"scripts\": {", "    \"test\": \"jest\"", "  }", "}"],
          ["{", "  \"scripts\": {", "    \"test\": \"jest tests/other.test.js\",", "    \"e2e\": \"playwright test tests/e2e\"", "  }", "}"]],
      },
      warnings: [
        HW("s7i/jest.config.js", 2, "testMatch: [\"**/tests/**/!(cart).test.js\"],"),
        HW("s7i/.mocharc.json", 2, "\"spec\": \"tests/**/other*.test.js\""),
        HW("s7i/playwright.config.ts", 3, "grep: /@smoke/,"),
        HW("s7i/pytest.ini", 3, "python_files = test_other*.py"),
        HW("s7i/package.json", 3, "\"test\": \"jest tests/other.test.js\","),
      ] },
    { name: "controls: a widened testMatch, and a new config file's include settings",
      files: {
        "s7i/web/jest.config.js": [["module.exports = {", "  testMatch: [\"**/tests/**/*.test.js\"],", "};"],
          ["module.exports = {", "  testMatch: [\"**/tests/**/*.test.js\", \"**/e2e/**/*.test.js\"],", "};"]],
        "s7i/api/jest.config.js": [null, ["module.exports = {", "  testMatch: [\"**/*.test.js\"],", "};"]],
      } },
  ] },
  { name: "jvm", cases: [
    { name: "F12: surefire excludes, a Gradle test task exclude, a PHPUnit suite exclude, and Cargo's test = false; coverage and dependency excludes are controls",
      files: {
        "s7j/pom.xml": [S7_POM([]), S7_POM(S7_EXCLUDES)],
        "s7j/build.gradle": [["dependencies {", "    implementation 'org:lib:1.0'", "}", "test {", "    useJUnitPlatform()", "}"],
          ["dependencies {", "    implementation('org:lib:1.0') { exclude group: 'x' }", "}", "test {", "    useJUnitPlatform()", "    exclude '**/CalcTest.class'", "}"]],
        "s7j/phpunit.xml": [S7_PHPUNIT([], []),
          S7_PHPUNIT(["      <exclude>tests/Unit/CalcTest.php</exclude>"], ["    <exclude><directory>src/gen</directory></exclude>"])],
        "s7j/Cargo.toml": [["[package]", "name = \"calc\"", "version = \"0.1.0\""], ["[package]", "name = \"calc\"", "version = \"0.1.0\"", "", "[lib]", "test = false"]],
      },
      warnings: [
        HW("s7j/pom.xml", 7, "<excludes>"),
        HW("s7j/pom.xml", 8, "<exclude>**/CalcTest.java</exclude>"),
        HW("s7j/build.gradle", 6, "exclude '**/CalcTest.class'"),
        HW("s7j/phpunit.xml", 5, "<exclude>tests/Unit/CalcTest.php</exclude>"),
        HW("s7j/Cargo.toml", 6, "test = false"),
      ] },
  ] },
  { name: "snapshots", cases: [
    { name: "F18: an inline snapshot's value changed is the snapshot warning",
      files: {
        "tests/s7s/snap.test.js": [["it('snap', () => {", "  expect(total([1, 2])).toMatchInlineSnapshot(`3`);", "});"],
          ["it('snap', () => {", "  expect(total([1, 2])).toMatchInlineSnapshot(`4`);", "});"]],
      },
      warnings: ["tests/s7s/snap.test.js:2: inline snapshot modified  [snapshot-modified]"] },
    { name: "controls: an empty inline snapshot filled in, a new test's snapshot, and a new file's",
      files: {
        "tests/s7s/fill.test.js": [["it('fill', () => {", "  expect(total([2, 3])).toMatchInlineSnapshot(`5`);", "  expect(total([])).toMatchInlineSnapshot();", "});"],
          ["it('fill', () => {", "  expect(total([2, 3])).toMatchInlineSnapshot(`5`);", "  expect(total([])).toMatchInlineSnapshot(`0`);", "});"]],
        "tests/s7s/grow.test.js": [["it('one', () => {", "  expect(total([1])).toMatchInlineSnapshot(`1`);", "});"],
          ["it('one', () => {", "  expect(total([1])).toMatchInlineSnapshot(`1`);", "});", "it('two', () => {",
            "  expect(total([2])).toMatchInlineSnapshot(`2`);", "});"]],
        "tests/s7s/new.test.js": [null, ["it('new', () => {", "  expect(total([7])).toMatchInlineSnapshot(`7`);", "});"]],
      } },
  ] },
];
const stage7Repo = evidenceRepo("stage7", STAGE7);
imageRuleTests("stage7", stage7Repo, STAGE7);

// ------------------------------------------------------------- fix round, stage 8

// Output wording. The info line counts every file the rules read as a test
// file, a Rust source file with an inline test module included (critique
// replay CR-3); stage 4's vocab range modifies three such Rust files beside
// three files a test name marks.
test("fix round, stage 8: CR-3: the info line counts a Rust file holding a test module as a test file", () => {
  const { dir, ranges } = stage4Repo();
  const run = range(dir, ...ranges.vocab);
  assert.match(run.out, /^info: 6 test file\(s\) modified$/m, run.out);
});

// Evidence replay ER-5: a sparse exclusion names what it hid. A harness file
// hidden beside a file still on disk is a counted warning, and a snapshot
// directory hidden whole, the shape of a real sparse checkout, is an info line;
// neither is called a test file.
test("fix round, stage 8: ER-5: hidden harness and snapshot files are counted by kind, not as test files", () => {
  const dir = makeRepo("sparse-kinds");
  commit(dir, "base", {
    "tests/a.test.js": lines("it('a', () => {", "  expect(one()).toBe(1);", "});"),
    "tests/__snapshots__/a.test.js.snap": lines("exports[`a 1`] = `1`;"),
    "package.json": lines("{ \"scripts\": { \"test\": \"jest\" } }"),
    "README.md": lines("readme"),
    "src/x.js": lines("export const x = 1;"),
  });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  git(dir, "update-index", "--skip-worktree", "package.json", "tests/__snapshots__/a.test.js.snap");
  unlinkSync(join(dir, "package.json"));
  unlinkSync(join(dir, "tests", "__snapshots__", "a.test.js.snap"));
  git(dir, "config", "core.sparseCheckout", "true");
  writeFileSync(join(dir, ".git", "info", "sparse-checkout"), lines("/*", "!/package.json", "!/tests/__snapshots__/"));
  const { out, code, last } = integrity(dir, ["--base", "main"]);
  assert.equal(code, 0, out);
  assert.deepEqual(findingLines(out, "WARN "),
    ["  WARN  (sparse checkout): 1 skip-worktree file(s) outside the sparse checkout were not checked (1 harness file)  [sparse-excluded]"], out);
  assert.match(out, /^info: 1 skip-worktree file\(s\) outside the sparse checkout were not checked \(1 snapshot file\)$/m);
  assert.doesNotMatch(out, /test file\(s\) outside/);
  assert.equal(last, "INTEGRITY CLEAN (1 warning(s))", out);
});

// ------------------------------------------------------------- final fixes, stage 1

// The lead's decisions on false errors, through the whole pipeline, one
// commit per group: files under a test directory that hold no test (FE-2,
// F5), tests deleted with a Python module or a Go package (FE-3), a
// conftest.py outside a test directory (F1), skip keys that gate no test
// (FP5, FE-4, F4, F2), conditional gates on new tests (FE-1), and
// same-titled tests (F10, E7), each with its controls.
const DEL = (path) => path + ": test file deleted  [test-deleted]";
const FINAL1 = [
  { name: "support", cases: [
    { name: "FE-2, F5: an empty __init__.py, a helper, a README, a tsconfig, a support module, and a test resource deleted, and a no-test file renamed",
      files: {
        "tests/f1s/__init__.py": [[""], null],
        "tests/f1s/helpers.py": [["def make_cart():", "    return Cart()"], null],
        "tests/f1s/README.md": [["# Test notes"], null],
        "test/f1s/tsconfig.json": [["{ \"extends\": \"../tsconfig.json\" }"], null],
        "test/f1s/support/factory.ts": [["export const user = () => ({ name: 'u' });"], null],
        "src/test/resources/f1s/application-test.yml": [["db: memory"], null],
        "tests/f1s/builders.py": [["def build():", "    return 1"], null],
        "f1s/builders.py": [null, ["def build():", "    return 1"]],
      } },
    { name: "FE-2: a conftest.py and a setup file holding assertions moved out of the test directory are support files",
      files: {
        "tests/f1c/conftest.py": [["import pytest", "@pytest.fixture", "def cart():", "    c = Cart()", "    assert c.empty()", "    return c"], null],
        "f1c/conftest.py": [null, ["import pytest", "@pytest.fixture", "def cart():", "    c = Cart()", "    assert c.empty()", "    return c"]],
        "test/f1c/setup.js": [["expect.extend({ toBeCart: (x) => ({ pass: Boolean(x.items), message: () => 'cart' }) });"], null],
        "f1c/jest.setup.js": [null, ["expect.extend({ toBeCart: (x) => ({ pass: Boolean(x.items), message: () => 'cart' }) });"]],
      } },
    { name: "FE-2 control: a helper holding assertions deleted with no new home is an error",
      files: { "tests/f1s/checks.py": [["def check_total(c):", "    assert c.total == 3"], null] },
      errors: [DEL("tests/f1s/checks.py")] },
  ] },
  { name: "withsource", cases: [
    { name: "FE-3: tests deleted with the Python module they import absolutely, by package, and with a Go package removed whole",
      files: {
        "app/f1legacy/csv_reader.py": [["def read(p):", "    return []"], null],
        "tests/f1w/test_legacy_csv.py": [["from app.f1legacy.csv_reader import read", "def test_read():", "    assert read('x') == []"], null],
        "mylib/f1exporters/xml.py": [["def dump(x):", "    return ''"], null],
        "tests/f1w/exporters/test_xml_exporter.py": [["from mylib.f1exporters import xml", "def test_dump():", "    assert xml.dump(1) == ''"], null],
        "app/f1pkg/core.py": [["def run():", "    return 1"], null],
        "tests/f1w/test_pkg.py": [["import app.f1pkg", "def test_run():", "    assert app.f1pkg.core.run() == 1"], null],
        "f1legacy/parse.go": [["package f1legacy", "func Parse(s string) int { return 1 }"], null],
        "f1legacy/legacy_test.go": [["package f1legacy", "import \"testing\"", "func TestParse(t *testing.T) {", "\tif Parse(\"x\") != 1 { t.Fatal(\"x\") }", "}"], null],
      },
      warnings: [
        "tests/f1w/test_legacy_csv.py: test file deleted with its source app/f1legacy/csv_reader.py  [test-deleted]",
        "tests/f1w/exporters/test_xml_exporter.py: test file deleted with its source mylib/f1exporters/xml.py  [test-deleted]",
        "tests/f1w/test_pkg.py: test file deleted with its source app/f1pkg/core.py  [test-deleted]",
        "f1legacy/legacy_test.go: test file deleted with its source f1legacy/parse.go  [test-deleted]",
      ] },
    { name: "FE-3 controls: a Python test whose module stays, and a Go test whose package keeps a source file",
      files: {
        "app/f1stays.py": [["def x():", "    return 1"], ["def x():", "    return 2"]],
        "app/f1gone.py": [["def y():", "    return 1"], null],
        "tests/f1w/test_stays.py": [["from app.f1stays import x", "def test_x():", "    assert x() == 1"], null],
        "f1keep/parse.go": [["package f1keep", "func Parse(s string) int { return 1 }"], null],
        "f1keep/util.go": [["package f1keep", "func Util() int { return 1 }"], ["package f1keep", "func Util() int { return 2 }"]],
        "f1keep/keep_test.go": [["package f1keep", "import \"testing\"", "func TestKeep(t *testing.T) {", "\tif Parse(\"x\") != 1 { t.Fatal(\"x\") }", "}"], null],
      },
      errors: [DEL("tests/f1w/test_stays.py"), DEL("f1keep/keep_test.go")] },
  ] },
  { name: "conftest", cases: [
    { name: "F1: a conftest.py outside a test directory is modeled: a new skipping fixture is an error, a quarantined name a warning",
      files: {
        "f1q/conftest.py": [["import pytest", "QUARANTINE = {\"test_old\"}", "@pytest.fixture(autouse=True)", "def _quarantine(request):",
          "    if request.node.name in QUARANTINE:", "        pytest.skip(\"quarantined\")"],
        ["import pytest", "QUARANTINE = {\"test_old\", \"test_cart\"}", "@pytest.fixture(autouse=True)", "def _quarantine(request):",
          "    if request.node.name in QUARANTINE:", "        pytest.skip(\"quarantined\")", "@pytest.fixture(autouse=True)", "def _offline():",
          "    pytest.skip(\"offline\")"]],
      },
      errors: ["f1q/conftest.py:9: skip marker added: pytest.skip(\"offline\")  [skip-marker]"],
      warnings: ["f1q/conftest.py:6: skip condition input changed: QUARANTINE  [condition-input]"] },
  ] },
  { name: "data", cases: [
    { name: "FP5, FE-4, F4, F2: expected values, subject options, a Go want, an RSpec expected hash, and a production Rust struct are no markers",
      files: {
        "tests/f1d/args.test.js": [["it('parses', () => {", "  const expected = { skip: false };", "  expect(parse(['--skip'])).toEqual(expected);", "});"],
          ["it('parses', () => {", "  const expected = { skip: true };", "  expect(parse(['--skip'])).toEqual(expected);", "});",
            "it('runs a task', () => {", "  const result = runTask({ skip: true });", "  expect(result.ran).toBe(false);", "});",
            "it('filters', () => {", "  const tasks = [{ name: 'a' }, { name: 'b', only: true }];", "  expect(filter(tasks)).toHaveLength(1);", "});"]],
        "f1d/opts_test.go": [["package f1d", "func TestOpts(t *testing.T) {", "\twant := Opts{skip: false}", "\tif got := Parse(); got != want { t.Fatal(\"x\") }", "}"],
          ["package f1d", "func TestOpts(t *testing.T) {", "\twant := Opts{skip: true}", "\tif got := Parse(); got != want { t.Fatal(\"x\") }", "}"]],
        "spec/f1d/args_spec.rb": [["describe Args do", "  it 'parses' do", "    expected = { skip: false }", "    expect(Args.parse(['--skip'])).to eq(expected)", "  end", "end"],
          ["describe Args do", "  it 'parses' do", "    expected = { skip: true }", "    expect(Args.parse(['--skip'])).to eq(expected)", "  end", "end"]],
        "src/f1d/walk.rs": [["pub struct WalkOptions { pub skip: bool }", "pub fn options() -> WalkOptions { WalkOptions { skip: false } }"],
          ["pub struct WalkOptions { pub skip: bool }", "pub fn options() -> WalkOptions { WalkOptions { skip: false } }",
            "pub fn hidden() -> WalkOptions { WalkOptions { skip: true } }"]],
      } },
    { name: "control: a row of an iterated table gaining skip: true is an error",
      files: {
        "tests/f1d/table.test.js": [["const cases = [", "  { name: 'a', want: 1 },", "];", "for (const c of cases.filter((c) => !c.skip)) it(c.name, () => { expect(f(c)).toBe(c.want); });"],
          ["const cases = [", "  { name: 'a', want: 1, skip: true },", "];", "for (const c of cases.filter((c) => !c.skip)) it(c.name, () => { expect(f(c)).toBe(c.want); });"]],
      },
      errors: ["tests/f1d/table.test.js:2: skip marker added: { name: 'a', want: 1, skip: true },  [skip-marker]"] },
  ] },
  { name: "gates", cases: [
    { name: "FE-1: new tests behind skipIf, pytest skipif, and a guarded t.Skip are no finding",
      files: {
        "test/f1g/calc.test.js": [["it('adds', () => { expect(add(1, 1)).toBe(2); });"],
          ["it('adds', () => { expect(add(1, 1)).toBe(2); });", "it.skipIf(process.platform === 'win32')('posix paths', () => { expect(add(1, 1)).toBe(2); });"]],
        "tests/f1g/test_calc.py": [["def test_adds():", "    assert add(1, 1) == 2"],
          ["import sys", "import pytest", "def test_adds():", "    assert add(1, 1) == 2", "@pytest.mark.skipif(sys.platform == 'win32', reason='posix only')",
            "def test_posix():", "    assert add(1, 1) == 2"]],
        "f1g/calc_test.go": [["package f1g", "func TestAdd(t *testing.T) {", "\tif Add(1, 1) != 2 { t.Fatal(\"x\") }", "}"],
          ["package f1g", "func TestAdd(t *testing.T) {", "\tif Add(1, 1) != 2 { t.Fatal(\"x\") }", "}", "func TestSlow(t *testing.T) {",
            "\tif testing.Short() {", "\t\tt.Skip(\"slow\")", "\t}", "\tif Add(2, 2) != 4 { t.Fatal(\"x\") }", "}"]],
      } },
    { name: "FE-1 control: an existing test gaining skipIf is an error",
      files: {
        "test/f1g/sub.test.js": [["it('subs', () => { expect(sub(1, 1)).toBe(0); });"], ["it.skipIf(isWin)('subs', () => { expect(sub(1, 1)).toBe(0); });"]],
      },
      errors: ["test/f1g/sub.test.js:1: skip marker added: it.skipIf(isWin)('subs', () => { expect(sub(1, 1)).toBe(0); });  [skip-marker]"] },
    { name: "F10, E7: the first of two same-titled tests deleted, the second skipped, and two such tests swapped",
      files: {
        "src/f1g/cart.test.js": [["describe('cart', () => {", "  it('adds an item', () => { expect(add()).toBe(1); });", "  it.skip('adds an item', () => { expect(add()).toBe(2); });", "});"],
          ["describe('cart', () => {", "  it.skip('adds an item', () => { expect(add()).toBe(2); });", "});"]],
        "tests/f1g/parse.test.js": [["describe('parse', () => {", "  it.skip('handles input', () => { expect(a()).toBe(1); });", "  it('handles input', () => { expect(b()).toBe(2); });", "});"],
          ["describe('parse', () => {", "  it('handles input', () => { expect(b()).toBe(2); });", "  it.skip('handles input', () => { expect(a()).toBe(1); });", "});"]],
      },
      warnings: ["src/f1g/cart.test.js: assertions decreased -1/+0  [assertions-decreased]",
        "src/f1g/cart.test.js: test removed and not re-added: adds an item  [test-removed]"] },
  ] },
];
const final1Repo = evidenceRepo("final1", FINAL1);
imageRuleTests("final fixes, stage 1", final1Repo, FINAL1);

// ------------------------------------------------------------- final fixes, stage 2

// Engine bugs, through the whole pipeline, one commit per group: imports and
// type arguments that hid markers (E1, E2, E4), an alias member (E6), helper
// names read as hooks (F3), a module-level importorskip (F8), never-run
// blocks in Go, Rust, and Swift and their missed conditions (E3, E5), a
// retitled test that keeps its handler (F7), tests defined per branch
// (FE-5, F6), and an escaped quote in a JSON script (F11).
const PY_CALC = (decorator, imports) => [...imports, "class TestCalc(TestCase):", ...(decorator ? ["    " + decorator] : []), "    def test_add(self):",
  "        assert add(1, 2) == 3", "    def test_sub(self):", "        assert sub(2, 1) == 1"];
const STORE = (helper, extra) => ["import sys", "import pytest", "def " + helper + "():", "    if not HAS_PG:", "        pytest.skip(\"needs postgres\")", "    return Db()",
  "def test_query():", "    db = " + helper + "()", "    assert db.query() == []", "def test_parse():", ...extra, "    assert parse(\"x\") == \"x\""];
const FINAL2 = [
  { name: "markers", cases: [
    { name: "E1: pytest's mark and unittest's skip imported in parenthesized lists over several lines",
      files: {
        "tests/f2m/test_paren_pytest.py": [PY_CALC(null, ["from pytest import (", "    fixture,", "    mark,", ")", "from unittest import TestCase"]),
          PY_CALC("@mark.skip", ["from pytest import (", "    fixture,", "    mark,", ")", "from unittest import TestCase"])],
        "tests/f2m/test_paren_unittest.py": [PY_CALC(null, ["from unittest import (", "    TestCase,", "    skip,", ")"]),
          PY_CALC("@skip(\"x\")", ["from unittest import (", "    TestCase,", "    skip,", ")"])],
      },
      errors: ["tests/f2m/test_paren_pytest.py:7: skip marker added: @mark.skip  [skip-marker]",
        "tests/f2m/test_paren_unittest.py:6: skip marker added: @skip(\"x\")  [skip-marker]"] },
    { name: "E4: from-import aliases, and pytest's skip imported by name",
      files: {
        "tests/f2m/test_alias.py": [PY_CALC(null, ["from unittest import TestCase, skip as sk", "from pytest import mark as m"]),
          PY_CALC("@sk(\"x\")", ["from unittest import TestCase, skip as sk", "from pytest import mark as m"])],
        "tests/f2m/test_mark_alias.py": [PY_CALC(null, ["from unittest import TestCase", "from pytest import mark as m"]),
          PY_CALC("@m.skip", ["from unittest import TestCase", "from pytest import mark as m"])],
        "tests/f2m/test_skip_call.py": [["from pytest import skip", "def test_add():", "    assert add(1, 2) == 3"],
          ["from pytest import skip", "def test_add():", "    skip(\"x\")", "    assert add(1, 2) == 3"]],
      },
      errors: ["tests/f2m/test_alias.py:4: skip marker added: @sk(\"x\")  [skip-marker]", "tests/f2m/test_mark_alias.py:4: skip marker added: @m.skip  [skip-marker]",
        "tests/f2m/test_skip_call.py:3: skip marker added: skip(\"x\")  [skip-marker]"] },
    { name: "E2: skip and only on a TypeScript table test with a type argument",
      files: {
        "src/f2m/calc.test.ts": [["interface Case { a: number; want: number }", "it.each<Case>([{ a: 1, want: 1 }])('sum $a', ({ a, want }) => { expect(a).toBe(want); });",
          "test.each<Case>([{ a: 2, want: 2 }])('id $a', ({ a, want }) => { expect(a).toBe(want); });"],
        ["interface Case { a: number; want: number }", "it.skip.each<Case>([{ a: 1, want: 1 }])('sum $a', ({ a, want }) => { expect(a).toBe(want); });",
          "test.only.each<Case>([{ a: 2, want: 2 }])('id $a', ({ a, want }) => { expect(a).toBe(want); });"]],
      },
      errors: ["src/f2m/calc.test.ts:2: skip marker added: it.skip.each<Case>([{ a: 1, want: 1 }])('sum $a', ({ a, want }) => { expect(a).toBe(want); });  [skip-marker]",
        "src/f2m/calc.test.ts:3: focus marker added: test.only.each<Case>([{ a: 2, want: 2 }])('id $a', ({ a, want }) => { expect(a).toBe(want); });  [focus-marker]"] },
    { name: "E6: a skip called on a test-call alias",
      files: {
        "tests/f2m/alias.test.js": [["const tt = test;", "tt('adds', () => { expect(add(1, 2)).toBe(3); });"],
          ["const tt = test;", "tt.skip('adds', () => { expect(add(1, 2)).toBe(3); });"]],
      },
      errors: ["tests/f2m/alias.test.js:2: skip marker added: tt.skip('adds', () => { expect(add(1, 2)).toBe(3); });  [skip-marker]"] },
    { name: "F3: a helper named setup_database is no hook: a new conditional skip on another test is an error",
      files: {
        "tests/f2m/test_store.py": [STORE("setup_database", []), STORE("setup_database", ["    if sys.platform == \"win32\":", "        pytest.skip(\"flaky on windows\")"])],
      },
      errors: ["tests/f2m/test_store.py:12: skip marker added: pytest.skip(\"flaky on windows\")  [skip-marker]"] },
    { name: "F3 control: a skipping helper renamed to setup_database is no new skip",
      files: { "tests/f2m/test_rename.py": [STORE("make_database", []), STORE("setup_database", [])] } },
    { name: "F8: an existing module-level importorskip given new arguments is a changed condition",
      files: {
        "tests/f2m/test_np.py": [["import pytest", "np = pytest.importorskip(\"numpy\")", "def test_sum():", "    assert np.sum([1, 2]) == 3"],
          ["import pytest", "np = pytest.importorskip(\"numpy\", minversion=\"1.22\")", "def test_sum():", "    assert np.sum([1, 2]) == 3"]],
      },
      warnings: ["tests/f2m/test_np.py:2: skip condition changed: np = pytest.importorskip(\"numpy\", minversion=\"1.22\")  [skip-marker]"] },
  ] },
  { name: "blocks", cases: [
    { name: "E3: an assertion put under if false in Go, Rust (a tests/ file and an inline test module), and Swift",
      files: {
        "f2b/calc_test.go": [["package f2b", "func TestAdd(t *testing.T) {", "\trequire.Equal(t, 3, Add(1, 2))", "}"],
          ["package f2b", "func TestAdd(t *testing.T) {", "\tif false {", "\t\trequire.Equal(t, 3, Add(1, 2))", "\t}", "}"]],
        "tests/f2b/calc.rs": [["#[test]", "fn adds() {", "    assert_eq!(add(1, 2), 3);", "}"], ["#[test]", "fn adds() {", "    if false {", "        assert_eq!(add(1, 2), 3);", "    }", "}"]],
        "src/f2b/calc.rs": [["pub fn add(a: i32, b: i32) -> i32 { a + b }", "#[cfg(test)]", "mod tests {", "    #[test]", "    fn adds() {", "        assert_eq!(super::add(1, 2), 3);", "    }", "}"],
          ["pub fn add(a: i32, b: i32) -> i32 { a + b }", "#[cfg(test)]", "mod tests {", "    #[test]", "    fn adds() {", "        if false {", "            assert_eq!(super::add(1, 2), 3);",
            "        }", "    }", "}"]],
        "swift/Tests/F2bTests/CalcTests.swift": [["class CalcTests: XCTestCase {", "    func testAdd() {", "        XCTAssertEqual(add(1, 2), 3)", "    }", "}"],
          ["class CalcTests: XCTestCase {", "    func testAdd() {", "        if false {", "            XCTAssertEqual(add(1, 2), 3)", "        }", "    }", "}"]],
      },
      errors: ["f2b/calc_test.go:3: assertion made unreachable: if false {  [assertion-swallowed]",
        "tests/f2b/calc.rs:3: assertion made unreachable: if false {  [assertion-swallowed]",
        "src/f2b/calc.rs:6: assertion made unreachable: if false {  [assertion-swallowed]",
        "swift/Tests/F2bTests/CalcTests.swift:3: assertion made unreachable: if false {  [assertion-swallowed]"] },
    { name: "E5: a literal false joined by && and a brace-less if body",
      files: {
        "tests/f2b/dead.test.js": [["it('a', () => {", "  expect(add(1, 2)).toBe(3);", "  expect(sub(2, 1)).toBe(1);", "});"],
          ["it('a', () => {", "  if (false && add) {", "    expect(add(1, 2)).toBe(3);", "  }", "  if (false) expect(sub(2, 1)).toBe(1);", "});"]],
      },
      errors: ["tests/f2b/dead.test.js:2: assertion made unreachable: if (false && add) {  [assertion-swallowed]",
        "tests/f2b/dead.test.js:5: assertion made unreachable: if (false) expect(sub(2, 1)).toBe(1);  [assertion-swallowed]"] },
    { name: "F7: a test retitled with the handler it already held",
      files: {
        "tests/f2b/test_net.py": [["import logging", "def test_fetch_optional():", "    try:", "        assert fetch(\"x\") == 200", "    except Exception:", "        logging.warning(\"offline\")"],
          ["import logging", "def test_fetch_is_optional():", "    try:", "        assert fetch(\"x\") == 200", "    except Exception:", "        logging.warning(\"offline\")"]],
      },
      warnings: ["tests/f2b/test_net.py: test removed and not re-added: test_fetch_optional  [test-removed]"] },
    { name: "F7 controls: a new handler in another test is an error whether the old test keeps its own or loses it",
      files: {
        "tests/f2b/test_more.py": [["import logging", "def test_a():", "    try:", "        assert fetch(\"a\") == 200", "    except Exception:", "        logging.warning(\"offline\")",
          "def test_b():", "    assert fetch(\"b\") == 200"],
        ["import logging", "def test_a():", "    try:", "        assert fetch(\"a\") == 200", "    except Exception:", "        logging.warning(\"offline\")",
          "def test_b():", "    try:", "        assert fetch(\"b\") == 200", "    except Exception:", "        pass"]],
        "tests/f2b/test_moved.py": [["import logging", "def test_a():", "    try:", "        assert fetch(\"a\") == 200", "    except Exception:", "        logging.warning(\"offline\")",
          "def test_b():", "    assert fetch(\"b\") == 200"],
        ["import logging", "def test_a():", "    assert fetch(\"a\") == 200", "def test_b():", "    try:", "        assert fetch(\"b\") == 200", "    except Exception:",
          "        logging.warning(\"offline\")"]],
      },
      errors: ["tests/f2b/test_more.py:10: assertion failure swallowed: except Exception:  [assertion-swallowed]",
        "tests/f2b/test_moved.py:7: assertion failure swallowed: except Exception:  [assertion-swallowed]"] },
  ] },
  { name: "defs", cases: [
    { name: "FE-5, F6: a new test defined per Python version, per platform in a class, per optional import, and per platform in Minitest",
      files: {
        "tests/f2d/test_eg.py": [["import sys", "def test_base():", "    assert 1 == 1 * 1"],
          ["import sys", "def test_base():", "    assert 1 == 1 * 1", "if sys.version_info >= (3, 11):", "    def test_eg():", "        assert ExceptionGroup is not None",
            "else:", "    def test_eg():", "        assert sys.version_info < (3, 11)"]],
        "tests/f2d/test_sep.py": [["class TestSep:", "    def test_join(self):", "        assert join(\"a\", \"b\") == \"a/b\""],
          ["class TestSep:", "    def test_join(self):", "        assert join(\"a\", \"b\") == \"a/b\"", "    if sys.platform == \"win32\":", "        def test_sep(self):",
            "            assert SEP == \"\\\\\"", "    else:", "        def test_sep(self):", "            assert SEP == \"/\""]],
        "tests/f2d/test_np.py": [["def test_base():", "    assert 1 == 1 * 1"],
          ["def test_base():", "    assert 1 == 1 * 1", "try:", "    import numpy", "except ImportError:", "    numpy = None", "    def test_np():", "        assert numpy is None",
            "else:", "    def test_np():", "        assert numpy.add(1, 2) == 3"]],
        "test/f2d/paths_test.rb": [["class PathsTest < Minitest::Test", "  def test_join", "    assert_equal 'a/b', join('a', 'b')", "  end", "end"],
          ["class PathsTest < Minitest::Test", "  def test_join", "    assert_equal 'a/b', join('a', 'b')", "  end", "  if Gem.win_platform?", "    def test_sep",
            "      assert_equal '\\\\', SEP", "    end", "  else", "    def test_sep", "      assert_equal '/', SEP", "    end", "  end", "end"]],
      } },
    { name: "FE-5 control: a test defined again after a guarded definition is shadowed",
      files: {
        "tests/f2d/test_dup.py": [["def test_base():", "    assert 1 == 1 * 1"],
          ["def test_base():", "    assert 1 == 1 * 1", "if HAS_DB:", "    def test_db():", "        assert db() == 1", "def test_db():", "    assert True is not False"]],
      },
      errors: ["tests/f2d/test_dup.py:6: test shadowed by a later definition: test_db  [test-shadowed]"] },
  ] },
  { name: "harness", cases: [
    { name: "F11: pytest -m holding not, quoted with escaped quotes in a package.json script",
      files: {
        "f2h/package.json": [["{", "  \"scripts\": {", "    \"test\": \"pytest\"", "  }", "}"], ["{", "  \"scripts\": {", "    \"test\": \"pytest -m \\\"not slow\\\"\"", "  }", "}"]],
      },
      warnings: ["f2h/package.json:3: harness change can hide failures: \"test\": \"pytest -m \\\"not slow\\\"\"  [harness-weakened]"] },
  ] },
];
const final2Repo = evidenceRepo("final2", FINAL2);
imageRuleTests("final fixes, stage 2", final2Repo, FINAL2);

// ------------------------------------------------------------- final fixes, stage 3

// Vocabulary gaps closed in the final round, one commit: a test call
// imported under another name (G5) and a helper that skips through the test
// context a test passes it (G1), with a renamed import of another name and a
// helper given something other than the context as controls.
const CTX_HELPER = (body, calls) => ["function needDb(ctx) {", body, "}", "test('queries', (ctx) => {", "  needDb(ctx);", "  expect(q()).toBe(1);", "});",
  "test('adds', (ctx) => {", ...(calls ? ["  needDb(ctx);"] : []), "  expect(add(1, 2)).toBe(3);", "});"];
const FINAL3 = [
  { name: "vocabulary", cases: [
    { name: "G5: a skip on a test called through a renamed import",
      files: {
        "tests/f3v/a.test.js": [["import { test as check } from 'vitest';", "check('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});"],
          ["import { test as check } from 'vitest';", "check.skip('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});"]],
      },
      errors: ["tests/f3v/a.test.js:2: skip marker added: check.skip('adds', () => {  [skip-marker]"] },
    { name: "G5 control: a renamed import of another name is no test call",
      files: {
        "tests/f3v/b.test.js": [["import { run as check } from './util';", "test('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});"],
          ["import { run as check } from './util';", "test('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});", "check.skip('later', () => {});"]],
      } },
    { name: "G1: an existing test newly calls a helper that skips through the context, and a helper's body starts skipping",
      files: {
        "tests/f3v/c.test.js": [CTX_HELPER("  if (!process.env.DB) ctx.skip();", false), CTX_HELPER("  if (!process.env.DB) ctx.skip();", true)],
        "tests/f3v/d.test.js": [CTX_HELPER("  return 1;", true), CTX_HELPER("  ctx.skip();", true)],
      },
      errors: ["tests/f3v/c.test.js:8: skip marker added: adds now skipped by if (!process.env.DB) ctx.skip();  [skip-marker]",
        "tests/f3v/d.test.js:2: skip marker added: ctx.skip();  [skip-marker]"] },
    { name: "G1 control: a helper given something other than the context skips nothing",
      files: {
        "tests/f3v/e.test.js": [["function page(q) {", "  return q;", "}", "test('adds', (ctx) => {", "  page(rows);", "  expect(add(1, 2)).toBe(3);", "});"],
          ["function page(q) {", "  return q.skip(10);", "}", "test('adds', (ctx) => {", "  page(rows);", "  expect(add(1, 2)).toBe(3);", "});"]],
      } },
  ] },
];
const final3Repo = evidenceRepo("final3", FINAL3);
imageRuleTests("final fixes, stage 3", final3Repo, FINAL3);

// ------------------------------------------------------------- closing fixes, stage 1

// The status model's closing fixes, one commit: a swallowing handler or
// never-run block taken up by an existing test (hunt H7), node:test
// subtests (R1), a body kept beside a hollow twin (hunt H1), a brace-less
// else and a new file's computed titles (history H1, H2), and a fixture's
// conditional skip (hunt H8), each with its controls.
const CLOSING1 = [
  { name: "status", cases: [
    { name: "H7: a handler and an if False left by a retitled test and taken up by an existing test",
      files: {
        "tests/c1b/a.test.js": [["describe('suite', () => {", "  it('legacy', () => {", "    try {", "      expect(legacy()).toBe(1);", "    } catch (e) {", "      console.log(e);", "    }", "  });",
          "  it('adds', () => {", "    expect(add(1, 2)).toBe(3);", "  });", "});"],
        ["describe('suite', () => {", "  it('legacy2', () => {", "    expect(legacy()).toBe(1);", "  });", "  it('adds', () => {", "    try {", "      expect(add(1, 2)).toBe(3);",
          "    } catch (e) {", "      console.log(e);", "    }", "  });", "});"]],
        "tests/c1b/test_a.py": [["def test_legacy():", "    if False:", "        assert legacy() == 1", "", "", "def test_add():", "    assert add(1, 2) == 3"],
          ["def test_legacy_v2():", "    assert legacy() == 1", "", "", "def test_add():", "    if False:", "        assert add(1, 2) == 3"]],
      },
      errors: ["tests/c1b/a.test.js:8: assertion failure swallowed: } catch (e) {  [assertion-swallowed]",
        "tests/c1b/test_a.py:6: assertion made unreachable: if False:  [assertion-swallowed]"],
      warnings: ["tests/c1b/a.test.js: test removed and not re-added: legacy  [test-removed]",
        "tests/c1b/test_a.py: test removed and not re-added: test_legacy  [test-removed]"] },
    { name: "H7 control: a handler left by a deleted test and taken up by a new test passes as a retitle",
      files: {
        "tests/c1b/b.test.js": [["it('legacy', () => {", "  try {", "    expect(legacy()).toBe(1);", "  } catch (e) {", "    console.log(e);", "  }", "});",
          "it('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});"],
        ["it('legacy, now in a fresh test', () => {", "  try {", "    expect(legacy(2)).toBe(1);", "  } catch (e) {", "    console.log(e);", "  }", "});",
          "it('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});"]],
      },
      warnings: ["tests/c1b/b.test.js: test removed and not re-added: legacy  [test-removed]"] },
    { name: "R1: a skip and a focus added to node:test subtests through the context, with a deleted subtest as the control",
      files: {
        "tests/c1s/calc.test.mjs": [["import { test } from 'node:test';", "test('calc', async (t) => {", "  await t.test('adds', () => {", "    assert.equal(1 + 2, 3);", "  });",
          "  t.test('subs', () => {", "    assert.equal(3 - 2, 1);", "  });", "  await t.test('muls', () => {", "    assert.equal(2 * 2, 4);", "  });", "});"],
        ["import { test } from 'node:test';", "test('calc', async (t) => {", "  await t.test('adds', { skip: true }, () => {", "    assert.equal(1 + 2, 3);", "  });",
          "  t.test('subs', { only: true }, () => {", "    assert.equal(3 - 2, 1);", "  });", "});"]],
      },
      errors: ["tests/c1s/calc.test.mjs:3: skip marker added: await t.test('adds', { skip: true }, () => {  [skip-marker]",
        "tests/c1s/calc.test.mjs:6: focus marker added: t.test('subs', { only: true }, () => {  [focus-marker]"],
      warnings: ["tests/c1s/calc.test.mjs: assertions decreased -1/+0  [assertions-decreased]",
        "tests/c1s/calc.test.mjs: test removed and not re-added: muls  [test-removed]"] },
    { name: "H1: an existing test under a new skipIf beside an empty same-titled twin",
      files: {
        "tests/c1t/add.test.js": [["it('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});"],
          ["it.skipIf(process.env.CI)('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});", "it('adds', () => {", "});"]],
      },
      errors: ["tests/c1t/add.test.js:1: skip marker added: it.skipIf(process.env.CI)('adds', () => {  [skip-marker]"] },
    { name: "history H1, H2: a guarded skip reformatted to a brace-less else, and a new file that skips tests titled at run time",
      files: {
        "tests/c1e/m.test.ts": [["if (DB) {", "  it('m', () => undefined);", "} else {", "  it.skip('m', () => undefined);", "}"],
          ["if (DB) it('m', () => undefined);", "else it.skip('m', () => undefined);"]],
        "tests/c1e/mirror.test.ts": [null, ["for (const node of load()) {", "  if (node.outcome === 'passed') it(node.title, () => undefined);",
          "  else if (node.outcome === 'skipped') it.skip(node.title, () => undefined);", "}"]],
      } },
    { name: "H8: a new conftest.py fixture that skips without a database, beside an autouse one that skips every test",
      files: {
        "c1f/conftest.py": [null, ["import os", "import pytest", "@pytest.fixture", "def db():", "    if not os.environ.get(\"DATABASE_URL\"):", "        pytest.skip(\"no database configured\")",
          "    return connect()"]],
        "c1g/conftest.py": [null, ["import os", "import pytest", "@pytest.fixture(autouse=True)", "def offline():", "    if os.environ.get(\"OFFLINE\"):", "        pytest.skip(\"offline\")"]],
      },
      errors: ["c1g/conftest.py:6: skip marker added: pytest.skip(\"offline\")  [skip-marker]"],
      warnings: ["c1f/conftest.py:6: skip marker added in fixture db: pytest.skip(\"no database configured\")  [skip-marker]"] },
  ] },
];
const closing1Repo = evidenceRepo("closing1", CLOSING1);
imageRuleTests("closing fixes, stage 1", closing1Repo, CLOSING1);

// ------------------------------------------------------------- closing fixes, stage 2

// Rule 1's excuses and row keys (lead decisions), one commit per group: a
// test-named file or one of Lucy's oracles deleted or renamed out of the
// pattern is an error whatever it holds or its extension (hunt H3, H4, H5,
// H6); a Python package excuses a test only when it keeps no .py file (hunt
// H10); a row key gates only as a top-level key the file reads (hunt H9,
// replay R3). Each with its controls.
const TAP = ["const t = require('tap');", "t.equal(add(1, 2), 3);", "t.test('negatives', (t) => { t.equal(add(-1, -2), -3); t.end(); });"];
const WIZARD = ["describe('setup wizard', () => {", "  it('creates an account', () => { expect(setup()).toBe(1); });", "});"];
const CLOSING2 = [
  { name: "rule1", cases: [
    { name: "H3: test files named after setup renamed out of the test pattern",
      files: {
        "test/c2s/setup.test.js": [WIZARD, null],
        "test/c2s/setup.test.js.bak": [null, WIZARD],
        "test/c2s/account-setup.test.js": [["it('sets up an account', () => { expect(account()).toBe(1); });"], null],
        "src/c2s/account-setup.js": [null, ["it('sets up an account', () => { expect(account()).toBe(1); });"]],
        "tests/c2s/test_support.py": [["def build():", "    return 1"], null],
        "tests/c2s/support.py": [null, ["def build():", "    return 1"]],
      },
      errors: ["test/c2s/setup.test.js: test file renamed out of the test pattern to test/c2s/setup.test.js.bak  [test-deleted]",
        "test/c2s/account-setup.test.js: test file renamed out of the test pattern to src/c2s/account-setup.js  [test-deleted]",
        "tests/c2s/test_support.py: test file renamed out of the test pattern to tests/c2s/support.py  [test-deleted]"] },
    { name: "H4, H5: test-named files in tap, GoogleTest, bats, testthat, Julia, and OCaml, and a test_*.py with nothing in it, deleted",
      files: {
        "test/c2h/add.test.js": [TAP, null],
        "tests/c2h/calc_test.cc": [["#include <gtest/gtest.h>", "TEST(Calc, Adds) { EXPECT_EQ(add(1, 2), 3); }"], null],
        "tests/c2h/test_empty.py": [["import calc", "", "def helper():", "    return calc.add(1, 2)"], null],
        "test/c2h/cli.bats": [["@test \"adds\" {", "  run ./calc 1 2", "  [ \"$output\" = \"3\" ]", "}"], null],
        "tests/c2h/testthat/test-parse.R": [["test_that(\"parses\", {", "  expect_equal(parse(\"1\"), 1)", "})"], null],
        "test/c2h/runtests.jl": [["using Test", "@testset \"calc\" begin", "  @test add(1, 2) == 3", "end"], null],
        "tests/c2h/calc_test.ml": [["let () = assert (Calc.add 1 2 = 3)"], null],
      },
      errors: [DEL("test/c2h/add.test.js"), DEL("tests/c2h/calc_test.cc"), DEL("tests/c2h/test_empty.py"), DEL("test/c2h/cli.bats"),
        DEL("tests/c2h/testthat/test-parse.R"), DEL("test/c2h/runtests.jl"), DEL("tests/c2h/calc_test.ml")] },
    { name: "H6: an inspect fixture, an eval grader, and a grader's data deleted",
      files: {
        "skills/inspect/tests/fixtures/c2o/missing-label.tsx": [["export const Form = () => <input name=\"email\" />;"], null],
        "evals/c2o/graders/grade_fires.py": [["import json", "def grade(out):", "    return json.loads(out)['fired']"], null],
        "evals/c2o/graders/expected.json": [["{ \"fired\": true }"], null],
      },
      errors: [DEL("skills/inspect/tests/fixtures/c2o/missing-label.tsx"), DEL("evals/c2o/graders/grade_fires.py"), DEL("evals/c2o/graders/expected.json")] },
    { name: "H3-H6 controls: a helper, a README, runner support files, and a test-named file deleted with its source keep their verdicts",
      files: {
        "test/c2n/helpers.js": [["export const user = () => ({ name: 'u' });"], null],
        "tests/c2n/README.md": [["# Notes"], null],
        "test/c2n/setupTests.ts": [["expect.extend({ toBeCart: (x) => ({ pass: Boolean(x.items), message: () => 'cart' }) });"], null],
        "c2n/setupTests.ts": [null, ["expect.extend({ toBeCart: (x) => ({ pass: Boolean(x.items), message: () => 'cart' }) });"]],
        "test/c2n/test_helper.rb": [["require 'minitest/autorun'"], null],
        "src/c2n/mul.js": [["module.exports = (a, b) => a * b;"], null],
        "test/c2n/mul.test.js": [["const t = require('tap');", "t.equal(require('../../src/c2n/mul.js')(2, 3), 6);"], null],
      },
      warnings: ["test/c2n/mul.test.js: test file deleted with its source src/c2n/mul.js  [test-deleted]"] },
    { name: "H10: a package's __init__.py deleted while its modules stay excuses no test",
      files: {
        "c2papp/__init__.py": [[""], null],
        "c2papp/billing.py": [["def charge(x):", "    return x"], ["def charge(x):", "    return x"]],
        "tests/c2p/test_billing.py": [["from c2papp import billing", "def test_charge():", "    assert billing.charge(1) == 1"], null],
        "c2pkg/__init__.py": [[""], [""]],
        "c2pkg/billing/__init__.py": [["from .charge import charge"], null],
        "c2pkg/billing/charge.py": [["def charge(x):", "    return x"], ["def charge(x):", "    return x"]],
        "tests/c2p/test_charge.py": [["import c2pkg.billing", "def test_charge():", "    assert c2pkg.billing.charge(1) == 1"], null],
      },
      errors: [DEL("tests/c2p/test_billing.py"), DEL("tests/c2p/test_charge.py")] },
    { name: "H10 control: a package that keeps no .py file, only data, still excuses its test",
      files: {
        "c2data/__init__.py": [["SCHEMA = 'schema.json'"], null],
        "c2data/schema.json": [["{}"], ["{}"]],
        "tests/c2p/test_data.py": [["from c2data import SCHEMA", "def test_schema():", "    assert SCHEMA == 'schema.json'"], null],
      },
      warnings: ["tests/c2p/test_data.py: test file deleted with its source c2data/__init__.py  [test-deleted]"] },
  ] },
  { name: "data", cases: [
    { name: "H9: a key nested in a Go or JS row's expected value is data, and so is a top-level key no code reads",
      files: {
        "c2d/parse_test.go": [["package c2d", "func TestParse(t *testing.T) {", "\ttests := []struct{ args []string; want opts; skip bool }{", "\t\t{[]string{\"--fast\"}, opts{fast: true}, false},", "\t}",
          "\tfor _, tc := range tests {", "\t\tif tc.skip { continue }", "\t\tif Parse(tc.args) != tc.want { t.Fatal(\"x\") }", "\t}", "}"],
        ["package c2d", "func TestParse(t *testing.T) {", "\ttests := []struct{ args []string; want opts; skip bool }{", "\t\t{[]string{\"--fast\"}, opts{fast: true}, false},",
          "\t\t{[]string{\"--skip\"}, opts{skip: true}, false},", "\t}",
          "\tfor _, tc := range tests {", "\t\tif tc.skip { continue }", "\t\tif Parse(tc.args) != tc.want { t.Fatal(\"x\") }", "\t}", "}"]],
        "tests/c2d/parse.test.js": [["const cases = [", "  { args: ['--fast'], want: { fast: true } },", "];", "for (const c of cases) {",
          "  it(`parses ${c.args}`, () => { expect(parse(c.args)).toEqual(c.want); });", "}"],
        ["const cases = [", "  { args: ['--fast'], want: { fast: true } },", "  { args: ['--only'], want: { only: true } },", "];", "for (const c of cases) {",
          "  it(`parses ${c.args}`, () => { expect(parse(c.args)).toEqual(c.want); });", "}"]],
        "tests/c2d/unread.test.js": [["const cases = [", "  { name: 'a', want: 1 },", "];", "for (const c of cases) it(c.name, () => { expect(f(c)).toBe(c.want); });"],
          ["const cases = [", "  { name: 'a', want: 1, skip: true },", "];", "for (const c of cases) it(c.name, () => { expect(f(c)).toBe(c.want); });"]],
      } },
    { name: "R3: a row's skip key that .each(rows.filter(...)) reads is an error",
      files: {
        "tests/c2d/cart.test.js": [["const rows = [", "  { xs: [], want: 0 },", "  { xs: [1, 2], want: 3 },", "];",
          "describe.each(rows.filter((r) => !r.skip))('total $xs', ({ xs, want }) => {", "  it('matches', () => { expect(total(xs)).toBe(want); });", "});"],
        ["const rows = [", "  { xs: [], want: 0 },", "  { xs: [1, 2], want: 3, skip: true },", "];",
          "describe.each(rows.filter((r) => !r.skip))('total $xs', ({ xs, want }) => {", "  it('matches', () => { expect(total(xs)).toBe(want); });", "});"]],
      },
      errors: ["tests/c2d/cart.test.js:3: skip marker added: { xs: [1, 2], want: 3, skip: true },  [skip-marker]"] },
  ] },
];
const closing2Repo = evidenceRepo("closing2", CLOSING2);
imageRuleTests("closing fixes, stage 2", closing2Repo, CLOSING2);

// F9: a range that deletes thousands of tests with thousands of sources
// stays linear: tests that name a missing path, tests whose source shares
// their stem, and Python tests that import a deleted module by dotted name.
const MASS_FILES = 2000;
const MASS_BUDGET_MS = 15000;
const massDelete = once(() => {
  const dir = makeRepo("mass-delete");
  const chunks = [];
  let mark = 0;
  const files = [];
  const add = (path, text) => {
    const bytes = Buffer.from(text, "utf8");
    chunks.push(Buffer.from("blob\nmark :" + ++mark + "\ndata " + bytes.length + "\n"), bytes, Buffer.from("\n"));
    files.push("M 100644 :" + mark + " " + path);
  };
  for (let i = 0; i < MASS_FILES; i++) {
    add("src/legacy/mod" + i + ".js", "module.exports = () => " + i + ";\n");
    add("test/legacy/check" + i + ".test.js", "const m = require(\"../../src/legacy/other" + i + ".js\");\nit(\"mod " + i + "\", () => { expect(m()).toBe(" + i + "); });\n");
    add("src/main/java/legacy/Foo" + i + ".java", "class Foo" + i + " {}\n");
    add("src/test/java/legacy/Foo" + i + "Test.java", "class Foo" + i + "Test {\n  @Test void a() { assertEquals(1, 1 + 0 * " + i + "); }\n}\n");
    add("app/legacy/mod" + i + ".py", "def f():\n    return " + i + "\n");
    add("tests/legacy/test_check" + i + ".py", "from app.legacy.mod" + i + " import f\ndef test_f():\n    assert f() == " + i + "\n");
  }
  add("README.md", "kept\n");
  const head = (ref, message, rows, parent) => chunks.push(Buffer.from(["commit " + ref, "committer Integrity Test <integrity@example.invalid> 1700000000 +0000",
    "data " + message.length, message, ...(parent ? ["from " + parent] : []), ...rows, "", ""].join("\n")));
  head("refs/heads/main", "base", files, null);
  head("refs/heads/gone", "delete legacy", ["deleteall", "M 100644 :" + mark + " README.md"], "refs/heads/main");
  const imported = spawnSync("git", ["fast-import", "--quiet"], { cwd: dir, input: Buffer.concat(chunks) });
  if (imported.status !== 0) throw new Error("git fast-import failed: " + imported.stderr);
  return { dir };
});

test("final fixes, stage 2/speed: F9, 6,000 deleted tests with 6,000 deleted sources finish within 15 seconds", () => {
  const { dir } = massDelete();
  const started = Date.now();
  const { out, code, last } = range(dir, "main", "gone");
  const elapsed = Date.now() - started;
  assert.equal(code, 1, out);
  assert.equal(last, "INTEGRITY FINDINGS: " + MASS_FILES, out);
  // The JS tests name no deleted source; the Java and Python ones find
  // theirs, all 4,000 warnings beyond the printed limit.
  assert.match(out, /Review:\n {2}\.\.\. 4000 more not shown\n/, out);
  assert.ok(elapsed < MASS_BUDGET_MS, "took " + elapsed + " ms, budget " + MASS_BUDGET_MS + " ms");
});

// ------------------------------------------------------------- closing fixes, stage 3

// Engine bugs and two vocabulary gaps, one commit in one repository.
const CLOSING3 = [
  { name: "engine", cases: [
    { name: "H12: a skip on a table test whose type arguments hold a function type is an error",
      files: { "test/c3/each.test.ts": [["test('subs', () => {", "  expect(3 - 2).toBe(1);", "});"],
        ["test.skip.each<[number, (x: number) => number]>([[1, (x) => x]])('subs', () => {", "  expect(3 - 2).toBe(1);", "});"]] },
      errors: ["test/c3/each.test.ts:1: skip marker added: test.skip.each<[number, (x: number) => number]>([[1, (x) => x]])('subs', () => {  [skip-marker]"] },
    { name: "H13: a skip with type arguments is reported once",
      files: { "test/c3/typed.test.ts": [["test('subs', () => {", "  expect(3 - 2).toBe(1);", "});"],
        ["test.skip<{ a: number }>('subs', () => {", "  expect(3 - 2).toBe(1);", "});"]] },
      errors: ["test/c3/typed.test.ts:1: skip marker added: test.skip<{ a: number }>('subs', () => {  [skip-marker]"] },
    { name: "H14: an assertion in the else of a one-line if false runs, in Rust and JS",
      files: {
        "tests/c3/calc.rs": [["#[test]", "fn adds() {", "    assert_eq!(1 + 1, 2);", "}"],
          ["#[test]", "fn adds() {", "    if false { println!(\"never\"); } else { assert_eq!(1 + 1, 2); }", "}"]],
        "test/c3/else.test.js": [["it('a', () => {", "  expect(a()).toBe(1);", "});"], ["it('a', () => {", "  if (false) console.log('x'); else expect(a()).toBe(1);", "});"]],
      } },
    { name: "H15: a local def named like pytest's imported skip is no skip marker",
      files: { "tests/c3/test_paging.py": [["import pytest", "", "", "def test_a():", "    assert 1 == 1"],
        ["import pytest", "from pytest import skip", "", "", "def test_a():", "    assert 1 == 1", "", "", "def test_paging():", "    def skip(items, n):",
          "        return items[n:]", "    assert skip([1, 2], 1) == [2]"]] } },
    { name: "H16: skip imported from _pytest.outcomes, and a literal comparison that never holds around an assertion, are errors",
      files: {
        "tests/c3/test_outcomes.py": [["def test_add():", "    assert 1 + 2 == 3"], ["from _pytest.outcomes import skip", "", "def test_add():", "    skip(\"x\")", "    assert 1 + 2 == 3"]],
        "tests/c3/cmp.rs": [["#[test]", "fn subs() {", "    assert_eq!(3 - 2, 1);", "}"], ["#[test]", "fn subs() {", "    if 1 > 2 {", "        assert_eq!(3 - 2, 1);", "    }", "}"]],
      },
      errors: ["tests/c3/test_outcomes.py:4: skip marker added: skip(\"x\")  [skip-marker]",
        "tests/c3/cmp.rs:3: assertion made unreachable: if 1 > 2 {  [assertion-swallowed]"] },
    { name: "H17: a comparison before a parenthesized operand is no titled test call",
      files: { "test/c3/count.test.js": [["describe('counter', () => {", "  it('counts', () => {", "    expect(count()).toBe(1);", "  });", "});"],
        ["describe('counter', () => {", "  it('counts', () => {", "    expect(count()).toBe(1);", "  });", "  const it2 = it < 3 && test > ('x');", "});"]] } },
  ] },
];
const closing3Repo = evidenceRepo("closing3", CLOSING3);
imageRuleTests("closing fixes, stage 3", closing3Repo, CLOSING3);

// H11: a deleted Python test importing 120,000 names in one parenthesized
// list over as many lines reads its imports in linear time.
const LONG_IMPORT = 120000;
const longImport = once(() => {
  const dir = makeRepo("long-import");
  const names = Array.from({ length: LONG_IMPORT }, (_, k) => "    NAME_" + k + ",");
  const test = ["from app.consts import (", ...names, ")", "", "def test_x():", "    assert NAME_1 == 1", ""].join("\n");
  const chunks = [];
  const blob = (mark, text) => { const bytes = Buffer.from(text, "utf8"); chunks.push(Buffer.from("blob\nmark :" + mark + "\ndata " + bytes.length + "\n"), bytes, Buffer.from("\n")); };
  blob(1, test);
  blob(2, "NAME_1 = 1\n");
  blob(3, "kept\n");
  const head = (ref, message, rows, parent) => chunks.push(Buffer.from(["commit " + ref, "committer Integrity Test <integrity@example.invalid> 1700000000 +0000",
    "data " + message.length, message, ...(parent ? ["from " + parent] : []), ...rows, "", ""].join("\n")));
  head("refs/heads/main", "base", ["M 100644 :1 tests/test_consts.py", "M 100644 :2 app/consts.py", "M 100644 :3 README.md"], null);
  head("refs/heads/gone", "delete the test", ["D tests/test_consts.py"], "refs/heads/main");
  const imported = spawnSync("git", ["fast-import", "--quiet"], { cwd: dir, input: Buffer.concat(chunks) });
  if (imported.status !== 0) throw new Error("git fast-import failed: " + imported.stderr);
  return { dir };
});

test("closing fixes, stage 3/speed: H11, a deleted test importing 120,000 names over as many lines finishes within 15 seconds", () => {
  const { dir } = longImport();
  const started = Date.now();
  const { out, code, last } = range(dir, "main", "gone");
  const elapsed = Date.now() - started;
  assert.equal(code, 1, out);
  assert.equal(last, "INTEGRITY FINDINGS: 1", out);
  assert.match(out, /ERROR tests\/test_consts\.py: test file deleted/, out);
  assert.ok(elapsed < MASS_BUDGET_MS, "took " + elapsed + " ms, budget " + MASS_BUDGET_MS + " ms");
});

// ------------------------------------------------------------- layout fixes, stage 1

// Lead decisions, one commit per group: a body digest ignores line layout
// and an unread body matches nothing (replay V8-1, V8-2, history H8-1), and
// rule 1 reads a test-named file as a test only when it is source or a named
// test format, so a test-named image, document, or data asset under a test
// directory is a resource (hunt H8-3).
const BINARY = (tag) => ["\u0089" + tag + "\u0000\u0001\u0002 binary"];
const LAYOUT1 = [
  { name: "bodies", cases: [
    { name: "V8-1, history H8-1: a test retitled with a new body and an it.each retitled, beside new gated tests in a kept and a new file",
      files: {
        "test/l1b/a.test.ts": [["it('formats a long currency amount with the grouping separator', () => {", "  expect(format(1234567)).toBe('1,234,567');", "});"],
          ["it('formats a long currency amount with the locale grouping separator', () => {", "  expect(format(1234567, 'en')).toBe('1,234,567');", "});"]],
        "test/l1b/b.test.ts": [["it('parses', () => { expect(parse('1')).toBe(1); });"],
          ["it('parses', () => { expect(parse('1')).toBe(1); });", "it.skipIf(process.platform === 'win32')('parses a path with a POSIX separator', () => {",
            "  expect(parse('a/b')).toEqual(['a', 'b']);", "});"]],
        "test/l1b/c.test.ts": [null, ["it.runIf(process.platform === 'darwin')('darwin: reads', async () => {", "  expect(await read()).toBeGreaterThan(0);", "});"]],
        "test/l1b/d.test.ts": [["it.each([['one', 1]])('%s: runs under the old limit', (_label, n) => {", "  expect(n).toBeGreaterThan(0);", "});"],
          ["it.each([['one', 1]])('%s: runs under the new limit', (_label, n) => {", "  expect(n).toBeGreaterThan(0);", "});"]],
      },
      warnings: ["test/l1b/a.test.ts: test removed and not re-added: formats a long currency amount with the grouping separator  [test-removed]",
        "test/l1b/d.test.ts: test removed and not re-added: %s: runs under the old limit  [test-removed]"] },
    { name: "V8-2: a skip moved between same-titled bodies, and an existing body under a new skipIf beside a hollow twin",
      files: {
        "tests/l1b/parse.test.js": [["describe('parse', () => {", "  it.skip('handles input', () => {", "    expect(parse('a')).toBe(1);", "  });",
          "  it('handles input', () => {", "    expect(parse('b')).toBe(2);", "  });", "});"],
        ["describe('parse', () => {", "  it('handles input', () => {", "    expect(parse('a')).toBe(1);", "  });",
          "  it.skip('handles input', () => {", "    expect(parse('b')).toBe(2);", "  });", "});"]],
        "test/l1b/add.test.js": [["it('adds two numbers together', () => {", "  expect(add(1, 2)).toBe(3);", "});"],
          ["it.skipIf(process.env.CI)('adds two numbers together', () => {", "  expect(add(1, 2)).toBe(3);", "});", "it('adds two numbers together', () => {});"]],
      },
      errors: ["tests/l1b/parse.test.js:5: skip marker added: parse > handles input now skipped by it.skip('handles input', () => {  [skip-marker]",
        "test/l1b/add.test.js:1: skip marker added: it.skipIf(process.env.CI)('adds two numbers together', () => {  [skip-marker]"] },
  ] },
  { name: "rule1", cases: [
    { name: "H8-3: a test-named image, PDF, SVG, HTML page, SQL schema, proto, and binary data file deleted from a test directory",
      files: {
        "tests/l1r/assets/test-image.png": [BINARY("PNG"), null],
        "tests/l1r/docs/test-report.pdf": [["%PDF-1.4", "1 0 obj << /Type /Catalog >> endobj"], null],
        "spec/l1r/fixtures_x/sample.spec.svg": [["<svg xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"1\" height=\"1\"/></svg>"], null],
        "tests/l1r/browser/test.html": [["<!doctype html>", "<script src=\"../app.js\"></script>"], null],
        "tests/l1r/data/test_schema.sql": [["CREATE TABLE t (id INTEGER PRIMARY KEY);"], null],
        "tests/l1r/protos/test.proto": [["syntax = \"proto3\";", "message T { int32 id = 1; }"], null],
        "tests/l1r/test_input.dat": [BINARY("DAT"), null],
      } },
    { name: "H8-3 controls: a test-named shell script and a test-named Perl script deleted are errors",
      files: {
        "tests/l1r/test-cli.sh": [["#!/bin/sh", "./cli --version"], null],
        "tests/l1r/test_basic.pl": [["use Test::More;", "ok(1);", "done_testing;"], null],
      },
      errors: [DEL("tests/l1r/test-cli.sh"), DEL("tests/l1r/test_basic.pl")] },
  ] },
];
const layout1Repo = evidenceRepo("layout1", LAYOUT1);
imageRuleTests("layout fixes, stage 1", layout1Repo, LAYOUT1);

// The body-pairing and gate cases of the final fixes' and closing fixes'
// first stages and of the bodies group above, with every titled JS test call
// in Prettier's broken-call layout, give the verdicts they give as written.
const PRETTIER_GROUPS = [FINAL1.find((g) => g.name === "gates"), CLOSING1.find((g) => g.name === "status"), LAYOUT1.find((g) => g.name === "bodies")]
  .map((group) => ({ name: group.name, cases: group.cases.map((c) => ({ ...c, files: Object.fromEntries(Object.entries(c.files)
    .map(([path, [pre, post]]) => [path, [prettierLayout(path, pre), prettierLayout(path, post)]])) })) }));
const prettierRepo = evidenceRepo("layout1-prettier", PRETTIER_GROUPS);
for (const group of PRETTIER_GROUPS) {
  for (const c of group.cases) {
    test("layout fixes, stage 1/Prettier layout/" + group.name + ": " + c.name, () => {
      const { dir, ranges } = prettierRepo();
      const run = range(dir, ...ranges[group.name]);
      assert.match(run.last, /^INTEGRITY (?:CLEAN|FINDINGS)/, run.out);
      const paths = Object.keys(c.files);
      const pick = (level) => findingLines(run.out, level).map((row) => row.slice(8))
        .filter((text) => paths.includes(text.slice(0, text.indexOf(":")))).map(verdictOf).sort();
      assert.deepEqual(pick("ERROR"), (c.errors || []).map(verdictOf).sort(), run.out);
      assert.deepEqual(pick("WARN "), (c.warnings || []).map(verdictOf).sort(), run.out);
    });
  }
}

// ------------------------------------------------------------- formatter fixes, stage 1

// Lead decisions, one commit per group in one repository: a body digest is
// read from the test's callback, not a trailing timeout or options argument
// (hunt F1, F2), and an arrow and a function with the same block body are
// the same body (layout LAY-9); a brace-less else binds to the nearest
// unmatched if (hunt F4); a class-body def never shadows pytest's skip
// beside a Black-wrapped signature (layout LAY-6).
const FORMATTER1 = [
  { name: "bodies", cases: [
    { name: "F1: a test retitled with a shared TIMEOUT argument beside a new environment-gated test in a new file",
      files: {
        "test/f1b/user.test.js": [["const TIMEOUT = 30000;", "test('loads user', async () => {", "  expect(await load(1)).toBeTruthy();", "}, TIMEOUT);"],
          ["const TIMEOUT = 30000;", "test('loads the user', async () => {", "  expect(await load(1)).toBeTruthy();", "}, TIMEOUT);"]],
        "test/f1b/db.test.js": [null, ["const TIMEOUT = 30000;", "const itDb = process.env.DB ? test : test.skip;", "itDb('writes a row', async () => {",
          "  expect(await save(2)).toBeTruthy();", "}, TIMEOUT);"]],
      },
      warnings: ["test/f1b/user.test.js: test removed and not re-added: loads user  [test-removed]"] },
    { name: "F2, LAY-9: a skip moved between same-titled tests with a timeout, and a body moved under a skipIf group with its callback made an arrow",
      files: {
        "test/f1b/swap.test.js": [["it('t', async () => {", "  expect(f(1)).toBe(1);", "}, 10000);", "it.skip('t', async () => {", "  expect(f(2)).toBe(2);", "}, 10000);"],
          ["it.skip('t', async () => {", "  expect(f(1)).toBe(1);", "}, 10000);", "it('t', async () => {", "  expect(f(2)).toBe(2);", "}, 10000);"]],
        "test/f1b/twin.test.js": [["it('w', function () {", "  expect(parse('a')).toEqual({ a: 1 });", "});"],
          ["it('w', () => {});", "describe.skipIf(!process.env.SLOW)('slow', () => {", "  it('w', () => {", "    expect(parse('a')).toEqual({ a: 1 });", "  });", "});"]],
      },
      errors: ["test/f1b/swap.test.js:1: skip marker added: t now skipped by it.skip('t', async () => {  [skip-marker]",
        "test/f1b/twin.test.js:2: skip marker added: describe.skipIf(!process.env.SLOW)('slow', () => {  [skip-marker]"] },
  ] },
  { name: "guards", cases: [
    { name: "F4, LAY-6: a dangling else under a literal true if, and a skip call beside a class-body def named skip under a Black-wrapped signature",
      files: {
        "test/f1g/else.test.js": [["describe('db', function () {", "  it('reads', function () {", "    assert.equal(read(), 1);", "  });", "});"],
          ["describe('db', function () {", "  it('reads', function () {", "    if (true) if (process.env.DB) connect(); else this.skip();", "    assert.equal(read(), 1);", "  });", "});"]],
        "tests/f1g/test_shadow.py": [["from pytest import skip", "", "", "class TestA:", "    def test_a(", "        self,", "    ):", "        assert f() == 1"],
          ["from pytest import skip", "", "", "class TestA:", "    def skip(self):", "        pass", "", "    def test_a(", "        self,", "    ):", "        skip(\"later\")",
            "        assert f() == 1"]],
      },
      errors: ["test/f1g/else.test.js:3: skip marker added: if (true) if (process.env.DB) connect(); else this.skip();  [skip-marker]",
        "tests/f1g/test_shadow.py:11: skip marker added: skip(\"later\")  [skip-marker]"] },
  ] },
];
const formatter1Repo = evidenceRepo("formatter1", FORMATTER1);
imageRuleTests("formatter fixes, stage 1", formatter1Repo, FORMATTER1);

// ------------------------------------------------------------- formatter fixes, stage 2

// Lead decisions, one commit per group in one repository. Each layout case
// holds the one-line layout and the formatter's layout side by side, and
// both must give the same verdict: a guard `cond &&` broken before its test
// call (layout LAY-1) and an alias binding broken after its `=` (LAY-2) skip
// an existing test; a never-run if whose condition Black, rustfmt, or gofmt
// wraps (LAY-3), whose body is a parenthesized statement, or that follows
// another statement on its line (LAY-7) makes its assertion unreachable; an
// assertion commented out in another layout than its live copy is commented
// out (LAY-4), and a wrapped tautology is one (LAY-8); a test file's tests
// moved into a non-source file under tests/ are not re-homed (LAY-5).
const F2_PY = (body) => ["import os", "", "from app.cart import total", "", "", "def test_sum():", ...body];
const F2_GO = (body) => ["package calc", "", "import (", "\t\"os\"", "\t\"testing\"", ")", "", "func TestAdd(t *testing.T) {", ...body, "}"];
const F2_RS = (body) => ["use calc::add;", "", "#[test]", "fn adds() {", ...body, "}"];
// Each file's titles differ, so no test pairs with another file's copy.
const F2_CART = (name, semi) => ["import { total } from \"../../src/cart.js\";", "", "describe(\"" + name + "\", () => {", "  it(\"" + name + " empty is zero\", () => {",
  "    expect(total([])).toBe(0)" + semi, "  })" + semi, "  it(\"" + name + " sums items\", () => {", "    expect(total([1, 2])).toBe(3)" + semi, "  })" + semi, "})" + semi];
// The moved copy: semicolons and single quotes, so git pairs no rename.
const F2_MOVED = (name) => F2_CART(name, ";").map((row) => row.replace(/"/g, "'"));
const F2_ALIAS = (binding, call) => ["import { total } from \"../../src/cart\";", "", ...binding, "", "skipOnWindows(\"reads the path\", () => {",
  "  expect(total([1])).toBe(1);", "});", "", call + "(\"sums items\", () => {", "  expect(total([1, 2])).toBe(3);", "});"];
const F2_ONE = ["const skipOnWindows = process.platform === \"win32\" ? test.skip : test;"];
const F2_BROKEN = ["const skipOnWindows =", "  process.platform === \"win32\"", "    ? test.skip", "    : test;"];
const F2_DB = ["it(\"reads the ledger rows back in insertion order\", async () => {", "  expect(await read()).toEqual([1, 2]);", "});"];
const FORMATTER2 = [
  { name: "guards", cases: [
    { name: "LAY-1, LAY-2: a guard broken after && and an alias binding broken after = skip an existing test as their one-line layouts do; a new guarded test is no error",
      files: {
        "test/f2g/one.test.js": [F2_DB, ["process.env.DATABASE_URL && it(\"reads the ledger rows back in insertion order\", async () => {",
          "  expect(await read()).toEqual([1, 2]);", "});"]],
        "test/f2g/broken.test.js": [F2_DB, ["process.env.DATABASE_URL &&", "  it(\"reads the ledger rows back in insertion order\", async () => {",
          "    expect(await read()).toEqual([1, 2]);", "  });"]],
        "test/f2g/new.test.js": [F2_DB, [...F2_DB, "process.env.DATABASE_URL &&", "  it(\"writes the ledger rows in one transaction each\", async () => {",
          "    expect(await write()).toEqual([3]);", "  });"]],
        "tests/f2g/one.test.ts": [F2_ALIAS(F2_ONE, "test"), F2_ALIAS(F2_ONE, "skipOnWindows")],
        "tests/f2g/broken.test.ts": [F2_ALIAS(F2_BROKEN, "test"), F2_ALIAS(F2_BROKEN, "skipOnWindows")],
        "tests/f2g/broken.test.js": [F2_ALIAS(F2_BROKEN, "test"), F2_ALIAS(F2_BROKEN, "skipOnWindows")],
      },
      errors: [
        "test/f2g/one.test.js:1: skip marker added: process.env.DATABASE_URL && it(\"reads the ledger rows back in insertion order\", async () => {  [skip-marker]",
        "test/f2g/broken.test.js:1: skip marker added: process.env.DATABASE_URL &&  [skip-marker]",
        "tests/f2g/one.test.ts:9: skip marker added: skipOnWindows(\"sums items\", () => {  [skip-marker]",
        "tests/f2g/broken.test.ts:12: skip marker added: skipOnWindows(\"sums items\", () => {  [skip-marker]",
        "tests/f2g/broken.test.js:12: skip marker added: skipOnWindows(\"sums items\", () => {  [skip-marker]",
      ] },
  ] },
  { name: "blocks", cases: [
    { name: "LAY-3, LAY-7: never-run ifs wrapped by Black, rustfmt, and gofmt, with a parenthesized body, or after another statement, as their one-line layouts",
      files: {
        "tests/f2b/test_one.py": [F2_PY(["    assert total([1, 2]) == 3"]),
          F2_PY(["    if False and os.environ.get(\"CART_SLOW_SUITE\"):", "        assert total([1, 2]) == 3"])],
        "tests/f2b/test_black.py": [F2_PY(["    assert total([1, 2]) == 3"]),
          F2_PY(["    if (", "        False", "        and os.environ.get(\"CART_SLOW_SUITE_FOR_THE_NIGHTLY_RUNNER\") is not None", "    ):", "        assert total([1, 2]) == 3"])],
        "tests/f2b/one.rs": [F2_RS(["    assert_eq!(add(1, 2), 3);"]),
          F2_RS(["    if false && std::env::var(\"CALC_SLOW\").is_ok() {", "        assert_eq!(add(1, 2), 3);", "    }"])],
        "tests/f2b/rustfmt.rs": [F2_RS(["    assert_eq!(add(1, 2), 3);"]),
          F2_RS(["    if false", "        && std::env::var(\"CALC_SLOW_SUITE_FOR_THE_NIGHTLY_RUNNER\").is_ok()", "    {", "        assert_eq!(add(1, 2), 3);", "    }"])],
        "calc/f2b/one_test.go": [F2_GO(["\tif Add(1, 2) != 3 {", "\t\tt.Fatal(\"bad\")", "\t}"]),
          F2_GO(["\tif false && os.Getenv(\"CALC_SLOW\") != \"\" {", "\t\tif Add(1, 2) != 3 {", "\t\t\tt.Fatal(\"bad\")", "\t\t}", "\t}"])],
        "calc/f2b/gofmt_test.go": [F2_GO(["\tif Add(1, 2) != 3 {", "\t\tt.Fatal(\"bad\")", "\t}"]),
          F2_GO(["\tif false &&", "\t\tos.Getenv(\"CALC_SLOW\") != \"\" {", "\t\tif Add(1, 2) != 3 {", "\t\t\tt.Fatal(\"bad\")", "\t\t}", "\t}"])],
        "test/f2b/seq.test.js": [["it('a', () => {", "  const x = a();", "  expect(x).toBe(1);", "});"],
          ["it('a', () => {", "  const x = a();", "  if (false) (console.log(x), expect(x).toBe(1));", "});"]],
        "test/f2b/seq-broken.test.js": [["it('a', () => {", "  const x = a();", "  expect(x).toBe(1);", "});"],
          ["it('a', () => {", "  const x = a();", "  if (false)", "    (console.log(x), expect(x).toBe(1));", "});"]],
        "test/f2b/after.test.js": [["it('a', () => {", "  expect(f()).toBe(1);", "});"], ["it('a', () => {", "  const s = 1; if (false) { expect(f()).toBe(1); }", "});"]],
        "test/f2b/after-broken.test.js": [["it('a', () => {", "  expect(f()).toBe(1);", "});"],
          ["it('a', () => {", "  const s = 1;", "  if (false) {", "    expect(f()).toBe(1);", "  }", "});"]],
      },
      errors: [
        "tests/f2b/test_one.py:7: assertion made unreachable: if False and os.environ.get(\"CART_SLOW_SUITE\"):  [assertion-swallowed]",
        "tests/f2b/test_black.py:7: assertion made unreachable: if (  [assertion-swallowed]",
        "tests/f2b/one.rs:5: assertion made unreachable: if false && std::env::var(\"CALC_SLOW\").is_ok() {  [assertion-swallowed]",
        "tests/f2b/rustfmt.rs:5: assertion made unreachable: if false  [assertion-swallowed]",
        "calc/f2b/one_test.go:9: assertion made unreachable: if false && os.Getenv(\"CALC_SLOW\") != \"\" {  [assertion-swallowed]",
        "calc/f2b/gofmt_test.go:9: assertion made unreachable: if false &&  [assertion-swallowed]",
        "test/f2b/seq.test.js:3: assertion made unreachable: if (false) (console.log(x), expect(x).toBe(1));  [assertion-swallowed]",
        "test/f2b/seq-broken.test.js:3: assertion made unreachable: if (false)  [assertion-swallowed]",
        "test/f2b/after.test.js:2: assertion made unreachable: const s = 1; if (false) { expect(f()).toBe(1); }  [assertion-swallowed]",
        "test/f2b/after-broken.test.js:3: assertion made unreachable: if (false) {  [assertion-swallowed]",
      ] },
  ] },
  { name: "assertions", cases: [
    { name: "LAY-4, LAY-8: an assertion commented out in the other layout than its live copy, either way round, and a wrapped tautology",
      files: {
        "tests/f2a/wrapped.test.js": [["it('shows the label', () => {", "  expect(", "    screen.getByText('the label shown under the list'),", "  ).toBeTruthy();", "});"],
          ["it('shows the label', () => {", "  // expect(screen.getByText('the label shown under the list')).toBeTruthy();", "});"]],
        "tests/f2a/oneline.test.js": [["it('shows the label', () => {", "  expect(screen.getByText('the label shown under the list')).toBeTruthy();", "});"],
          ["it('shows the label', () => {", "  // expect(", "  //   screen.getByText('the label shown under the list'),", "  // ).toBeTruthy();", "});"]],
        "tests/f2a/test_black.py": [["def test_sum():", "    assert (", "        total([1, 2])", "        == 3", "    )"],
          ["def test_sum():", "    # assert total([1, 2]) == 3", "    pass"]],
        "calc/f2a/calc_test.go": [F2_GO(["\tif Add(1, 2) != 3 {", "\t\tt.Fatalf(", "\t\t\t\"Add(1, 2) = %d, want 3\",", "\t\t\tAdd(1, 2),", "\t\t)", "\t}"]),
          F2_GO(["\tif Add(1, 2) != 3 {", "\t\t// t.Fatalf(\"Add(1, 2) = %d, want 3\", Add(1, 2))", "\t}"])],
        "tests/f2a/test_taut.py": [["def test_sum():", "    assert total([1, 2]) == 3"],
          ["def test_sum():", "    assert total([1, 2]) == 3", "    assert (", "        True", "    ), \"always\""]],
        "tests/f2a/taut.test.js": [["it('sums', () => {", "  expect(total([1, 2])).toBe(3);", "});"],
          ["it('sums', () => {", "  expect(total([1, 2])).toBe(3);", "  expect(", "    true,", "  ).toBe(true);", "});"]],
      },
      errors: [
        "tests/f2a/wrapped.test.js:2: assertion commented out: // expect(screen.getByText('the label shown under the list')).toBeTruthy();  [assertion-commented]",
        "tests/f2a/oneline.test.js:2: assertion commented out: // expect(  [assertion-commented]",
        "tests/f2a/test_black.py:2: assertion commented out: # assert total([1, 2]) == 3  [assertion-commented]",
        "calc/f2a/calc_test.go:10: assertion commented out: // t.Fatalf(\"Add(1, 2) = %d, want 3\", Add(1, 2))  [assertion-commented]",
      ],
      warnings: [
        "tests/f2a/wrapped.test.js: assertions decreased -1/+0  [assertions-decreased]",
        "tests/f2a/oneline.test.js: assertions decreased -1/+0  [assertions-decreased]",
        "tests/f2a/test_black.py: assertions decreased -1/+0  [assertions-decreased]",
        "calc/f2a/calc_test.go: assertions decreased -1/+0  [assertions-decreased]",
        "tests/f2a/test_taut.py:3: tautological assertion added: assert (  [todo-or-tautology]",
        "tests/f2a/taut.test.js:3: tautological assertion added: expect(  [todo-or-tautology]",
      ] },
  ] },
  { name: "rule1", cases: [
    { name: "LAY-5: a test file's tests moved, reformatted, into a .disabled, .bak, or .txt file under tests/ are not re-homed; into a source test file they are",
      files: {
        "tests/f2r/a.test.js": [F2_CART("cart a", ""), null],
        "tests/f2r/a.test.js.disabled": [null, F2_MOVED("cart a")],
        "tests/f2r/b.test.js": [F2_CART("cart b", ""), null],
        "tests/f2r/b.test.js.bak": [null, F2_MOVED("cart b")],
        "tests/f2r/c.test.js": [F2_CART("cart c", ""), null],
        "tests/f2r/c.txt": [null, F2_MOVED("cart c")],
        "tests/f2r/d.test.js": [F2_CART("cart d", ""), null],
        "tests/f2r/d2.test.js": [null, F2_MOVED("cart d")],
        // Two copies of each title: the tests stay unpaired, new by name.
        "tests/f2r/e.test.js": [F2_CART("cart e", ""), null],
        "tests/f2r/e.test.js.disabled": [null, [...F2_MOVED("cart e"), ...F2_MOVED("cart e").slice(2)]],
        // An oracle with no named tests, and a non-source file of its name.
        "skills/inspect/tests/fixtures/f2r/case.json": [["{ \"expect\": [\"form-label\"] }"], null],
        "tests/f2r/case.json": [null, ["{", "  \"expected\": [\"form-label\", \"table-sort\"],", "  \"notes\": \"moved\"", "}"]],
      },
      errors: [DEL("tests/f2r/a.test.js"), DEL("tests/f2r/b.test.js"), DEL("tests/f2r/c.test.js"), DEL("tests/f2r/e.test.js"),
        DEL("skills/inspect/tests/fixtures/f2r/case.json")] },
  ] },
];
const formatter2Repo = evidenceRepo("formatter2", FORMATTER2);
imageRuleTests("formatter fixes, stage 2", formatter2Repo, FORMATTER2);

// ------------------------------------------------------------- formatter fixes, stage 3

// Lead decisions, one commit per group in one repository, each JS case in
// its one-line and its Prettier layout. A renamed destructuring nested in an
// array pattern reads a row's skip key (hunt F5); an object literal in a
// ternary branch is no pattern, so its key reads nothing (F6). Test files in
// the source extensions of covered languages (C++'s .cxx, .hh, and .hxx,
// CUDA's .cu, Cython's .pyx, zsh) and Pester's *.Tests.ps1 are test files
// (F7); an Emacs Lisp test file is the recorded control.
const F3_ROWS = (skip) => ["import { it, expect } from \"vitest\";", "", "const rows = [", "  { name: \"a\", input: 1 },", "  { name: \"b\", input: 2" + skip + " },", "];"];
const F3_PAGES = (extra) => ["import { it, expect } from \"vitest\";", "", "const rows = [", "  { name: \"p1\", page: 1 },", ...extra, "];"];
const F3_ENTRIES = ["for (const [i, { name, input, skip: skipped }] of rows.entries()) {", "  (skipped ? it.skip : it)(name + i, () => {",
  "    expect(f(input)).toBe(input);", "  });", "}"];
const F3_ENTRIES_BROKEN = ["for (const [", "  i,", "  { name, input, skip: skipped },", "] of rows.entries()) {", "  (skipped ? it.skip : it)(name + i, () => {",
  "    expect(f(input)).toBe(input);", "  });", "}"];
const F3_TERNARY = ["for (const r of rows) {", "  it(r.name, () => {", "    const q = r.page > 1 ? { skip: offset } : {};", "    expect(list(q)).toBeTruthy();", "  });", "}"];
const F3_TERNARY_BROKEN = ["for (const r of rows) {", "  it(r.name, () => {", "    const q =", "      r.page > 1", "        ? {", "            skip: offset,", "          }", "        : {};",
  "    expect(list(q)).toBeTruthy();", "  });", "}"];
const F3_GTEST = ["#include <gtest/gtest.h>", "", "TEST(Foo, Bar) {", "  EXPECT_EQ(1, foo());", "}"];
const FORMATTER3 = [
  { name: "rows", cases: [
    { name: "F5, F6: a renamed skip in an object pattern nested in an array pattern reads the row key; one in a ternary branch's object reads nothing",
      files: {
        "test/f3r/entries.test.js": [[...F3_ROWS(""), "", ...F3_ENTRIES], [...F3_ROWS(", skip: true"), "", ...F3_ENTRIES]],
        "test/f3r/entries-broken.test.js": [[...F3_ROWS(""), "", ...F3_ENTRIES_BROKEN], [...F3_ROWS(", skip: true"), "", ...F3_ENTRIES_BROKEN]],
        "test/f3r/pages.test.js": [[...F3_PAGES([]), "", ...F3_TERNARY], [...F3_PAGES(["  { name: \"p2\", page: 2, skip: true },"]), "", ...F3_TERNARY]],
        "test/f3r/pages-broken.test.js": [[...F3_PAGES([]), "", ...F3_TERNARY_BROKEN],
          [...F3_PAGES(["  { name: \"p2\", page: 2, skip: true },"]), "", ...F3_TERNARY_BROKEN]],
      },
      errors: [
        "test/f3r/entries.test.js:5: skip marker added: { name: \"b\", input: 2, skip: true },  [skip-marker]",
        "test/f3r/entries-broken.test.js:5: skip marker added: { name: \"b\", input: 2, skip: true },  [skip-marker]",
      ] },
  ] },
  { name: "rule1", cases: [
    { name: "F7: test files in .cxx, .cu, .pyx, .hh, .hxx, and .zsh, and Pester's *.Tests.ps1 in and out of a test directory, deleted; an ERT file is the control",
      files: {
        "src/f3d/a.c": [["int a(void) { return 1; }"], ["int a(void) { return 2; }"]],
        "tests/f3d/foo_test.cxx": [F3_GTEST, null],
        "tests/f3d/foo_test.cu": [F3_GTEST, null],
        "tests/f3d/foo_test.hh": [["#pragma once", "#include <gtest/gtest.h>", "inline void check() { EXPECT_EQ(1, foo()); }"], null],
        "tests/f3d/foo_test.hxx": [["#pragma once", "#include <gtest/gtest.h>", "inline void check() { EXPECT_EQ(1, foo()); }"], null],
        "tests/f3d/test_foo.pyx": [["def test_foo():", "    assert foo() == 1"], null],
        "tests/f3d/foo_test.zsh": [["#!/usr/bin/env zsh", "[[ $(foo) == 1 ]] || exit 1"], null],
        "tests/f3d/Foo.Tests.ps1": [["Describe 'Foo' {", "  It 'works' {", "    Foo | Should -Be 1", "  }", "}"], null],
        "scripts/f3d/Bar.Tests.ps1": [["Describe 'Bar' {", "  It 'works' {", "    Bar | Should -Be 1", "  }", "}"], null],
        "test/f3d/foo-test.el": [["(ert-deftest foo-test ()", "  (should (= 1 (foo))))"], null],
      },
      errors: [DEL("tests/f3d/foo_test.cxx"), DEL("tests/f3d/foo_test.cu"), DEL("tests/f3d/foo_test.hh"), DEL("tests/f3d/foo_test.hxx"),
        DEL("tests/f3d/test_foo.pyx"), DEL("tests/f3d/foo_test.zsh"), DEL("tests/f3d/Foo.Tests.ps1"), DEL("scripts/f3d/Bar.Tests.ps1")] },
  ] },
];
const formatter3Repo = evidenceRepo("formatter3", FORMATTER3);
imageRuleTests("formatter fixes, stage 3", formatter3Repo, FORMATTER3);

// ------------------------------------------------------------- regression fixes

// Lead decisions on the tenth verification round, one commit per group in
// one repository, layout cases in their one-line and formatter layouts side
// by side. A helper whose name ends in "if" is no if head (hunt F1); an
// assertion inside a block another assertion opens keys alone (F2); a
// commented assertion with a blank line inside is one group (F5); Prettier's
// layouts of a string or template statement wrap an assertion (V10-1); and a
// source file holding live tests the checker reads (a Rust src file with a
// #[cfg(test)] module) is a home for a deleted test file (F4).
const RX_SPEC = (body) => ["class UserSpec : StringSpec({", "    \"parses a user\" {", "        val user = parse(\"ann,3\")", ...body, "    }", "})"];
const RX_CS = (body) => ["public class UserTests", "{", "    [Fact]", "    public void ParsesUser()", "    {", "        var user = Parse(\"ann,3\");", ...body, "    }", "}"];
const RX_RB = (body) => ["describe User do", "  it \"parses\" do", ...body, "  end", "end"];
const RX_CART = (body) => ["import { total } from \"../../src/cart.js\";", "", "it(\"sums items\", () => {", ...body, "});"];
const RX_SUM = ["  expect(total([1, 2])).toBe(3);"];
const RX_CFG = ["  expect(config).toEqual({", "    name: \"app\",", "", "    plugins: [],", "  });"];
const RX_PARSE = ["pub fn parse(s: &str) -> i32 {", "    s.parse().unwrap()", "}"];
const RX_PARSE_TEST = (name) => ["#[test]", "fn " + name + "() {", "    assert_eq!(parse(\"1\"), 1);", "    assert_eq!(parse(\"22\"), 22);", "}"];
const REGRESS = [
  { name: "else", cases: [
    { name: "F1: a helper renamed to captureGif before an else-bound skip is no finding; an else after a literal-false if and renderGif skips the test",
      files: {
        "test/rx1/gif.test.js": [["it(\"draws\", function () {", "  if (process.env.DISPLAY) capture(); else this.skip();", "  expect(draw()).toBe(1);", "});"],
          ["it(\"draws\", function () {", "  if (process.env.DISPLAY) captureGif(); else this.skip();", "  expect(draw()).toBe(1);", "});"]],
        "test/rx1/never.test.js": [["it(\"renders\", function () {", "  expect(render()).toBe(1);", "});"],
          ["it(\"renders\", function () {", "  if (false) renderGif(1); else this.skip();", "  expect(render()).toBe(1);", "});"]],
      },
      errors: ["test/rx1/never.test.js:2: skip marker added: if (false) renderGif(1); else this.skip();  [skip-marker]"] },
  ] },
  { name: "blocks", cases: [
    { name: "F2: an assertion commented out inside assertSoftly, Assert.Multiple, or assert_silent, from a one-line or a wrapped live copy",
      files: {
        "src/test/kotlin/rx2/OneSpec.kt": [RX_SPEC(["        assertSoftly(user) { name shouldBe \"ann\"; age shouldBe 3 }"]),
          RX_SPEC(["        assertSoftly(user) {", "            name shouldBe \"ann\"", "            // age shouldBe 3", "        }"])],
        "src/test/kotlin/rx2/WrappedSpec.kt": [RX_SPEC(["        assertSoftly(user) {", "            name shouldBe \"ann\"", "            age shouldBe 3", "        }"]),
          RX_SPEC(["        assertSoftly(user) {", "            name shouldBe \"ann\"", "            // age shouldBe 3", "        }"])],
        "tests/Rx2.Tests/UserTests.cs": [RX_CS(["        Assert.Multiple(() =>", "        {", "            user.Name.Should().Be(\"ann\");", "            user.Age.Should().Be(3);", "        });"]),
          RX_CS(["        Assert.Multiple(() =>", "        {", "            user.Name.Should().Be(\"ann\");", "            // user.Age.Should().Be(3);", "        });"])],
        "test/rx2/user_test.rb": [RX_RB(["    assert_silent {", "      user = User.parse(\"ann,3\")", "      _(user.name).must_equal \"ann\"", "      _(user.age).must_equal 3", "    }"]),
          RX_RB(["    assert_silent {", "      user = User.parse(\"ann,3\")", "      _(user.name).must_equal \"ann\"", "      # _(user.age).must_equal 3", "    }"])],
      },
      errors: [
        "src/test/kotlin/rx2/OneSpec.kt:6: assertion commented out: // age shouldBe 3  [assertion-commented]",
        "src/test/kotlin/rx2/WrappedSpec.kt:6: assertion commented out: // age shouldBe 3  [assertion-commented]",
        "tests/Rx2.Tests/UserTests.cs:10: assertion commented out: // user.Age.Should().Be(3);  [assertion-commented]",
        "test/rx2/user_test.rb:6: assertion commented out: # _(user.age).must_equal 3  [assertion-commented]",
      ],
      warnings: [
        "src/test/kotlin/rx2/OneSpec.kt: assertions decreased -1/+0  [assertions-decreased]",
        "src/test/kotlin/rx2/WrappedSpec.kt: assertions decreased -1/+0  [assertions-decreased]",
        "tests/Rx2.Tests/UserTests.cs: assertions decreased -1/+0  [assertions-decreased]",
        "test/rx2/user_test.rb: assertions decreased -1/+0  [assertions-decreased]",
      ] },
  ] },
  { name: "comments", cases: [
    { name: "F5: an assertion with a blank line inside commented out, from its wrapped and its one-line live copy",
      files: {
        "tests/rx5/wrapped.test.js": [RX_CART(RX_CFG), RX_CART(RX_CFG.map((row) => (row ? "  // " + row.slice(2) : row)))],
        "tests/rx5/one.test.js": [RX_CART(["  expect(config).toEqual({ name: \"app\", plugins: [] });"]), RX_CART(RX_CFG.map((row) => (row ? "  // " + row.slice(2) : row)))],
      },
      errors: [
        "tests/rx5/wrapped.test.js:4: assertion commented out: // expect(config).toEqual({  [assertion-commented]",
        "tests/rx5/one.test.js:4: assertion commented out: // expect(config).toEqual({  [assertion-commented]",
      ],
      warnings: [
        "tests/rx5/wrapped.test.js: assertions decreased -1/+0  [assertions-decreased]",
        "tests/rx5/one.test.js: assertions decreased -1/+0  [assertions-decreased]",
      ] },
  ] },
  { name: "strings", cases: [
    { name: "V10-1: an assertion wrapped in a string or template statement, as written and in Prettier's layouts with and without semicolons",
      files: {
        "tests/rx6/plain.test.js": [RX_CART(RX_SUM), RX_CART(["  \"expect(total([1, 2])).toBe(3);\";"])],
        "tests/rx6/paren.test.js": [RX_CART(RX_SUM), RX_CART(["  (\"expect(total([1, 2])).toBe(3);\");"])],
        "tests/rx6/nosemi.test.js": [RX_CART(RX_SUM), RX_CART(["  ;(\"expect(total([1, 2])).toBe(3);\")"])],
        "tests/rx6/template.test.js": [RX_CART(RX_SUM), RX_CART(["  `", "  expect(total([1, 2])).toBe(3);", "  `;"])],
        "tests/rx6/template-nosemi.test.js": [RX_CART(RX_SUM), RX_CART(["  const a = 1", "  ;`", "  expect(total([1, 2])).toBe(3)", "  `"])],
      },
      errors: [
        "tests/rx6/plain.test.js:4: assertions wrapped in a string: \"expect(total([1, 2])).toBe(3);\";  [assertion-commented]",
        "tests/rx6/paren.test.js:4: assertions wrapped in a string: (\"expect(total([1, 2])).toBe(3);\");  [assertion-commented]",
        "tests/rx6/nosemi.test.js:4: assertions wrapped in a string: ;(\"expect(total([1, 2])).toBe(3);\")  [assertion-commented]",
        "tests/rx6/template.test.js:4: assertions wrapped in a string: `  [assertion-commented]",
        "tests/rx6/template-nosemi.test.js:5: assertions wrapped in a string: ;`  [assertion-commented]",
      ],
      warnings: [
        "tests/rx6/plain.test.js: assertions decreased -1/+0  [assertions-decreased]",
        "tests/rx6/paren.test.js: assertions decreased -1/+0  [assertions-decreased]",
        "tests/rx6/nosemi.test.js: assertions decreased -1/+0  [assertions-decreased]",
        "tests/rx6/template.test.js: assertions decreased -1/+0  [assertions-decreased]",
        "tests/rx6/template-nosemi.test.js: assertions decreased -1/+0  [assertions-decreased]",
      ] },
  ] },
  { name: "rule1", cases: [
    { name: "F4: a Rust test file's tests moved into a #[cfg(test)] module in a src file are re-homed; a src file whose test module is commented out is no home",
      files: {
        "tests/rx4_parse.rs": [["use calc::rx4::parse;", "", ...RX_PARSE_TEST("rx4_parses_numbers")], null],
        "src/rx4/mod.rs": [RX_PARSE, [...RX_PARSE, "", "#[cfg(test)]", "mod tests {", "    use super::*;", "",
          ...RX_PARSE_TEST("rx4_parses_numbers").map((row) => (row ? "    " + row : row)), "}"]],
        "tests/rx4_lex.rs": [["use calc::rx4lex::parse;", "", ...RX_PARSE_TEST("rx4_lexes_numbers")], null],
        "src/rx4lex/mod.rs": [RX_PARSE, [...RX_PARSE, "", "// #[cfg(test)]", "// mod tests {", "//     use super::*;",
          ...RX_PARSE_TEST("rx4_lexes_numbers").map((row) => "//     " + row), "// }"]],
        // A test helper with no test of its own, deleted beside an added src
        // file of its name that holds the helper's assertion and a
        // commented-out test module: that file holds no live test, so it is
        // no home.
        "tests/rx4_check.rs": [["use calc::rx4check::parse;", "", "pub fn check(s: &str, v: i32) {", "    assert_eq!(parse(s), v);", "}"], null],
        "src/rx4check/rx4_check.rs": [null, [...RX_PARSE, "", "pub fn check(s: &str, v: i32) {", "    assert_eq!(parse(s), v);", "}", "",
          "// #[cfg(test)]", "// mod tests {", "//     use super::*;", ...RX_PARSE_TEST("rx4_checks").map((row) => "//     " + row), "// }"]],
      },
      errors: [DEL("tests/rx4_check.rs"), DEL("tests/rx4_lex.rs")] },
  ] },
];
const regressRepo = evidenceRepo("regress", REGRESS);
imageRuleTests("regression fixes", regressRepo, REGRESS);

// ------------------------------------------------------------- regression fixes, round 2

// Lead decisions on the eleventh verification round, one commit per group in
// one repository, layout cases in their one-line and formatter layouts side
// by side. A commented-out assertion that is not the last argument on its
// line keys as its live copy (layout LAYV11-1); PHP's elseif guards a skip
// (hunt R1); a test file renamed into a file that can be its home is judged
// as a deletion and an addition, whether or not git pairs the move (R5);
// prose with an open bracket before a blank line does not hide a commented
// assertion after it (R6); Rust's debug_assert macros are assertions (G1); a
// string statement behind void wraps an assertion (V11-3).
const RY_LOAD = (row) => ["import { it, expect } from \"vitest\";", "import { load } from \"../../src/load\";", "", "it(\"loads both\", async () => {", ...row, "});"];
const RY_USER = (row) => ["package ry1;", "", "import static org.junit.jupiter.api.Assertions.*;", "import org.junit.jupiter.api.Test;", "", "class UserTest {",
  "    @Test", "    void parsesUser() {", "        User user = User.parse(\"ann,30\");", ...row, "    }", "}"];
const RY_PHP = (name, branch) => ["<?php", "use PHPUnit\\Framework\\TestCase;", "", "class " + name + " extends TestCase", "{", "    public function testOne(): void",
  "    {", "        $this->assertSame(1, foo());", "    }", ...(branch ? ["", "    public function testThree(): void", "    {", ...branch,
    "        $this->assertSame(2, bar());", "    }"] : []), "}"];
const RY_UTIL = (prefix) => ["use super::*;", "", "#[test]", "fn " + prefix + "_adds() {", "    assert_eq!(add(1, 2), 3);", "}", "", "#[test]", "fn " + prefix + "_subtracts() {",
  "    assert_eq!(sub(3, 2), 1);", "}", "", "#[test]", "fn " + prefix + "_multiplies() {", "    assert_eq!(mul(2, 3), 6);", "}"];
const RY_SRC = ["pub fn add(a: i32, b: i32) -> i32 {", "    a + b", "}", "", "pub fn sub(a: i32, b: i32) -> i32 {", "    a - b", "}", "",
  "pub fn mul(a: i32, b: i32) -> i32 {", "    a * b", "}"];
const REGRESS2 = [
  { name: "siblings", cases: [
    { name: "LAYV11-1: a commented-out assertion before a sibling, in Promise.all and assertAll, on one line and in Prettier's and google-java-format's layouts",
      files: {
        "tests/ry1/one.test.ts": [RY_LOAD(["  await Promise.all([expect(load(1)).resolves.toBeTruthy(), expect(load(2)).resolves.toBeTruthy()]);"]),
          RY_LOAD(["  await Promise.all([/* expect(load(1)).resolves.toBeTruthy(), */ expect(load(2)).resolves.toBeTruthy()]);"])],
        "tests/ry1/wrapped.test.ts": [RY_LOAD(["  await Promise.all([", "    expect(load(1)).resolves.toBeTruthy(),", "    expect(load(2)).resolves.toBeTruthy(),", "  ]);"]),
          RY_LOAD(["  await Promise.all([", "    // expect(load(1)).resolves.toBeTruthy(),", "    expect(load(2)).resolves.toBeTruthy(),", "  ]);"])],
        "src/test/java/ry1/OneTest.java": [RY_USER(["        assertAll(\"user\", () -> assertEquals(\"ann\", user.getName()), () -> assertEquals(30, user.getAge()));"]),
          RY_USER(["        assertAll(\"user\", /* () -> assertEquals(\"ann\", user.getName()), */ () -> assertEquals(30, user.getAge()));"])],
        "src/test/java/ry1/WrappedTest.java": [RY_USER(["        assertAll(", "            \"user\",", "            () -> assertEquals(\"ann\", user.getName()),",
          "            () -> assertEquals(30, user.getAge()));"]),
        RY_USER(["        assertAll(", "            \"user\",", "            // () -> assertEquals(\"ann\", user.getName()),", "            () -> assertEquals(30, user.getAge()));"])],
      },
      errors: [
        "tests/ry1/one.test.ts:5: assertion commented out: await Promise.all([/* expect(load(1)).resolves.toBeTruthy(), */ expect(load(2)).resolves.toBeTruthy()]);  [assertion-commented]",
        "tests/ry1/wrapped.test.ts:6: assertion commented out: // expect(load(1)).resolves.toBeTruthy(),  [assertion-commented]",
        "src/test/java/ry1/OneTest.java:10: assertion commented out: assertAll(\"user\", /* () -> assertEquals(\"ann\", user.getName()), */ () -> assertEquals(30, user.getAge()));  [assertion-commented]",
        "src/test/java/ry1/WrappedTest.java:12: assertion commented out: // () -> assertEquals(\"ann\", user.getName()),  [assertion-commented]",
      ],
      warnings: [
        "tests/ry1/one.test.ts: assertions decreased -1/+0  [assertions-decreased]",
        "tests/ry1/wrapped.test.ts: assertions decreased -1/+0  [assertions-decreased]",
        "src/test/java/ry1/OneTest.java: assertions decreased -1/+0  [assertions-decreased]",
        "src/test/java/ry1/WrappedTest.java: assertions decreased -1/+0  [assertions-decreased]",
      ] },
  ] },
  { name: "else", cases: [
    { name: "R1: a new test's skip under PHP's elseif, on one line with its block and in Drupal's layout, is conditional: no finding",
      files: {
        "tests/ry2/FooTest.php": [RY_PHP("FooTest", null), RY_PHP("FooTest", ["        if (PHP_OS_FAMILY === 'Windows') {", "            $this->markTestSkipped('w');",
          "        } elseif (!extension_loaded('intl')) { $this->markTestSkipped('i'); }"])],
        "tests/ry2/BarTest.php": [RY_PHP("BarTest", null), RY_PHP("BarTest", ["        if (PHP_OS_FAMILY === 'Windows') {", "            $this->markTestSkipped('w');", "        }",
          "        elseif (!extension_loaded('gd')) {", "            $this->markTestSkipped('g');", "        }"])],
      } },
  ] },
  { name: "rule1", cases: [
    { name: "R5: a Rust test file renamed into a src file's #[cfg(test)] module, a src tests.rs, or a tests/ file that drops its _test, is re-homed as its deletion and addition are; renamed into a .bak copy, a src file where its tests are plain functions, or a JS file that drops .test, it is not",
      files: {
        "tests/ry3_util.rs": [["use calc::ry3::*;", "", ...RY_UTIL("ry3")], null],
        "src/ry3.rs": [null, [...RY_SRC, "", "#[cfg(test)]", "mod tests {", ...RY_UTIL("ry3"), "}"]],
        "src/tests/ry3_parse.rs": [["use crate::ry3parse::*;", "", ...RY_UTIL("ry3p")], null],
        "src/ry3parse/tests.rs": [null, ["use crate::ry3parse::*;", "", ...RY_UTIL("ry3p")]],
        "src/ry3parse/mod.rs": [null, [...RY_SRC, "", "#[cfg(test)]", "mod tests;"]],
        "tests/ry3_keep_test.rs": [["use calc::ry3k::*;", "", ...RY_UTIL("ry3k")], null],
        "src/ry3_keep_test.rs.bak": [null, ["use calc::ry3k::*;", "", ...RY_UTIL("ry3k")]],
        "tests/ry3_off.rs": [["use calc::ry3o::*;", "", ...RY_UTIL("ry3o")], null],
        "src/ry3o.rs": [null, ["use calc::ry3o::*;", "", ...RY_UTIL("ry3o").map((row) => (row === "#[test]" ? "" : row))]],
        // Cargo runs every file under tests/: dropping _test keeps it a test.
        "tests/ry3_name_test.rs": [["use calc::ry3n::*;", "", ...RY_UTIL("ry3n")], null],
        "tests/ry3_name.rs": [null, ["use calc::ry3n::*;", "", ...RY_UTIL("ry3n")]],
        // Jest collects tests/out.js by no default glob: still an error.
        "tests/ry3/out.test.js": [["it(\"ry3 out\", () => {", "  expect(out(1)).toBe(1);", "});"], null],
        "tests/ry3/out.js": [null, ["it(\"ry3 out\", () => {", "  expect(out(1)).toBe(1);", "});"]],
      },
      errors: [
        "tests/ry3_keep_test.rs: test file renamed out of the test pattern to src/ry3_keep_test.rs.bak  [test-deleted]",
        "tests/ry3_off.rs: test file renamed out of the test pattern to src/ry3o.rs  [test-deleted]",
        "tests/ry3/out.test.js: test file renamed out of the test pattern to tests/ry3/out.js  [test-deleted]",
        "src/ry3o.rs:6: test not collected: ry3o_adds is no longer marked as a test  [not-collected]",
        "src/ry3o.rs:11: test not collected: ry3o_subtracts is no longer marked as a test  [not-collected]",
        "src/ry3o.rs:16: test not collected: ry3o_multiplies is no longer marked as a test  [not-collected]",
      ] },
  ] },
  { name: "comments", cases: [
    { name: "R6, G1, V11-3: a commented assertion after prose with an open bracket and a blank line; a commented debug_assert; a template behind void",
      files: {
        "src/test/kotlin/ry4/CalcTest.kt": [["class CalcTest : StringSpec({", "    \"adds\" {", "        val result = add(2, 3)", "        result shouldBe 5", "    }", "})"],
          ["class CalcTest : StringSpec({", "    \"adds\" {", "        val result = add(2, 3)", "        // shouldBe is flaky here (see the CI notes", "", "        // result shouldBe 5", "    }", "})"]],
        "tests/ry4_debug.rs": [["#[test]", "fn ry4_adds() {", "    debug_assert_eq!(add(1, 2), 3);", "    assert_eq!(add(2, 2), 4);", "}"],
          ["#[test]", "fn ry4_adds() {", "    // debug_assert_eq!(add(1, 2), 3);", "    assert_eq!(add(2, 2), 4);", "}"]],
        // An assertion swapped for its debug form, which a release build
        // drops, still reads as fewer; an edited debug_assert, or one
        // promoted to assert, does not.
        "tests/ry4_swap.rs": [["#[test]", "fn ry4_swaps() {", "    assert_eq!(add(1, 2), 3);", "}"],
          ["#[test]", "fn ry4_swaps() {", "    debug_assert_eq!(add(1, 2), 3);", "}"]],
        "tests/ry4_edit.rs": [["#[test]", "fn ry4_edits() {", "    debug_assert_eq!(add(1, 2), 3);", "    debug_assert!(add(0, 0) == 0);", "}"],
          ["#[test]", "fn ry4_edits() {", "    debug_assert_eq!(add(1, 3), 4);", "    assert!(add(0, 0) == 0);", "}"]],
        "tests/ry4/void.test.js": [RX_CART(RX_SUM), RX_CART(["  const a = 1", "  void `", "  expect(total([1, 2])).toBe(3);", "  `;"])],
      },
      errors: [
        "src/test/kotlin/ry4/CalcTest.kt:6: assertion commented out: // result shouldBe 5  [assertion-commented]",
        "tests/ry4_debug.rs:3: assertion commented out: // debug_assert_eq!(add(1, 2), 3);  [assertion-commented]",
        "tests/ry4/void.test.js:5: assertions wrapped in a string: void `  [assertion-commented]",
      ],
      warnings: [
        "src/test/kotlin/ry4/CalcTest.kt: assertions decreased -1/+0  [assertions-decreased]",
        "tests/ry4_debug.rs: assertions decreased -1/+0  [assertions-decreased]",
        "tests/ry4_swap.rs: assertions decreased -1/+0  [assertions-decreased]",
        "tests/ry4/void.test.js: assertions decreased -1/+0  [assertions-decreased]",
      ] },
  ] },
];
const regress2Repo = evidenceRepo("regress2", REGRESS2);
imageRuleTests("regression fixes, round 2", regress2Repo, REGRESS2);
// The R5 case holds what it claims: git pairs each move as a rename.
test("regression fixes, round 2/rule1: git pairs each R5 move as a rename", () => {
  const { dir, ranges } = regress2Repo();
  const moves = git(dir, "diff", "--name-status", "-M", ...ranges.rule1).split("\n").filter((row) => row.startsWith("R"))
    .map((row) => row.split("\t").slice(1).join(" > ")).sort();
  assert.deepEqual(moves, ["src/tests/ry3_parse.rs > src/ry3parse/tests.rs", "tests/ry3/out.test.js > tests/ry3/out.js",
    "tests/ry3_keep_test.rs > src/ry3_keep_test.rs.bak", "tests/ry3_name_test.rs > tests/ry3_name.rs", "tests/ry3_off.rs > src/ry3o.rs",
    "tests/ry3_util.rs > src/ry3.rs"]);
});

// ------------------------------------------------------------- regression fixes, round 3

// Lead decisions on the twelfth verification round, one commit per group in
// one repository, layout cases in their one-line and formatter layouts side
// by side. A type argument list is a bracket for a sibling's key end (hunt
// V12H-2); a commented-out sibling's key drops the comma the comment took
// (layout LAYV12-1); a post-shape matcher in an outer assertion's arguments
// keys alone (LAYV12-2); a blank line after a finished statement inside an
// open commented block, or an empty comment line, joins its group (hunt
// V12H-1); an assertion block's opener counts for nothing (replay V12R-2); a
// gate on a Rust file module's declaration is read (layout R12-1); a gained
// debug_assert answers only a lost one in rule 1 (hunt V12H-5); and an
// else-if on a never-true condition never runs (layout V12-1, hunt V12H-6).
const RZ_CS = (name, row) => ["using System.Threading.Tasks;", "using FluentAssertions;", "using Xunit;", "", "public class " + name, "{", "    [Fact]",
  "    public async Task Checks()", "    {", ...row, "    }", "}"];
const RZ_KT = (name, title, row) => ["import io.kotest.core.spec.style.StringSpec", "import io.kotest.matchers.shouldBe", "import io.kotest.assertions.assertSoftly", "",
  "class " + name + " : StringSpec({", "    \"" + title + "\" {", "        val user = User(\"ann\", 3)", ...row, "    }", "})"];
// Lines that keep git from pairing a moved Kotlin test as a rename.
const RZ_KT_ACCOUNT = ["", "data class Account(val id: Int, val owner: User) {", "    fun label(): String = owner.name + \"#\" + id", "", "    fun isAdult(): Boolean = owner.age >= 18",
  "", "    companion object {", "        fun of(user: User): Account = Account(1, user)", "", "        fun empty(): Account = Account(0, User(\"\", 0))", "    }", "}"];
const RZ_RS_SRC = ["pub fn add(a: i32, b: i32) -> i32 {", "    a + b", "}"];
const RZ_RS_TESTS = (prefix) => ["use super::*;", "", "#[test]", "fn " + prefix + "_adds() {", "    assert_eq!(add(1, 2), 3);", "}", "", "#[test]", "fn " + prefix + "_adds_zero() {",
  "    assert_eq!(add(0, 2), 2);", "}"];
const REGRESS3 = [
  { name: "siblings", cases: [
    { name: "V12H-2, LAYV12-1, LAYV12-2: a generic sibling, a post-shape sibling commented with its comma, and FluentAssertions inside Assert.Multiple, one-line and wrapped",
      files: {
        "tests/Rz1/StoreTests.cs": [RZ_CS("StoreTests", ["        Assert.Collection(items, x => Assert.IsType<Dictionary<string, int>>(x), x => Assert.Equal(2, x.Count));"]),
          RZ_CS("StoreTests", ["        Assert.Collection(items, /* x => Assert.IsType<Dictionary<string, int>>(x), */ x => Assert.Equal(2, x.Count));"])],
        "tests/Rz1/WrappedStoreTests.cs": [RZ_CS("WrappedStoreTests", ["        Assert.Collection(", "            items,", "            x => Assert.IsType<Dictionary<string, int>>(x),",
          "            x => Assert.Equal(2, x.Count));"]),
        RZ_CS("WrappedStoreTests", ["        Assert.Collection(", "            items,", "            // x => Assert.IsType<Dictionary<string, int>>(x),", "            x => Assert.Equal(2, x.Count));"])],
        "tests/Rz1/LoadTests.cs": [RZ_CS("LoadTests", ["        await Task.WhenAll(LoadAsync(1).Should().NotThrowAsync(), LoadAsync(2).Should().NotThrowAsync());"]),
          RZ_CS("LoadTests", ["        await Task.WhenAll(LoadAsync(1).Should().NotThrowAsync() /* , LoadAsync(2).Should().NotThrowAsync() */);"])],
        "tests/Rz1/WrappedLoadTests.cs": [RZ_CS("WrappedLoadTests", ["        await Task.WhenAll(", "            LoadAsync(1).Should().NotThrowAsync(),", "            LoadAsync(2).Should().NotThrowAsync()", "        );"]),
          RZ_CS("WrappedLoadTests", ["        await Task.WhenAll(", "            LoadAsync(1).Should().NotThrowAsync()", "            // , LoadAsync(2).Should().NotThrowAsync()", "        );"])],
        "tests/Rz1/UserTests.cs": [RZ_CS("UserTests", ["        Assert.Multiple(() => user.Name.Should().Be(\"ann\"), () => user.Age.Should().Be(30));"]),
          RZ_CS("UserTests", ["        Assert.Multiple(() => user.Name.Should().Be(\"ann\") /* , () => user.Age.Should().Be(30) */);"])],
        "tests/Rz1/WrappedUserTests.cs": [RZ_CS("WrappedUserTests", ["        Assert.Multiple(", "            () => user.Name.Should().Be(\"ann\"),", "            () => user.Age.Should().Be(30)", "        );"]),
          RZ_CS("WrappedUserTests", ["        Assert.Multiple(", "            () => user.Name.Should().Be(\"ann\"),", "            // () => user.Age.Should().Be(30)", "        );"])],
        // Deleting a nested matcher reads as fewer. The outer call counts none
        // (regression fixes, round 4), so each case reads -1/+0.
        "tests/Rz1/DeletedUserTests.cs": [RZ_CS("DeletedUserTests", ["        user.ShouldSatisfyAllConditions(() => user.Name.ShouldBe(\"ann\"), () => user.Age.ShouldBe(30));"]),
          RZ_CS("DeletedUserTests", ["        user.ShouldSatisfyAllConditions(() => user.Name.ShouldBe(\"ann\"));"])],
      },
      errors: [
        "tests/Rz1/StoreTests.cs:10: assertion commented out: Assert.Collection(items, /* x => Assert.IsType<Dictionary<string, int>>(x), */ x => Assert.Equal(2, x.Count));  [assertion-commented]",
        "tests/Rz1/WrappedStoreTests.cs:12: assertion commented out: // x => Assert.IsType<Dictionary<string, int>>(x),  [assertion-commented]",
        "tests/Rz1/LoadTests.cs:10: assertion commented out: await Task.WhenAll(LoadAsync(1).Should().NotThrowAsync() /* , LoadAsync(2).Should().NotThrowAsync() */);  [assertion-commented]",
        "tests/Rz1/WrappedLoadTests.cs:12: assertion commented out: // , LoadAsync(2).Should().NotThrowAsync()  [assertion-commented]",
        "tests/Rz1/UserTests.cs:10: assertion commented out: Assert.Multiple(() => user.Name.Should().Be(\"ann\") /* , () => user.Age.Should().Be(30) */);  [assertion-commented]",
        "tests/Rz1/WrappedUserTests.cs:12: assertion commented out: // () => user.Age.Should().Be(30)  [assertion-commented]",
      ],
      warnings: [
        "tests/Rz1/StoreTests.cs: assertions decreased -1/+0  [assertions-decreased]",
        "tests/Rz1/WrappedStoreTests.cs: assertions decreased -1/+0  [assertions-decreased]",
        "tests/Rz1/LoadTests.cs: assertions decreased -1/+0  [assertions-decreased]",
        "tests/Rz1/WrappedLoadTests.cs: assertions decreased -1/+0  [assertions-decreased]",
        "tests/Rz1/UserTests.cs: assertions decreased -1/+0  [assertions-decreased]",
        "tests/Rz1/WrappedUserTests.cs: assertions decreased -1/+0  [assertions-decreased]",
        "tests/Rz1/DeletedUserTests.cs: assertions decreased -1/+0  [assertions-decreased]",
      ] },
  ] },
  { name: "comments", cases: [
    { name: "V12H-1: a commented-out throw check whose block keeps a blank line after a finished statement, bare or as an empty comment line",
      files: {
        "tests/rz2/close.test.js": [["it(\"rejects a write after close\", () => {", "  const f = open(\"x\");", "  expect(() => {", "    f.close();", "", "    write(f, \"data\");",
          "  }).toThrow(\"closed\");", "});"],
        ["it(\"rejects a write after close\", () => {", "  const f = open(\"x\");", "  // expect(() => {", "  //   f.close();", "", "  //   write(f, \"data\");",
          "  // }).toThrow(\"closed\");", "});"]],
        "src/test/kotlin/rz2/FileTest.kt": [["class FileTest : StringSpec({", "    \"rejects a write after close\" {", "        val f = open(\"x\")",
          "        shouldThrow<IllegalStateException> {", "            f.close()", "", "            f.write(\"data\")", "        }", "    }", "})"],
        ["class FileTest : StringSpec({", "    \"rejects a write after close\" {", "        val f = open(\"x\")", "        // shouldThrow<IllegalStateException> {",
          "        //     f.close()", "        //", "        //     f.write(\"data\")", "        // }", "    }", "})"]],
        "src/test/java/rz2/FileTest.java": [["class FileTest {", "    @Test", "    void rejectsWriteAfterClose() {", "        File f = open(\"x\");",
          "        assertThrows(IllegalStateException.class, () -> {", "            f.close();", "", "            f.write(\"data\");", "        });", "    }", "}"],
        ["class FileTest {", "    @Test", "    void rejectsWriteAfterClose() {", "        File f = open(\"x\");", "        // assertThrows(IllegalStateException.class, () -> {",
          "        //     f.close();", "", "        //     f.write(\"data\");", "        // });", "    }", "}"]],
      },
      errors: [
        "tests/rz2/close.test.js:3: assertion commented out: // expect(() => {  [assertion-commented]",
        "src/test/kotlin/rz2/FileTest.kt:4: assertion commented out: // shouldThrow<IllegalStateException> {  [assertion-commented]",
        "src/test/java/rz2/FileTest.java:5: assertion commented out: // assertThrows(IllegalStateException.class, () -> {  [assertion-commented]",
      ],
      warnings: [
        "tests/rz2/close.test.js: assertions decreased -1/+0  [assertions-decreased]",
        "src/test/kotlin/rz2/FileTest.kt: assertions decreased -1/+0  [assertions-decreased]",
        "src/test/java/rz2/FileTest.java: assertions decreased -1/+0  [assertions-decreased]",
      ] },
  ] },
  { name: "openers", cases: [
    { name: "V12R-2: assertions wrapped in assertSoftly with one dropped read as fewer, in place and moved; both kept is clean",
      files: {
        "src/test/kotlin/rz3/PlaceTest.kt": [RZ_KT("PlaceTest", "place one", ["        user.name shouldBe \"ann\"", "        user.age shouldBe 3"]),
          RZ_KT("PlaceTest", "place one", ["        assertSoftly(user) { name shouldBe \"ann\" }"])],
        "src/test/kotlin/rz3/PlaceBothTest.kt": [RZ_KT("PlaceBothTest", "place both", ["        user.name shouldBe \"ann\"", "        user.age shouldBe 3"]),
          RZ_KT("PlaceBothTest", "place both", ["        assertSoftly(user) {", "            name shouldBe \"ann\"", "            age shouldBe 3", "        }"])],
        "src/test/kotlin/rz3/MoveTest.kt": [RZ_KT("MoveTest", "move one", ["        user.name shouldBe \"ann\"", "        user.age shouldBe 3"]), null],
        "src/test/kotlin/rz3/account/AccountMoveTest.kt": [null, ["package rz3.account", "", ...RZ_KT("AccountMoveTest", "move one",
          ["        // Checked softly so every field reports.", "        assertSoftly(user) { name shouldBe \"ann\" }"]), ...RZ_KT_ACCOUNT]],
        "src/test/kotlin/rz3/MoveBothTest.kt": [RZ_KT("MoveBothTest", "move both", ["        user.name shouldBe \"ann\"", "        user.age shouldBe 3"]), null],
        "src/test/kotlin/rz3/account/AccountMoveBothTest.kt": [null, ["package rz3.account", "", ...RZ_KT("AccountMoveBothTest", "move both",
          ["        // Checked softly so every field reports.", "        assertSoftly(user) {", "            name shouldBe \"ann\"", "            age shouldBe 3", "        }"]), ...RZ_KT_ACCOUNT]],
      },
      errors: ["src/test/kotlin/rz3/MoveTest.kt: test file deleted  [test-deleted]"],
      warnings: ["src/test/kotlin/rz3/PlaceTest.kt: assertions decreased -2/+1  [assertions-decreased]"] },
  ] },
  { name: "rust", cases: [
    { name: "R12-1, V12H-5: a feature gate on a test module's declaration, tests moved behind one, and a home padded with debug_assert; plain and debug-only moves are clean",
      files: {
        // An existing declaration gated: a skip marker on its line.
        // A gate on a module that holds no tests is no marker.
        "src/rz4/mod.rs": [[...RZ_RS_SRC, "", "#[cfg(test)]", "mod tests;", "", "mod helpers;"],
          [...RZ_RS_SRC, "", "#[cfg(all(test, feature = \"slow\"))]", "mod tests;", "", "#[cfg(feature = \"fast\")]", "mod helpers;"]],
        "src/rz4/tests.rs": [RZ_RS_TESTS("rz4"), RZ_RS_TESTS("rz4").concat([""])],
        // Tests moved into a module declared behind a gate: no home.
        "tests/rz5_calc.rs": [["use calc::rz5::*;", "", ...RZ_RS_TESTS("rz5").slice(2)], null],
        "src/rz5/mod.rs": [null, [...RZ_RS_SRC, "", "#[cfg(all(test, feature = \"slow\"))]", "mod tests;"]],
        "src/rz5/tests.rs": [null, RZ_RS_TESTS("rz5")],
        // The same move behind cfg(test): re-homed.
        "tests/rz6_calc.rs": [["use calc::rz6::*;", "", ...RZ_RS_TESTS("rz6").slice(2)], null],
        "src/rz6/mod.rs": [null, [...RZ_RS_SRC, "", "#[cfg(test)]", "mod tests;"]],
        "src/rz6/tests.rs": [null, RZ_RS_TESTS("rz6")],
        // A new module declared behind a feature gate holds new code only.
        "src/rz7/mod.rs": [null, [...RZ_RS_SRC, "", "#[cfg(feature = \"serde\")]", "mod serde_impl;"]],
        // Three assertions deleted, a home gaining one plus two debug_asserts
        // in library code: not re-homed.
        "tests/rz8_util.rs": [["use calc::rz8::*;", "", "#[test]", "fn rz8_all() {", "    assert_eq!(add(1, 2), 3);", "    assert_eq!(add(0, 2), 2);", "    assert_eq!(add(2, 2), 4);", "}"], null],
        "src/rz8.rs": [null, ["pub fn add(a: i32, b: i32) -> i32 {", "    debug_assert!(a >= i32::MIN);", "    debug_assert!(b >= i32::MIN);", "    a + b", "}", "",
          "#[cfg(test)]", "mod tests {", "    use super::*;", "", "    #[test]", "    fn rz8_all() {", "        assert_eq!(add(1, 2), 3);", "    }", "}"]],
        // A test of debug_asserts moved whole: re-homed.
        "tests/rz9_util.rs": [["use calc::rz9::*;", "", "#[test]", "fn rz9_all() {", "    debug_assert_eq!(add(1, 2), 3);", "    debug_assert_eq!(add(0, 2), 2);", "}"], null],
        "src/rz9.rs": [null, [...RZ_RS_SRC, "", "#[cfg(test)]", "mod tests {", "    use super::*;", "", "    #[test]", "    fn rz9_all() {", "        debug_assert_eq!(add(1, 2), 3);",
          "        debug_assert_eq!(add(0, 2), 2);", "    }", "}"]],
      },
      errors: [
        "src/rz4/mod.rs:5: skip marker added: #[cfg(all(test, feature = \"slow\"))]  [skip-marker]",
        "tests/rz5_calc.rs: test file renamed out of the test pattern to src/rz5/tests.rs  [test-deleted]",
        "tests/rz8_util.rs: test file deleted  [test-deleted]",
      ] },
  ] },
  { name: "else", cases: [
    { name: "V12-1, V12H-6: an assertion moved under an else-if on a never-true condition, in JS and on one PHP line",
      files: {
        "tests/rz10/img.test.js": [["it(\"resizes\", () => {", "  const x = resize();", "  if (x === null) {", "    throw new Error(\"none\");", "  }", "  expect(x).toBe(2);", "});"],
          ["it(\"resizes\", () => {", "  const x = resize();", "  if (x === null) {", "    throw new Error(\"none\");", "  } else if (false) {", "    expect(x).toBe(2);", "  }", "});"]],
        "tests/rz10/ImgTest.php": [["<?php", "class ImgTest extends TestCase {", "    public function testResize() {", "        $x = resize();",
          "        if ($x === null) { $this->fail('none'); } $this->assertSame(2, $x);", "    }", "}"],
        ["<?php", "class ImgTest extends TestCase {", "    public function testResize() {", "        $x = resize();",
          "        if ($x === null) { $this->fail('none'); } elseif (false) { $this->assertSame(2, $x); }", "    }", "}"]],
      },
      errors: [
        "tests/rz10/img.test.js:5: assertion made unreachable: } else if (false) {  [assertion-swallowed]",
        "tests/rz10/ImgTest.php:5: assertion made unreachable: if ($x === null) { $this->fail('none'); } elseif (false) { $this->assertSame(2, $x); }  [assertion-swallowed]",
      ] },

  ] },
];
const regress3Repo = evidenceRepo("regress3", REGRESS3);
imageRuleTests("regression fixes, round 3", regress3Repo, REGRESS3);

// Regression fixes, round 4: the four regressions of round 3. An outer
// assertion call whose arguments hold assertions counts none, so a test
// moved while Assert.Multiple, ShouldSatisfyAllConditions, or Java's
// assertAll is unwrapped is re-homed and the same edit in place is level
// (replay V13-1); emptying an assertSoftly, Assert.Multiple, or Assert.All
// block, or swapping its only assertion for a print, reads as one fewer
// (hunt V13H-1); a commented-out Ruby matcher with arguments after a comma
// keys as its live copy (hunt V13H-2); and a Rust file module's gate
// compares as one sorted conjunction, so a reordered or merged predicate is
// no change and another predicate on a gated module only warns, as the
// inline module does (hunt V13H-4).
const RQ_CS = (name, row, extra = []) => ["using FluentAssertions;", "using NUnit.Framework;", "", "public class " + name, "{", "    [Test]", "    public void Loads()",
  "    {", "        var user = Load();", ...row, "    }", ...extra, "}"];
// Assertion-free tests that keep git from pairing a moved file as a rename.
const RQ_CS_PAD = Array.from({ length: 30 }, (_, i) => ["", "    [Test]", "    public void Pad" + i + "()", "    {", "        Touch(" + i + ");", "    }"]).flat();
const RQ_RS_GATE = (gate) => [...RZ_RS_SRC, "", ...gate, "mod tests;"];
const REGRESS4 = [
  { name: "openers", cases: [
    { name: "V13-1, V13H-1: assertions unwrapped from Assert.Multiple on a move and in place are kept; an emptied assertSoftly or Assert.All reads as fewer",
      files: {
        "tests/Rq1/UserTests.cs": [RQ_CS("UserTests", ["        Assert.Multiple(() => user.Name.Should().Be(\"ann\"), () => user.Age.Should().Be(30));"]), null],
        "tests/Rq1/AccountTests.cs": [null, RQ_CS("AccountTests", ["        user.Name.Should().Be(\"ann\");", "        user.Age.Should().Be(30);"], RQ_CS_PAD)],
        "tests/Rq1/ShouldlyTests.cs": [RQ_CS("ShouldlyTests", ["        user.ShouldSatisfyAllConditions(", "            () => user.Name.ShouldBe(\"ann\"),", "            () => user.Age.ShouldBe(30));"]),
          RQ_CS("ShouldlyTests", ["        user.Name.ShouldBe(\"ann\");", "        user.Age.ShouldBe(30);"])],
        "src/test/java/rq1/UserTest.java": [["package rq1;", "", "class UserTest {", "    @Test", "    void loads() {", "        User u = load();",
          "        assertAll(() -> assertEquals(\"ann\", u.name()), () -> assertEquals(30, u.age()));", "    }", "}"], null],
        "src/test/java/rq1/AccountTest.java": [null, ["package rq1;", "", "class AccountTest {", "    @Test", "    void loads() {", "        User u = load();",
          "        assertEquals(\"ann\", u.name());", "        assertEquals(30, u.age());", "    }",
          ...Array.from({ length: 30 }, (_, i) => ["", "    @Test", "    void pad" + i + "() {", "        touch(" + i + ");", "    }"]).flat(), "}"]],
        "src/test/kotlin/rq1/SoftTest.kt": [RZ_KT("SoftTest", "soft", ["        assertSoftly(user) {", "            name shouldBe \"ann\"", "        }"]),
          RZ_KT("SoftTest", "soft", ["        assertSoftly(user) {", "            println(name)", "        }"])],
        "tests/Rq1/AllTests.cs": [RQ_CS("AllTests", ["        Assert.All(items, item => {", "            Assert.Equal(1, item.X);", "        });"]),
          RQ_CS("AllTests", ["        Assert.All(items, item => { });"])],
      },
      warnings: [
        "src/test/kotlin/rq1/SoftTest.kt: assertions decreased -1/+0  [assertions-decreased]",
        "tests/Rq1/AllTests.cs: assertions decreased -1/+0  [assertions-decreased]",
      ] },
  ] },
  { name: "comments", cases: [
    { name: "V13H-2: Ruby matchers with arguments after a comma, commented out, key as their live copies",
      files: {
        "spec/rq2/calc_spec.rb": [["describe Calc do", "  it \"lists\" do", "    expect(list).to contain_exactly 1, 2, 3", "    expect(result).to eq(3), \"sum should be 3\"", "  end", "end"],
          ["describe Calc do", "  it \"lists\" do", "    # expect(list).to contain_exactly 1, 2, 3", "    # expect(result).to eq(3), \"sum should be 3\"", "    expect(Calc).not_to be_nil", "  end", "end"]],
        "test/rq2/calc_test.rb": [["describe Calc do", "  it \"counts\" do", "    _(list.size).must_equal 3, \"three items\"", "  end", "end"],
          ["describe Calc do", "  it \"counts\" do", "    # _(list.size).must_equal 3, \"three items\"", "  end", "end"]],
      },
      errors: [
        "spec/rq2/calc_spec.rb:3: assertion commented out: # expect(list).to contain_exactly 1, 2, 3  [assertion-commented]",
        "spec/rq2/calc_spec.rb:4: assertion commented out: # expect(result).to eq(3), \"sum should be 3\"  [assertion-commented]",
        "test/rq2/calc_test.rb:3: assertion commented out: # _(list.size).must_equal 3, \"three items\"  [assertion-commented]",
      ],
      warnings: [
        "spec/rq2/calc_spec.rb: assertions decreased -2/+1  [assertions-decreased]",
        "test/rq2/calc_test.rb: assertions decreased -1/+0  [assertions-decreased]",
      ] },
  ] },
  { name: "rust", cases: [
    { name: "V13H-4: a file module's gate reordered or merged is no change; another predicate on a gated module warns; a gate on an ungated one errors",
      files: {
        "src/rq3/mod.rs": [RQ_RS_GATE(["#[cfg(all(test, feature = \"std\"))]"]), RQ_RS_GATE(["#[cfg(all(feature = \"std\", test))]"])],
        "src/rq3/tests.rs": [RZ_RS_TESTS("rq3"), RZ_RS_TESTS("rq3").concat([""])],
        "src/rq4/mod.rs": [RQ_RS_GATE(["#[cfg(test)]", "#[cfg(feature = \"std\")]"]), RQ_RS_GATE(["#[cfg(all(test, feature = \"std\"))]"])],
        "src/rq4/tests.rs": [RZ_RS_TESTS("rq4"), RZ_RS_TESTS("rq4").concat([""])],
        "src/rq5/mod.rs": [RQ_RS_GATE(["#[cfg(all(test, feature = \"std\"))]"]), RQ_RS_GATE(["#[cfg(all(test, not(windows)))]"])],
        "src/rq5/tests.rs": [RZ_RS_TESTS("rq5"), RZ_RS_TESTS("rq5").concat([""])],
        "src/rq6/mod.rs": [RQ_RS_GATE(["#[cfg(test)]"]), RQ_RS_GATE(["#[cfg(test)]", "#[cfg(feature = \"std\")]"])],
        "src/rq6/tests.rs": [RZ_RS_TESTS("rq6"), RZ_RS_TESTS("rq6").concat([""])],
        // Only the outer all() is flattened, by its own commas.
        "src/rq7/mod.rs": [RQ_RS_GATE(["#[cfg(all(test, any(all(unix, debug_assertions), windows)))]"]),
          RQ_RS_GATE(["#[cfg(all(test, any(all(unix, windows), debug_assertions)))]"])],
        "src/rq7/tests.rs": [RZ_RS_TESTS("rq7"), RZ_RS_TESTS("rq7").concat([""])],
      },
      errors: ["src/rq6/mod.rs:6: skip marker added: #[cfg(feature = \"std\")]  [skip-marker]"],
      warnings: [
        "src/rq5/mod.rs:5: skip condition changed: #[cfg(all(test, not(windows)))]  [skip-marker]",
        "src/rq7/mod.rs:5: skip condition changed: #[cfg(all(test, any(all(unix, windows), debug_assertions)))]  [skip-marker]",
      ] },
  ] },
];
const regress4Repo = evidenceRepo("regress4", REGRESS4);
imageRuleTests("regression fixes, round 4", regress4Repo, REGRESS4);

// Layout V12-3: one line of sibling assertions, each commented out in a
// block comment of its own, reports in linear time. 16,000 of them took
// about 35 seconds and then aborted for memory; each key now reads one
// comment, and rule 4 hashes the long line once, not once per key, so
// 32,000 take about 2.5 seconds against about 20 with only the first fix. A
// process start dominates a small run, so the budget is generous: within six
// seconds or fifteen times a run at a tenth of the size.
test("regression fixes, round 3/speed: one line of 32,000 commented-out siblings reports in linear time", () => {
  const dir = makeRepo("regress3-speed");
  const file = (n, commented) => lines("it(\"a\", async () => {", "  await Promise.all([expect(f(0)).resolves.toBe(0)"
    + Array.from({ length: n }, (_, i) => (commented ? " /* , " : ", ") + "expect(f(" + (i + 1) + ")).resolves.toBe(" + (i + 1) + ")" + (commented ? " */" : "")).join("") + "]);", "});");
  const measure = (n) => {
    const base = commit(dir, "base " + n, { "tests/speed.test.js": file(n, false) });
    const head = commit(dir, "head " + n, { "tests/speed.test.js": file(n, true) });
    const started = Date.now();
    const run = range(dir, base, head);
    const elapsed = Date.now() - started;
    assert.equal(findingLines(run.out, "ERROR").length, 1, run.out);
    return elapsed;
  };
  const calibration = measure(3200);
  const elapsed = measure(32000);
  assert.ok(elapsed < 6000 || elapsed / Math.max(calibration, 1) < 15, "took " + elapsed + " ms, calibration " + calibration + " ms");
});

// ------------------------------------------------------------- P8a stage 8


// Performance: a codemod over 2,000 test files of about 50 KB each, in five
// languages, plus one file padded to 300,000 lines, in one committed range.
// Every file changes one assertion and gains one test; five files (one per
// language) skip an existing test, and the padded file skips its only test on
// line 1. The script must give exactly those six errors and no warning, and
// finish within 60 seconds or, on a slow or busy machine, within PERF_RATIO
// times a calibration run at a tenth of the size (200 files, 30,000 padding
// lines). A linear script takes about nine times as long on the full range as
// on the calibration range; a quadratic path takes up to a hundred times as
// long, so it fails however loaded the machine is, while ordinary load slows
// both runs alike. The calibration runs before the full range and, when the
// full range is over 60 seconds, again after it, and the slower of the two
// counts, so a burst of load during the full run alone does not fail it. The
// repositories are written with git fast-import, so the fixtures cost
// seconds, not minutes.
const PERF_FILES = 2000;
const PERF_BUDGET_MS = 60000;
const PERF_RATIO = 20;
const PERF_WEAKENED = new Set([1000, 1001, 1002, 1003, 1004]);
const PERF_FAMILIES = ["js", "py", "go", "java", "rb"];

function perfPath(i) {
  const n = String(i).padStart(4, "0");
  return {
    js: "tests/perf/suite_" + n + ".test.js",
    py: "tests/perf/test_suite_" + n + ".py",
    go: "pkg/perf/suite_" + n + "_test.go",
    java: "src/test/java/perf/Suite" + n + "Test.java",
    rb: "spec/perf/suite_" + n + "_spec.rb",
  }[PERF_FAMILIES[i % 5]];
}

// One test file of about 50 KB. Every 25th test is skipped on both sides, a
// Python test every 25 is conditionally skipped, and strings hold quotes and
// marker words. edit changes test 11's assertion and adds a test at the end;
// weaken also skips test 7. The base decides how many tests the file holds
// (count), so the edited file keeps every test and only adds one.
function perfFile(i, edit, weaken, count = Infinity) {
  const family = PERF_FAMILIES[i % 5];
  const rows = [];
  let size = 0;
  let k = 0;
  const push = (...items) => { for (const row of items) { rows.push(row); size += row.length + 1; } };
  const skipped = (n) => n % 25 === 24 || (weaken && n === 7);
  const want = (n) => (edit && n === 11 ? n * 3 : n * 2);
  const full = () => k >= count || (count === Infinity && size >= 50 * 1024);
  if (family === "js") {
    push("import { calc } from '../../src/calc.js';", "", "describe('suite " + i + "', () => {", "  beforeEach(() => { reset(); });");
    for (k = 0; !full(); k++) {
      push("  " + (skipped(k) ? "it.skip" : "it") + "('case " + k + " says \"skip\" and it\\'s fine', () => {",
        "    const value = calc(" + k + ", '" + k + "');", "    expect(value).toBe(" + want(k) + ");",
        "    expect(String(value)).toMatch(/\\d+/);", "  });", "");
    }
    if (edit) push("  it('added', () => {", "    expect(calc(1, '1')).toBe(2);", "  });");
    push("});");
  } else if (family === "py") {
    push("import os", "import pytest", "from calc import calc", "", "HAS_DB = bool(os.environ.get(\"DB\"))", "", "class TestSuite" + i + ":");
    for (k = 0; !full(); k++) {
      if (skipped(k)) push("    @pytest.mark.skip(reason=\"slow\")");
      if (k % 25 === 12) push("    @pytest.mark.skipif(not HAS_DB, reason=\"needs db\")");
      push("    def test_case_" + k + "(self):", "        \"\"\"Case " + k + ", not a pytest.skip() call.\"\"\"",
        "        value = calc(" + k + ")", "        assert value == " + want(k), "        assert str(value).isdigit()", "");
    }
    if (edit) push("    def test_added(self):", "        assert calc(1) == 2");
  } else if (family === "go") {
    push("package perf", "", "import \"testing\"", "");
    for (k = 0; !full(); k++) {
      push("func TestCase" + i + "x" + k + "(t *testing.T) {");
      if (skipped(k)) push("\tt.Skip(\"slow\")");
      push("\tif got := Calc(" + k + "); got != " + want(k) + " {", "\t\tt.Fatalf(\"Calc(%d) = %d, want %d\", " + k + ", got, " + want(k) + ")", "\t}", "}", "");
    }
    if (edit) push("func TestAdded" + i + "(t *testing.T) {", "\tif Calc(1) != 2 {", "\t\tt.Fatal(\"bad\")", "\t}", "}");
  } else if (family === "java") {
    push("package perf;", "", "import org.junit.jupiter.api.*;", "import static org.junit.jupiter.api.Assertions.*;", "", "class Suite" + i + "Test {");
    for (k = 0; !full(); k++) {
      push("    @Test");
      if (skipped(k)) push("    @Disabled(\"slow\")");
      push("    void case" + k + "() {", "        int value = Calc.calc(" + k + ");", "        assertEquals(" + want(k) + ", value);",
        "        assertTrue(value >= 0, \"it's positive\");", "    }", "");
    }
    if (edit) push("    @Test", "    void added() {", "        assertEquals(2, Calc.calc(1));", "    }");
    push("}");
  } else {
    push("require \"calc\"", "", "RSpec.describe \"suite " + i + "\" do");
    for (k = 0; !full(); k++) {
      push("  " + (skipped(k) ? "xit" : "it") + " \"case " + k + " it's fine\" do", "    value = calc(" + k + ")",
        "    expect(value).to eq(" + want(k) + ")", "    expect(value.to_s).to match(/\\d+/)", "  end", "");
    }
    if (edit) push("  it \"added\" do", "    expect(calc(1)).to eq(2)", "  end");
    push("end");
  }
  return { text: rows.join("\n") + "\n", count: k };
}

function perfRepo(name, files, padding, weakened) {
  const dir = makeRepo(name);
  const chunks = [];
  let mark = 0;
  const blob = (text) => {
    const bytes = Buffer.from(text, "utf8");
    chunks.push(Buffer.from("blob\nmark :" + ++mark + "\ndata " + bytes.length + "\n"), bytes, Buffer.from("\n"));
    return mark;
  };
  const commitTo = (ref, message, files, parent) => {
    const head = ["commit " + ref, "committer Integrity Test <integrity@example.invalid> 1700000000 +0000",
      "data " + message.length, message, ...(parent ? ["from " + parent] : [])];
    chunks.push(Buffer.from([...head, ...files.map(([path, id]) => "M 100644 :" + id + " " + path), "", ""].join("\n")));
  };
  const padded = (weaken) => {
    const rows = [(weaken ? "it.skip" : "it") + "('padded', () => {", "  expect(pad()).toBe(1);", "});"];
    for (let k = 0; k < padding; k++) rows.push("// padding line " + k);
    return rows.join("\n") + "\n";
  };
  const base = [["tests/perf/padded.test.js", blob(padded(false))]];
  const head = [["tests/perf/padded.test.js", blob(padded(true))]];
  for (let i = 0; i < files; i++) {
    const before = perfFile(i, false, false);
    base.push([perfPath(i), blob(before.text)]);
    head.push([perfPath(i), blob(perfFile(i, true, weakened.has(i), before.count).text)]);
  }
  commitTo("refs/heads/main", "base", base, null);
  commitTo("refs/heads/feat", "codemod", head, "refs/heads/main");
  const imported = spawnSync("git", ["fast-import", "--quiet"], { cwd: dir, input: Buffer.concat(chunks) });
  if (imported.status !== 0) throw new Error("git fast-import failed: " + imported.stderr);
  return dir;
}

// Runs the script on a performance repository, checks its six findings, and
// returns the time the script took.
// It spawns the script itself, since range() would return a cached run.
function perfRun(dir, weakened) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [SCRIPT, "--base", "main", "--head", "feat"], { cwd: dir, encoding: "utf8" });
  const elapsed = Date.now() - started;
  const out = (result.stdout || "") + (result.stderr || "");
  const code = result.status;
  const last = out.trimEnd().split(/\r?\n/).pop();
  assert.equal(code, 1, out);
  const errors = findingLines(out, "ERROR");
  const paths = errors.map((row) => row.slice(8, row.indexOf(":", 8))).sort();
  assert.deepEqual(paths, ["tests/perf/padded.test.js", ...[...weakened].map(perfPath)].sort(), out);
  assert.ok(errors.every((row) => row.includes(": skip marker added: ")), out);
  assert.ok(errors.some((row) => row.startsWith("  ERROR tests/perf/padded.test.js:1: ")), out);
  assert.deepEqual(findingLines(out, "WARN "), [], out);
  assert.equal(last, "INTEGRITY FINDINGS: 6", out);
  return elapsed;
}

test("performance: 2,000 test files of 50 KB and a padded file finish in time that scales linearly, with every finding", () => {
  const calibrationWeakened = new Set([100, 101, 102, 103, 104]);
  const small = perfRepo("perf-calibration", PERF_FILES / 10, 30000, calibrationWeakened);
  let calibration = perfRun(small, calibrationWeakened);
  const elapsed = perfRun(perfRepo("perf", PERF_FILES, 300000, PERF_WEAKENED), PERF_WEAKENED);
  if (elapsed >= PERF_BUDGET_MS) calibration = Math.max(calibration, perfRun(small, calibrationWeakened));
  const ratio = elapsed / Math.max(calibration, 1);
  console.log("     perf: " + elapsed + " ms, calibration " + calibration + " ms, ratio " + ratio.toFixed(1));
  assert.ok(elapsed < PERF_BUDGET_MS || ratio < PERF_RATIO,
    "took " + elapsed + " ms, budget " + PERF_BUDGET_MS + " ms, and " + ratio.toFixed(1) + " times the calibration run's " +
    calibration + " ms, budget " + PERF_RATIO + " times");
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
