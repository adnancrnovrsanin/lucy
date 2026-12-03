#!/usr/bin/env node
// model-tests.mjs : unit tests for scripts/lib/model.mjs, the declaration,
// scope, and marker model of test-integrity.mjs. Zero dependencies, no git,
// table-driven, one family at a time.
//
//   node tests/model-tests.mjs            run all
//   node tests/model-tests.mjs python     run tests whose name contains "python"
//
// Prints "N/N passed" on success.

import assert from "node:assert/strict";
import { scan } from "../scripts/lib/scan.mjs";
import { classifyCondition, definitions, model, normalizeCondition } from "../scripts/lib/model.mjs";

const filter = process.argv[2] || "";
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const build = (path, lines) => model(scan(lines.join("\n") + "\n", path), path);

// A declaration as "kind qname start-end"; helpers and hooks show their name.
const showDecl = (d) => `${d.kind} ${d.qname || d.name || "?"} ${d.line}-${d.end}`;
function ownerName(result, owner) {
  if (owner === null) return "none";
  if (owner === "module") return "module";
  const d = result.decls[owner];
  return d.qname || d.name || d.kind + "@" + d.line;
}
// A marker as "kind/form line owner [via x] [if condition]".
const showMarker = (result, m) => `${m.kind}/${m.form} ${m.line} ${ownerName(result, m.owner)}` +
  (m.via ? " via " + m.via : "") + (m.conditional ? " if " + m.condition : "");

// Each case: a name, a path, the image's lines, and optionally the exact
// declarations and markers it must yield (in line order).
function cases(family, list) {
  for (const c of list) {
    test(`${family}: ${c.name}`, () => {
      const result = build(c.path, c.lines);
      if (c.decls) assert.deepEqual(result.decls.map(showDecl), c.decls, "declarations");
      if (c.markers) assert.deepEqual(result.markers.map((m) => showMarker(result, m)), c.markers, "markers");
      if (c.check) c.check(result);
    });
  }
}

// ------------------------------------------------------------- conditions

test("conditions: normalization drops keywords' leftovers, whitespace, parens, trailing commas", () => {
  assert.equal(normalizeCondition(" ( !process.env.DB_URL ||\n  !process.env.DB_USER ) "), "!process.env.DB_URL||!process.env.DB_USER");
  assert.equal(normalizeCondition("x) {".replace(")", "")), "x");
  assert.equal(normalizeCondition("not HAS_DB:"), "not HAS_DB");
  assert.equal(normalizeCondition("ENV[\"CI\"] then"), "ENV[\"CI\"]");
  assert.equal(normalizeCondition("f(a, b,)"), "f(a,b)");
  assert.equal(normalizeCondition("(a) && (b)"), "(a)&&(b)");
});

test("conditions: literal-only, or-true, and identifier conditions", () => {
  const table = [
    ["true", "always"], ["True", "always"], ["1", "always"], ["!(false)", "always"], ["not False", "always"],
    ["false", "never"], ["False", "never"], ["0", "never"], ["!(true)", "never"], ["not True", "never"],
    ["not HAS_DB or True", "always"], ["!env.DB||true", "always"], ["(a||true)", "always"],
    ["(a)&&(b||true)", "conditional"], ["HAS_DB", "conditional"], ["sys.platform==\"win32\"", "conditional"],
    ["\"a\"==\"b\"", "always"], ["process.env.DB===\"none\"", "conditional"], ["except(ImportError)", "conditional"],
  ];
  for (const [condition, expected] of table) assert.equal(classifyCondition(condition), expected, condition);
});

// ------------------------------------------------------------- JS-like

cases("js", [
  {
    name: "nested describes qualify same-named tests; scopes close by column",
    path: "tests/math.test.js",
    lines: [
      "describe('math', () => {",
      "  it('adds', () => {",
      "    expect(add(1, 2)).toBe(3);",
      "  });",
      "  describe('ops', () => {",
      "    it('adds', () => {});",
      "  });",
      "});",
      "it('top', () => {});",
    ],
    decls: ["group math 1-8", "test math > adds 2-4", "group math > ops 5-7", "test math > ops > adds 6-6", "test top 9-9"],
    markers: [],
  },
  {
    name: "call markers: prefixes and member chains",
    path: "tests/a.test.js",
    lines: [
      "it.skip('a', () => {});",
      "it.only('b', () => {});",
      "it.todo('c');",
      "xit('d', () => {});",
      "fit('e', () => {});",
      "describe.skip('f', () => {});",
      "test.fixme('g', async () => {});",
      "test.fail('h', async () => {});",
      "it.concurrent.skip('i', async () => {});",
      "xdescribe('j', () => {});",
      "test.describe.only('k', () => {});",
    ],
    markers: [
      "skip/call 1 a", "focus/call 2 b", "todo/call 3 c", "skip/call 4 d", "focus/call 5 e", "skip/call 6 f",
      "skip/call 7 g", "skip/call 8 h", "skip/call 9 i", "skip/call 10 j", "focus/call 11 k",
    ],
  },
  {
    name: "x and f prefixes need a string title (a fit() helper is not a test)",
    path: "tests/a.test.js",
    lines: ["const m = fit(model);", "xit(name, () => {});"],
    decls: [],
    markers: [],
  },
  {
    name: "curried names come from the call that follows (COND shape)",
    path: "tests/a.test.js",
    lines: [
      "it.skipIf(process.env.DB === 'none')('reads', () => {});",
      "it('writes', () => {});",
      "it.runIf(false)('adds', () => {});",
      "it.runIf(isLinux)('paths', () => {});",
      "it.each([[1, 2]])('adds %i', (a, b) => {});",
      "describe.each([1])('suite %i', () => {});",
      "test.for([1])('for %i', () => {});",
      "it.skipIf(true)('always', () => {});",
    ],
    decls: ["test reads 1-1", "test writes 2-2", "test adds 3-3", "test paths 4-4", "test adds %i 5-5", "group suite %i 6-6", "test for %i 7-7", "test always 8-8"],
    markers: ["skip/call 1 reads if process.env.DB===\"none\"", "skip/call 3 adds", "skip/call 4 paths if !(isLinux)", "skip/call 8 always"],
  },
  {
    name: "a tagged-template each table over several lines does not close the scope",
    path: "tests/a.test.js",
    lines: [
      "describe('math', () => {",
      "  it.each`",
      "    a    | b",
      "    ${1} | ${2}",
      "  `('adds $a', ({ a, b }) => {",
      "    this.skip();",
      "  });",
      "});",
    ],
    decls: ["group math 1-8", "test math > adds $a 2-7"],
    markers: ["skip/statement 6 math > adds $a"],
  },
  {
    name: "hooks, steps, configure, and use declare nothing; a hook's marker belongs to its group",
    path: "tests/a.test.js",
    lines: [
      "describe('suite', function () {",
      "  it('legacy', function () {",
      "    expect(legacy()).to.equal(1);",
      "  });",
      "  beforeEach(function () {",
      "    this.skip();",
      "  });",
      "  it('adds', function () { expect(add(1, 2)).to.equal(3); });",
      "  test.step('login', async () => {});",
      "  test.describe.configure({ mode: 'serial' });",
      "  test.use({ locale: 'en' });",
      "});",
      "beforeAll(() => { this.skip(); });",
    ],
    check(result) {
      assert.deepEqual(result.decls.filter((d) => d.kind === "test" || d.kind === "group").map(showDecl),
        ["group suite 1-12", "test suite > legacy 2-4", "test suite > adds 8-8"]);
      assert.deepEqual(result.markers.map((m) => showMarker(result, m)), ["skip/statement 6 suite via hook", "skip/statement 13 module via hook"]);
    },
  },
  {
    name: "a statement marker in a one-line body belongs to that test, not the next",
    path: "tests/a.test.js",
    lines: [
      "it('a', function () { this.skip(); });",
      "it('b', function () { expect(b()).to.equal(1); });",
      "it('c', () => {}); this.skip();",
    ],
    markers: ["skip/statement 1 a", "skip/statement 3 none"],
  },
  {
    name: "Playwright statement forms are conditional by their first argument; a titled test.skip is a call marker",
    path: "tests/pw.spec.ts",
    lines: [
      "test('loads', async ({ browserName }) => {",
      "  test.skip(browserName === 'webkit', 'not supported');",
      "  test.skip();",
      "  test.fixme(({ browserName }) => browserName === 'firefox', 'flaky');",
      "  test.fail();",
      "});",
      "test.skip('titled', async () => {});",
      "test.skip(c.name, async () => {});",
    ],
    decls: ["test loads 1-6", "test titled 7-7", "test ? 8-8"],
    markers: [
      "skip/statement 2 loads if browserName===\"webkit\"", "skip/statement 3 loads",
      "skip/statement 4 loads if ({browserName})=>browserName===\"firefox\"", "skip/statement 5 loads",
      "skip/call 7 titled", "skip/call 8 test@8",
    ],
  },
  {
    name: "guards: block, Prettier-wrapped, else, catch, and same-line forms",
    path: "tests/db.test.js",
    lines: [
      "it('a', function () {",
      "  if (!process.env.DB_URL) {",
      "    this.skip();",
      "  }",
      "});",
      "it('b', function () {",
      "  if (",
      "    !process.env.DB_URL ||",
      "    !process.env.DB_USER",
      "  ) {",
      "    this.skip();",
      "  }",
      "});",
      "it('c', function () {",
      "  if (hasDb) {",
      "    connect();",
      "  } else {",
      "    this.skip();",
      "  }",
      "});",
      "it('d', function () {",
      "  try { require('pg'); } catch (e) {",
      "    this.skip();",
      "  }",
      "});",
      "it('e', function () { if (x) this.skip(); });",
      "it('f', function () { x && this.skip(); });",
      "it('g', function () { x || this.skip(); });",
      "it('h', function () { const s = x ? this.skip() : 0; });",
      "it('i', function () { if (x) { this.skip(); } });",
    ],
    markers: [
      "skip/statement 3 a if !process.env.DB_URL",
      "skip/statement 11 b if !process.env.DB_URL||!process.env.DB_USER",
      "skip/statement 18 c if !(hasDb)",
      "skip/statement 23 d if catch(e)",
      "skip/statement 26 e if x",
      "skip/statement 27 f if x",
      "skip/statement 28 g if !(x)",
      "skip/statement 29 h if x",
      "skip/statement 30 i if x",
    ],
  },
  {
    name: "guards: the eslint curly reformat keeps the condition text",
    path: "tests/db.test.js",
    lines: [
      "it('a', function () {",
      "  if (x) this.skip();",
      "});",
      "it('b', function () {",
      "  if (x) {",
      "    this.skip();",
      "  }",
      "});",
    ],
    check(result) {
      const [a, b] = result.markers;
      assert.equal(a.condition, "x");
      assert.equal(b.condition, "x");
    },
  },
  {
    name: "guards: literal conditions, or-true, and ?. or ?? are not guards",
    path: "tests/db.test.js",
    lines: [
      "it('a', function () { if (true) this.skip(); });",
      "it('b', function () { if (false) this.skip(); });",
      "it('c', function () { if (!env.DB || true) this.skip(); });",
      "it('d', function () { x?.y; this.skip(); });",
      "it('e', function () { const v = a ?? b; this.skip(); });",
      "it('f', function () {",
      "  if (a) {",
      "    foo();",
      "  }",
      "  this.skip();",
      "});",
    ],
    markers: ["skip/statement 1 a", "skip/statement 3 c", "skip/statement 4 d", "skip/statement 5 e", "skip/statement 10 f"],
  },
  {
    name: "node:test options: inline, through a bound identifier, conditional, and string",
    path: "tests/opts.test.js",
    lines: [
      "const opts = {",
      "  skip: true,",
      "};",
      "test('adds', opts, () => assert.equal(add(1, 2), 3));",
      "test('subs', { skip: 'flaky' }, () => {});",
      "test('muls', { skip: process.env.CI }, () => {});",
      "test('divs', { only: true }, () => {});",
      "test('mods', { todo: 'later' }, () => {});",
      "test('pows', { skip: false }, () => {});",
    ],
    markers: ["skip/data 2 adds", "skip/data 5 subs", "skip/data 6 muls if process.env.CI", "focus/data 7 divs", "todo/data 8 mods"],
  },
  {
    name: "data keys: literal true is a no-owner marker only in an iterated table, strings and counts are not markers",
    path: "tests/wizard.test.js",
    lines: [
      "const labels = { next: \"Next\", skip: \"Skip\" };",
      "const multi = {",
      "  skip: \"Skip\",",
      "};",
      "const params = { skip: \"20\", take: \"5\" };",
      "db.find(q, { skip: \"20\" });",
      "const expected = { skip: true };",
      "expect(x).toEqual({ only: true });",
      "f(skip: true);",
      "f({ only: true });",
      "const rows = [{ only: true }];",
      "rows.filter((r) => r.only).forEach((r) => test(r.name, () => {}));",
    ],
    // Line 8 is an expected value (fix round stage 2, FP5); lines 7 and 10
    // are data a test compares or passes to the code under test (final
    // fixes, stage 1); line 11 is a row of a table the file iterates, whose
    // only key the file reads (closing fixes, stage 2).
    markers: ["focus/data 11 none"],
  },
  {
    name: "references: .skip and .only without a call, guarded by a ternary",
    path: "tests/a.test.js",
    lines: [
      "const itDb = process.env.DB ? it : it.skip;",
      "const itNever = it.skip;",
      "const only = describe.only;",
      "const itIf = it.runIf(process.env.DB);",
    ],
    markers: ["skip/reference 1 none if !(process.env.DB)", "skip/reference 2 none", "focus/reference 3 none", "skip/reference 4 none if !(process.env.DB)"],
  },
  {
    name: "a regex after => holding slash-star hides nothing (critique desync)",
    path: "tests/a.test.js",
    lines: [
      "const trim = (p) => /\\/*$/.test(p);",
      "it.only('pays', () => {",
      "  expect(pay()).toBe(1);",
      "});",
      "/** doc */",
    ],
    markers: ["focus/call 2 pays"],
  },
  {
    name: "JSX apostrophe before an added only (B2 shape)",
    path: "tests/Button.test.tsx",
    lines: [
      "render(<p>Don't save</p>);",
      "it.only('saves', () => {",
      "});",
    ],
    markers: ["focus/call 2 saves"],
  },
  {
    name: "markers in strings and comments are not markers",
    path: "tests/messages.test.js",
    lines: [
      "const a = \"if (x) this.skip();\";",
      "const b = 'expected: it.only( to be gone';",
      "// it.only('x', () => {})",
      "const t = `",
      "it.only('x', () => {})",
      "`;",
    ],
    decls: [],
    markers: [],
  },
  {
    name: "helpers: a function's marker is the helper's, and callers list it",
    path: "tests/db.test.js",
    lines: [
      "function requireDb(t) {",
      "  if (!process.env.DB) t.skip('no db');",
      "}",
      "const needsNet = () => {",
      "  this.skip();",
      "};",
      "test('query', (t) => {",
      "  requireDb(t);",
      "});",
      "test('adds', () => {});",
    ],
    check(result) {
      assert.deepEqual(result.markers.map((m) => showMarker(result, m)), ["skip/statement 2 requireDb via helper if !process.env.DB", "skip/statement 5 needsNet via helper"]);
      assert.deepEqual(result.decls.map((d) => [d.name, d.calls]), [["requireDb", []], ["needsNet", []], ["query", ["requireDb"]], ["adds", []]]);
    },
  },
  {
    name: "no-owner keys tell loops apart",
    path: "tests/a.test.js",
    lines: [
      "for (const c of slowCases) {",
      "  it.skip(c.name, () => run(c));",
      "}",
      "for (const c of cases) {",
      "  it(c.name, () => run(c));",
      "}",
    ],
    check(result) {
      assert.equal(result.markers.length, 1);
      assert.equal(result.markers[0].key, "it.skip(c.name,()=>run(c));|for(const c of slowCases){");
    },
  },
]);

cases("js", [
  {
    // Stage 6: the line rules reported a marked tagged template; the model
    // keeps it as a marker with no declaration owner, which rule 3 pairs.
    name: "a marked tagged template with no call after it is a marker with no owner; an unmarked one is nothing",
    path: "tests/tagged.test.js",
    lines: [
      "describe.skip`tagged ${1}`;",
      "it.only`focused`;",
      "describe`plain`;",
      "test.each`a | b`('rows %s', () => {});",
    ],
    markers: ["skip/reference 1 none", "focus/reference 2 none"],
  },
]);

// ------------------------------------------------------------- Python

cases("python", [
  {
    name: "classes qualify same-named tests; the decorator goes to its own def",
    path: "tests/test_cart.py",
    lines: [
      "import pytest",
      "",
      "class TestCart:",
      "    def test_empty(self):",
      "        assert cart() == []",
      "",
      "class TestOrder:",
      "    @pytest.mark.skip(reason=\"flaky\")",
      "    def test_empty(self):",
      "        assert order() == []",
      "",
      "def test_adds():",
      "    assert add(1, 2) == 3",
    ],
    decls: ["group TestCart 3-5", "test TestCart > test_empty 4-5", "group TestOrder 7-10", "test TestOrder > test_empty 9-10", "test test_adds 12-13"],
    markers: ["skip/annotation 8 TestOrder > test_empty"],
  },
  {
    name: "decorator conditions by argument shape, over several lines",
    path: "tests/test_paths.py",
    lines: [
      "@pytest.mark.skipif(",
      "    sys.platform == \"win32\",  # paths",
      "    reason=\"posix only\",",
      ")",
      "def test_a(): pass",
      "@pytest.mark.skipif(True, reason=\"x\")",
      "def test_b(): pass",
      "@pytest.mark.skipif(not HAS_DB or True, reason=\"db\")",
      "def test_c(): pass",
      "@pytest.mark.xfail(reason=\"path bug\")",
      "def test_d(): pass",
      "@pytest.mark.xfail(sys.platform == \"win32\", reason=\"path bug\")",
      "def test_e(): pass",
      "@pytest.mark.skipif(condition=not HAS_DB, reason=\"db\")",
      "def test_f(): pass",
      "@pytest.mark.skipif(False, reason=\"never\")",
      "def test_g(): pass",
      "@unittest.skipUnless(HAS_DB, \"db\")",
      "def test_h(): pass",
    ],
    markers: [
      "skip/annotation 1 test_a if sys.platform==\"win32\"", "skip/annotation 6 test_b", "skip/annotation 8 test_c",
      "skip/annotation 10 test_d", "skip/annotation 12 test_e if sys.platform==\"win32\"", "skip/annotation 14 test_f if not HAS_DB",
      "skip/annotation 18 test_h if !(HAS_DB)",
    ],
  },
  {
    name: "an annotation run spans blank and comment lines; stacked decorators reorder freely",
    path: "tests/test_a.py",
    lines: [
      "@pytest.mark.slow",
      "",
      "# flaky on CI",
      "@pytest.mark.skip(reason=\"flaky\")",
      "@pytest.mark.parametrize(\"x\", [1, pytest.param(2, marks=pytest.mark.xfail)])",
      "def test_a(x):",
      "    pass",
    ],
    markers: ["skip/annotation 4 test_a", "skip/annotation 5 test_a"],
  },
  {
    name: "imported decorator names count only when imported that way",
    path: "tests/test_u.py",
    lines: [
      "from unittest import skip, skipIf",
      "from pytest import mark",
      "@skip(\"x\")",
      "def test_a(): pass",
      "@skipIf(IS_WIN, \"x\")",
      "def test_b(): pass",
      "@mark.xfail(reason=\"x\")",
      "def test_c(): pass",
      "@skipUnless(HAS_DB, \"x\")",
      "def test_d(): pass",
    ],
    markers: ["skip/annotation 3 test_a", "skip/annotation 5 test_b if IS_WIN", "skip/annotation 7 test_c"],
  },
  {
    name: "pytestmark is a module marker, every line of a list, or the class inside one",
    path: "tests/test_m.py",
    lines: [
      "pytestmark = [",
      "    pytest.mark.slow,",
      "    pytest.mark.skipif(IS_WIN, reason=\"x\"),",
      "]",
      "class TestA:",
      "    pytestmark = pytest.mark.skip(reason=\"y\")",
      "    def test_a(self): pass",
    ],
    markers: ["skip/module 3 module if IS_WIN", "skip/module 6 TestA"],
  },
  {
    name: "allow_module_level under a guard is a conditional module marker",
    path: "tests/test_posix.py",
    lines: [
      "import sys",
      "if sys.platform == \"win32\":",
      "    pytest.skip(\"posix only\", allow_module_level=True)",
      "def test_a(): pass",
    ],
    markers: ["skip/module 3 module if sys.platform==\"win32\""],
  },
  {
    name: "one-line bodies own their markers",
    path: "tests/test_one.py",
    lines: [
      "def test_a(): pytest.skip(\"flaky\")",
      "def test_b(): assert b() == 1",
    ],
    markers: ["skip/statement 1 test_a"],
  },
  {
    name: "guards: if block, try and except, elif and else chains, same line",
    path: "tests/test_g.py",
    lines: [
      "def test_a():",
      "    if not HAS_DB:",
      "        pytest.skip(\"no db\")",
      "def test_b():",
      "    try:",
      "        import numpy",
      "    except ImportError:",
      "        pytest.skip(\"needs numpy\")",
      "def test_c():",
      "    if a:",
      "        x()",
      "    elif b:",
      "        y()",
      "    else:",
      "        pytest.skip(\"neither\")",
      "def test_d():",
      "    if not HAS_DB: pytest.skip(\"no db\")",
      "def test_e():",
      "    pytest.skip(\"x\") if IS_WIN else None",
      "def test_f():",
      "    if (a or",
      "            b):",
      "        self.skipTest(\"x\")",
    ],
    markers: [
      "skip/statement 3 test_a if not HAS_DB", "skip/statement 8 test_b if except(ImportError)",
      "skip/statement 15 test_c if (!(a))&&(!(b))", "skip/statement 17 test_d if not HAS_DB", "skip/statement 19 test_e if IS_WIN",
      "skip/statement 23 test_f if a or b",
    ],
  },
  {
    name: "unittest hooks and autouse fixtures give their markers to the class or module",
    path: "tests/test_h.py",
    lines: [
      "class TestDb(unittest.TestCase):",
      "    def setUp(self):",
      "        if not HAS_DB:",
      "            self.skipTest(\"no db\")",
      "    def test_q(self):",
      "        pass",
      "@pytest.fixture(autouse=True)",
      "def needs_net():",
      "    pytest.skip(\"offline\")",
    ],
    markers: ["skip/statement 4 TestDb via hook if not HAS_DB", "skip/statement 9 module via hook"],
  },
  {
    name: "helpers and same-file fixtures are listed by the tests that use them",
    path: "tests/test_helpers.py",
    lines: [
      "def require_db():",
      "    pytest.skip(\"no db\")",
      "@pytest.fixture",
      "def db():",
      "    pytest.skip(\"no db\")",
      "def test_a():",
      "    require_db()",
      "def test_b(db):",
      "    pass",
      "def test_c():",
      "    pass",
    ],
    check(result) {
      assert.deepEqual(result.markers.map((m) => showMarker(result, m)), ["skip/statement 2 require_db via helper", "skip/statement 5 db via helper"]);
      assert.deepEqual(result.decls.filter((d) => d.kind === "test").map((d) => [d.name, d.calls]), [["test_a", ["require_db"]], ["test_b", ["db"]], ["test_c", []]]);
    },
  },
  {
    name: "other statement forms",
    path: "tests/test_s.py",
    lines: [
      "def test_a():",
      "    raise unittest.SkipTest(\"x\")",
      "def test_b():",
      "    np = pytest.importorskip(\"numpy\")",
      "def test_c():",
      "    pytest.xfail(\"x\")",
      "def test_d():",
      "    \"\"\"Example:",
      "    pytest.skip(\"no db\")",
      "    \"\"\"",
    ],
    markers: ["skip/statement 2 test_a", "skip/statement 4 test_b if pytest.importorskip(\"numpy\")", "skip/statement 6 test_c"],
  },
  {
    name: "a decorator left over a deleted def lands on the next test (FALL)",
    path: "tests/test_f.py",
    lines: [
      "@pytest.mark.skip(reason=\"flaky\")",
      "",
      "",
      "def test_checkout_total():",
      "    assert total() == 42",
    ],
    markers: ["skip/annotation 1 test_checkout_total"],
  },
]);

