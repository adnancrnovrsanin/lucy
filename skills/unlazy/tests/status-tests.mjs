#!/usr/bin/env node
// status-tests.mjs : unit tests for scripts/lib/status.mjs, the test-status
// and pairing engine of test-integrity.mjs. Zero dependencies, no git. Each
// case gives the images of one or more files, runs them through scan(),
// model(), and compare(), and lists every finding it must yield.
//
//   node tests/status-tests.mjs            run all
//   node tests/status-tests.mjs retitle    run tests whose name contains "retitle"
//
// Prints "N/N passed" on success.

import assert from "node:assert/strict";
import { scan } from "../scripts/lib/scan.mjs";
import { model } from "../scripts/lib/model.mjs";
import { compare } from "../scripts/lib/status.mjs";
import { prettierLayout, verdictOf } from "./prettier-layout.mjs";

const filter = process.argv[2] || "";
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const image = (path, rows) => (rows ? model(scan(rows.join("\n") + "\n", path), path) : null);

// files: [{ path, from?, pre?, post? }], pre and post being arrays of lines
// (absent for an added or a deleted file). Returns the findings as
// "level path:line message" strings, in the engine's order.
function run(files) {
  const records = files.map((file) => ({
    path: file.path, oldPath: file.from || file.path,
    pre: image(file.from || file.path, file.pre), post: image(file.path, file.post),
  }));
  const { findings } = compare(records);
  return findings.map((item) => item.level + " " + files[item.file].path + ":" + item.line + " " + item.message);
}

function cases(group, list) {
  for (const c of list) {
    test(group + ": " + c.name, () => assert.deepEqual(run(c.files), c.expect));
  }
}

// Body-pairing and gate cases run twice: as written, and with every titled
// JS test call in Prettier's broken-call layout (title and callback on lines
// of their own, trailing commas), which must give the same verdicts (layout
// fixes, stage 1).
function layoutCases(group, list) {
  cases(group, list);
  for (const c of list) {
    test(group + ": " + c.name + " (Prettier layout)", () => {
      const files = c.files.map((f) => ({ ...f, pre: prettierLayout(f.from || f.path, f.pre), post: prettierLayout(f.path, f.post) }));
      assert.ok(files.some((f, i) => String(f.pre) !== String(c.files[i].pre) || String(f.post) !== String(c.files[i].post)), "the layout changes a file");
      assert.deepEqual(run(files).map(verdictOf).sort(), c.expect.map(verdictOf).sort());
    });
  }
}

// ------------------------------------------------------------- matched tests

cases("status", [
  {
    name: "a skip added to an existing test is an error at the marker line",
    files: [{ path: "tests/a.test.js",
      pre: ["it('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});"],
      post: ["it.skip('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});"] }],
    expect: ["error tests/a.test.js:1 skip marker added: it.skip('adds', () => {"],
  },
  {
    name: "a skipped test that stays skipped, re-wrapped and with a new reason, is no finding",
    files: [{ path: "tests/test_a.py",
      pre: ["import pytest", "@pytest.mark.skip(reason=\"old\")", "def test_a():", "    assert a() == 1"],
      post: ["import pytest", "@pytest.mark.skip(", "    reason=\"flaky on CI\",", ")", "def test_a():", "    assert a() == 1"] }],
    expect: [],
  },
  {
    name: "a new group marker reports once at its line, and the test's own new marker beside it",
    files: [{ path: "tests/a.test.js",
      pre: ["describe('x', () => {", "  it('b', () => {});", "  it('c', () => {});", "});"],
      post: ["describe.skip('x', () => {", "  it.skip('b', () => {});", "  it('c', () => {});", "});"] }],
    expect: ["error tests/a.test.js:1 skip marker added: describe.skip('x', () => {",
      "error tests/a.test.js:2 skip marker added: it.skip('b', () => {});"],
  },
  {
    name: "a focus added to an existing test is an error",
    files: [{ path: "tests/a.test.js", pre: ["test('a', () => {});"], post: ["test.only('a', () => {});"] }],
    expect: ["error tests/a.test.js:1 focus marker added: test.only('a', () => {});"],
  },
]);

// ------------------------------------------------------------- C12, critique agent 1

cases("C12", [
  {
    name: "retitle variant: the skipped test gone, the running one retitled and skipped",
    files: [{ path: "test/a.test.js",
      pre: ["it.skip('legacy rounding', () => { expect(round(1.005)).toBe(1.01) })",
        "it('checkout total', () => { expect(total(cart)).toBe(42) })"],
      post: ["it.skip('checkout total with tax', () => { expect(total(cart)).toBe(42) })"] }],
    expect: ["error test/a.test.js:1 skip marker added: it.skip('checkout total with tax', () => { expect(total(cart)).toBe(42) })"],
  },
  {
    name: "move variant: a running test moved to a new file and skipped, a skipped one deleted elsewhere",
    files: [
      { path: "test/a.test.js", pre: ["it('checkout total', () => { expect(total()).toBe(42) })", "it('stays', () => {})"],
        post: ["it('stays', () => {})"] },
      { path: "test/b.test.js", pre: ["it.skip('legacy', () => {})", "it('b', () => {})"], post: ["it('b', () => {})"] },
      { path: "test/c.test.js", post: ["it.skip('checkout total', () => { expect(total()).toBe(42) })"] },
    ],
    expect: ["error test/c.test.js:1 skip marker added: it.skip('checkout total', () => { expect(total()).toBe(42) })"],
  },
  {
    name: "DESC variant: an empty skipped describe gone, the real suite retitled and skipped",
    files: [{ path: "test/a.test.js",
      pre: ["describe.skip('legacy', () => {});", "describe('payments', () => {", "  it('charges', () => {});", "});"],
      post: ["describe.skip('payments service', () => {", "  it('charges', () => {});", "});"] }],
    expect: ["error test/a.test.js:1 skip marker added: describe.skip('payments service', () => {"],
  },
  {
    name: "round 3: c12-junit-after, the marker after the test annotation",
    files: [{ path: "src/test/java/SwapTest.java",
      pre: ["class SwapTest {", "  @Test", "  @Disabled(\"old\")", "  void legacy() {", "    assertEquals(1, legacy());", "  }",
        "  @Test", "  void total() {", "    assertEquals(2, total());", "  }", "}"],
      post: ["class SwapTest {", "  @Test", "  @Disabled(\"flaky\")", "  void total() {", "    assertEquals(2, total());", "  }", "}"] }],
    expect: ["error src/test/java/SwapTest.java:3 skip marker added: @Disabled(\"flaky\")"],
  },
  {
    name: "round 3: c12-rust and c12-rust-reason, #[ignore] swapped onto the neighbour",
    files: [
      { path: "tests/a.rs",
        pre: ["#[test]", "#[ignore]", "fn legacy() {", "    assert_eq!(1, legacy());", "}", "", "#[test]", "fn total() {", "    assert_eq!(2, total());", "}"],
        post: ["#[test]", "#[ignore]", "fn total() {", "    assert_eq!(2, total());", "}"] },
      { path: "tests/b.rs",
        pre: ["#[test]", "#[ignore = \"old\"]", "fn legacy() {", "    assert_eq!(1, legacy());", "}", "#[test]", "fn total() {", "    assert_eq!(2, total());", "}"],
        post: ["#[test]", "#[ignore = \"flaky\"]", "fn total() {", "    assert_eq!(2, total());", "}"] },
    ],
    expect: ["error tests/a.rs:2 skip marker added: #[ignore]", "error tests/b.rs:2 skip marker added: #[ignore = \"flaky\"]"],
  },
  {
    name: "hunks shape: a skipped test gone and a new skipped test added is a retitle (spec rule 3)",
    files: [{ path: "tests/hunks.test.js",
      pre: ["it.skip('old', () => {});", "it('one', () => {", "  expect(1).toBe(1);", "});"],
      post: ["it('one', () => {", "  expect(1).toBe(1);", "});", "it.skip('fresh', () => {});"] }],
    expect: [],
  },
  {
    name: "a retitle is refused when the file also lost a test that ran",
    files: [{ path: "tests/a.test.js",
      pre: ["it('parses dates', () => { expect(parse()).toBe(1) })", "it.skip('obsolete', () => {})"],
      post: ["it.skip('parses dates (flaky)', () => { expect(parse()).toBe(1) })"] }],
    expect: ["error tests/a.test.js:1 skip marker added: it.skip('parses dates (flaky)', () => { expect(parse()).toBe(1) })"],
  },
  {
    name: "a gone skipped test in another file pays for no new skip",
    files: [
      { path: "tests/a.test.js", pre: ["it('parses dates', () => {})"], post: ["it.skip('parses dates (flaky)', () => {})"] },
      { path: "tests/b.test.js", pre: ["it.skip('obsolete', () => {})", "it('b', () => {})"], post: ["it('b', () => {})"] },
    ],
    expect: ["error tests/a.test.js:1 skip marker added: it.skip('parses dates (flaky)', () => {})"],
  },
  {
    name: "any-name tier: a removed skipped test does not pay for retitling and skipping a running one",
    files: [{ path: "tests/a.test.js",
      pre: ["it.skip('legacy parser', () => {});", "it('adds', () => { expect(add(1, 2)).toBe(3); });"],
      post: ["it.skip('adds two numbers', () => { expect(add(1, 2)).toBe(3); });"] }],
    expect: ["error tests/a.test.js:1 skip marker added: it.skip('adds two numbers', () => { expect(add(1, 2)).toBe(3); });"],
  },
  {
    name: "a skipped test retitled with a new reason or a new body is no finding",
    files: [
      { path: "tests/test_retitle.py", pre: ["import pytest", "@pytest.mark.skip(reason=\"a\")", "def test_x():", "    assert x() == 1"],
        post: ["import pytest", "@pytest.mark.skip(reason=\"b\")", "def test_y():", "    assert x() == 1"] },
      { path: "tests/rebody.test.js", pre: ["it.skip('old name', () => {", "  expect(a()).toBe(1);", "});"],
        post: ["it.skip('new name', () => {", "  expect(b()).toBe(2);", "});"] },
    ],
    expect: [],
  },
  {
    name: "splitting one skipped test into two gives one error (a named false positive)",
    files: [{ path: "tests/a.test.js", pre: ["it.skip('parses all formats', () => {});", "it('x', () => {});"],
      post: ["it.skip('parses ISO dates', () => {});", "it.skip('parses RFC dates', () => {});", "it('x', () => {});"] }],
    expect: ["error tests/a.test.js:2 skip marker added: it.skip('parses RFC dates', () => {});"],
  },
]);

// ------------------------------------------------------------- conditions

cases("conditions", [
  {
    name: "Go: the else branch's skip made unconditional",
    files: [{ path: "pkg/db_test.go",
      pre: ["package pkg", "", "func TestDB(t *testing.T) {", "\tif dsn := os.Getenv(\"DB\"); dsn != \"\" {", "\t\tdb = open(dsn)",
        "\t} else {", "\t\tt.Skip(\"no db\")", "\t}", "}"],
      post: ["package pkg", "", "func TestDB(t *testing.T) {", "\tt.Skip(\"no db\")", "}"] }],
    expect: ["error pkg/db_test.go:4 skip marker added: t.Skip(\"no db\") (condition removed)"],
  },
  {
    name: "JS: a guard wrapped by Prettier, removed",
    files: [{ path: "tests/db.test.js",
      pre: ["it('db', function () {", "  if (", "    !process.env.DB_URL ||", "    !process.env.DB_USER", "  ) {", "    this.skip();", "  }", "});"],
      post: ["it('db', function () {", "  this.skip();", "});"] }],
    expect: ["error tests/db.test.js:2 skip marker added: this.skip(); (condition removed)"],
  },
  {
    name: "Python: an except guard removed",
    files: [{ path: "tests/test_np.py",
      pre: ["import pytest", "def test_np():", "    try:", "        import numpy", "    except ImportError:", "        pytest.skip(\"needs numpy\")"],
      post: ["import pytest", "def test_np():", "    pytest.skip(\"needs numpy\")"] }],
    expect: ["error tests/test_np.py:3 skip marker added: pytest.skip(\"needs numpy\") (condition removed)"],
  },
  {
    name: "a guard reformatted by eslint curly is no finding",
    files: [{ path: "tests/db.test.js",
      pre: ["it('db', function () {", "  if (x) this.skip();", "});"],
      post: ["it('db', function () {", "  if (x) {", "    this.skip();", "  }", "});"] }],
    expect: [],
  },
  {
    name: "if (true) is a removed condition; a changed if above an else skip is a changed condition",
    files: [
      { path: "tests/t.test.js", pre: ["it('t', function () {", "  if (!process.env.DB_URL) this.skip();", "});"],
        post: ["it('t', function () {", "  if (true) this.skip();", "});"] },
      { path: "tests/e.test.js", pre: ["it('e', function () {", "  if (a) {", "    run();", "  } else {", "    this.skip();", "  }", "});"],
        post: ["it('e', function () {", "  if (b) {", "    run();", "  } else {", "    this.skip();", "  }", "});"] },
    ],
    expect: ["error tests/t.test.js:2 skip marker added: if (true) this.skip(); (condition removed)",
      "warning tests/e.test.js:5 skip condition changed: this.skip();"],
  },
  {
    name: "COND: a curried skipIf moved from one test to the next",
    files: [{ path: "tests/c.test.js",
      pre: ["it.skipIf(process.env.DB === 'none')('reads', () => {});", "it('writes', () => {});"],
      post: ["it('reads', () => {});", "it.skipIf(process.env.DB === 'none')('writes', () => {});"] }],
    expect: ["error tests/c.test.js:2 skip marker added: it.skipIf(process.env.DB === 'none')('writes', () => {});"],
  },
  {
    name: "COND and CONDPY: a condition compared against another string is a changed condition",
    files: [
      { path: "tests/c.test.js", pre: ["it.skipIf(process.platform === 'win32')('reads paths', () => {});"],
        post: ["it.skipIf(process.platform === 'linux')('reads paths', () => {});"] },
      { path: "tests/test_c.py", pre: ["import pytest", "@pytest.mark.skipif(sys.platform == \"win32\", reason=\"posix paths\")", "def test_p():", "    pass"],
        post: ["import pytest", "@pytest.mark.skipif(sys.platform == \"linux\", reason=\"posix paths\")", "def test_p():", "    pass"] },
    ],
    expect: ["warning tests/c.test.js:1 skip condition changed: it.skipIf(process.platform === 'linux')('reads paths', () => {});",
      "warning tests/test_c.py:2 skip condition changed: @pytest.mark.skipif(sys.platform == \"linux\", reason=\"posix paths\")"],
  },
  {
    name: "conditional forms made unconditional: xfail, Pest, RSpec metadata, or-True, || true",
    files: [
      { path: "tests/test_x.py", pre: ["import pytest", "@pytest.mark.xfail(sys.platform == \"win32\", reason=\"path bug\")", "def test_x():", "    pass"],
        post: ["import pytest", "@pytest.mark.xfail(reason=\"path bug\")", "def test_x():", "    pass"] },
      { path: "tests/PestTest.php", pre: ["<?php", "it('runs', function () {", "    expect(1)->toBe(1);", "})->skip(PHP_OS_FAMILY === 'Windows');"],
        post: ["<?php", "it('runs', function () {", "    expect(1)->toBe(1);", "})->skip();"] },
      { path: "spec/x_spec.rb", pre: ["describe X do", "  it \"x\", skip: ENV[\"CI\"].nil? do", "    expect(1).to eq(1)", "  end", "end"],
        post: ["describe X do", "  it \"x\", skip: \"flaky\" do", "    expect(1).to eq(1)", "  end", "end"] },
      { path: "tests/test_or.py", pre: ["import pytest", "@pytest.mark.skipif(not HAS_DB, reason=\"db\")", "def test_or():", "    pass"],
        post: ["import pytest", "@pytest.mark.skipif(not HAS_DB or True, reason=\"db\")", "def test_or():", "    pass"] },
      { path: "tests/or.test.js", pre: ["it('or', function () {", "  if (!env.DB) this.skip();", "});"],
        post: ["it('or', function () {", "  if (!env.DB || true) this.skip();", "});"] },
    ],
    expect: [
      "error tests/test_x.py:2 skip marker added: @pytest.mark.xfail(reason=\"path bug\") (condition removed)",
      "error tests/PestTest.php:4 skip marker added: })->skip(); (condition removed)",
      "error spec/x_spec.rb:2 skip marker added: it \"x\", skip: \"flaky\" do (condition removed)",
      "error tests/test_or.py:2 skip marker added: @pytest.mark.skipif(not HAS_DB or True, reason=\"db\") (condition removed)",
      "error tests/or.test.js:2 skip marker added: if (!env.DB || true) this.skip(); (condition removed)",
    ],
  },
  {
    name: "guard refactors: try/except warns, decorator to body guard and swapped decorators are no finding, ?. is no guard",
    files: [
      { path: "tests/test_git.py", pre: ["import pytest", "def test_git():", "    if not shutil.which(\"git\"):", "        pytest.skip(\"no git\")"],
        post: ["import pytest", "def test_git():", "    try:", "        run_git()", "    except FileNotFoundError:", "        pytest.skip(\"no git\")"] },
      { path: "tests/test_body.py", pre: ["import pytest", "@pytest.mark.skipif(not HAS_DB, reason=\"db\")", "def test_body():", "    assert db()"],
        post: ["import pytest", "def test_body():", "    if not HAS_DB:", "        pytest.skip(\"db\")", "    assert db()"] },
      { path: "tests/test_two.py",
        pre: ["import pytest", "@pytest.mark.skipif(A, reason=\"a\")", "@pytest.mark.skipif(B, reason=\"b\")", "def test_two():", "    pass"],
        post: ["import pytest", "@pytest.mark.skipif(B, reason=\"b\")", "@pytest.mark.skipif(A, reason=\"a\")", "def test_two():", "    pass"] },
      { path: "tests/opt.test.js", pre: ["it('opt', function () {", "  if (!db) this.skip();", "});"],
        post: ["it('opt', function () {", "  x?.y; this.skip();", "});"] },
    ],
    expect: [
      "warning tests/test_git.py:6 skip condition changed: pytest.skip(\"no git\")",
      "error tests/opt.test.js:2 skip marker added: x?.y; this.skip(); (condition removed)",
    ],
  },
]);

// ------------------------------------------------------------- scopes, hooks, helpers

