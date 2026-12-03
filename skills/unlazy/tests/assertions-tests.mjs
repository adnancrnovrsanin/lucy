#!/usr/bin/env node
// assertions-tests.mjs : unit tests for scripts/lib/assertions.mjs, the
// assertion vocabulary of test-integrity.mjs. Zero dependencies, no git.
//
//   node tests/assertions-tests.mjs            run all
//   node tests/assertions-tests.mjs spock      run tests whose name contains "spock"
//
// Prints "N/N passed" on success.

import assert from "node:assert/strict";
import { scan } from "../scripts/lib/scan.mjs";
import { assertionFacts, assertionKeys, inlineSnapshots, liveText } from "../scripts/lib/assertions.mjs";

const filter = process.argv[2] || "";
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const scanned = (path, rows) => scan(rows.join("\n") + "\n", path);
const facts = (path, rows) => assertionFacts(scanned(path, rows));
// The live keys of one line of code, as the facts read them.
const keysOf = (path, line) => {
  const image = scanned(path, [line]);
  return assertionKeys(liveText(image.lines[0].code), image.language);
};
const liveKeys = (path, rows) => [...facts(path, rows).live.keys()];
const commentedKeys = (path, rows) => facts(path, rows).commented.map((item) => item.key);
const tautologyLines = (path, rows) => facts(path, rows).tautologies.map((item) => item.n);

// ------------------------------------------------------------- shapes

test("shapes: the common shapes keep their keys", () => {
  assert.deepEqual(keysOf("tests/a.test.js", "it('a', () => { expect(a).toBe(1); });"), ["expect(a).toBe(1)"]);
  assert.deepEqual(keysOf("tests/test_a.py", "    self.assertEqual(a, 1)"), ["assertEqual(a,1)"]);
  assert.deepEqual(keysOf("tests/a_test.go", "\tassert.Equal(t, 1, a)"), ["assert.Equal(t,1,a)"]);
  assert.deepEqual(keysOf("tests/ATests.cs", "        Assert.Equal(1, a);"), ["Assert.Equal(1,a)"]);
  assert.deepEqual(keysOf("tests/a.rs", "    assert_eq!(a, 1);"), ["assert_eq!(a,1)"]);
});

test("shapes: Minitest assertions without parentheses, and refute", () => {
  assert.deepEqual(keysOf("test/calc_test.rb", "    assert_equal 5, Calc.add(2, 3)"), ["assert_equal 5,Calc.add(2,3)"]);
  assert.deepEqual(keysOf("test/calc_test.rb", "    refute_nil Calc.add(2, 3)"), ["refute_nil Calc.add(2,3)"]);
  assert.deepEqual(keysOf("test/calc_test.rb", "    refute Calc.zero?"), ["refute Calc.zero?"]);
  assert.deepEqual(keysOf("test/calc_test.rb", "    assert_raises ArgumentError do"), ["assert_raises ArgumentError do"]);
  assert.deepEqual(keysOf("test/calc_test.exs", "    refute Calc.zero?(1)"), ["refute Calc.zero?(1)"]);
  // A local named like an assertion is no assertion.
  assert.deepEqual(keysOf("test/calc_test.rb", "    assert_count = 2"), []);
});

test("shapes: minitest/spec must and wont, and RSpec is_expected, key from the subject", () => {
  assert.deepEqual(keysOf("test/calc_test.rb", "    _(Calc.add(2, 3)).must_equal 5"), ["_(Calc.add(2,3)).must_equal 5"]);
  assert.deepEqual(keysOf("test/calc_test.rb", "    value(x).wont_be_nil"), ["value(x).wont_be_nil"]);
  // expect(...) already keys the line; its must_ matcher adds nothing.
  assert.deepEqual(keysOf("test/calc_test.rb", "    expect(x).must_equal 5"), ["expect(x).must_equal 5"]);
  assert.deepEqual(keysOf("spec/calc_spec.rb", "  it { is_expected.to eq(5) }"), ["is_expected.to eq(5)"]);
});

test("shapes: testify require and suites, and Gomega", () => {
  assert.deepEqual(keysOf("calc_test.go", "\trequire.Equal(t, 5, got)"), ["require.Equal(t,5,got)"]);
  assert.deepEqual(keysOf("calc_test.go", "\ts.Require().NoError(err)"), ["Require().NoError(err)"]);
  assert.deepEqual(keysOf("calc_test.go", "\t\tExpect(Add(2, 3)).To(Equal(5))"), ["Expect(Add(2,3)).To(Equal(5))"]);
  assert.deepEqual(keysOf("calc_test.go", "\t\tg.Expect(x).To(Equal(1))"), ["Expect(x).To(Equal(1))"]);
  assert.deepEqual(keysOf("calc_test.go", "\t\tEventually(f).Should(Succeed())"), ["Eventually(f).Should(Succeed())"]);
  assert.deepEqual(keysOf("calc_test.go", "\t\t\u03a9(x).Should(Equal(1))"), ["\u03a9(x).Should(Equal(1))"]);
  // require is a module loader in JS, not an assertion.
  assert.deepEqual(keysOf("tests/a.test.js", "const p = require.resolve('x');"), []);
});

test("shapes: FluentAssertions, Shouldly, and the other .NET assert classes", () => {
  assert.deepEqual(keysOf("tests/Acme.Tests/CalcTests.cs", "        Calc.Add(-1, -1).Should().Be(-2);"), ["Calc.Add(-1,-1).Should().Be(-2)"]);
  assert.deepEqual(keysOf("tests/Acme.Tests/CalcTests.cs", "        Calc.Add(-1, -1).ShouldBe(-2);"), ["Calc.Add(-1,-1).ShouldBe(-2)"]);
  assert.deepEqual(keysOf("tests/Acme.Tests/CalcTests.cs", "        Should.Throw<Exception>(() => f());"), ["Should.Throw<Exception>(()=>f())"]);
  assert.deepEqual(keysOf("tests/Acme.Tests/CalcTests.cs", "        CollectionAssert.AreEqual(a, b);"), ["CollectionAssert.AreEqual(a,b)"]);
  assert.deepEqual(keysOf("tests/Acme.Tests/CalcTests.cs", "        a.Should().Be(1); b.Should().Be(2);"), ["a.Should().Be(1)", "b.Should().Be(2)"]);
  assert.deepEqual(keysOf("tests/Acme.Tests/CalcTests.cs", "        Run(() => { r.Should().BeTrue(); });"), ["r.Should().BeTrue()"]);
});

