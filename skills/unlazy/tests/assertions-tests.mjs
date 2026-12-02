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