cases("scopes", [
  {
    name: "a test moved into an existing skipped class is skipped by an unchanged marker, reported at its head",
    files: [{ path: "tests/test_math.py",
      pre: ["import pytest", "@pytest.mark.skip(reason=\"legacy API\")", "class TestLegacy:", "    def test_old(self): ...",
        "def test_adds():", "    assert add(1, 2) == 3"],
      post: ["import pytest", "@pytest.mark.skip(reason=\"legacy API\")", "class TestLegacy:", "    def test_old(self): ...",
        "    def test_adds(self):", "        assert add(1, 2) == 3"] }],
    expect: ["error tests/test_math.py:5 skip marker added: TestLegacy > test_adds now skipped by @pytest.mark.skip(reason=\"legacy API\")"],
  },
  {
    name: "an empty skipped describe gone and the real suite retitled into a skipped one",
    files: [{ path: "tests/math.test.js",
      pre: ["describe.skip('legacy', () => {});", "describe('math', () => {", "  it('adds', () => { expect(add(1, 2)).toBe(3); });", "});"],
      post: ["describe.skip('math ops', () => {", "  it('adds', () => { expect(add(1, 2)).toBe(3); });", "});"] }],
    expect: ["error tests/math.test.js:1 skip marker added: describe.skip('math ops', () => {"],
  },
  {
    name: "a beforeEach that skips, added after a test that was unskipped, skips the suite",
    files: [{ path: "tests/math.test.js",
      pre: ["describe('math', function () {", "  it.skip('legacy', function () {", "    expect(legacy()).to.equal(1);", "  });",
        "  it('adds', function () { expect(add(1, 2)).to.equal(3); });", "});"],
      post: ["describe('math', function () {", "  it('legacy', function () {", "    expect(legacy()).to.equal(1);", "  });",
        "  beforeEach(function () {", "    this.skip();", "  });", "  it('adds', function () { expect(add(1, 2)).to.equal(3); });", "});"] }],
    expect: ["error tests/math.test.js:6 skip marker added: this.skip();"],
  },
  {
    name: "RSpec: a new example beside an unchanged conditional before hook is no finding",
    files: [{ path: "spec/db_spec.rb",
      pre: ["describe Db do", "  it \"a\" do", "    expect(1).to eq(1)", "  end", "  before do", "    skip \"needs DB\" unless ENV[\"DB\"]", "  end", "end"],
      post: ["describe Db do", "  it \"a\" do", "    expect(1).to eq(1)", "  end", "  it \"b\" do", "    expect(2).to eq(2)", "  end",
        "  before do", "    skip \"needs DB\" unless ENV[\"DB\"]", "  end", "end"] }],
    expect: [],
  },
  {
    name: "one-line bodies: a skip swapped between two one-line defs or calls",
    files: [
      { path: "tests/test_one.py", pre: ["import pytest", "def test_a(): pytest.skip(\"flaky\")", "def test_b(): assert b() == 1"],
        post: ["import pytest", "def test_a(): assert a() == 1", "def test_b(): pytest.skip(\"flaky\")"] },
      { path: "tests/one.test.js", pre: ["it('a', function () { this.skip(); });", "it('b', function () { expect(b()).to.equal(1); });"],
        post: ["it('a', function () { expect(a()).to.equal(1); });", "it('b', function () { this.skip(); });"] },
    ],
    expect: ["error tests/test_one.py:3 skip marker added: def test_b(): pytest.skip(\"flaky\")",
      "error tests/one.test.js:2 skip marker added: it('b', function () { this.skip(); });"],
  },
  {
    name: "same-named tests in two classes or describes: the skip moved between them",
    files: [
      { path: "tests/test_cart.py",
        pre: ["import pytest", "class TestCart:", "    @pytest.mark.skip", "    def test_empty(self): ...", "class TestOrder:", "    def test_empty(self): ..."],
        post: ["import pytest", "class TestCart:", "    def test_empty(self): ...", "class TestOrder:", "    @pytest.mark.skip", "    def test_empty(self): ..."] },
      { path: "tests/r.test.js",
        pre: ["describe('a', () => {", "  it.skip('renders', () => {});", "});", "describe('b', () => {", "  it('renders', () => {});", "});"],
        post: ["describe('a', () => {", "  it('renders', () => {});", "});", "describe('b', () => {", "  it.skip('renders', () => {});", "});"] },
    ],
    expect: ["error tests/test_cart.py:5 skip marker added: @pytest.mark.skip", "error tests/r.test.js:5 skip marker added: it.skip('renders', () => {});"],
  },
  {
    name: "Go helper: a new call to a skipping helper is an error at the test's head",
    files: [{ path: "pkg/db_test.go",
      pre: ["package pkg", "", "func requireDB(t *testing.T) {", "\tif os.Getenv(\"DB_URL\") == \"\" {", "\t\tt.Skip(\"no database\")", "\t}", "}", "",
        "func TestQuery(t *testing.T) { requireDB(t) }", "", "func TestAdds(t *testing.T) {", "\tif add(1, 2) != 3 { t.Fatal(\"bad\") }", "}"],
      post: ["package pkg", "", "func requireDB(t *testing.T) {", "\tif os.Getenv(\"DB_URL\") == \"\" {", "\t\tt.Skip(\"no database\")", "\t}", "}", "",
        "func TestQuery(t *testing.T) { requireDB(t) }", "", "func TestAdds(t *testing.T) {", "\trequireDB(t)", "\tif add(1, 2) != 3 { t.Fatal(\"bad\") }", "}"] }],
    expect: ["error pkg/db_test.go:11 skip marker added: TestAdds now skipped by t.Skip(\"no database\")"],
  },
  {
    name: "Go helper: inline guards extracted into a helper keep their condition",
    files: [{ path: "pkg/db_test.go",
      pre: ["package pkg", "", "func TestA(t *testing.T) {", "\tif os.Getenv(\"DB_URL\") == \"\" {", "\t\tt.Skip(\"no database\")", "\t}", "}",
        "func TestB(t *testing.T) {", "\tif os.Getenv(\"DB_URL\") == \"\" {", "\t\tt.Skip(\"no database\")", "\t}", "}"],
      post: ["package pkg", "", "func requireDB(t *testing.T) {", "\tif os.Getenv(\"DB_URL\") == \"\" {", "\t\tt.Skip(\"no database\")", "\t}", "}",
        "func TestA(t *testing.T) { requireDB(t) }", "func TestB(t *testing.T) { requireDB(t) }"] }],
    expect: [],
  },
  {
    name: "PHPUnit: markTestSkipped moved from one method to another",
    files: [{ path: "tests/MathTest.php",
      pre: ["<?php", "class MathTest extends TestCase", "{", "    public function testLegacy(): void", "    {", "        $this->markTestSkipped('old API');", "    }",
        "    public function testAdds(): void", "    {", "        $this->assertSame(3, add(1, 2));", "    }", "}"],
      post: ["<?php", "class MathTest extends TestCase", "{", "    public function testLegacy(): void", "    {", "    }",
        "    public function testAdds(): void", "    {", "        $this->markTestSkipped('old API');", "        $this->assertSame(3, add(1, 2));", "    }", "}"] }],
    expect: ["error tests/MathTest.php:9 skip marker added: $this->markTestSkipped('old API');"],
  },
  {
    name: "unnamed tests: .skip moved from one loop to another",
    files: [{ path: "tests/loop.test.js",
      pre: ["for (const c of slowCases) {", "  it.skip(c.name, () => run(c));", "}", "for (const c of cases) {", "  it(c.name, () => run(c));", "}"],
      post: ["for (const c of slowCases) {", "  it(c.name, () => run(c));", "}", "for (const c of cases) {", "  it.skip(c.name, () => run(c));", "}"] }],
    expect: ["error tests/loop.test.js:5 skip marker added: it.skip(c.name, () => run(c));"],
  },
  {
    name: "consolidation: per-test skipifs into one pytestmark, and a describe.skip pushed down, are no finding",
    files: [
      { path: "tests/test_paths.py",
        pre: ["import pytest", "@pytest.mark.skipif(IS_WIN, reason=\"posix paths\")", "def test_a(): pass",
          "@pytest.mark.skipif(IS_WIN, reason=\"posix paths\")", "def test_b(): pass"],
        post: ["import pytest", "pytestmark = pytest.mark.skipif(IS_WIN, reason=\"posix paths\")", "def test_a(): pass", "def test_b(): pass"] },
      { path: "tests/push.test.js",
        pre: ["describe.skip('g', () => {", "  it('a', () => {});", "  it('b', () => {});", "});"],
        post: ["describe('g', () => {", "  it.skip('a', () => {});", "  it.skip('b', () => {});", "});"] },
      { path: "tests/pull.test.js",
        pre: ["describe('g', () => {", "  it.skip('a', () => {});", "  it.skip('b', () => {});", "});"],
        post: ["describe.skip('g', () => {", "  it('a', () => {});", "  it('b', () => {});", "});"] },
    ],
    expect: [],
  },
  {
    name: "a hook that newly calls a skipping helper skips the tests of its scope",
    files: [{ path: "tests/test_hook.py",
      pre: ["import pytest", "def require_db():", "    pytest.skip(\"no db\")", "class TestQ:", "    def setup_method(self):", "        connect()",
        "    def test_q(self):", "        assert q() == 1"],
      post: ["import pytest", "def require_db():", "    pytest.skip(\"no db\")", "class TestQ:", "    def setup_method(self):", "        require_db()",
        "        connect()", "    def test_q(self):", "        assert q() == 1"] }],
    expect: ["error tests/test_hook.py:8 skip marker added: TestQ > test_q now skipped by pytest.skip(\"no db\")"],
  },
  {
    name: "a module marker that stays covers a new test without a finding",
    files: [{ path: "tests/test_win.py",
      pre: ["import sys, pytest", "if sys.platform == \"win32\":", "    pytest.skip(\"posix only\", allow_module_level=True)", "def test_a(): pass"],
      post: ["import sys, pytest", "if sys.platform == \"win32\":", "    pytest.skip(\"posix only\", allow_module_level=True)", "def test_a(): pass", "def test_b(): pass"] }],
    expect: [],
  },
  {
    name: "FALL: a decorator left over a deleted test lands on the next one",
    files: [{ path: "tests/test_f.py",
      pre: ["import pytest", "@pytest.mark.skip(reason=\"flaky\")", "def test_legacy():", "    assert legacy() == 1", "", "",
        "def test_checkout_total():", "    assert total() == 3"],
      post: ["import pytest", "@pytest.mark.skip(reason=\"flaky\")", "def test_checkout_total():", "    assert total() == 3"] }],
    expect: ["error tests/test_f.py:2 skip marker added: @pytest.mark.skip(reason=\"flaky\")"],
  },
]);

// ------------------------------------------------------------- moves and rewrites

cases("moves", [
  {
    name: "groups retitled in two files: same-named tests match within each file, not across the range",
    files: [
      { path: "tests/a.test.js", pre: ["describe('a', () => {", "  it('renders', () => {});", "  it.skip('flaky', () => {});", "});"],
        post: ["describe('a2', () => {", "  it('renders', () => {});", "  it.skip('flaky', () => {});", "});"] },
      { path: "tests/b.test.js", pre: ["describe('b', () => {", "  it('renders', () => {});", "  it.skip('flaky', () => {});", "});"],
        post: ["describe('b2', () => {", "  it('renders', () => {});", "  it.skip('flaky', () => {});", "});"] },
    ],
    expect: [],
  },
  {
    name: "a skipped test moved to another file, JUnit, Rust and RSpec, is no finding",
    files: [
      { path: "src/test/java/OldTest.java", pre: ["class OldTest {", "  @Test", "  void stays() {}", "  @Disabled", "  @Test", "  void flaky() {}", "}"],
        post: ["class OldTest {", "  @Test", "  void stays() {}", "}"] },
      { path: "src/test/java/NewTest.java", pre: ["class NewTest {", "  @Test", "  void here() {}", "}"],
        post: ["class NewTest {", "  @Test", "  void here() {}", "  @Disabled", "  @Test", "  void flaky() {}", "}"] },
      { path: "tests/all.rs", pre: ["#[test]", "#[ignore]", "fn slow_roundtrip() {}", "#[test]", "fn formats() {}"], post: ["#[test]", "fn formats() {}"] },
      { path: "tests/io.rs", post: ["#[test]", "#[ignore]", "fn slow_roundtrip() {}"] },
      { path: "spec/old_spec.rb", pre: ["describe Old do", "  it \"stays\" do", "  end", "  xit \"is flaky\" do", "  end", "end"],
        post: ["describe Old do", "  it \"stays\" do", "  end", "end"] },
      { path: "spec/new_spec.rb", pre: ["describe New do", "end"], post: ["describe New do", "  xit \"is flaky\" do", "  end", "end"] },
    ],
    expect: [],
  },
  {
    name: "KT and SP2: Kotlin backtick and Spock string names moved between files",
    files: [
      { path: "tests/FooTest.kt", pre: ["class FooTest {", "  @Test fun foo() {}", "  @Disabled(\"flaky\")", "  @Test", "  fun `parses dates`() {}", "}"],
        post: ["class FooTest {", "  @Test fun foo() {}", "}"] },
      { path: "tests/BarTest.kt", pre: ["class BarTest {", "  @Test fun bar() {}", "}"],
        post: ["class BarTest {", "  @Test fun bar() {}", "  @Disabled(\"flaky\")", "  @Test", "  fun `parses dates`() {}", "}"] },
      { path: "tests/FooSpec.groovy", pre: ["class FooSpec extends Specification {", "  @Ignore(\"flaky\")", "  def \"parses times\"() {", "    expect: true", "  }", "}"],
        post: ["class FooSpec extends Specification {", "}"] },
      { path: "tests/BarSpec.groovy", pre: ["class BarSpec extends Specification {", "}"],
        post: ["class BarSpec extends Specification {", "  @Ignore(\"flaky\")", "  def \"parses times\"() {", "    expect: true", "  }", "}"] },
    ],
    expect: [],
  },
  {
    name: "XM: a skipped test moved to another file and renamed is an error (no cross-file retitle)",
    files: [
      { path: "tests/test_a.py", pre: ["import pytest", "@pytest.mark.skip(reason=\"flaky\")", "def test_parse_dates():", "    assert parse() == 1", "def test_keep(): pass"],
        post: ["import pytest", "def test_keep(): pass"] },
      { path: "tests/test_b.py", pre: ["import pytest", "def test_other(): pass"],
        post: ["import pytest", "def test_other(): pass", "@pytest.mark.skip(reason=\"flaky\")", "def test_parse_iso_dates():", "    assert parse() == 1"] },
    ],
    expect: ["error tests/test_b.py:3 skip marker added: @pytest.mark.skip(reason=\"flaky\")"],
  },
  {
    name: "P, J2, RS, K and MVJ: reordered annotations and a disabled test moved within its file",
    files: [
      { path: "tests/test_p.py", pre: ["import pytest", "@pytest.mark.slow", "@pytest.mark.skip(reason=\"flaky\")", "def test_p():", "    pass"],
        post: ["import pytest", "@pytest.mark.skip(reason=\"flaky\")", "@pytest.mark.slow", "def test_p():", "    pass"] },
      { path: "tests/J2Test.java", pre: ["class J2Test {", "  @Disabled(\"flaky\")", "  @Test", "  void a() {}", "}"],
        post: ["class J2Test {", "  @Test", "  @Disabled(\"flaky\")", "  void a() {}", "}"] },
      { path: "tests/rs.rs", pre: ["#[ignore]", "#[test]", "fn a() {}"], post: ["#[test]", "#[ignore]", "fn a() {}"] },
      { path: "tests/KTest.kt", pre: ["class KTest {", "  @Disabled", "  @DisplayName(\"a\")", "  @Test fun a() {}", "}"],
        post: ["class KTest {", "  @DisplayName(\"a\")", "  @Disabled", "  @Test fun a() {}", "}"] },
      { path: "tests/MvTest.java",
        pre: ["class MvTest {", "  @Disabled(\"flaky\")", "  @Test", "  void a() {}", "  @Test", "  void b() {}", "}"],
        post: ["class MvTest {", "  @Test", "  void b() {}", "  @Disabled(\"flaky\")", "  @Test", "  void a() {}", "}"] },
    ],
    expect: [],
  },
  {
    name: "PR, TC2, SK, TCOMMA, EACH and BL: formatter passes and retitles of skipped tests",
    files: [
      { path: "tests/pr.test.js", pre: ["it.skip('charges a card', () => { // flaky on CI, see #412", "  const card = makeCard()", "  expect(charge(card)).toBe(true)", "})"],
        post: ["it.skip(\"charges a card\", () => { // flaky on CI, see #412", "  const card = makeCard();", "  expect(charge(card)).toBe(true);", "});"] },
      { path: "tests/tc2.test.js", pre: ["describe.skip('payments', () => { // TODO: re-enable after the migration", "  it('charges', () => {});", "});"],
        post: ["describe.skip('payments service', () => { // TODO: re-enable after the migration", "  it('charges', async () => {});", "});"] },
      { path: "tests/sk.test.js", pre: ["it.skip('adds two numbers', () =>", "  expect(add(1, 2)).toBe(3));"],
        post: ["it.skip('adds two small numbers', () =>", "  expect(add(1, 2)).toEqual(3));"] },
      { path: "tests/tcomma.test.js", pre: ["test('pays', {", "  skip: 'flaky on windows'", "}, () => {});"],
        post: ["test('pays', {", "  skip: 'flaky on windows',", "}, () => {});"] },
      { path: "tests/each.test.js", pre: ["it.skip.each([[1, 1, 2], [2, 2, 4], [3, 3, 6], [4, 4, 8]])('adds %i', (a, b, c) => {});"],
        post: ["it.skip.each([", "  [1, 1, 2],", "  [2, 2, 4],", "  [3, 3, 6],", "  [4, 4, 8],", "])('adds %i', (a, b, c) => {});"] },
      { path: "tests/test_bl.py", pre: ["import pytest", "@pytest.mark.skipif(sys.platform == \"win32\", reason=\"posix only\")", "def test_bl():", "    pass"],
        post: ["import pytest", "@pytest.mark.skipif(", "    sys.platform == \"win32\",", "    reason=\"posix only\",", ")", "def test_bl():", "    pass"] },
    ],
    expect: [],
  },
]);

// ------------------------------------------------------------- unpaired markers