// ------------------------------------------------------------- Go

cases("go", [
  {
    name: "tests, receivers, and helpers",
    path: "pkg/math_test.go",
    lines: [
      "package math",
      "",
      "func requireDB(t *testing.T) {",
      "\tif os.Getenv(\"DB_URL\") == \"\" {",
      "\t\tt.Skip(\"no database\")",
      "\t}",
      "}",
      "",
      "func TestQuery(t *testing.T) { requireDB(t) }",
      "",
      "func (s *MathSuite) TestAdds() {",
      "\ts.T().Skip(\"x\")",
      "}",
    ],
    decls: ["function requireDB 3-7", "test TestQuery 9-9", "test MathSuite > TestAdds 11-13"],
    check(result) {
      assert.deepEqual(result.markers.map((m) => showMarker(result, m)), [
        "skip/statement 5 requireDB via helper if os.Getenv(\"DB_URL\")==\"\"", "skip/statement 12 MathSuite > TestAdds",
      ]);
      assert.deepEqual(result.decls[1].calls, ["requireDB"]);
    },
  },
  {
    name: "gofmt else, one-line if, and the init statement in the condition",
    path: "pkg/db_test.go",
    lines: [
      "func TestDB(t *testing.T) {",
      "\tif dsn := os.Getenv(\"DB\"); dsn != \"\" {",
      "\t\tdb = open(dsn)",
      "\t} else {",
      "\t\tt.Skip(\"no db\")",
      "\t}",
      "}",
      "func TestShort(t *testing.T) {",
      "\tif testing.Short() { t.Skip(\"short\") }",
      "}",
    ],
    markers: ["skip/statement 5 TestDB if !(dsn:=os.Getenv(\"DB\");dsn!=\"\")", "skip/statement 9 TestShort if testing.Short()"],
  },
  {
    name: "build constraints: ignore is a module marker, others are listed",
    path: "pkg/x_test.go",
    lines: [
      "//go:build ignore",
      "// +build integration",
      "",
      "package x",
      "",
      "func TestA(t *testing.T) {}",
    ],
    check(result) {
      assert.deepEqual(result.markers.map((m) => showMarker(result, m)), ["skip/module 1 module"]);
      assert.deepEqual(result.constraints, [{ line: 2, text: "// +build integration" }]);
    },
  },
  {
    name: "a table row's skip: true is a no-owner data marker",
    path: "pkg/t_test.go",
    lines: [
      "func TestTable(t *testing.T) {",
      "\ttests := []struct{ name string; skip bool }{",
      "\t\t{",
      "\t\t\tname: \"adds\",",
      "\t\t\tskip: true,",
      "\t\t},",
      "\t}",
      "\tfor _, tc := range tests {",
      "\t\tif tc.skip { t.Skip(\"todo\") }",
      "\t}",
      "}",
    ],
    markers: ["skip/data 5 none", "skip/statement 9 TestTable if tc.skip"],
  },
]);

// ------------------------------------------------------------- Rust

cases("rust", [
  {
    name: "test attributes with modifiers, path-qualified, and in a test module",
    path: "src/lib.rs",
    lines: [
      "fn parse<'a>(s: &'a str) -> Tok<'a> {",
      "    Tok(s)",
      "}",
      "#[cfg(test)]",
      "mod tests {",
      "    #[test]",
      "    #[ignore]",
      "    fn adds() { assert_eq!(add(1, 2), 3); }",
      "    #[tokio::test]",
      "    pub async fn fetches() {}",
      "    #[rstest]",
      "    fn cases() {}",
      "    #[test_case(1, 2)]",
      "    fn table(a: i32, b: i32) {}",
      "    pub(crate) fn helper() {}",
      "}",
    ],
    decls: ["function parse 1-3", "group tests 5-16", "test tests > adds 8-8", "test tests > fetches 10-10", "test tests > cases 12-12",
      "test tests > table 14-14", "function helper 15-15"],
    markers: ["skip/annotation 7 tests > adds"],
  },
  {
    name: "ignore forms: reason, cfg_attr condition, cfg(any()) on a module",
    path: "tests/a.rs",
    lines: [
      "#[test] #[ignore = \"slow\"]",
      "fn a() {}",
      "#[test]",
      "#[cfg_attr(not(feature = \"slow\"), ignore)]",
      "fn b() {}",
      "#[cfg(any())]",
      "mod off {",
      "    #[test]",
      "    fn c() {}",
      "}",
      "const NOTE: &'static str = \"don't\";",
      "#[test]",
      "#[ignore]",
      "fn d() {}",
    ],
    markers: ["skip/annotation 1 a", "skip/annotation 4 b if not(feature=\"slow\")", "skip/annotation 6 off", "skip/annotation 13 d"],
  },
  {
    // Fix round, stage 8 (whole-diff-review F15): a Rust struct literal row
    // reads like a Go one. A field type, a false value, and a field read in
    // the loop are no marker.
    name: "a struct literal row's skip: true is a no-owner data marker, as in Go",
    path: "tests/calc.rs",
    lines: [
      "struct Case { a: i32, want: i32, skip: bool }",
      "#[test]",
      "fn table() {",
      "    let cases = [",
      "        Case { a: 1, want: 1, skip: false },",
      "        Case { a: 2, want: 4, skip: true },",
      "    ];",
      "    for c in cases {",
      "        if c.skip { continue; }",
      "        assert_eq!(c.a * c.a, c.want);",
      "    }",
      "}",
    ],
    markers: ["skip/data 6 none"],
  },
]);

// ------------------------------------------------------------- JVM

cases("jvm", [
  {
    name: "JUnit: annotations before or after @Test, on one line, over several lines",
    path: "src/test/java/SwapTest.java",
    lines: [
      "public class SwapTest {",
      "  @Test",
      "  @Disabled(\"flaky\")",
      "  void total() {",
      "    assertEquals(1, total());",
      "  }",
      "  @Test @Disabled(\"x\") void inline() {}",
      "  @DisabledIf(",
      "    \"isCi\"",
      "  )",
      "  @Test",
      "  public void wrapped() {}",
      "  @DisabledOnOs(OS.WINDOWS) @Test void paths() {}",
      "  @Test(enabled = false) public void testng() {}",
      "  public void helper() {}",
      "  void plain() {}",
      "}",
    ],
    decls: ["group SwapTest 1-17", "test SwapTest > total 4-6", "test SwapTest > inline 7-7", "test SwapTest > wrapped 12-12",
      "test SwapTest > paths 13-13", "test SwapTest > testng 14-14", "function helper 15-15", "function plain 16-16"],
    markers: ["skip/annotation 3 SwapTest > total", "skip/annotation 7 SwapTest > inline", "skip/annotation 8 SwapTest > wrapped if DisabledIf(\"isCi\")",
      "skip/annotation 13 SwapTest > paths if DisabledOnOs(OS.WINDOWS)", "skip/annotation 14 SwapTest > testng"],
  },
  {
    name: "assumptions: statement and hook forms",
    path: "src/test/java/DbTest.java",
    lines: [
      "class DbTest {",
      "  @BeforeEach",
      "  void setUp() {",
      "    Assumptions.assumeTrue(isCi());",
      "  }",
      "  @Test",
      "  void reads() {",
      "    assumeTrue(false);",
      "    assumeFalse(onWindows);",
      "  }",
      "}",
    ],
    markers: ["skip/statement 4 DbTest via hook if !(isCi())", "skip/statement 8 DbTest > reads", "skip/statement 9 DbTest > reads if onWindows"],
  },
  {
    name: "Kotlin: backtick names, nested inner classes, suspend and override",
    path: "src/test/kotlin/FooTest.kt",
    lines: [
      "class FooTest {",
      "  @Test",
      "  @Disabled(\"flaky\")",
      "  fun `parses dates`() {",
      "  }",
      "  @Nested",
      "  inner class Inner {",
      "    @Test suspend fun works() {}",
      "  }",
      "  override fun toString() = \"x\"",
      "}",
    ],
    decls: ["group FooTest 1-11", "test FooTest > parses dates 4-5", "group FooTest > Inner 7-9", "test FooTest > Inner > works 8-8", "function toString 10-10"],
    markers: ["skip/annotation 3 FooTest > parses dates"],
  },
  {
    name: "Kotest: calls, string specs, title prefixes, and config",
    path: "src/test/kotlin/MathSpec.kt",
    lines: [
      "class MathSpec : FunSpec({",
      "  test(\"adds\") { }",
      "  xtest(\"subs\") { }",
      "  test(\"muls\").config(enabled = false) { }",
      "  context(\"ops\") {",
      "    test(\"!divs\") { }",
      "  }",
      "})",
      "class Strings : StringSpec({",
      "  \"trims\" { }",
      "  \"!pads\" { }",
      "  \"f:joins\" { }",
      "})",
    ],
    decls: ["group MathSpec 1-8", "test MathSpec > adds 2-2", "test MathSpec > subs 3-3", "test MathSpec > muls 4-4", "group MathSpec > ops 5-7",
      "test MathSpec > ops > divs 6-6", "group Strings 9-13", "test Strings > trims 10-10", "test Strings > pads 11-11", "test Strings > joins 12-12"],
    markers: ["skip/call 3 MathSpec > subs", "skip/call 4 MathSpec > muls", "skip/call 6 MathSpec > ops > divs", "skip/call 11 Strings > pads", "focus/call 12 Strings > joins"],
  },
  {
    name: "Spock: string feature names and Ignore",
    path: "src/test/groovy/FooSpec.groovy",
    lines: [
      "class FooSpec extends Specification {",
      "  @Ignore",
      "  def \"parses dates\"() {",
      "    expect: true",
      "  }",
      "  def helper() {}",
      "}",
    ],
    decls: ["group FooSpec 1-7", "test FooSpec > parses dates 3-5", "function helper 6-6"],
    markers: ["skip/annotation 2 FooSpec > parses dates"],
  },
]);

// ------------------------------------------------------------- .NET

cases("dotnet", [
  {
    name: "attributes, Allman braces, and #if false",
    path: "tests/MathTests.cs",
    lines: [
      "namespace App.Tests",
      "{",
      "    public sealed class MathTests",
      "    {",
      "        [Fact]",
      "        public void Adds()",
      "        {",
      "            Assert.Equal(3, Add(1, 2));",
      "        }",
      "        [Fact(Skip = \"flaky\")]",
      "        public async Task Subs() { }",
      "        [Test, Ignore(\"x\")]",
      "        public void Muls() { }",
      "        [Test]",
      "        [Explicit]",
      "        public void Divs() { }",
      "        [Theory]",
      "        [InlineData(1, Skip = \"x\")]",
      "        public void Rows(int a) { }",
      "#if false",
      "        [Fact]",
      "        public void Off() { }",
      "#endif",
      "        [Fact]",
      "        public void Runs() { Assert.Ignore(); }",
      "        [Fact]",
      "        public void When() { Assert.SkipWhen(onCi, \"x\"); }",
      "    }",
      "}",
    ],
    decls: ["group App.Tests 1-29", "group App.Tests > MathTests 3-28", "test App.Tests > MathTests > Adds 6-9", "test App.Tests > MathTests > Subs 11-11",
      "test App.Tests > MathTests > Muls 13-13", "test App.Tests > MathTests > Divs 16-16", "test App.Tests > MathTests > Rows 19-19",
      "test App.Tests > MathTests > Off 22-22", "test App.Tests > MathTests > Runs 25-25", "test App.Tests > MathTests > When 27-27"],
    markers: ["skip/annotation 10 App.Tests > MathTests > Subs", "skip/annotation 12 App.Tests > MathTests > Muls", "skip/annotation 15 App.Tests > MathTests > Divs",
      "skip/annotation 18 App.Tests > MathTests > Rows", "skip/annotation 20 App.Tests > MathTests > Off", "skip/statement 25 App.Tests > MathTests > Runs",
      "skip/statement 27 App.Tests > MathTests > When if onCi"],
  },
]);

// ------------------------------------------------------------- PHP

cases("php", [
  {
    name: "PHPUnit: modifiers, attributes, doc @test, and a moved markTestSkipped",
    path: "tests/MathTest.php",
    lines: [
      "<?php",
      "class MathTest extends TestCase",
      "{",
      "    public function testLegacy(): void",
      "    {",
      "        $this->assertSame(1, legacy());",
      "    }",
      "    public function testAdds(): void",
      "    {",
      "        $this->markTestSkipped('old API');",
      "    }",
      "    #[Test]",
      "    public function subs(): void {}",
      "    /** @test */",
      "    public function muls(): void { self::markTestIncomplete(); }",
      "    private function helper(): int { return 1; }",
      "}",
    ],
    decls: ["group MathTest 2-17", "test MathTest > testLegacy 4-7", "test MathTest > testAdds 8-11", "test MathTest > subs 13-13",
      "test MathTest > muls 15-15", "function helper 16-16"],
    markers: ["skip/statement 10 MathTest > testAdds", "skip/statement 15 MathTest > muls"],
  },
  {
    name: "Pest: chained markers on one line or after the body, by argument shape",
    path: "tests/Feature/MathTest.php",
    lines: [
      "<?php",
      "it('adds', function () {",
      "    expect(add(1, 2))->toBe(3);",
      "})->skip();",
      "test('subs', fn () => 1)->skip('flaky');",
      "test('muls', fn () => 1)->skip(fn () => PHP_OS_FAMILY === 'Windows');",
      "test('divs', fn () => 1)->skipOnWindows();",
      "test('mods', fn () => 1)->only();",
      "test('pows', fn () => 1)->todo();",
      "test('rows', function () {",
      "    $items = collect([1, 2])->skip(1);",
      "    $only = $request->only('email');",
      "});",
    ],
    markers: ["skip/call 4 adds", "skip/call 5 subs", "skip/call 6 muls if fn()=>PHP_OS_FAMILY===\"Windows\"", "skip/call 7 divs if skipOnWindows()",
      "focus/call 8 mods", "todo/call 9 pows"],
  },
  {
    // Stage 5: a chained ->skip( whose argument is not a string is a
    // condition (spec, Conditions), whatever its shape; a count stays none.
    name: "Pest: a chained ->skip(condition) of any shape is conditional, a chained count is not a marker",
    path: "tests/Feature/OsTest.php",
    lines: [
      "<?php",
      "it('runs', function () {",
      "    expect(1)->toBe(1);",
      "})->skip(PHP_OS_FAMILY === 'Windows');",
      "test('waits', fn () => 1)->skip(getenv('CI'), 'slow on CI');",
      "test('counts', fn () => 1)->skip(10);",
    ],
    markers: ["skip/call 4 runs if PHP_OS_FAMILY===\"Windows\"", "skip/call 5 waits if getenv(\"CI\")"],
  },
]);

// ------------------------------------------------------------- Ruby

cases("ruby", [
  {
    name: "RSpec groups, constants, prefixes, and metadata",
    path: "spec/page_spec.rb",
    lines: [
      "RSpec.describe Page do",
      "  context \"paging\" do",
      "    it \"pages\" do",
      "      expect(page(skip: 2)).to eq []",
      "    end",
      "    xit \"x1\" do end",
      "    fit \"x2\" do end",
      "    xspecify \"x3\" do end",
      "    fexample \"x4\" do end",
      "    it \"x5\", skip: \"flaky\" do end",
      "    it \"x6\", :skip do end",
      "    it \"x7\", :pending do end",
      "    it(\"x8\", skip: true) { expect(2).to eq(2) }",
      "    it \"x9\", skip: ENV[\"CI\"].nil? do end",
      "    it \"x10\", focus: true do end",
      "    it \"x11\", skip: false do end",
      "  end",
      "end",
    ],
    check(result) {
      assert.deepEqual(result.decls.slice(0, 3).map(showDecl), ["group Page 1-18", "group Page > paging 2-17", "test Page > paging > pages 3-5"]);
      assert.deepEqual(result.markers.map((m) => showMarker(result, m)), [
        "skip/call 6 Page > paging > x1", "focus/call 7 Page > paging > x2", "skip/call 8 Page > paging > x3", "focus/call 9 Page > paging > x4",
        "skip/call 10 Page > paging > x5", "skip/call 11 Page > paging > x6", "skip/call 12 Page > paging > x7", "skip/call 13 Page > paging > x8",
        "skip/call 14 Page > paging > x9 if ENV[\"CI\"].nil?", "focus/call 15 Page > paging > x10",
      ]);
    },
  },
  {
    name: "RSpec controls with skip in arguments are not markers (R4)",
    path: "spec/page_spec.rb",
    lines: [
      "describe Page do",
      "  it { expect(described_class.new(skip: 10)).to eq [] }",
      "  it \"x\" do expect(f(skip: 1)) end",
      "  it \"x\" do expect(f(skip: true)).to eq 1 end",
      "  it { is_expected.to eq(paginate(per: 5, skip: 10)) }",
      "  it(\"x\") { expect(f(skip: 1)).to eq [] }",
      "  it \"pages\", :aggregate_failures do expect(page(skip: 2)).to eq [] end",
      "  it \"pages with skip\", focus: false do expect(page(:skip)).to eq [] end",
      "end",
    ],
    markers: [],
  },
  {
    name: "Minitest statements, trailing guards, one-liners, and hooks",
    path: "test/foo_test.rb",
    lines: [
      "class FooTest < Minitest::Test",
      "  def test_a",
      "    skip \"later\"",
      "  end",
      "  def test_b",
      "    skip \"no db\" unless ENV[\"DB\"]",
      "  end",
      "  def test_c; skip; end",
      "  def test_d; assert true; end",
      "end",
      "describe \"db\" do",
      "  before do",
      "    skip \"needs DB\" if ENV[\"CI\"]",
      "  end",
      "  it \"b\" do end",
      "end",
    ],
    markers: ["skip/statement 3 FooTest > test_a", "skip/statement 6 FooTest > test_b if !(ENV[\"DB\"])", "skip/statement 8 FooTest > test_c",
      "skip/statement 13 db via hook if ENV[\"CI\"]"],
  },
  {
    name: "a heredoc apostrophe and a regex quote do not hide a later skip",
    path: "spec/x_spec.rb",
    lines: [
      "describe \"x\" do",
      "  let(:body) { <<~TXT }",
      "    Don't panic",
      "  TXT",
      "  it \"parses quotes\" do",
      "    expect(parse(\"x\")).to match(/'/)",
      "    skip \"flaky\"",
      "  end",
      "end",
    ],
    markers: ["skip/statement 7 x > parses quotes"],
  },
]);

// ------------------------------------------------------------- Swift

cases("swift", [
  {
    name: "XCTest methods and skips",
    path: "Tests/FooTests.swift",
    lines: [
      "final class FooTests: XCTestCase {",
      "  func testAdds() throws {",
      "    throw XCTSkip(\"later\")",
      "  }",
      "  func testSubs() throws {",
      "    try XCTSkipIf(onCI, \"x\")",
      "  }",
      "  private func helper() {}",
      "}",
    ],
    decls: ["group FooTests 1-9", "test FooTests > testAdds 2-4", "test FooTests > testSubs 5-7", "function helper 8-8"],
    markers: ["skip/statement 3 FooTests > testAdds", "skip/statement 6 FooTests > testSubs if onCI"],
  },
]);

// ------------------------------------------------------------- fix round, stage 2

