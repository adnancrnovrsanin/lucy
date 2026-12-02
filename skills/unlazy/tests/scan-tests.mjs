#!/usr/bin/env node
// scan-tests.mjs : unit tests for scripts/lib/scan.mjs, the tokenizer of
// test-integrity.mjs. Zero dependencies, no git, table-driven.
//
//   node tests/scan-tests.mjs            run all
//   node tests/scan-tests.mjs ruby       run tests whose name contains "ruby"
//
// Prints "N/N passed" on success.

import assert from "node:assert/strict";
import { blankLine, desyncFloor, languageOf, scan } from "../scripts/lib/scan.mjs";

const filter = process.argv[2] || "";
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const codes = (path, lines) => scan(lines.join("\n"), path).lines.map((line) => line.code);

// Each case: a path, the image's lines, and the code each line must yield (one
// entry per line). The scan must also end outside every multi-line construct.
const CODE_CASES = [
  // ---- JS: regex or division by the previous significant token (deny-list).
  ["js regex after => holding slash-star (critique desync)", "tests/a.test.js", [
    "const trim = (p) => /\\/*$/.test(p);",
    "it.only('pays', () => {",
    "  expect(pay()).toBe(1);",
    "});",
    "/** doc */",
  ], [
    "const trim = (p) => \"\".test(p);",
    "it.only(\"\", () => {",
    "  expect(pay()).toBe(1);",
    "});",
    "",
  ]],
  ["js regex after => anchored slash-star keeps later expect lines code", "tests/a.test.js", [
    "const isAbs = (p) => /^\\/*/.test(p);",
    "expect(isAbs('/x')).toBe(true);",
  ], [
    "const isAbs = (p) => \"\".test(p);",
    "expect(isAbs(\"\")).toBe(true);",
  ]],
  ["js regex after keywords", "tests/a.test.js", [
    "switch (s) { case /\\/*/: break; }",
    "if (a) x(); else /a\\/*/.test(s);",
    "throw /x'/;",
    "function* g() { yield /re'/; }",
    "async function h() { await /re'/; return /r'e/; }",
    "typeof /x'/; void /x'/; delete /x'/; new /x'/; x instanceof /x'/;",
    "for (const m of /x'/) {}",
    "do /x'/.exec(s); while (0);",
    "it.only('k', () => {});",
  ], [
    "switch (s) { case \"\": break; }",
    "if (a) x(); else \"\".test(s);",
    "throw \"\";",
    "function* g() { yield \"\"; }",
    "async function h() { await \"\"; return \"\"; }",
    "typeof \"\"; void \"\"; delete \"\"; new \"\"; x instanceof \"\";",
    "for (const m of \"\") {}",
    "do \"\".exec(s); while (0);",
    "it.only(\"\", () => {});",
  ]],
  ["js regex after punctuation and operators, character classes included", "tests/a.test.js", [
    "const re = /[/*]/; const neg = /^[^/*]+$/; const sl = /[/]/;",
    "f(/a'/, [/b\"/], !/c`/.test(s), x ? /d/ : /e/, a && /f/, a || /g/, a + /h/);",
    "x = { k: /i'/ }; y = a == /j'/; z = a < /k'/;",
  ], [
    "const re = \"\"; const neg = \"\"; const sl = \"\";",
    "f(\"\", [\"\"], !\"\".test(s), x ? \"\" : \"\", a && \"\", a || \"\", a + \"\");",
    "x = { k: \"\" }; y = a == \"\"; z = a < \"\";",
  ]],
  ["js division after operands", "tests/a.test.js", [
    "const a = b / c / d;",
    "const e = f(x) / 2 / 3; const g = arr[0] / 2 / 1;",
    "i++ / 2 / 3; j-- / 4 / 5;",
    "const h = 'str'.length; const k = 'a' / 2 / 1; const t = `t` / 2 / 1;",
    "const n = 10 / 2 / 5; const m = this.x / 2 / 1; const o = obj.return / 2 / 1;",
    "const p = {} / 2 / 1;",
  ], [
    "const a = b / c / d;",
    "const e = f(x) / 2 / 3; const g = arr[0] / 2 / 1;",
    "i++ / 2 / 3; j-- / 4 / 5;",
    "const h = \"\".length; const k = \"\" / 2 / 1; const t = \"\" / 2 / 1;",
    "const n = 10 / 2 / 5; const m = this.x / 2 / 1; const o = obj.return / 2 / 1;",
    "const p = {} / 2 / 1;",
  ]],
  // A .ts file: in .tsx the same lines are JSX (see the jsx cases below).
  ["js a regex never spans a line: an unclosed one is re-read as division", "tests/Button.test.ts", [
    "render(<a>x</a>);",
    "render(<p>Don't save</p>);",
    "it.only('saves', () => {",
  ], [
    "render(<a>x</a>);",
    "render(<p>Don\"\"",
    "it.only(\"\", () => {",
  ]],
  ["js comments: shebang, line, block, multi-line block, and // inside a string", "tests/a.test.js", [
    "#!/usr/bin/env node it.only(",
    "a(); // it.only('x')",
    "b(\"//not a comment\"); /* it.skip() */ c();",
    "/*",
    " * expect(x).toBe(1)",
    " */ d();",
    "#x = 1;",
  ], [
    "",
    "a();",
    "b(\"\");  c();",
    "",
    "",
    " d();",
    "#x = 1;",
  ]],
  ["js template literal across lines with holes, nested templates and braces", "tests/a.test.js", [
    "const s = `a 'it.only(' ${x}",
    "${y} b ${`in${z}`} ${ {k: '}'}.k }",
    "c`; it.only('z');",
  ], [
    "const s = \"\"${x}",
    "${y}${\"\"${z}}${ {k: \"\"}.k }",
    "; it.only(\"\");",
  ]],
  ["js template hole spanning lines is code", "tests/a.test.js", [
    "const s = `<ul>${items.map((i) => {",
    "  it.only('x');",
    "  return `<li>${i}</li>`;",
    "})}</ul>`;",
  ], [
    "const s = \"\"${items.map((i) => {",
    "  it.only(\"\");",
    "  return \"\"${i};",
    "})};",
  ]],
  ["js a tagged template keeps its tag", "tests/a.test.js", [
    "test.each`",
    "  a | b",
    "  ${1} | ${2}",
    "`('adds $a', ({ a }) => {});",
  ], [
    "test.each\"\"",
    "",
    "${1}${2}",
    "(\"\", ({ a }) => {});",
  ]],

  // ---- JSX: text children are literals, not comments or templates; tags and
  // {} holes are code. In .js, .jsx, .mjs, .cjs, and .tsx files only.
  ["jsx text holding slash-star and a backtick (F13)", "tests/Help.test.tsx", [
    "const Help = () => <p>Matches src/*.js files</p>;",
    "const Kbd = () => <p>Press <kbd>`</kbd> to open the console</p>;",
    "it.only('x', () => {});",
  ], [
    "const Help = () => <p>\"\"</p>;",
    "const Kbd = () => <p>\"\" <kbd>\"\"</kbd> \"\"</p>;",
    "it.only(\"\", () => {});",
  ]],
  ["jsx text across lines, holes, attributes, fragments, and self-closing tags", "tests/a.test.jsx", [
    "render(",
    "  <div className=\"a /* b\" data-x='it.only(' onClick={() => go(a > b)}>",
    "    Use **/*.js, don't",
    "    {items.map((i) => <li key={i}>{i} `x</li>)}",
    "    <>it.only('frag')</>",
    "    <Foo.Bar {...props} />{/* skip it */}",
    "    <img src=\"C:\\\" /* it.only('c') */ alt='x' />",
    "  </div>",
    ");",
    "it.only('y');",
  ], [
    "render(",
    "  <div className=\"\" data-x=\"\" onClick={() => go(a > b)}>",
    "    \"\"",
    "    {items.map((i) => <li key={i}>{i} \"\"</li>)}",
    "    <>\"\"</>",
    "    <Foo.Bar {...props} />{}",
    "    <img src=\"\"  alt=\"\" />",
    "  </div>",
    ");",
    "it.only(\"\");",
  ]],
  ["jsx after return, ternaries, and logical operators; comparisons stay code", "tests/a.test.js", [
    "function C() { return ok ? <A>a/*</A> : <B>`</B>; }",
    "const d = show && <p>x/*</p>;",
    "if (a < b) it.only('z');",
    "for (let i = 0; i <n; i++) x();",
    "if (x <y >z) it.only('q');",
  ], [
    "function C() { return ok ? <A>\"\"</A> : <B>\"\"</B>; }",
    "const d = show && <p>\"\"</p>;",
    "if (a < b) it.only(\"\");",
    "for (let i = 0; i <n; i++) x();",
    "if (x <y >z) it.only(\"\");",
  ]],
  ["tsx generic arrows are code, not tags", "tests/a.test.tsx", [
    "const id = <T,>(x: T) => x;",
    "const k = <T extends object>(x: T) => x; // a /* b",
    "const c = <const T,>(x: T) => x; // `",
    "it.only('t');",
  ], [
    "const id = <T,>(x: T) => x;",
    "const k = <T extends object>(x: T) => x;",
    "const c = <const T,>(x: T) => x;",
    "it.only(\"\");",
  ]],
  ["ts type assertions are not JSX", "tests/a.test.ts", [
    "const x = <any>y; // `",
    "it.only('t');",
  ], [
    "const x = <any>y;",
    "it.only(\"\");",
  ]],

  // ---- line-bounded quotes: a stray quote poisons one line at most.
  ["js an unterminated quote ends at the line end", "tests/a.test.js", ["x = \"abc", "it.only('y');"], ["x = \"\"", "it.only(\"\");"]],
  ["python an unterminated quote ends at the line end", "tests/test_a.py", ["x = 'abc", "@pytest.mark.skip"], ["x = \"\"", "@pytest.mark.skip"]],
  ["ruby an unterminated quote ends at the line end", "spec/a_spec.rb", ["x = 'abc", "skip \"flaky\""], ["x = \"\"", "skip \"\""]],
  ["php an unterminated quote ends at the line end", "tests/ATest.php", ["$x = 'abc", "$this->markTestSkipped();"], ["$x = \"\"", "$this->markTestSkipped();"]],
  ["go an unterminated quote ends at the line end", "a_test.go", ["x := \"abc", "t.Skip()"], ["x := \"\"", "t.Skip()"]],
  ["java an unterminated quote ends at the line end", "src/test/ATest.java", ["String x = \"abc", "@Disabled"], ["String x = \"\"", "@Disabled"]],
  ["csharp an unterminated quote ends at the line end", "tests/ATest.cs", ["var x = \"abc", "[Fact(Skip = \"no\")]"], ["var x = \"\"", "[Fact(Skip = \"\")]"]],
  ["rust a multi-line plain string is read line by line", "src/lib.rs", ["let s = \"don't", "#[ignore]"], ["let s = \"\"", "#[ignore]"]],

  // ---- Rust: lifetimes, labels, chars, raw strings, nested comments.
  ["rust lifetimes and labels are code, chars are literals", "src/lib.rs", [
    "fn parse<'a>(s: &'a str) -> Tok<'a> {",
    "const NOTE: &'static str = \"don't\";",
    "'outer: loop { break 'outer; }",
    "let c = '\"'; let q = '\\''; let e = '\\u{1F600}'; let b = b'x'; let u = '\u00e9';",
    "#[test]",
    "#[ignore]",
    "fn adds() { assert_eq!(add(1, 2), 3); }",
    "const OTHER: &str = \"x\";",
  ], [
    "fn parse<'a>(s: &'a str) -> Tok<'a> {",
    "const NOTE: &'static str = \"\";",
    "'outer: loop { break 'outer; }",
    "let c = \"\"; let q = \"\"; let e = \"\"; let b = \"\"; let u = \"\";",
    "#[test]",
    "#[ignore]",
    "fn adds() { assert_eq!(add(1, 2), 3); }",
    "const OTHER: &str = \"\";",
  ]],
  ["rust raw strings span lines and hold quotes", "src/lib.rs", [
    "let s = r#\"he said \"hi\"",
    "#[ignore]",
    "\"#; let t = br\"x\"; let r#type = 1;",
    "#[ignore]",
  ], [
    "let s = \"\"",
    "",
    "; let t = \"\"; let r#type = 1;",
    "#[ignore]",
  ]],
  ["rust block comments nest", "src/lib.rs", [
    "/* outer /* inner */ #[ignore] */ fn a() {}",
    "/* a",
    "/* b */",
    "#[ignore] */ #[test]",
  ], [
    " fn a() {}",
    "",
    "",
    " #[test]",
  ]],
  ["js block comments do not nest", "tests/a.test.js", ["/* a /* b */ x */ y"], [" x */ y"]],

  // ---- JVM, .NET, Swift, C.
  ["java text block holds quotes and apostrophes", "src/test/ATest.java", [
    "String s = \"\"\"",
    "    he said \"it's\" @Disabled",
    "    \"\"\";",
    "@Disabled",
    "char c = '\"';",
  ], [
    "String s = \"\"",
    "",
    ";",
    "@Disabled",
    "char c = \"\";",
  ]],
  ["kotlin raw strings close on the last quote of a run, comments nest", "src/test/ATest.kt", [
    "val s = \"\"\"a \"b\" \\\"\"\"\"",
    "/* a /* b */ c */ @Test fun x() {}",
    "val c = '\"'",
  ], [
    "val s = \"\"",
    " @Test fun x() {}",
    "val c = \"\"",
  ]],
  ["scala symbols are code, comments nest, triple quotes span lines", "src/test/ASpec.scala", [
    "val k = 'sym; val s = s\"\"\"it's",
    "ignore\"\"\"",
    "/* a /* b */ c */ it(\"x\") {}",
  ], [
    "val k = 'sym; val s = s\"\"",
    "",
    " it(\"\") {}",
  ]],
  ["groovy triple quotes and slashy strings", "src/test/ASpec.groovy", [
    "def s = '''it's",
    "@Ignore'''",
    "def p = /a\\/*b'/",
    "@Ignore",
  ], [
    "def s = \"\"",
    "",
    "def p = \"\"",
    "@Ignore",
  ]],
  ["csharp verbatim and raw strings span lines, directives are code", "tests/ATest.cs", [
    "var a = @\"c:\\dir\\",
    "\"\"quoted\"\" line\";",
    "var b = \"\"\"",
    "  raw \"x\" \"\"",
    "  \"\"\";",
    "var c = $$\"\"\"{{x}}\"\"\"; var e = $\"a{b}\"; var f = \"\";",
    "#if false",
    "var d = 'x';",
  ], [
    "var a = \"\"",
    ";",
    "var b = \"\"",
    "",
    ";",
    "var c = \"\"; var e = \"\"; var f = \"\";",
    "#if false",
    "var d = \"\";",
  ]],
  ["swift multi-line and raw strings, nested comments, no single-quote strings", "Tests/ATests.swift", [
    "let s = \"\"\"",
    "  \"quoted\" it's",
    "  \"\"\"",
    "let r = #\"a \"b\" c\"#",
    "let m = #\"\"\"",
    "x \"\"\" y",
    "\"\"\"#",
    "/* a /* b */ c */ func testX() {}",
    "#if DEBUG",
  ], [
    "let s = \"\"",
    "",
    "",
    "let r = \"\"",
    "let m = \"\"",
    "",
    "",
    " func testX() {}",
    "#if DEBUG",
  ]],
  ["c chars and comments", "tests/a_test.c", ["char c = '\"'; /* x */ int y = 1; // z", "int d = 1'000;"], ["char c = \"\";  int y = 1;", "int d = 1'000;"]],
  ["cpp raw strings span lines", "tests/a_test.cpp", ["auto s = R\"x(a \")\" b", "TEST(A, B)", ")x\"; TEST(C, D)"], ["auto s = \"\"", "", "; TEST(C, D)"]],

  // ---- Go: raw strings and runes.
  ["go raw strings span lines, runes are literals", "pkg/a_test.go", [
    "func TestA(t *testing.T) { s := `raw",
    "t.Skip()",
    "`; r := '\"'; q := '\\''",
    "}",
  ], [
    "func TestA(t *testing.T) { s := \"\"",
    "",
    "; r := \"\"; q := \"\"",
    "}",
  ]],

  // ---- PHP: attributes, comments, heredoc and nowdoc.
  ["php #[ is an attribute, # a comment, heredoc and nowdoc span lines", "tests/ATest.php", [
    "#[Test]",
    "# a comment it.only",
    "public function testA(): void {",
    "    $s = <<<EOT",
    "    Don't",
    "    EOT;",
    "    $n = <<<'NOW'",
    "    it's",
    "    NOW;",
    "    $q = <<<\"QQ\"",
    "    QQ . 'x';",
    "    $this->markTestSkipped();",
    "}",
  ], [
    "#[Test]",
    "",
    "public function testA(): void {",
    "    $s = \"\"",
    "",
    ";",
    "    $n = \"\"",
    "",
    ";",
    "    $q = \"\"",
    " . \"\";",
    "    $this->markTestSkipped();",
    "}",
  ]],
  ["php a heredoc terminator must not be a longer word", "tests/ATest.php", [
    "$s = <<<EOT",
    "EOTX it's",
    "EOT;",
    "$this->markTestIncomplete();",
  ], [
    "$s = \"\"",
    "",
    ";",
    "$this->markTestIncomplete();",
  ]],

  // ---- Python: triple quotes with prefixes, comments.
  ["python triple quotes with prefixes span lines", "tests/test_a.py", [
    "def test_a():",
    "    \"\"\"Don't @pytest.mark.skip here",
    "    it's fine\"\"\"",
    "    s = r'\\d'  # pytest.skip()",
    "    t = f'''x",
    "{y}'''",
    "    u = rb\"\"\"a\"\"\"; v = \"#not\"",
    "    pytest.skip()",
  ], [
    "def test_a():",
    "    \"\"",
    "",
    "    s = \"\"",
    "    t = \"\"",
    "",
    "    u = \"\"; v = \"\"",
    "    pytest.skip()",
  ]],

  // ---- Ruby: regexes, heredocs, %-literals, ?x, =begin.
  ["ruby regex holding an apostrophe (critique poison)", "spec/a_spec.rb", [
    "it \"parses quotes\" do",
    "  expect(parse(\"x\")).to match(/'/)",
    "  skip \"flaky\"",
    "  expect(parse(\"y\")).to eq(\"it's\")",
    "end",
  ], [
    "it \"\" do",
    "  expect(parse(\"\")).to match(\"\")",
    "  skip \"\"",
    "  expect(parse(\"\")).to eq(\"\")",
    "end",
  ]],
  ["ruby regex after keywords and a misread one stays on its line", "spec/a_spec.rb", [
    "case s when /can't/ then 1 end",
    "expect(msg).to match /can't/",
    "xit \"x\" do",
  ], [
    "case s when \"\" then 1 end",
    "expect(msg).to match /can\"\"",
    "xit \"\" do",
  ]],
  ["ruby squiggly heredoc holding an apostrophe (critique poison)", "spec/a_spec.rb", [
    "let(:body) { <<~TXT }",
    "  Don't panic",
    "TXT",
    "skip \"flaky\"",
  ], [
    "let(:body) { \"\" }",
    "",
    "",
    "skip \"\"",
  ]],
  ["ruby heredocs: two on a line, dash, bare, quoted, with a method call", "spec/a_spec.rb", [
    "foo(<<~A, <<-'B')",
    "  a's",
    "  A",
    "  b's",
    "  B",
    "x = <<EOS",
    "it's",
    "  EOS",
    "EOS",
    "sql = <<~SQL.strip",
    "  it's",
    "SQL",
    "arr << item; class << self; end",
    "xit \"x\" do",
  ], [
    "foo(\"\", \"\")",
    "",
    "",
    "",
    "",
    "x = \"\"",
    "",
    "",
    "",
    "sql = \"\".strip",
    "",
    "",
    "arr << item; class << self; end",
    "xit \"\" do",
  ]],
  ["ruby %-literals and ?x are line-local", "spec/a_spec.rb", [
    "x = %w[don't stop]; r = %r{it's}i; q = %q(it's (nested))",
    "c = ?'; d = a ? 'b' : 'c'; e = a % b",
    "skip",
  ], [
    "x = \"\"; r = \"\"; q = \"\"",
    "c = \"\"; d = a ? \"\" : \"\"; e = a % b",
    "skip",
  ]],
  ["ruby =begin block comments", "spec/a_spec.rb", ["=begin", "skip", "=end", "skip # done"], ["", "", "", "skip"]],

  // ---- the rest of the hash family.
  ["elixir heredocs, sigils, and comments", "test/a_test.exs", [
    "@moduledoc \"\"\"",
    "it's @tag :skip",
    "\"\"\"",
    "x = ~r/'/; c = ?'",
    "# @tag :skip",
    "@tag :skip",
  ], [
    "@moduledoc \"\"",
    "",
    "",
    "x = \"\"; c = \"\"",
    "",
    "@tag :skip",
  ]],
  ["coffee block comments and block strings", "test/a.test.coffee", [
    "###",
    "it.only 'x'",
    "###",
    "s = \"\"\"",
    "it's",
    "\"\"\"",
    "it.only 'y' # c",
  ], [
    "",
    "",
    "",
    "s = \"\"",
    "",
    "",
    "it.only \"\"",
  ]],
  ["shell # starts a comment only at a word start", "test/a.sh", ["echo $# a#b ${#x} # real", "echo 'it\\'s"], ["echo $# a#b ${#x}", "echo \"\"s"]],

  // ---- unlisted extensions: today's per-line blanking.
  ["fallback languages blank each line on its own", "test/a_test.dart", [
    "test('it''s', () {",
    "  x = '''",
    "  skip: true",
    "  '''",
  ], [
    "test(\"\"\"\", () {",
    "  x = \"\"'",
    "  skip: true",
    "  \"\"'",
  ]],
];