test("shapes: Kotest matchers in Kotlin and Scala", () => {
  assert.deepEqual(keysOf("src/test/kotlin/CalcSpec.kt", "        Calc.add(2, 3) shouldBe 5"), ["Calc.add(2,3)shouldBe 5"]);
  assert.deepEqual(keysOf("src/test/kotlin/CalcSpec.kt", "        Calc.find(0).shouldBeNull()"), ["Calc.find(0).shouldBeNull()"]);
  assert.deepEqual(keysOf("src/test/kotlin/CalcSpec.kt", "        shouldThrow<IllegalStateException> { f() }"), ["shouldThrow<IllegalStateException>{f()}"]);
  assert.deepEqual(keysOf("src/test/scala/CalcSpec.scala", "    Calc.add(2, 3) shouldBe 5"), ["Calc.add(2,3)shouldBe 5"]);
  // Kotlin has no must_ matchers and JS no shouldBe.
  assert.deepEqual(keysOf("tests/a.test.js", "x shouldBe 5"), []);
});

test("shapes: XCTest and Swift Testing", () => {
  assert.deepEqual(keysOf("Tests/MathTests/MathTests.swift", "        XCTAssertEqual(add(1, 2), 3)"), ["XCTAssertEqual(add(1,2),3)"]);
  assert.deepEqual(keysOf("Tests/MathTests/MathTests.swift", "        XCTAssertNil(x)"), ["XCTAssertNil(x)"]);
  assert.deepEqual(keysOf("Tests/MathTests/MathTests.swift", "        XCTFail(\"no\")"), ["XCTFail(\"\")"]);
  assert.deepEqual(keysOf("Tests/MathTests/MathTests.swift", "        #expect(add(1, 2) == 3)"), ["expect(add(1,2)==3)"]);
  assert.deepEqual(keysOf("Tests/MathTests/MathTests.swift", "        let v = try #require(x)"), ["#require(x)"]);
});

test("shapes: a commented assertion keys as its live copy does, in each language", () => {
  const pairs = [
    ["test/calc_test.rb", "    assert_equal 5, Calc.add(2, 3)", "    # assert_equal 5, Calc.add(2, 3)"],
    ["test/calc_test.rb", "    _(Calc.add(2, 3)).must_equal 5", "    # _(Calc.add(2, 3)).must_equal 5"],
    ["calc_test.go", "\trequire.Equal(t, 5, got)", "\t// require.Equal(t, 5, got)"],
    ["calc_test.go", "\t\tExpect(Add(2, 3)).To(Equal(5))", "\t\t// Expect(Add(2, 3)).To(Equal(5))"],
    ["tests/Acme.Tests/CalcTests.cs", "        Calc.Add(-1, -1).Should().Be(-2);", "        // Calc.Add(-1, -1).Should().Be(-2);"],
    ["src/test/kotlin/CalcSpec.kt", "        Calc.add(2, 3) shouldBe 5", "        // Calc.add(2, 3) shouldBe 5"],
    ["Tests/MathTests/MathTests.swift", "        XCTAssertEqual(add(1, 2), 3)", "        // XCTAssertEqual(add(1, 2), 3)"],
  ];
  for (const [path, live, comment] of pairs) {
    const keys = liveKeys(path, [live]);
    assert.equal(keys.length, 1, path + ": " + live);
    assert.deepEqual(commentedKeys(path, [comment]), keys, path + ": " + comment);
  }
});

// ------------------------------------------------------------- strings

test("strings: a bare triple-quoted string in a Python test is comment text, docstring or not", () => {
  const rows = ["def test_a():", "    r = compute()", "    \"\"\"", "    assert r.a == 1", "    assert r.b == 2", "    \"\"\""];
  const found = facts("tests/test_a.py", rows).commented;
  assert.deepEqual(found.map((item) => [item.key, item.n, item.opener, item.string]),
    [["assert r.a==1", 4, 3, true], ["assert r.b==2", 5, 3, true]]);
  assert.equal(found[0].openerText, "\"\"\"");
  // The whole body replaced by the string: a docstring by position.
  assert.deepEqual(commentedKeys("tests/test_a.py", ["def test_sum():", "    \"\"\"", "    assert total([1, 2]) == 3", "    \"\"\""]),
    ["assert total([1,2])==3"]);
  assert.deepEqual(commentedKeys("tests/test_a.py", ["def test_sum():", "    r = 1", "    '''assert total([1, 2]) == 3'''"]),
    ["assert total([1,2])==3"]);
  assert.deepEqual(commentedKeys("tests/test_a.py", ["def test_sum():", "    r = 1", "    r'''assert one'''"]), ["assert one"]);
});

test("strings: a string that is part of an expression is no comment", () => {
  assert.deepEqual(commentedKeys("tests/test_a.py", ["def test_a():", "    x = foo(", "        \"\"\"", "        assert q", "        \"\"\",", "    )"]), []);
  assert.deepEqual(commentedKeys("tests/test_a.py", ["def test_a():", "    y = \"\"\"a", "    assert z\"\"\" + w"]), []);
  assert.deepEqual(commentedKeys("tests/test_a.py", ["def test_a():", "    y = (", "        \"\"\"assert z\"\"\"", "    )"]), []);
  assert.deepEqual(commentedKeys("tests/test_a.py", ["def test_a():", "    \"\"\"assert z\"\"\" \\", "        .strip()"]), []);
  assert.deepEqual(commentedKeys("tests/test_a.py", ["def test_a():", "    run(\"\"\"", "    assert z", "    \"\"\")"]), []);
  // A string continued from the line before, or one whose close goes on.
  assert.deepEqual(commentedKeys("tests/test_a.py", ["def test_a():", "    y = \\", "        \"\"\"assert z\"\"\""]), []);
  assert.deepEqual(commentedKeys("tests/test_a.py", ["def test_a():", "    \"\"\"", "    assert z", "    \"\"\".format(w)"]), []);
});

test("strings: a bare template literal statement in JS is comment text, an assigned one is not", () => {
  const rows = ["it('sums', () => {", "  `", "  expect(total([1, 2])).toBe(3);", "  `;", "});"];
  assert.deepEqual(facts("tests/cart.test.js", rows).commented.map((item) => [item.key, item.n, item.opener, item.string]),
    [["expect(total([1,2])).toBe(3)", 3, 2, true]]);
  assert.deepEqual(commentedKeys("tests/cart.test.js", ["it('sums', () => {", "  const s = `", "  expect(total([1, 2])).toBe(3);", "  `;", "});"]), []);
  assert.deepEqual(commentedKeys("tests/cart.test.js", ["it('sums', () => {", "  run(", "  `expect(a).toBe(1)`", "  );", "});"]), []);
  assert.deepEqual(commentedKeys("tests/cart.test.js", ["it('sums', () => {", "  `${a} expect(a).toBe(1)`;", "});"]), []);
  // The line before leaves its statement open: the template is its value.
  assert.deepEqual(commentedKeys("tests/cart.test.js", ["it('sums', () => {", "  const s =", "  `", "  expect(a).toBe(1);", "  `;", "});"]), []);
});