cases("round2", [
  {
    // Final fixes, stage 1: an object passed to other code (lines 4 and 5)
    // is data too, since it gates no test.
    name: "FP5: an object passed to an assertion call, or to other code, holds no marker",
    path: "tests/a.test.js",
    lines: [
      "expect(parseArgs([])).toEqual({ only: true, skip: true });",
      "assert.deepStrictEqual(parse(), { opts: { skip: true } });",
      "expect(x).toMatchObject([{ todo: true }]);",
      "run(parse({ skip: true }));",
      "expect(parse({ skip: true })).toBe(1);",
      "expect(x).toEqual(",
      "  {",
      "    skip: true,",
      "  },",
      ");",
    ],
    markers: [],
  },
  {
    name: "F16: a pytest condition given as a string is read as code",
    path: "tests/test_a.py",
    lines: [
      "import pytest",
      "@pytest.mark.skipif(\"sys.platform == 'win32'\", reason=\"x\")",
      "def test_a(): pass",
      "@pytest.mark.xfail(condition=\"True\", reason=\"x\")",
      "def test_b(): pass",
      "@pytest.mark.skipif(HAS_X, reason=\"x\")",
      "def test_c(): pass",
    ],
    markers: ["skip/annotation 2 test_a if sys.platform=='win32'", "skip/annotation 4 test_b", "skip/annotation 6 test_c if HAS_X"],
  },
  {
    name: "FP4: a case under a gofmt switch reads the switch subject; default is conditional too",
    path: "pkg/p_test.go",
    lines: [
      "func TestP(t *testing.T) {",
      "\tswitch runtime.GOOS {",
      "\tcase \"windows\", \"plan9\":",
      "\t\tt.Skip(\"x\")",
      "\tdefault:",
      "\t\tt.Skip(\"y\")",
      "\t}",
      "\tswitch {",
      "\tcase testing.Short():",
      "\t\tt.Skip(\"z\")",
      "\t}",
      "}",
    ],
    markers: ["skip/statement 4 TestP if switch(runtime.GOOS)case(\"windows\",\"plan9\")", "skip/statement 6 TestP if switch(runtime.GOOS)default",
      "skip/statement 10 TestP if testing.Short()"],
  },
  {
    name: "FP4: JS case at the switch column, Python match, and Ruby case/when read their subject",
    path: "tests/a.test.js",
    lines: [
      "it('a', function () {",
      "  switch (process.platform) {",
      "  case 'win32':",
      "    this.skip();",
      "  }",
      "});",
    ],
    markers: ["skip/statement 4 a if switch(process.platform)case(\"win32\")"],
    check() {
      const py = build("tests/test_m.py", ["def test_m():", "    match sys.platform:", "        case \"win32\":", "            pytest.skip(\"x\")"]);
      assert.deepEqual(py.markers.map((m) => showMarker(py, m)), ["skip/statement 4 test_m if switch(sys.platform)case(\"win32\")"]);
      const rb = build("spec/a_spec.rb", ["it \"x\" do", "  case RUBY_PLATFORM", "  when \"java\"", "    skip \"jruby\"", "  end", "end"]);
      assert.deepEqual(rb.markers.map((m) => showMarker(rb, m)), ["skip/statement 4 x if switch(RUBY_PLATFORM)case(\"java\")"]);
    },
  },
  {
    name: "F14: guards around a test call make its markers conditional",
    path: "tests/a.test.js",
    lines: [
      "if (process.platform === \"win32\") {",
      "  it.skip(\"a\", () => {});",
      "} else {",
      "  it(\"a\", () => {});",
      "}",
      "describe(\"g\", () => {",
      "  it.only(\"b\", () => {});",
      "});",
      "process.env.CI && it.skip(\"c\", () => {});",
    ],
    // Changed on purpose in fix round stage 5: each guarded head also gets a
    // guard marker, conditional on its guard failing (F5).
    markers: ["skip/guard 1 a if !(process.platform===\"win32\")", "skip/call 2 a if process.platform===\"win32\"", "skip/guard 3 a if !(!(process.platform===\"win32\"))",
      "focus/call 7 g > b", "skip/call 9 c if process.env.CI", "skip/guard 9 c if !(process.env.CI)"],
  },
  {
    name: "F5: marks on pytest.param rows are row markers at their rows",
    path: "tests/test_p.py",
    lines: [
      "import pytest",
      "@pytest.mark.parametrize(\"x\", [",
      "    1,",
      "    pytest.param(2, marks=pytest.mark.skip(reason=\"a\")),",
      "    pytest.param(3, marks=pytest.mark.skipif(X, reason=\"b\")),",
      "])",
      "def test_p(x): pass",
    ],
    markers: ["skip/annotation 4 test_p", "skip/annotation 5 test_p if X"],
    check(result) {
      assert.deepEqual(result.markers.map((m) => Boolean(m.row)), [true, true]);
    },
  },
]);

// ------------------------------------------------------------- fix round, stage 3

// Marker vocabulary of JavaScript and Python: aliases and wrappers of a test
// call or a skip mark, import aliases, usefixtures, test context skips,
// Jasmine's pending(), titled calls with no function, and Pest's chain rule.
cases("round3", [
  {
    name: "pytest: a module-level mark alias applies as its mark, with its own or the decorator's arguments",
    path: "tests/test_alias.py",
    lines: ["import os", "import pytest", "broken = pytest.mark.skip(reason=\"see #42\")", "requires_net = pytest.mark.skipif(not os.environ.get(\"NET\"), reason=\"offline\")",
      "slow = pytest.mark.skipif", "@broken", "def test_a(): pass", "@requires_net", "def test_b(): pass", "@slow(IS_WIN, reason=\"w\")", "def test_c(): pass",
      "@other", "def test_d(): pass"],
    // The binding lines keep their own markers, as before this stage.
    markers: ["skip/statement 3 none", "skip/statement 4 none if not os.environ.get(\"NET\")", "skip/statement 5 none", "skip/annotation 6 test_a",
      "skip/annotation 8 test_b if not os.environ.get(\"NET\")", "skip/annotation 10 test_c if IS_WIN"],
  },
  {
    name: "pytest and unittest imported under another name",
    path: "tests/test_as.py",
    lines: ["import pytest as pt, os", "import unittest as ut", "pytestmark = pt.mark.skipif(IS_WIN, reason=\"w\")", "@pt.mark.skip(reason=\"later\")", "def test_a():",
      "    pt.importorskip(\"numpy\")", "class T(ut.TestCase):", "    @ut.skipIf(CI, \"ci\")", "    def test_b(self):", "        pt.skip(\"x\")"],
    markers: ["skip/module 3 module if IS_WIN", "skip/annotation 4 test_a", "skip/statement 6 test_a if pt.importorskip(\"numpy\")", "skip/annotation 8 T > test_b if CI",
      "skip/statement 10 T > test_b"],
  },
  {
    name: "pytest: usefixtures on a test, through an alias, on a class, and in pytestmark requests the fixtures",
    path: "tests/test_uses.py",
    lines: ["import pytest", "pytestmark = pytest.mark.usefixtures(\"needs_db\")", "with_cache = pytest.mark.usefixtures(\"cache\", \"other\")", "@pytest.fixture",
      "def needs_db():", "    pytest.skip(\"no db\")", "@pytest.fixture", "def cache():", "    return {}", "@pytest.mark.usefixtures(\"cache\")", "def test_a(): pass", "@with_cache",
      "def test_b(): pass", "@pytest.mark.usefixtures(\"needs_db\")", "class TestC:", "    def test_c(self): pass"],
    markers: ["skip/statement 6 needs_db via helper"],
    check(result) {
      assert.deepEqual(result.decls.map((d) => (d.qname || d.name) + ":" + d.calls.join(",")),
        ["needs_db:", "cache:", "test_a:cache", "test_b:cache", "TestC:needs_db", "TestC > test_c:"]);
      assert.deepEqual(result.moduleCalls, ["needs_db"]);
    },
  },
  {
    name: "pytest: pytestmark and a param row's marks through an alias",
    path: "tests/test_rows.py",
    lines: ["import pytest", "broken = pytest.mark.skip(reason=\"x\")", "pytestmark = [broken]", "@pytest.mark.parametrize(\"a\", [", "    1,", "    pytest.param(2, marks=broken),",
      "])", "def test_p(a): pass"],
    markers: ["skip/statement 2 none", "skip/module 3 module", "skip/annotation 6 test_p"],
    check(result) { assert.deepEqual(result.markers.map((m) => m.row), [false, false, true]); },
  },
  {
    name: "js: a call through a test-call alias is a test or group with the alias's markers; other bindings are no alias",
    path: "tests/alias.test.js",
    lines: ["const itDb = process.env.DB ? it : it.skip;", "const itPg = process.env.PG", "  ? it", "  : it.skip;", "const itWin = it.skipIf(isWin);",
      "const describeWin = isWin ? describe.skip : describe;", "const xtest = it.skip;", "const result = test(x);", "const tests = [it];", "itDb(\"a\", () => {});",
      "itPg(\"b\", () => {});", "itWin(\"c\", () => {});", "describeWin(\"d\", () => {", "  it(\"e\", () => {});", "});", "itDb(name, () => {});"],
    decls: ["test ? 8-8", "test a 10-10", "test b 11-11", "test c 12-12", "group d 13-15", "test d > e 14-14"],
    // Changed on purpose in formatter fixes stage 2: the ternary broken over
    // lines 2 to 4 guards its `: it.skip` reference as the one-line binding
    // on line 1 does.
    markers: ["skip/reference 1 none if !(process.env.DB)", "skip/reference 4 none if !(process.env.PG)", "skip/reference 5 none if isWin", "skip/reference 6 none if isWin", "skip/reference 7 none",
      "skip/call 10 a if !(process.env.DB)", "skip/call 11 b if !(process.env.PG)", "skip/call 12 c if isWin", "skip/call 13 d if isWin"],
  },
  {
    name: "js: a wrapper that passes its first parameter as a title makes a test of each titled call, with the markers inside it",
    path: "tests/wrap.test.js",
    lines: ["function itIfDb(name, fn) {", "  return process.env.DB ? it(name, fn) : it.skip(name, fn);", "}", "const itSlow = (title, fn) => it(title, fn, 10000);",
      "function helper(name) { it(\"fixed \" + name, () => {}); }", "itIfDb(\"a\", () => {});", "itSlow(\"b\", () => {});", "helper(\"c\");"],
    decls: ["function itIfDb 1-3", "test ? 2-2", "test ? 2-2", "function itSlow 4-4", "test ? 4-4", "function helper 5-5", "test ? 5-5", "test a 6-6", "test b 7-7"],
    // Changed on purpose in fix round stage 5: the wrapper's two branches get
    // guard markers (F5); the call through it keeps only the skip branch's.
    markers: ["skip/call 2 test@2 if !(process.env.DB)", "skip/guard 2 test@2 if !(process.env.DB)", "skip/guard 2 test@2 if !(!(process.env.DB))",
      "skip/call 6 a if !(process.env.DB)"],
    check(result) { assert.deepEqual(result.decls[7].calls, []); },
  },
  {
    name: "js: test context skips in tests and hooks: ctx.skip(), a destructured skip, t.todo(), by argument shape",
    path: "tests/ctx.test.js",
    lines: ["describe(\"g\", () => {", "  beforeEach((ctx) => { if (isWin) ctx.skip(); });", "  it(\"a\", (ctx) => {", "    ctx.skip();", "  });",
      "  it(\"b\", ({ skip }) => { skip(!!process.env.CI, \"ci\"); });", "  it(\"c\", ({ skip: later }) => { later(\"why\"); });", "  test(\"d\", async (t) => { t.todo(\"later\"); });",
      "  it(\"e\", (ctx) => { expect(ctx.task.skip).toBe(undefined); });", "  it(\"f\", function (done) { done(); });", "});"],
    markers: ["skip/statement 2 g via hook if isWin", "skip/statement 4 g > a", "skip/statement 6 g > b if !!process.env.CI", "skip/statement 7 g > c", "todo/statement 8 g > d"],
  },
  {
    name: "js: a context parameter named like a call (node:test's context) is the context, not a group",
    path: "tests/ctx.test.mjs",
    lines: ["test(\"a\", (context) => {", "  context.skip(\"later\");", "});"],
    decls: ["test a 1-3"],
    markers: ["skip/statement 2 a"],
  },
  {
    name: "jasmine: pending() at a statement start skips its spec; in an expression it does not",
    path: "tests/pend.test.js",
    lines: ["it(\"a\", () => {", "  pending(\"waiting on fix\");", "});", "it(\"b\", () => { if (isWin) pending(); });", "it(\"c\", () => {", "  const n = pending(1);",
      "  expect(n).toBe(0);", "});"],
    markers: ["skip/statement 2 a", "skip/statement 4 b if isWin"],
  },
  {
    name: "jasmine: a pending the file binds itself is not Jasmine's",
    path: "tests/pend2.test.js",
    lines: ["const { pending } = require(\"./queue\");", "it(\"a\", () => {", "  pending();", "});"],
    markers: [],
  },
  {
    name: "a titled test call with no function is a todo in JS, RSpec, and CoffeeScript",
    path: "tests/bare.test.js",
    lines: ["it(\"a\");", "test(\"b\");", "it(\"c\", () => {});", "describe(\"d\");", "it.skip(\"e\");", "test(\"f\", { skip: true });"],
    markers: ["todo/call 1 a", "todo/call 2 b", "skip/call 5 e", "skip/data 6 f"],
    check() {
      const rb = build("spec/bare_spec.rb", ["describe Cart do", "  it \"a\"", "  it(\"b\")", "  it \"c\" do", "  end", "  it \"d\",", "     :slow do", "  end", "  specify \"e\"",
        "  it { is_expected.to be_valid }", "end"]);
      assert.deepEqual(rb.markers.map((m) => showMarker(rb, m)), ["todo/call 2 Cart > a", "todo/call 3 Cart > b", "todo/call 9 Cart > e"]);
      const coffee = build("tests/bare.test.coffee", ["describe \"g\", ->", "  it \"a\"", "  it \"b\", ->", "    expect(1).to.equal(1)"]);
      assert.deepEqual(coffee.markers.map((m) => showMarker(coffee, m)), ["todo/call 2 g > a"]);
    },
  },
  {
    // ER-4: Pest's ->skip() is chained on a test call; a collection's
    // ->skip(...) in an expression is not a marker, whatever its argument.
    name: "Pest: ->skip( inside an expression is not a marker; one at the end of a test call's chain is",
    path: "tests/ListTest.php",
    lines: ["<?php", "it('a', function () {", "    expect(collect([0, 1])->skip(!empty($x) ? 1 : 0)->all())->toBe([1]);", "    $page = $users->skip($offset)->take(5);",
      "});", "it('b', function () {", "    expect(1)->toBe(1);", "})", "    ->with([1])", "    ->skip(!$ok);"],
    markers: ["skip/call 10 b if !$ok"],
  },
]);

// ------------------------------------------------------------- fix round, stage 4

// Marker vocabulary of the other languages: Ginkgo, expected-failure markers,
// RSpec hash-rocket metadata and one-line hooks, Kotest's other spec styles,
// NUnit's per-case arguments, C# #if and Rust #[cfg] gates, PHPUnit
// requirements, Pest's titled call with no closure, a fully qualified
// assumption, and a C# class written on one line. A gate or an expected
// failure carries `existing`: it counts only as a rise in an existing test's
// status (status.mjs).
const existingOf = (result) => result.markers.map((m) => Boolean(m.existing));
cases("round4", [
  {
    name: "Ginkgo: Skip(), P, X, and F prefixes, the Pending and Focus decorators, a hook's Skip, and a spec with no body",
    path: "calc_test.go",
    lines: ["package calc", "import (", "\t. \"github.com/onsi/ginkgo/v2\"", "\t. \"github.com/onsi/gomega\"", ")", "var _ = Describe(\"Calc\", func() {",
      "\tBeforeEach(func() {", "\t\tif os.Getenv(\"CI\") != \"\" {", "\t\t\tSkip(\"ci\")", "\t\t}", "\t})", "\tIt(\"adds\", func() {", "\t\tSkip(\"flaky\")",
      "\t\tExpect(Add(2, 3)).To(Equal(5))", "\t})", "\tPIt(\"subs\", func() {})", "\tXIt(\"muls\", func() {})", "\tFIt(\"divs\", func() {})",
      "\tIt(\"mods\", Pending, func() {})", "\tIt(\"pows\", Label(\"slow\"), func() {})", "\tPDescribe(\"ops\", func() {", "\t\tIt(\"negates\", func() {})", "\t})",
      "\tIt(\"rounds\")", "\tginkgo.It(\"floors\", ginkgo.Focus, func() {})", "})"],
    decls: ["group Calc 6-26", "hook ? 7-11", "test Calc > adds 12-15", "test Calc > subs 16-16", "test Calc > muls 17-17", "test Calc > divs 18-18", "test Calc > mods 19-19",
      "test Calc > pows 20-20", "group Calc > ops 21-23", "test Calc > ops > negates 22-22", "test Calc > rounds 24-24", "test Calc > floors 25-25"],
    markers: ["skip/statement 9 Calc via hook if os.Getenv(\"CI\")!=\"\"", "skip/statement 13 Calc > adds", "skip/call 16 Calc > subs", "skip/call 17 Calc > muls",
      "focus/call 18 Calc > divs", "skip/call 19 Calc > mods", "skip/call 21 Calc > ops", "todo/call 24 Calc > rounds", "focus/call 25 Calc > floors"],
  },
  {
    name: "Ginkgo: without a Ginkgo import, It( and Skip( are plain Go calls",
    path: "calc_test.go",
    lines: ["package calc", "func TestAdd(t *testing.T) {", "\tIt(\"adds\", func() {})", "\tSkip(\"x\")", "}"],
    decls: ["test TestAdd 2-5"],
    markers: [],
  },
  {
    name: "Rust: #[should_panic] and #[cfg(...)] on tests and test modules carry existing; cfg(test) and a gated helper are none",
    path: "src/lib.rs",
    lines: ["#[cfg(all(test, feature = \"slow\"))]", "mod tests {", "    #[test]", "    #[should_panic]", "    fn a() { assert_eq!(1, 2); }", "    #[test]",
      "    #[should_panic(expected = \"divide\")]", "    fn b() {}", "    #[test]", "    #[cfg(target_os = \"haiku\")]", "    fn c() {}", "    #[cfg(unix)]",
      "    fn helper() {}", "}", "#[cfg(test)]", "mod more {", "    #[test]", "    fn d() {}", "}"],
    markers: ["skip/annotation 1 tests if !(all(test,feature=\"slow\"))", "skip/annotation 4 tests > a", "skip/annotation 7 tests > b",
      "skip/annotation 10 tests > c if !(target_os=\"haiku\")"],
    check(result) { assert.deepEqual(existingOf(result), [true, true, true, true]); },
  },
  {
    name: "JVM: expected exceptions on @Test, assertThrows of an assertion error, and a fully qualified assumption",
    path: "src/test/java/CalcTest.java",
    lines: ["public class CalcTest {", "  @Test(expected = AssertionError.class)", "  public void adds() { assertEquals(5, add(2, 3)); }",
      "  @Test(expectedExceptions = IllegalStateException.class)", "  public void subs() {}", "  @Test", "  public void muls() {",
      "    assertThrows(AssertionError.class, () -> assertEquals(6, mul(2, 3)));", "    assertThrows(IllegalArgumentException.class, () -> mul(-1, 0));", "  }",
      "  @Test", "  public void divs() {", "    org.junit.jupiter.api.Assumptions.assumeTrue(false);", "  }", "}"],
    markers: ["skip/annotation 2 CalcTest > adds", "skip/annotation 4 CalcTest > subs", "skip/statement 8 CalcTest > muls", "skip/statement 13 CalcTest > divs"],
    check(result) { assert.deepEqual(existingOf(result), [true, true, true, false]); },
  },
  {
    name: "Kotest: @Ignored, x forms of the other spec styles, and config conditions; Kotlin's when is no test",
    path: "src/test/kotlin/CalcSpec.kt",
    lines: ["import io.kotest.core.spec.style.*", "@Ignored", "class A : FunSpec({", "  test(\"adds\") { }", "})", "class B : ShouldSpec({", "  should(\"add\") { }", "  xshould(\"sub\") { }", "})",
      "class C : BehaviorSpec({", "  given(\"a calc\") {", "    xwhen(\"adding\") {", "      then(\"sums\") { }", "    }", "    When(\"subbing\") {",
      "      xthen(\"diffs\") { }", "    }", "  }", "  xgiven(\"b\") { }", "})", "class D : FeatureSpec({", "  feature(\"calc\") {", "    xscenario(\"adds\") { }",
      "  }", "  xfeature(\"old\") { }", "})", "class E : ExpectSpec({", "  xexpect(\"adds\") { }", "  test(\"x\").config(enabledIf = { false }) { }",
      "  test(\"y\").config(enabledIf = { _ -> isCi() }) { }", "  test(\"z\").config(enabled = !onCi) { }", "  \"w\".config(enabled = true) { }", "})",
      "fun f(x: Int) = when (x) { 1 -> \"a\" else -> \"b\" }"],
    markers: ["skip/annotation 2 A", "skip/call 8 B > sub", "skip/call 12 C > a calc > adding", "skip/call 16 C > a calc > subbing > diffs", "skip/call 19 C > b",
      "skip/call 23 D > calc > adds", "skip/call 25 D > old", "skip/call 28 E > adds", "skip/call 29 E > x", "skip/call 30 E > y if !(isCi())",
      "skip/call 31 E > z if !(!onCi)"],
    check(result) {
      assert.deepEqual(result.decls.filter((d) => d.kind === "test").map((d) => d.qname), ["A > adds", "B > add", "B > sub", "C > a calc > adding > sums",
        "C > a calc > subbing > diffs", "D > calc > adds", "E > adds", "E > x", "E > y", "E > z", "E > w"]);
      assert.deepEqual(result.decls.filter((d) => d.line === 34).map((d) => d.kind), ["function"], "Kotlin's when (x) is no group");
      // Without a Kotest import, Cucumber's step definitions are no tests.
      const steps = build("src/test/kotlin/Steps.kt", ["class Steps : En {", "  init {", "    Given(\"a cart\") { }", "    xthen(\"x\") { }", "  }", "}"]);
      assert.deepEqual(steps.decls.map(showDecl), ["group Steps 1-6"]);
      assert.deepEqual(steps.markers, []);
    },
  },
  {
    name: "C#: NUnit per-case Ignore, IgnoreReason, and Explicit, and #if regions as conditions",
    path: "tests/Calc.Tests/CalcTests.cs",
    lines: ["public class CalcTests", "{", "    [TestCase(2, 2, 4, Ignore = \"flaky\")]", "    [TestCase(1, 1, 2)]", "    public void Adds(int a, int b, int c) { }",
      "    [TestCase(1, IgnoreReason = \"x\")]", "    public void Subs(int a) { }", "    [TestCase(1, Explicit = true)]", "    public void Muls(int a) { }",
      "    [TestCase(1, Explicit = false)]", "    public void Divs(int a) { }", "#if RUN_FLAKY", "    [Fact]", "    public void Flaky() { }", "#else", "    [Fact]",
      "    public void Stable() { }", "#endif", "#if DEBUG && !NETFRAMEWORK", "#if false", "    [Fact] public void Off() { }", "#endif", "    [Fact] public void Dbg() { }",
      "#endif", "#if true", "    [Fact] public void On() { }", "#endif", "#ifdef LEGACY", "    [Fact] public void Old() { }", "#endif", "}"],
    markers: ["skip/annotation 3 CalcTests > Adds", "skip/annotation 6 CalcTests > Subs", "skip/annotation 8 CalcTests > Muls", "skip/annotation 12 CalcTests > Flaky if !(RUN_FLAKY)",
      "skip/annotation 15 CalcTests > Stable if !(!(RUN_FLAKY))", "skip/annotation 19 CalcTests > Off if !(DEBUG&&!NETFRAMEWORK)",
      "skip/annotation 19 CalcTests > Dbg if !(DEBUG&&!NETFRAMEWORK)", "skip/annotation 20 CalcTests > Off", "skip/annotation 28 CalcTests > Old if !(LEGACY)"],
    check(result) { assert.deepEqual(existingOf(result), [false, false, false, true, true, true, true, false, true]); },
  },
  {
    name: "C#: a class head and an attributed member on one line (ER-3)",
    path: "src/Foo.UnitTests/PriceTest.cs",
    lines: ["public class PriceTest { [Fact(Skip = \"flaky\")] public void Adds() { Assert.Equal(3, 3); } }", "namespace N { public class Q { [Fact] public void B() { } } }",
      "public class R {", "    [Fact] public void C() { }", "}"],
    decls: ["group PriceTest 1-1", "test PriceTest > Adds 1-1", "group N 2-2", "group N > Q 2-2", "test N > Q > B 2-2", "group R 3-5", "test R > C 4-4"],
    markers: ["skip/annotation 1 PriceTest > Adds"],
    check() {
      // Call heads are read once per line, not again after the group's `{`.
      const kt = build("src/test/kotlin/S.kt", ["class S : FunSpec({ test(\"a\") { } })", "class T { @Test fun b() { } }"]);
      assert.deepEqual(kt.decls.map(showDecl), ["group S 1-1", "test S > a 1-1", "group T 2-2", "test T > b 2-2"]);
    },
  },
  {
    name: "PHPUnit: requirement attributes and @requires docblocks are conditions; Pest's titled call with no closure is a todo",
    path: "tests/CalcTest.php",
    lines: ["<?php", "/**", " * @requires extension redis", " */", "class CalcTest extends TestCase", "{", "    #[Test]", "    #[RequiresPhp('>= 99.0')]",
      "    public function adds(): void {}", "    /** @requires PHP >= 99.0 */", "    public function testSubs(): void {}", "    #[RequiresOperatingSystemFamily('Linux'), Test]",
      "    public function muls(): void {}", "    public function testDivs(): void {}", "}"],
    markers: ["skip/annotation 3 CalcTest if !(requires extension redis)", "skip/annotation 8 CalcTest > adds if !(RequiresPhp(\">= 99.0\"))",
      "skip/annotation 10 CalcTest > testSubs if !(requires PHP>=99.0)", "skip/annotation 12 CalcTest > muls if !(RequiresOperatingSystemFamily(\"Linux\"))"],
    check(result) {
      assert.deepEqual(existingOf(result), [true, true, true, true]);
      const pest = build("tests/Feature/PestTest.php", ["<?php", "it('adds');", "test('subs');", "it('muls')->todo();", "it('divs', function () {});", "describe('d');"]);
      assert.deepEqual(pest.markers.map((m) => showMarker(pest, m)), ["todo/call 2 adds", "todo/call 3 subs", "todo/call 4 muls"]);
    },
  },
  {
    name: "RSpec: hash-rocket metadata, and skip or pending in a one-line brace or do hook",
    path: "spec/calc_spec.rb",
    lines: ["RSpec.describe Calc, :skip => true do", "  before { skip(\"wip\") }", "  before(:each) { skip \"wip\" }", "  before { skip }", "  before do skip \"wip\" end",
      "  it \"adds\", :skip => \"later\" do", "  end", "  it \"subs\", :pending => true do", "  end", "  it \"muls\", :focus => true do", "  end",
      "  it \"divs\", :skip => false do", "  end", "  let(:items) { skip_list }", "  it \"x\" do", "    m = { skip: 1 }", "  end", "  it \"y\", :slow => ENV[\"CI\"] do", "  end",
      "  it \"z\", :skip => ENV[\"CI\"] do", "  end", "end"],
    markers: ["skip/call 1 Calc", "skip/statement 2 Calc via hook", "skip/statement 3 Calc via hook", "skip/statement 4 Calc via hook", "skip/statement 5 Calc via hook",
      "skip/call 6 Calc > adds", "skip/call 8 Calc > subs", "focus/call 10 Calc > muls", "skip/call 20 Calc > z if ENV[\"CI\"]"],
  },
]);

