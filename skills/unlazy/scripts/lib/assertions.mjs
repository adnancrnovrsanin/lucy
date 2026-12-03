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
// statement, read by bracket depth over as many lines as the statement takes,
// whitespace squeezed, a trailing comma before a closing bracket dropped, and
// strings blanked as the tokenizer leaves them, so a commented copy and a live
// one compare alike and a formatter's wrapped layout keys as the one-line
// layout does (formatter fixes, stage 2). A statement stops at a brace whose
// block holds assertions of its own, which key alone (regression fixes), and
// an assertion call that is an argument or an array item stops at its comma
// (regression fixes, round 2).
// Live code is keyed as one text; comment text per run of consecutive
// comment-only line comments (blank lines inside joined while a bracket is
// open), per block comment, or per trailing comment, its lines joined; a bare
// string as one text. Python's `assert (x)` keys as `assert x`. Most shapes lead
// their statement (assert, expect(, Assert.Equal(); a shape that follows its
// subject (x.Should().Be(1), x shouldBe 1, _(x).must_equal 1) keys from the
// start of its statement. Each language has the shared shapes and its own:
// `require.Equal(` is an assertion in Go and a module call in JS.

import { blankLine } from "./scan.mjs";

const count = (map, key, by = 1) => map.set(key, (map.get(key) || 0) + by);

