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

import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync, unlinkSync, renameSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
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
      "    \"lint\": \"eslint .\"",
      "  }", "}"),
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
  assert.equal(findingLines(out, "WARN ").length, 17, out);
  assert.equal(last, "INTEGRITY CLEAN (17 warning(s))");
  assert.match(out, /^Review:$/m);
});

test("warnings: --strict turns every warning into an error", () => {
  const { out, code, last } = softened("--strict");
  assert.equal(code, 1, out);
  assert.equal(last, "INTEGRITY FINDINGS: 17");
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
  assert.equal(reviewFor("package.json").length, 2, softened().out);
  assert.ok(reviewFor("package.json").some((line) => line.includes("passWithNoTests")), softened().out);
  assert.ok(reviewFor("package.json").some((line) => line.includes("jest -u")), softened().out);
  assert.equal(reviewFor(".github/workflows/ci.yml").length, 1, softened().out);
  assert.equal(reviewFor("Makefile").length, 1, softened().out);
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
  });
  git(dir, "checkout", "-q", "-b", "feat");
  commit(dir, "feature", { "src/x.js": lines("export const x = 2;") });
  git(dir, "update-index", "--skip-worktree", "tests/sw.test.js", "tests/swdel.test.js");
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

test("hidden control: a test moved with plain mv is paired, not deleted or re-skipped", () => {
  assert.doesNotMatch(integrity(hidden(), ["--base", "main"]).out, /a\.test\.js|b2?\.test\.js/);
});

test("hidden: the run leaves the real index untouched", () => {
  integrity(hidden(), ["--base", "main"]);
  const flags = git(hidden(), "ls-files", "-v", "tests");
  assert.match(flags, /^S tests\/sw\.test\.js$/m);
  assert.match(flags, /^h tests\/au\.test\.js$/m);
  assert.doesNotMatch(flags, /z\.test\.js/);
});

// ------------------------------------------------------------- gate-check

// The gates.md template, filled in as a ledger author would.
function gateLedger(dir) {
  const skillDir = join(HERE, "..").replace(/\\/g, "/");
  const ledger = join(dir, ".lucy", "GATES.md");
  mkdirSync(dirname(ledger), { recursive: true });
  writeFileSync(ledger, lines(
    "# Gates: tests are not weakened",
    "",
    "- [ ] G1: no test was deleted, skipped, focused, or emptied against main",
    "  CHECK: node \"" + skillDir + "/scripts/test-integrity.mjs\" --base main",
    "  EXPECT: INTEGRITY CLEAN",
    "  EVIDENCE: pending"));
  const approvals = join(DIR, "approvals");
  mkdirSync(approvals, { recursive: true });
  const result = spawnSync(process.execPath, [GATE_CHECK, "--approve", ledger], {
    cwd: dir, encoding: "utf8", env: { ...process.env, UNLAZY_APPROVAL_DIR: approvals },
  });
  return { out: (result.stdout || "") + (result.stderr || ""), code: result.status };
}

test("gate-check: the template gate reaches ALL MET on a clean repository", () => {
  const { out, code } = gateLedger(contract().dir);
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