// ------------------------------------------------------------- fix round, stage 5

// Structural skips: a guard around a test or group head, or an early return
// in a describe callback before it, is a skip marker of form "guard" on that
// declaration, its condition the negated guard; a collection opt-out is one
// of form "collect" (pytest's class prefix, __test__, a def nested in a
// function, an MSTest class without [TestClass]). Conditional guards and every
// collect marker carry `existing`. Tests record how many table rows they run
// (cases), and the model lists blocks that swallow or never run assertions.
const collectOf = (result) => result.markers.map((m) => Boolean(m.collect));
cases("stage5", [
  {
    name: "guards: if, else, and same-line guards around JS test heads, and an early return in a describe callback",
    path: "tests/a.test.js",
    lines: ["describe('cart', () => {", "  if (!process.env.CI) {", "    it('a', () => {});", "  } else {", "    it('b', () => {});", "  }", "  win && it('c', () => {});",
      "  [1].forEach((x) => { if (!x) return; });", "  if (process.env.SLOW) return;", "  it('d', () => {});", "  if (false) {", "    it('e', () => {});", "  }", "});"],
    markers: ["skip/guard 2 cart > a if !(!process.env.CI)", "skip/guard 4 cart > b if !(!(!process.env.CI))", "skip/guard 7 cart > c if !(win)",
      "skip/guard 9 cart > d if process.env.SLOW", "skip/guard 9 cart > e if process.env.SLOW", "skip/guard 11 cart > e"],
    check(result) {
      assert.deepEqual(existingOf(result), [true, true, true, true, true, false]);
      // Kotest's `when("x") {` is a group head, not a guard of the tests in it.
      const kt = build("src/test/kotlin/CalcSpec.kt", ["import io.kotest.core.spec.style.BehaviorSpec", "class CalcSpec : BehaviorSpec({", "  given(\"a calc\") {",
        "    when(\"adding\") {", "      then(\"sums\") { }", "    }", "  }", "})"]);
      assert.deepEqual(kt.markers, []);
      // A class is a group with no callback: a return in its methods, before
      // a method named like a group call, is no early return.
      const world = build("tests/world.test.ts", ["class World {", "  snapshot() {", "    return { a: 1 };", "  }", "  private context() {", "    return {};", "  }", "}"]);
      assert.deepEqual(world.markers, []);
      // A return after closers on its line that end a bracket opened above.
      const after = build("tests/after.test.js", ["describe('x', () => {", "  helper(() => {", "    setup();", "  }); if (x) return;", "  it('a', () => {});", "});"]);
      assert.deepEqual(after.markers.map((m) => showMarker(after, m)), ["skip/guard 4 x > a if x"]);
    },
  },
  {
    name: "guards: a Python def or class under an if guards only that declaration; a one-line def's trailing if is its body",
    path: "tests/test_a.py",
    lines: ["import sys", "if sys.platform == 'win32':", "    def test_a():", "        pass", "    class TestB:", "        def test_c(self):", "            pass", "def test_d():", "    pass",
      "def test_e(): assert f() if flag else True"],
    markers: ["skip/guard 2 test_a if !(sys.platform==\"win32\")", "skip/guard 2 TestB if !(sys.platform==\"win32\")"],
  },
  {
    name: "collection: a class off the Test prefix, __test__ on a class or a function, a nested def, and __init__",
    path: "tests/test_a.py",
    lines: ["class Helpers:", "    def test_a(self):", "        pass", "class TestB:", "    __test__ = False", "    def test_b(self):", "        pass", "def test_c():", "    pass",
      "test_c.__test__ = False", "def test_d():", "    def test_e():", "        pass", "class TestF:", "    def __init__(self):", "        pass", "    def test_f(self):", "        pass",
      "class Mixin:", "    def test_g(self):", "        pass", "class TestH(Mixin):", "    pass", "class Case(unittest.TestCase):", "    def test_i(self):", "        pass",
      "class TestJ:", "    __test__ = flag", "    def test_j(self):", "        pass", "class TestK:", "    __test__ = True"],
    markers: ["skip/collect 1 Helpers", "skip/collect 5 TestB", "skip/collect 10 test_c", "skip/collect 12 test_d > test_e", "skip/collect 14 TestF",
      "skip/collect 28 TestJ if !(flag)"],
    check(result) { assert.ok(collectOf(result).every(Boolean)); assert.ok(existingOf(result).every(Boolean)); },
  },
  {
    name: "collection: an MSTest class without [TestClass]; NUnit and xUnit classes need none; an abstract or inherited base is no finding",
    path: "tests/Calc.Tests/CalcTests.cs",
    lines: ["public class A", "{", "    [TestMethod]", "    public void T1() { }", "}", "[TestClass]", "public class B", "{", "    [TestMethod]", "    public void T2() { }", "}",
      "public class C", "{", "    [Test]", "    public void T3() { }", "}", "public abstract class D", "{", "    [TestMethod]", "    public void T4() { }", "}",
      "public class E", "{", "    [DataTestMethod]", "    public void T5() { }", "}", "[TestClass]", "public class F : E", "{", "}"],
    markers: ["skip/collect 1 A"],
  },
  {
    name: "vocabulary: pytest.raises or assertRaises of AssertionError is an expected failure",
    path: "tests/test_a.py",
    lines: ["import pytest as pt", "def test_a():", "    with pt.raises(AssertionError):", "        assert 1 == 2", "class TestB(unittest.TestCase):", "    def test_b(self):",
      "        with self.assertRaises(AssertionError):", "            assert 1 == 2", "def test_c():", "    with pt.raises(ValueError):", "        int('x')"],
    markers: ["skip/statement 3 test_a", "skip/statement 7 TestB > test_b"],
    check(result) { assert.deepEqual(existingOf(result), [true, true]); },
  },
  {
    name: "rows: a test's table rows in .each arrays and templates, parametrize lists, and per-case attributes",
    path: "tests/a.test.js",
    lines: ["test.each([[1, 2], [3, 4], [5, 6]])('a %i', (x) => {});", "it.each`", "  x    | y", "  ${1} | ${2}", "  ${3} | ${4}", "`('b $x', () => {});",
      "test.each(ROWS)('c %i', () => {});", "it('d', () => {});", "describe.each([[1], [2]])('e %i', () => {});"],
    check(result) {
      assert.deepEqual(result.decls.map((d) => d.name + ":" + d.cases), ["a %i:3", "b $x:2", "c %i:undefined", "d:undefined", "e %i:undefined"]);
      const py = build("tests/test_a.py", ["@pytest.mark.parametrize('a', [1, 2, 3])", "@pytest.mark.parametrize('b', (4, 5))", "def test_a(a, b):", "    pass",
        "@pytest.mark.parametrize('c', VALUES)", "def test_b(c):", "    pass", "@pytest.mark.parametrize(argnames='d', argvalues=[[1, 2]])", "def test_c(d):", "    pass"]);
      assert.deepEqual(py.decls.map((d) => d.name + ":" + d.cases), ["test_a:6", "test_b:undefined", "test_c:1"]);
      const cs = build("tests/Calc.Tests/C.cs", ["public class C", "{", "    [Theory]", "    [InlineData(1)]", "    [InlineData(2)]", "    public void A(int x) { }",
        "    [TestCase(1)]", "    public void B(int x) { }", "    [Fact]", "    public void D() { }", "}"]);
      assert.deepEqual(cs.decls.map((d) => d.name + ":" + d.cases), ["C:undefined", "A:2", "B:1", "D:undefined"]);
    },
  },
  {
    name: "blocks: handlers that swallow assertion failures, and blocks that never run, inside tests",
    path: "tests/a.test.js",
    lines: ["it('a', () => {", "  try {", "    expect(f()).toBe(1);", "  } catch (e) {", "    console.warn('known', e);", "  }", "});", "it('b', () => {", "  try {",
      "    expect(f()).toBe(1);", "  } catch (e) {", "    throw e;", "  }", "  if (false) {", "    expect(g()).toBe(2);", "  }", "  try { expect(h()).toBe(3); } catch {}", "});",
      "function helper() {", "  try { expect(1).toBe(1); } catch (e) {}", "}"],
    check(result) {
      assert.deepEqual(result.blocks.map((b) => b.kind + " " + b.line + " " + b.from + "-" + b.to + " " + result.decls[b.owner].name),
        ["swallow 4 2-4 a", "dead 14 14-16 b", "swallow 17 17-17 b"]);
    },
  },
  {
    name: "blocks: Python except and Ruby rescue by exception type, and if False",
    path: "tests/test_a.py",
    lines: ["def test_a():", "    try:", "        assert f() == 1", "    except AssertionError:", "        pass", "def test_b():", "    try:", "        assert f() == 1",
      "    except ValueError:", "        pass", "def test_c():", "    try:", "        assert f() == 1", "    except Exception as e:", "        print(e)", "        raise",
      "def test_d():", "    if False:", "        assert f() == 1", "def test_e():", "    try:", "        assert f() == 1", "    except:", "        log.warning('x')"],
    check(result) {
      assert.deepEqual(result.blocks.map((b) => b.kind + " " + b.line + " " + b.from + "-" + b.to + " " + result.decls[b.owner].name),
        ["swallow 4 2-3 test_a", "dead 18 18-19 test_d", "swallow 23 21-22 test_e"]);
      const rb = build("spec/a_spec.rb", ["describe 'x' do", "  it 'a' do", "    begin", "      expect(f).to eq(1)", "    rescue Exception", "      nil", "    end", "  end",
        "  it 'b' do", "    begin", "      expect(f).to eq(1)", "    rescue => e", "      nil", "    end", "  end", "end"]);
      assert.deepEqual(rb.blocks.map((b) => b.kind + " " + b.line + " " + b.from + "-" + b.to + " " + rb.decls[b.owner].name), ["swallow 5 3-4 a"]);
    },
  },
]);

// ------------------------------------------------------------- final fixes, stage 1

// FP5 residue, FE-4, F4, F2 (lead decision): a skip, only, or todo key in a
// literal is a marker only where it can gate a test: a test or group call's
// options or config, or a row of a table a test iterates (in Go and Rust,
// any table row in a test file or test module).
cases("final1 data keys", [
  {
    name: "JS: expected values, subject options, and an un-iterated array are data; iterated rows and test-call config are markers",
    path: "tests/args.test.js",
    lines: [
      "const expected = { skip: true, only: false };",
      "expect(parse(['--skip'])).toEqual(expected);",
      "const result = migrate({ skip: true });",
      "renderHook(() => useQuery(Q, { skip: true }));",
      "const tasks = [{ name: 'a' }, { name: 'b', skip: true }];",
      "expect(filter(tasks)).toHaveLength(1);",
      "function opts() { return { only: true }; }",
      "const cases = [{ name: 'x', skip: true }];",
      "for (const c of cases.filter((c) => !c.skip)) it(c.name, () => {});",
      "const table = [{ todo: true }];",
      "it.each(table)('t', ({ todo }) => {});",
      "[{ skip: true }].forEach((c) => it('z', () => {}));",
      "test.describe.configure({ only: true });",
      "describe.each([{ opts: { skip: true } }])('g', () => {});",
    ],
    // Line 14's key sits in a row's field, which is data (closing fixes, stage 2).
    markers: ["skip/data 8 none", "todo/data 10 none", "skip/data 12 none", "focus/data 13 none"],
  },
  {
    name: "Ruby: an expected hash is data, an iterated array of rows is a marker",
    path: "spec/args_spec.rb",
    lines: [
      "describe Args do",
      "  it 'parses' do",
      "    expected = { skip: true }",
      "    expect(Args.parse(['--skip'])).to eq(expected)",
      "  end",
      "  cases = [{ name: 'a', skip: true }]",
      "  cases.each do |c|",
      "    next if c[:skip]",
      "    it(c[:name]) { expect(1).to eq(1) }",
      "  end",
      "end",
    ],
    markers: ["skip/data 6 none"],
  },
  {
    name: "Go: a want value and a subject argument are data; slice and map rows are markers",
    path: "pkg/opts_test.go",
    lines: [
      "func TestParse(t *testing.T) {",
      "\twant := Opts{skip: true}",
      "\tgot := Parse(Opts{only: true})",
      "\tif got != want { t.Fatal(\"x\") }",
      "\ttests := []struct{ name string; skip bool }{",
      "\t\t{name: \"a\", skip: true},",
      "\t}",
      "\tm := map[string]Case{",
      "\t\t\"b\": {only: true},",
      "\t}",
      "\tn := []*Case{&Case{todo: true}}",
      "\tfor _, tc := range tests { if tc.skip || tc.only || tc.todo { continue } }",
      "\t_, _ = m, n",
      "}",
    ],
    markers: ["skip/data 6 none", "focus/data 9 none", "todo/data 11 none"],
  },
  {
    name: "Rust: production code with no test module holds no marker; in a test module a want value is data and a row is a marker",
    path: "src/walk.rs",
    lines: [
      "pub fn hidden_options() -> WalkOptions { WalkOptions { skip: true, depth: 2 } }",
      "pub const DEFAULTS: [Opt; 1] = [Opt { only: true }];",
    ],
    markers: [],
  },
  {
    name: "Rust: in a test module a want value is data and a vec row is a marker",
    path: "src/lib.rs",
    lines: [
      "#[cfg(test)]",
      "mod tests {",
      "    #[test]",
      "    fn table() {",
      "        let want = Opts { skip: true };",
      "        let cases = vec![Case { a: 1, skip: true }];",
      "        for c in cases { if c.skip { continue; } assert_eq!(c.a, 1); }",
      "        assert_eq!(parse(), want);",
      "    }",
      "}",
    ],
    markers: ["skip/data 6 none"],
  },
]);

// ------------------------------------------------------------- final fixes, stage 2

// Engine bugs: forms the vocabulary names that the model read wrongly.
const showBlocks = (result) => result.blocks.map((b) => b.kind + " " + b.line + " " + b.from + "-" + b.to + " " + result.decls[b.owner].name);
const kindsOf = (result) => result.decls.map((d) => d.kind + " " + (d.name || "?"));

test("final2 E3: never-run if blocks in Go, Rust, and Swift, with braces and no parentheses; a Swift catch is no handler", () => {
  const go = build("calc/calc_test.go", ["func TestAdd(t *testing.T) {", "\tif false {", "\t\trequire.Equal(t, 3, Add(1, 2))", "\t}",
    "\tif (false) {", "\t\tt.Fatal(\"x\")", "\t}", "\tif ok {", "\t\tt.Fatal(\"y\")", "\t}", "\tif false {", "\t\tt.Log(\"off\")", "\t} else {", "\t\tt.Fatal(\"z\")", "\t}", "}"]);
  // The block ends at the if's own brace, so an else block still runs.
  assert.deepEqual(showBlocks(go), ["dead 2 2-4 TestAdd", "dead 5 5-7 TestAdd", "dead 11 11-13 TestAdd"]);
  const rs = build("tests/calc.rs", ["#[test]", "fn adds() {", "    if false {", "        assert_eq!(add(1, 2), 3);", "    }", "    if cfg!(windows) {", "        assert!(true);", "    }", "}"]);
  assert.deepEqual(showBlocks(rs), ["dead 3 3-5 adds"]);
  const sw = build("Tests/CalcTests/CalcTests.swift", ["class CalcTests: XCTestCase {", "    func testAdd() {", "        if false {", "            XCTAssertEqual(add(1, 2), 3)",
    "        }", "        do {", "            XCTAssertEqual(try parse(\"1\"), 1)", "        } catch {", "        }", "    }", "}"]);
  assert.deepEqual(showBlocks(sw), ["dead 3 3-5 testAdd"]);
});

test("final2 E5: a literal false joined by && or and never holds, and a brace-less if body is its next statement", () => {
  const table = [["false&&add", "never"], ["x&&false", "never"], ["False and add", "never"], ["(a||b)&&0", "never"], ["a&&false||b", "conditional"],
    ["!false&&x", "conditional"], ["a&&b", "conditional"], ["false||x", "conditional"], ["band and False", "never"], ["android", "conditional"]];
  for (const [condition, expected] of table) assert.equal(classifyCondition(condition), expected, condition);
  const js = build("tests/a.test.js", ["it('a', () => {", "  if (false && add) {", "    expect(add(1, 2)).toBe(3);", "  }", "  if (false) expect(add(1, 2)).toBe(3);",
    "  if (x && false)", "    expect(f(", "      1)).toBe(3);", "  if (add && true) { expect(1).toBe(1); }", "});"]);
  assert.deepEqual(showBlocks(js), ["dead 2 2-4 a", "dead 5 5-5 a", "dead 6 6-8 a"]);
  const py = build("tests/test_a.py", ["def test_a():", "    if False and add:", "        assert add(1, 2) == 3"]);
  assert.deepEqual(showBlocks(py), ["dead 2 2-3 test_a"]);
});