for (const [name, path, lines, expected] of CODE_CASES) {
  test("code: " + name, () => {
    const result = scan(lines.join("\n"), path);
    assert.equal(result.open, null, "the scan ended inside " + JSON.stringify(result.open));
    assert.deepEqual(result.lines.map((line) => line.code), expected);
  });
}

// EOF inside a multi-line construct: the image is not scanned. Each case gives
// the construct's name and the line it opened on.
const OPEN_CASES = [
  ["js template", "tests/a.test.js", ["x();", "const s = `a", "it.only('x')"], "template literal", 2],
  ["js template hole", "tests/a.test.js", ["const s = `a ${b(", "it.only('x')"], "template literal", 1],
  ["js block comment", "tests/a.test.js", ["/* a", "it.only('x')"], "block comment", 1],
  ["jsx element", "tests/a.test.jsx", ["x();", "const a = <div>", "it.only('x')"], "JSX element", 2],
  ["jsx hole", "tests/a.test.tsx", ["const a = <div>{f(", "it.only('x')"], "JSX element", 1],
  ["rust nested block comment", "src/lib.rs", ["/* a /* b */", "#[ignore]"], "block comment", 1],
  ["rust raw string", "src/lib.rs", ["let s = r##\"a\"#", "#[ignore]"], "raw string", 1],
  ["go raw string", "a_test.go", ["s := `a", "t.Skip()"], "raw string", 1],
  ["python triple quotes", "tests/test_a.py", ["x = 1", "y = \"\"\"abc"], "triple-quoted string", 2],
  ["kotlin raw string", "src/test/ATest.kt", ["val s = \"\"\"a"], "triple-quoted string", 1],
  ["csharp verbatim", "tests/ATest.cs", ["var a = @\"x"], "verbatim string", 1],
  ["csharp raw", "tests/ATest.cs", ["var a = \"\"\"\"", "x"], "raw string", 1],
  ["swift multi-line", "Tests/A.swift", ["let s = \"\"\"", "x"], "triple-quoted string", 1],
  ["php heredoc", "tests/ATest.php", ["$s = <<<EOT", "it's"], "heredoc", 1],
  ["php nowdoc", "tests/ATest.php", ["$s = <<<'EOT'", "it's"], "heredoc", 1],
  ["ruby heredoc", "spec/a_spec.rb", ["x = 1", "y = <<EOS", "  EOS"], "heredoc", 2],
  ["ruby heredoc opened on the last line", "spec/a_spec.rb", ["y = <<~EOS"], "heredoc", 1],
  ["ruby =begin", "spec/a_spec.rb", ["=begin", "skip"], "=begin comment", 1],
  ["coffee block comment", "test/a.test.coffee", ["###", "it.only 'x'"], "block comment", 1],
  ["elixir heredoc", "test/a_test.exs", ["@doc \"\"\"", "x"], "triple-quoted string", 1],
];