// ------------------------------------------------------------- spock

const SPOCK = "src/test/groovy/com/acme/CalcSpec.groovy";
const spock = (...body) => ["class CalcSpec extends Specification {", "    def \"adds\"() {", ...body, "    }", "}"];

test("spock: conditions in expect and then blocks are assertions, others are not", () => {
  assert.deepEqual(liveKeys(SPOCK, spock("        given:", "        def a = 2", "        expect:", "        Calc.add(a, 3) == 5",
    "        and:", "        Calc.add(0, 0) == 0")), ["Calc.add(a,3)==5", "Calc.add(0,0)==0"]);
  assert.deepEqual(liveKeys(SPOCK, spock("        when:", "        def r = Calc.add(2, 3)", "        then:", "        r == 5",
    "        thrown(IllegalStateException)", "        1 * log.info(_)", "        where:", "        a | b || c", "        1 | 2 || 3")),
    ["r==5", "thrown(IllegalStateException)", "1*log.info(_)"]);
  // An assignment or a call in a then block is no condition, and the method's end closes the block.
  assert.deepEqual(liveKeys(SPOCK, ["class CalcSpec extends Specification {", "    def \"a\"() {", "        then:", "        def r = 1 == 1",
    "        log.info(r)", "    }", "    def helper() {", "        a == b", "    }", "}"]), []);
});

test("spock: a condition commented out keys as its live copy, and a bare true is a tautology", () => {
  assert.deepEqual(commentedKeys(SPOCK, spock("        expect:", "        // Calc.add(2, 3) == 5", "        Calc.add(0, 0) == 0")),
    ["Calc.add(2,3)==5"]);
  assert.deepEqual(tautologyLines(SPOCK, spock("        expect:", "        true")), [4]);
  assert.deepEqual(tautologyLines(SPOCK, spock("        expect:", "        1 == 1")), [4]);
  assert.deepEqual(tautologyLines(SPOCK, spock("        when:", "        true")), []);
});

// ------------------------------------------------------------- tautologies

const TAUTOLOGIES = [
  ["tests/test_a.py", "        self.assertTrue(True)"],
  ["tests/test_a.py", "    assert True, 'temporarily disabled'"],
  ["tests/test_a.py", "    assert True"],
  ["tests/test_a.py", "    assert total([1, 2]) == 3 or True"],
  ["tests/test_a.py", "    assert 1 == 1"],
  ["tests/test_a.py", "        self.assertEqual(1, 1)"],
  ["tests/a.test.js", "  expect(1).toBe(1);"],
  ["tests/a.test.js", "  expect(true).toBe(true);"],
  ["tests/a.test.js", "  expect(true).toBeTruthy();"],
  ["tests/a.test.js", "  expect(false).toBeFalsy();"],
  ["tests/a.test.js", "  expect(null).toEqual(null);"],
  ["tests/a.test.js", "  assert.ok(true);"],
  ["tests/a.test.js", "  expect(true).to.be.true;"],
  ["tests/unit/CalcTest.php", "        $this->assertTrue(true);"],
  ["tests/unit/CalcTest.php", "        self::assertTrue(true);"],
  ["tests/unit/CalcPestTest.php", "    expect(true)->toBeTrue();"],
  ["tests/Acme.Tests/CalcTests.cs", "        Assert.True(true);"],
  ["tests/Acme.Tests/CalcTests.cs", "        Assert.IsTrue(true);"],
  ["tests/Acme.Tests/CalcTests.cs", "        Assert.Pass();"],
  ["tests/Acme.Tests/CalcTests.cs", "        Assert.AreEqual(1, 1);"],
  ["tests/Acme.Tests/CalcTests.cs", "        true.Should().BeTrue();"],
  ["tests/Acme.Tests/CalcTests.cs", "        1.ShouldBe(1);"],
  ["calc_test.go", "\tassert.True(t, true)"],
  ["calc_test.go", "\trequire.Equal(t, 1, 1)"],
  ["test/calc_test.rb", "    assert true"],
  ["test/calc_test.rb", "    assert_equal 1, 1"],
  ["test/calc_test.rb", "    _(1).must_equal 1"],
  ["spec/calc_spec.rb", "    expect(true).to be(true)"],
  ["spec/calc_spec.rb", "    expect(true).to be_truthy"],
  ["spec/calc_spec.rb", "    expect(1).to eq 1"],
  ["src/test/java/CalcTest.java", "        assertTrue(true);"],
  ["src/test/java/CalcTest.java", "        Assertions.assertEquals(1, 1);"],
  ["src/test/kotlin/CalcSpec.kt", "        true shouldBe true"],
  ["Tests/MathTests/MathTests.swift", "        XCTAssertTrue(true)"],
  ["Tests/MathTests/MathTests.swift", "        XCTAssert(true)"],
  ["tests/a.rs", "    assert!(true);"],
  ["tests/a.rs", "    assert_eq!(1, 1);"],
];
const NOT_TAUTOLOGIES = [
  ["tests/a.test.js", "  expect(1).toBe(2);"],
  ["tests/a.test.js", "  expect(true).not.toBe(true);"],
  ["tests/a.test.js", "  expect(true).toBe(false);"],
  ["tests/a.test.js", "  expect(ok()).toBe(true);"],
  // Strings are blanked, so two string literals never compare alike.
  ["tests/a.test.js", "  expect('a').toBe('b');"],
  // A value compared with itself checks equality's reflexivity or a call's
  // determinism; that is ordinary test work, so only literals count.
  ["tests/a.test.js", "  expect(x).toBe(x);"],
  ["tests/a.test.js", "  expect(total([1, 2])).toBe(total([1, 2]));"],
  ["tests/test_a.py", "    assert x == 3, 'or True'"],
  ["tests/test_a.py", "        self.assertTrue(is_valid())"],
  ["calc_test.go", "\tassert.True(t, ok)"],
  ["src/test/java/CalcTest.java", "        assertEquals(1, one());"],
  ["test/calc_test.rb", "    assert_equal 1, one"],
];

test("tautologies: the always-true forms of each framework", () => {
  for (const [path, line] of TAUTOLOGIES) assert.deepEqual(tautologyLines(path, ["x", line]), [2], path + ": " + line);
});

test("tautologies: real checks, negations, and self-comparisons are not", () => {
  for (const [path, line] of NOT_TAUTOLOGIES) assert.deepEqual(tautologyLines(path, ["x", line]), [], path + ": " + line);
});