cases("final2 python imports", [
  {
    name: "E1, E4: parenthesized from-imports over several lines, from-import aliases, and pytest's skip, xfail, and importorskip imported by name",
    path: "tests/test_calc.py",
    lines: [
      "from pytest import (",
      "    fixture,",
      "    mark,",
      ")",
      "from unittest import (",
      "    TestCase,",
      "    skip as sk,",
      ")",
      "from pytest import mark as m, skip, xfail as xf, importorskip as ios",
      "class TestCalc(TestCase):",
      "    @mark.skip",
      "    def test_a(self): pass",
      "    @sk(\"x\")",
      "    def test_b(self): pass",
      "    @m.skipif(X, reason=\"r\")",
      "    def test_c(self): pass",
      "    def test_d(self):",
      "        skip(\"x\")",
      "    def test_e(self):",
      "        xf(\"x\")",
      "    def test_f(self):",
      "        ios(\"yaml\")",
      "    def test_g(self):",
      "        self.skip(\"x\")",
    ],
    markers: ["skip/annotation 11 TestCalc > test_a", "skip/annotation 13 TestCalc > test_b", "skip/annotation 15 TestCalc > test_c if X", "skip/statement 18 TestCalc > test_d",
      "skip/statement 20 TestCalc > test_e", "skip/statement 22 TestCalc > test_f if ios(\"yaml\")"],
  },
  {
    name: "E1 control: names on continuation lines of another module's import are not pytest's or unittest's",
    path: "tests/test_other.py",
    lines: ["from mylib import (", "    mark,", "    skip,", ")", "@mark.skip", "def test_a(): pass", "def test_b():", "    skip(\"x\")"],
    markers: [],
  },
  {
    name: "F8: a module-level importorskip is owned by the module or its class",
    path: "tests/test_np.py",
    lines: ["import pytest", "np = pytest.importorskip(\"numpy\")", "class TestX:", "    pd = pytest.importorskip(\"pandas\")", "    def test_x(self): pass",
      "def test_a():", "    yaml = pytest.importorskip(\"yaml\")"],
    markers: ["skip/module 2 module if pytest.importorskip(\"numpy\")", "skip/module 4 TestX if pytest.importorskip(\"pandas\")",
      "skip/statement 7 test_a if pytest.importorskip(\"yaml\")"],
  },
]);

cases("final2 js", [
  {
    name: "E2: TypeScript type arguments on a test call or its .each and .for keep the test and its markers",
    path: "tests/calc.test.ts",
    lines: [
      "interface Case { a: number }",
      "it.skip.each<Case>([{ a: 1 }])('sum $a', ({ a }) => { expect(a).toBe(1); });",
      "test.only.each<Case>([{ a: 1 }])('t $a', () => {});",
      "describe.skip.each<Array<Case>>([[{ a: 1 }]])('g $a', () => {",
      "  it('x', () => {});",
      "});",
      "it.skip.for<Case>([{ a: 1 }])('f $a', () => {});",
      "it<Ctx>('typed', () => {});",
      "it.each<Case>([{ a: 1 }])('plain $a', () => {});",
    ],
    check(result) {
      assert.deepEqual(kindsOf(result), ["group Case", "test sum $a", "test t $a", "group g $a", "test x", "test f $a", "test typed", "test plain $a"]);
      assert.deepEqual(result.markers.map((m) => m.kind + " " + m.line + " " + ownerName(result, m.owner)),
        ["skip 2 sum $a", "focus 3 t $a", "skip 4 g $a", "skip 7 f $a"]);
      assert.deepEqual(result.decls.map((d) => d.cases), [undefined, 1, 1, undefined, undefined, 1, undefined, 1]);
    },
  },
  {
    name: "E6: a member call on a test-call alias reads the member's marker",
    path: "tests/a.test.js",
    lines: ["const tt = test;", "tt('adds', () => {});", "tt.skip('subs', () => {});", "tt.only('muls', () => {});", "tt.todo('divs');", "tt.each([1])('x %i', () => {});",
      "tt.helper('y', () => {});"],
    check(result) {
      assert.deepEqual(kindsOf(result), ["test adds", "test subs", "test muls", "test divs"]);
      assert.deepEqual(result.markers.map((m) => m.kind + " " + m.line + " " + ownerName(result, m.owner)), ["skip 3 subs", "focus 4 muls", "todo 5 divs"]);
    },
  },
]);

cases("final3 vocabulary", [
  {
    name: "G5: a test or group call imported under another name is a test-call alias; other renamed imports are not",
    path: "tests/a.test.js",
    lines: ["import { test as check, describe as group, expect } from 'vitest';", "import {", "  it as spec,", "  beforeEach,", "} from '@jest/globals';",
      "import { test as base } from '@playwright/test';", "import { skip as nope, it } from './util';", "check('adds', () => {});", "check.skip('subs', () => {});",
      "group('g', () => {", "  spec('inner', () => {});", "});", "base.extend({ page: 1 });", "nope('n', () => {});"],
    check(result) {
      assert.deepEqual(kindsOf(result), ["test adds", "test subs", "group g", "test inner"]);
      assert.deepEqual(result.markers.map((m) => m.kind + " " + m.line + " " + ownerName(result, m.owner)), ["skip 9 subs"]);
    },
  },
  {
    name: "G1: a helper skips through the test context a test passes it; a parameter no test passes its context is no context",
    path: "tests/a.test.js",
    lines: ["function needDb(ctx) {", "  if (!process.env.DB) ctx.skip();", "}", "const later = (why, c) => { c.todo('later'); };", "function page(q) { q.skip(10); }",
      "function fresh(ctx) { ctx.skip(); }", "it('a', (ctx) => {", "  needDb(ctx);", "  later('x', ctx);", "  page(query);", "});", "it('b', () => {", "  fresh(ctx);", "});"],
    check(result) {
      assert.deepEqual(result.markers.map((m) => m.kind + " " + m.line + " " + ownerName(result, m.owner) + (m.conditional ? " if " + m.condition : "")),
        ["skip 2 needDb if !process.env.DB", "todo 4 later"]);
    },
  },
]);

test("final2 FE-5, F6: definitions in branches that exclude each other count once; sequential ones still count", () => {
  const countOf = (path, lines, name) => {
    const scanned = scan(lines.join("\n") + "\n", path);
    const defs = definitions(scanned, model(scanned, path));
    return [...defs.values()].filter((d) => d.name === name).map((d) => d.count + "@" + d.line);
  };
  // FE-5: one test per Python version; F6: per platform, in a class too.
  assert.deepEqual(countOf("tests/test_a.py", ["import sys", "if sys.version_info >= (3, 11):", "    def test_eg():", "        assert ExceptionGroup",
    "else:", "    def test_eg():", "        assert True"], "test_eg"), ["1@6"]);
  assert.deepEqual(countOf("tests/test_a.py", ["class TestSep:", "    if sys.platform == 'win32':", "        def test_sep(self):", "            assert SEP == '\\\\'",
    "    elif sys.platform == 'darwin':", "        def test_sep(self):", "            assert SEP == '/'", "    else:", "        def test_sep(self):", "            assert SEP == '/'"], "test_sep"), ["1@9"]);
  // An optional dependency: the except and else arms of a try exclude each other.
  assert.deepEqual(countOf("tests/test_np.py", ["try:", "    import numpy", "except ImportError:", "    def test_np():", "        pytest.skip('no numpy')",
    "else:", "    def test_np():", "        assert numpy.add(1, 2) == 3"], "test_np"), ["1@7"]);
  // Minitest, and a case statement's arms.
  assert.deepEqual(countOf("test/paths_test.rb", ["class PathsTest < Minitest::Test", "  if Gem.win_platform?", "    def test_sep", "      assert_equal '\\\\', SEP",
    "    end", "  else", "    def test_sep", "      assert_equal '/', SEP", "    end", "  end", "end"], "test_sep"), ["1@7"]);
  assert.deepEqual(countOf("test/os_test.rb", ["class OsTest < Minitest::Test", "  case RUBY_PLATFORM", "  when /mswin/", "    def test_os", "    end",
    "  when /darwin/", "    def test_os", "    end", "  end", "end"], "test_os"), ["1@7"]);
  // Controls: a plain redefinition, a def after a guarded one, two separate
  // ifs, a try body and its else, two defs in one arm, a loop's body and its
  // else, and an except arm and a finally all run together.
  assert.deepEqual(countOf("tests/test_b.py", ["def test_x():", "    pass", "def test_x():", "    pass"], "test_x"), ["2@3"]);
  assert.deepEqual(countOf("tests/test_b.py", ["if a:", "    def test_x():", "        pass", "def test_x():", "    pass"], "test_x"), ["2@4"]);
  assert.deepEqual(countOf("tests/test_b.py", ["if a:", "    def test_x():", "        pass", "if b:", "    def test_x():", "        pass"], "test_x"), ["2@5"]);
  assert.deepEqual(countOf("tests/test_b.py", ["try:", "    def test_x():", "        pass", "except ImportError:", "    pass", "else:", "    def test_x():", "        pass"], "test_x"),
    ["2@7"]);
  assert.deepEqual(countOf("tests/test_b.py", ["if a:", "    def test_x():", "        pass", "    def test_x():", "        pass", "else:", "    def test_x():", "        pass"], "test_x"),
    ["2@7"]);
  assert.deepEqual(countOf("tests/test_b.py", ["for v in (1,):", "    def test_x():", "        pass", "else:", "    def test_x():", "        pass"], "test_x"), ["2@5"]);
  assert.deepEqual(countOf("tests/test_b.py", ["try:", "    import numpy", "except ImportError:", "    def test_x():", "        pass", "finally:", "    def test_x():", "        pass"],
    "test_x"), ["2@7"]);
});

cases("final2 hooks", [
  {
    name: "F3: only the runners' hook names are hooks; setup_database, setUpFixtures, and teardown_db are helpers",
    path: "tests/test_store.py",
    lines: ["def setup_module(): pass", "def teardown_function(): pass", "def setup_database(): pass", "def teardown_db(): pass", "class TestA(unittest.TestCase):",
      "    def setUp(self): pass", "    def setUpClass(cls): pass", "    def setUpTestData(cls): pass", "    def setUpFixtures(self): pass", "    def asyncTearDown(self): pass", "    def setup_method(self): pass",
      "    def test_a(self): pass"],
    check(result) {
      assert.deepEqual(kindsOf(result), ["hook setup_module", "hook teardown_function", "function setup_database", "function teardown_db", "group TestA",
        "hook setUp", "hook setUpClass", "hook setUpTestData", "function setUpFixtures", "hook asyncTearDown", "hook setup_method", "test test_a"]);
      const rb = build("test/user_test.rb", ["class UserTest < Minitest::Test", "  def setup", "  end", "  def setup_user", "  end", "  def before_setup", "  end", "  def test_a", "  end", "end"]);
      assert.deepEqual(kindsOf(rb), ["group UserTest", "hook setup", "function setup_user", "hook before_setup", "test test_a"]);
      const java = build("src/test/java/ServerTest.java", ["public class ServerTest extends TestCase {", "  protected void setUp() { }", "  private void setUpServer() { }",
        "  @Test public void testA() { }", "}"]);
      assert.deepEqual(kindsOf(java), ["group ServerTest", "hook setUp", "function setUpServer", "test testA"]);
      const swift = build("Tests/ATests/ATests.swift", ["class ATests: XCTestCase {", "    override func setUpWithError() throws { }", "    func setUpServer() { }", "    func testA() { }", "}"]);
      assert.deepEqual(kindsOf(swift), ["group ATests", "hook setUpWithError", "function setUpServer", "test testA"]);
    },
  },
]);

// ------------------------------------------------------------- closing fixes, stage 1

cases("closing1", [
  {
    // R1: t.test(title, [options], fn) on a node:test callback's context is
    // a subtest; its options' skip, only, and todo keys are its markers.
    name: "R1: node:test subtests through the context, with and without await, and their options",
    path: "tests/calc.test.mjs",
    lines: ["test('calc', async (t) => {", "  await t.test('adds', { skip: true }, () => {", "    assert.equal(1 + 2, 3);", "  });",
      "  t.test('subs', { only: true }, (t2) => {", "    t2.test('deep', { todo: 'later' }, () => {});", "  });", "  await t.test('muls', () => {});", "});"],
    decls: ["test calc 1-9", "test calc > adds 2-4", "test calc > subs 5-7", "test calc > subs > deep 6-6", "test calc > muls 8-8"],
    markers: ["skip/data 2 calc > adds", "focus/data 5 calc > subs", "todo/data 6 calc > subs > deep"],
  },
  {
    name: "R1 controls: .test() on anything but the context is no test",
    path: "tests/calc.test.mjs",
    lines: ["test('calc', (t) => {", "  const ok = pattern.test('a', { skip: true });", "  other.test('b', { skip: true }, () => {});", "});",
      "it('plain', () => {", "  t.test('c', () => {});", "});"],
    decls: ["test calc 1-4", "test plain 5-7"],
    markers: [],
  },
  {
    // history H1: a brace-less else on the guarded statement's line is a
    // guard, as `else {` is, for a test head and for a skip statement.
    name: "history H1: a brace-less else before a test call or a skip statement carries the earlier branches' negated conditions",
    path: "test/e.test.ts",
    lines: ["if (DB) it('m', () => undefined);", "else it.skip('m', () => undefined);", "if (DB) {", "  it('n', f);", "} else it.skip('n', f);",
      "it('b', function () {", "  if (process.env.DB) return;", "  else this.skip();", "});", "if (DB) {", "  it('o', f);", "} else {", "  it.skip('o', f);", "}"],
    markers: ["skip/guard 1 m if !(DB)", "skip/call 2 m if !(DB)", "skip/guard 2 m if !(!(DB))", "skip/guard 3 n if !(DB)", "skip/call 5 n if !(DB)",
      "skip/guard 5 n if !(!(DB))", "skip/statement 8 b if !(process.env.DB)", "skip/guard 10 o if !(DB)", "skip/guard 12 o if !(!(DB))", "skip/call 13 o if !(DB)"],
  },
  {
    name: "H1, R2: a test's body digest ignores its markers and title line and keeps its strings",
    path: "tests/a.test.js",
    lines: ["it('a', () => {", "  expect(parse('a')).toBe(1);", "});", "it.skipIf(process.env.CI)('b', () => {", "  expect(parse('a')).toBe(1);", "});",
      "it('c', () => {", "  expect(parse('b')).toBe(1);", "});", "it.skip('d', () => {", "  expect(parse('a')).toBe(1);", "});"],
    check(result) {
      const bodies = result.decls.map((d) => d.body);
      assert.equal(bodies[0], bodies[1]);
      assert.equal(bodies[0], bodies[3]);
      assert.notEqual(bodies[0], bodies[2]);
      const rb = build("spec/a_spec.rb", ["describe 'g' do", "  it 'a', skip: ENV['CI'] do", "    expect(1).to eq(1)", "  end", "  it 'a' do", "    expect(1).to eq(1)", "  end", "end"]);
      assert.equal(rb.decls[1].body, rb.decls[2].body);
      const php = build("tests/ATest.php", ["<?php", "test('a', function () {", "    expect(1)->toBe(1);", "})->skipOnWindows();", "test('a', function () {", "    expect(1)->toBe(1);", "});"]);
      assert.equal(php.decls[0].body, php.decls[1].body);
    },
  },
]);

// ------------------------------------------------------------- vocabulary

// Every form of today's SKIP_PATTERNS, FOCUS_PATTERNS, and todo patterns, and
// the spec's extensions, each inside a test where a test owns it: the marker
// kinds the image must yield, in line order.
const VOCABULARY = [
  // JS-like, today's forms.
  ["tests/a.test.js", ["it.skip('a', () => {});"], ["skip"]],
  ["tests/a.test.js", ["test.skipIf(isWin)('a', () => {});"], ["skip"]],
  ["tests/a.test.js", ["it.fails('a', () => {});", "it.failing('b', () => {});", "test.expectFailure('c', () => {});"], ["skip", "skip", "skip"]],
  ["tests/a.test.js", ["xit('a', () => {});", "xtest('b', () => {});", "xdescribe('c', () => {});", "xcontext('d', () => {});", "xspecify('e', () => {});"],
    ["skip", "skip", "skip", "skip", "skip"]],
  ["tests/a.test.js", ["it('a', function () { this.skip(); });", "test('b', (t) => { t.skip('why'); });"], ["skip", "skip"]],
  ["tests/a.test.js", ["test('a', { skip: true }, () => {});", "test('b', {", "  skip: 'reason',", "}, () => {});"], ["skip", "skip"]],
  ["tests/a.test.js", ["it.only('a', () => {});", "fit('b', () => {});", "fdescribe('c', () => {});", "fcontext('d', () => {});", "test('e', { only: true }, () => {});"],
    ["focus", "focus", "focus", "focus", "focus"]],
  ["tests/a.test.js", ["it.todo('a');", "test('b', { todo: 'later' }, () => {});", "test('c', (t) => { t.todo(); });"], ["todo", "todo", "todo"]],
  // Python.
  ["tests/test_a.py", ["@pytest.mark.skip", "def test_a(): pass", "@pytest.mark.skipif(X, reason='r')", "def test_b(): pass",
    "@pytest.mark.xfail", "def test_c(): pass"], ["skip", "skip", "skip"]],
  ["tests/test_a.py", ["pytestmark = pytest.mark.skip", "def test_a():", "    pytest.skip('x')", "def test_b():", "    pytest.xfail('x')"], ["skip", "skip", "skip"]],
  ["tests/test_a.py", ["class T(unittest.TestCase):", "    @unittest.skip('x')", "    def test_a(self): pass", "    @unittest.skipIf(X, 'x')",
    "    def test_b(self): pass", "    @unittest.skipUnless(X, 'x')", "    def test_c(self): pass", "    @unittest.expectedFailure", "    def test_d(self): pass",
    "    def test_e(self):", "        self.skipTest('x')"], ["skip", "skip", "skip", "skip", "skip"]],
  // Go.
  ["pkg/a_test.go", ["func TestA(t *testing.T) {", "\tt.Skip(\"x\")", "\tt.Skipf(\"%s\", x)", "\tt.SkipNow()", "}"], ["skip", "skip", "skip"]],
  ["pkg/a_test.go", ["// +build ignore", "", "package a"], ["skip"]],
  // Rust.
  ["tests/a.rs", ["#[test]", "#[cfg(FALSE)]", "fn a() {}"], ["skip"]],
  // JVM.
  ["src/test/java/ATest.java", ["class ATest {", "  @Test @Ignore void a() {}", "  @EnabledIf(\"x\") @Test void b() {}",
    "  @Test void c() { Assumptions.assumeFalse(onCi); }", "}"], ["skip", "skip", "skip"]],
  ["src/test/kotlin/ASpec.kt", ["class ASpec : DescribeSpec({", "  xdescribe(\"a\") { }", "  describe(\"b\") {", "    xit(\"c\") { }", "  }", "})"], ["skip", "skip"]],
  // .NET.
  ["tests/ATests.cs", ["class ATests {", "  [Ignore]", "  [Test] public void A() {}", "  [Theory(Skip = \"x\")]", "  public void B() {}",
    "  [Fact] public void C() { Assert.Inconclusive(); }", "  [Fact] public void D() { Assert.Skip(\"x\"); }", "  [Fact] public void E() { Assert.SkipUnless(ok, \"x\"); }",
    "#if 0", "  [Fact] public void F() {}", "#endif", "}"], ["skip", "skip", "skip", "skip", "skip", "skip"]],
  // PHP.
  ["tests/ATest.php", ["<?php", "class ATest extends TestCase {", "  public function testA(): void { $this->markTestSkipped('x'); }",
    "  public function testB(): void { static::markTestSkipped('x'); }", "}"], ["skip", "skip"]],
  ["tests/Pest.php", ["<?php", "test('a', fn () => 1)->skip();", "test('b', fn () => 1)->only();", "test('c', fn () => 1)->todo();",
    "test('d', fn () => 1)->onlyOnLinux();", "test('e', fn () => 1)->skip(true);"], ["skip", "focus", "todo", "skip", "skip"]],
  // Ruby.
  ["spec/a_spec.rb", ["describe \"g\" do", "  xit \"a\" do end", "  xdescribe \"b\" do end", "  xcontext \"c\" do end", "  xexample \"d\" do end",
    "  xscenario \"e\" do end", "  it \"f\", :pending do end", "  it \"h\" do", "    pending", "  end", "  it \"i\" do", "    pending(\"x\")", "  end", "end"],
    ["skip", "skip", "skip", "skip", "skip", "skip", "skip", "skip"]],
  ["spec/a_spec.rb", ["describe \"g\" do", "  fit \"a\" do end", "  fdescribe \"b\" do end", "  fcontext \"c\" do end", "  fspecify \"d\" do end",
    "  fscenario \"e\" do end", "  it \"f\", :focus do end", "  it \"h\", focus: true do end", "end"], ["focus", "focus", "focus", "focus", "focus", "focus", "focus"]],
];

test("vocabulary: today's forms and the spec's extensions yield their kinds", () => {
  const problems = [];
  for (const [path, lines, kinds] of VOCABULARY) {
    const result = build(path, lines);
    const got = result.markers.map((m) => m.kind);
    if (JSON.stringify(got) !== JSON.stringify(kinds)) problems.push(path + " " + JSON.stringify(lines[0]) + ": " + JSON.stringify(got) + " != " + JSON.stringify(kinds));
    const orphan = result.markers.filter((m) => m.owner === null && m.form !== "data");
    if (orphan.length) problems.push(path + " " + JSON.stringify(lines[0]) + ": no owner for line " + orphan.map((m) => m.line).join(","));
  }
  assert.deepEqual(problems, []);
});

// ------------------------------------------------------------- bindings and keys

test("bindings: module-level names get a digest that changes with their code", () => {
  const pre = build("tests/test_db.py", ["HAS_DB = shutil.which(\"psql\") is not None", "def helper():", "    return 1", "def test_a(): pass"]);
  const post = build("tests/test_db.py", ["HAS_DB = False", "def helper():", "    return 1", "def test_a(): pass"]);
  assert.ok(pre.bindings.HAS_DB && post.bindings.HAS_DB);
  assert.notEqual(pre.bindings.HAS_DB, post.bindings.HAS_DB);
  assert.equal(pre.bindings.helper, post.bindings.helper);
  const js = build("tests/a.test.js", ["const isCI = !!process.env.CI;", "test('x', () => {", "  const inner = 1;", "});"]);
  assert.deepEqual(Object.keys(js.bindings), ["isCI"]);
});

test("keys: an annotation key holds its target line", () => {
  const result = build("src/test/java/A.java", ["class A {", "  @Disabled", "  @Test void a() {}", "}"]);
  assert.equal(result.markers[0].key, "@Disabled|class A{|@Test void a(){}");
});

test("marker text is the raw line", () => {
  const result = build("tests/a.test.js", ["it.skip('a', () => {}); // why"]);
  assert.equal(result.markers[0].text, "it.skip('a', () => {}); // why");
});