for (const [name, path, lines, construct, line] of OPEN_CASES) {
  test("eof: " + name + " is not scanned", () => {
    assert.deepEqual(scan(lines.join("\n"), path).open, { construct, line });
  });
}

test("eof: a closed construct and a fallback language leave nothing open", () => {
  assert.equal(scan("const s = `a\nb`;\n", "a.test.js").open, null);
  assert.equal(scan("x = '''\n", "a_test.dart").open, null);
});

// ------------------------------------------------------------- line fields

test("lines: strings in order, comment text, first code column, block opener", () => {
  const { lines } = scan([
    "  it('a', \"b\"); // c",
    "  /* d",
    "   * e */ f(`g`)",
    "",
    "    ",
  ].join("\n"), "tests/a.test.js");
  assert.deepEqual(lines.map((l) => [l.strings, l.comment, l.column, l.block]), [
    [["a", "b"], "c", 2, 0],
    [[], "d", -1, 2],
    [["g"], "* e", 10, 2],
    [[], "", -1, 0],
    [[], "", -1, 0],
  ]);
});

test("lines: a multi-line literal's value sits on the line that opened it", () => {
  const { lines } = scan("x = \"\"\"a\nb\"\"\"\n", "tests/test_a.py");
  assert.deepEqual(lines.map((l) => l.strings), [["a\nb"], []]);
  const js = scan("t(`a ${b} c\nd`, 'e')", "a.test.js").lines;
  assert.deepEqual(js.map((l) => l.strings), [["a ${b} c\nd"], ["e"]]);
});