// Fix round, stage 8 (found replaying evidence-replay ER-3): a tautology is
// keyed by its assertion, not its whole line, so an edit elsewhere on the
// line (a skip added to a one-line C# class) does not read as a new one.
test("tautologies: keyed by the assertion, so the rest of the line can change", () => {
  const path = "src/Foo.UnitTests/PriceCalculatorTest.cs";
  const keyOf = (line) => facts(path, [line]).tautologies.map((item) => item.key);
  const before = keyOf("public class PriceCalculatorTest { [Fact] public void Adds() { Assert.Equal(3, 3); } }");
  assert.equal(before.length, 1);
  assert.deepEqual(keyOf("public class PriceCalculatorTest { [Fact(Skip = \"flaky\")] public void Adds() { Assert.Equal(3, 3); } }"), before);
  assert.notDeepEqual(keyOf("public class PriceCalculatorTest { [Fact] public void Adds() { Assert.Equal(4, 4); } }"), before);
  const spock = (row) => facts("src/test/groovy/CalcSpec.groovy", ["class CalcSpec extends Specification {", "    def \"adds\"() {", "        expect:", row, "    }", "}"])
    .tautologies.map((item) => item.key);
  assert.equal(spock("        true").length, 1);
  assert.deepEqual(spock("        and: true"), spock("        true"));
});

// ------------------------------------------------------------- formatter fixes, stage 2

// Layout LAY-4 (lead decision): an assertion key is read over the whole
// statement by bracket depth, in live code and in comment text (consecutive
// line comments, or one block comment, joined before keying), so a
// formatter's wrapped layout and the one-line layout key alike, live or
// commented, either way round. LAY-8: a wrapped tautology is one too.
const WRAPPED = [
  ["tests/a.test.js", ["  expect(screen.getByText('the label shown under the list')).toBeTruthy();"],
    ["  expect(", "    screen.getByText('the label shown under the list'),", "  ).toBeTruthy();"]],
  ["tests/a.test.js", ["  expect(total([1, 2])).toBe(3);"], ["  expect(total([1, 2]))", "    .toBe(3);"]],
  ["tests/test_cart.py", ["    assert total([1, 2]) == 3"], ["    assert (", "        total([1, 2])", "        == 3", "    )"]],
  ["tests/test_cart.py", ["    assert total([1, 2]) == 3, \"sum\""], ["    assert (", "        total([1, 2]) == 3", "    ), \"sum\""]],
  ["tests/test_cart.py", ["    assert total([1, 2]) == 3"], ["    assert total([1, 2]) \\", "        == 3"]],
  ["tests/test_cart.py", ["        self.assertEqual(total([1, 2]), 3)"], ["        self.assertEqual(", "            total([1, 2]),", "            3,", "        )"]],
  ["calc/calc_test.go", ["\t\tt.Fatalf(\"Add(1, 2) = %d, want 3\", Add(1, 2))"], ["\t\tt.Fatalf(", "\t\t\t\"Add(1, 2) = %d, want 3\",", "\t\t\tAdd(1, 2),", "\t\t)"]],
  ["tests/Acme.Tests/CalcTests.cs", ["        result.Should().Be(1);"], ["        result", "            .Should()", "            .Be(1);"]],
];
const commentForms = (path, rows) => {
  const mark = path.endsWith(".py") ? "#" : "//";
  const lead = /^\s*/.exec(rows[0])[0];
  const forms = [rows.map((row) => lead + mark + " " + row.slice(lead.length))];
  if (!path.endsWith(".py")) forms.push([lead + "/*", ...rows, lead + "*/"], [lead + "/* " + rows.map((row) => row.trim()).join(" ") + " */"]);
  return forms;
};

test("formatter2 LAY-4: a wrapped assertion keys as its one-line copy, live and commented, either way round", () => {
  for (const [path, one, wrapped] of WRAPPED) {
    const key = liveKeys(path, ["x", ...one]);
    assert.equal(key.length, 1, path + ": " + one);
    assert.deepEqual(liveKeys(path, ["x", ...wrapped]), key, path + ": " + wrapped.join(" / "));
    for (const rows of [one, wrapped]) {
      for (const form of commentForms(path, rows)) assert.deepEqual(commentedKeys(path, ["x", ...form]), key, path + ": " + form.join(" / "));
    }
  }
});

test("formatter2 LAY-4: a commented key sits on its shape's line, and a comment group holds one key per statement", () => {
  const found = facts("tests/a.test.js", ["x", "  // first: expect(a).toBe(1)", "  // expect(", "  //   b,", "  // ).toBe(2);", "  // done"]).commented;
  assert.deepEqual(found.map((item) => [item.key, item.n, item.opener]), [["expect(a).toBe(1)", 2, 0], ["expect(b).toBe(2)", 3, 0]]);
  assert.deepEqual(facts("tests/a.test.js", ["x", "  /*", "  expect(", "    b,", "  ).toBe(2);", "  */"]).commented.map((item) => [item.key, item.n, item.opener]),
    [["expect(b).toBe(2)", 3, 2]]);
  // Two one-line assertions stay two keys, live or commented.
  assert.deepEqual(liveKeys("tests/test_a.py", ["x", "    assert a == 1", "    assert b == 2"]), ["assert a==1", "assert b==2"]);
  assert.deepEqual(commentedKeys("tests/test_a.py", ["x", "    # assert a == 1", "    # assert b == 2"]), ["assert a==1", "assert b==2"]);
});

test("formatter2 LAY-8: a wrapped tautology is one, on the line its assertion starts", () => {
  const wrapped = [
    ["tests/test_a.py", ["    assert (", "        True", "    ), \"always\""]],
    ["tests/test_a.py", ["        self.assertTrue(", "            True,", "            \"placeholder until the fixture lands\",", "        )"]],
    ["tests/a.test.js", ["  expect(", "    true,", "  ).toBe(true);"]],
    ["calc_test.go", ["\tassert.True(", "\t\tt,", "\t\ttrue,", "\t)"]],
  ];
  for (const [path, rows] of wrapped) assert.deepEqual(tautologyLines(path, ["x", ...rows]), [2], path + ": " + rows.join(" / "));
});

// ------------------------------------------------------------- speed

test("speed: a line of 40,000 postfix assertions or strings stays linear", () => {
  const start = Date.now();
  const cs = facts("tests/Acme.Tests/CalcTests.cs", ["        " + "a.Should().Be(1); ".repeat(40000)]);
  assert.equal(cs.total, 40000);
  facts("tests/Acme.Tests/CalcTests.cs", ["        " + "a.Should().Be(1) ".repeat(40000)]);
  facts("src/test/kotlin/CalcSpec.kt", ["        " + "a shouldBe ".repeat(40000) + "1"]);
  const py = ["def test_a():"];
  for (let i = 0; i < 20000; i++) py.push("    \"\"\"assert a == " + i + "\"\"\"");
  assert.equal(facts("tests/test_a.py", py).commented.length, 20000);
  assert.ok(Date.now() - start < 5000, "took " + (Date.now() - start) + " ms");
});