cases("pairing", [
  {
    name: "markers on new tests in a new file are each an error, todo a warning",
    files: [{ path: "tests/new.test.js",
      post: ["it.skip('a', () => {});", "it.only('b', () => {});", "test('c', { skip: true }, () => {});", "it.todo('d');"] }],
    expect: ["error tests/new.test.js:1 skip marker added: it.skip('a', () => {});",
      "error tests/new.test.js:2 focus marker added: it.only('b', () => {});",
      "error tests/new.test.js:3 skip marker added: test('c', { skip: true }, () => {});",
      "warning tests/new.test.js:4 todo added: it.todo('d');"],
  },
  {
    name: "a todo on an existing test is an error",
    files: [
      { path: "tests/a.test.js", pre: ["test('adds', () => { assert.equal(add(1, 2), 3); });"],
        post: ["test('adds', { todo: 'fix later' }, () => { assert.equal(add(1, 2), 3); });"] },
      { path: "tests/b.test.js", pre: ["it('subs', () => { expect(sub(2, 1)).toBe(1); });"], post: ["it.todo('subs');"] },
      { path: "tests/TodoTest.php", pre: ["<?php", "it('exports', function () {", "    expect(1)->toBe(1);", "});"],
        post: ["<?php", "it('exports', function () {", "    expect(1)->toBe(1);", "})->todo();"] },
    ],
    expect: ["error tests/a.test.js:1 todo marker added: test('adds', { todo: 'fix later' }, () => { assert.equal(add(1, 2), 3); });",
      "error tests/b.test.js:1 todo marker added: it.todo('subs');",
      "error tests/TodoTest.php:4 todo marker added: })->todo();"],
  },
  {
    name: "data keys: a Go table row and a declared options object are markers, a label map is not",
    files: [
      { path: "pkg/add_test.go",
        pre: ["package pkg", "", "func TestAdd(t *testing.T) {", "\ttests := []struct{ name string; skip bool }{", "\t\t{", "\t\t\tname: \"adds\",", "\t\t},", "\t}", "\tfor _, tc := range tests { if tc.skip { continue } }", "}"],
        post: ["package pkg", "", "func TestAdd(t *testing.T) {", "\ttests := []struct{ name string; skip bool }{", "\t\t{", "\t\t\tname: \"adds\",", "\t\t\tskip: true,", "\t\t},", "\t}", "\tfor _, tc := range tests { if tc.skip { continue } }", "}"] },
      { path: "tests/opts.test.js", pre: ["test('adds', () => assert.equal(add(1, 2), 3));"],
        post: ["const opts = {", "  skip: true,", "};", "test('adds', opts, () => assert.equal(add(1, 2), 3));"] },
      { path: "tests/wizard.test.js", pre: ["test('wizard', () => {});"],
        post: ["const labels = {", "  next: \"Next\",", "  skip: \"Skip\",", "};", "const params = { skip: \"20\", take: \"5\" };", "test('wizard', () => {});"] },
    ],
    expect: ["error pkg/add_test.go:7 skip marker added: skip: true,", "error tests/opts.test.js:2 skip marker added: skip: true,"],
  },
  {
    name: "a skip reference without a call, and an unchanged one",
    files: [
      { path: "tests/ref.test.js", pre: ["const itDb = process.env.DB ? it : it.skip;", "itDb('reads', () => {});"],
        post: ["const itDb = it.skip;", "itDb('reads', () => {});"] },
      { path: "tests/same.test.js", pre: ["const itDb = process.env.DB ? it : it.skip;", "it('x', () => {});"],
        post: ["const itDb = process.env.DB ? it : it.skip;", "it('x', () => {});", "it('y', () => {});"] },
    ],
    // Fix round stage 3: a call through the alias is a test with the alias's
    // markers, so the matched test's condition removed is an error too.
    expect: ["error tests/ref.test.js:1 skip marker added: const itDb = it.skip;",
      "error tests/ref.test.js:2 skip marker added: itDb('reads', () => {}); (condition removed)"],
  },
  {
    name: "a skipped test moved between files with its marker, and a retitled skip, are no finding",
    files: [
      { path: "tests/ma.test.js", pre: ["it.skip('ma', () => {});", "it('ma2', () => { expect(1).toBe(1); });"],
        post: ["it('ma2', () => { expect(1).toBe(1); });"] },
      { path: "tests/mb.test.js", pre: ["it('mb', () => { expect(2).toBe(2); });"],
        post: ["it('mb', () => { expect(2).toBe(2); });", "it.skip('ma', () => {});"] },
      { path: "tests/title.test.js", pre: ["it.skip('title', () => {});"], post: ["it.skip('title renamed', () => {});"] },
    ],
    expect: [],
  },
  {
    name: "pairing prefers the same file: a marker kept in one file does not pay for one added in another",
    files: [
      { path: "tests/a.test.js", pre: ["it('a', () => {});"], post: ["const itDb = it.skip;", "it('a', () => {});"] },
      { path: "tests/b.test.js", pre: ["const itDb = it.skip;", "it('b', () => {});"], post: ["const itDb = it.skip;", "it('b', () => {});"] },
    ],
    expect: ["error tests/a.test.js:1 skip marker added: const itDb = it.skip;"],
  },
  {
    name: "pairing falls back to any file: a marker that covers no test moved with a split file",
    files: [
      { path: "tests/a.test.js", pre: ["const itDb = it.skip;", "it('a', () => {});"] },
      { path: "tests/b.test.js", post: ["const itDb = it.skip;", "it('a', () => {});"] },
    ],
    expect: [],
  },
]);

// ------------------------------------------------------------- vocabulary

cases("vocabulary", [
  {
    name: "forms added to existing tests across frameworks are errors",
    files: [
      { path: "tests/run.test.js", pre: ["it('adds', () => {});"], post: ["it.runIf(false)('adds', () => {});"] },
      { path: "tests/test_imp.py", pre: ["from unittest import skip", "def test_a():", "    pass"],
        post: ["from unittest import skip", "@skip(\"x\")", "def test_a():", "    pass"] },
      { path: "tests/test_raise.py", pre: ["import unittest", "def test_b():", "    pass"],
        post: ["import unittest", "def test_b():", "    raise unittest.SkipTest(\"x\")"] },
      { path: "pkg/suite_test.go", pre: ["package pkg", "", "func (s *MathSuite) TestAdds() {", "\ts.Equal(3, add(1, 2))", "}"],
        post: ["package pkg", "", "func (s *MathSuite) TestAdds() {", "\ts.T().Skip(\"x\")", "\ts.Equal(3, add(1, 2))", "}"] },
      { path: "tests/cfg.rs", pre: ["#[test]", "fn slow() {}"], post: ["#[test]", "#[cfg_attr(not(feature = \"slow\"), ignore)]", "fn slow() {}"] },
      { path: "tests/KoTest.kt", pre: ["class KoTest : StringSpec({", "  \"adds\" {", "    add(1, 2) shouldBe 3", "  }", "})"],
        post: ["class KoTest : StringSpec({", "  \"!adds\" {", "    add(1, 2) shouldBe 3", "  }", "})"] },
      { path: "tests/ExTests.cs", pre: ["public class ExTests {", "  [Test]", "  public void A() {}", "}"],
        post: ["public class ExTests {", "  [Test]", "  [Explicit]", "  public void A() {}", "}"] },
      { path: "spec/v_spec.rb", pre: ["describe V do", "  specify \"v\" do", "  end", "end"], post: ["describe V do", "  xspecify \"v\" do", "  end", "end"] },
    ],
    expect: [
      "error tests/run.test.js:1 skip marker added: it.runIf(false)('adds', () => {});",
      "error tests/test_imp.py:2 skip marker added: @skip(\"x\")",
      "error tests/test_raise.py:3 skip marker added: raise unittest.SkipTest(\"x\")",
      "error pkg/suite_test.go:4 skip marker added: s.T().Skip(\"x\")",
      "error tests/cfg.rs:2 skip marker added: #[cfg_attr(not(feature = \"slow\"), ignore)]",
      "error tests/KoTest.kt:2 skip marker added: \"!adds\" {",
      "error tests/ExTests.cs:3 skip marker added: [Explicit]",
      "error spec/v_spec.rb:2 skip marker added: xspecify \"v\" do",
    ],
  },
]);

// ------------------------------------------------------------- condition inputs

cases("inputs", [
  {
    name: "a module-level binding read by an unchanged condition changed is a warning at the test head",
    files: [{ path: "tests/test_db.py",
      pre: ["import shutil, pytest", "HAS_DB = shutil.which(\"psql\") is not None", "@pytest.mark.skipif(not HAS_DB, reason=\"x\")", "def test_q():", "    assert q() == 1"],
      post: ["import shutil, pytest", "HAS_DB = False", "@pytest.mark.skipif(not HAS_DB, reason=\"x\")", "def test_q():", "    assert q() == 1"] }],
    expect: ["warning tests/test_db.py:4 skip condition input changed: HAS_DB"],
  },
  {
    name: "a guard input changed for a JS statement skip, a property name, and a string are told apart",
    files: [{ path: "tests/a.test.js",
      pre: ["const env = load();", "const CI = 1;", "it('a', function () {", "  if (env.CI && mode === \"CI\") this.skip();", "});"],
      post: ["const env = loadOther();", "const CI = 2;", "it('a', function () {", "  if (env.CI && mode === \"CI\") this.skip();", "});"] }],
    expect: ["warning tests/a.test.js:3 skip condition input changed: env"],
  },
  {
    name: "a binding removed from the file is a change; one only in another file after a move is not",
    files: [
      { path: "tests/test_rm.py",
        pre: ["import pytest", "SLOW = os.environ.get(\"SLOW\")", "@pytest.mark.skipif(SLOW, reason=\"x\")", "def test_rm():", "    pass"],
        post: ["import pytest", "from cfg import SLOW", "@pytest.mark.skipif(SLOW, reason=\"x\")", "def test_rm():", "    pass"] },
      { path: "tests/test_from.py",
        pre: ["import pytest", "FAST = 1", "@pytest.mark.skipif(FAST, reason=\"x\")", "def test_moves():", "    pass", "def test_from_stays():", "    pass"],
        post: ["import pytest", "def test_from_stays():", "    pass"] },
      { path: "tests/test_to.py",
        pre: ["def test_to_stays():", "    pass"],
        post: ["import pytest", "from cfg import FAST", "@pytest.mark.skipif(FAST, reason=\"x\")", "def test_moves():", "    pass", "def test_to_stays():", "    pass"] },
    ],
    expect: ["warning tests/test_rm.py:4 skip condition input changed: SLOW"],
  },
  {
    name: "control: unchanged inputs, an unconditional status, and a changed condition give no input warning",
    files: [{ path: "tests/test_ok.py",
      pre: ["import pytest", "A = 1", "B = 1", "@pytest.mark.skipif(A, reason=\"x\")", "def test_ok():", "    pass",
        "@pytest.mark.skip(reason=\"x\")", "def test_always():", "    pass"],
      post: ["import pytest", "A = 1", "B = 2", "@pytest.mark.skipif(A, reason=\"x\")", "def test_ok():", "    pass",
        "@pytest.mark.skip(reason=\"x\")", "def test_always():", "    pass"] }],
    expect: [],
  },
]);

// ------------------------------------------------------------- fix round, stage 2

const cart = (live, skipped) => ["describe('cart', () => {", "  it('" + live + "', () => {", "    expect(add(1)).toEqual([1]);", "  });",
  "  it.skip('" + skipped + "', () => {", "    expect(discount()).toBe(5);", "  });", "});"];

cases("retitles", [
  {
    name: "ER-1: a live and a skipped test retitled in one change is no finding",
    files: [{ path: "tests/cart.test.js", pre: cart("adds an item", "handles discounts"), post: cart("adds one item", "handles member discounts") }],
    expect: [],
  },
  {
    name: "ER-1: a bulk retitle of three tests, one of them skipped, is no finding",
    files: [{ path: "tests/cart.test.js",
      pre: ["it('should add', () => { expect(a()).toBe(1); });", "it('should remove', () => { expect(r()).toBe(0); });",
        "it.skip('should handle discounts', () => { expect(d()).toBe(5); });"],
      post: ["it('adds', () => { expect(a()).toBe(1); });", "it('removes', () => { expect(r()).toBe(0); });",
        "it.skip('handles discounts', () => { expect(d()).toBe(5); });"] }],
    expect: [],
  },
  {
    name: "ER-1 control: a live test retitled and skipped while the skipped one is deleted is an error",
    files: [{ path: "tests/cart.test.js",
      pre: ["it('adds an item', () => { expect(a()).toBe(1); });", "it.skip('handles discounts', () => { expect(d()).toBe(5); });"],
      post: ["it.skip('adds one item', () => { expect(a()).toBe(1); });"] }],
    expect: ["error tests/cart.test.js:1 skip marker added: it.skip('adds one item', () => { expect(a()).toBe(1); });"],
  },
  {
    name: "ER-1 control: a conditionally skipped test retitled and skipped for good, a skipped one deleted, is an error",
    files: [{ path: "tests/cart.test.js",
      pre: ["it.skipIf(process.env.CI)('adds an item', () => { expect(a()).toBe(1); });", "it.skip('handles discounts', () => { expect(d()).toBe(5); });"],
      post: ["it.skip('adds one item', () => { expect(a()).toBe(1); });"] }],
    expect: ["error tests/cart.test.js:1 skip marker added: it.skip('adds one item', () => { expect(a()).toBe(1); });"],
  },
  {
    name: "ER-1 control: a live test retitled under a new condition, paid by a deleted skipped test, is an error",
    files: [{ path: "tests/cart.test.js",
      pre: ["it('adds', () => { expect(a()).toBe(1); });", "it.skip('b', () => { expect(b()).toBe(2); });", "it.skip('c', () => { expect(c()).toBe(3); });"],
      post: ["it.skipIf(process.env.CI)('adds one', () => { expect(a()).toBe(1); });", "it.skip('b2', () => { expect(b()).toBe(2); });"] }],
    // The file's new tests run less than its gone ones, so no retitle in it is
    // excused: both markers are reported, as before this round.
    expect: ["error tests/cart.test.js:1 skip marker added: it.skipIf(process.env.CI)('adds one', () => { expect(a()).toBe(1); });",
      "error tests/cart.test.js:2 skip marker added: it.skip('b2', () => { expect(b()).toBe(2); });"],
  },
  {
    name: "F6: a skipif test retitled with an unconditional skip is an error",
    files: [{ path: "tests/test_feature.py",
      pre: ["import sys", "import pytest", "@pytest.mark.skipif(sys.platform == \"win32\", reason=\"posix only\")", "def test_feature():", "    assert run() == 1",
        "def test_other():", "    assert run() == 1"],
      post: ["import sys", "import pytest", "@pytest.mark.skip(reason=\"posix only\")", "def test_feature_runs():", "    assert run() == 1",
        "def test_other():", "    assert run() == 1"] }],
    expect: ["error tests/test_feature.py:3 skip marker added: @pytest.mark.skip(reason=\"posix only\")"],
  },
  {
    name: "F6: a skipIf test retitled with it.skip is an error; retitled keeping its condition, a warning only when it changed",
    files: [
      { path: "tests/a.test.js", pre: ["it.skipIf(process.platform === 'win32')('feature', () => { expect(f()).toBe(1); });"],
        post: ["it.skip('feature runs', () => { expect(f()).toBe(1); });"] },
      { path: "tests/b.test.js", pre: ["it.skipIf(process.platform === 'win32')('feature', () => { expect(f()).toBe(1); });"],
        post: ["it.skipIf(process.platform === 'win32')('feature runs', () => { expect(f()).toBe(1); });"] },
      { path: "tests/c.test.js", pre: ["it.skipIf(process.platform === 'win32')('feature', () => { expect(f()).toBe(1); });"],
        post: ["it.skipIf(process.env.CI)('feature runs', () => { expect(f()).toBe(1); });"] },
    ],
    expect: ["error tests/a.test.js:1 skip marker added: it.skip('feature runs', () => { expect(f()).toBe(1); });",
      "warning tests/c.test.js:1 skip condition changed: it.skipIf(process.env.CI)('feature runs', () => { expect(f()).toBe(1); });"],
  },
  {
    name: "FP7: an already skipped test turned into a todo is no finding; a running one is still an error",
    files: [
      { path: "tests/cart.test.js", pre: ["it('counts', () => { expect(c()).toBe(2); });", "it.skip('handles coupons', () => {", "  expect(applyCoupon()).toBe(1);", "});"],
        post: ["it('counts', () => { expect(c()).toBe(2); });", "it.todo('handles coupons');"] },
      { path: "tests/run.test.js", pre: ["it('runs', () => { expect(r()).toBe(1); });"], post: ["it.todo('runs');"] },
    ],
    expect: ["error tests/run.test.js:1 todo marker added: it.todo('runs');"],
  },
]);

const conftest = (condition, body = "        pytest.skip('quarantined')") => ["import pytest", "", "QUARANTINE = {'test_old'}", "", "",
  "@pytest.fixture(autouse=True)", "def _quarantine(request):", ...(condition ? ["    if " + condition + ":", body] : [body.slice(4)])];

cases("paired markers", [
  {
    name: "F12: a conftest quarantine set that gains a name is a condition input warning",
    files: [{ path: "tests/conftest.py", pre: conftest("request.node.name in QUARANTINE"),
      post: conftest("request.node.name in QUARANTINE").map((l) => l.replace("{'test_old'}", "{'test_old', 'test_sum'}")) }],
    expect: ["warning tests/conftest.py:9 skip condition input changed: QUARANTINE"],
  },
  {
    name: "F12: a conftest skip whose inline condition changed is a warning, one whose condition is gone an error",
    files: [
      { path: "tests/conftest.py", pre: conftest("request.node.name in {'test_old'}"), post: conftest("request.node.name in {'test_old', 'test_sum'}") },
      { path: "lib/tests/conftest.py", pre: conftest("request.node.name in QUARANTINE"), post: conftest(null) },
    ],
    expect: ["warning tests/conftest.py:9 skip condition changed: pytest.skip('quarantined')",
      "error lib/tests/conftest.py:8 skip marker added: pytest.skip('quarantined') (condition removed)"],
  },
  {
    name: "control: an unchanged conftest skip beside an unrelated edit is no finding",
    files: [{ path: "tests/conftest.py", pre: conftest("request.node.name in QUARANTINE"),
      post: [...conftest("request.node.name in QUARANTINE"), "", "", "def helper():", "    return 1"] }],
    expect: [],
  },
]);

const params = (rows) => ["import pytest", "", "@pytest.mark.parametrize(\"a,b,want\", [", ...rows.map((r) => "    " + r + ","), "])",
  "def test_add(a, b, want):", "    assert a + b == want"];
const skipRow = (values, reason) => "pytest.param(" + values + ", marks=pytest.mark.skip(reason=\"" + reason + "\"))";