test("lines: CRLF endings and a final newline", () => {
  const { lines, raw } = scan("a();\r\nb();\r\n", "a.test.js");
  assert.deepEqual(raw, ["a();", "b();"]);
  assert.deepEqual(lines.map((l) => l.code), ["a();", "b();"]);
  assert.deepEqual(scan("", "a.test.js").lines, []);
});

test("lines: a marker in a string or comment is not code", () => {
  const { lines } = scan("x('it.only(1)'); // it.skip(2)\n/* this.skip() */", "a.test.js");
  assert.ok(lines.every((l) => !/only|skip/.test(l.code)));
});

// ------------------------------------------------------------- languages

test("languages: families by extension", () => {
  const family = (path) => scan("", path).family;
  for (const path of ["a.js", "a.tsx", "a.mjs", "a.vue", "a.go", "a.rs", "A.java", "A.kt", "A.groovy", "A.scala", "A.cs", "A.swift", "A.php", "a.c", "a.hpp"]) {
    assert.equal(family(path), "slash", path);
  }
  for (const path of ["a.py", "a.rb", "a.sh", "a.coffee", "a.ex", "a.exs"]) assert.equal(family(path), "hash", path);
  for (const path of ["a.dart", "A.fs", "A.vb", "a.lua", "a.ps1", "Makefile"]) assert.equal(family(path), "line", path);
  assert.equal(languageOf("dir.v2/a.test.TS"), "js");
  assert.equal(languageOf("README"), null);
  // Formatter fixes, stage 3: the other source extensions of covered languages.
  for (const path of ["a.cxx", "a.hh", "a.hxx", "a.cu", "a.cuh"]) assert.equal(languageOf(path), "c", path);
  assert.equal(languageOf("test_a.pyx"), "python");
  assert.equal(languageOf("a_test.zsh"), "shell");
});