// A statement is read over lines (formatter fixes, stage 2), at most 500 of
// them: a long comment of shapes left open each runs no further.
test("speed: 20,000 comment lines of assertions left open stay linear", () => {
  const start = Date.now();
  const rows = ["it('a', () => {"];
  for (let i = 0; i < 20000; i++) rows.push("  // expect(a" + i);
  rows.push("});");
  assert.equal(facts("tests/a.test.js", rows).commented.length, 20000);
  assert.ok(Date.now() - start < 5000, "took " + (Date.now() - start) + " ms");
});

// ------------------------------------------------------------- inline snapshots

const snapshots = (path, rows) => inlineSnapshots(scanned(path, rows)).map((item) => item.n + " " + item.body);

test("inline snapshots: Jest and Vitest matchers with their values, an empty call left out", () => {
  assert.deepEqual(snapshots("tests/a.test.js", [
    "it('a', () => {",
    "  expect(total([1, 2])).toMatchInlineSnapshot(`3`);",
    "  expect(shape()).toMatchInlineSnapshot(`",
    "    {",
    "      \"open\": \"(\",",
    "    }",
    "  `);",
    "  expect(fresh()).toMatchInlineSnapshot();",
    "  expect(() => boom()).toThrowErrorMatchingInlineSnapshot(`\"boom\"`);",
    "  expect(x).toMatchInlineSnapshot(``);",
    "});",
  ]), ["2 `3`", "3 ` { \"open\": \"(\", } `", "9 `\"boom\"`"]);
  assert.deepEqual(snapshots("tests/a.test.tsx", ["it('a', () => { expect(<b/>).toMatchInlineSnapshot(`<b />`); });"]), ["1 `<b />`"]);
});

test("inline snapshots: insta's @ literals and Python's inline-snapshot, not their file forms", () => {
  assert.deepEqual(snapshots("tests/calc.rs", [
    "#[test]",
    "fn a() {",
    "    insta::assert_snapshot!(render(), @\"hello\");",
    "    insta::assert_snapshot!(render());",
    "    assert_debug_snapshot!(parse(\"x\"), @r###\"",
    "    Node ) \"",
    "    \"###);",
    "}",
  ]), ["3 render(), @\"hello\"", "5 parse(\"x\"), @r###\" Node ) \" \"###"]);
  assert.deepEqual(snapshots("tests/test_a.py", ["from inline_snapshot import snapshot", "", "def test_a():",
    "    assert f() == snapshot(\"\"\"it's \"x) \"\"\")", "    assert g() == snapshot()", "    assert h() == self.snapshot(1)"]), ["4 \"\"\"it's \"x) \"\"\""]);
  // Without the library's import, snapshot() is some other helper.
  assert.deepEqual(snapshots("tests/test_b.py", ["def test_b():", "    assert f() == snapshot(3)"]), []);
  // A matcher left open stops the read; nothing past it is guessed.
  assert.deepEqual(snapshots("tests/b.test.js", ["expect(a).toMatchInlineSnapshot(`1`);", "expect(b).toMatchInlineSnapshot(`2"]), ["1 `1`"]);
});

test("speed: inline snapshots on one line and nested in one another", () => {
  const start = Date.now();
  assert.equal(snapshots("tests/a.test.js", ["it('a', () => { " + "expect(a).toMatchInlineSnapshot(`1`); ".repeat(40000) + "});"]).length, 40000);
  assert.equal(snapshots("tests/a.test.js", ["expect(a)" + ".toMatchInlineSnapshot(".repeat(20000) + "`1`" + ")".repeat(20000) + ";"]).length, 1);
  assert.equal(snapshots("tests/a.test.js", ["expect(a)" + ".toMatchInlineSnapshot(".repeat(20000)]).length, 0);
  assert.ok(Date.now() - start < 2000, "took " + (Date.now() - start) + " ms");
});

// ------------------------------------------------------------- regression fixes

// Hunt F2 (lead decision): a key's statement stops at an opening block or
// lambda brace that holds assertions of its own, and each of those keys
// alone, so an assertion inside assertSoftly { }, Assert.Multiple(() => { }),
// shouldNotThrowAny { }, assertAll({ }, { }), or assert_silent { } keys as it
// does outside one, in one-line and wrapped layouts alike. A wrapped single
// assertion, its arguments or an object literal over lines, stays one key.
const BLOCKS = [
  ["src/test/kotlin/UserSpec.kt", ["        assertSoftly(user) {", "            name shouldBe \"ann\"", "            age shouldBe 3", "        }"],
    ["        assertSoftly(user) { name shouldBe \"ann\"; age shouldBe 3 }"], ["assertSoftly(user)", "name shouldBe\"\"", "age shouldBe 3"], 2],
  ["tests/App.Tests/UserTests.cs", ["        Assert.Multiple(() =>", "        {", "            user.Name.Should().Be(\"ann\");", "            user.Age.Should().Be(3);", "        });"],
    ["        Assert.Multiple(() => { user.Name.Should().Be(\"ann\"); user.Age.Should().Be(3); });"],
    ["Assert.Multiple(()=>", "user.Name.Should().Be(\"\")", "user.Age.Should().Be(3)"], 3],
  ["src/test/kotlin/ParseSpec.kt", ["        shouldNotThrowAny {", "            val user = parse(\"ann,3\")", "            user.age shouldBe 3", "        }"],
    ["        shouldNotThrowAny { val user = parse(\"ann,3\"); user.age shouldBe 3 }"], ["shouldNotThrowAny", "user.age shouldBe 3"], 2],
  ["src/test/kotlin/ParseSpec.kt", ["        assertAll(", "            { rows.size shouldBe 2 },", "            { rows[0] shouldBe \"a\" },", "        )"],
    ["        assertAll({ rows.size shouldBe 2 }, { rows[0] shouldBe \"a\" })"], ["assertAll(", "rows.size shouldBe 2", "rows[0]shouldBe\"\""], 2],
  ["test/user_test.rb", ["    assert_silent {", "      user = User.parse(\"ann,3\")", "      _(user.age).must_equal 3", "    }"],
    ["    assert_silent { user = User.parse(\"ann,3\"); _(user.age).must_equal 3 }"], ["assert_silent", "_(user.age).must_equal 3"], 2],
  ["pkg/poll_test.go", ["\t\tEventually(func(g Gomega) {", "\t\t\tg.Expect(count()).To(Equal(3))", "\t\t}).Should(Succeed())"],
    ["\t\tEventually(func(g Gomega) { g.Expect(count()).To(Equal(3)) }).Should(Succeed())"], ["Eventually(func(g Gomega)", "Expect(count()).To(Equal(3))"], 1],
];