// ------------------------------------------------------------- robustness

test("fuzz: no input throws, and every line number is in range", () => {
  let seed = 4242;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pieces = ["it(", "it.skip(", "describe(", "'x'", "\"y\"", "() => {", "}", "})", ")", "{", "\n", "  ", "def test_a():", "class A:", "@pytest.mark.skip",
    "@Test", "#[test]", "#[ignore]", "[Fact]", "if (x) ", "else ", "this.skip();", "t.Skip()", "skip", " do", "end", "->skip()", "fn ", "func ", "#if false",
    "pytestmark = [", "]", ",", "skip: true", "x ? ", " : ", "&&", "||", "`", "${", "/re/", "\\"];
  const paths = ["a.test.js", "a_test.go", "a.rs", "ATest.java", "ATest.kt", "ASpec.groovy", "ATests.cs", "ATests.swift", "ATest.php", "test_a.py", "a_spec.rb", "a.test.dart"];
  for (let k = 0; k < 500; k++) {
    let text = "";
    const length = 1 + Math.floor(random() * 50);
    for (let j = 0; j < length; j++) text += pieces[Math.floor(random() * pieces.length)];
    const path = paths[k % paths.length];
    const image = scan(text, path);
    const result = model(image, path);
    for (const d of result.decls) assert.ok(d.line >= 1 && d.end >= d.line && d.end <= Math.max(1, image.raw.length), path + " " + JSON.stringify(text));
    for (const m of result.markers) assert.ok(m.line >= 1 && m.line <= image.raw.length, path + " " + JSON.stringify(text));
  }
});

// Its budget scales with a calibration run on a tenth of the file, as the
// linear-time cases below do, so a busy machine does not fail it (replay
// V11-2).
test("speed: a large test file models in well under two seconds per family, or in linear time", () => {
  for (const [path, unit] of [
    ["tests/big.test.js", ["describe('g', () => {", "  it('t', () => {", "    if (x) { this.skip(); }", "    expect(a).toBe(1);", "  });", "});"]],
    ["tests/test_big.py", ["class TestG:", "    @pytest.mark.skipif(X, reason=\"r\")", "    def test_t(self):", "        if x:", "            pytest.skip(\"y\")", "        assert a == 1"]],
  ]) {
    const make = (n) => {
      const lines = [];
      while (lines.length < n) lines.push(...unit);
      return lines.join("\n");
    };
    linearTime(path, modelTime(path, make, (r, n) => r.markers.length >= n / 6), 120000);
  }
});

// One long line of strings must cost linear time wherever it sits: as a
// module-level binding (digested for condition inputs), in a test body, and in
// a skip condition. Finding the value of each placeholder once rescanned the
// line, so 40,000 strings in a binding took about 13 s.
test("speed: one line of 60,000 strings models in well under two seconds", () => {
  const words = Array.from({ length: 60000 }, (_, i) => JSON.stringify("w" + i)).join(", ");
  for (const [path, text] of [
    ["tests/words.test.js", `const WORDS = [${words}];\nit("x", () => {\n  expect(WORDS.length).toBe(1);\n});\n`],
    ["tests/test_words.py", `WORDS = [${words}]\n@pytest.mark.skipif(f([${words}]), reason="r")\ndef test_x():\n    assert WORDS\n`],
  ]) {
    const image = scan(text, path);
    const started = Date.now();
    const result = model(image, path);
    const elapsed = Date.now() - started;
    assert.ok(result.bindings.WORDS, path);
    assert.ok(elapsed < 2000, path + " took " + elapsed + " ms");
  }
});

// The same for one line packed with test calls or statement markers: whether
// a head's body stays open, which head contains a position, and the trailing
// Python or Ruby guard were each found by a walk of the rest of the line.
test("speed: one line of 40,000 test calls or skip statements models in well under two seconds", () => {
  for (const [path, text, check] of [
    ["tests/its.test.js", "it(\"a\", () => {}); ".repeat(40000) + "\n", (r) => r.decls.length === 40000],
    ["tests/skips.test.js", "it(\"a\", () => { " + "if (a) this.skip(); ".repeat(40000) + "});\n", (r) => r.markers.length === 40000],
    ["tests/test_skips.py", "def test_x():\n    " + "pytest.skip(\"x\"); ".repeat(40000) + "\n", (r) => r.markers.length === 40000],
    ["tests/nested.test.js", "describe(\"g\", () => { " + "[".repeat(20000) + "it(\"a\", () => {}); ".repeat(20000) + "]".repeat(20000) + " });\n",
      (r) => r.decls.length === 20001 && r.decls[20000].parent === 0],
    // Qualified names of 20,000 nested groups once cost cubic time.
    ["tests/deep.test.js", "describe(\"g\", () => { ".repeat(20000) + "it(\"a\", () => {});" + " });".repeat(20000) + "\n",
      (r) => r.decls.length === 20001 && r.decls[20000].qname.endsWith(" > g > a") && r.decls[20000].qname.length < 2000],
    // 40,000 sibling statement lines in one block: each walked up past all
    // the siblings above it for its guards and its enclosing line.
    ["tests/block.test.js", "it(\"a\", () => {\n" + "  if (a) this.skip();\n".repeat(40000) + "});\n",
      (r) => r.markers.length === 40000 && r.markers[39999].condition === "a" && r.markers[39999].key === "if(a)this.skip();|it(\"a\",()=>{"],
    ["tests/test_block.py", "def test_x():\n    if b:\n" + "        if a: pytest.skip(\"x\")\n".repeat(40000),
      (r) => r.markers.length === 40000 && r.markers[39999].condition === "(b)&&(a)" && r.markers[39999].key === "if a:pytest.skip(\"x\")|if b:"],
  ]) {
    const image = scan(text, path);
    const started = Date.now();
    const result = model(image, path);
    const elapsed = Date.now() - started;
    assert.ok(check(result), path);
    assert.ok(elapsed < 2000, path + " took " + elapsed + " ms");
  }
});

// Fix round stage 3: 20,000 aliases and their calls, wrappers found from each
// call's nearest function, and a context callback nested in another read
// once, so neither of the last two costs the product of two counts. The
// budget scales with a calibration run (replay V11-2).
test("speed: many aliases, wrappers, and nested context callbacks model in well under two seconds, or in linear time", () => {
  for (const [path, make, check] of [
    ["tests/aliases.test.js", (n) => Array.from({ length: n }, (_, k) => "const it" + k + " = DB ? it : it.skip;\n").join("") +
      Array.from({ length: n }, (_, k) => "it" + k + "(\"t" + k + "\", () => {});\n").join(""), (r, n) => r.decls.length === n && r.markers.length === 2 * n],
    ["tests/wrappers.test.js", (n) => Array.from({ length: n }, (_, k) => "function w" + k + "(name, fn) { it(name, fn); }\n").join("") +
      Array.from({ length: n }, (_, k) => "w" + k + "(\"t" + k + "\", () => {});\n").join(""), (r, n) => r.decls.filter((d) => d.kind === "test" && d.name).length === n],
    ["tests/ctx.test.js", (n) => "it(\"a\", (t) => { ".repeat(n) + "t.skip();" + " });".repeat(n) + "\n", (r) => r.markers.length === 1],
  ]) linearTime(path, modelTime(path, make, check), 20000);
});

// Fix round stage 4: a line read again after each group's `{` on it, so
// 20,000 classes nested on one line must not each copy the rest of the line;
// and 20,000 Ginkgo specs on one line.
test("speed: one line of 20,000 nested C# classes, and of 20,000 Ginkgo specs, model in well under two seconds", () => {
  for (const [path, text, check] of [
    ["tests/A.Tests/Deep.cs", "public class C { ".repeat(20000) + "[Fact] public void A() { } " + "} ".repeat(20000) + "\n",
      (r) => r.decls.length === 20001 && r.decls[20000].kind === "test"],
    ["calc_test.go", "package calc\nimport . \"github.com/onsi/ginkgo/v2\"\nvar _ = Describe(\"g\", func() { " + "PIt(\"a\", func() {}); ".repeat(20000) + "})\n",
      (r) => r.decls.length === 20001 && r.markers.length === 20000],
  ]) {
    const image = scan(text, path);
    const started = Date.now();
    const result = model(image, path);
    const elapsed = Date.now() - started;
    assert.ok(check(result), path);
    assert.ok(elapsed < 2000, path + " took " + elapsed + " ms");
  }
});

// Fix round stage 5: handlers and never-run blocks are read per line, each
// from the block structure found once, so nesting them deeply, or one line of
// many, costs linear time; so do many early returns before many tests. Each
// input must model within two seconds or, on a busy machine, within twenty
// times its run on a tenth of the input (formatter fixes, stage 3).
test("speed: deeply nested handlers and never-run blocks, and many early returns, model in linear time", () => {
  const nested = (open, close, depth) => open.repeat(depth) + close.repeat(depth);
  const pyNest = (depth, head, tail) => {
    const out = ["def test_a():"];
    for (let k = 0; k < depth; k++) out.push(" ".repeat(4 + k) + head, " ".repeat(5 + k) + "assert f() == 1", " ".repeat(4 + k) + tail);
    return out.join("\n") + "\n";
  };
  for (const [path, make, check, size, small] of [
    // Nested in handler bodies, only the innermost handler swallows.
    ["tests/a.test.js", (n) => "it('a', () => { " + nested("try { expect(f()).toBe(1); } catch (e) { ", "} ", n) + "});\n", (r) => r.blocks.length === 1, 20000],
    ["tests/a2.test.js", (n) => "it('a2', () => { " + nested("try { expect(f()).toBe(1); ", "} catch (e) {} ", n) + "});\n", (r, n) => r.blocks.length === n, 20000],
    ["tests/b.test.js", (n) => "it('b', () => {\n" + nested("if (false) {\n", "}\n", n) + "});\n", (r, n) => r.blocks.length === n, 20000],
    ["tests/c.test.js", (n) => "it('c', () => { " + "try { expect(f()).toBe(1); } catch (e) {} ".repeat(n) + "});\n", (r, n) => r.blocks.length === n, 40000],
    ["tests/test_d.py", (n) => pyNest(n, "if False:", "pass"), (r, n) => r.blocks.length === n, 3000, 949],
    ["tests/test_e.py", (n) => pyNest(n, "try:", "except AssertionError: pass"), (r, n) => r.blocks.length === n, 3000, 949],
    ["tests/f.test.js", (n) => "describe('f', () => {\n" + "  if (x) return;\n".repeat(n) + "  it('t', () => {});\n".repeat(n) + "});\n",
      (r, n) => r.markers.length === n, 20000],
  ]) linearTime(path, modelTime(path, make, check), size, small);
});

// A test calls a helper by its bare name, or as a method through self, this,
// cls, $this, or a Go test's receiver. A member of another object that shares
// the name (json.load beside a local load()) is not a call of it.
test("calls: member access of another object is not a helper call", () => {
  const calls = (path, lines) => { const r = build(path, lines); return r.decls.filter((d) => d.kind === "test").map((d) => d.name + ":" + d.calls.join(",")); };
  assert.deepEqual(calls("tests/test_io.py", [
    "def load(name):", "    pytest.skip(\"x\")", "def test_a():", "    data = json.load(open(\"s.json\"))", "def test_b():", "    data = load(\"s.json\")",
    "def test_c(load):", "    pass", "class TestK:", "    def load(self):", "        self.skipTest(\"x\")", "    def test_d(self):", "        self.load()",
    "    def test_e(self):", "        other . load()",
  ]), ["test_a:", "test_b:load", "test_c:load", "test_d:load", "test_e:"]);
  assert.deepEqual(calls("tests/a.test.js", ["function reset() { this.skip(); }", "it('a', () => { db.reset(); });", "it('b', () => { reset(); });",
    "it('c', function () { this.reset(); });", "it('d', () => { db?.reset(); });"]), ["a:", "b:reset", "c:reset", "d:"]);
  assert.deepEqual(calls("tests/MathTest.php", ["<?php", "class MathTest extends TestCase {", "  private function guard(): void { $this->markTestSkipped('x'); }",
    "  public function testA(): void { $this->guard(); }", "  public function testB(): void { $other->guard(); }", "}"]), ["testA:guard", "testB:"]);
  assert.deepEqual(calls("pkg/s_test.go", ["package pkg", "func (s *Suite) needDB() { s.T().Skip() }", "func (s *Suite) TestA() { s.needDB() }",
    "func (s *Suite) TestB() { other.needDB() }", "func TestC(t *testing.T) { needDB() }"]), ["TestA:needDB", "TestB:", "TestC:needDB"]);
});

// Past 64 heads on a line, containerAt sweeps. Statement rules are read one
// after another, so a later rule's marker can sit left of an earlier one's:
// the sweep must start over rather than answer from heads it dropped. (The
// test context skips are read before the rules, so the left marker is
// Jasmine's pending(), whose rule comes after this.skip()'s.)
test("owners: a line of many tests owns markers found out of order", () => {
  const tests = Array.from({ length: 70 }, (_, k) => "it(\"t" + k + "\", (t) => { " + (k === 3 ? "pending(); " : k === 60 ? "this.skip(); " : "") + "});");
  const result = build("tests/many.test.js", ["describe(\"g\", () => { " + tests.join(" ") + " });"]);
  assert.deepEqual(result.markers.map((m) => showMarker(result, m)), ["skip/statement 1 g > t60", "skip/statement 1 g > t3"]);
});

test("guards: a trailing Python or Ruby if guards only its own statement", () => {
  const py = build("tests/test_g.py", ["def test_a():", "    pytest.skip(\"x\"); y = 1 if a else 2", "def test_b():", "    pytest.skip(\"x\") if a else None"]);
  assert.deepEqual(py.markers.map((m) => showMarker(py, m)), ["skip/statement 2 test_a", "skip/statement 4 test_b if a"]);
  const rb = build("test/g_test.rb", ["class GTest < Minitest::Test", "  def test_a", "    skip; x = 1 if a", "  end", "  def test_b", "    skip if a", "  end", "end"]);
  assert.deepEqual(rb.markers.map((m) => showMarker(rb, m)), ["skip/statement 3 GTest > test_a", "skip/statement 6 GTest > test_b if a"]);
});

test("bindings: a digest keeps each string's value in its place", () => {
  const a = build("tests/a.test.js", ["const W = [\"a\", \"b\", \"c\"];", "it('x', () => {});"]);
  const b = build("tests/a.test.js", ["const W = [\"a\", \"c\", \"b\"];", "it('x', () => {});"]);
  const c = build("tests/a.test.js", ["const W = [\"a\", \"b\", \"c\"];", "it('x', () => {});"]);
  assert.notEqual(a.bindings.W, b.bindings.W);
  assert.equal(a.bindings.W, c.bindings.W);
  const cond = build("tests/test_c.py", ["@pytest.mark.skipif(f(\"a\", \"b\") and g(\"c\"), reason=\"r\")", "def test_x(): pass"]);
  assert.equal(cond.markers[0].condition, "f(\"a\",\"b\")and g(\"c\")");
});

// ------------------------------------------------------------- closing fixes, stage 2

// Hunt H9 and replay R3 (lead decision): a skip, only, or todo key in a test
// table's row is a marker only as a top-level key of the row, and only when
// the file reads that key (`r.skip`, `c['skip']`, a destructured `skip`,
// Ruby's `c[:skip]`, Go's `tc.skip`). A key nested in a row's field is data,
// and so is a key no code reads. A test call's options keep their rule.
cases("closing2 row keys", [
  {
    name: "JS: a nested want key and an unread key are data; a filtered describe.each row and a destructured it.each row are markers",
    path: "tests/rows.test.js",
    lines: [
      "const nested = [{ args: ['--skip'], want: { skip: true } }];",
      "for (const c of nested) it('n', () => { expect(parse(c.args)).toEqual(c.want); });",
      "const unread = [{ name: 'u', todo: true }];",
      "for (const u of unread) it(u.name, () => {});",
      "const rows = [{ xs: [1], skip: true }];",
      "describe.each(rows.filter((r) => !r.skip))('g', () => {});",
      "it.each([{ input: '--x', only: true }])('e', ({ input, only }) => { expect(f(input)).toBe(only); });",
      "describe.each([{ opts: { only: true } }])('g2', () => {});",
      "test.describe.configure({ todo: true });",
    ],
    markers: ["skip/data 5 none", "focus/data 7 none", "todo/data 9 none"],
  },
  {
    name: "JS: a key read by string index",
    path: "tests/index.test.js",
    lines: [
      "const a = [{ name: 'a', skip: true }];",
      "for (const c of a) { if (c['skip']) continue; it(c.name, () => {}); }",
    ],
    markers: ["skip/data 1 none"],
  },
  {
    name: "JS: a row passed whole as a test's options",
    path: "tests/whole.test.js",
    lines: [
      "const b = [{ name: 'b', only: true }];",
      "for (const c of b) test(c.name, c, () => {});",
    ],
    markers: ["focus/data 1 none"],
  },
  {
    name: "Go: an option struct nested in a row and an unread map row are data; a read top-level key is a marker",
    path: "pkg/parse_test.go",
    lines: [
      "func TestParse(t *testing.T) {",
      "\ttests := []struct{ args []string; want opts; skip bool }{",
      "\t\t{[]string{\"--skip\"}, opts{skip: true}, false},",
      "\t\t{args: nil, skip: true},",
      "\t}",
      "\tm := map[string]Case{\"b\": {only: true}}",
      "\tfor _, tc := range tests {",
      "\t\tif tc.skip { continue }",
      "\t}",
      "\t_ = m",
      "}",
    ],
    markers: ["skip/data 4 none"],
  },
  {
    name: "Ruby: a row key read through c[:skip] is a marker, a key nested in a row's value is data",
    path: "spec/rows_spec.rb",
    lines: [
      "describe Args do",
      "  cases = [{ name: 'a', skip: true }, { name: 'b', want: { only: true } }]",
      "  cases.each do |c|",
      "    next if c[:skip]",
      "    it(c[:name]) { expect(1).to eq(1) }",
      "  end",
      "end",
    ],
    markers: ["skip/data 2 none"],
  },
  {
    name: "Rust: a want struct nested in a row is data, a destructured top-level key is a marker",
    path: "tests/rows.rs",
    lines: [
      "#[test]",
      "fn table() {",
      "    let cases = vec![Case { a: 1, want: Opts { skip: true }, skip: false }, Case { a: 2, want: Opts::default(), skip: true }];",
      "    for Case { a, want, skip } in cases {",
      "        if skip { continue; }",
      "        assert_eq!(parse(a), want);",
      "    }",
      "}",
    ],
    markers: ["skip/data 3 none"],
  },
  {
    name: "control: a member of a test call word (it.skip, describe.only) reads no row key",
    path: "tests/words.test.js",
    lines: [
      "const rows = [{ name: 'r', skip: true, only: true }];",
      "for (const r of rows) it(r.name, () => {});",
      "it.skip('a', () => {});",
      "describe.only.each([1])('b', () => {});",
    ],
    check(result) {
      assert.deepEqual(result.markers.filter((m) => m.form === "data").map((m) => showMarker(result, m)), []);
    },
  },
]);

test("closing2 H9: 5,000 rows with a key nested in their want value give no marker, in linear time", () => {
  const rows = Array.from({ length: 5000 }, (_, k) => "  { id: " + k + ", want: { flag: " + k + ", skip: true } },");
  const started = Date.now();
  const result = build("tests/many.test.js", ["const cases = [", ...rows, "];", "for (const c of cases) {",
    "  if (c.skip) continue;", "  it('case ' + c.id, () => { expect(f(c.id)).toEqual(c.want); });", "}"]);
  assert.deepEqual(result.markers.filter((m) => m.form === "data"), []);
  assert.ok(Date.now() - started < 5000, "took " + (Date.now() - started) + " ms");
});

// Closing fixes, stage 3: engine bugs in type arguments, reference markers,
// never-run blocks, shadowed pytest names, and two vocabulary gaps.
const showCols = (result) => result.blocks.map((b) => b.kind + " " + b.line + ":" + b.fromCol + "-" + b.to + ":" + b.toCol);

cases("closing3", [
  {
    name: "H12: type arguments holding a function type, brackets, or an object type with ; keep the test call",
    path: "tests/calc.test.ts",
    lines: ["test.skip.each<[number, (x: number) => number]>([[1, (x) => x]])('subs', () => {});", "it.only<{ a: number; b: string }>('typed', () => {});",
      "test.each<Array<Map<string, (a: number) => void>>>([])('deep', () => {});", "it<Ctx>(", "  'split', () => {});"],
    check(result) {
      assert.deepEqual(kindsOf(result), ["test subs", "test typed", "test deep", "test split"]);
      assert.deepEqual(result.markers.map((m) => showMarker(result, m)), ["skip/call 1 subs", "focus/call 2 typed"]);
    },
  },
  {
    name: "H13: a skip or only call with type arguments is one marker, a bare reference before < still one",
    path: "tests/calc.test.ts",
    lines: ["test.skip<{ a: number }>('subs', () => {});", "test.only<Case>('muls', () => {});", "const pick = test.skip < 3;"],
    check(result) {
      assert.deepEqual(result.markers.map((m) => m.kind + " " + m.line + " " + m.form), ["skip 1 call", "focus 2 call", "skip 3 reference"]);
    },
  },
  {
    name: "H17: a comparison before a parenthesized operand is no test call; type arguments follow the name directly",
    path: "tests/count.test.js",
    lines: ["describe('counter', () => {", "  const it2 = it < 3 && test > ('x');", "  const ok = it<b && c>(d);", "  const pair = [it < lo, hi > ('x')];", "  it('counts', () => {});", "});"],
    check(result) {
      assert.deepEqual(kindsOf(result), ["group counter", "test counts"]);
      assert.deepEqual(result.markers, []);
    },
  },
  {
    name: "H14: a never-run block ends at its body, so an else on its last line is outside it",
    path: "tests/a.test.js",
    lines: ["it('a', () => {", "  if (false) console.log('x'); else expect(a()).toBe(1);", "  if (false) {", "    log();", "  } else { expect(b()).toBe(2); }",
      "  if (false) expect(c()).toBe(3)", "});"],
    check(result) {
      assert.deepEqual(showCols(result), ["dead 2:2-2:29", "dead 3:2-5:3", "dead 6:2-6:32"]);
    },
  },
  {
    name: "H15: a def named like pytest's imported skip shadows it within its scope; a call outside that scope is still a skip",
    path: "tests/test_a.py",
    lines: ["from pytest import skip", "", "def test_paging():", "    def skip(items, n):", "        return items[n:]", "    assert skip([1, 2], 1) == [2]", "",
      "def test_other():", "    skip(\"x\")", "", "class TestX:", "    def skip(self, n):", "        return n", "", "    def test_y(self):", "        skip(\"y\")"],
    markers: ["skip/statement 9 test_other", "skip/statement 16 TestX > test_y"],
  },
  {
    name: "H15: a module-level def named skip shadows pytest's skip in the whole module",
    path: "tests/test_b.py",
    lines: ["from pytest import skip", "", "def skip(items, n):", "    return items[n:]", "", "def test_paging():", "    assert skip([1, 2], 1) == [2]"],
    markers: [],
  },
  {
    name: "H16: skip imported from _pytest.outcomes is pytest's skip",
    path: "tests/test_c.py",
    lines: ["from _pytest.outcomes import skip, xfail as xf", "", "def test_a():", "    skip(\"x\")", "", "def test_b():", "    xf(\"y\")"],
    markers: ["skip/statement 4 test_a", "skip/statement 7 test_b"],
  },
]);