// ------------------------------------------------------------- go build constraints

test("go: a build constraint before the package clause of a _test.go file is kept", () => {
  const { lines } = scan(["//go:build ignore", "// +build ignore", "", "// Package m.", "package m", "", "//go:build ignore", "func TestA(t *testing.T) {}"].join("\n"), "pkg/m_test.go");
  assert.deepEqual(lines.map((l) => l.constraint || null), ["//go:build ignore", "// +build ignore", null, null, null, null, null, null]);
  assert.equal(lines[0].code, "");
});

test("go: no constraint in a non-test file, after code, or inside a block comment", () => {
  assert.ok(scan("//go:build ignore\npackage m", "pkg/m.go").lines.every((l) => !l.constraint));
  assert.ok(scan("/*\n//go:build ignore\n*/\npackage m", "pkg/m_test.go").lines.every((l) => !l.constraint));
  assert.ok(scan("//go:build ignore\npackage m", "pkg/m_test.rs").lines.every((l) => !l.constraint));
});

// ------------------------------------------------------------- poisoned quotes

// One case per family: a quote that does not open a string (or opens one that
// must end at the line end) sits above a marker, which must stay code.
const POISON = [
  ["js jsx text", "tests/B.test.jsx", "render(<p>Don't</p>);", "it.only('x', f);", /it\.only/],
  ["js regex quote", "tests/a.test.js", "const q = /'/;", "it.only('x', f);", /it\.only/],
  ["go raw string apostrophe", "a_test.go", "s := `don't`", "t.Skip()", /t\.Skip/],
  ["rust lifetime", "src/lib.rs", "const NOTE: &'static str = \"don't\";", "#[ignore]", /#\[ignore\]/],
  ["java quote in a text block", "src/test/ATest.java", "String s = \"\"\"\nsay \"hi\n\"\"\";", "@Disabled", /@Disabled/],
  ["kotlin nested comment", "src/test/ATest.kt", "/* a /* b */ it's */", "@Disabled", /@Disabled/],
  ["scala symbol", "src/test/ASpec.scala", "val k = 'sym", "ignore(\"x\") {}", /ignore/],
  ["csharp verbatim quote", "tests/ATest.cs", "var p = @\"C:\\\";", "[Fact(Skip = \"x\")]", /Skip/],
  ["swift raw string quote", "Tests/A.swift", "let r = #\"say \"hi\"#", "func testX() { throw XCTSkip() }", /XCTSkip/],
  ["php nowdoc apostrophe", "tests/ATest.php", "$s = <<<'E'\nit's\nE;", "$this->markTestSkipped();", /markTestSkipped/],
  ["c digit separator", "tests/a_test.cpp", "int d = 1'000;", "GTEST_SKIP();", /GTEST_SKIP/],
  ["python quote in a docstring", "tests/test_a.py", "\"\"\"say \"hi\"\"\"", "@pytest.mark.skip", /pytest\.mark\.skip/],
  ["ruby regex quote", "spec/a_spec.rb", "x =~ /'/", "skip \"flaky\"", /skip/],
  ["ruby heredoc apostrophe", "spec/a_spec.rb", "x = <<~T\nit's\nT", "xit \"x\" do", /xit/],
  ["elixir char", "test/a_test.exs", "c = ?'", "@tag :skip", /@tag :skip/],
  ["coffee block string", "test/a.test.coffee", "s = '''\nit's\n'''", "it.only 'x', f", /it\.only/],
  ["shell escaped apostrophe", "test/a.sh", "echo it\\'s", "skip \"x\"", /skip/],
];

for (const [name, path, poison, marker, shape] of POISON) {
  test("poison: " + name, () => {
    const result = scan(poison + "\n" + marker, path);
    assert.equal(result.open, null);
    assert.match(result.lines[result.lines.length - 1].code, shape);
  });
}

// ------------------------------------------------------------- desync floor

// A stand-in for today's line-local marker matcher: blank strings on the line,
// then look for a marker shape.
const MARKER = /(?:^|[;{}:)]|=>)\s*@?(?:(?:it|test|describe)\.(?:only|skip)\b|pytest\.mark\.skip\b)|#\[ignore\]|^\s*\/\/go:build\s+ignore\b/;
const match = (text) => MARKER.test(blankLine(text));
const floor = (pre, post, path = "tests/a.test.js") => desyncFloor(pre === null ? null : scan(pre, path), scan(post, path), match);