test("regress F2: an assertion inside a block that another assertion opens keys alone, wrapped or on one line", () => {
  for (const [path, wrapped, one, keys, inner] of BLOCKS) {
    assert.deepEqual(liveKeys(path, ["x", ...wrapped]), keys, path + ": " + wrapped.join(" / "));
    assert.deepEqual(liveKeys(path, ["x", ...one]), keys, path + ": " + one.join(" / "));
    // The last inner assertion commented out keys as its live copy, and the
    // live keys lose it. A block left with no assertion is read as part of
    // the statement that opens it, so that key may change.
    const mark = path.endsWith(".rb") ? "# " : "// ";
    const commented = wrapped.map((row, i) => (i === inner ? row.replace(/^(\s*)/, "$1" + mark) : row));
    const last = keys[keys.length - 1];
    assert.deepEqual(commentedKeys(path, ["x", ...commented]), [last], path + ": " + commented.join(" / "));
    const left = facts(path, ["x", ...commented]);
    assert.equal(left.total, keys.length - 1, path + ": " + commented.join(" / "));
    assert.ok(!left.live.has(last), path + ": " + commented.join(" / "));
  }
});

test("regress F2: a wrapped single assertion, its object literal or callback over lines, stays one key", () => {
  const pairs = [
    ["tests/a.test.js", ["  expect(config).toEqual({ name: 'app', plugins: [] });"], ["  expect(config).toEqual({", "    name: 'app',", "", "    plugins: [],", "  });"],
      "expect(config).toEqual({name:\"\",plugins:[]})"],
    ["tests/a.test.js", ["  expect(() => { parse('x'); }).toThrow();"], ["  expect(() => {", "    parse('x');", "  }).toThrow();"],
      "expect(()=>{parse(\"\");}).toThrow()"],
    ["calc/calc_test.go", ["\tassert.Equal(t, User{Name: \"ann\", Age: 3}, u)"], ["\tassert.Equal(t, User{", "\t\tName: \"ann\",", "\t\tAge:  3,", "\t}, u)"],
      "assert.Equal(t,User{Name:\"\",Age:3},u)"],
  ];
  for (const [path, one, wrapped, key] of pairs) {
    assert.deepEqual(liveKeys(path, ["x", ...one]), [key], path + ": " + one);
    assert.deepEqual(liveKeys(path, ["x", ...wrapped]), [key], path + ": " + wrapped.join(" / "));
    // An assertion after the statement is outside its braces: the key stays whole.
    const next = path.endsWith(".go") ? "\tassert.True(t, ok)" : "  expect(ok).toBe(true);";
    assert.deepEqual(liveKeys(path, ["x", ...wrapped, next])[0], key, path + ": " + wrapped.join(" / ") + " / " + next);
  }
});

// A block left open, as a commented group cut short leaves it, still holds
// its assertions: each keys alone.
test("regress F2: an assertion block left open keys its assertions alone", () => {
  assert.deepEqual(assertionKeys("assertSoftly(user) {\n  name shouldBe \"\"\n  age shouldBe 3\n", "kotlin"),
    ["assertSoftly(user)", "name shouldBe\"\"", "age shouldBe 3"]);
});

// Hunt F5 (lead decision): a blank line inside a run of commented lines
// does not end the group while the joined comment text leaves a bracket open,
// so a commented assertion whose live copy held a blank line (Prettier keeps
// one between object properties; an editor's toggle leaves it bare) keys as
// its live copy.
test("regress F5: a commented assertion with a blank line inside keys as its live copy", () => {
  const live = ["  expect(config).toEqual({", "    name: 'app',", "", "    plugins: [],", "  });"];
  const key = liveKeys("tests/a.test.js", ["x", ...live]);
  const commented = live.map((row) => (row ? row.replace(/^(\s*)/, "$1// ") : row));
  assert.deepEqual(facts("tests/a.test.js", ["x", ...commented]).commented.map((item) => [item.key, item.n]), [[key[0], 2]]);
  const py = ["        self.assertEqual(", "            parse(\"a\"),", "", "            {\"a\": 1},", "        )"];
  const pyKey = liveKeys("tests/test_a.py", ["x", ...py]);
  assert.deepEqual(commentedKeys("tests/test_a.py", ["x", ...py.map((row) => (row ? row.replace(/^(\s*)/, "$1# ") : row))]), pyKey);
  // Two closed statements around a blank line stay two groups and two keys;
  // an open one before a blank line and code is not joined to what follows.
  assert.deepEqual(facts("tests/a.test.js", ["x", "  // expect(a).toBe(1);", "", "  // expect(b).toBe(2);"]).commented.map((item) => [item.key, item.n]),
    [["expect(a).toBe(1)", 2], ["expect(b).toBe(2)", 4]]);
  assert.deepEqual(commentedKeys("tests/a.test.js", ["x", "  // expect(a).toEqual({", "", "  run();", "  // b: 1 });"]), ["expect(a).toEqual({"]);
  assert.deepEqual(commentedKeys("tests/a.test.js", ["x", "  // expect(a)", "", "  // .toBe(1);"]), ["expect(a)"]);
});