test("closing3 H16: a comparison of two number literals is evaluated", () => {
  const table = [["1>2", "never"], ["1==2", "never"], ["1 === 2", "never"], ["2<1", "never"], ["2<=1", "never"], ["1!=1", "never"], ["!(1<2)", "never"],
    ["1<2", "always"], ["1!=2", "always"], ["1==1", "always"], ["2>=2", "always"], ["x>2", "conditional"], ["1>2&&x", "never"], ["1>2||x", "conditional"]];
  for (const [condition, expected] of table) assert.equal(classifyCondition(condition), expected, condition);
  const rs = build("tests/calc.rs", ["#[test]", "fn adds() {", "    if 1 > 2 {", "        assert_eq!(add(1, 2), 3);", "    }", "}"]);
  assert.deepEqual(showBlocks(rs), ["dead 3 3-5 adds"]);
});

test("closing3 H15: 10,000 defs named like pytest's skip and 10,000 calls of it model in well under two seconds", () => {
  const lines = ["from pytest import skip"];
  for (let k = 0; k < 10000; k++) lines.push("def skip(items, n=" + k + "):", "    return items[n:]");
  for (let k = 0; k < 10000; k++) lines.push("def test_" + k + "():", "    assert skip([1, 2], 1) == [2]");
  const started = Date.now();
  const result = build("tests/test_many.py", lines);
  assert.deepEqual(result.markers, []);
  assert.ok(Date.now() - started < 2000, "took " + (Date.now() - started) + " ms");
});

// ------------------------------------------------------------- layout fixes, stage 1

// Replay V8-1, V8-2, history H8-1 (lead decision): a test's body digest is
// read from its callback whatever the line layout, so Prettier's broken call
// (`it(` / title / callback / `);`, trailing commas) keeps it, and a test
// whose body cannot be read gets a digest no other test shares.
test("layout1 V8: a body's digest is the same in Prettier's broken-call layout and one line, and differs between bodies", () => {
  const result = build("test/a.test.ts", [
    "it('adds', () => { expect(add([1, 2], { a: 1 })).toBe(3); });",
    "it(", "  'adds',", "  () => {", "    expect(", "      add(", "        [", "          1,", "          2,", "        ],", "        {", "          a: 1,", "        },", "      ),",
    "    ).toBe(3);", "  },", ");",
    "it.runIf(process.platform === 'darwin')(", "  'adds',", "  () => { expect(add([1, 2], { a: 1 })).toBe(3); },", ");",
    "it.each([['one', 1]])(", "  '%s: runs',", "  (_label, n) => {", "    expect(n).toBeGreaterThan(0);", "  },", ");",
    "it.each([['one', 1]])('%s: runs', (_label, n) => { expect(n).toBeGreaterThan(0); });",
    "it(", "  'subs',", "  () => {", "    expect(sub(2, 1)).toBe(1);", "  },", ");",
    "it('types', () => { expect(typeof a).toBe(1); });", "it('types', () => { expect(typeofa).toBe(1); });",
  ]);
  const bodies = result.decls.map((d) => d.body);
  assert.equal(bodies.length, 8);
  assert.equal(bodies[1], bodies[0]);
  assert.equal(bodies[2], bodies[0]);
  assert.equal(bodies[3], bodies[4]);
  assert.equal(new Set([bodies[0], bodies[3], bodies[5], bodies[6], bodies[7]]).size, 5);
});

test("layout1 V8: a test with no body past its title has a digest of its own", () => {
  const result = build("test/a.test.ts", ["it('pending');", "it('pending');", "it.todo(", "  'later',", ");", "it.todo('later');", "it('runs', () => {});"]);
  const bodies = result.decls.map((d) => d.body);
  assert.equal(bodies.length, 5);
  assert.equal(new Set(bodies).size, 5, bodies.join(" "));
});

cases("layout1", [
  {
    // Hunt H8-1: a renamed destructuring (`skip: skipped`, `only: focused`,
    // Rust's `skip: ignored` in a pattern) reads the row key.
    name: "H8-1: a row key read through a renamed destructuring in a for-of head, a callback's parameter, or a Rust pattern",
    path: "test/a.test.js",
    lines: ["const cases = [{ name: 'one', input: 1 }, { name: 'two', input: 2, skip: true }];",
      "for (const { name, input, skip: skipped } of cases) {", "  it(name, function () { if (skipped) return this.skip(); expect(double(input)).toBe(input * 2); });", "}",
      "const rows = [{ name: 'r', input: 1, only: true }];", "rows.forEach(({ name, input, only: focused }) => {", "  (focused ? it.only : it)(name, () => { expect(input).toBe(1); });", "});"],
    check(result) {
      assert.deepEqual(result.markers.filter((m) => m.form === "data").map((m) => showMarker(result, m)), ["skip/data 1 none", "focus/data 5 none"]);
      const rs = build("tests/rows.rs", ["#[test]", "fn doubles() {", "    let cases = vec![Case { a: 1, skip: false }, Case { a: 2, skip: true }];",
        "    for Case { a, skip: ignored } in cases {", "        if ignored { continue; }", "        assert_eq!(double(a), a * 2);", "    }", "}"]);
      assert.deepEqual(rs.markers.map((m) => showMarker(rs, m)), ["skip/data 3 none"]);
    },
  },
  {
    name: "H8-1 controls: a key given a value in a call's argument, or in another row, reads nothing",
    path: "test/b.test.js",
    lines: ["const cases = [{ name: 'one', skip: true }];", "for (const c of cases) it(c.name, () => { expect(run({ skip: flag })).toBe(1); });",
      "const more = [{ name: 'two', only: true, opts: { only: focused } }];", "for (const m of more) it(m.name, () => {});"],
    check(result) {
      assert.deepEqual(result.markers.filter((m) => m.form === "data").map((m) => showMarker(result, m)), []);
    },
  },
  {
    // Hunt H8-2: a brace-less if body on the else's own line, and an if
    // statement broken over lines before the else, carry the if's negated
    // condition; a literal never-true if makes the else unconditional.
    name: "H8-2: an else after a brace-less if body on its line, or after a call broken over lines, carries the negated if conditions",
    path: "test/e.test.js",
    lines: ["it('a', function () {", "  if (false) connect(); else this.skip();", "});", "it('b', function () {", "  if (process.env.NEVER) connect(); else this.skip();", "});",
      "it('c', function () {", "  if (A) x(); else if (B) y(); else this.skip();", "});", "it('d', function () {", "  if (0) connect(); else { this.skip(); }", "});",
      "if (DB) it(", "  'm',", "  () => undefined,", ");", "else it.skip(", "  'm',", "  () => undefined,", ");"],
    markers: ["skip/statement 2 a", "skip/statement 5 b if !(process.env.NEVER)", "skip/statement 8 c if (!(A))&&(!(B))", "skip/statement 11 d",
      "skip/guard 13 m if !(DB)", "skip/call 17 m if !(DB)", "skip/guard 17 m if !(!(DB))"],
  },
]);

// ------------------------------------------------------------- layout fixes, stage 2

// Hunt H8-7 (lead decision): a comparison of two whole number literals folds
// inside || and && the way true and false do, and so does a negated group,
// which is how a runIf's condition becomes its skip.
test("layout2 H8-7: number comparisons and negated groups fold through ||, &&, and !", () => {
  const table = [["1<2||process.env.X", "always"], ["(1<2)||X", "always"], ["X||1<2", "always"], ["X or 2 > 1", "always"], ["!(1>2)||X", "always"],
    ["!(false&&process.env.X)", "always"], ["!(0>=1&&X)", "always"], ["not (1 > 2 and x)", "always"], ["x&&(1>2||false)", "never"], ["!(true||X)", "never"],
    ["X&&(1<2||Y)", "conditional"], ["!(X)", "conditional"], ["!x||1>2", "conditional"], ["!x==1||false", "conditional"], ["(a||1>2)&&b", "conditional"]];
  for (const [condition, expected] of table) assert.equal(classifyCondition(condition), expected, condition);
});

cases("layout2", [
  {
    name: "H8-7: a skipIf joined to a true number comparison, and a runIf joined to a false one, are unconditional",
    path: "test/b.test.js",
    lines: ["it.skipIf(1 < 2 || process.env.X)('one', () => { expect(f()).toBe(1); });", "it.runIf(false && process.env.X)('two', () => { expect(f()).toBe(1); });",
      "it.runIf(0 >= 1 && process.env.X)('three', () => { expect(f()).toBe(1); });", "it.skipIf(process.env.X || 1 > 2)('four', () => { expect(f()).toBe(1); });"],
    markers: ["skip/call 1 one", "skip/call 2 two", "skip/call 3 three", "skip/call 4 four if process.env.X||1>2"],
  },
  {
    // Hunt H8-9 (lead decision): a tagged-template skip with type arguments
    // is one call marker, with or without a space before the template.
    name: "H8-9: a tagged-template skip or only with type arguments is one call marker",
    path: "test/a.test.ts",
    lines: ["test.skip<Case>`a | b`('t12', () => {});", "test.skip<Case> `a | b`('t13', () => {});", "test.only<Case>`a`('t14', () => {});",
      "const skipped = test.skip<Case>;", "test.skip<Case>`a ${x} b`('t15', () => {});"],
    markers: ["skip/call 1 t12", "skip/call 2 t13", "focus/call 3 t14", "skip/reference 4 none", "skip/call 5 t15"],
  },
  {
    // Hunt H8-8 (lead decision): shadowing follows binding order. A def
    // counts only after it, and a later from-import binds pytest's skip back.
    name: "H8-8: a def before a later import of pytest's skip shadows nothing",
    path: "tests/test_s.py",
    lines: ["def skip(reason):", "    print(reason)", "", "", "from pytest import skip", "", "", "def test_a():", "    skip(\"later\")", "    assert f() == 1"],
    markers: ["skip/statement 9 test_a"],
  },
  {
    name: "H8-8: an import of pytest's skip inside the test rebinds a module-level def from its line on",
    path: "tests/test_t.py",
    lines: ["def skip(items, n):", "    return items[n:]", "", "", "def test_a():", "    x = 1", "    from pytest import skip", "    skip(\"later\")",
      "", "def test_b():", "    assert skip([1, 2], 1) == [2]"],
    markers: ["skip/statement 8 test_a"],
  },
  {
    name: "H8-8: a def after the import, or after the test, shadows; a module-level call before the def does not; a def in an except block counts for nothing",
    path: "tests/test_u.py",
    lines: ["from pytest import skip", "", "skip(\"module\", allow_module_level=True)", "", "def test_a():", "    assert skip([1, 2], 1) == [2]", "",
      "def skip(items, n):", "    return items[n:]", "", "try:", "    from pytest import importorskip", "except ImportError:", "    def importorskip(name):",
      "        return None", "", "def test_b():", "    importorskip(\"numpy\")"],
    markers: ["skip/module 3 module", "skip/statement 18 test_b if importorskip(\"numpy\")"],
  },
]);

// Hunt H8-11 (lead decision): which identifiers a const, let, or var binds to
// an object literal is read in one pass, so a file of many options objects
// passed to tests, beside a row whose skip key decides on that, stays linear.
// Its budget scales with a calibration run on a tenth of the file, as the
// other speed cases do, so a busy machine does not fail it (replay V13-7).
test("layout2 H8-11: 20,000 options objects beside an iterated row model in well under two seconds, or in linear time", () => {
  const measure = (n) => {
    const lines = ["const rows = [{ name: 'a', skip: true }];", "for (const r of rows) it(r.name, () => { expect(1).toBe(1); });"];
    for (let k = 0; k < n; k++) lines.push("const opts" + k + " = { timeout: " + k + " };", "it('t" + k + "', opts" + k + ", () => { expect(f(" + k + ")).toBe(" + k + "); });");
    const started = Date.now();
    const result = build("test/many.test.js", lines);
    const elapsed = Date.now() - started;
    assert.equal(result.markers.filter((m) => m.row).length, 0);
    return elapsed;
  };
  linearTime("H8-11", measure, 20000);
});

// ------------------------------------------------------------- formatter fixes, stage 1

// Hunt F1, F2, F3, layout LAY-9 (lead decisions): a test's body digest is
// read from its callback argument, the argument that is a function
// expression, never from a trailing timeout, options, or retry argument, and
// only its parameter list and body count, so an arrow and a function with
// the same block body are the same body. A call with no function argument
// has a digest of its own.
test("formatter1 F1-F3, LAY-9: a body digest is read from the callback, not a trailing timeout or options argument, and ignores the callback's head", () => {
  const result = build("test/a.test.ts", [
    "test('a', async () => { expect(await load(1)).toBeTruthy(); }, TIMEOUT);",
    "test('b', async () => { expect(await save(2)).toBeTruthy(); }, TIMEOUT);",
    "test('c', async () => { expect(await load(1)).toBeTruthy(); });",
    "test('d', async () => { expect(await load(1)).toBeTruthy(); }, { retry: 2 });",
    "test('e', { retry: 2 }, async () => { expect(await load(1)).toBeTruthy(); });",
    "test('f', async function () { expect(await load(1)).toBeTruthy(); }, 10000);",
    "test('g', function () { expect(await load(1)).toBeTruthy(); });",
    "test(", "  'h',", "  async () => {", "    expect(await load(1)).toBeTruthy();", "  },", "  TIMEOUT,", ");",
    "test('i', loadsUser, TIMEOUT);",
    "test('j', saves, TIMEOUT);",
    "test('k', (done) => { expect(await load(1)).toBeTruthy(); });",
    "test('l', done => { expect(await load(1)).toBeTruthy(); });",
    "test('m', function (done) { expect(await load(1)).toBeTruthy(); }, 5000);",
    "test('n', (): void => { expect(await load(1)).toBeTruthy(); });",
    "test('o', loadsUser);",
  ]);
  const body = Object.fromEntries(result.decls.map((d) => [d.name, d.body]));
  assert.equal(result.decls.length, 15);
  assert.notEqual(body.a, body.b);
  for (const name of ["c", "d", "e", "f", "g", "h", "n"]) assert.equal(body[name], body.a, name);
  assert.notEqual(body.i, body.j);
  assert.notEqual(body.i, body.a);
  assert.notEqual(body.o, body.i);
  assert.equal(body.l, body.k);
  assert.equal(body.m, body.k);
  assert.notEqual(body.k, body.a);
});

test("formatter1 F1-F3: a Go spec's func literal and a Pest closure are callbacks; a Ginkgo entry with no function has a digest of its own", () => {
  const go = build("calc_test.go", ["package calc", "", "import (", "\t. \"github.com/onsi/ginkgo/v2\"", ")", "",
    "var _ = Describe(\"calc\", func() {", "\tIt(\"adds\", func() { Expect(Add(1, 2)).To(Equal(3)) }, NodeTimeout(5))", "\tIt(\"subs\", func() { Expect(Sub(2, 1)).To(Equal(1)) }, NodeTimeout(5))",
    "\tIt(\"adds again\", func() { Expect(Add(1, 2)).To(Equal(3)) })", "})"]);
  const g = go.decls.filter((d) => d.kind === "test").map((d) => d.body);
  assert.equal(g.length, 3);
  assert.notEqual(g[0], g[1]);
  assert.equal(g[2], g[0]);
  const php = build("tests/CalcTest.php", ["<?php", "it('adds', function () { expect(add(1, 2))->toBe(3); });", "it('adds too', fn () => expect(add(1, 2))->toBe(3));",
    "it('adds three', function () { expect(add(1, 2))->toBe(3); });", "it('adds four', static function () use ($a) { expect(add(1, 2))->toBe(3); });"]);
  const p = php.decls.filter((d) => d.kind === "test").map((d) => d.body);
  assert.equal(p.length, 4);
  assert.equal(p[2], p[0]);
  assert.equal(p[3], p[0]);
  assert.notEqual(p[1], p[0]);
});

cases("formatter1", [
  {
    // Hunt F4 (lead decision): a brace-less else binds to the nearest
    // unmatched if, read back by bracket depth, and the brace-less ifs
    // around that if guard it too.
    name: "F4: an else binds to the innermost if before it, under the brace-less ifs around that if",
    path: "test/e.test.js",
    lines: ["it('a', function () {", "  if (true) if (process.env.DB) connect(); else this.skip();", "});",
      "it('b', function () {", "  if (1 < 2) if (process.env.DB) connect(); else this.skip();", "});",
      "it('c', function () {", "  if (false) { x(); } else if (process.env.DB) y(); else this.skip();", "});",
      "it('d', function () {", "  if (A) if (B) { x(); } else { this.skip(); }", "});",
      "it('e', function () {", "  if (true) if (process.env.DB) connect();", "  else this.skip();", "});",
      "it('f', function () {", "  if (false) if (process.env.DB) connect(); else this.skip();", "});"],
    markers: ["skip/statement 2 a if (true)&&(!(process.env.DB))", "skip/statement 5 b if (1<2)&&(!(process.env.DB))",
      "skip/statement 8 c if (!(false))&&(!(process.env.DB))", "skip/statement 11 d if (A)&&(!(B))",
      "skip/statement 15 e if (true)&&(!(process.env.DB))"],
  },
  {
    // Layout LAY-6 (lead decision): a def in a class body never shadows
    // pytest's skip, whatever the signature layout; a Black-wrapped
    // signature's closing line belongs to the def, so the body is the def's.
    name: "LAY-6: a class-body def shadows nothing beside a Black-wrapped test signature",
    path: "tests/test_s.py",
    lines: ["from pytest import skip", "", "", "class TestA:", "    def skip(", "        self,", "    ):", "        pass", "",
      "    def test_a(", "        self,", "    ):", "        skip(\"later\")", "        assert f() == 1", "",
      "    def test_b(self):", "        skip(\"now\")"],
    markers: ["skip/statement 13 TestA > test_a", "skip/statement 17 TestA > test_b"],
  },
  {
    name: "LAY-6: a module-level def after a test with a Black-wrapped signature shadows the call in it",
    path: "tests/test_t.py",
    lines: ["from pytest import skip", "", "", "def test_a(", "    fixture,", "):", "    skip(\"later\")", "", "", "def skip(reason):", "    print(reason)"],
    markers: [],
  },
]);

// ------------------------------------------------------------- formatter fixes, stage 2

// Layout LAY-1 (lead decision): a guard broken over lines before its test
// call (`cond &&` then `it(...)`, `cond` then `? it(...)` and `: it.skip(...)`,
// or `cond ?` then `it(...) :`) guards it as the one-line form does, reported
// where the guard's statement starts. LAY-2: an alias binding whose ternary
// starts on the line after `=` is read as the one-line binding.
test("formatter2 LAY-1, LAY-2: guards and alias bindings broken over lines give the one-line markers", () => {
  const markersOf = (path, lines) => { const r = build(path, lines); return r.markers.map((m) => showMarker(r, m)); };
  assert.deepEqual(markersOf("test/db.test.js", ["process.env.DB && it('a', async () => {", "  expect(1).toBe(1);", "});",
    "process.env.DB ? it('b', () => {}) : it.skip('b', () => {});", "process.env.DB ? it('c', () => {}) : it.skip('c', () => {});"]),
  ["skip/guard 1 a if !(process.env.DB)", "skip/call 4 b if !(process.env.DB)", "skip/guard 4 b if !(process.env.DB)", "skip/guard 4 b if !(!(process.env.DB))",
    "skip/call 5 c if !(process.env.DB)", "skip/guard 5 c if !(process.env.DB)", "skip/guard 5 c if !(!(process.env.DB))"]);
  assert.deepEqual(markersOf("test/db.test.js", ["process.env.DB &&", "  it('a', async () => {", "    expect(1).toBe(1);", "  });",
    "process.env.DB", "  ? it('b', () => {})", "  : it.skip('b', () => {});", "process.env.DB ?", "  it('c', () => {}) :", "  it.skip('c', () => {});"]),
  ["skip/guard 1 a if !(process.env.DB)", "skip/guard 5 b if !(process.env.DB)", "skip/guard 5 b if !(!(process.env.DB))", "skip/call 7 b if !(process.env.DB)",
    "skip/guard 8 c if !(process.env.DB)", "skip/guard 8 c if !(!(process.env.DB))", "skip/call 10 c if !(process.env.DB)"]);
  // A line that only follows a statement ending in `=` or `,` is no guard.
  assert.deepEqual(markersOf("test/db.test.js", ["const ok = process.env.DB,", "  x = 1;", "it('d', () => {});"]), []);
  assert.deepEqual(markersOf("test/cart.test.ts", ["const skipOnWindows = process.platform === 'win32' ? test.skip : test;", "skipOnWindows('a', () => {});"]),
    ["skip/reference 1 none if process.platform===\"win32\"", "skip/call 2 a if process.platform===\"win32\""]);
  assert.deepEqual(markersOf("test/cart.test.ts", ["const skipOnWindows =", "  process.platform === 'win32'", "    ? test.skip", "    : test;", "skipOnWindows('a', () => {});",
    "const itDb =", "  process.env.DB !== undefined ? test : test.skip;", "itDb('b', () => {});"]),
  ["skip/reference 3 none if process.platform===\"win32\"", "skip/call 5 a if process.platform===\"win32\"",
    "skip/reference 7 none if !(process.env.DB!==undefined)", "skip/call 8 b if !(process.env.DB!==undefined)"]);
});