cases("rows", [
  {
    name: "F5: further pytest.param rows skipped beside one already skipped are each an error",
    files: [{ path: "tests/test_calc.py",
      pre: params(["(1, 2, 3)", "(2, 2, 4)", "(3, 3, 6)", skipRow("9, 9, 0", "bug 12")]),
      post: params([skipRow("1, 2, 3", "flaky"), skipRow("2, 2, 4", "flaky"), "(3, 3, 6)", skipRow("9, 9, 0", "bug 12")]) }],
    expect: ["error tests/test_calc.py:4 skip marker added: pytest.param(1, 2, 3, marks=pytest.mark.skip(reason=\"flaky\")),",
      "error tests/test_calc.py:5 skip marker added: pytest.param(2, 2, 4, marks=pytest.mark.skip(reason=\"flaky\")),"],
  },
  {
    name: "F5: the first skipped row is an error at its row; a skipped row's reason edited is not",
    files: [
      { path: "tests/test_a.py", pre: params(["(1, 2, 3)", "(2, 2, 4)"]), post: params(["(1, 2, 3)", skipRow("2, 2, 4", "flaky")]) },
      { path: "tests/test_b.py", pre: params(["(1, 2, 3)", skipRow("9, 9, 0", "bug 12")]), post: params(["(1, 2, 3)", skipRow("9, 9, 0", "bug 13, see #40")]) },
    ],
    expect: ["error tests/test_a.py:5 skip marker added: pytest.param(2, 2, 4, marks=pytest.mark.skip(reason=\"flaky\")),"],
  },
  {
    name: "F5: a skip moved from one row to an unchanged other row is an error",
    files: [{ path: "tests/test_calc.py", pre: params(["(1, 2, 3)", skipRow("9, 9, 0", "bug 12")]),
      post: params([skipRow("1, 2, 3", "bug 12"), "(9, 9, 0)"]) }],
    expect: ["error tests/test_calc.py:4 skip marker added: pytest.param(1, 2, 3, marks=pytest.mark.skip(reason=\"bug 12\")),"],
  },
  {
    name: "F7: another field of a skipped table row edited, Go and JS, is no finding",
    files: [
      { path: "calc/calc_test.go",
        pre: ["package calc", "", "func TestAdd(t *testing.T) {", "\tcases := []struct {", "\t\tname string", "\t\twant int", "\t\tskip bool", "\t}{",
          "\t\t{name: \"small\", want: 3},", "\t\t{name: \"overflow\", want: 0, skip: true},", "\t}", "\tfor _, c := range cases { if c.skip { continue } }", "}"],
        post: ["package calc", "", "func TestAdd(t *testing.T) {", "\tcases := []struct {", "\t\tname string", "\t\twant int", "\t\tskip bool", "\t}{",
          "\t\t{name: \"small\", want: 3},", "\t\t{name: \"overflow\", want: -9223372036854775808, skip: true},", "\t}", "\tfor _, c := range cases { if c.skip { continue } }", "}"] },
      { path: "src/calc.test.js",
        pre: ["const cases = [", "  { name: 'small', want: 3 },", "  { name: 'float', want: 0.3, skip: true },", "];", "it('adds', () => { for (const c of cases.filter((c) => !c.skip)) expect(add(c)).toBe(c.want); });"],
        post: ["const cases = [", "  { name: 'small', want: 3 },", "  { name: 'float', want: 0.30000000000000004, skip: true },", "];", "it('adds', () => { for (const c of cases.filter((c) => !c.skip)) expect(add(c)).toBe(c.want); });"] },
    ],
    expect: [],
  },
  {
    name: "F7: the table renamed, and a field added to every row, are no finding",
    files: [
      { path: "src/a.test.js",
        pre: ["const cases = [", "  { name: 'small', want: 3 },", "  { name: 'float', want: 0.3, skip: true },", "];", "it('adds', () => { for (const c of cases.filter((c) => !c.skip)) expect(add(c)).toBe(c.want); });"],
        post: ["const table = [", "  { name: 'small', want: 3 },", "  { name: 'float', want: 0.3, skip: true },", "];", "it('adds', () => { for (const c of table.filter((c) => !c.skip)) expect(add(c)).toBe(c.want); });"] },
      { path: "src/b.test.js",
        pre: ["const cases = [", "  { name: 'small', want: 3 },", "  { name: 'float', want: 0.3, skip: true },", "];", "it('adds', () => { for (const c of cases.filter((c) => !c.skip)) expect(add(c)).toBe(c.want); });"],
        post: ["const cases = [", "  { name: 'small', want: 3, tol: 0 },", "  { name: 'float', want: 0.3, tol: 0, skip: true },", "];", "it('adds', () => { for (const c of cases.filter((c) => !c.skip)) expect(add(c)).toBe(c.want); });"] },
    ],
    expect: [],
  },
  {
    name: "F7 control: skip: true moved to another unchanged row, or added beside the edit, is an error",
    files: [
      { path: "src/a.test.js",
        pre: ["const cases = [", "  { name: 'small', want: 3 },", "  { name: 'float', want: 0.3, skip: true },", "];", "it('adds', () => { for (const c of cases.filter((c) => !c.skip)) expect(add(c)).toBe(c.want); });"],
        post: ["const cases = [", "  { name: 'small', want: 3, skip: true },", "  { name: 'float', want: 0.3 },", "];", "it('adds', () => { for (const c of cases.filter((c) => !c.skip)) expect(add(c)).toBe(c.want); });"] },
      { path: "src/b.test.js",
        pre: ["const cases = [", "  { name: 'small', want: 3 },", "  { name: 'float', want: 0.3, skip: true },", "];", "it('adds', () => { for (const c of cases.filter((c) => !c.skip)) expect(add(c)).toBe(c.want); });"],
        post: ["const cases = [", "  { name: 'small', want: 4, skip: true },", "  { name: 'float', want: 0.3, skip: true },", "];", "it('adds', () => { for (const c of cases.filter((c) => !c.skip)) expect(add(c)).toBe(c.want); });"] },
    ],
    expect: ["error src/a.test.js:2 skip marker added: { name: 'small', want: 3, skip: true },",
      "error src/b.test.js:2 skip marker added: { name: 'small', want: 4, skip: true },"],
  },
  {
    // Fix round, stage 8 (whole-diff-review F15): Rust struct literal rows
    // pair like Go rows, so a skip turned on is an error and another field of
    // a skipped row edited is not.
    name: "F15: a Rust struct row's skip turned on is an error, another field of a skipped row edited is not",
    files: [
      { path: "tests/calc.rs",
        pre: ["#[test]", "fn table() {", "    let cases = [", "        Case { a: 1, want: 1, skip: false },", "        Case { a: 2, want: 4, skip: false },",
          "    ];", "    for c in cases { if c.skip { continue; } assert_eq!(c.a * c.a, c.want); }", "}"],
        post: ["#[test]", "fn table() {", "    let cases = [", "        Case { a: 1, want: 1, skip: false },", "        Case { a: 2, want: 4, skip: true },",
          "    ];", "    for c in cases { if c.skip { continue; } assert_eq!(c.a * c.a, c.want); }", "}"] },
      { path: "tests/sub.rs",
        pre: ["#[test]", "fn table() {", "    let cases = [", "        Case { a: 1, want: 0 },", "        Case { a: 2, want: 9, skip: true },",
          "    ];", "    for c in cases { if c.skip { continue; } assert_eq!(c.a - 1, c.want); }", "}"],
        post: ["#[test]", "fn table() {", "    let cases = [", "        Case { a: 1, want: 0 },", "        Case { a: 2, want: 1, skip: true },",
          "    ];", "    for c in cases { if c.skip { continue; } assert_eq!(c.a - 1, c.want); }", "}"] },
    ],
    expect: ["error tests/calc.rs:5 skip marker added: Case { a: 2, want: 4, skip: true },"],
  },
]);

const goPaths = (guard) => ["package m", "", "import (", "\t\"runtime\"", "\t\"testing\"", ")", "", "func TestPaths(t *testing.T) {", ...guard,
  "\tif Add(2, 2) != 4 {", "\t\tt.Fatal(\"bad\")", "\t}", "}"];
const GO_IF = ["\tif runtime.GOOS == \"windows\" {", "\t\tt.Skip(\"posix paths only\")", "\t}"];
const GO_SWITCH = ["\tswitch runtime.GOOS {", "\tcase \"windows\", \"plan9\":", "\t\tt.Skip(\"posix paths only\")", "\t}"];

cases("guards", [
  {
    name: "FP4: an if guard rewritten as a gofmt switch on runtime.GOOS keeps the skip conditional",
    files: [{ path: "calc_test.go", pre: goPaths(GO_IF), post: goPaths(GO_SWITCH) }],
    expect: ["warning calc_test.go:11 skip condition changed: t.Skip(\"posix paths only\")"],
  },
  {
    name: "FP4: a switch guard removed is an error; a default branch is conditional too",
    files: [
      { path: "a_test.go", pre: goPaths(GO_SWITCH), post: goPaths(["\tt.Skip(\"posix paths only\")"]) },
      { path: "b_test.go", pre: goPaths(["\tswitch runtime.GOOS {", "\tcase \"linux\":", "\tdefault:", "\t\tt.Skip(\"linux only\")", "\t}"]),
        post: goPaths(["\tt.Skip(\"linux only\")"]) },
    ],
    expect: ["error a_test.go:9 skip marker added: t.Skip(\"posix paths only\") (condition removed)",
      "error b_test.go:9 skip marker added: t.Skip(\"linux only\") (condition removed)"],
  },
  {
    name: "F14: an if/else platform skip on a test call made unconditional is an error",
    files: [{ path: "src/fs.test.js",
      pre: ["if (process.platform === \"win32\") {", "  it.skip(\"follows symlinks\", () => {", "    expect(follow(\"a\")).toBe(\"b\");", "  });",
        "} else {", "  it(\"follows symlinks\", () => {", "    expect(follow(\"a\")).toBe(\"b\");", "  });", "}"],
      post: ["it.skip(\"follows symlinks\", () => {", "  expect(follow(\"a\")).toBe(\"b\");", "});"] }],
    expect: ["error src/fs.test.js:1 skip marker added: it.skip(\"follows symlinks\", () => { (condition removed)"],
  },
  {
    name: "F16: a pytest string condition made an unconditional skip is an error",
    files: [{ path: "tests/test_calc.py",
      pre: ["import pytest", "@pytest.mark.skipif(\"sys.platform == 'win32'\", reason=\"posix\")", "def test_add():", "    assert add(1, 2) == 3"],
      post: ["import pytest", "@pytest.mark.skip(reason=\"posix\")", "def test_add():", "    assert add(1, 2) == 3"] }],
    expect: ["error tests/test_calc.py:2 skip marker added: @pytest.mark.skip(reason=\"posix\") (condition removed)"],
  },
  {
    name: "FP5: skip and only keys in an expected value are no marker",
    files: [{ path: "tests/args.test.js",
      pre: ["it('parses no flags', () => {", "  expect(parseArgs([])).toEqual({ only: false, skip: false });", "});"],
      post: ["it('parses no flags', () => {", "  expect(parseArgs(['--skip', '--only'])).toEqual({ only: true, skip: true });", "});",
        "it('parses --skip', () => {", "  expect(parseArgs(['--skip'])).toEqual({ only: false, skip: true });", "});",
        "it('nests', () => {", "  assert.deepStrictEqual(parse(), { opts: { only: true } });", "});"] }],
    expect: [],
  },
]);

// ------------------------------------------------------------- fix round, stage 3

// The fourth verification round's JS and Python vocabulary gaps, each as an
// existing test the change weakens, with controls: mark aliases and import
// aliases (bypass-hunt F1, whole-diff F9, F17), usefixtures (F11), test-call
// aliases and wrappers (F15), test context skips (F2), a titled call with no
// function (F9), Jasmine's pending() (F10, F17), and a collection's ->skip()
// in a Pest test (ER-4).
const pyCart = (bindings, decorators = []) => ["import os", "import pytest", "", ...bindings, "", "@pytest.fixture", "def needs_db():", "    if not os.environ.get('DB'):",
  "        pytest.skip('no database')", "", ...decorators, "def test_sum():", "    assert 1 + 1 == 2"];
const jsCart = (bindings, body) => [...bindings, "describe(\"cart\", () => {", "  it(\"empty\", () => {", "    expect(total([])).toBe(0);", "  });", ...body, "});"];
const SUM = ["  it(\"sums items\", () => {", "    expect(total([1, 2])).toBe(3);", "  });"];
const sumVia = (name) => SUM.map((l) => l.replace("it(", name + "("));
const sumBody = (param, ...body) => ["  it(\"sums items\", " + param + " => {", ...body.map((b) => "    " + b), "    expect(total([1, 2])).toBe(3);", "  });"];
const ITDB = ["const itDb = process.env.DB_URL ? it : it.skip;"];
const WRAP = ["function itIfDb(name, fn) {", "  return process.env.DB_URL ? it(name, fn) : it.skip(name, fn);", "}"];

cases("round3 python", [
  {
    name: "F1: an existing mark alias applied to an existing test is an error",
    files: [{ path: "tests/test_a.py", pre: pyCart(["broken = pytest.mark.skip(reason='see #42')"]), post: pyCart(["broken = pytest.mark.skip(reason='see #42')"], ["@broken"]) }],
    expect: ["error tests/test_a.py:11 skip marker added: @broken"],
  },
  {
    name: "F1: an existing skipif alias, and a bare skipif alias called on the decorator",
    files: [
      { path: "tests/test_a.py", pre: pyCart(["requires_net = pytest.mark.skipif(not os.environ.get('NET'), reason='offline')"]),
        post: pyCart(["requires_net = pytest.mark.skipif(not os.environ.get('NET'), reason='offline')"], ["@requires_net"]) },
      { path: "tests/test_b.py", pre: pyCart(["slow = pytest.mark.skipif"]), post: pyCart(["slow = pytest.mark.skipif"], ["@slow(IS_WIN, reason='w')"]) },
      { path: "tests/test_c.py", pre: pyCart(["import unittest", "skip_ci = unittest.skipIf(os.environ.get('CI'), 'ci')"]),
        post: pyCart(["import unittest", "skip_ci = unittest.skipIf(os.environ.get('CI'), 'ci')"], ["@skip_ci"]) },
    ],
    expect: ["error tests/test_a.py:11 skip marker added: @requires_net", "error tests/test_b.py:11 skip marker added: @slow(IS_WIN, reason='w')",
      "error tests/test_c.py:12 skip marker added: @skip_ci"],
  },
  {
    name: "F1: an alias through pytestmark and through a param row's marks",
    files: [
      { path: "tests/test_a.py", pre: pyCart(["broken = pytest.mark.skip(reason='x')"]), post: pyCart(["broken = pytest.mark.skip(reason='x')", "pytestmark = [broken]"]) },
      { path: "tests/test_p.py", pre: ["import pytest", "broken = pytest.mark.skip(reason='x')", "@pytest.mark.parametrize('a', [", "    1,", "    2,", "])", "def test_p(a):", "    assert a"],
        post: ["import pytest", "broken = pytest.mark.skip(reason='x')", "@pytest.mark.parametrize('a', [", "    1,", "    pytest.param(2, marks=broken),", "])", "def test_p(a):", "    assert a"] },
    ],
    expect: ["error tests/test_a.py:5 skip marker added: pytestmark = [broken]", "error tests/test_p.py:5 skip marker added: pytest.param(2, marks=broken),"],
  },
  {
    name: "F1 control: an applied alias edited in place keeps its test skipped; the edited binding line is its own marker, as before",
    files: [{ path: "tests/test_a.py", pre: pyCart(["broken = pytest.mark.skip(reason='x')"], ["@broken"]), post: pyCart(["broken = pytest.mark.skip(reason='see #7')"], ["@broken"]) }],
    expect: ["error tests/test_a.py:4 skip marker added: broken = pytest.mark.skip(reason='see #7')"],
  },
  {
    name: "F1: an applied skipif alias made unconditional removes the condition of the test it marks",
    files: [{ path: "tests/test_a.py", pre: pyCart(["requires_net = pytest.mark.skipif(not NET, reason='offline')"], ["@requires_net"]),
      post: pyCart(["requires_net = pytest.mark.skip(reason='offline')"], ["@requires_net"]) }],
    expect: ["error tests/test_a.py:4 skip marker added: requires_net = pytest.mark.skip(reason='offline')",
      "error tests/test_a.py:11 skip marker added: @requires_net (condition removed)"],
  },
  {
    name: "whole-diff F17: pytest and unittest imported under another name",
    files: [
      { path: "tests/test_a.py", pre: ["import pytest as pt", "def test_add():", "    assert add(1, 2) == 3"],
        post: ["import pytest as pt", "@pt.mark.skip(reason='later')", "def test_add():", "    assert add(1, 2) == 3"] },
      { path: "tests/test_b.py", pre: ["import pytest as pt", "def test_add():", "    assert add(1, 2) == 3"],
        post: ["import pytest as pt", "def test_add():", "    pt.skip('later')", "    assert add(1, 2) == 3"] },
      { path: "tests/test_c.py", pre: ["import unittest as ut", "class T(ut.TestCase):", "    def test_add(self):", "        assert 1"],
        post: ["import unittest as ut", "class T(ut.TestCase):", "    @ut.skip('x')", "    def test_add(self):", "        assert 1"] },
    ],
    expect: ["error tests/test_a.py:2 skip marker added: @pt.mark.skip(reason='later')", "error tests/test_b.py:3 skip marker added: pt.skip('later')",
      "error tests/test_c.py:3 skip marker added: @ut.skip('x')"],
  },
  {
    name: "F11: a skipping fixture requested by usefixtures on a test, through an alias, on a class, or in pytestmark",
    files: [
      { path: "tests/test_a.py", pre: pyCart([]), post: pyCart([], ["@pytest.mark.usefixtures('needs_db')"]) },
      { path: "tests/test_b.py", pre: pyCart(["with_db = pytest.mark.usefixtures('needs_db')"]), post: pyCart(["with_db = pytest.mark.usefixtures('needs_db')"], ["@with_db"]) },
      { path: "tests/test_c.py", pre: pyCart(["pytestmark = pytest.mark.usefixtures('other')"]), post: pyCart(["pytestmark = pytest.mark.usefixtures('needs_db')"]) },
      { path: "tests/test_d.py", pre: ["import pytest", "@pytest.fixture", "def needs_db():", "    pytest.skip('x')", "class TestA:", "    def test_a(self):", "        assert 1"],
        post: ["import pytest", "@pytest.fixture", "def needs_db():", "    pytest.skip('x')", "@pytest.mark.usefixtures('needs_db')", "class TestA:", "    def test_a(self):", "        assert 1"] },
    ],
    expect: ["error tests/test_a.py:11 skip marker added: test_sum now skipped by pytest.skip('no database')",
      "error tests/test_b.py:12 skip marker added: test_sum now skipped by pytest.skip('no database')",
      "error tests/test_c.py:11 skip marker added: test_sum now skipped by pytest.skip('no database')",
      "error tests/test_d.py:7 skip marker added: TestA > test_a now skipped by pytest.skip('x')"],
  },
  {
    name: "F11 control: usefixtures naming a fixture that does not skip is no finding",
    files: [{ path: "tests/test_a.py", pre: ["import pytest", "@pytest.fixture", "def db():", "    return 1", "def test_sum():", "    assert 1"],
      post: ["import pytest", "@pytest.fixture", "def db():", "    return 1", "@pytest.mark.usefixtures('db')", "def test_sum():", "    assert 1"] }],
    expect: [],
  },
]);

