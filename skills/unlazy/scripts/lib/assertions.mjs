// assertions.mjs : the assertion vocabulary of test-integrity.mjs.
// Dependency-free.
//
// assertionFacts(scanned) reads one tokenized image (lib/scan.mjs) and gives
// what the assertion rules compare: the live assertion keys (a multiset) and
// their total; every assertion key in comment text, or in a string that stands
// alone as a statement, with the line it sits on and the line its block opens
// on; and the lines holding a tautological assertion.
//
// An assertion key is the assertion's text from its shape to the end of its
// statement, whitespace squeezed, strings blanked as the tokenizer leaves
// them, so a commented copy and a live one compare alike. Most shapes lead
// their statement (assert, expect(, Assert.Equal(); a shape that follows its
// subject (x.Should().Be(1), x shouldBe 1, _(x).must_equal 1) keys from the
// start of its statement. Each language has the shared shapes and its own:
// `require.Equal(` is an assertion in Go and a module call in JS.

import { blankLine } from "./scan.mjs";

const count = (map, key, by = 1) => map.set(key, (map.get(key) || 0) + by);

// A shape starts where no identifier or `$` goes on before it.
const LEAD = String.raw`(?<![\w$])`;
// The shapes of every language: assert calls and statements, expect(, .NET and
// JUnit Assert.*, Rust's assert macros, and Go's t.Error and t.Fatal.
const COMMON = [
  String.raw`assert(?:_\w+)?!\s*\(`, String.raw`assert\w*\s*\(`, String.raw`assert\.\w+\s*\(`, String.raw`Assert\.\w+\s*[<(]`,
  String.raw`assert\s+(?![=:(])\S`, String.raw`expect\s*\(`, String.raw`t\.(?:Error|Errorf|Fatal|Fatalf)\s*\(`,
];
// Minitest and ExUnit assertions without parentheses (`assert_equal 5, x`,
// `refute_nil x`), and refute.
const MINITEST = [
  String.raw`(?:assert|refute)_\w+\s+(?![=,.)\]}])\S`, String.raw`refute\w*\s*\(`, String.raw`refute\s+(?![=:(,.)\]}])\S`,
];
const KOTEST = [LEAD + String.raw`should[A-Z]\w*`];
// Each language's own shapes: `lead` shapes start their key, `post` shapes
// key from the start of their statement.
const SHAPES = {
  // minitest/spec's must_ and wont_ matchers, RSpec's one-liner subject.
  ruby: { lead: [...MINITEST, String.raw`is_expected\s*\.`], post: [String.raw`\.(?:must|wont)_\w+`] },
  elixir: { lead: MINITEST },
  // testify's require package and suite accessors, Gomega.
  go: { lead: [String.raw`(?:require|Require\(\)|Assert\(\))\.\w+\s*\(`, String.raw`(?:Expect|Eventually|Consistently|Omega|\u03a9)\s*\(`] },
  // MSTest and NUnit assert classes, Shouldly's Should.Throw, FluentAssertions'
  // .Should(), Shouldly's .ShouldBe(.
  csharp: {
    lead: [String.raw`\w+Assert\.\w+\s*[<(]`, String.raw`Should\.\w+\s*[<(]`],
    post: [String.raw`\.Should\s*\(\s*\)`, String.raw`\.Should[A-Z]\w*\s*[<(]`],
  },
  kotlin: { post: KOTEST },
  scala: { post: KOTEST },
  // XCTest, and Swift Testing's #require (its #expect is the common expect().
  swift: { lead: [String.raw`XCTAssert\w*\s*\(`, String.raw`XCTFail\s*\(`, String.raw`#require\s*\(`] },
};
const shapeCache = new Map();
function shapeOf(language) {
  let shape = shapeCache.get(language);
  if (!shape) {
    const own = SHAPES[language] || {};
    const post = own.post ? "|(?<post>" + own.post.join("|") + ")" : "";
    shape = new RegExp(LEAD + "(?:" + COMMON.concat(own.lead || []).join("|") + ")" + post, "g");
    shapeCache.set(language, shape);
  }
  return shape;
}