test("blankLine: today's per-line blanking", () => {
  assert.equal(blankLine("it('a', \"b\", `c`)"), "it(\"\", \"\", \"\")");
  assert.equal(blankLine("x('it\\'s') // it.only("), "x(\"\") // it.only(");
  assert.equal(blankLine("Don't"), "Don't");
});

test("floor: a marker added inside a multi-line string warns", () => {
  const pre = "it('x', () => {});\n";
  const post = "const s = `\nit.only('x', () => {});\n`;\nit('x', () => {});\n";
  assert.deepEqual(floor(pre, post), [{ line: 2, text: "it.only('x', () => {});" }]);
});

test("floor: a marker added as code is not a desync", () => {
  assert.deepEqual(floor("it('x', f);\n", "it.only('x', f);\n"), []);
});

test("floor: hidden marker text present on both sides is not reported", () => {
  const pre = "const s = `\nit.only('x', f);\n`;\n";
  const post = "const s = `\nit.only('x', f);\n`;\nit('y', g);\n";
  assert.deepEqual(floor(pre, post), []);
});

test("floor: only the hidden lines the pre-image did not hold are reported", () => {
  const pre = "def f():\n    \"\"\"\n    @pytest.mark.skip\n    \"\"\"\n";
  const post = "def f():\n    \"\"\"\n    @pytest.mark.skip\n    @pytest.mark.skip(reason='x')\n    \"\"\"\n";
  assert.deepEqual(floor(pre, post, "tests/test_a.py"), [{ line: 4, text: "@pytest.mark.skip(reason='x')" }]);
});