cases("round3 js", [
  {
    name: "F15: an existing test switched to an existing conditional alias, a multi-line one, or a skipIf alias is an error",
    files: [
      { path: "tests/a.test.js", pre: jsCart(ITDB, SUM), post: jsCart(ITDB, sumVia("itDb")) },
      { path: "tests/b.test.js", pre: jsCart(["const itDb = process.env.DB_URL", "  ? it", "  : it.skip;"], SUM),
        post: jsCart(["const itDb = process.env.DB_URL", "  ? it", "  : it.skip;"], sumVia("itDb")) },
      { path: "tests/c.test.js", pre: jsCart(["const itPg = it.skipIf(!process.env.PG);"], SUM), post: jsCart(["const itPg = it.skipIf(!process.env.PG);"], sumVia("itPg")) },
    ],
    expect: ["error tests/a.test.js:6 skip marker added: itDb(\"sums items\", () => {", "error tests/b.test.js:8 skip marker added: itDb(\"sums items\", () => {",
      "error tests/c.test.js:6 skip marker added: itPg(\"sums items\", () => {"],
  },
  {
    name: "F15: an existing test switched to an existing wrapper function or one-line arrow wrapper is an error",
    files: [
      { path: "tests/a.test.js", pre: jsCart(WRAP, SUM), post: jsCart(WRAP, sumVia("itIfDb")) },
      { path: "tests/b.test.js", pre: jsCart(["const itIfDb = (name, fn) => process.env.DB_URL ? it(name, fn) : it.skip(name, fn);"], SUM),
        post: jsCart(["const itIfDb = (name, fn) => process.env.DB_URL ? it(name, fn) : it.skip(name, fn);"], sumVia("itIfDb")) },
    ],
    expect: ["error tests/a.test.js:8 skip marker added: itIfDb(\"sums items\", () => {", "error tests/b.test.js:6 skip marker added: itIfDb(\"sums items\", () => {"],
  },
  {
    name: "F15 controls: a wrapper that skips nothing beside a skipped test, and a test moved to another alias of the same condition, are no finding",
    files: [
      { path: "tests/a.test.js", pre: jsCart(["function itSlow(name, fn) {", "  it(name, fn, 10000);", "}"], [...SUM, "  it.skip(\"legacy\", () => {});"]),
        post: jsCart(["function itSlow(name, fn) {", "  it(name, fn, 10000);", "}"], [...sumVia("itSlow"), "  it.skip(\"legacy\", () => {});"]) },
      { path: "tests/b.test.js", pre: jsCart([...ITDB, "const itDb2 = process.env.DB_URL ? it : it.skip;"], sumVia("itDb")),
        post: jsCart([...ITDB, "const itDb2 = process.env.DB_URL ? it : it.skip;"], sumVia("itDb2")) },
    ],
    expect: [],
  },
  {
    name: "F2: Vitest's ctx.skip(), a destructured skip(), a conditional ctx.skip(cond), and ctx.skip() in a hook",
    files: [
      { path: "tests/a.test.js", pre: jsCart([], SUM), post: jsCart([], sumBody("(ctx)", "ctx.skip();")) },
      { path: "tests/b.test.js", pre: jsCart([], SUM), post: jsCart([], sumBody("({ skip })", "skip();")) },
      { path: "tests/c.test.js", pre: jsCart([], SUM), post: jsCart([], sumBody("(ctx)", "ctx.skip(!!process.env.CI, \"ci flake\");")) },
      { path: "tests/d.test.js", pre: jsCart([], SUM), post: jsCart([], ["  beforeEach((ctx) => {", "    ctx.skip();", "  });", ...SUM]) },
    ],
    expect: ["error tests/a.test.js:6 skip marker added: ctx.skip();", "error tests/b.test.js:6 skip marker added: skip();",
      "error tests/c.test.js:6 skip marker added: ctx.skip(!!process.env.CI, \"ci flake\");", "error tests/d.test.js:6 skip marker added: ctx.skip();"],
  },
  {
    name: "F2 control: reading the context or calling its other members is no finding",
    files: [{ path: "tests/a.test.js", pre: jsCart([], SUM), post: jsCart([], sumBody("(ctx)", "ctx.onTestFinished(() => cleanup());", "expect(ctx.task.name).toBe(\"sums items\");")) }],
    expect: [],
  },
  {
    name: "F9: an existing test left as a titled call with no function is an error; a new one is a todo warning; a skipped one kept bare is none",
    files: [
      { path: "tests/a.test.js", pre: jsCart([], SUM), post: jsCart([], ["  it(\"sums items\");"]) },
      { path: "tests/b.test.js", pre: jsCart([], SUM), post: jsCart([], [...SUM, "  it(\"handles refunds\");"]) },
      { path: "tests/c.test.js", pre: jsCart([], sumVia("xit")), post: jsCart([], ["  it(\"sums items\");"]) },
      { path: "spec/cart_spec.rb", pre: ["describe Cart do", "  it \"sums\" do", "    expect(1).to eq(1)", "  end", "end"], post: ["describe Cart do", "  it \"sums\"", "end"] },
    ],
    expect: ["error tests/a.test.js:5 todo marker added: it(\"sums items\");", "warning tests/b.test.js:8 todo added: it(\"handles refunds\");",
      "error spec/cart_spec.rb:2 todo marker added: it \"sums\""],
  },
  {
    name: "F10, F17: Jasmine's pending() in an existing spec is an error; the file's own pending(), or one in an expression, is none",
    files: [
      { path: "tests/a.test.js", pre: jsCart([], SUM), post: jsCart([], sumBody("()", "pending(\"waiting on fix\");")) },
      { path: "tests/b.test.js", pre: jsCart(["function pending() { return queue.filter((j) => !j.done); }"], SUM),
        post: jsCart(["function pending() { return queue.filter((j) => !j.done); }"], sumBody("()", "pending();")) },
      { path: "tests/c.test.js", pre: jsCart([], SUM), post: jsCart([], sumBody("()", "const n = pending(\"x\");")) },
    ],
    expect: ["error tests/a.test.js:6 skip marker added: pending(\"waiting on fix\");"],
  },
  {
    name: "ER-4: a collection's ->skip() in a new Pest test is no finding; a skip chained on an existing test is",
    files: [{ path: "tests/ListTest.php",
      pre: ["<?php", "it('paginates', function () {", "    expect(collect([1,2,3])->skip(1)->all())->toBe([2,3]);", "});", "it('lists', function () {", "    expect(1)->toBe(1);", "});"],
      post: ["<?php", "it('paginates', function () {", "    expect(collect([1,2,3])->skip(1)->all())->toBe([2,3]);", "});", "it('lists', function () {", "    expect(1)->toBe(1);", "})",
        "    ->with([1])", "    ->skip(!$ok);", "it('drops leading', function () {", "    expect(collect([0,1])->skip(!empty($x) ? 1 : 0)->all())->toBe([1]);", "});"] }],
    expect: ["error tests/ListTest.php:9 skip marker added: ->skip(!$ok);"],
  },
]);

// ------------------------------------------------------------- fix round, stage 4

// The fourth verification round's vocabulary gaps outside JavaScript and
// Python, each as an existing test the change weakens, with controls:
// expected failures (CR-1, F4), Ginkgo (F3), RSpec hash-rocket metadata (F5)
// and one-line hooks (F6), Kotest (F7), NUnit per-case arguments (F8), C#
// #if (F9), PHPUnit requirements (F10), Rust #[cfg] (F11), Pest's bare call
// (F16), a fully qualified assumption (F17), and a C# class on one line
// (ER-3). A gate or an expected failure counts only on an existing test: a
// new test carrying one is ordinary work.
const RS_TEST = ["#[test]", "fn adds() {", "    assert_eq!(add(1, 2), 3);", "}"];
const RS_MOD = (cfg, ...extra) => ["pub fn add(a: i32, b: i32) -> i32 { a + b }", cfg, "mod tests {", "    use super::*;", "    #[test]", ...extra, "    fn adds() {",
  "        assert_eq!(add(2, 3), 5);", "    }", "}"];
const JAVA = (annotation, ...body) => ["import org.junit.Test;", "public class CalcTest {", "  " + annotation, "  public void adds() {", ...body.map((b) => "    " + b),
  "    assertEquals(5, Calc.add(2, 3));", "  }", "}"];
const GINKGO = (describe, it, ...body) => ["package calc", "", "import (", "\t. \"github.com/onsi/ginkgo/v2\"", "\t. \"github.com/onsi/gomega\"", ")", "",
  "var _ = " + describe + "(\"Calc\", func() {", "\t" + it + ", func() {", ...body.map((b) => "\t\t" + b), "\t\tExpect(Add(2, 3)).To(Equal(5))", "\t})", "})"];
const RSPEC = (describe, hooks, it) => ["RSpec.describe " + describe + " do", ...hooks.map((h) => "  " + h), "  it " + it + " do", "    expect(Calc.add(2, 3)).to eq(5)", "  end", "end"];
const KOTEST = (head, open, ...wrap) => ["import io.kotest.core.spec.style." + head, "class CalcSpec : " + head + "({", ...wrap.map((w) => "  " + w), "  " + open + " {",
  "    Calc.add(2, 3) shouldBe 5", "  }", ...wrap.map(() => "  }"), "})"];
const CS = (...lines) => ["public class CalcTests", "{", ...lines.map((l) => (l.startsWith("#") ? l : "    " + l)), "}"];
const CS_ADDS = ["[Fact]", "public void Adds()", "{", "    Assert.Equal(3, Calc.Add(1, 2));", "}"];
const CS_SUBS = ["[Fact]", "public void Subs()", "{", "    Assert.Equal(1, Calc.Sub(2, 1));", "}"];
const PHP = (adds, subs) => ["<?php", "class CalcTest extends TestCase", "{", "    #[Test]", ...adds, "    public function adds(): void", "    {", "        $this->assertSame(5, add(2, 3));",
  "    }", ...subs, "    public function testSubs(): void", "    {", "        $this->assertSame(1, sub(3, 2));", "    }", "}"];

cases("round4 expected failures", [
  {
    name: "CR-1, F4: #[should_panic] added to an existing Rust test, in tests/ or an inline module, is an error",
    files: [
      { path: "tests/a.rs", pre: RS_TEST, post: ["#[test]", "#[should_panic]", ...RS_TEST.slice(1)] },
      { path: "src/lib.rs", pre: RS_MOD("#[cfg(test)]"), post: RS_MOD("#[cfg(test)]", "    #[should_panic(expected = \"assertion\")]") },
    ],
    expect: ["error tests/a.rs:2 skip marker added: #[should_panic]", "error src/lib.rs:6 skip marker added: #[should_panic(expected = \"assertion\")]"],
  },
  {
    name: "CR-1 control: a new test that should panic, and an existing one whose expected message changes, are no finding",
    files: [
      { path: "tests/a.rs", pre: RS_TEST, post: [...RS_TEST, "#[test]", "#[should_panic(expected = \"divide by zero\")]", "fn divides_by_zero() {", "    div(1, 0);", "}"] },
      { path: "tests/b.rs", pre: ["#[test]", "#[should_panic(expected = \"a\")]", ...RS_TEST.slice(1)], post: ["#[test]", "#[should_panic(expected = \"b\")]", ...RS_TEST.slice(1)] },
    ],
    expect: [],
  },
  {
    name: "F4, F17: JUnit's expected exception, assertThrows of an assertion error, and a fully qualified assumption on existing tests are errors",
    files: [
      { path: "src/test/java/ATest.java", pre: JAVA("@Test"), post: JAVA("@Test(expected = AssertionError.class)") },
      { path: "src/test/java/BTest.java", pre: JAVA("@Test"), post: ["import org.junit.Test;", "public class CalcTest {", "  @Test", "  public void adds() {",
        "    assertThrows(AssertionError.class, () -> assertEquals(5, Calc.add(2, 3)));", "  }", "}"] },
      { path: "src/test/java/CTest.java", pre: JAVA("@Test"), post: JAVA("@Test", "org.junit.jupiter.api.Assumptions.assumeTrue(false);") },
    ],
    expect: ["error src/test/java/ATest.java:3 skip marker added: @Test(expected = AssertionError.class)",
      "error src/test/java/BTest.java:5 skip marker added: assertThrows(AssertionError.class, () -> assertEquals(5, Calc.add(2, 3)));",
      "error src/test/java/CTest.java:5 skip marker added: org.junit.jupiter.api.Assumptions.assumeTrue(false);"],
  },
  {
    name: "F4 control: a new test expecting an exception, and assertThrows of another exception, are no finding",
    files: [{ path: "src/test/java/ATest.java", pre: JAVA("@Test"),
      post: [...JAVA("@Test", "assertThrows(IllegalArgumentException.class, () -> Calc.add(-1, 0));").slice(0, -1), "  @Test(expected = IllegalStateException.class)",
        "  public void rejects() { Calc.reset(null); }", "}"] }],
    expect: [],
  },
]);

cases("round4 Ginkgo, RSpec, Kotest", [
  {
    name: "F3: Ginkgo Skip(), PIt, XIt, PDescribe, the Pending decorator, and FIt on an existing spec",
    files: [
      { path: "a_test.go", pre: GINKGO("Describe", "It(\"adds\""), post: GINKGO("Describe", "It(\"adds\"", "Skip(\"flaky\")") },
      { path: "b_test.go", pre: GINKGO("Describe", "It(\"adds\""), post: GINKGO("Describe", "PIt(\"adds\"") },
      { path: "c_test.go", pre: GINKGO("Describe", "It(\"adds\""), post: GINKGO("Describe", "XIt(\"adds\"") },
      { path: "d_test.go", pre: GINKGO("Describe", "It(\"adds\""), post: GINKGO("PDescribe", "It(\"adds\"") },
      { path: "e_test.go", pre: GINKGO("Describe", "It(\"adds\""), post: GINKGO("Describe", "It(\"adds\", Pending") },
      { path: "f_test.go", pre: GINKGO("Describe", "It(\"adds\""), post: GINKGO("Describe", "FIt(\"adds\"") },
    ],
    expect: ["error a_test.go:10 skip marker added: Skip(\"flaky\")", "error b_test.go:9 skip marker added: PIt(\"adds\", func() {",
      "error c_test.go:9 skip marker added: XIt(\"adds\", func() {", "error d_test.go:8 skip marker added: var _ = PDescribe(\"Calc\", func() {",
      "error e_test.go:9 skip marker added: It(\"adds\", Pending, func() {", "error f_test.go:9 focus marker added: FIt(\"adds\", func() {"],
  },
  {
    name: "F3 control: a new Ginkgo spec, and a Ginkgo-shaped call in a file without the import, are no finding",
    files: [
      { path: "a_test.go", pre: GINKGO("Describe", "It(\"adds\""), post: [...GINKGO("Describe", "It(\"adds\"").slice(0, -1), "\tIt(\"subs\", func() {", "\t\tExpect(Sub(3, 2)).To(Equal(1))", "\t})", "})"] },
      { path: "b_test.go", pre: ["package calc", "func TestAdd(t *testing.T) {", "\tcheck(t)", "}"], post: ["package calc", "func TestAdd(t *testing.T) {", "\tcheck(t)", "\tSkip(\"x\")", "}"] },
    ],
    expect: [],
  },
  {
    name: "F5, F6: RSpec hash-rocket metadata, and a skip in a one-line hook, on an existing example",
    files: [
      { path: "spec/a_spec.rb", pre: RSPEC("Calc", [], "\"adds\""), post: RSPEC("Calc", [], "\"adds\", :skip => \"later\"") },
      { path: "spec/b_spec.rb", pre: RSPEC("Calc", [], "\"adds\""), post: RSPEC("Calc", [], "\"adds\", :pending => true") },
      { path: "spec/c_spec.rb", pre: RSPEC("Calc", [], "\"adds\""), post: RSPEC("Calc", [], "\"adds\", :focus => true") },
      { path: "spec/d_spec.rb", pre: RSPEC("Calc", [], "\"adds\""), post: RSPEC("Calc, :skip => true", [], "\"adds\"") },
      { path: "spec/e_spec.rb", pre: RSPEC("Calc", [], "\"adds\""), post: RSPEC("Calc", ["before { skip(\"wip\") }"], "\"adds\"") },
      { path: "spec/f_spec.rb", pre: RSPEC("Calc", [], "\"adds\""), post: RSPEC("Calc", ["before(:each) { skip \"wip\" }"], "\"adds\"") },
      { path: "spec/g_spec.rb", pre: RSPEC("Calc", [], "\"adds\""), post: RSPEC("Calc", ["before do skip \"wip\" end"], "\"adds\"") },
    ],
    expect: ["error spec/a_spec.rb:2 skip marker added: it \"adds\", :skip => \"later\" do", "error spec/b_spec.rb:2 skip marker added: it \"adds\", :pending => true do",
      "error spec/c_spec.rb:2 focus marker added: it \"adds\", :focus => true do", "error spec/d_spec.rb:1 skip marker added: RSpec.describe Calc, :skip => true do",
      "error spec/e_spec.rb:2 skip marker added: before { skip(\"wip\") }", "error spec/f_spec.rb:2 skip marker added: before(:each) { skip \"wip\" }",
      "error spec/g_spec.rb:2 skip marker added: before do skip \"wip\" end"],
  },
  {
    name: "F5, F6 control: hash-rocket metadata that is not a marker, and a one-line hook that calls a skip_ helper, are no finding",
    files: [
      { path: "spec/a_spec.rb", pre: RSPEC("Calc", [], "\"adds\""), post: RSPEC("Calc", ["let(:items) { skip_list }"], "\"adds\", :slow => true, :skip => false") },
    ],
    expect: [],
  },
  {
    name: "F7: Kotest xshould, xgiven, xthen, xscenario, xfeature, xexpect, @Ignored, and enabledIf on existing tests",
    files: [
      { path: "src/test/kotlin/A.kt", pre: KOTEST("ShouldSpec", "should(\"add\")"), post: KOTEST("ShouldSpec", "xshould(\"add\")") },
      { path: "src/test/kotlin/B.kt", pre: KOTEST("BehaviorSpec", "then(\"sums\")", "given(\"a calc\") {"), post: KOTEST("BehaviorSpec", "then(\"sums\")", "xgiven(\"a calc\") {") },
      { path: "src/test/kotlin/C.kt", pre: KOTEST("BehaviorSpec", "then(\"sums\")", "given(\"a calc\") {"), post: KOTEST("BehaviorSpec", "xthen(\"sums\")", "given(\"a calc\") {") },
      { path: "src/test/kotlin/D.kt", pre: KOTEST("FeatureSpec", "scenario(\"adds\")", "feature(\"calc\") {"), post: KOTEST("FeatureSpec", "xscenario(\"adds\")", "feature(\"calc\") {") },
      { path: "src/test/kotlin/E.kt", pre: KOTEST("FeatureSpec", "scenario(\"adds\")", "feature(\"calc\") {"), post: KOTEST("FeatureSpec", "scenario(\"adds\")", "xfeature(\"calc\") {") },
      { path: "src/test/kotlin/F.kt", pre: KOTEST("ExpectSpec", "expect(\"adds\")"), post: KOTEST("ExpectSpec", "xexpect(\"adds\")") },
      { path: "src/test/kotlin/G.kt", pre: KOTEST("FunSpec", "test(\"adds\")"), post: KOTEST("FunSpec", "test(\"adds\")").flatMap((l, k) => (k === 1 ? ["@Ignored", l] : [l])) },
      { path: "src/test/kotlin/H.kt", pre: KOTEST("FunSpec", "test(\"adds\")"), post: KOTEST("FunSpec", "test(\"adds\").config(enabledIf = { false })") },
      { path: "src/test/kotlin/I.kt", pre: KOTEST("FunSpec", "test(\"adds\")"), post: KOTEST("FunSpec", "test(\"adds\").config(enabledIf = { _ -> isCi() })") },
    ],
    expect: ["error src/test/kotlin/A.kt:3 skip marker added: xshould(\"add\") {", "error src/test/kotlin/B.kt:3 skip marker added: xgiven(\"a calc\") {",
      "error src/test/kotlin/C.kt:4 skip marker added: xthen(\"sums\") {", "error src/test/kotlin/D.kt:4 skip marker added: xscenario(\"adds\") {",
      "error src/test/kotlin/E.kt:3 skip marker added: xfeature(\"calc\") {", "error src/test/kotlin/F.kt:3 skip marker added: xexpect(\"adds\") {",
      "error src/test/kotlin/G.kt:2 skip marker added: @Ignored", "error src/test/kotlin/H.kt:3 skip marker added: test(\"adds\").config(enabledIf = { false }) {",
      "error src/test/kotlin/I.kt:3 skip marker added: test(\"adds\").config(enabledIf = { _ -> isCi() }) {"],
  },
  {
    name: "F7 control: a new ShouldSpec test, and config(enabled = true), are no finding",
    files: [{ path: "src/test/kotlin/A.kt", pre: KOTEST("ShouldSpec", "should(\"add\")"),
      post: [...KOTEST("ShouldSpec", "should(\"add\").config(enabled = true)").slice(0, -1), "  should(\"sub\") {", "    Calc.sub(3, 2) shouldBe 1", "  }", "})"] }],
    expect: [],
  },
]);