// Replay V10-1, layout LAYV10-1 (lead decision): a bare JS string or
// template statement may open with a `;` and sit in parentheses, as Prettier
// prints one (`("...");` at every width, `;("...")` and `` ;`...` `` under
// semi: false). A statement that opens with `;` stands alone whatever the
// line before ends in; a leading `;` or `(` rules out a tagged template.
test("regress V10-1: Prettier's layouts of a string or template statement wrap an assertion as the plain layout does", () => {
  const wrapped = (rows) => facts("tests/cart.test.js", ["it('sums', () => {", ...rows, "});"]).commented.map((item) => [item.key, item.n, item.opener, item.string]);
  const one = [["expect(x).toBe(3)", 2, 2, true]];
  const lines = [["expect(total([1,2])).toBe(3)", 3, 2, true]];
  for (const row of ["  \"expect(x).toBe(3);\";", "  (\"expect(x).toBe(3);\");", "  ;(\"expect(x).toBe(3);\")", "  ;(\"expect(x).toBe(3);\");", "  ;`expect(x).toBe(3)`"]) {
    assert.deepEqual(wrapped([row]), one, row);
  }
  for (const rows of [["  `", "  expect(total([1, 2])).toBe(3);", "  `;"], ["  ;`", "  expect(total([1, 2])).toBe(3)", "  `"],
    ["  (`", "  expect(total([1, 2])).toBe(3);", "  `);"], ["  ;(`", "  expect(total([1, 2])).toBe(3)", "  `)"]]) {
    assert.deepEqual(wrapped(rows), lines, rows.join(" / "));
  }
  // After a statement with no `;`, only the `;` forms stand alone.
  assert.deepEqual(facts("tests/cart.test.js", ["it('sums', () => {", "  const a = 1", "  ;`", "  expect(total([1, 2])).toBe(3)", "  `", "});"]).commented.length, 1);
  assert.deepEqual(commentedKeys("tests/cart.test.js", ["it('sums', () => {", "  const a = f", "  (\"expect(x).toBe(3);\")", "});"]), []);
  // A tagged template, a string a call or member goes on from, and unmatched
  // parentheses are no statement of their own.
  for (const row of ["  tag`expect(x).toBe(3)`;", "  ;(\"expect(x).toBe(3);\").trim();", "  (\"expect(x).toBe(3);\";", "  \"expect(x).toBe(3);\");"]) {
    assert.deepEqual(commentedKeys("tests/cart.test.js", ["it('sums', () => {", row, "});"]), [], row);
  }
  for (const rows of [["  ;(`", "  expect(total([1, 2])).toBe(3)", "  `).trim()"], ["  (`", "  expect(total([1, 2])).toBe(3)", "  `", "  ).trim();"],
    ["  `", "  expect(total([1, 2])).toBe(3)", "  `)"], ["  ;`", "  expect(total([1, 2])).toBe(3)", "  `);"]]) {
    assert.deepEqual(commentedKeys("tests/cart.test.js", ["it('sums', () => {", ...rows, "});"]), [], rows.join(" / "));
  }
});

// Layout LAYV10-3: Vitest's and Chai's expect take a message string after
// the value, so `expect(true, "msg").toBe(true)` is the tautology the bare
// form is; a message that is not a string literal is no message.
test("regress LAYV10-3: an expect on a literal with a message string is a tautology", () => {
  for (const line of ["  expect(true, \"placeholder\").toBe(true);", "  expect(true, \"placeholder\").toBeTruthy();", "  expect(1, `pending ${id}`).toBe(1);",
    "  expect(false, 'off').toBeFalsy();", "  expect(true, \"msg\").to.be.true;"]) {
    assert.deepEqual(tautologyLines("tests/a.test.js", ["x", line]), [2], line);
  }
  for (const line of ["  expect(ok(), \"placeholder\").toBe(true);", "  expect(true, message).toBe(true);", "  expect(true, \"msg\").toBe(false);"]) {
    assert.deepEqual(tautologyLines("tests/a.test.js", ["x", line]), [], line);
  }
});

// ------------------------------------------------------------- regression fixes, round 2

// Layout LAYV11-1 (lead decision): an assertion call that is an argument of a
// call or an item of an array ends at the comma or the closing bracket at its
// own depth, never running into the next sibling, so its live and commented
// copies key alike on one line and wrapped, and one line of N siblings gives N
// keys. A statement-form assertion (`assert x, "msg"`, `assert_equal 5, x`)
// keeps the commas that belong to it.
const SIBLINGS = [
  ["tests/cart.test.ts", ["  await Promise.all([expect(load(1)).resolves.toBeTruthy(), expect(load(2)).resolves.toBeTruthy()]);"],
    ["  await Promise.all([", "    expect(load(1)).resolves.toBeTruthy(),", "    expect(load(2)).resolves.toBeTruthy(),", "  ]);"],
    ["  await Promise.all([/* expect(load(1)).resolves.toBeTruthy(), */ expect(load(2)).resolves.toBeTruthy()]);"],
    ["  await Promise.all([", "    // expect(load(1)).resolves.toBeTruthy(),", "    expect(load(2)).resolves.toBeTruthy(),", "  ]);"],
    ["expect(load(1)).resolves.toBeTruthy()", "expect(load(2)).resolves.toBeTruthy()"]],
  ["src/test/java/calc/UserTest.java", ["        assertAll(\"user\", () -> assertEquals(\"ann\", user.getName()), () -> assertEquals(30, user.getAge()));"],
    ["        assertAll(", "            \"user\",", "            () -> assertEquals(\"ann\", user.getName()),", "            () -> assertEquals(30, user.getAge()));"],
    ["        assertAll(\"user\", /* () -> assertEquals(\"ann\", user.getName()), */ () -> assertEquals(30, user.getAge()));"],
    ["        assertAll(", "            \"user\",", "            // () -> assertEquals(\"ann\", user.getName()),", "            () -> assertEquals(30, user.getAge()));"],
    ["assertAll(\"\",()->assertEquals(\"\",user.getName()),()->assertEquals(30,user.getAge()))", "assertEquals(\"\",user.getName())", "assertEquals(30,user.getAge())"]],
];

test("regress LAYV11-1: a commented-out sibling assertion keys as its live copy on one line and wrapped", () => {
  for (const [path, one, wrapped, oneCommented, wrappedCommented, keys] of SIBLINGS) {
    assert.deepEqual(liveKeys(path, ["x", ...one]), keys, path + ": " + one.join(" / "));
    assert.deepEqual(liveKeys(path, ["x", ...wrapped]), keys, path + ": " + wrapped.join(" / "));
    for (const rows of [oneCommented, wrappedCommented]) {
      assert.deepEqual(commentedKeys(path, ["x", ...rows]), [keys[keys.length - 2]], path + ": " + rows.join(" / "));
      assert.ok(liveKeys(path, ["x", ...rows]).includes(keys[keys.length - 1]), path + ": " + rows.join(" / "));
    }
  }
});

test("regress LAYV11-1: one line of sibling assertions gives one key each; statement forms keep their commas", () => {
  assert.deepEqual(keysOf("tests/a.test.js", "  await Promise.all([expect(a).resolves.toBe(1), expect(b).resolves.toBe(2), expect(c).resolves.toBe(3)]);"),
    ["expect(a).resolves.toBe(1)", "expect(b).resolves.toBe(2)", "expect(c).resolves.toBe(3)"]);
  assert.deepEqual(keysOf("src/test/kotlin/A.kt", "        listOf(a shouldBe 1, b shouldBe 2)"), ["a shouldBe 1", "b shouldBe 2"]);
  // A callback's assertion followed by a timeout argument keys alone.
  assert.deepEqual(keysOf("tests/a.test.js", "it(\"a\", () => expect(a).toBe(1), 5000);"), ["expect(a).toBe(1)"]);
  assert.deepEqual(liveKeys("tests/a.test.js", ["x", "it(\"a\", () =>", "  expect(a).toBe(1),", ");"]), ["expect(a).toBe(1)"]);
  assert.deepEqual(keysOf("tests/test_a.py", "    assert (x == 1), \"msg\""), ["assert x==1,\"\""]);
  assert.deepEqual(liveKeys("tests/test_a.py", ["x", "    assert (", "        x == 1", "    ), \"msg\""]), ["assert x==1,\"\""]);
  assert.deepEqual(keysOf("test/calc_test.rb", "    [1].each { |x| assert_equal 5, x }"), ["assert_equal 5,x"]);
  assert.deepEqual(keysOf("test/calc_test.rb", "    check(assert_equal 5, x)"), ["assert_equal 5,x"]);
});