// A shape starts where no identifier or `$` goes on before it.
const LEAD = String.raw`(?<![\w$])`;
// The shapes of every language: assert calls and statements, expect(, .NET and
// JUnit Assert.*, Rust's assert and debug_assert macros, and Go's t.Error and
// t.Fatal.
const COMMON = [
  String.raw`(?:debug_)?assert(?:_\w+)?!\s*\(`, String.raw`assert\w*\s*\(`, String.raw`assert\.\w+\s*\(`, String.raw`Assert\.\w+\s*[<(]`,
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

// A statement is read over at most this many line breaks, so many shapes
// left open in a long comment cost no more than that each.
const KEY_LINES = 500;
// Whether the statement goes on past the line break at text[i] although no
// bracket is open: the next line starts with a `.` (a chain broken before a
// member, `expect(x)` then `.toBe(1)`), or this one ends in a backslash.
function goesOn(text, i) {
  let j = i + 1;
  while (j < text.length && /\s/.test(text[j])) j++;
  if (text[j] === "." && text[j + 1] !== ".") return true;
  let k = i - 1;
  while (k >= 0 && (text[k] === " " || text[k] === "\t" || text[k] === "\r")) k--;
  return text[k] === "\\";
}
// A key holds at most this many characters of its statement, so many shapes
// left open on one long line cost no more memory than that each (layout
// V12-3); a longer statement keys by its start, live and commented alike.
const KEY_CHARS = 20000;
// What may follow a type argument list's closing `>`: a call's `(`, a
// member's `.` or `::`, a separator, a closing bracket, an enclosing list's
// `>`, a nullable's `?`, or the end of the line.
const AFTER_TYPE = /^[ \t]*(?:[(.,;)\]}>?:[{\r\n]|$)/;
// The type argument lists of text (hunt V12H-2): a `<` directly after an
// identifier, a `.` (Java's explicit type arguments), or Rust's `::`
// (a turbofish), closed by its matching `>` at bracket depth 0 within a few
// hundred characters, with no `;`, `&&`, `||`, or lone `=` before it, and
// followed by what may follow a type. A comparison (`a < b, c > d`,
// `a<b, c>d`, `c >= d`) is none. Gives { close, open }: the `>` of each
// list by its `<`, and back.
function typeArguments(text) {
  const close = new Map();
  const open = new Map();
  for (let i = text.indexOf("<"); i >= 0; i = text.indexOf("<", i + 1)) {
    const before = text[i - 1] || "";
    if (!(/[\w$.]/.test(before) || (before === ":" && text[i - 2] === ":")) || !/[\w$([{?'&*]/.test(text[i + 1] || "")) continue;
    let angle = 0;
    let depth = 0;
    const limit = Math.min(text.length, i + 400);
    for (let k = i; k < limit; k++) {
      const c = text[k];
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") { if (--depth < 0) break; }
      else if (c === ";" || (c === "&" && text[k + 1] === "&") || (c === "|" && text[k + 1] === "|") || (c === "=" && text[k + 1] !== ">")) break;
      else if (depth === 0 && c === "<") angle++;
      else if (depth === 0 && c === ">" && text[k - 1] !== "=" && text[k - 1] !== "-" && --angle === 0) {
        if (AFTER_TYPE.test(text.slice(k + 1, k + 4))) { close.set(i, k); open.set(k, i); }
        break;
      }
    }
  }
  return { close, open };
}
// Where the statement holding text[at] ends: the `;` that ends it, a bracket
// that closes one opened before it, a line break outside brackets that it
// does not go on past, an opening brace in `blocks` (a block or lambda that
// holds assertions of its own, which key alone), a comma at its own depth
// when it is an argument or an array item (`args`, layout LAYV11-1; a type
// argument list's commas are inside it, hunt V12H-2), or the end of the
// text.
function statementEnd(text, at, blocks, args, angles) {
  let depth = 0;
  let breaks = 0;
  let end = at;
  for (; end < text.length; end++) {
    const c = text[end];
    if (c === "<" && args) { const to = angles().close.get(end); if (to !== undefined) { end = to; continue; } }
    if (c === "{" && blocks.has(end)) break;
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") { if (--depth < 0) break; }
    else if ((c === ";" || (c === "," && args)) && depth === 0) break;
    else if (c === "\n" && (++breaks > KEY_LINES || (depth === 0 && !goesOn(text, end)))) break;
  }
  return end;
}
// Where the statement holding text[at] starts, looking back no further than
// floor: after a `;`, a bracket opened before it, a comma at its own depth
// when it is an argument or an array item, or a line break outside brackets
// that it does not go on past. When the look reaches floor and floor is the
// end of an earlier key: -1 when no bracket closed on the way (the statement
// is the earlier key's), else the outermost closing bracket passed, so a
// matcher after an assertion block (`}.message shouldBe "boom"`, hunt R7)
// keys from the block's close.
function statementStart(text, at, floor, keyed, args, angles) {
  let depth = 0;
  let breaks = 0;
  let closer = -1;
  for (let i = at - 1; i >= floor; i--) {
    const c = text[i];
    if (c === ">" && args) { const from = angles().open.get(i); if (from !== undefined) { i = from; continue; } }
    if (c === ")" || c === "]" || c === "}") { if (depth++ === 0) closer = i; }
    else if (c === "(" || c === "[" || c === "{") { if (--depth < 0) return i + 1; }
    else if ((c === ";" || (c === "," && args)) && depth === 0) return i + 1;
    else if (c === "\n" && (++breaks > KEY_LINES || (depth === 0 && !goesOn(text, i)))) return i + 1;
  }
  return keyed ? closer : floor;
}

// The key of a statement's text: a line-ending backslash dropped, squeezed,
// a trailing comma dropped before a closing bracket (Prettier's and Black's,
// on a call broken over lines) or at the end (an argument's, on its own line
// or before a sibling), a leading comma dropped (a sibling's, commented out
// after its comma: `/* , x.Should()... */`, layout LAYV12-1), and
// in Python the parentheses Black puts around a long assert's expression
// (`assert (` ... `), "msg"`) dropped, as the one-line `assert x == 1, "msg"`
// reads.
function keyOf(slice, language) {
  const key = squeeze(slice.replace(/\\[ \t]*\r?\n/g, " ")).replace(/,(?=[)\]}]|$)/g, "").replace(/^,/, "");
  if (language !== "python" || !key.startsWith("assert(")) return key;
  let depth = 0;
  for (let i = "assert".length; i < key.length; i++) {
    const c = key[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if ((c === ")" || c === "]" || c === "}") && --depth === 0) {
      return i + 1 === key.length || key[i + 1] === "," ? "assert " + key.slice("assert(".length, i) + key.slice(i + 1) : key;
    }
  }
  return key;
}

// The opening braces of text whose block holds an assertion shape (at an
// offset in `at`, ascending) before its closing brace, or before the end of
// the text when it is left open: assertSoftly(x) {, Assert.Multiple(() => {,
// assertAll({, assert_silent {. Read in one pass, so nesting costs nothing.
function blocksHolding(text, at) {
  const out = new Set();
  if (!at.length || !text.includes("{")) return out;
  // The index in `at` of the first shape after offset o.
  const after = (o) => {
    let lo = 0;
    let hi = at.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (at[mid] > o) hi = mid; else lo = mid + 1;
    }
    return lo;
  };
  const open = [];
  const holds = (o, close) => { const i = after(o); if (i < at.length && at[i] < close) out.add(o); };
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") open.push(i);
    else if (text[i] === "}" && open.length) holds(open.pop(), i);
  }
  for (const o of open) holds(o, text.length);
  return out;
}

// The innermost bracket left open before each offset in `at` (ascending):
// "(", "[", "{", or "" at the top. Read in one pass.
function innermostOpen(text, at) {
  const out = [];
  const open = [];
  let m = 0;
  for (let i = 0; i < text.length && m < at.length; i++) {
    for (; m < at.length && at[m] === i; m++) out.push(open.length ? open[open.length - 1] : "");
    const c = text[i];
    if (c === "(" || c === "[" || c === "{") open.push(c);
    else if ((c === ")" || c === "]" || c === "}") && open.length) open.pop();
  }
  return out;
}

// Calls that only gather the assertions they are given, so they count as
// none whatever their block or lambda holds: emptying one, or swapping its
// only assertion for a print, reads as one fewer (hunt V13H-1).
const OPENERS = /^(?:assertSoftly|assertAll|Assert\.(?:Multiple|All))\(|^[\w$.()]*\.ShouldSatisfyAllConditions\(/;

// One key per assertion in code or comment text: the shape up to the end of
// its statement ("it('a', () => { expect(a).toBe(1); });" gives
// "expect(a).toBe(1)"), a following shape from its statement's start. A
// following shape inside an earlier key (expect(x).must_equal 5) adds none.
// A statement stops at a brace whose block holds shapes of its own, which key
// alone (hunt F2): `assertSoftly(user) { name shouldBe "ann" }` gives
// "assertSoftly(user)" and `name shouldBe ""`, on one line or over several.
// An assertion call or a following matcher that is an argument of a call or
// an item of an array ends at its comma (layout LAYV11-1), so
// `Promise.all([expect(a).toBe(1), expect(b).toBe(2)])` gives one key each.
// A following matcher inside an earlier key's arguments keys from its own
// statement's start there, as a leading shape there does (layout LAYV12-2):
// `Assert.Multiple(() => a.Should().Be(1), () => b.Should().Be(2))` gives
// the whole statement and `()=>a.Should().Be(1)` and `()=>b.Should().Be(2)`.
// Strings arrive blanked to "", as the tokenizer leaves them.
export function assertionKeys(text, language = null) {
  return keySpans(text, language).map((span) => span.key);
}
// The keys of text, each with the offsets its statement starts and ends at,
// and whether it is an opener (replay V12R-2, round 4): it opens a block
// that holds assertions of its own, its arguments hold an assertion that
// keys alone (`Assert.Multiple(() => a.Should().Be(1), ...)`, replay
// V13-1), or it is a call named in OPENERS (hunt V13H-1). { key, at, end,
// opener }. With topArgs, a call with no bracket open around it ends at a
// comma at its own depth too, as an argument does: comment text read where
// its live statement would be an argument (`/* , expect(a)..., expect(b)... */`,
// layout V12-3) keys each sibling as its live copy.
function keySpans(text, language, topArgs = false) {
  const keys = [];
  const shape = shapeOf(language);
  shape.lastIndex = 0;
  const matches = [];
  for (let match = shape.exec(text); match; match = shape.exec(text)) {
    const post = Boolean(match.groups && match.groups.post !== undefined);
    // A call (expect(, assertEquals(, is_expected.) or a matcher that
    // follows its subject; a statement form's commas are its own, Python's
    // `assert (x), "msg"` included.
    const call = post || (/[(<.]$/.test(match[0]) && !(language === "python" && /^assert\s*\($/.test(match[0])));
    matches.push({ index: match.index, post, call });
  }
  const at = matches.map((match) => match.index);
  const blocks = blocksHolding(text, at);
  const within = innermostOpen(text, at);
  let pairs = null;
  const angles = () => pairs || (pairs = typeArguments(text));
  let keyedTo = 0;
  let keyedFrom = 0;
  let keyed = false;
  // Where each key so far starts: a matcher whose statement is already keyed
  // (`.Which.Name.Should()` after `x.Should()` in one lambda) adds none.
  const keyedStarts = new Set();
  // The keys whose statements are still open at the current one, outermost
  // first.
  const around = [];
  for (const [m, match] of matches.entries()) {
    let start = match.index;
    const args = match.call && (within[m] === "(" || within[m] === "[" || (topArgs && within[m] === ""));
    if (match.post && args && start < keyedTo) {
      // In an earlier key's arguments: from the comma or bracket before it.
      start = statementStart(text, start, keyedFrom, false, true, angles);
      if (keyedStarts.has(start)) continue;
    } else if (match.post) {
      // Inside an earlier key the look back reaches its end at once: -1.
      start = statementStart(text, start, keyedTo, keyed, args, angles);
      if (start < 0) continue;
    }
    const end = statementEnd(text, match.index, blocks, args, angles);
    const key = keyOf(text.slice(start, Math.min(end, start + KEY_CHARS)), language);
    const span = { key, at: start, end, opener: (text[end] === "{" && blocks.has(end)) || OPENERS.test(key) };
    while (around.length && around[around.length - 1].end <= start) around.pop();
    if (around.length) around[around.length - 1].opener = true;
    around.push(span);
    keys.push(span);
    keyedStarts.add(start);
    if (end > keyedTo) { keyedTo = end; keyedFrom = start; }
    keyed = true;
  }
  return keys;
}
// A line of a statement that goes on: it ends in a comma, an opening
// bracket, or an operator (`=>` among them).
const UNFINISHED = /[,([{=+\-*/%&|^?<>]$/;
// A line that ends a statement: a `;`, a closing bracket, or a string.
const ENDED = /[;)\]}"]$/;
// A comment line holding only its marker: `//`, `#`.
const MARKER_ONLY = /^(?:\/\/+|#+)$/;
// Rust's debug_assert macros, which a release build drops.
const DEBUG_KEY = /^debug_assert/;
// Comment text that starts or ends with a separating comma: a sibling
// argument or array item taken out of its list.
const EDGE_COMMA = /^\s*,|,\s*$/;
// Per row of live code, whether a call's parenthesis or an array's bracket
// is the innermost bracket open at its start or its end, so a comment there
// sits among arguments, where its live statement would (hunt V13H-2).
function amidArguments(rows) {
  const out = [];
  const open = [];
  const amid = () => open.length > 0 && open[open.length - 1] !== "{";
  for (const row of rows) {
    const before = amid();
    for (const c of row) {
      if (c === "(" || c === "[" || c === "{") open.push(c);
      else if ((c === ")" || c === "]" || c === "}") && open.length) open.pop();
    }
    out.push(before || amid());
  }
  return out;
}
// The brackets left open after text, from `depth` open before it; a closer
// with none open counts nothing. Strings arrive blanked.
function openBrackets(text, depth) {
  for (const c of text) {
    if (c === "(" || c === "[" || c === "{") depth++;
    else if ((c === ")" || c === "]" || c === "}") && depth > 0) depth--;
  }
  return depth;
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
// A message string after expect's value, as Vitest and Chai take one
// (layout LAYV10-3); strings arrive blanked to "".
const SAYS = '(?:,"")?';
const TAUTOLOGIES = [
  // A truth assertion on a literal true, a falsity assertion on false.
  String.raw`^(?:assertTrue|assert_true|assert!?|debug_assert!|XCTAssertTrue|XCTAssert|#require|Assert\.(?:True|IsTrue|That)|(?:assert|require)\.(?:True|ok|isTrue|isOk|true))\((?:t,)?${T}${MORE}\)$`,
  String.raw`^(?:assertFalse|assert_false|refute|XCTAssertFalse|Assert\.(?:False|IsFalse)|(?:assert|require)\.(?:False|isFalse|notOk|false))\((?:t,)?${F}${MORE}\)$`,
  // assert True, Ruby's assert true, refute false, and an assert statement
  // whose expression ends in `or True`.
  String.raw`^(?:assert ${T}|refute ${F})${MORE}$`,
  String.raw`^assert .*(?: or True|\|\|true)${MORE}$`,
  // expect(true) with a truthy matcher, expect(false) with a falsy one.
  String.raw`^expect\(${T}${SAYS}\)(?:\.|->)(?:toBeTruthy\(\)|toBeTrue\(\)|toBeDefined\(\)|to\.be\.(?:true|ok)|to be_truthy|to be_true|to\(beTrue\(\)\)|to\(beTruthy\(\)\))$`,
  String.raw`^expect\(${F}${SAYS}\)(?:\.|->)(?:toBeFalsy\(\)|toBeFalse\(\)|to\.be\.false|to be_falsey|to be_false|to\(beFalse\(\)\)|to\(beFalsy\(\)\))$`,
  // A literal compared with itself: expect(1).toBe(1), expect(1).to eq 1,
  // assertEquals(1, 1), assert.Equal(t, 1, 1), assert_equal 1, 1,
  // assert 1 == 1, 1 shouldBe 1, 1.Should().Be(1), _(1).must_equal 1.
  String.raw`^expect\(${LIT}${SAYS}\)(?:\.|->)(?:toBe|toEqual|toStrictEqual|to\.equal|to\.eql|to\.deep\.equal|to\.be)\(\1\)$`,
  String.raw`^expect\(${LIT}\)\.to (?:eq|eql|equal|be)(?:\(\1\)| \1)$`,
  String.raw`^expect\(${LIT}\)\.to\((?:equal|be)\(\1\)\)$`,
  String.raw`^(?:assertEquals?|assertSame|assertIdentical|assertEqual|assert_equal|assert_same|(?:debug_)?assert_eq!|XCTAssertEqual|XCTAssertIdentical|Assert\.(?:Equal|AreEqual|Same|AreSame|StrictEqual)|(?:assert|require)\.(?:Equal|EqualValues|Exactly|equal|strictEqual|deepEqual|deepStrictEqual))\((?:t,)?${LIT},\1${MORE}\)$`,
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
// one after a `;`, `{`, or `}` line, or opened by a `;` after any line,
// optionally in parentheses and closed by an optional `;`: Prettier prints a
// string statement as `("...");`, and under semi: false as `;("...")` and a
// template statement as `` ;`...` `` (replay V10-1). A leading `;` or `(`
// rules out a tagged template. A statement behind `void` stands alone after
// any line, as one opened by `;` does (replay V11-3).
const JS_ALONE = /^(;?(?:void\s*)?)(\(?)""(\)?)(;?)$/;
function bareStrings(scanned) {
  const python = scanned.language === "python";
  if (!python && scanned.language !== "js") return [];
  const out = [];
  let depth = 0;
  let previous = "";
  scanned.lines.forEach((line, k) => {
    const code = line.code.trim();
    if (!code) return;
    const js = python ? null : JS_ALONE.exec(code);
    const alone = python ? code === "\"\"" && depth === 0 && !previous.endsWith("\\")
      : Boolean(js) && (js[1] !== "" || previous === "" || /[;{}]$/.test(previous));
    if (alone && line.strings.length === 1) {
      const value = line.strings[0];
      const close = k + (value.match(/\n/g) || []).length;
      const tail = close === k ? "" : (scanned.lines[close] ? scanned.lines[close].code.trim() : null);
      if (python ? tail === "" : close === k ? (js[2] === "(") === (js[3] === ")")
        : tail === (js[2] ? ")" : "") || tail === (js[2] ? ");" : ";")) out.push({ at: k, value });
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
// multiset) and their total; the live keys that are openers (a block or
// arguments holding assertions of their own, or a call that only gathers
// assertions; a multiset), which the total leaves out (replay V12R-2,
// round 4), and how many of the total are Rust debug_assert macros
// (debug, hunt V12H-5); every assertion key in comment text, or in a bare
// string, with the line it sits on and the opener of the block comment or
// string it is in (0 for a line comment or a block that opens and closes on
// one line; a string's own line, string: true, for a string); and the
// tautological lines, each keyed by its tautological assertions.
export function assertionFacts(scanned) {
  const language = scanned.language;
  const live = new Map();
  const openers = new Map();
  let total = 0;
  let debug = 0;
  const commented = [];
  const tautologies = [];
  const blockSize = new Map();
  for (const line of scanned.lines) if (line.block) count(blockSize, line.block);
  let spock = null;
  const groovy = language === "groovy";
  // Live code is keyed as one text, so a statement over several lines is one
  // key, on the line its key starts; a line inside a longer key starts none.
  const liveRows = scanned.lines.map((line) => liveText(line.code || ""));
  const { byLine: liveKeys, inside } = spansByLine(liveRows, language);
  const amid = amidArguments(liveRows);
  const conditions = new Array(scanned.lines.length).fill(false);
  scanned.lines.forEach((line, k) => {
    if (line.code) {
      const spans = liveKeys.get(k) || [];
      const keys = spans.map((span) => span.key);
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
        conditions[k] = Boolean(spock);
        if (spock && !keys.length && !inside.has(k) && code.trim() && code.trim() !== "\"\"") {
          if (spockCondition(code)) keys.push(squeeze(code));
          if (SPOCK_TAUTOLOGY.test(squeeze(code))) tautology.push(squeeze(code));
        }
      }
      // An opener keys, so commenting its whole block out shows, but counts
      // only through the assertions its block holds.
      for (const span of spans) {
        count(live, span.key);
        if (span.opener) count(openers, span.key);
        else { total++; if (DEBUG_KEY.test(span.key)) debug++; }
      }
      // A Spock condition.
      for (const key of keys.slice(spans.length)) { count(live, key); total++; }
      if (tautology.length) tautologies.push({ n: k + 1, key: tautology.join("\n"), text: scanned.raw[k].trim() });
    } else if (groovy) conditions[k] = Boolean(spock);
  });
  // Comment text is keyed per group, its lines joined: a run of consecutive
  // lines holding only a line comment, one block comment, or one trailing
  // comment; a line holding several comments keys each alone (layout V12-3).
  // A line holding only a comment marker (`//`, `#`) is part of a run, never
  // a blank line (hunt V12H-1). Blank lines inside a run join it while the
  // text so far leaves a bracket open (hunt F5) and its last line reads as
  // code: it ends unfinished, in a comma, an opening bracket, or an operator,
  // or it ends a statement, in a `;`, a closing bracket, or a string (hunt
  // V12H-1): an editor's toggle leaves a blank line bare, Prettier keeps one
  // between an object's properties, and a block keeps one between its
  // statements, while prose with an open bracket ends its group at a blank
  // line (hunt R6).
  const lines = scanned.lines;
  const markerOnly = (j) => !lines[j].comment && !lines[j].code.trim() && MARKER_ONLY.test((scanned.raw[j] || "").trim());
  const alone = (j) => !lines[j].block && !lines[j].pieces && !lines[j].code.trim() && (Boolean(lines[j].comment) || markerOnly(j));
  const blank = (j) => !lines[j].block && !lines[j].comment && !(scanned.raw[j] || "").trim();
  for (let k = 0; k < lines.length;) {
    const line = lines[k];
    if (!line.comment && !line.block) { k++; continue; }
    let last = k;
    let rows = null;
    if (line.block) while (last + 1 < lines.length && lines[last + 1].block === line.block) last++;
    else if (alone(k)) {
      rows = [commentText(line.comment)];
      let depth = openBrackets(rows[0], 0);
      let tail = rows[0].trimEnd();
      for (;;) {
        let next = last + 1;
        if (depth > 0 && (UNFINISHED.test(tail) || ENDED.test(tail))) while (next < lines.length && blank(next)) next++;
        if (next >= lines.length || !alone(next)) break;
        while (last + 1 < next) { rows.push(""); last++; }
        rows.push(commentText(lines[next].comment));
        depth = openBrackets(rows[rows.length - 1], depth);
        if (rows[rows.length - 1].trim()) tail = rows[rows.length - 1].trimEnd();
        last = next;
      }
    }
    const groups = rows ? [rows] : k === last && line.pieces ? line.pieces.map((piece) => [commentText(piece)]) : [];
    if (!rows && !groups.length) {
      rows = [];
      for (let j = k; j <= last; j++) rows.push(commentText(lines[j].comment || ""));
      groups.push(rows);
    }
    for (const group of groups) {
      const { byLine, inside: within } = spansByLine(group, language, amid[k] || EDGE_COMMA.test(group.join("\n")));
      group.forEach((text, i) => {
        const n = k + i;
        const keys = (byLine.get(i) || []).map((span) => span.key);
        if (!keys.length && !within.has(i) && conditions[n] && spockCondition(text)) keys.push(squeeze(text));
        if (!keys.length) return;
        const opener = lines[n].block && blockSize.get(lines[n].block) > 1 ? lines[n].block : 0;
        const raw = scanned.raw[n].trim();
        const openerText = opener ? scanned.raw[opener - 1].trim() : null;
        for (const key of keys) commented.push({ key, n: n + 1, opener, text: raw, openerText });
      });
    }
    k = last + 1;
  }
  for (const { at, value } of bareStrings(scanned)) {
    const openerText = scanned.raw[at].trim();
    const rows = value.split("\n").map(commentText);
    const { byLine } = spansByLine(rows, language, EDGE_COMMA.test(rows.join("\n")));
    for (const [i, spans] of byLine) {
      for (const { key } of spans) commented.push({ key, n: at + i + 1, opener: at + 1, text: (scanned.raw[at + i] || "").trim(), openerText, string: true });
    }
  }
  return { live, total, openers, debug, commented, tautologies };
}

// The keys of rows read as one text joined by line breaks: byLine maps a
// row's index to the key spans ({ key, opener }) that start on it, in order,
// and inside holds the rows a key that started on an earlier row runs over.
function spansByLine(rows, language, topArgs = false) {
  const starts = [];
  let offset = 0;
  for (const row of rows) { starts.push(offset); offset += row.length + 1; }
  const rowOf = (at) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= at) lo = mid; else hi = mid - 1;
    }
    return lo;
  };
  const byLine = new Map();
  const inside = new Set();
  const text = rows.join("\n");
  for (const { key, at, end, opener } of keySpans(text, language, topArgs)) {
    const row = rowOf(at);
    if (!byLine.has(row)) byLine.set(row, []);
    byLine.get(row).push({ key, opener });
    for (let r = row + 1, to = rowOf(Math.max(at, end - 1)); r <= to; r++) inside.add(r);
  }
  return { byLine, inside };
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