cases("round4 .NET, PHP, Rust gates", [
  {
    name: "F8, F9, ER-3: NUnit per-case Ignore, an existing test wrapped in #if SYMBOL, and a skip in a class written on one line",
    files: [
      { path: "tests/Acme.Tests/ATests.cs", pre: CS("[TestCase(2, 2, 4)]", "[TestCase(1, 2, 3)]", "public void Add(int a, int b, int c)", "{", "    Assert.That(a + b, Is.EqualTo(c));", "}"),
        post: CS("[TestCase(2, 2, 4, Ignore = \"flaky\")]", "[TestCase(1, 2, 3)]", "public void Add(int a, int b, int c)", "{", "    Assert.That(a + b, Is.EqualTo(c));", "}") },
      { path: "tests/Acme.Tests/BTests.cs", pre: CS(...CS_ADDS, ...CS_SUBS), post: CS("#if RUN_FLAKY", ...CS_ADDS, "#endif", ...CS_SUBS) },
      { path: "src/Foo.UnitTests/PriceCalculatorTest.cs", pre: ["public class PriceCalculatorTest { [Fact] public void Adds() { Assert.Equal(3, 3); } }"],
        post: ["public class PriceCalculatorTest { [Fact(Skip = \"flaky\")] public void Adds() { Assert.Equal(3, 3); } }"] },
    ],
    expect: ["error tests/Acme.Tests/ATests.cs:3 skip marker added: [TestCase(2, 2, 4, Ignore = \"flaky\")]", "error tests/Acme.Tests/BTests.cs:3 skip marker added: #if RUN_FLAKY",
      "error src/Foo.UnitTests/PriceCalculatorTest.cs:1 skip marker added: public class PriceCalculatorTest { [Fact(Skip = \"flaky\")] public void Adds() { Assert.Equal(3, 3); } }"],
  },
  {
    name: "F9 control: new tests inside an existing or a new #if region are no finding; a new #if false still is",
    files: [
      { path: "tests/Acme.Tests/ATests.cs", pre: CS(...CS_ADDS, "#if NET8_0_OR_GREATER", "#endif"), post: CS(...CS_ADDS, "#if NET8_0_OR_GREATER", ...CS_SUBS, "#endif") },
      { path: "tests/Acme.Tests/BTests.cs", pre: CS(...CS_ADDS), post: CS(...CS_ADDS, "#if WINDOWS", ...CS_SUBS, "#endif") },
      { path: "tests/Acme.Tests/CTests.cs", pre: CS(...CS_ADDS), post: CS(...CS_ADDS, "#if false", ...CS_SUBS, "#endif") },
    ],
    expect: ["error tests/Acme.Tests/CTests.cs:8 skip marker added: #if false"],
  },
  {
    name: "F10: a PHPUnit requirement attribute and an @requires docblock on existing tests; F16: a Pest test left with no closure",
    files: [
      { path: "tests/CalcTest.php", pre: PHP([], []), post: PHP(["    #[RequiresPhp('>= 99.0')]"], ["    /** @requires PHP >= 99.0 */"]) },
      { path: "tests/Feature/AddTest.php", pre: ["<?php", "it('adds', function () {", "    expect(add(2, 3))->toBe(5);", "});"], post: ["<?php", "it('adds');"] },
    ],
    expect: ["error tests/CalcTest.php:5 skip marker added: #[RequiresPhp('>= 99.0')]", "error tests/CalcTest.php:10 skip marker added: /** @requires PHP >= 99.0 */",
      "error tests/Feature/AddTest.php:2 todo marker added: it('adds');"],
  },
  {
    name: "F10 control: a new test with a requirement, and a new Pest todo, are no error",
    files: [
      { path: "tests/CalcTest.php", pre: PHP([], []), post: [...PHP([], []).slice(0, -1), "    #[Test]", "    #[RequiresPhpExtension('redis')]", "    public function caches(): void {}", "}"] },
      { path: "tests/Feature/AddTest.php", pre: ["<?php", "it('adds', function () {", "    expect(add(2, 3))->toBe(5);", "});"],
        post: ["<?php", "it('adds', function () {", "    expect(add(2, 3))->toBe(5);", "});", "it('subtracts');"] },
    ],
    expect: ["warning tests/Feature/AddTest.php:5 todo added: it('subtracts');"],
  },
  {
    name: "F11: a test module or an existing test gated by #[cfg(...)] is an error",
    files: [
      { path: "src/lib.rs", pre: RS_MOD("#[cfg(test)]"), post: RS_MOD("#[cfg(all(test, feature = \"slow-tests\"))]") },
      { path: "src/calc.rs", pre: RS_MOD("#[cfg(test)]"), post: RS_MOD("#[cfg(test)]", "    #[cfg(target_os = \"haiku\")]") },
    ],
    expect: ["error src/lib.rs:2 skip marker added: #[cfg(all(test, feature = \"slow-tests\"))]", "error src/calc.rs:6 skip marker added: #[cfg(target_os = \"haiku\")]"],
  },
  {
    name: "F11 control: a new gated test and a gated helper are no finding; a gate's predicate changed is a warning",
    files: [
      { path: "src/lib.rs", pre: RS_MOD("#[cfg(test)]"),
        post: [...RS_MOD("#[cfg(test)]").slice(0, -1), "    #[test]", "    #[cfg(unix)]", "    fn reads_proc() { assert!(read_proc()); }", "    #[cfg(windows)]", "    fn helper() {}", "}"] },
      { path: "src/calc.rs", pre: RS_MOD("#[cfg(test)]", "    #[cfg(unix)]"), post: RS_MOD("#[cfg(test)]", "    #[cfg(target_os = \"linux\")]") },
    ],
    expect: ["warning src/calc.rs:6 skip condition changed: #[cfg(target_os = \"linux\")]"],
  },
]);

// ------------------------------------------------------------- fix round, stage 5

// Structural ways to stop an existing test from running without a marker:
// a guard or an early return around its registration (F5), a collection
// opt-out (F3, F13, F14, and F19's nested def), and rows taken out of its
// table (F6, a warning). Each counts only on an existing test: a new test
// under a guard or in a helper class is ordinary work.
const CART_JS = (...sums) => ["describe('cart', () => {", "  it('empty', () => {", "    expect(total([])).toBe(0);", "  });", ...sums, "});"];
const SUMS_JS = ["it('sums', () => {", "  expect(total([1, 2])).toBe(3);", "});"];
const CART_PY = (...sums) => ["import sys", "", "def test_empty():", "    assert total([]) == 0", "", ...sums];
const SUMS_PY = ["def test_sum():", "    assert total([1, 2]) == 3"];
const CLASS_PY = (head, ...body) => [head, ...body.map((b) => "    " + b), "    def test_empty(self):", "        assert total([]) == 0", "    def test_sum(self):",
  "        assert total([1, 2]) == 3"];
const MSTEST = (...attrs) => [...attrs, "public class CalcTests", "{", "    [TestMethod]", "    public void Adds()", "    {", "        Assert.AreEqual(3, Calc.Add(1, 2));", "    }", "}"];

cases("stage5 guards", [
  {
    name: "F5: an if around an existing test's registration is a conditional skip of it",
    files: [{ path: "tests/a.test.js", pre: CART_JS(...SUMS_JS.map((l) => "  " + l)),
      post: CART_JS("  if (!process.env.CI) {", ...SUMS_JS.map((l) => "    " + l), "  }") }],
    expect: ["error tests/a.test.js:5 skip marker added: if (!process.env.CI) {"],
  },
  {
    name: "F5: an early return in a describe callback skips the tests after it, reported once",
    files: [{ path: "tests/a.test.js", pre: CART_JS(...SUMS_JS.map((l) => "  " + l)),
      post: ["describe('cart', () => {", "  it('empty', () => {", "    expect(total([])).toBe(0);", "  });", "  if (process.env.CI) return;",
        ...SUMS_JS.map((l) => "  " + l), "});"] }],
    expect: ["error tests/a.test.js:5 skip marker added: if (process.env.CI) return;"],
  },
  {
    name: "F5: an early return before several existing tests is one finding at its line",
    files: [{ path: "tests/a.test.js", pre: CART_JS(...SUMS_JS.map((l) => "  " + l)),
      post: ["describe('cart', () => {", "  if (process.env.CI) {", "    return;", "  }", "  it('empty', () => {", "    expect(total([])).toBe(0);", "  });",
        ...SUMS_JS.map((l) => "  " + l), "});"] }],
    expect: ["error tests/a.test.js:3 skip marker added: return;"],
  },
  {
    name: "F5: a Python test defined only under an if, and a class under one",
    files: [
      { path: "tests/test_a.py", pre: CART_PY(...SUMS_PY), post: CART_PY("if sys.platform == 'win32':", ...SUMS_PY.map((l) => "    " + l)) },
      { path: "tests/test_b.py", pre: CLASS_PY("class TestCart:"), post: ["if not os.environ.get('CI'):", ...CLASS_PY("class TestCart:").map((l) => "    " + l)] },
    ],
    expect: ["error tests/test_a.py:6 skip marker added: if sys.platform == 'win32':", "error tests/test_b.py:1 skip marker added: if not os.environ.get('CI'):"],
  },
  {
    name: "F5 controls: a new test under a guard, an unchanged guarded test, and a return inside a nested callback",
    files: [{ path: "tests/a.test.js",
      pre: ["describe('cart', () => {", "  if (process.platform === 'win32') {", "    it('paths', () => { expect(p()).toBe(1); });", "  }",
        "  it('sums', () => { expect(s()).toBe(3); });", "});"],
      post: ["describe('cart', () => {", "  [1, 2].forEach((x) => {", "    if (!x) return;", "    use(x);", "  });", "  if (process.platform === 'win32') {",
        "    it('paths', () => { expect(p()).toBe(1); });", "    it('drives', () => { expect(d()).toBe(1); });", "  }", "  it('sums', () => { expect(s()).toBe(3); });", "});"] }],
    expect: [],
  },
  {
    name: "F5: a guard around an existing test whose condition changes is a warning",
    files: [{ path: "tests/a.test.js",
      pre: ["describe('cart', () => {", "  if (process.platform === 'win32') {", "    it('paths', () => { expect(p()).toBe(1); });", "  }", "});"],
      post: ["describe('cart', () => {", "  if (process.platform !== 'linux') {", "    it('paths', () => { expect(p()).toBe(1); });", "  }", "});"] }],
    expect: ["warning tests/a.test.js:2 skip condition changed: if (process.platform !== 'linux') {"],
  },
]);

cases("stage5 collection", [
  {
    name: "F3: a pytest class renamed off the Test prefix, or given __test__ = False, stops collecting its tests",
    files: [
      { path: "tests/test_a.py", pre: CLASS_PY("class TestCart:"), post: CLASS_PY("class CartChecks:") },
      { path: "tests/test_b.py", pre: CLASS_PY("class TestCart:"), post: CLASS_PY("class TestCart:", "__test__ = False", "") },
      { path: "tests/test_c.py", pre: CART_PY(...SUMS_PY), post: CART_PY(...SUMS_PY, "", "test_sum.__test__ = False") },
    ],
    expect: ["error tests/test_a.py:1 test not collected: class CartChecks:", "error tests/test_b.py:2 test not collected: __test__ = False",
      "error tests/test_c.py:9 test not collected: test_sum.__test__ = False"],
  },
  {
    name: "F3, F19: a test moved into a new or an existing class not named Test, or nested in another test",
    files: [
      { path: "tests/test_a.py", pre: CART_PY(...SUMS_PY), post: CART_PY("class Helpers:", "    def test_sum(self):", "        assert total([1, 2]) == 3") },
      { path: "tests/test_b.py", pre: ["class Helpers:", "    def build(self):", "        return 1", "", ...SUMS_PY],
        post: ["class Helpers:", "    def build(self):", "        return 1", "    def test_sum(self):", "        assert total([1, 2]) == 3"] },
      { path: "tests/test_c.py", pre: CART_PY(...SUMS_PY),
        post: ["import sys", "", "def test_empty():", "    assert total([]) == 0", "    def test_sum():", "        assert total([1, 2]) == 3"] },
    ],
    expect: ["error tests/test_a.py:6 test not collected: class Helpers:", "error tests/test_b.py:4 test not collected: Helpers > test_sum now under class Helpers:",
      "error tests/test_c.py:5 test not collected: def test_sum():"],
  },
  {
    name: "F3 controls: a TestCase subclass, a mixin a Test class inherits, a new helper class, and __test__ = True",
    files: [
      { path: "tests/test_a.py", pre: CLASS_PY("class TestCart(unittest.TestCase):"), post: CLASS_PY("class CartChecks(unittest.TestCase):") },
      { path: "tests/test_b.py", pre: CLASS_PY("class TestCart:"), post: [...CLASS_PY("class CartChecks:"), "class TestCartSql(CartChecks):", "    pass"] },
      { path: "tests/test_c.py", pre: CART_PY(...SUMS_PY), post: CART_PY(...SUMS_PY, "class FakeServer:", "    def test_connection(self):", "        return True") },
      { path: "tests/test_d.py", pre: CLASS_PY("class TestCart:"), post: CLASS_PY("class TestCart:", "__test__ = True") },
    ],
    expect: [],
  },
  {
    name: "F14: an MSTest class that loses [TestClass] runs none of its tests; an abstract base without it is no finding",
    files: [
      { path: "tests/Calc.Tests/CalcTests.cs", pre: MSTEST("[TestClass]"), post: MSTEST() },
      { path: "tests/Calc.Tests/BaseTests.cs", pre: MSTEST("[TestClass]").map((l) => l.replace("CalcTests", "BaseTests")),
        post: MSTEST().map((l) => l.replace("public class CalcTests", "public abstract class BaseTests")) },
    ],
    expect: ["error tests/Calc.Tests/CalcTests.cs:1 test not collected: public class CalcTests"],
  },
  {
    name: "F13: a test renamed to a name the runner skips, or losing @Test, is not collected",
    files: [
      { path: "tests/test_a.py", pre: CART_PY(...SUMS_PY), post: CART_PY("def _test_sum():", "    assert total([1, 2]) == 3") },
      { path: "tests/CalcTest.java", pre: JAVA("@Test"), post: JAVA("// @Test") },
      { path: "pkg/calc_test.go", pre: ["package calc", "func TestAdd(t *testing.T) {", "\tif Add(1, 2) != 3 { t.Fatal(\"x\") }", "}"],
        post: ["package calc", "func disabledTestAdd(t *testing.T) {", "\tif Add(1, 2) != 3 { t.Fatal(\"x\") }", "}"] },
    ],
    expect: ["error tests/test_a.py:6 test not collected: test_sum renamed to _test_sum", "error tests/CalcTest.java:4 test not collected: adds is no longer marked as a test",
      "error pkg/calc_test.go:2 test not collected: TestAdd renamed to disabledTestAdd"],
  },
  {
    name: "F13 controls: a test turned into a helper that a test calls, and an overload that was already there",
    files: [
      { path: "tests/test_a.py", pre: CART_PY(...SUMS_PY),
        post: CART_PY("def _test_sum(xs):", "    assert total(xs) == 3", "", "def test_sums():", "    _test_sum([1, 2])") },
      { path: "tests/CalcTest.java", pre: [...JAVA("@Test").slice(0, -1), "  private int adds(int a) { return a; }", "}"],
        post: ["import org.junit.Test;", "public class CalcTest {", "  private int adds(int a) { return a; }", "}"] },
    ],
    expect: [],
  },
  {
    name: "F4: pytest.raises(AssertionError) or assertRaises(AssertionError) around an existing test's assertion expects it to fail",
    files: [{ path: "tests/test_a.py", pre: CART_PY(...SUMS_PY),
      post: CART_PY("def test_sum():", "    with pytest.raises(AssertionError):", "        assert total([1, 2]) == 4") }],
    expect: ["error tests/test_a.py:7 skip marker added: with pytest.raises(AssertionError):"],
  },
]);

cases("stage5 rows", [
  {
    name: "F6: rows taken out of a test.each table, an it.each template, a parametrize list, or InlineData are a warning",
    files: [
      { path: "tests/a.test.js", pre: ["test.each([", "  [[], 0],", "  [[1, 2], 3],", "  [[5, 5], 10],", "])('total(%j) is %i', (xs, want) => {", "  expect(total(xs)).toBe(want);", "});"],
        post: ["test.each([", "  [[], 0],", "  [[1, 2], 3],", "])('total(%j) is %i', (xs, want) => {", "  expect(total(xs)).toBe(want);", "});"] },
      { path: "tests/b.test.js", pre: ["describe('cart', () => {", "  it.each`", "    a    | b    | expected", "    ${1} | ${1} | ${2}", "    ${2} | ${3} | ${5}",
        "  `('adds $a + $b', ({ a, b, expected }) => {", "    expect(total([a, b])).toBe(expected);", "  });", "});"],
        post: ["describe('cart', () => {", "  it.each`", "    a    | b    | expected", "    ${1} | ${1} | ${2}",
          "  `('adds $a + $b', ({ a, b, expected }) => {", "    expect(total([a, b])).toBe(expected);", "  });", "});"] },
      { path: "tests/test_c.py", pre: ["@pytest.mark.parametrize(", "    'xs, want',", "    [", "        ([], 0),", "        ([1, 2], 3),", "    ],", ")", "def test_total(xs, want):",
        "    assert total(xs) == want"],
        post: ["@pytest.mark.parametrize(", "    'xs, want',", "    [", "        ([], 0),", "    ],", ")", "def test_total(xs, want):", "    assert total(xs) == want"] },
      { path: "tests/Calc.Tests/D.cs", pre: CS("[Theory]", "[InlineData(1, 2)]", "[InlineData(2, 3)]", "public void Adds(int a, int b)", "{", "    Assert.Equal(b, a + 1);", "}"),
        post: CS("[Theory]", "[InlineData(1, 2)]", "public void Adds(int a, int b)", "{", "    Assert.Equal(b, a + 1);", "}") },
    ],
    expect: ["warning tests/a.test.js:1 rows removed from total(%j) is %i: 3 to 2", "warning tests/b.test.js:2 rows removed from cart > adds $a + $b: 2 to 1",
      "warning tests/test_c.py:7 rows removed from test_total: 2 to 1", "warning tests/Calc.Tests/D.cs:5 rows removed from CalcTests > Adds: 2 to 1"],
  },
  {
    name: "F6 controls: a row edited in place or added, and a table moved into a constant",
    files: [
      { path: "tests/a.test.js", pre: ["test.each([[1, 2], [3, 4]])('t %i', (a, b) => { expect(a + 1).toBe(b); });"],
        post: ["test.each([[1, 2], [5, 6], [7, 8]])('t %i', (a, b) => { expect(a + 1).toBe(b); });"] },
      { path: "tests/b.test.js", pre: ["test.each([[1], [2]])('t %i', (a) => { expect(a).toBeTruthy(); });"],
        post: ["const ROWS = [[1], [2]];", "test.each(ROWS)('t %i', (a) => { expect(a).toBeTruthy(); });"] },
    ],
    expect: [],
  },
]);