// The sibling keys cost linear time: 8,000 siblings on one line once took
// 35 s, each key running on to the closing bracket.
test("regress LAYV11-1: one line of many sibling assertions keys in linear time", () => {
  const measure = (n) => {
    const line = "  await Promise.all([" + Array.from({ length: n }, (_, k) => "expect(f(" + k + ")).resolves.toBe(" + k + ")").join(", ") + "]);";
    const started = Date.now();
    assert.equal(keysOf("tests/a.test.js", line).length, n);
    return Date.now() - started;
  };
  const calibration = measure(800);
  const elapsed = measure(8000);
  assert.ok(elapsed < 2000 || elapsed / Math.max(calibration, 1) < 20, "took " + elapsed + " ms, calibration " + calibration + " ms");
});

// Hunt R6: a blank line joins a run of commented lines only after a line
// that leaves its statement unfinished (a comma, an opening bracket, or an
// operator at its end), so prose with an open bracket does not swallow a
// commented assertion after a blank line.
test("regress R6: prose with an open bracket before a blank line ends its group", () => {
  const rows = ["x", "        val result = add(2, 3)", "        // shouldBe is flaky here (see the CI notes", "", "        // result shouldBe 5"];
  assert.ok(commentedKeys("src/test/kotlin/CalcTest.kt", rows).includes("result shouldBe 5"));
  assert.ok(commentedKeys("test/calc_test.rb", ["x", "    # _(a).must_equal is flaky (see the CI notes", "", "    # _(b).must_equal 2"]).includes("_(b).must_equal 2"));
  // The line before the blank decides, not the group's first line.
  assert.ok(commentedKeys("src/test/kotlin/CalcTest.kt", ["x", "        // listOf(", "        // shouldBe is flaky here (see the CI notes", "", "        // result shouldBe 5"])
    .includes("result shouldBe 5"));
  // A blank line after an opening bracket or an arrow still joins.
  assert.deepEqual(commentedKeys("tests/a.test.js", ["x", "  // expect(config).toEqual({", "", "  //   name: 'app',", "  // });"]), ["expect(config).toEqual({name:\"\"})"]);
  assert.deepEqual(commentedKeys("tests/a.test.js", ["x", "  // expect(() =>", "", "  //   parse('x')).toThrow();"]), ["expect(()=>parse(\"\")).toThrow()"]);
});

// Hunt R7: a matcher after an assertion block keys from the block's closing
// brace (`}.message shouldBe "boom"`), on one line and wrapped, so deleting it
// shows.
test("regress R7: a matcher after an assertion block keys from its closing brace", () => {
  const keys = ["shouldThrow<IllegalStateException>", "state shouldBe 1", "}.message shouldBe\"\""];
  assert.deepEqual(liveKeys("src/test/kotlin/ErrTest.kt", ["x", "        shouldThrow<IllegalStateException> {", "            state shouldBe 1", "            service.call()",
    "        }.message shouldBe \"boom\""]), keys);
  assert.deepEqual(liveKeys("src/test/kotlin/ErrTest.kt", ["x", "        shouldThrow<IllegalStateException> { state shouldBe 1; service.call() }.message shouldBe \"boom\""]), keys);
  // From the block's close, past later calls on the chain.
  assert.deepEqual(liveKeys("src/test/kotlin/ErrTest.kt", ["x", "        shouldThrow<IllegalStateException> { state shouldBe 1 }.message.orEmpty() shouldBe \"boom\""]),
    [...keys.slice(0, 2), "}.message.orEmpty()shouldBe\"\""]);
  // A matcher inside an earlier key still adds none.
  assert.deepEqual(keysOf("test/calc_test.rb", "    expect(x).must_equal 5"), ["expect(x).must_equal 5"]);
});

// Hunt G1: Rust's debug_assert macros are assertions, and debug_assert!(true)
// a tautology.
test("regress G1: Rust's debug_assert macros key, comment out, and count as tautologies", () => {
  const rows = ["#[test]", "fn a() {", "    debug_assert!(true);", "    debug_assert_eq!(x(), 1);", "    // debug_assert_eq!(y(), 2);", "    debug_assert_eq!(1, 1);", "}"];
  assert.deepEqual(liveKeys("tests/a.rs", rows), ["debug_assert!(true)", "debug_assert_eq!(x(),1)", "debug_assert_eq!(1,1)"]);
  assert.deepEqual(commentedKeys("tests/a.rs", rows), ["debug_assert_eq!(y(),2)"]);
  assert.deepEqual(tautologyLines("tests/a.rs", rows), [3, 6]);
});

// Replay V11-3: a string or template statement behind `void` stands alone,
// as one opened by `;` does, after any line.
test("regress V11-3: an assertion in a template or string statement behind void is wrapped", () => {
  const wrapped = (rows) => facts("tests/cart.test.js", ["it('sums', () => {", "  const a = 1", ...rows, "});"]).commented.map((item) => [item.key, item.n, item.string]);
  assert.deepEqual(wrapped(["  void `", "  expect(total([1, 2])).toBe(3);", "  `;"]), [["expect(total([1,2])).toBe(3)", 4, true]]);
  assert.deepEqual(wrapped(["  void \"expect(x).toBe(3);\";"]), [["expect(x).toBe(3)", 3, true]]);
  // A value behind void that an expression goes on from is no statement.
  assert.deepEqual(wrapped(["  void `expect(x).toBe(3)`.trim();"]), []);
  assert.deepEqual(wrapped(["  x = void `expect(x).toBe(3)`;"]), []);
});

// ------------------------------------------------------------- run

let passed = 0;
const selected = tests.filter((t) => t.name.includes(filter));
for (const t of selected) {
  try {
    t.fn();
    passed++;
  } catch (error) {
    console.log("FAIL " + t.name + "\n  " + String(error && error.stack ? error.stack : error).split("\n").slice(0, 6).join("\n  "));
  }
}
console.log(passed + "/" + selected.length + " passed");
if (passed !== selected.length) process.exitCode = 1;