// Layout LAY-3 (lead decision): a never-run if's condition is read to its
// end by bracket depth, over lines, so Black's, rustfmt's, and gofmt's
// layouts of a long condition give the one-line block. LAY-7: a never-run if
// whose body is a parenthesized statement, or that follows another statement
// or a block's `{` on its line, covers that statement or block.
test("formatter2 LAY-3, LAY-7: never-run ifs with wrapped conditions, parenthesized bodies, and after another statement", () => {
  const blocks = (path, lines) => build(path, lines).blocks.map((b) => b.kind + " " + b.line + ":" + (b.fromCol === undefined ? "" : b.fromCol) + "-" + b.to + ":" + (b.toCol === undefined ? "" : b.toCol));
  const py = (body) => ["import os", "", "def test_sum():", ...body, "    assert 1"];
  assert.deepEqual(blocks("tests/test_a.py", py(["    if False and os.environ.get('X'):", "        assert total([1, 2]) == 3"])), ["dead 4:-5:"]);
  assert.deepEqual(blocks("tests/test_a.py", py(["    if (", "        False", "        and os.environ.get('X') is not None", "    ):", "        assert total([1, 2]) == 3"])), ["dead 4:-8:"]);
  assert.deepEqual(blocks("tests/test_a.py", py(["    if (", "        1 > 2", "    ):", "        assert total([1, 2]) == 3"])), ["dead 4:-7:"]);
  const rs = (body) => ["#[test]", "fn adds() {", ...body, "}"];
  assert.deepEqual(blocks("tests/a.rs", rs(["    if false && std::env::var(\"X\").is_ok() {", "        assert_eq!(add(1, 2), 3);", "    }"])), ["dead 3:4-5:5"]);
  assert.deepEqual(blocks("tests/a.rs", rs(["    if false", "        && std::env::var(\"X\").is_ok()", "    {", "        assert_eq!(add(1, 2), 3);", "    }"])), ["dead 3:4-7:5"]);
  const go = (body) => ["package calc", "", "import \"testing\"", "", "func TestAdd(t *testing.T) {", ...body, "}"];
  assert.deepEqual(blocks("calc/a_test.go", go(["\tif false && os.Getenv(\"X\") != \"\" {", "\t\tt.Fatal(\"bad\")", "\t}"])), ["dead 6:1-8:2"]);
  assert.deepEqual(blocks("calc/a_test.go", go(["\tif false &&", "\t\tos.Getenv(\"X\") != \"\" {", "\t\tt.Fatal(\"bad\")", "\t}"])), ["dead 6:1-9:2"]);
  assert.deepEqual(blocks("calc/a_test.go", go(["\tif x &&", "\t\tfalse {", "\t\tt.Fatal(\"bad\")", "\t}"])), ["dead 6:1-9:2"]);
  assert.deepEqual(blocks("calc/a_test.go", go(["\tif x &&", "\t\ty {", "\t\tt.Fatal(\"bad\")", "\t}"])), []);
  assert.deepEqual(blocks("test/a.test.js", ["it('a', () => {", "  const x = a();", "  if (false) (console.log(x), expect(x).toBe(1));", "  if (false) (expect(x).toBe(1));", "});"]),
    ["dead 3:2-3:49", "dead 4:2-4:33"]);
  assert.deepEqual(blocks("test/a.test.js", ["it('a', () => {", "  const s = 1; if (false) { expect(f()).toBe(1); }", "  g(); if (true) { expect(f()).toBe(1); }", "});"]), ["dead 2:15-2:50"]);
  assert.deepEqual(blocks("test/a.test.js", ["it('a', () => { if (false) { expect(f()).toBe(1); } });"]), ["dead 1:15-1:50"]);
});

// Every if after a statement on a line is read now: on one long line of
// them, each reads only its own few characters.
test("speed: one line of 40,000 ifs after statements models in well under two seconds", () => {
  for (const [path, line, count] of [
    ["tests/g.test.js", "it('g', () => { " + "x(); if (false) { expect(f()).toBe(1); } ".repeat(20000) + "});", 20000],
    ["tests/h.test.js", "it('h', () => { " + "x(); if (a) y(); ".repeat(40000) + "});", 0],
  ]) {
    const image = scan(line + "\n", path);
    const started = Date.now();
    const result = model(image, path);
    const elapsed = Date.now() - started;
    assert.equal(result.blocks.length, count, path);
    assert.ok(elapsed < 2000, path + " took " + elapsed + " ms");
  }
});

// ------------------------------------------------------------- formatter fixes, stage 3

// Hunt F5 and F6 (lead decision): a renamed destructuring reads a row key
// where a pattern stands, told from a literal by what stands before its `{`:
// a declaration, an element of an array pattern, a property of an object
// pattern, a parameter list, or a for head or assignment target. An object
// in a ternary branch, a default value, or an inline type is a literal.
const dataMarkers = (result) => result.markers.filter((m) => m.form === "data").map((m) => showMarker(result, m));
test("formatter3 F5: a renamed destructuring nested in an array pattern reads the row key, in one-line and Prettier layouts", () => {
  const rows = ["const rows = [{ name: 'a', input: 1 }, { name: 'b', input: 2, skip: true }];"];
  const body = ["  (skipped ? it.skip : it)(name + i, () => { expect(f(input)).toBe(input); });", "}"];
  for (const head of [
    ["for (const [i, { name, input, skip: skipped }] of rows.entries()) {"],
    ["for (const [", "  i,", "  { name, input, skip: skipped },", "] of rows.entries()) {"],
    ["for (const [i, { name, input, skip: skipped = false }] of rows.entries()) {"],
    ["for (const [i, { row: { name, input, skip: skipped } }] of rows.map((row, k) => [k, { row }])) {"],
    ["for ([i, { name, input, skip: skipped }] of rows.entries()) {"],
  ]) assert.deepEqual(dataMarkers(build("test/a.test.js", [...rows, ...head, ...body])), ["skip/data 1 none"], head.join(" "));
  for (const lines of [
    [...rows, "rows.map((r, k) => [k, r]).forEach(([i, { name, input, skip: skipped }]) => {", ...body.slice(0, 1), "});"],
    [...rows, "rows.map((r, k) => [k, r]).forEach(", "  ([", "    i,", "    { name, input, skip: skipped },", "  ]) => {", ...body.slice(0, 1), "  },", ");"],
    [...rows, "for (const pair of rows.entries()) {", "  const [i, { name, input, skip: skipped }] = pair;", ...body],
    [...rows, "let i, name, input, skipped;", "for (const pair of rows.entries()) {", "  [i, { name, input, skip: skipped }] = pair;", ...body],
  ]) assert.deepEqual(dataMarkers(build("test/b.test.js", lines)), ["skip/data 1 none"], lines.join(" "));
  // Rust: a struct pattern in a tuple pattern of a for head.
  const rs = build("tests/rows.rs", ["#[test]", "fn doubles() {", "    let cases = vec![Case { a: 1, skip: false }, Case { a: 2, skip: true }];",
    "    for (i, Case { a, skip: ignored }) in cases.into_iter().enumerate() {", "        if ignored { continue; }", "        assert_eq!(double(a), a * 2 + i * 0);", "    }", "}"]);
  assert.deepEqual(rs.markers.map((m) => showMarker(rs, m)), ["skip/data 3 none"]);
});

test("formatter3 F6: an object literal in a ternary branch, a default value, or an inline type is no destructuring, in one-line and Prettier layouts", () => {
  const rows = ["const rows = [{ name: 'p1', page: 1 }, { name: 'p2', page: 2, skip: true }];"];
  for (const lines of [
    ["for (const r of rows) it(r.name, () => { const q = r.page > 1 ? { skip: offset } : {}; expect(list(q)).toBeTruthy(); });"],
    ["for (const r of rows) {", "  it(r.name, () => {", "    const q =", "      r.page > 1", "        ? {", "            skip: offset,", "          }", "        : {};",
      "    expect(list(q)).toBeTruthy();", "  });", "}"],
    ["const pick = (r) => (r.page > 1 ? { skip: offset } : { limit: size });", "for (const r of rows) it(r.name, () => { expect(list(pick(r))).toBeTruthy(); });"],
    ["function list(opts = { skip: none }) { return opts; }", "for (const r of rows) it(r.name, () => { expect(list()).toBeTruthy(); });"],
    ["function list(", "  opts = {", "    skip: none,", "  },", ") {", "  return opts;", "}", "for (const r of rows) it(r.name, () => { expect(list()).toBeTruthy(); });"],
    ["const list = (o: { skip: boolean }) => o;", "for (const r of rows) it(r.name, () => { expect(list(r)).toBeTruthy(); });"],
    ["const list = (", "  o: {", "    skip: boolean;", "  },", ") => o;", "for (const r of rows) it(r.name, () => { expect(list(r)).toBeTruthy(); });"],
    ["for (const r of rows) it(r.name, () => { expect([{ skip: offset }]).toBeTruthy(); });"],
    ["for (const r of rows) it(r.name, () => { const o = { a: { skip: offset } }; expect(o).toBeTruthy(); });"],
    ["for (const r of rows) it(r.name, () => { if (typeof { skip: offset } === 'object') { expect(r).toBeTruthy(); } });"],
    ["for (const r of rows) it(r.name, () => {", "  [{ skip: offset }].forEach((o) => expect(list(o)).toBeTruthy());", "});"],
  ]) assert.deepEqual(dataMarkers(build("test/c.test.ts", [...rows, ...lines])), [], lines.join(" "));
  // A pattern stays one: a parameter with a type annotation, a default, or a
  // return type, a destructuring assignment, and a Rust closure's parameter.
  for (const lines of [
    ["rows.forEach(({ name, page, skip: s }: Row) => { (s ? it.skip : it)(name, () => { expect(page).toBe(1); }); });"],
    ["function run({ name, page, skip: s } = {}) { (s ? it.skip : it)(name, () => { expect(page).toBe(1); }); }", "rows.forEach(run);"],
    ["rows.forEach(({ name, page, skip: s }): void => { (s ? it.skip : it)(name, () => { expect(page).toBe(1); }); });"],
    ["let s;", "for (const r of rows) { ({ skip: s } = r); (s ? it.skip : it)(r.name, () => { expect(r.page).toBe(1); }); }"],
  ]) assert.deepEqual(dataMarkers(build("test/d.test.ts", [...rows, ...lines])), ["skip/data 1 none"], lines.join(" "));
  const rs = build("tests/rows.rs", ["#[test]", "fn doubles() {", "    let cases = vec![Case { a: 1, skip: false }, Case { a: 2, skip: true }];",
    "    cases.iter().for_each(|&Case { a, skip: ignored }| {", "        if !ignored { assert_eq!(double(a), a * 2); }", "    });", "}"]);
  assert.deepEqual(rs.markers.map((m) => showMarker(rs, m)), ["skip/data 3 none"]);
  const lit = build("tests/rows.rs", ["#[test]", "fn doubles() {", "    let cases = vec![Case { a: 1, skip: false }, Case { a: 2, skip: true }];",
    "    for c in cases { let o = Opts { skip: flag }; run(o); assert_eq!(double(c.a), c.a * 2); }",
    "    let made: Vec<Case> = [true].iter().map(|&flag| Case { a: 1, skip: flag }).collect();", "    assert_eq!(made.len(), 1);", "}",
    "fn make(flag: bool) -> Case {", "    return Case { a: 1, skip: flag };", "}"]);
  assert.deepEqual(lit.markers.map((m) => showMarker(lit, m)), []);
});

// Hunt F8: a from-import after a semicolon binds pytest's skip in binding
// order like one at the line start; so does an `import pytest as pt` there.
cases("formatter3", [
  {
    name: "F8: a from-import after a semicolon rebinds pytest's skip after a def of the name",
    path: "tests/test_a.py",
    lines: ["from pytest import skip", "def skip(m): pass", "import os; from pytest import skip", "", "def test_a():", "    skip(\"x\")", "    assert f() == 1"],
    markers: ["skip/statement 6 test_a"],
  },
  {
    name: "F8: an aliased import of pytest after a semicolon names its skip and its marks",
    path: "tests/test_b.py",
    lines: ["import os; import pytest as pt", "", "@pt.mark.skip(reason=\"x\")", "def test_a():", "    assert f() == 1", "", "def test_b():", "    pt.skip(\"y\")"],
    markers: ["skip/annotation 3 test_a", "skip/statement 8 test_b"],
  },
  {
    name: "F8 control: a semicolon inside a string or a later statement binds nothing",
    path: "tests/test_c.py",
    lines: ["from pytest import skip", "def skip(m): pass", "x = \"; from pytest import skip\"", "", "def test_a():", "    skip(\"x\")", "    assert f() == 1"],
    markers: [],
  },
]);

// Replay V9-1: the model's speed cases scale their budget with a calibration
// run on a tenth of the input, so load on the machine slows both alike, and a
// quadratic path, a hundred times slower on the full input, still fails once
// it takes more than about 56 percent of the full time. The
// calibration runs before the full input and, when the full input is over its
// budget, again after it, and the slower of the two counts. A linear model
// takes about ten times as long on the full input, under any load. `small`
// is the size that makes a tenth of the input (Python's nested blocks grow
// their indentation, so a tenth of the text is depth / sqrt(10)).
const SPEED_BUDGET_MS = 2000;
const SPEED_RATIO = 20;
function linearTime(label, measure, size, small = Math.round(size / 10)) {
  let calibration = measure(small);
  const elapsed = measure(size);
  if (elapsed >= SPEED_BUDGET_MS) calibration = Math.max(calibration, measure(small));
  const ratio = elapsed / Math.max(calibration, 1);
  assert.ok(elapsed < SPEED_BUDGET_MS || ratio < SPEED_RATIO, label + " took " + elapsed + " ms, budget " + SPEED_BUDGET_MS + " ms, and " +
    ratio.toFixed(1) + " times the calibration run's " + calibration + " ms on a tenth of the input, budget " + SPEED_RATIO + " times");
}
// The model's time on an input made at size n, after its check holds.
const modelTime = (path, make, check) => (n) => {
  const image = scan(make(n), path);
  const started = Date.now();
  const result = model(image, path);
  const elapsed = Date.now() - started;
  assert.ok(check(result, n), path + " at " + n + ": " + result.blocks.length + " blocks, " + result.markers.length + " markers");
  return elapsed;
};

test("formatter3 V9-1: the speed budget passes a linear time under load and fails a quadratic one", () => {
  const times = (full, tenth) => (n) => (n === 20000 ? full : tenth);
  linearTime("idle", times(1200, 1000), 20000);
  linearTime("busy, linear", times(2600, 240), 20000);
  linearTime("busy burst during the full run", (() => { let k = 0; return (n) => (n === 20000 ? 2600 : [40, 240][k++]); })(), 20000);
  assert.throws(() => linearTime("quadratic", times(2600, 40), 20000), /quadratic took 2600 ms, budget 2000 ms, and 65.0 times the calibration run's 40 ms/);
  // Three fifths of the full time quadratic: 1,560 ms there, 15.6 on a tenth.
  assert.throws(() => linearTime("three fifths quadratic", times(2600, 120), 20000), /21.7 times/);
});

// ------------------------------------------------------------- regression fixes

// Hunt F1: an if head is the keyword `if` with no word character, `$`, or
// `.` before it, so a call to a helper whose name ends in "if" (`captureGif(`,
// `notif(`) is no if, and an else after it binds to the real if before it.
cases("regress", [
  {
    name: "F1: a helper named like *if before an else-bound skip or a brace-less else is no if head",
    path: "test/e.test.js",
    lines: ["it('a', function () {", "  if (process.env.DISPLAY) captureGif(); else this.skip();", "});",
      "it('b', function () {", "  if (false) renderGif(1); else this.skip();", "});",
      "if (DB) notif();", "else it.skip('c', () => undefined);",
      "if (DB) toGif(1);", "else it.skip('d', () => undefined);"],
    markers: ["skip/statement 2 a if !(process.env.DISPLAY)", "skip/statement 5 b",
      "skip/call 8 c if !(DB)", "skip/guard 8 c if !(!(DB))", "skip/call 10 d if !(DB)", "skip/guard 10 d if !(!(DB))"],
  },
]);

// ------------------------------------------------------------- regression fixes, round 2

// Hunt R1: PHP's elseif is an else-if head, as else if, elif, and elsif are,
// on one line with its block, in PSR-12's and Drupal's layouts, and
// brace-less, where it guards as a brace-less else if does; an else after it
// adds its negated condition; an identifier that ends in "elseif" is none.
cases("regress2", [
  {
    name: "R1: PHP's elseif guards its skip in every layout; myelseif is no head",
    path: "tests/FooTest.php",
    lines: ["<?php", "class FooTest extends TestCase {", "    public function testA() {",
      "        if (PHP_OS_FAMILY === 'Windows') {", "            $this->markTestSkipped('w');",
      "        } elseif (!extension_loaded('intl')) { $this->markTestSkipped('i'); }", "        $this->assertSame(2, bar());", "    }",
      "    public function testB() {", "        if (PHP_OS_FAMILY === 'Windows') {", "            $this->markTestSkipped('w');", "        }",
      "        elseif (!extension_loaded('gd')) {", "            $this->markTestSkipped('g');", "        }", "    }",
      "    public function testC() {", "        if (PHP_OS_FAMILY === 'Windows') $this->markTestSkipped('w');",
      "        elseif (!extension_loaded('gd')) $this->markTestSkipped('g');", "    }",
      "    public function testD() {", "        if (a()) { x(); } elseif (z()) { y(); } else { $this->markTestSkipped('e'); }",
      "        if (ok()) { x(); } myelseif (z()) { $this->markTestSkipped('n'); }", "    }",
      "    public function testE() {", "        if (a()) x(); elseif (b()) y(); else $this->markTestSkipped('m');", "    }", "}"],
    markers: ["skip/statement 5 FooTest > testA if PHP_OS_FAMILY===\"Windows\"", "skip/statement 6 FooTest > testA if (!(PHP_OS_FAMILY===\"Windows\"))&&(!extension_loaded(\"intl\"))",
      "skip/statement 11 FooTest > testB if PHP_OS_FAMILY===\"Windows\"", "skip/statement 14 FooTest > testB if (!(PHP_OS_FAMILY===\"Windows\"))&&(!extension_loaded(\"gd\"))",
      "skip/statement 18 FooTest > testC if PHP_OS_FAMILY===\"Windows\"", "skip/statement 19 FooTest > testC if !extension_loaded(\"gd\")",
      "skip/statement 22 FooTest > testD if (!(a()))&&(!(z()))", "skip/statement 23 FooTest > testD", "skip/statement 26 FooTest > testE if (!(a()))&&(!(b()))"],
  },
]);

// ------------------------------------------------------------- regression fixes, round 3

// Layout V12-1, hunt V12H-6: an else-if branch whose own condition never
// holds is a never-run block, as `else { if (false) { } }` and a plain
// `if (false) { }` are, after a `}` on its line, on a line of its own, and
// in Python's and Ruby's layouts; an else-if on a live condition is none.
test("regress3 V12-1: never-run else-if branches", () => {
  const blocks = (path, lines) => build(path, lines).blocks.map((b) => b.kind + " " + b.line + "-" + b.to);
  const js = (rows) => ["it('a', () => {", "  const x = f();", "  if (x === null) {", "    throw new Error('none');", ...rows, "});"];
  assert.deepEqual(blocks("test/a.test.js", js(["  } else if (false) {", "    expect(x).toBe(2);", "  }"])), ["dead 5-7"]);
  assert.deepEqual(blocks("test/a.test.js", js(["  }", "  else if (1 > 2) {", "    expect(x).toBe(2);", "  }"])), ["dead 6-8"]);
  assert.deepEqual(blocks("test/a.test.js", js(["  } else if (x > 1) {", "    expect(x).toBe(2);", "  }"])), []);
  assert.deepEqual(blocks("test/a.test.js", js(["  } else {", "    expect(x).toBe(2);", "  }"])), []);
  assert.deepEqual(blocks("test/a.test.js", ["it('a', () => {", "  if (x === null) { fail(); } else if (false) { expect(x).toBe(2); }", "});"]), ["dead 2-2"]);
  const php = (rows) => ["<?php", "class ImgTest extends TestCase {", "    public function testA() {", "        $x = resize();", ...rows, "    }", "}"];
  assert.deepEqual(blocks("tests/ImgTest.php", php(["        if ($x === null) { $this->fail('none'); } elseif (false) { $this->assertSame(2, $x); }"])), ["dead 5-5"]);
  assert.deepEqual(blocks("tests/ImgTest.php", php(["        if ($x === null) {", "            $this->fail('none');", "        }", "        elseif (false) {",
    "            $this->assertSame(2, $x);", "        }"])), ["dead 8-10"]);
  assert.deepEqual(blocks("tests/ImgTest.php", php(["        if ($x === null) {", "            $this->fail('none');", "        } elseif (!$x) {",
    "            $this->assertSame(2, $x);", "        }"])), []);
  assert.deepEqual(blocks("tests/test_img.py", ["def test_a():", "    x = resize()", "    if x is None:", "        pytest.fail('none')", "    elif False:",
    "        assert x == 2"]), ["dead 5-6"]);
  assert.deepEqual(blocks("test/img_test.rb", ["class ImgTest < Minitest::Test", "  def test_a", "    x = resize", "    if x.nil?", "      flunk 'none'",
    "    elsif false", "      assert_equal 2, x", "    end", "  end", "end"]), ["dead 6-7"]);
});

// ------------------------------------------------------------- runner


const selected = tests.filter((t) => t.name.includes(filter));
const failures = [];
for (const t of selected) {
  try { t.fn(); } catch (error) { failures.push(t.name + "\n    " + String(error && error.stack || error).split("\n").slice(0, 12).join("\n    ")); }
}
for (const failure of failures) console.log("FAIL " + failure);
console.log((selected.length - failures.length) + "/" + selected.length + " passed");
process.exitCode = failures.length ? 1 : 0;