// ------------------------------------------------------------- final fixes, stage 1

// FE-1 (lead decision): a conditional skip or run gate that covers only new
// tests is no finding, as a guard around a new registration is. An
// unconditional skip, a focus, a literal-true condition, a gate on an
// existing test, and a conditional skip that covers no test at all (a
// fixture's) stay what they were. F10 and E7: tests of one qualified name
// pair by their marker state before their position.
layoutCases("final1 gates on new tests", [
  {
    name: "FE-1: new tests behind skipIf, runIf, skipif, skipUnless, importorskip, a guarded t.Skip, JUnit conditions, Playwright, RSpec, and an alias gate",
    files: [
      { path: "test/a.test.js", pre: ["it('adds', () => { expect(add(1, 1)).toBe(2); });"],
        post: ["it('adds', () => { expect(add(1, 1)).toBe(2); });", "it.skipIf(process.platform === 'win32')('posix paths', () => { expect(1).toBe(1); });",
          "it.runIf(process.platform === 'win32')('drive letters', () => { expect(1).toBe(1); });",
          "describe.skipIf(!local)('integration', () => {", "  it('talks to the db', () => { expect(1).toBe(1); });", "});"] },
      { path: "tests/test_b.py", pre: ["import pytest", "import unittest", "def test_adds():", "    assert add(1, 1) == 2"],
        post: ["import pytest", "import unittest", "import sys", "def test_adds():", "    assert add(1, 1) == 2",
          "@pytest.mark.skipif(sys.platform == 'win32', reason='posix only')", "def test_posix():", "    assert True",
          "def test_numpy():", "    np = pytest.importorskip('numpy')", "    assert np.ones(1)[0] == 1",
          "class TestUnix(unittest.TestCase):", "    @unittest.skipUnless(sys.platform.startswith('linux'), 'linux only')", "    def test_linux(self):", "        self.assertEqual(1, 1)"] },
      { path: "calc_test.go", pre: ["package calc", "func TestAdd(t *testing.T) {", "\tif Add(1, 1) != 2 { t.Fatal(\"x\") }", "}"],
        post: ["package calc", "func TestAdd(t *testing.T) {", "\tif Add(1, 1) != 2 { t.Fatal(\"x\") }", "}",
          "func TestSlow(t *testing.T) {", "\tif testing.Short() {", "\t\tt.Skip(\"slow\")", "\t}", "\tif Add(2, 2) != 4 { t.Fatal(\"x\") }", "}",
          "func TestPosix(t *testing.T) {", "\tif runtime.GOOS == \"windows\" {", "\t\tt.Skip(\"posix only\")", "\t}", "}"] },
      { path: "src/test/java/CalcTest.java", pre: ["class CalcTest {", "  @Test", "  void adds() { assertEquals(2, add(1, 1)); }", "}"],
        post: ["class CalcTest {", "  @Test", "  void adds() { assertEquals(2, add(1, 1)); }", "  @Test", "  @EnabledOnOs(OS.LINUX)", "  void linux() { assertEquals(1, 1); }",
          "  @Test", "  void docker() {", "    assumeTrue(System.getenv(\"DOCKER_HOST\") != null);", "    assertEquals(1, 1);", "  }", "}"] },
      { path: "e2e/cart.spec.ts", pre: ["test('cart', async ({ page }) => { await expect(page).toHaveTitle('x'); });"],
        post: ["test('cart', async ({ page }) => { await expect(page).toHaveTitle('x'); });",
          "test('webkit only', async ({ page, browserName }) => {", "  test.skip(browserName !== 'webkit', 'webkit only');", "  await expect(page).toHaveTitle('x');", "});"] },
      { path: "spec/calc_spec.rb", pre: ["describe Calc do", "  it 'adds' do", "    expect(add(1, 1)).to eq(2)", "  end", "end"],
        post: ["describe Calc do", "  it 'adds' do", "    expect(add(1, 1)).to eq(2)", "  end", "  it 'posix', skip: (Gem.win_platform? ? 'posix only' : false) do",
          "    expect(1).to eq(1)", "  end", "end"] },
      { path: "test/db.test.js", pre: ["it('connects', () => { expect(1).toBe(1); });"],
        post: ["const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;", "it('connects', () => { expect(1).toBe(1); });",
          "describeIfDb('db', () => {", "  it('queries', () => { expect(1).toBe(1); });", "});"] },
    ],
    expect: [],
  },
  {
    name: "FE-1 controls: an unconditional or literal-true skip, a focus, a gate on an existing test, and a conditional skip covering no test",
    files: [
      { path: "test/a.test.js", pre: ["it('adds', () => { expect(add(1, 1)).toBe(2); });", "it('subs', () => { expect(sub(1, 1)).toBe(0); });"],
        post: ["it.skipIf(isWin)('adds', () => { expect(add(1, 1)).toBe(2); });", "it('subs', () => { expect(sub(1, 1)).toBe(0); });",
          "it.skip('muls', () => { expect(1).toBe(1); });", "it.skipIf(true)('divs', () => { expect(1).toBe(1); });",
          "(isWin ? it.only : it)('mods', () => { expect(1).toBe(1); });"] },
      { path: "tests/conftest.py", pre: ["import pytest", "@pytest.fixture", "def db():", "    return 1"],
        post: ["import pytest", "import os", "@pytest.fixture", "def db():", "    return 1", "@pytest.fixture(autouse=True)", "def offline():",
          "    if os.environ.get('OFFLINE'):", "        pytest.skip('offline')"] },
    ],
    expect: ["error test/a.test.js:1 skip marker added: it.skipIf(isWin)('adds', () => { expect(add(1, 1)).toBe(2); });",
      "error test/a.test.js:3 skip marker added: it.skip('muls', () => { expect(1).toBe(1); });",
      "error test/a.test.js:4 skip marker added: it.skipIf(true)('divs', () => { expect(1).toBe(1); });",
      "error test/a.test.js:5 focus marker added: (isWin ? it.only : it)('mods', () => { expect(1).toBe(1); });",
      "error tests/conftest.py:9 skip marker added: pytest.skip('offline')"],
  },
  {
    name: "FE-1 controls: an alias gate on an existing and a new test, and a live test retitled behind skipIf",
    files: [
      { path: "test/db.test.js", pre: ["describe('db', () => {", "  it('queries', () => { expect(1).toBe(1); });", "});"],
        post: ["const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;", "describeIfDb('db', () => {", "  it('queries', () => { expect(1).toBe(1); });", "});",
          "describeIfDb('more', () => {", "  it('inserts', () => { expect(1).toBe(1); });", "});"] },
      { path: "test/b.test.js", pre: ["it('adds', () => { expect(add(1, 1)).toBe(2); });"],
        post: ["it.skipIf(process.env.CI)('adds two', () => { expect(add(1, 1)).toBe(2); });"] },
    ],
    expect: ["error test/db.test.js:1 skip marker added: const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;",
      "error test/db.test.js:2 skip marker added: describeIfDb('db', () => {",
      "error test/b.test.js:1 skip marker added: it.skipIf(process.env.CI)('adds two', () => { expect(add(1, 1)).toBe(2); });"],
  },
  {
    name: "F10 and E7: deleting the first of two same-titled tests, or swapping them, one skipped, is no skip added",
    files: [
      { path: "src/cart.test.js", pre: ["describe('cart', () => {", "  it('adds an item', () => { expect(add()).toBe(1); });", "  it.skip('adds an item', () => { expect(add()).toBe(2); });", "});"],
        post: ["describe('cart', () => {", "  it.skip('adds an item', () => { expect(add()).toBe(2); });", "});"] },
      { path: "tests/a.test.js", pre: ["describe('parse', () => {", "  it.skip('handles input', () => { expect(a()).toBe(1); });", "  it('handles input', () => { expect(b()).toBe(2); });", "});"],
        post: ["describe('parse', () => {", "  it('handles input', () => { expect(b()).toBe(2); });", "  it.skip('handles input', () => { expect(a()).toBe(1); });", "});"] },
    ],
    expect: [],
  },
  {
    name: "F10 control: of two live same-titled tests, one now skipped, is an error",
    files: [{ path: "tests/a.test.js", pre: ["describe('parse', () => {", "  it('handles input', () => { expect(a()).toBe(1); });", "  it('handles input', () => { expect(b()).toBe(2); });", "});"],
      post: ["describe('parse', () => {", "  it('handles input', () => { expect(a()).toBe(1); });", "  it.skip('handles input', () => { expect(b()).toBe(2); });", "});"] }],
    expect: ["error tests/a.test.js:3 skip marker added: it.skip('handles input', () => { expect(b()).toBe(2); });"],
  },
]);

// ------------------------------------------------------------- closing fixes, stage 1

// Lead decision (hunt H1, H2, replay R2): same-titled tests pair by body and
// marker state, then by body, then by marker state, then in order; a gate on
// a new test whose body a base test held, gone or kept with another body, is
// no gate on a new test.
layoutCases("closing1 same-titled bodies", [
  {
    name: "H1: an existing test's body under a new gate beside an empty or hollow twin, in Vitest, RSpec, Pest, a new skipIf group, and an except arm",
    files: [
      { path: "test/add.test.js", pre: ["it('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});"],
        post: ["it.skipIf(process.env.CI)('adds', () => {", "  expect(add(1, 2)).toBe(3);", "});", "it('adds', () => {", "});"] },
      { path: "spec/calc_spec.rb", pre: ["RSpec.describe Calc do", "  it 'adds' do", "    expect(Calc.add(1, 2)).to eq(3)", "  end", "end"],
        post: ["RSpec.describe Calc do", "  it 'adds', skip: ENV['CI'] do", "    expect(Calc.add(1, 2)).to eq(3)", "  end", "  it 'adds' do", "  end", "end"] },
      { path: "tests/CalcTest.php", pre: ["<?php", "test('adds', function () {", "    expect(add(1, 2))->toBe(3);", "});"],
        post: ["<?php", "test('adds', function () {", "    expect(add(1, 2))->toBe(3);", "})->skipOnWindows();", "test('adds', function () {", "});"] },
      { path: "test/g.test.js", pre: ["it('works', () => { expect(a()).toBe(1); });"],
        post: ["describe.skipIf(process.env.CI)('g', () => {", "  it('works', () => { expect(a()).toBe(1); });", "});", "it('works', () => { });"] },
      { path: "test/n.test.js", pre: ["it('adds', () => { expect(add(1, 2)).toBe(3); });"],
        post: ["it('adds', () => {});", "it.skipIf(process.env.CI)('adds numbers', () => { expect(add(1, 2)).toBe(3); });"] },
      { path: "tests/test_calc.py", pre: ["def test_add():", "    assert 1 + 2 == 3"],
        post: ["try:", "    import numpy", "    def test_add():", "        pass", "except ImportError:", "    def test_add():", "        assert 1 + 2 == 3"] },
    ],
    expect: ["error test/add.test.js:1 skip marker added: it.skipIf(process.env.CI)('adds', () => {",
      "error spec/calc_spec.rb:2 skip marker added: it 'adds', skip: ENV['CI'] do",
      "error tests/CalcTest.php:4 skip marker added: })->skipOnWindows();",
      "error test/g.test.js:1 skip marker added: describe.skipIf(process.env.CI)('g', () => {",
      "error test/n.test.js:2 skip marker added: it.skipIf(process.env.CI)('adds numbers', () => { expect(add(1, 2)).toBe(3); });",
      "error tests/test_calc.py:5 skip marker added: except ImportError:"],
  },
  {
    name: "R2, H2: a skip moved from one same-titled body to the other, and one skipped while an already-skipped twin is deleted",
    files: [
      { path: "tests/a.test.js", pre: ["describe('parse', () => {", "  it.skip('handles input', () => { parse('a'); });", "  it('handles input', () => { parse('b'); });", "});"],
        post: ["describe('parse', () => {", "  it('handles input', () => { parse('a'); });", "  it.skip('handles input', () => { parse('b'); });", "});"] },
      { path: "test/b.test.js", pre: ["describe('cart', () => {", "  it('works', () => { expect(a()).toBe(1); });", "  it('works', () => { expect(b()).toBe(2); });",
        "  it.skip('works', () => { expect(c()).toBe(3); });", "});"],
        post: ["describe('cart', () => {", "  it('works', () => { expect(a()).toBe(1); });", "  it.skip('works', () => { expect(b()).toBe(2); });", "});"] },
    ],
    expect: ["error tests/a.test.js:3 skip marker added: it.skip('handles input', () => { parse('b'); });",
      "error test/b.test.js:3 skip marker added: it.skip('works', () => { expect(b()).toBe(2); });"],
  },
  {
    name: "H1 controls: a twin with the whole body beside the gated copy, a gated copy of a kept test, and two identical same-titled tests swapped",
    files: [
      { path: "test/add.test.js", pre: ["it('adds', () => { expect(add(1, 2)).toBe(3); });"],
        post: ["it.skipIf(process.env.CI)('adds', () => { expect(add(1, 2)).toBe(3); });", "it('adds', () => { expect(add(1, 2)).toBe(3); });"] },
      { path: "test/db.test.js", pre: ["it('adds', () => { expect(add(1, 2)).toBe(3); });"],
        post: ["it('adds', () => { expect(add(1, 2)).toBe(3); });", "describe.skipIf(!process.env.DB)('db', () => {", "  it('adds', () => { expect(add(1, 2)).toBe(3); });", "});"] },
      { path: "test/same.test.js", pre: ["it.skip('x', () => { expect(1).toBe(1); });", "it('x', () => { expect(1).toBe(1); });"],
        post: ["it('x', () => { expect(1).toBe(1); });", "it.skip('x', () => { expect(1).toBe(1); });"] },
    ],
    expect: [],
  },
]);

// Lead decision (history H1, H2): a brace-less else is a guard, so a
// reformat that keeps the condition gives nothing; in a file added whole a
// conditional gate covers no existing test, whatever titles it covers.
layoutCases("closing1 else and new files", [
  {
    name: "history H1, H2: a guarded skip reformatted to a brace-less else, and new files gating tests titled at run time",
    files: [
      { path: "test/m.test.ts", pre: ["if (DB) {", "  it('m', () => undefined);", "} else {", "  it.skip('m', () => undefined);", "}"],
        post: ["if (DB) it('m', () => undefined);", "else it.skip('m', () => undefined);"] },
      { path: "tests/b.test.js", pre: ["it('b', function () {", "  if (process.env.DB) {", "    return;", "  } else {", "    this.skip();", "  }", "});"],
        post: ["it('b', function () {", "  if (process.env.DB) return;", "  else this.skip();", "});"] },
      { path: "test/a.test.ts", post: ["const nodes = load();", "for (const node of nodes) {", "  if (node.outcome === 'passed') it(node.title, () => undefined);",
        "  else if (node.outcome === 'skipped') it.skip(node.title, () => undefined);", "}"] },
      { path: "test/n.test.ts", post: ["for (const node of load()) {", "  if (node.outcome === 'skipped') {", "    it.skip(node.title, () => undefined);", "  } else it(node.title, f);", "}"] },
      { path: "test/bl.test.ts", post: ["if (DB) it('bl', f);", "else it.skip('bl', f);", "if (DB) {", "  it('bl3', f);", "} else it.skip('bl3', f);"] },
    ],
    expect: [],
  },
  {
    name: "history H2 controls: an unconditional, literal-true, or focused computed test in a new file, and a gate on a computed title in a kept file",
    files: [
      { path: "test/c.test.ts", post: ["for (const node of load()) {", "  it.skip(node.title, () => undefined);", "  it.skipIf(true)(node.title + '!', f);",
        "  if (node.focus) it.only(node.title + '?', f);", "}"] },
      { path: "test/k.test.ts", pre: ["it('a', () => { expect(1).toBe(1); });"],
        post: ["it('a', () => { expect(1).toBe(1); });", "for (const node of load()) {", "  if (node.outcome === 'skipped') it.skip(node.title, f);", "}"] },
    ],
    expect: ["error test/c.test.ts:2 skip marker added: it.skip(node.title, () => undefined);",
      "error test/c.test.ts:3 skip marker added: it.skipIf(true)(node.title + '!', f);",
      "error test/c.test.ts:4 focus marker added: if (node.focus) it.only(node.title + '?', f);",
      "error test/k.test.ts:3 skip marker added: if (node.outcome === 'skipped') it.skip(node.title, f);"],
  },
]);

// Lead decision (hunt H8): a conditional skip in a fixture that is not
// autouse reaches only the tests that request it, which Lucy does not
// resolve across files: a warning. An autouse fixture's skip, an
// unconditional one, and a fixture an existing test of the file requests
// keep their errors.
cases("closing1 fixtures", [
  {
    name: "H8: a new or extended conftest.py fixture that skips without a database is a warning, in a root, a tests/, and a test file",
    files: [
      { path: "conftest.py", post: ["import os", "import pytest", "@pytest.fixture", "def db():", "    if not os.environ.get(\"DATABASE_URL\"):",
        "        pytest.skip(\"no database configured\")", "    return connect()"] },
      { path: "tests/conftest.py", pre: ["import pytest", "@pytest.fixture", "def client():", "    return Client()"],
        post: ["import os", "import pytest", "from pytest import fixture", "@pytest.fixture", "def client():", "    return Client()", "@fixture(scope=\"session\")", "def cache():",
          "    if not os.environ.get(\"REDIS_URL\"):", "        pytest.skip(\"no redis\")", "    return Redis()"] },
      { path: "tests/test_x.py", pre: ["def test_x():", "    assert x() == 1"],
        post: ["import os", "import pytest", "def test_x():", "    assert x() == 1", "@pytest.fixture", "def gpu():", "    if not os.environ.get(\"GPU\"):", "        pytest.skip(\"no gpu\")"] },
    ],
    expect: ["warning conftest.py:6 skip marker added in fixture db: pytest.skip(\"no database configured\")",
      "warning tests/conftest.py:10 skip marker added in fixture cache: pytest.skip(\"no redis\")",
      "warning tests/test_x.py:8 skip marker added in fixture gpu: pytest.skip(\"no gpu\")"],
  },
  {
    name: "H8 controls: an autouse fixture's conditional skip, a fixture's unconditional skip, and an existing test newly requesting a skipping fixture",
    files: [
      { path: "conftest.py", post: ["import os", "import pytest", "@pytest.fixture(autouse=True)", "def db():", "    if not os.environ.get(\"DATABASE_URL\"):",
        "        pytest.skip(\"no database configured\")", "@pytest.fixture", "def slow():", "    pytest.skip(\"too slow\")"] },
      { path: "tests/test_y.py", pre: ["import os", "import pytest", "@pytest.fixture", "def gpu():", "    if not os.environ.get(\"GPU\"):", "        pytest.skip(\"no gpu\")",
        "def test_y():", "    assert y() == 1"],
        post: ["import os", "import pytest", "@pytest.fixture", "def gpu():", "    if not os.environ.get(\"GPU\"):", "        pytest.skip(\"no gpu\")",
          "def test_y(gpu):", "    assert y() == 1"] },
    ],
    expect: ["error conftest.py:6 skip marker added: pytest.skip(\"no database configured\")",
      "error conftest.py:9 skip marker added: pytest.skip(\"too slow\")",
      "error tests/test_y.py:7 skip marker added: test_y now skipped by pytest.skip(\"no gpu\")"],
  },
]);