test("floor: an added file is compared with an empty pre-image", () => {
  assert.deepEqual(floor(null, "/*\nit.skip('x', f);\n*/\n"), [{ line: 2, text: "it.skip('x', f);" }]);
});

test("floor: the rises are compared, not the totals", () => {
  // A hidden marker and a real one appear: local rise 2, tokenized rise 1.
  assert.deepEqual(floor("x();\n", "/*\nit.only('a', f);\n*/\nit.only('b', f);\n"), [{ line: 2, text: "it.only('a', f);" }]);
  // A marker moved from code into a block comment: local rise 0, tokenized
  // rise -1. The spec's floor reports it; it is a warning, not an error.
  assert.deepEqual(floor("it.only('b', f);\n", "/*\nit.only('b', f);\n*/\n"), [{ line: 2, text: "it.only('b', f);" }]);
  // Hidden text moved, real marker unchanged: both rises are 0.
  assert.deepEqual(floor("/*\nit.only('a');\n*/\nit.skip('b', f);\n", "it.skip('b', f);\n/*\nit.only('a');\n*/\n"), []);
  // Hidden text edited while a real marker is added: both rises are 1, so the
  // edited hidden line is not reported although the pre-image lacks its text.
  assert.deepEqual(floor("/*\nit.only('a');\n*/\n", "/*\nit.only('c');\n*/\nit.only('d');\n"), []);
  // A marker after a same-line comment opener is not counted by the
  // line-local matcher either, so it never reaches the floor.
  assert.deepEqual(floor("x();\n", "/* it.only('a', f) */\n"), []);
});