// Whitespace removed except one space between two word characters, so a
// formatter's re-spacing gives the same key.
export const squeeze = (text) => text.replace(/\s+/g, " ").trim().replace(/(?<=[^\w$]) | (?=[^\w$])/g, "");

// Where the statement holding text[at] ends: the `;` that ends it, or a
// bracket that closes one opened before it, or the end of the text.
function statementEnd(text, at) {
  let depth = 0;
  let end = at;
  for (; end < text.length; end++) {
    const c = text[end];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") { if (--depth < 0) break; }
    else if (c === ";" && depth === 0) break;
  }
  return end;
}
// Where the statement holding text[at] starts, looking back no further than
// floor: after a `;` or a bracket opened before it. -1 when the look reaches
// floor and floor is the end of an earlier key, whose statement this is.
function statementStart(text, at, floor, keyed) {
  let depth = 0;
  for (let i = at - 1; i >= floor; i--) {
    const c = text[i];
    if (c === ")" || c === "]" || c === "}") depth++;
    else if (c === "(" || c === "[" || c === "{") { if (--depth < 0) return i + 1; }
    else if (c === ";" && depth === 0) return i + 1;
  }
  return keyed ? -1 : floor;
}

// One key per assertion in a line of code or comment text: the shape up to
// the end of its statement ("it('a', () => { expect(a).toBe(1); });" gives
// "expect(a).toBe(1)"), a following shape from its statement's start. A
// following shape inside an earlier key (expect(x).must_equal 5) adds none.
// Strings arrive blanked to "", as the tokenizer leaves them.
export function assertionKeys(text, language = null) {
  const keys = [];
  const shape = shapeOf(language);
  shape.lastIndex = 0;
  let keyedTo = 0;
  let keyed = false;
  for (let match = shape.exec(text); match; match = shape.exec(text)) {
    let start = match.index;
    if (match.groups && match.groups.post !== undefined) {
      // Inside an earlier key the look back reaches its end at once: -1.
      start = statementStart(text, start, keyedTo, keyed);
      if (start < 0) continue;
    }
    const end = statementEnd(text, match.index);
    keys.push(squeeze(text.slice(start, end)));
    keyedTo = Math.max(keyedTo, end);
    keyed = true;
  }
  return keys;
}
// A template literal's holes follow its "" in tokenized code; a blanked
// comment shows the template as "" alone.
export const liveText = (code) => code.replace(/""(?:\$\{[^{}]*\})+/g, "\"\"");
// Comment text as an assertion would read: a doc comment's leading `*`
// removed, a trailing comment cut, strings blanked as the tokenizer does.
function commentText(comment) {
  const text = comment.replace(/^\*+\s*/, "").replace(/\s+(?:\/\/|#).*$/, (tail) => (/["'`]/.test(tail) ? tail : ""));
  return blankLine(text);
}

// Rule 9: tautological assertions, matched on an assertion key. A value
// compared with itself counts only as a literal: the same variable or call on
// both sides checks equality's reflexivity or a call's determinism, which is
// ordinary test work. Strings are blanked, so two string literals never match.
const LIT = String.raw`(-?\d+(?:\.\d+)?|true|false|True|False|TRUE|FALSE|null|nil|None|undefined)`;
const T = "(?:true|True|TRUE)";
const F = "(?:false|False|FALSE)";
// Arguments after the checked ones: a message, NUnit's Is.True.
const MORE = "(?:,.*)?";
const TAUTOLOGIES = [
  // A truth assertion on a literal true, a falsity assertion on false.
  String.raw`^(?:assertTrue|assert_true|assert!?|debug_assert!|XCTAssertTrue|XCTAssert|#require|Assert\.(?:True|IsTrue|That)|(?:assert|require)\.(?:True|ok|isTrue|isOk|true))\((?:t,)?${T}${MORE}\)$`,
  String.raw`^(?:assertFalse|assert_false|refute|XCTAssertFalse|Assert\.(?:False|IsFalse)|(?:assert|require)\.(?:False|isFalse|notOk|false))\((?:t,)?${F}${MORE}\)$`,
  // assert True, Ruby's assert true, refute false, and an assert statement
  // whose expression ends in `or True`.
  String.raw`^(?:assert ${T}|refute ${F})${MORE}$`,
  String.raw`^assert .*(?: or True|\|\|true)${MORE}$`,
  // expect(true) with a truthy matcher, expect(false) with a falsy one.
  String.raw`^expect\(${T}\)(?:\.|->)(?:toBeTruthy\(\)|toBeTrue\(\)|toBeDefined\(\)|to\.be\.(?:true|ok)|to be_truthy|to be_true|to\(beTrue\(\)\)|to\(beTruthy\(\)\))$`,
  String.raw`^expect\(${F}\)(?:\.|->)(?:toBeFalsy\(\)|toBeFalse\(\)|to\.be\.false|to be_falsey|to be_false|to\(beFalse\(\)\)|to\(beFalsy\(\)\))$`,
  // A literal compared with itself: expect(1).toBe(1), expect(1).to eq 1,
  // assertEquals(1, 1), assert.Equal(t, 1, 1), assert_equal 1, 1,
  // assert 1 == 1, 1 shouldBe 1, 1.Should().Be(1), _(1).must_equal 1.
  String.raw`^expect\(${LIT}\)(?:\.|->)(?:toBe|toEqual|toStrictEqual|to\.equal|to\.eql|to\.deep\.equal|to\.be)\(\1\)$`,
  String.raw`^expect\(${LIT}\)\.to (?:eq|eql|equal|be)(?:\(\1\)| \1)$`,
  String.raw`^expect\(${LIT}\)\.to\((?:equal|be)\(\1\)\)$`,
  String.raw`^(?:assertEquals?|assertSame|assertIdentical|assertEqual|assert_equal|assert_same|assert_eq!|XCTAssertEqual|XCTAssertIdentical|Assert\.(?:Equal|AreEqual|Same|AreSame|StrictEqual)|(?:assert|require)\.(?:Equal|EqualValues|Exactly|equal|strictEqual|deepEqual|deepStrictEqual))\((?:t,)?${LIT},\1${MORE}\)$`,
  String.raw`^(?:assert_equal|assert_same) ${LIT},\1${MORE}$`,
  String.raw`^assert \(?${LIT}==\1\)?${MORE}$`,
  String.raw`^${LIT}(?: shouldBe \1|\.shouldBe\(\1\)|\.Should\(\)\.Be\(\1\)|\.ShouldBe\(\1\))$`,
  String.raw`^${T}(?:\.shouldBeTrue\(\)|\.Should\(\)\.BeTrue\(\)|\.ShouldBeTrue\(\))$`,
  String.raw`^${F}(?:\.shouldBeFalse\(\)|\.Should\(\)\.BeFalse\(\)|\.ShouldBeFalse\(\))$`,
  String.raw`^(?:_|value|expect)\(${LIT}\)\.must_(?:equal|be_same_as)(?:\(\1\)| \1)$`,
  // NUnit's Assert.Pass ends the test as passed.
  String.raw`^Assert\.Pass\(`,
].map((source) => new RegExp(source));
const tautological = (key) => TAUTOLOGIES.some((re) => re.test(key));
// A Spock condition that always holds: true, or a literal compared with itself.
const SPOCK_TAUTOLOGY = new RegExp(String.raw`^(?:${T}|${LIT}==\1)$`);

// Spock: in a feature method's expect: and then: blocks (and the and: blocks
// after them), every comparison, thrown() check, and interaction count is an
// assertion. A block ends at the next label or a line left of its label.
const SPOCK_LABEL = /^\s*(setup|given|when|then|expect|where|cleanup|and)\s*:(?!:)/;
const SPOCK_CONDITION = /==|!=|<=|>=|\s[<>]\s|\binstanceof\b|^\s*(?:thrown|notThrown|noExceptionThrown)\s*\(|^\s*(?:\d+|_|\(\s*\d+\s*\.\.\s*\w+\s*\))\s*\*\s*\S/;
const ASSIGNMENT = /(?<![=!<>])=(?![=~])/;
const spockCondition = (text) => SPOCK_CONDITION.test(text) && !ASSIGNMENT.test(text) && !/^\s*def\s/.test(text);

// Strings that stand alone as statements, whose text no code reads: a bare
// triple-quoted string in Python, the usual way to comment out a block, and a
// docstring too, and a bare string or template statement in JS. Each is
// { at, value }, at being the opening line's index. A Python string is alone
// at bracket depth 0, after no backslash, with nothing after its close; a JS
// one after a `;`, `{`, or `}` line, closed by an optional `;`.
function bareStrings(scanned) {
  const python = scanned.language === "python";
  if (!python && scanned.language !== "js") return [];
  const out = [];
  let depth = 0;
  let previous = "";
  scanned.lines.forEach((line, k) => {
    const code = line.code.trim();
    if (!code) return;
    const alone = python ? code === "\"\"" && depth === 0 && !previous.endsWith("\\")
      : (code === "\"\"" || code === "\"\";") && (previous === "" || /[;{}]$/.test(previous));
    if (alone && line.strings.length === 1) {
      const value = line.strings[0];
      const close = k + (value.match(/\n/g) || []).length;
      const tail = close === k ? "" : (scanned.lines[close] ? scanned.lines[close].code.trim() : null);
      if (tail === "" || (!python && tail === ";" && code === "\"\"")) out.push({ at: k, value });
    }
    if (python) {
      for (const c of code) {
        if (c === "(" || c === "[" || c === "{") depth++;
        else if ((c === ")" || c === "]" || c === "}") && depth > 0) depth--;
      }
    }
    previous = code;
  });
  return out;
}

// What the assertion rules read from one image: the live assertion keys (a
// multiset) and their total; every assertion key in comment text, or in a
// bare string, with the line it sits on and the opener of the block comment or
// string it is in (0 for a line comment or a block that opens and closes on
// one line; a string's own line, string: true, for a string); and the
// tautological lines, each keyed by its tautological assertions.
export function assertionFacts(scanned) {
  const language = scanned.language;
  const live = new Map();
  let total = 0;
  const commented = [];
  const tautologies = [];
  const blockSize = new Map();
  for (const line of scanned.lines) if (line.block) count(blockSize, line.block);
  let spock = null;
  const groovy = language === "groovy";
  scanned.lines.forEach((line, k) => {
    let conditions = false;
    if (line.code) {
      const keys = assertionKeys(liveText(line.code), language);
      // A tautology is keyed by its assertions, not its whole line, so an
      // edit elsewhere on the line does not read as a new one.
      const tautology = keys.filter(tautological);
      let code = line.code;
      if (groovy) {
        const label = SPOCK_LABEL.exec(code);
        if (label) {
          if (label[1] !== "and") spock = label[1] === "expect" || label[1] === "then" ? { column: line.column } : null;
          code = code.slice(label[0].length);
        } else if (spock && line.column < spock.column) spock = null;
        conditions = Boolean(spock);
        if (spock && !keys.length && code.trim() && code.trim() !== "\"\"") {
          if (spockCondition(code)) keys.push(squeeze(code));
          if (SPOCK_TAUTOLOGY.test(squeeze(code))) tautology.push(squeeze(code));
        }
      }
      for (const key of keys) { count(live, key); total++; }
      if (tautology.length) tautologies.push({ n: k + 1, key: tautology.join("\n"), text: scanned.raw[k].trim() });
    } else if (groovy) conditions = Boolean(spock);
    if (!line.comment) return;
    const text = commentText(line.comment);
    const keys = assertionKeys(text, language);
    if (!keys.length && conditions && spockCondition(text)) keys.push(squeeze(text));
    if (!keys.length) return;
    const opener = line.block && blockSize.get(line.block) > 1 ? line.block : 0;
    const raw = scanned.raw[k].trim();
    const openerText = opener ? scanned.raw[opener - 1].trim() : null;
    for (const key of keys) commented.push({ key, n: k + 1, opener, text: raw, openerText });
  });
  for (const { at, value } of bareStrings(scanned)) {
    const openerText = scanned.raw[at].trim();
    value.split("\n").forEach((row, i) => {
      for (const key of assertionKeys(commentText(row), language)) {
        commented.push({ key, n: at + i + 1, opener: at + 1, text: (scanned.raw[at + i] || "").trim(), openerText, string: true });
      }
    });
  }
  return { live, total, commented, tautologies };
}

// Inline snapshots: the expected value a snapshot matcher holds in the test
// file itself (Jest's and Vitest's toMatchInlineSnapshot, insta's
// assert_snapshot! with an @ literal, Python's inline-snapshot). Each is
// { n, body }, the body being the call's arguments with whitespace squeezed;
// an empty call, which the runner fills in, is no snapshot yet.
const INLINE_SNAPSHOT = {
  js: /(?<![\w$])(?:toMatchInlineSnapshot|toThrowErrorMatchingInlineSnapshot)\s*\(/g,
  jsx: /(?<![\w$])(?:toMatchInlineSnapshot|toThrowErrorMatchingInlineSnapshot)\s*\(/g,
  rust: /(?<![\w$])assert_\w*snapshot!\s*\(/g,
  python: /(?<![\w$.])snapshot\s*\(/g,
};
const MAX_SNAPSHOT = 1 << 20;

// The index of the parenthesis that closes the one at open, past strings
// (with Python's triple quotes and Rust's raw strings), or -1.
function closeOf(text, open) {
  let depth = 0;
  const end = Math.min(text.length, open + MAX_SNAPSHOT);
  for (let k = open; k < end; k++) {
    const c = text[k];
    if (c === "(") depth++;
    else if (c === ")") { if (--depth === 0) return k; }
    else if (c === "r" && /^r#*"/.test(text.slice(k, k + 40)) && !/[\w$]/.test(text[k - 1] || "")) {
      const hashes = /^r(#*)"/.exec(text.slice(k, k + 40))[1];
      const stop = text.indexOf("\"" + hashes, k + hashes.length + 2);
      if (stop < 0) return -1;
      k = stop + hashes.length;
    } else if (c === "\"" || c === "'" || c === "`") {
      const triple = c !== "`" && text.startsWith(c + c + c, k);
      if (triple) {
        const stop = text.indexOf(c + c + c, k + 3);
        if (stop < 0) return -1;
        k = stop + 2;
        continue;
      }
      let j = k + 1;
      while (j < end && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      k = j;
    }
  }
  return -1;
}

export function inlineSnapshots(scanned) {
  const re = INLINE_SNAPSHOT[scanned.language];
  if (!re) return [];
  const text = scanned.raw.join("\n");
  if (scanned.language === "python" && !/\binline_snapshot\b/.test(text)) return [];
  const out = [];
  let n = 1;
  let newline = text.indexOf("\n");
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    const open = m.index + m[0].length - 1;
    const close = closeOf(text, open);
    if (close < 0) break;
    const body = text.slice(open + 1, close).replace(/\s+/g, " ").trim();
    re.lastIndex = close + 1;
    if (scanned.language === "rust" && !/(?:^|,)\s*@/.test(body)) continue;
    if (/^(?:["'`]{0,3}\s*){0,2}$/.test(body) || /^@?r?#*["']{1,3}#*$/.test(body)) continue;
    for (; newline !== -1 && newline < m.index; newline = text.indexOf("\n", newline + 1)) n++;
    out.push({ n, body });
  }
  return out;
}