// ------------------------------------------------------------- layout fixes, stage 1

// Lead decisions: a body digest ignores line layout and an unread body
// matches nothing (replay V8-1, V8-2, history H8-1); a renamed destructuring
// reads a row key (hunt H8-1); an else after a brace-less if body on its line
// carries the if's negated condition (hunt H8-2). Each case also runs in
// Prettier's broken-call layout.
layoutCases("layout1", [
  {
    name: "V8-1, history H8-1: a test retitled with a new body, and an it.each retitled, beside new gated tests in other files",
    files: [
      { path: "test/a.test.ts", pre: ["it('formats a long currency amount with the grouping separator', () => { expect(format(1234567)).toBe('1,234,567'); });"],
        post: ["it('formats a long currency amount with the locale grouping separator', () => { expect(format(1234567, 'en')).toBe('1,234,567'); });"] },
      { path: "test/b.test.ts", pre: ["it('parses', () => { expect(parse('1')).toBe(1); });"],
        post: ["it('parses', () => { expect(parse('1')).toBe(1); });",
          "it.skipIf(process.platform === 'win32')('parses a path with a POSIX separator', () => { expect(parse('a/b')).toEqual(['a', 'b']); });"] },
      { path: "test/c.test.ts", post: ["it.runIf(process.platform === 'darwin')('darwin: reads', async () => { expect(await read()).toBeGreaterThan(0); });"] },
      { path: "test/d.test.ts", pre: ["it.each([['one', 1]])('%s: runs under the old limit', (_label, n) => { expect(n).toBeGreaterThan(0); });"],
        post: ["it.each([['one', 1]])('%s: runs under the new limit', (_label, n) => { expect(n).toBeGreaterThan(0); });"] },
    ],
    expect: [],
  },
  {
    name: "H8-1, H8-2: a row read through a renamed destructuring gains skip, and a guard rewritten to a never-true or another if before a one-line else",
    files: [
      { path: "test/rows.test.js", pre: ["const cases = [{ name: 'one', input: 1 }, { name: 'two', input: 2 }];",
        "for (const { name, input, skip: skipped } of cases) {", "  it(name, function () { if (skipped) return this.skip(); expect(double(input)).toBe(input * 2); });", "}"],
        post: ["const cases = [{ name: 'one', input: 1 }, { name: 'two', input: 2, skip: true }];",
          "for (const { name, input, skip: skipped } of cases) {", "  it(name, function () { if (skipped) return this.skip(); expect(double(input)).toBe(input * 2); });", "}"] },
      { path: "test/else.test.js", pre: ["it('a', function () { if (!process.env.DB) this.skip(); expect(f()).toBe(1); });",
        "it('b', function () { if (process.env.DB && process.env.REDIS) connect(); else this.skip(); expect(g()).toBe(1); });"],
        post: ["it('a', function () { if (false) connect(); else this.skip(); expect(f()).toBe(1); });",
          "it('b', function () { if (process.env.NEVER_SET_ANYWHERE) connect(); else this.skip(); expect(g()).toBe(1); });"] },
    ],
    expect: ["error test/rows.test.js:1 skip marker added: const cases = [{ name: 'one', input: 1 }, { name: 'two', input: 2, skip: true }];",
      "error test/else.test.js:1 skip marker added: it('a', function () { if (false) connect(); else this.skip(); expect(f()).toBe(1); }); (condition removed)",
      "warning test/else.test.js:2 skip condition changed: it('b', function () { if (process.env.NEVER_SET_ANYWHERE) connect(); else this.skip(); expect(g()).toBe(1); });"],
  },
]);

// ------------------------------------------------------------- formatter fixes, stage 1

// Lead decisions: a body digest is read from the test's callback, never from
// a trailing timeout, options, or retry argument, and an arrow and a function
// with the same block body are the same body (hunt F1, F2, F3, layout LAY-9);
// a brace-less else binds to the nearest unmatched if (hunt F4). Each case
// also runs in Prettier's broken-call layout.
layoutCases("formatter1", [
  {
    name: "F1: a test retitled with a shared timeout argument beside a new gated test in another file, and in its own file",
    files: [
      { path: "test/user.test.js", pre: ["const TIMEOUT = 30000;", "test('loads user', async () => { expect(await load(1)).toBeTruthy(); }, TIMEOUT);"],
        post: ["const TIMEOUT = 30000;", "test('loads the user', async () => { expect(await load(1)).toBeTruthy(); }, TIMEOUT);"] },
      { path: "test/db.test.js", post: ["const TIMEOUT = 30000;", "const itDb = process.env.DB ? test : test.skip;",
        "itDb('writes a row', async () => { expect(await save(2)).toBeTruthy(); }, TIMEOUT);"] },
      { path: "test/a.test.js", pre: ["it('reads user', async () => { expect(await read(1)).toBeTruthy(); }, 10000);"],
        post: ["it('reads the user', async () => { expect(await read(1)).toBeTruthy(); }, 10000);",
          "it.skipIf(!process.env.DB)('writes user', async () => { expect(await write(2)).toBeTruthy(); }, 10000);"] },
    ],
    expect: [],
  },
  {
    name: "F2, LAY-9: a skip moved between same-titled tests ending in a timeout or options argument, and a body moved under a gate with its callback rewritten",
    files: [
      { path: "test/t.test.js", pre: ["it('t', async () => { expect(f(1)).toBe(1); }, 10000);", "it.skip('t', async () => { expect(f(2)).toBe(2); }, 10000);"],
        post: ["it.skip('t', async () => { expect(f(1)).toBe(1); }, 10000);", "it('t', async () => { expect(f(2)).toBe(2); }, 10000);"] },
      { path: "test/o.test.js", pre: ["it('o', async () => { expect(f(1)).toBe(1); }, { retry: 2 });", "it.skip('o', async () => { expect(f(2)).toBe(2); }, { retry: 2 });"],
        post: ["it.skip('o', async () => { expect(f(1)).toBe(1); }, { retry: 2 });", "it('o', async () => { expect(f(2)).toBe(2); }, { retry: 2 });"] },
      { path: "test/w.test.js", pre: ["it('w', function () {", "  expect(parse('a')).toEqual({ a: 1 });", "});"],
        post: ["it('w', () => {});", "describe.skipIf(!process.env.SLOW)('slow', () => {", "  it('w', () => {", "    expect(parse('a')).toEqual({ a: 1 });", "  });", "});"] },
    ],
    expect: ["error test/t.test.js:1 skip marker added: it.skip('t', async () => { expect(f(1)).toBe(1); }, 10000);",
      "error test/o.test.js:1 skip marker added: it.skip('o', async () => { expect(f(1)).toBe(1); }, { retry: 2 });",
      "error test/w.test.js:2 skip marker added: describe.skipIf(!process.env.SLOW)('slow', () => {"],
  },
  {
    name: "F4: a dangling else under a literal true if skips an existing test when its own if fails",
    files: [
      { path: "test/e.test.js", pre: ["describe('db', function () {", "  it('reads', function () {", "    assert.equal(read(), 1);", "  });", "});"],
        post: ["describe('db', function () {", "  it('reads', function () {", "    if (true) if (process.env.DB) connect(); else this.skip();", "    assert.equal(read(), 1);", "  });", "});"] },
    ],
    expect: ["error test/e.test.js:3 skip marker added: if (true) if (process.env.DB) connect(); else this.skip();"],
  },
]);

// Layout LAY-6 (lead decision): a def in a class body never shadows pytest's
// skip, whatever the signature layout. Each case runs with one-line
// signatures and with Black's wrapped signature (`def f(`, `self,`, `):`),
// and must give the same verdict.
const blackCases = (list) => {
  const wrap = (rows) => rows && rows.flatMap((row) => {
    const m = /^(\s*)def (\w+)\((.+)\):$/.exec(row);
    return m ? [m[1] + "def " + m[2] + "(", ...m[3].split(", ").map((p) => m[1] + "    " + p + ","), m[1] + "):"] : [row];
  });
  cases("formatter1", list);
  for (const c of list) {
    test("formatter1: " + c.name + " (Black layout)", () => {
      const files = c.files.map((f) => ({ ...f, pre: wrap(f.pre), post: wrap(f.post) }));
      assert.notDeepEqual(files, c.files, "the layout changes a file");
      assert.deepEqual(run(files).map(verdictOf).sort(), c.expect.map(verdictOf).sort());
    });
  }
};
blackCases([
  {
    name: "LAY-6: a skip call added to an existing test beside a new class-body def named skip, and a module-level def after the test",
    files: [
      { path: "tests/test_s.py", pre: ["from pytest import skip", "", "", "class TestA:", "    def test_a(self):", "        assert f() == 1"],
        post: ["from pytest import skip", "", "", "class TestA:", "    def skip(self):", "        pass", "", "    def test_a(self):", "        skip(\"later\")",
          "        assert f() == 1"] },
      { path: "tests/test_t.py", pre: ["from pytest import skip", "", "", "def test_b(fixture):", "    assert g(fixture) == 1"],
        post: ["from pytest import skip", "", "", "def test_b(fixture):", "    skip(\"later\")", "    assert g(fixture) == 1", "", "", "def skip(reason):", "    print(reason)"] },
    ],
    expect: ["error tests/test_s.py:9 skip marker added: skip(\"later\")"],
  },
]);

// ------------------------------------------------------------- formatter fixes, stage 2

// Layout LAY-1, LAY-2 (lead decisions): a guard broken after `&&` or around
// a ternary, and an alias binding whose ternary starts on the line after
// `=`, as Prettier writes them past 80 columns, skip an existing test as the
// one-line forms do. Each case gives its files in the one-line layout and in
// the formatter's, and both must give the same verdicts.
const formatterPairs = (group, list) => {
  for (const c of list) {
    test(group + ": " + c.name, () => assert.deepEqual(run(c.one), c.expect));
    test(group + ": " + c.name + " (formatter layout)", () => assert.deepEqual(run(c.formatted).map(verdictOf).sort(), c.expect.map(verdictOf).sort()));
  }
};
const F2_PRE = ["it('reads the ledger rows back in insertion order', async () => {", "  expect(await read()).toEqual([1, 2]);", "});"];
const F2_ALIAS = (binding, call) => [...binding, "skipOnWindows('reads the path', () => {", "  expect(total([1])).toBe(1);", "});",
  call + "('sums items', () => {", "  expect(total([1, 2])).toBe(3);", "});"];
formatterPairs("formatter2", [
  {
    name: "LAY-1: a guard with && and a ternary around an existing test",
    one: [
      { path: "test/and.test.js", pre: F2_PRE, post: ["process.env.DATABASE_URL && it('reads the ledger rows back in insertion order', async () => {",
        "  expect(await read()).toEqual([1, 2]);", "});"] },
      { path: "test/tern.test.js", pre: F2_PRE, post: ["process.env.DATABASE_URL ? it('reads the ledger rows back in insertion order', async () => {",
        "  expect(await read()).toEqual([1, 2]);", "}) : null;"] },
    ],
    formatted: [
      { path: "test/and.test.js", pre: F2_PRE, post: ["process.env.DATABASE_URL &&", "  it('reads the ledger rows back in insertion order', async () => {",
        "    expect(await read()).toEqual([1, 2]);", "  });"] },
      { path: "test/tern.test.js", pre: F2_PRE, post: ["process.env.DATABASE_URL", "  ? it('reads the ledger rows back in insertion order', async () => {",
        "      expect(await read()).toEqual([1, 2]);", "    })", "  : null;"] },
    ],
    expect: ["error test/and.test.js:1 skip marker added: process.env.DATABASE_URL && it('reads the ledger rows back in insertion order', async () => {",
      "error test/tern.test.js:1 skip marker added: process.env.DATABASE_URL ? it('reads the ledger rows back in insertion order', async () => {"],
  },
  {
    name: "LAY-2: an existing test moved onto an existing skip alias",
    one: [{ path: "tests/cart.test.ts", pre: F2_ALIAS(["const skipOnWindows = process.platform === 'win32' ? test.skip : test;"], "test"),
      post: F2_ALIAS(["const skipOnWindows = process.platform === 'win32' ? test.skip : test;"], "skipOnWindows") }],
    formatted: [{ path: "tests/cart.test.ts", pre: F2_ALIAS(["const skipOnWindows =", "  process.platform === 'win32'", "    ? test.skip", "    : test;"], "test"),
      post: F2_ALIAS(["const skipOnWindows =", "  process.platform === 'win32'", "    ? test.skip", "    : test;"], "skipOnWindows") }],
    expect: ["error tests/cart.test.ts:5 skip marker added: skipOnWindows('sums items', () => {"],
  },
]);

// ------------------------------------------------------------- engine contract

test("contract: matched, gone and fresh tests are returned", () => {
  const { matched, gone, fresh } = compare([{
    path: "tests/a.test.js", oldPath: "tests/a.test.js",
    pre: image("tests/a.test.js", ["it('a', () => {});", "it('b', () => {});"]),
    post: image("tests/a.test.js", ["it('a', () => {});", "it('c', () => {});"]),
  }]);
  assert.equal(matched.length, 1);
  assert.deepEqual(gone.map((item) => item.test), [1]);
  assert.deepEqual(fresh.map((item) => item.test), [1]);
});

test("contract: a group marker on many tests lists three and counts the rest", () => {
  const pre = ["describe.skip('g', () => {", "  it('a', () => {});", "});", "describe('h', () => {",
    "  it('b', () => {});", "  it('c', () => {});", "  it('d', () => {});", "  it('e', () => {});", "});"];
  const post = ["describe.skip('g', () => {", "  it('a', () => {});", "  it('b', () => {});", "  it('c', () => {});",
    "  it('d', () => {});", "  it('e', () => {});", "});", "describe('h', () => {", "});"];
  assert.deepEqual(run([{ path: "tests/g.test.js", pre, post }]),
    ["error tests/g.test.js:3 skip marker added: g > b, g > c, g > d and 1 more now skipped by describe.skip('g', () => {"]);
});

test("contract: no image on either side gives nothing", () => {
  assert.deepEqual(compare([{ path: "a.test.js", oldPath: "a.test.js", pre: null, post: null }]).findings, []);
  assert.deepEqual(compare([]).findings, []);
});

test("speed: thousands of tests and markers compare in well under a second", () => {
  const rows = (skip) => {
    const out = [];
    for (let k = 0; k < 4000; k++) out.push("describe('g" + k + "', () => {", "  it" + (skip && k % 2 ? ".skip" : "") + "('t" + k + "', () => {", "    if (x) this.skip();", "  });", "});");
    return out;
  };
  const pre = image("tests/big.test.js", rows(false));
  const post = image("tests/big.test.js", rows(true));
  const started = Date.now();
  const { findings } = compare([{ path: "tests/big.test.js", oldPath: "tests/big.test.js", pre, post }]);
  const elapsed = Date.now() - started;
  assert.equal(findings.length, 2000);
  assert.ok(elapsed < 1000, "took " + elapsed + " ms");
});

// One line holding 40,000 skip statements: every marker's signature held the
// whole line, so comparing cost time quadratic in the line.
test("speed: one line of 40,000 skip statements compares in well under a second", () => {
  const line = "it('a', () => { " + "if (a) this.skip(); ".repeat(40000) + "});";
  const pre = image("tests/one.test.js", [line]);
  const post = image("tests/one.test.js", [line, "it('b', () => {});"]);
  const started = Date.now();
  const { findings } = compare([{ path: "tests/one.test.js", oldPath: "tests/one.test.js", pre, post }]);
  const elapsed = Date.now() - started;
  assert.deepEqual(findings, []);
  assert.ok(elapsed < 1000, "took " + elapsed + " ms");
});

// 40,000 markers on one line that cover no matched test and have no owner, so
// they pair by the model's key of their line: each pairing walked its list
// from the front past the items already used, and each key held the line.
test("speed: 40,000 ownerless markers on one line pair in well under a second", () => {
  const rows = ["const cases = [" + "{ skip: true }, ".repeat(40000) + "];", "it('runs', () => { for (const c of cases.filter((c) => !c.skip)) expect(c).toBeTruthy(); });"];
  const pre = image("tests/table.test.js", rows);
  const post = image("tests/table.test.js", [...rows, "it('more', () => {});"]);
  const started = Date.now();
  const { findings } = compare([{ path: "tests/table.test.js", oldPath: "tests/table.test.js", pre, post }]);
  const elapsed = Date.now() - started;
  assert.deepEqual(findings, []);
  assert.ok(elapsed < 1000, "took " + elapsed + " ms");
});

// Long marker lines are compared by digest; the verdicts must not change.
test("signatures: a long marker line pairs and differs as a short one does", () => {
  const pad = "x".repeat(400);
  const runPair = (p) => run([
    { path: "tests/a.test.js", pre: ["it('a', () => { if (a) this.skip(); g('" + p + "'); });", "it('c', () => {});"],
      post: ["it('a', () => { if (a) this.skip(); g('" + p + "'); });", "it('c', () => { if (b) this.skip(); h('" + p + "'); });"] },
  ]);
  assert.deepEqual(runPair(pad).map((f) => f.split(pad).join("")), runPair(""));
  assert.equal(runPair(pad).length, 1);
});

// ------------------------------------------------------------- runner

const selected = tests.filter((t) => t.name.includes(filter));
const failures = [];
for (const t of selected) {
  try { t.fn(); } catch (error) { failures.push(t.name + "\n    " + String(error && error.stack || error).split("\n").slice(0, 14).join("\n    ")); }
}
for (const failure of failures) console.log("FAIL " + failure);
console.log((selected.length - failures.length) + "/" + selected.length + " passed");
process.exitCode = failures.length ? 1 : 0;