test("floor: a go build constraint counts as a tokenized marker", () => {
  const pre = "package m\n";
  const post = "//go:build ignore\n\npackage m\n";
  assert.deepEqual(floor(pre, post, "pkg/m_test.go"), []);
  assert.deepEqual(floor(pre, post, "pkg/m.go"), [{ line: 1, text: "//go:build ignore" }]);
});

test("floor: fallback languages never desync", () => {
  assert.deepEqual(floor("x\n", "a = '''\nit.only('x')\n'''\n", "test/a_test.dart"), []);
});

// ------------------------------------------------------------- speed

test("speed: a 4 MiB image scans well under a second", () => {
  const block = "it('adds `a` and \"b\"', () => {\n  expect(add(1, 2)).toBe(3); // ok\n  const r = /a\\/b/;\n});\n";
  const text = block.repeat(Math.ceil((4 * 1024 * 1024) / block.length));
  const started = Date.now();
  const result = scan(text, "tests/big.test.js");
  const elapsed = Date.now() - started;
  assert.equal(result.open, null);
  assert.ok(elapsed < 1500, "took " + elapsed + " ms");
});

// Lines built so that every opener rescans to the line end: each must stay
// linear, or a crafted test file stalls the check until its timeout.
const PATHOLOGICAL = [
  ["js unclosed regex classes", "a.test.js", "x = " + "/[".repeat(400000)],
  ["ruby unclosed %-literals", "a_spec.rb", "x = " + "%(".repeat(400000)],
  ["elixir unclosed sigils", "a_test.exs", "x = " + "~r(".repeat(300000)],
  ["groovy unclosed slashy strings", "ASpec.groovy", "x = " + "/[".repeat(400000)],
  ["js nested template holes on one line", "a.test.js", "x = " + "`${".repeat(200000) + "}`".repeat(200000)],
  ["js nested template holes across lines", "a.test.js", "x = " + "`${\n".repeat(100000) + "}`\n".repeat(100000)],
  ["jsx nested tags and holes", "a.test.tsx", "x = " + "<a b={".repeat(100000) + "<i>/* `</i>" + "}/>".repeat(100000)],
  ["jsx text with many child-tag lookalikes", "a.test.jsx", "x = <p>" + "a <b ".repeat(200000) + "</p>"],
];
for (const [name, path, text] of PATHOLOGICAL) {
  test("speed: " + name + " stay linear", () => {
    const started = Date.now();
    scan(text, path);
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 1500, "took " + elapsed + " ms");
  });
}

test("fuzz: no input throws, loses lines, or leaves a bad column", () => {
  let seed = 12345;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pieces = ["'", "\"", "`", "\"\"\"", "'''", "/", "/*", "*/", "//", "#", "#[", "${", "}", "{", "\\", "\n", "<<~E", "<<<E", "E",
    "%w(", "?x", "r#\"", "\"#", "@\"", "$\"", "~r/", "=begin", "=end", "###", "it.only(", " ", "a", "1", "(", ")", "[", "]", "\u00e9", "\ud83d\ude00",
    "<", "<p>", "</p>", "/>", ">", "<>", "</>", "=", "return "];
  const paths = ["a.test.js", "a.test.tsx", "a.jsx", "a.go", "a.rs", "A.java", "A.kt", "A.groovy", "A.scala", "A.cs", "A.swift", "A.php", "a.cpp", "a.py", "a.rb", "a.sh", "a.coffee", "a.exs", "a.dart"];
  for (let k = 0; k < 600; k++) {
    let text = "";
    const length = 1 + Math.floor(random() * 60);
    for (let j = 0; j < length; j++) text += pieces[Math.floor(random() * pieces.length)];
    const path = paths[k % paths.length];
    const result = scan(text, path);
    assert.equal(result.lines.length, result.raw.length, path + " " + JSON.stringify(text));
    for (const line of result.lines) {
      assert.ok(line.column === -1 || (line.column >= 0 && line.code.length > 0), path + " " + JSON.stringify(text));
      assert.ok(typeof line.code === "string" && Array.isArray(line.strings), path + " " + JSON.stringify(text));
    }
  }
});

// ------------------------------------------------------------- runner

const selected = tests.filter((t) => t.name.includes(filter));
const failures = [];
for (const t of selected) {
  try { t.fn(); } catch (error) { failures.push(t.name + "\n    " + String(error && error.stack || error).split("\n").slice(0, 8).join("\n    ")); }
}
for (const failure of failures) console.log("FAIL " + failure);
console.log((selected.length - failures.length) + "/" + selected.length + " passed");
process.exitCode = failures.length ? 1 : 0;
