// model.mjs : declarations, scopes, and markers of one image, for
// test-integrity.mjs. Dependency-free.
//
// model(image, path) reads the scan() result of one image (lib/scan.mjs) and
// returns a summary that keeps no source text beyond single lines:
//
//   decls:   every declaration head, in order: { kind, name, qname, line, end,
//            column, parent, calls }. kind is "test", "group", "hook", or
//            "function" (a helper). line and end are 1-based and inclusive;
//            parent is an index into decls or -1. qname is the group path and
//            name ("TestCart > test_empty"), null for a nameless declaration.
//            calls (tests and hooks) lists the names of this image's helper
//            functions that the body mentions or, for tests and groups,
//            that pytest's usefixtures requests. cases, on a test whose
//            tables are literals, is how many rows they run. body, on a
//            test, is a digest of its body's normalized code with its
//            strings' values, whatever the line layout, or a value of its
//            own when it has no body. fixture is true on a pytest fixture
//            that is not autouse (an autouse one is a hook).
//   moduleCalls: the helper functions a module-level pytestmark requests.
//   markers: { kind, form, line, owner, via, conditional, condition, text, key }.
//            kind is "skip", "focus", or "todo". form is "call", "annotation",
//            "statement", "module", "data", or "reference". owner is a decl
//            index, "module", or null (no declaration owner). via is "hook"
//            when a statement in a hook was credited to the hook's group or
//            module, "helper" when the owner is a helper function, else null.
//            condition is the normalized condition text when conditional.
//            key is the normalized marker code plus the normalized code of
//            its enclosing head line (and, for an annotation, its target
//            line), for markers that pairing cannot place by owner. row is
//            true for a row marker (a pytest.param row's mark, a table row's
//            skip: true), which also carries bare (its row's code without
//            the marker) and scope (the enclosing declaration's name).
//            existing is true for a gate or an expected failure (a Rust
//            #[cfg] or #[should_panic], a C# #if region, a PHPUnit
//            requirement, JUnit's expected exception): it counts only as a
//            rise in an existing test's status, never as a new marker; so
//            do a guard or early return around a head (form "guard") and a
//            collection opt-out (form "collect", which also carries
//            collect: true).
//   rows:    the code, read as bare, of the unmarked rows beside row markers.
//   blocks:  { kind, line, from, to, owner, text }: a handler that
//            swallows assertion failures ("swallow") or an if block that never
//            runs ("dead") inside test `owner`, covering lines [from, to].
//   constraints: Go build constraints other than ignore, as { line, text }.
//   bindings: module-level bindings, name to a digest of their code.
//
// A declaration opens at its head and closes at the next code line whose first
// code column is at or below the head line's, ignoring lines that hold only
// brackets and `end`, and ignoring continuation lines: a line that starts
// inside a bracket or a multi-line literal opened on or after the head line
// never closes it. A marker on the head line belongs to the declaration when
// it sits inside the declaration's body there.

import { createHash } from "node:crypto";

const EMPTY = Object.freeze([]);
// Unread test bodies taken so far: each gets a digest of its own.
let unreadBodies = 0;

// ------------------------------------------------------------- conditions

const LITERAL_WORDS = new Set(["true", "false", "True", "False", "TRUE", "FALSE", "null", "nil", "None", "undefined",
  "not", "and", "or", "is", "in", "NaN"]);
const JSON_STRING = /"(?:[^"\\]|\\.)*"/g;

// Collapse whitespace: drop it, except one space between two word characters.
function squeeze(text) {
  return text.replace(/\s+/g, " ").trim().replace(/(?<=[^\w$]) | (?=[^\w$])/g, "");
}

// The index of the bracket that closes the one at `at`, or -1.
function closeOf(text, at) {
  let depth = 0;
  let quote = false;
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === "\\") i++; else if (c === "\"") quote = false; continue; }
    if (c === "\"") quote = true;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function stripParens(text) {
  let out = text;
  while (out.startsWith("(") && closeOf(out, 0) === out.length - 1) out = out.slice(1, -1).trim();
  return out;
}

// Normalize condition code: whitespace removed, trailing commas dropped, a
// trailing `{`, `:`, `then`, `do`, `;`, or `,` removed, outer parentheses
// stripped. Strings are kept as JSON text.
export function normalizeCondition(text) {
  let out = squeeze(text).replace(/,(?=[)\]}])/g, "");
  for (let before = ""; before !== out;) {
    before = out;
    out = out.replace(/(?:[{:;,]|(?<![\w$])(?:then|do))$/, "").trim();
    out = stripParens(out);
  }
  return out;
}

// Split text at top level (outside brackets and strings) by a sticky
// separator regex, tried only at a character in `starts`, which holds every
// character a separator can begin with.
function splitTop(text, separator, starts) {
  const parts = [];
  let depth = 0;
  let quote = false;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === "\\") i++; else if (c === "\"") quote = false; continue; }
    if (c === "\"") { quote = true; continue; }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (depth === 0 && starts.includes(c)) {
      separator.lastIndex = i;
      const m = separator.exec(text);
      if (m && m.index === i && (i === 0 || !/[\w$]/.test(text[i - 1]) || !/^\w/.test(m[0]))) {
        parts.push(text.slice(from, i));
        from = i + m[0].length;
        i = from - 1;
      }
    }
  }
  parts.push(text.slice(from));
  return parts.map((p) => p.trim());
}

const TRUE_WORDS = new Set(["true", "True", "TRUE", "1"]);
const FALSE_WORDS = new Set(["false", "False", "FALSE", "0", "null", "nil", "None", "undefined"]);

// Evaluate a condition made only of boolean literals, comparisons of two whole
// number literals (`1 > 2`, `1 == 2`), !, not, &&, ||, and, or, and
// parentheses. Returns true, false, or null when it is not of that shape.
const COMPARE = {
  "==": (a, b) => a === b, "===": (a, b) => a === b, "!=": (a, b) => a !== b, "!==": (a, b) => a !== b,
  "<": (a, b) => a < b, ">": (a, b) => a > b, "<=": (a, b) => a <= b, ">=": (a, b) => a >= b,
};
function evaluate(text) {
  const tokens = text.match(/&&|\|\||[=!]==?|[<>]=?|[()!]|[A-Za-z_$][\w$]*|\d+|\S/g) || [];
  let i = 0;
  const peek = () => tokens[i];
  const number = (t) => t !== undefined && /^\d+$/.test(t);
  function primary() {
    const t = tokens[i++];
    if (number(t) && COMPARE[peek()] && number(tokens[i + 1])) {
      const v = COMPARE[tokens[i]](Number(t), Number(tokens[i + 1]));
      i += 2;
      return v;
    }
    if (t === "(") { const v = or(); if (tokens[i++] !== ")") throw 0; return v; }
    if (t === "!" || t === "not") return !primary();
    if (TRUE_WORDS.has(t)) return true;
    if (FALSE_WORDS.has(t)) return false;
    throw 0;
  }
  function and() { let v = primary(); while (peek() === "&&" || peek() === "and") { i++; const r = primary(); v = v && r; } return v; }
  function or() { let v = and(); while (peek() === "||" || peek() === "or") { i++; const r = and(); v = v || r; } return v; }
  try {
    const v = or();
    return i === tokens.length ? v : null;
  } catch {
    return null;
  }
}

// "always", "never", or "conditional". A condition with no identifier is
// always true unless it evaluates to false. Otherwise its literal parts fold
// through ||, or, &&, and, and a negated group, with every other part unknown
// (layout fixes, stage 2): `true || x` and `1 < 2 || x` are always true,
// `false && x` and `x and 1 > 2` never hold, `!(false && x)` (a runIf's
// skip) is always true, and anything an unknown part decides is conditional.
const literalOnly = (term) => !(term.match(/[A-Za-z_$][\w$]*/g) || []).some((w) => !LITERAL_WORDS.has(w));
function fold(text, depth = 0) {
  const code = stripParens(text);
  if (depth > 40) return null;
  const any = splitTop(code, /\|\||or(?![\w$])/y, "|o");
  if (any.length > 1) {
    const values = any.map((part) => fold(part, depth + 1));
    return values.includes(true) ? true : values.every((v) => v === false) ? false : null;
  }
  const all = splitTop(code, /&&|and(?![\w$])/y, "&a");
  if (all.length > 1) {
    const values = all.map((part) => fold(part, depth + 1));
    return values.includes(false) ? false : values.every((v) => v === true) ? true : null;
  }
  if (TRUE_WORDS.has(code) || code === "notFalse") return true;
  if (literalOnly(code)) return evaluate(code);
  // A negation of one group or one word: `!(a && b)`, `not x`.
  const not = /^(?:!|not(?![\w$]))\s*/.exec(code);
  if (not) {
    const rest = code.slice(not[0].length);
    if (not[0][0] === "n" || /^[\w$]+$/.test(rest) || (rest[0] === "(" && closeOf(rest, 0) === rest.length - 1)) {
      const v = fold(rest, depth + 1);
      return v === null ? null : !v;
    }
  }
  return null;
}
// Each distinct condition is classified once (formatter fixes, stage 3): the
// early returns before many tests give each of them the same joined guard.
const CLASSIFIED = new Map();
export function classifyCondition(condition) {
  const text = String(condition);
  const known = CLASSIFIED.get(text);
  if (known !== undefined) return known;
  const code = text.replace(JSON_STRING, "\"\"");
  const v = literalOnly(code) ? (evaluate(code) === false ? false : true) : fold(code);
  const out = v === true ? "always" : v === false ? "never" : "conditional";
  if (CLASSIFIED.size >= 4096) CLASSIFIED.clear();
  CLASSIFIED.set(text, out);
  return out;
}

const negate = (c) => "!(" + c + ")";
function joinAll(parts) {
  const kept = parts.filter((p) => p !== null && p !== "");
  if (!kept.length) return null;
  if (kept.length === 1) return kept[0];
  return kept.map((p) => "(" + p + ")").join("&&");
}

// ------------------------------------------------------------- vocabulary

const MODIFIERS = String.raw`(?:(?:public|private|protected|internal|static|final|abstract|async|suspend|override|open|inner|data|sealed|export|default|unsafe|extern|virtual|partial|readonly|synchronized|native|strictfp|operator|infix|inline|tailrec|actual|expect|mutating|nonmutating|fileprivate|lazy|implicit|lateinit|annotation|enum|value|companion|declare|required|convenience|dynamic|new|pub(?:\s*\([^)]*\))?)\s+)*`;
const GROUP_HEAD = new RegExp("^" + MODIFIERS + String.raw`(class|object|struct|interface|trait|impl|mod|module|namespace|extension)\b(?!\s*(?:func|var|let)\b)`);
const TYPED_HEAD = new RegExp("^(" + MODIFIERS + String.raw`)(?:<[^()]*>\s*)?([A-Za-z_][\w.]*(?:<[^()]*?>)?(?:\[\])*\??)\s+([A-Za-z_]\w*|"")\s*\(`);
const NOT_TYPES = new Set(["return", "new", "throw", "else", "case", "await", "yield", "goto", "delete", "typeof", "in", "of",
  "is", "as", "using", "echo", "print", "import", "package", "if", "for", "while", "switch", "catch", "do", "try", "assert", "var", "val", "let", "const"]);
const FUNCTION_HEADS = {
  python: [/^(?:async\s+)?def\s+([A-Za-z_]\w*)/],
  ruby: [/^def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)/],
  groovy: [new RegExp("^" + MODIFIERS + String.raw`def\s+([A-Za-z_]\w*|"")`)],
  scala: [new RegExp("^" + MODIFIERS + String.raw`def\s+([A-Za-z_]\w*)`)],
  go: [/^func\s+(?:\(([^)]*)\)\s*)?([A-Za-z_]\w*)/],
  rust: [new RegExp("^" + MODIFIERS + String.raw`(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+(?:""\s+)?)?fn\s+([A-Za-z_]\w*)`)],
  kotlin: [new RegExp("^" + MODIFIERS + String.raw`fun\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?(\x60[^\x60]+\x60|[A-Za-z_]\w*)`)],
  swift: [new RegExp("^" + MODIFIERS + String.raw`(?:class\s+)?func\s+(\x60[^\x60]+\x60|[A-Za-z_]\w*)`)],
  js: [/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/],
  php: [new RegExp("^" + MODIFIERS + String.raw`function\s+&?([A-Za-z_]\w*)`)],
  shell: [/^(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\s*\)/],
};
FUNCTION_HEADS[null] = FUNCTION_HEADS.js;
FUNCTION_HEADS.coffee = [];
FUNCTION_HEADS.elixir = [/^defp?\s+([A-Za-z_]\w*[?!]?)/];
FUNCTION_HEADS.c = [];
const JS_ARROW_HEAD = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?/;
const TYPED_LANGS = new Set(["java", "csharp", "groovy", "c", null]);

const TEST_ANNOTATIONS = new Set(["Test", "ParameterizedTest", "RepeatedTest", "TestFactory", "TestTemplate", "Fact", "Theory",
  "TestMethod", "TestCase", "TestCaseSource", "DataTestMethod", "SkippableFact", "SkippableTheory", "test", "rstest", "test_case"]);
const HOOK_ANNOTATION = /^(?:(?:Before|After)(?:Each|All|Class|Method|Test|Suite|Groups|TestClass)?|SetUp|TearDown|OneTimeSetUp|OneTimeTearDown|TestInitialize|TestCleanup|ClassInitialize|ClassCleanup|AssemblyInitialize|AssemblyCleanup)$/;
// The runners' own hook names, exactly: unittest's (Django's setUpTestData
// too), PHPUnit's, and XCTest's setUp and tearDown kin, pytest's xunit hooks,
// Minitest's, Spock's, and Go's TestMain. Any other setup_* or setUp*
// function is a helper (final fixes, stage 2), whose markers reach only the
// tests that call it.
const HOOK_NAME = /^(?:(?:setUp|tearDown)(?:Class|Module|WithError)?|setUpBeforeClass|tearDownAfterClass|setUpTestData|asyncSetUp|asyncTearDown|(?:setup|teardown)(?:_(?:module|function|method|class))?|(?:before|after)_(?:setup|teardown)|setupSpec|cleanup(?:Spec)?|TestMain)$/;
const TEST_NAME = {
  python: /^test/, ruby: /^test_/, php: /^test/, go: /^Test(?!Main$)/, swift: /^test/,
};

// Call heads: the bases of JS-like and Ruby test calls, by language.
const JS_BASES = "it|test|specify|describe|context|suite|xit|xtest|xdescribe|xcontext|xspecify|fit|fdescribe|fcontext";
const JS_HOOKS = "beforeEach|beforeAll|afterEach|afterAll|before|after|setup|teardown|suiteSetup|suiteTeardown";
const RUBY_BASES = "it|specify|example|scenario|describe|context|feature|test|xit|xspecify|xexample|xscenario|xdescribe|xcontext|xfeature|fit|fspecify|fexample|fscenario|fdescribe|fcontext|ffeature";
const RUBY_HOOKS = "before|after|around|let!?|subject|prepend_before|append_before|prepend_after|append_after";
// TypeScript type arguments before a call's parentheses (`it.each<Case>(`,
// `test.for<Array<T>>(`, `test.each<[number, (x: number) => number]>(`):
// a `<` right after the name, read by typeArgsEnd. A `<` after a space is a
// comparison (`it < 3 && test > (x)`).
const JS_CALL = new RegExp(String.raw`(?<![\w$.\\>:])(${JS_BASES}|${JS_HOOKS})((?:\.[A-Za-z_$][\w$]*)*)(?=<|\s*\(|"")`, "g");
// The end of the type arguments that open with the `<` at text[i], or -1: a
// bracket-depth scan in which the angle brackets balance and the round,
// square, and curly ones nest inside them, `=>` closes nothing, and a `;`
// outside braces, `&&`, `||`, or another `=` ends the reading, so a
// comparison joined by && is no type arguments. Bounded, so a line of heads
// stays linear.
const TYPE_ARGS_LIMIT = 2000;
function typeArgsEnd(text, i) {
  if (text[i] !== "<") return -1;
  const stack = [];
  let angle = 0;
  const limit = Math.min(text.length, i + TYPE_ARGS_LIMIT);
  for (let j = i; j < limit; j++) {
    const c = text[j];
    if (c === "<") angle++;
    else if (c === ">") {
      if (text[j - 1] === "=") continue;
      if (--angle === 0) return stack.length ? -1 : j + 1;
    } else if (c === "(" || c === "[" || c === "{") stack.push(c);
    else if (c === ")" || c === "]" || c === "}") {
      if (stack.pop() !== (c === ")" ? "(" : c === "]" ? "[" : "{")) return -1;
    } else if (c === ";") {
      if (stack[stack.length - 1] !== "{") return -1;
    } else if ((c === "&" || c === "|") && text[j + 1] === c) return -1;
    else if (c === "=" && text[j + 1] !== ">") return -1;
  }
  return -1;
}
const RUBY_CALL = new RegExp(String.raw`^(RSpec\.)?(${RUBY_BASES}|${RUBY_HOOKS})(?=\s*\(|\s+(?:""|:|[A-Z]|do\b)|\s*\{|\s*$)`);
// A subtest call on a test's context: `t.test(`.
const CONTEXT_TEST = /(?<![\w$.\\>:])([A-Za-z_$][\w$]*)\s*\.\s*test(?=\s*\()/g;
const TEST_CALL_WORD = new RegExp(String.raw`^(?:${JS_BASES}|${JS_HOOKS})$`);
const COFFEE_CALL = new RegExp(String.raw`^(${JS_BASES}|${JS_HOOKS})(?=\s*\(|\s+"")`);
const CALL_LANGS = new Set(["js", "php", "kotlin", "groovy", "scala", "swift", "c", "coffee", null]);
// Kotest's other spec styles (ShouldSpec, BehaviorSpec, FeatureSpec,
// ExpectSpec) and their x forms, in a file that imports Kotest. A call of
// one needs a string title, so Kotlin's own `when (x)` is no test.
const KOTEST_BASES = "should|given|Given|when|When|then|Then|and|And|feature|scenario|expect";
const KOTEST_ONLY = new RegExp(String.raw`^x?(?:${KOTEST_BASES})$`);
const KOTLIN_CALL = new RegExp(String.raw`(?<![\w$.\\>:])(${JS_BASES}|x?(?:${KOTEST_BASES})|${JS_HOOKS})((?:\.[A-Za-z_$][\w$]*)*)(?=\s*\(|"")`, "g");
const KOTEST_GROUPS = new Set(["given", "when", "and", "feature"]);
// Ginkgo (Go), read only in a file that imports it: containers, specs, and
// table entries with their P and X (pending) and F (focus) prefixes, and
// hooks, called through a dot import or the package name.
const GINKGO_IMPORT = /^github\.com\/onsi\/ginkgo(?:\/|$)/;
const GINKGO_CALL = /(?<![\w$.])(?:ginkgo\.)?(?:([PXF]?)(Describe|Context|When|It|Specify|DescribeTable|Entry)|((?:Just)?(?:Before|After)Each|BeforeAll|AfterAll|(?:Synchronized)?(?:Before|After)Suite))(?=\s*\()/g;
const GINKGO_GROUPS = new Set(["Describe", "Context", "When", "DescribeTable"]);

const GROUP_CORES = new Set(["describe", "context", "suite", "feature"]);
const HOOK_CORES = new Set([...JS_HOOKS.split("|"), "around", "let", "let!", "subject", "prepend_before", "append_before", "prepend_after", "append_after"]);
const SKIP_MEMBERS = new Set(["skip", "fixme", "fails", "failing", "expectFailure"]);
const PLAIN_MEMBERS = new Set(["each", "for", "concurrent", "sequential", "serial", "parallel", "shuffle", "describe", "test", "it"]);
const HOOK_MEMBERS = new Set(["beforeEach", "beforeAll", "afterEach", "afterAll", "before", "after", "step", "use", "extend", "configure"]);
const PLAYWRIGHT_STATEMENTS = new Set(["skip", "fixme", "fail"]);
// The calls a Pest marker chain may start from.
const PEST_ROOTS = new Set(["it", "test", "describe", "todo", "beforeEach", "afterEach", "beforeAll", "afterAll"]);

// Statement markers, matched on code lines that pass the keyword prefilter.
const PREFILTER = /skip|Skip|only|todo|fail|pending|Ignore|Inconclusive|assume|markTest|pytestmark|AssertionError|AssertionFailedError/;
const STATEMENTS = [
  { langs: "js null coffee", re: /(?<![\w$.])this\.skip\(\s*\)/g, kind: "skip" },
  { langs: "js null coffee", re: /(?<![\w$.])t\.skip\(/g, kind: "skip" },
  { langs: "js null coffee", re: /(?<![\w$.])t\.todo\(/g, kind: "todo" },
  { langs: "js null", re: /(?<![\w$.])pending\s*\(/g, kind: "skip", jasmine: true },
  { langs: "js null coffee php kotlin", re: /(?<![\w$.])(?:it|test|describe|context|suite|specify)\.(skip|only)\b(?!\s*(?:\(|""|\.))/g, reference: true },
  { langs: "python", re: /(?<![\w.])pytest\.(?:skip|xfail)\(/g, kind: "skip", moduleLevel: true, pyFns: ["skip", "xfail"] },
  { langs: "python", re: /(?<![\w$])\w+\.skipTest\(/g, kind: "skip" },
  { langs: "python", re: /(?<![\w.])raise\s+(?:unittest\.)?SkipTest\b/g, kind: "skip" },
  // At module level, importorskip skips the module, as pytestmark does.
  { langs: "python", re: /(?<![\w.])pytest\.importorskip\(/g, kind: "skip", whole: true, module: true, pyFns: ["importorskip"] },
  { langs: "python", re: /(?<![\w.])pytest\.mark\.(?:skip|skipif|xfail)\b/g, kind: "skip", pyMark: true },
  // Expecting an assertion error inverts the assertions inside: an expected
  // failure, as JUnit's assertThrows(AssertionError.class) is.
  { langs: "python", re: /(?<![\w.])(?:pytest\.raises|(?:self|cls)\.assertRaises)\(\s*(?:\w+\.)*AssertionError\b/g, kind: "skip", existing: true },
  { langs: "go", re: /(?<![\w$])(?:[A-Za-z_]\w*\.T\(\)|t|b|tb)\.Skip(?:f|Now)?\(/g, kind: "skip" },
  { langs: "go", re: /(?<![\w$.])(?:ginkgo\.)?Skip\(/g, kind: "skip", ginkgo: true },
  { langs: "java kotlin groovy scala", re: /(?<![\w$.])(?:(?:[A-Za-z_]\w*\.)*(?:Assumptions|Assume)\.)?assume(True|False|That|NotNull|NoException)?\s*\(/g, kind: "skip", assume: true },
  // Expecting an assertion error inverts the assertion inside it: an expected
  // failure, which counts only on an existing test (status.mjs).
  { langs: "java kotlin groovy scala", re: /(?<![\w$.])(?:(?:[A-Za-z_]\w*\.)*Assertions\.)?assertThrows\s*\(\s*(?:[A-Za-z_]\w*\.)*(?:AssertionError|AssertionFailedError)(?:\.class|::class)/g, kind: "skip", existing: true },
  { langs: "kotlin", re: /(?<![\w$.])(?:assertFailsWith|shouldThrow\w*)\s*<\s*(?:[A-Za-z_]\w*\.)*(?:AssertionError|AssertionFailedError)\s*>/g, kind: "skip", existing: true },
  { langs: "csharp", re: /(?<![\w$.])Assert\.(Ignore|Inconclusive|Skip|SkipWhen|SkipUnless)\s*\(/g, kind: "skip", dotnet: true },
  { langs: "csharp", re: /(?<![\w$.])Skip\.(If|IfNot)\s*\(/g, kind: "skip", dotnet: true },
  { langs: "php", re: /(?<![\w$])markTest(?:Skipped|Incomplete)\s*\(/g, kind: "skip" },
  { langs: "php", re: /->\s*(skip|only|todo|skipOn\w+|onlyOn\w+)\s*\(/g, pest: true },
  // At a statement start: a line start, after `;`, or first in a one-line
  // block (`before { skip }`, `before do skip "wip" end`).
  { langs: "ruby", re: /(?:^|;|\{|(?<![\w$])do(?![\w$]))(?:\s*\|[^|]*\|)?\s*(?:skip|pending)(?=\s*\(|\s+""|\s*$|\s*;|\s*\}|\s+end\b|\s+(?:if|unless)\b)/g, kind: "skip", word: true },
  { langs: "swift", re: /(?<![\w$])throw\s+XCTSkip\s*\(/g, kind: "skip" },
  { langs: "swift", re: /(?<![\w$])XCTSkip(If|Unless)\s*\(/g, kind: "skip", xct: true },
].map((s) => ({ ...s, langs: new Set(s.langs.split(" ").map((l) => (l === "null" ? null : l))) }));
const DATA_KEY = /(?<![\w$.?:])(skip|only|todo)\s*:\s*true\b/g;
// Struct and object literals whose `skip: true` reads as a row key: JS, Go,
// Ruby, CoffeeScript, and Rust (fix round, stage 8). Python dicts, PHP arrays,
// C# initializers, and named arguments spell the key otherwise (ADR-0018 rules note).
const DATA_LANGS = new Set(["js", "go", "ruby", "coffee", "rust", null]);
// Calls whose arguments are expected values: an object literal passed to one,
// directly or nested in other literals, is data the test compares, not options.
const ASSERT_CALLEE = /^(?:expect\w*|assert\w*|Assert\w*|to[A-Z]\w*|\w*[Ee]qual\w*|eql?|same\w*|\w*[Mm]atch\w*|include|have_attributes|\w*[Cc]alledWith\w*|Contains|ElementsMatch|Subset)$/;
// A Rust file with a test module or a test function; elsewhere a struct's
// skip field is production data.
const RUST_TEST_MODULE = /#\[\s*(?:cfg\s*\(\s*test\s*\)|(?:\w+::)*test\s*\])/;
const GO_IGNORE = /^\s*\/\/(?:go:build|\s*\+build)\s+ignore\b/;
// Table rows: attributes that each add one case, and JUnit sources whose
// array argument lists the cases.
const PER_CASE = new Set(["InlineData", "TestCase", "DataRow", "test_case", "case"]);
const JVM_SOURCES = new Set(["ValueSource", "CsvSource"]);
// Handlers that catch an assertion failure, by language, read from the
// caught type's text; JS catches everything, and a bare C# catch does too.
// Ruby's assertion errors are Exceptions, not StandardErrors, so a bare
// rescue (and `rescue nil`) lets them through.
const CATCHES = {
  java: /(?<![\w$])(?:Throwable|Error|AssertionError|AssertionFailedError|ComparisonFailure|MultipleFailuresError)\b/,
  csharp: /^\s*$|(?<![\w$])(?:Exception|XunitException|AssertionException|AssertFailedException|UnitTestAssertException|ResultStateException)\b/,
  php: /(?<![\w$])(?:Throwable|Exception|AssertionFailedError|ExpectationFailedException)\b/,
  python: /^\s*$|(?<![\w.])(?:\w+\.)*(?:Exception|BaseException|AssertionError)\b/,
  ruby: /(?<![\w:])(?:\w+::)*(?:Exception|Assertion|ExpectationNotMetError|AssertionFailedError)\b/,
};
CATCHES.kotlin = CATCHES.groovy = CATCHES.scala = CATCHES.java;
// A handler body that swallows: nothing, pass, nil, a log or print call, or
// a jump out of the test (return, continue, break, next).
// A handler body longer than this is not read as swallowing: a swallowing
// body is a line or two, and the cap keeps nested handlers linear.
const SWALLOW_LIMIT = 2000;
const SWALLOW_STATEMENT = /^(?:|pass|\.\.\.|nil|null|None|continue|break|next|return\b.*|(?:console|logger|log|logging|LOG|LOGGER|Log|warnings|System\.(?:out|err)|Console|Debug|Trace|Rails\.logger|fmt)\b[\w.]*\s*\(.*\)|\w+\.printStackTrace\s*\(\s*\)|(?:print|println|printf|puts|p|pp|warn|echo|error_log|var_dump|NSLog|debugPrint)\b.*)$/s;
const KIND_OF = { skip: "skip", only: "focus", todo: "todo" };

const BRACKET_ONLY = /^[\s{}()[\];,]*(?:(?:end|fi|done|esac)\b[\s{}()[\];,.]*)*$/;
// Languages whose bodies are not braced.
const INDENT_BODIES = new Set(["python", "ruby", "coffee", "elixir", "shell"]);
// Languages whose if always takes its condition in parentheses.
const PAREN_IFS = new Set(["js", "java", "kotlin", "groovy", "scala", "csharp", "php", "c"]);
// PHP's elseif is an else if (hunt R1).
const GUARD = /^(else\s+if|elseif|elif|elsif|else|if|unless|case|when|switch|except|catch|rescue|default(?=\s*:))(?![\w$])/;
// The heads whose block runs only when their own condition holds.
const NEVER_RUN_HEADS = new Set(["if", "unless", "else if", "elif", "elsif"]);

// ------------------------------------------------------------- image context

class Image {
  constructor(image, path) {
    this.path = path;
    this.language = image.language === undefined ? null : image.language;
    this.family = image.family;
    this.lines = image.lines;
    this.raw = image.raw;
    const N = this.lines.length;
    this.N = N;
    this.starts = new Int32Array(N + 1);
    let total = 0;
    for (let n = 0; n < N; n++) { this.starts[n] = total; total += this.lines[n].code.length + 1; }
    this.starts[N] = total;
    this.flat = this.lines.map((l) => l.code).join("\n");
    this.brackets();
    this.literals();
  }

  brackets() {
    const { flat, N, starts } = this;
    const partner = new Int32Array(flat.length + 1).fill(-1);
    const openAt = new Int32Array(N).fill(-1);
    const stack = [];
    const OPEN = { ")": "(", "]": "[", "}": "{" };
    for (let n = 0; n < N; n++) {
      openAt[n] = stack.length ? stack[stack.length - 1] : -1;
      const end = starts[n + 1] - 1;
      for (let i = starts[n]; i < end; i++) {
        const c = flat.charCodeAt(i);
        if (c === 40 || c === 91 || c === 123) stack.push(i);
        else if (c === 41 || c === 93 || c === 125) {
          const want = OPEN[flat[i]];
          let k = stack.length - 1;
          const floor = Math.max(0, stack.length - 4);
          while (k >= floor && flat[stack[k]] !== want) k--;
          if (k < floor) continue;
          const open = stack[k];
          stack.length = k;
          partner[open] = i;
          partner[i] = open;
        }
      }
    }
    this.partner = partner;
    this.openAt = openAt;
  }

  literals() {
    const { N, lines } = this;
    const from = new Int32Array(N).fill(-1);
    for (let n = 0; n < N; n++) {
      for (const s of lines[n].strings) {
        let newlines = 0;
        for (let k = s.indexOf("\n"); k >= 0; k = s.indexOf("\n", k + 1)) newlines++;
        for (let m = n + 1; m <= n + newlines && m < N; m++) if (from[m] < 0) from[m] = n;
      }
    }
    // A line that starts inside a bracket or a literal opened on line L does
    // not close a declaration whose head is on line L or earlier.
    this.contLimit = new Int32Array(N).fill(-1);
    for (let n = 0; n < N; n++) {
      const bracket = this.openAt[n] >= 0 ? this.lineOf(this.openAt[n]) : -1;
      this.contLimit[n] = Math.max(bracket, from[n]);
    }
  }

  lineOf(offset) {
    let lo = 0;
    let hi = this.N - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  lineEnd(n) { return this.starts[n + 1] - 1; }

  // The value of the string placeholder whose first quote is at `offset`: the
  // k-th value of its line, k being the placeholders left of it. Each line's
  // placeholder columns are found once and searched, so a line holding many
  // strings costs linear time, not a rescan per placeholder.
  stringAt(offset) {
    const n = this.lineOf(offset);
    const cols = this.placeholders(n);
    const col = offset - this.starts[n];
    let lo = 0;
    let hi = cols.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cols[mid] < col) lo = mid + 1; else hi = mid;
    }
    const s = this.lines[n].strings[lo];
    return s === undefined ? "" : s;
  }

  placeholders(n) {
    if (!this.placeholderCache) this.placeholderCache = new Map();
    let cols = this.placeholderCache.get(n);
    if (cols === undefined) {
      const code = this.lines[n].code;
      const found = [];
      for (let i = code.indexOf("\"\""); i >= 0; i = code.indexOf("\"\"", i + 2)) found.push(i);
      cols = Int32Array.from(found);
      this.placeholderCache.set(n, cols);
    }
    return cols;
  }

  // Flat text [a, b) with each string placeholder replaced by its JSON value.
  text(a, b) {
    const slice = this.flat.slice(a, b);
    if (!slice.includes("\"\"")) return slice;
    let out = "";
    let last = 0;
    for (let i = slice.indexOf("\"\""); i >= 0; i = slice.indexOf("\"\"", i + 2)) {
      out += slice.slice(last, i) + JSON.stringify(this.stringAt(a + i));
      last = i + 2;
    }
    return out + slice.slice(last);
  }

  // Normalized code of [a, b), strings kept.
  norm(a, b) {
    const slice = this.flat.slice(a, b);
    const values = [];
    for (let i = slice.indexOf("\"\""); i >= 0; i = slice.indexOf("\"\"", i + 2)) values.push(JSON.stringify(this.stringAt(a + i)));
    let k = 0;
    return squeeze(slice).replace(/""/g, () => values[k++] || "\"\"");
  }

  // A line's normalized code as a key: past LINE_KEY characters, a digest of
  // it, so many markers on one long line do not each carry the line.
  lineKey(n) {
    if (!this.keyCache) this.keyCache = new Map();
    let key = this.keyCache.get(n);
    if (key === undefined) {
      key = this.lineNorm(n);
      if (key.length > LINE_KEY) key = "#" + createHash("sha1").update(key).digest("hex").slice(0, 16);
      this.keyCache.set(n, key);
    }
    return key;
  }

  lineNorm(n) {
    if (n < 0) return "";
    if (!this.normCache) this.normCache = new Map();
    let text = this.normCache.get(n);
    if (text === undefined) { text = this.norm(this.starts[n], this.lineEnd(n)); this.normCache.set(n, text); }
    return text;
  }

  condition(a, b) {
    const slice = this.flat.slice(a, b);
    const values = [];
    for (let i = slice.indexOf("\"\""); i >= 0; i = slice.indexOf("\"\"", i + 2)) values.push(JSON.stringify(this.stringAt(a + i)));
    let k = 0;
    return normalizeCondition(slice).replace(/""/g, () => values[k++] || "\"\"");
  }

  skipSpace(offset, limit = this.flat.length) {
    let i = offset;
    while (i < limit && /\s/.test(this.flat[i])) i++;
    return i;
  }

  // The close of the bracket at `open`, or the end of its line when unmatched.
  closeOf(open) {
    const p = this.partner[open];
    return p >= 0 ? p : this.lineEnd(this.lineOf(open));
  }

  // Top-level argument ranges of the call whose opening bracket is at `open`.
  // A trailing comma (Prettier's, on a call broken over lines) adds no
  // argument.
  args(open) {
    const close = this.closeOf(open);
    const out = [];
    let from = open + 1;
    for (let i = open + 1; i < close; i++) {
      const c = this.flat[i];
      if ((c === "(" || c === "[" || c === "{") && this.partner[i] > i) { i = this.partner[i]; continue; }
      if (c === ",") { out.push(this.trim(from, i)); from = i + 1; }
    }
    const last = this.trim(from, close);
    if (last[1] > last[0]) out.push(last);
    return out;
  }

  // How many elements the literal at `open` lists, a trailing comma aside.
  elements(open) {
    return this.args(open).filter((r) => r[1] > r[0]).length;
  }

  trim(a, b) {
    let x = a;
    let y = b;
    while (x < y && /\s/.test(this.flat[x])) x++;
    while (y > x && /\s/.test(this.flat[y - 1])) y--;
    return [x, y];
  }

  slice(range) { return this.flat.slice(range[0], range[1]); }
}

// A string or template literal argument: a placeholder plus any template holes.
const isString = (code) => /^""(?:\$\{[^]*\})?$/.test(code);

// ------------------------------------------------------------- the model

export function model(image, path) {
  const img = new Image(image, String(path));
  let m = new Model(img);
  m.run();
  // A function that passes its first parameter to a test call as the title
  // is a wrapper: a call to it with a title is a test with the markers of the
  // calls inside it. Finding one takes the first pass's declarations, so the
  // image is read again with the wrappers known.
  const wrappers = m.wrappers();
  if (wrappers.length) {
    m = new Model(img, wrappers);
    m.run();
  }
  return m.result();
}

// Test functions per scope in Python and Ruby, where a later def of a name
// replaces the earlier one: scope and name to { name, count, line }, count
// being the most definitions of the name that run together and line the
// last definition's head. Definitions in branches that exclude each other
// (if, elif, and else; except arms; case arms) run apart, so a test defined
// once per Python version or per platform counts once (final fixes, stage 2).
const DEF_HEAD = /^\s*(?:async\s+)?def\s/;
const CHAIN_OPEN = { python: /^(?:(if|try)\b|(case)\b(?!\s*=))/, ruby: /^(?:(if|unless)\b|(begin|case)\b)/ };
// An arm continues the chain of the line above it at its column. An else
// after a try's handlers runs with the try body, and finally or ensure runs
// with every arm, so it ends the chain.
const CHAIN_ARM = /^(elif|elsif|else|except|rescue|when|in|case|finally|ensure)\b(?!\s*=)/;
export function definitions(scanned, result) {
  if (result.language !== "python" && result.language !== "ruby") return null;
  const lines = scanned.lines;
  // One pass with a stack of open lines. Each line's branch is the node of
  // the innermost arm around it: { id, chain, arm, parent }.
  const branchOf = new Array(lines.length).fill(null);
  const stack = [];
  let ids = 0;
  for (let k = 0; k < lines.length; k++) {
    const column = lines[k].column;
    if (column < 0) continue;
    while (stack.length && stack[stack.length - 1].column > column) stack.pop();
    const prev = stack.length && stack[stack.length - 1].column === column ? stack.pop() : null;
    const outer = stack.length ? stack[stack.length - 1].inner : null;
    branchOf[k] = outer;
    const code = (lines[k].code || "").trimStart();
    let inner = outer;
    let chain = null;
    const arm = CHAIN_ARM.exec(code);
    if (arm && prev && prev.chain) {
      const word = arm[1];
      if (word === "finally" || word === "ensure") chain = null;
      else {
        chain = prev.chain;
        inner = { id: ++ids, chain: chain.line, arm: chain.kind === "try" && word === "else" ? "body" : k, parent: outer };
      }
    } else {
      const open = CHAIN_OPEN[result.language].exec(code);
      if (open) {
        const kind = open[1] === "try" || open[2] === "begin" ? "try" : open[2] === "case" ? "case" : "if";
        chain = { kind, line: k };
        inner = { id: ++ids, chain: k, arm: kind === "try" ? "body" : k, parent: outer };
      }
    }
    stack.push({ column, chain, inner });
  }
  const groups = new Map();
  for (const decl of result.decls) {
    if (decl.kind !== "test" || !decl.name || !DEF_HEAD.test(lines[decl.line - 1].code)) continue;
    const parent = decl.parent >= 0 ? result.decls[decl.parent] : null;
    const key = (parent ? parent.qname || parent.name || "?" : "") + "\0" + decl.name;
    if (!groups.has(key)) groups.set(key, { name: decl.name, nodes: [], line: decl.line });
    const group = groups.get(key);
    group.nodes.push(branchOf[decl.line - 1]);
    group.line = decl.line;
  }
  const out = new Map();
  for (const [key, { name, nodes, line }] of groups) out.set(key, { name, count: nodes.length > 1 ? runTogether(nodes) : nodes.length, line });
  return out;
}

// The most of these definitions that run together: each node's own count
// plus, per chain under it, the best arm's total, summed from the deepest
// node up (a child's id is above its parent's).
function runTogether(nodes) {
  const own = new Map();
  const seen = new Set();
  for (const node of nodes) {
    own.set(node, (own.get(node) || 0) + 1);
    for (let n = node; n && !seen.has(n); n = n.parent) seen.add(n);
  }
  const arms = new Map(); // node (null for the top) -> chain -> arm -> total
  const add = (node, chain, arm, total) => {
    if (!arms.has(node)) arms.set(node, new Map());
    const chains = arms.get(node);
    if (!chains.has(chain)) chains.set(chain, new Map());
    const byArm = chains.get(chain);
    byArm.set(arm, (byArm.get(arm) || 0) + total);
  };
  const totalOf = (node) => {
    let total = own.get(node) || 0;
    for (const byArm of (arms.get(node) || new Map()).values()) total += Math.max(...byArm.values());
    return total;
  };
  for (const node of [...seen].sort((a, b) => b.id - a.id)) add(node.parent, node.chain, node.arm, totalOf(node));
  return totalOf(null);
}

class Model {
  constructor(img, wrappers = EMPTY) {
    this.img = img;
    this.lang = img.language;
    this.decls = [];
    this.markers = [];
    this.constraints = [];
    this.headsOn = new Map(); // line -> decl indexes on it
    this.innermost = new Int32Array(img.N).fill(-1);
    this.optionSpans = []; // [a, b) ranges already read as test call options
    this.optionIdents = new Map(); // identifier -> decl indexes passing it as options
    this.annotationSpans = []; // [a, b) ranges of annotations
    this.playwright = []; // Playwright statement forms found among call heads
    this.pyImports = this.lang === "python" ? pythonImports(img) : null;
    this.pyAliases = this.lang === "python" ? pythonAliases(img, this.pyImports) : new Map();
    this.moduleUses = [];
    this.ginkgo = this.lang === "go" && img.lines.some((l) => l.strings.some((s) => GINKGO_IMPORT.test(s)));
    // Kotest's other spec calls are read only in a file that imports Kotest,
    // so Cucumber's Kotlin step definitions (`Given("...") { }`) are no tests.
    this.kotest = this.lang === "kotlin" && /(?<![\w.])import\s+io\.kotest\./.test(img.flat);
    // Names that stand for a test call: `const itDb = DB ? it : it.skip`,
    // and wrapper functions found by a first pass (model()).
    this.aliases = this.lang === "js" || this.lang === null ? new Map([...jsAliases(img), ...wrappers]) : new Map();
    for (const name of this.aliases.keys()) if (TEST_CALL_WORD.test(name)) this.aliases.delete(name);
    // Any called name, looked up in the map, with a skip, only, or todo
    // member (`tt.skip(...)` through `const tt = test`).
    this.aliasRe = this.aliases.size ? /(?<![\w$.\\>:])([A-Za-z_$][\w$]*)(?:\.(skip|only|todo))?(?=\s*\()/g : null;
  }

  // -------------------------------------------------------- pass over lines

  run() {
    const { img } = this;
    const stack = [];
    let run = null; // the pending annotation run: { items, line, target }
    // Open #if regions, outermost first: { line, run, before }, run being
    // the branch's condition and before the conditions of earlier branches.
    const regions = [];
    let resume = -1;
    let resumed = -1; // where a line is read again after a group's `{`
    for (let n = 0; n < img.N; n++) {
      const line = img.lines[n];
      const lineStart = img.starts[n];
      if (line.constraint && resume <= lineStart) this.constraint(n, line.constraint);
      if (line.column < 0) { this.innermost[n] = stack.length ? stack[stack.length - 1] : -1; continue; }
      if (resume > lineStart) {
        this.innermost[n] = stack.length ? stack[stack.length - 1] : -1;
        if (resume >= img.lineEnd(n)) continue;
      } else {
        const code = line.code;
        if ((this.lang === "csharp" || this.lang === "c") && /^\s*#\s*(?:if|ifdef|ifndef|else|elif|endif)\b/.test(code)) {
          this.directive(n, regions);
          this.innermost[n] = stack.length ? stack[stack.length - 1] : -1;
          continue;
        }
        if (!BRACKET_ONLY.test(code)) {
          const limit = img.contLimit[n];
          while (stack.length) {
            const top = this.decls[stack[stack.length - 1]];
            if (top.line <= limit || line.column > top.indent) break;
            top.end = this.lastInside(top, n);
            stack.pop();
          }
        }
        this.innermost[n] = stack.length ? stack[stack.length - 1] : -1;
      }
      const from = resume > lineStart ? resume : lineStart + Math.max(0, line.code.search(/\S/));
      resume = -1;
      // Annotations at the statement start, possibly continuing a run.
      let at = from;
      const parsed = this.annotations(at);
      if (parsed) {
        if (!run) run = { items: [], line: n };
        run.items.push(...parsed.items);
        at = parsed.end;
        const endLine = img.lineOf(Math.max(at - 1, from));
        if (img.skipSpace(at, img.lineEnd(endLine)) >= img.lineEnd(endLine)) {
          if (endLine > n) resume = img.lineEnd(endLine);
          continue;
        }
        at = img.skipSpace(at, img.lineEnd(endLine));
        if (endLine > n) {
          for (let k = n + 1; k <= endLine; k++) this.innermost[k] = this.innermost[n];
          resume = at;
          n = endLine - 1; // the rest of endLine is read on the next turn
          continue;
        }
      }
      const added = this.heads(n, at, run, from === resumed);
      if (run) {
        this.annotationMarkers(run, n);
        run = null;
      }
      let inner = -1;
      for (const index of added) {
        const d = this.decls[index];
        if (this.gates(index)) {
          this.headGuard(index, n);
          for (const region of regions) {
            // A region whose code never compiles (#if false) skips the test
            // for good; another one skips it where its condition fails.
            const active = joinAll([...region.before.map(negate), region.run]);
            if (active === null) continue;
            const skip = negate(active);
            const existing = classifyCondition(skip) === "conditional";
            this.addMarker({ kind: "skip", form: "annotation", line: region.line, owner: index, condition: skip, existing, at: img.starts[region.line] });
          }
        }
        if (d.open) stack.push(index);
        else d.end = n;
        if (d.kind === "group" && d.bodyOpen > at && img.flat[d.bodyOpen] === "{" && img.lineOf(d.bodyOpen) === n) inner = d.bodyOpen + 1;
      }
      // A group whose body opens on its head line, with more code after the
      // `{` (`public class T { [Fact] public void A() { } }`): read the rest
      // of the line again from there, for the members it declares.
      if (inner > 0 && !INDENT_BODIES.has(this.lang)) {
        const next = img.skipSpace(inner, img.lineEnd(n));
        if (next < img.lineEnd(n) && !BRACKET_ONLY.test(img.flat.slice(next, img.lineEnd(n)))) {
          resume = next;
          resumed = next;
          n--;
        }
      }
    }
    if (run) { run.target = -1; this.annotationMarkers(run, img.N); }
    for (const index of stack) this.decls[index].end = this.lastInside(this.decls[index], img.N);
    this.earlyReturns();
    this.collection();
    this.blocks = this.findBlocks();
    this.statementMarkers();
    this.dataMarkers();
    this.qualify();
    this.calls();
  }

  // A C# or C preprocessor line: open, switch, or close an #if region. Each
  // branch keeps the conditions of the branches before it, so a test under
  // #else of `#if X` compiles only where X fails.
  directive(n, regions) {
    const m = /^#\s*(if|ifdef|ifndef|elif|else|endif)\b(.*)$/.exec(this.img.lines[n].code.trim());
    if (!m) return;
    const expr = m[2].trim();
    const cond = expr ? normalizeCondition(expr) : null;
    if (m[1] === "if" || m[1] === "ifdef") regions.push({ line: n, run: cond, before: [] });
    else if (m[1] === "ifndef") regions.push({ line: n, run: cond === null ? null : negate(cond), before: [] });
    else if (!regions.length) return;
    else if (m[1] === "endif") regions.pop();
    else {
      const top = regions[regions.length - 1];
      if (top.run !== null) top.before.push(top.run);
      top.run = m[1] === "elif" ? cond : null;
      top.line = n;
    }
  }

  // The last line of decl d's scope when line n closes it: the last code line
  // before n at or past its head line's column, or its head line.
  lastInside(d, n) {
    const { img } = this;
    for (let k = n - 1; k > d.line; k--) {
      const column = img.lines[k].column;
      if (column >= d.indent) return k;
    }
    return d.line;
  }

  // -------------------------------------------------------- annotations

  // Parse a run of annotations starting at `at`. Returns { items, end }, or
  // null when none starts there.
  annotations(at) {
    const { img } = this;
    const items = [];
    let i = at;
    for (;;) {
      const item = this.annotation(i);
      if (!item) break;
      items.push(item);
      const lineEnd = img.lineEnd(img.lineOf(item.end - 1 >= i ? item.end - 1 : i));
      i = img.skipSpace(item.end, lineEnd);
      if (i >= lineEnd) { i = item.end; break; }
    }
    if (!items.length) return null;
    for (const item of items) this.annotationSpans.push([item.at, item.end]);
    return { items, end: i };
  }

  annotation(at) {
    const { img, lang } = this;
    const f = img.flat;
    if (f[at] === "@" && (lang === "python" || lang === "java" || lang === "kotlin" || lang === "groovy" || lang === "scala" ||
      lang === "swift" || lang === "js" || lang === null)) {
      const m = /^@([A-Za-z_][\w.:]*)/.exec(f.slice(at, at + 200));
      if (!m) return null;
      let end = at + m[0].length;
      let args = null;
      if (f[end] === "(") { args = end; end = img.closeOf(end) + 1; }
      return { at, end, path: m[1], name: m[1].split(/[.:]/).pop(), args, style: "at" };
    }
    if (f[at] === "#" && f[at + 1] === "[" && (lang === "rust" || lang === "php")) {
      const end = img.closeOf(at + 1) + 1;
      return { at, end, inner: [at + 2, end - 1], style: "hash" };
    }
    if (f[at] === "[" && lang === "csharp" && /^\[\s*[A-Za-z_]/.test(f.slice(at, at + 40))) {
      const end = img.closeOf(at) + 1;
      return { at, end, inner: [at + 1, end - 1], style: "bracket" };
    }
    return null;
  }

  // Split a bracketed attribute ([Test, Ignore("x")], #[cfg_attr(...)]) into
  // its items: { name, path, args (offset of "(" or null), at, end }.
  attributeItems(item) {
    const { img } = this;
    if (item.style === "at") return [item];
    const out = [];
    const [a, b] = item.inner;
    let from = a;
    const push = (x, y) => {
      const [s, e] = img.trim(x, y);
      const m = /^\\?([A-Za-z_][\w:\\]*)/.exec(img.flat.slice(s, e));
      if (!m) return;
      const open = img.flat.indexOf("(", s);
      out.push({ at: s, end: e, path: m[1], name: m[1].split(/::|\\/).pop(), args: open >= 0 && open < e ? open : null, style: item.style });
    };
    for (let i = a; i < b; i++) {
      const c = img.flat[i];
      if ((c === "(" || c === "[" || c === "{") && img.partner[i] > i) { i = img.partner[i]; continue; }
      if (c === ",") { push(from, i); from = i + 1; }
    }
    push(from, b);
    return out;
  }

  // Annotation markers of a finished run; run.target is a decl index or -1.
  annotationMarkers(run, targetLine) {
    const { img } = this;
    const target = run.target >= 0 ? run.target : null;
    const targetLineN = target !== null ? this.decls[target].line : targetLine;
    for (const raw of run.items) {
      for (const item of this.attributeItems(raw)) {
        for (const found of this.annotationVocabulary(item)) {
          if (found.uses) {
            // usefixtures: the target requests the fixtures as if by parameter.
            if (target !== null) (this.decls[target].uses ||= []).push(...found.uses);
            continue;
          }
          // A gate or an expected failure acts only on a test or a group: a
          // #[cfg(unix)] helper or import is platform code, not a skip.
          if (found.existing && !this.gates(target)) continue;
          const at = found.at !== undefined ? found.at : item.at;
          this.addMarker({
            kind: found.kind, form: "annotation", line: img.lineOf(at), owner: target, condition: found.condition || null,
            target: targetLineN < img.N ? targetLineN : -1, at, row: found.row, existing: found.existing,
          });
        }
      }
    }
  }

  // Whether decl `index` (or null) is a test or a group, which a gate acts on.
  gates(index) {
    return index !== null && index >= 0 && (this.decls[index].kind === "test" || this.decls[index].kind === "group");
  }

  // The markers one annotation item makes: [{ kind, condition, existing }].
  annotationVocabulary(item) {
    const { img, lang } = this;
    const args = item.args !== null ? img.args(item.args) : [];
    const argText = item.args !== null ? img.flat.slice(item.args, img.closeOf(item.args) + 1) : "";
    const out = [];
    const name = item.name;
    if (lang === "python") {
      // A module-level alias applies as the mark it names (`@broken` after
      // `broken = pytest.mark.skip(...)`), with the alias's arguments when it
      // holds a call, else the decorator's own.
      const alias = this.pyAliases.get(item.path);
      const found = alias ? this.pyMarkers(alias.path, alias.args !== null ? alias.args : item.args) : this.pyMarkers(item.path, item.args);
      if (found.length || item.args === null) return found;
      // Marks inside a decorator's arguments: pytest.param(..., marks=pytest.mark.skip),
      // or marks=broken through an alias. Each is a row marker at its own
      // row: it skips that row's case, not the test, so one skipped row does
      // not hide another (status.mjs).
      const re = this.pyRowMark();
      const base = item.args;
      for (let mm = re.exec(argText); mm; mm = re.exec(argText)) {
        const at = base + mm.index;
        if (mm[1] !== undefined) {
          const open = at + mm[0].length;
          const condition = mm[1] !== "skip" && img.flat[open] === "(" ? this.positionalOrKeyword(img.args(open), "condition") : null;
          out.push({ kind: "skip", condition, at, row: true });
        } else {
          const a = this.pyAliases.get(mm[2]);
          const open = img.skipSpace(at + mm[0].length);
          const own = img.flat[open] === "(" ? open : null;
          for (const mk of this.pyMarkers(a.path, a.args !== null ? a.args : own)) if (mk.kind) out.push({ ...mk, at, row: true });
        }
      }
      return out;
    }
    if (lang === "java" || lang === "kotlin" || lang === "groovy" || lang === "scala") {
      if (name === "Disabled" || name === "Ignore" || name === "Ignored" || name === "PendingFeature") out.push({ kind: "skip" });
      else if (name === "Test") {
        if (/\benabled\s*=\s*false\b/.test(argText)) out.push({ kind: "skip" });
        // JUnit 4's and TestNG's expected exception: an expected failure.
        if (/\bexpected(?:Exceptions)?\s*=/.test(argText)) out.push({ kind: "skip", existing: true });
      } else if (/^(?:Disabled|Enabled)(?:On|If)\w*$/.test(name) || name === "IgnoreIf" || name === "Requires") {
        out.push({ kind: "skip", condition: img.condition(item.at + 1, item.args !== null ? img.closeOf(item.args) + 1 : item.end) });
      } else if (name === "IgnoreRest") out.push({ kind: "focus" });
      return out;
    }
    if (lang === "rust") {
      const inner = img.flat.slice(item.at, item.end).replace(/\s+/g, "");
      if (/^ignore(?:=""|$)/.test(inner)) out.push({ kind: "skip" });
      else if (name === "cfg_attr" && args.length >= 2 && args.slice(1).some((r) => /^ignore\s*(?:=\s*""\s*)?$/.test(img.slice(r)))) {
        out.push({ kind: "skip", condition: img.condition(...args[0]) });
      } else if (inner === "cfg(any())" || inner === "cfg(FALSE)") out.push({ kind: "skip" });
      // A cfg gate other than cfg(test) compiles the test only where its
      // predicate holds: skipped where it does not.
      else if (name === "cfg" && args.length === 1 && inner !== "cfg(test)") out.push({ kind: "skip", condition: negate(img.condition(...args[0])), existing: true });
      else if (name === "should_panic") out.push({ kind: "skip", existing: true });
      return out;
    }
    if (lang === "csharp") {
      if (name === "Ignore" || name === "Explicit") out.push({ kind: "skip" });
      // xUnit's Skip =, and NUnit's per-case Ignore =, IgnoreReason =, and
      // Explicit = true.
      else if (args.some((r) => /^(?:Skip|Ignore|IgnoreReason)\s*=|^Explicit\s*=\s*true$/.test(img.slice(r)))) out.push({ kind: "skip" });
      return out;
    }
    if (lang === "php") {
      // PHPUnit's #[RequiresPhp(...)], #[RequiresOperatingSystem(...)], and
      // the rest skip the test where the requirement is not met.
      if (/^Requires[A-Z]\w*$/.test(name)) out.push({ kind: "skip", condition: negate(img.condition(item.at, item.end)), existing: true });
      return out;
    }
    return out;
  }

  // The markers a Python decorator path makes with the call at `open` (or
  // none): [{ kind, condition }], or [{ uses }] for usefixtures, which names
  // fixtures the target requests as if it took them as parameters.
  pyMarkers(path, open) {
    const { img } = this;
    const imported = this.pyImports;
    const args = open !== null && open !== undefined ? img.args(open) : [];
    const mark = pytestMark(path, imported);
    const word = unittestWord(path, imported);
    if (mark === "skip" || word === "skip" || word === "expectedFailure") return [{ kind: "skip" }];
    if (mark === "skipif" || mark === "xfail") return [{ kind: "skip", condition: this.positionalOrKeyword(args, "condition") }];
    if (word === "skipIf") return [{ kind: "skip", condition: args.length ? img.condition(...args[0]) : null }];
    if (word === "skipUnless") return [{ kind: "skip", condition: args.length ? negate(img.condition(...args[0])) : null }];
    if (mark === "usefixtures") {
      const uses = args.filter((r) => img.slice(r) === "\"\"").map((r) => img.stringAt(r[0]));
      return uses.length ? [{ uses }] : [];
    }
    return [];
  }

  // The pattern of a skip mark inside a decorator's arguments: a mark path
  // (group 1, the mark) or an alias of a skip mark (group 2).
  pyRowMark() {
    if (!this.rowMarkRe) {
      const imported = this.pyImports;
      const owners = [...imported.pytestNames].map((p) => p + String.raw`\.mark`);
      owners.push(...imported.markNames);
      const names = [...this.pyAliases].filter(([, a]) => pytestMark(a.path, imported) !== "usefixtures").map(([name]) => name);
      let source = String.raw`(?<![\w.])(?:${owners.join("|")})\.(skip|skipif|xfail)\b`;
      if (names.length) source += String.raw`|(?<![\w.])(${names.join("|")})(?![\w.])`;
      this.rowMarkRe = new RegExp(source, "g");
    }
    this.rowMarkRe.lastIndex = 0;
    return this.rowMarkRe;
  }

  // pytest's condition argument: the first positional one, or condition=. A
  // string condition is code pytest evaluates, so its text is the condition.
  positionalOrKeyword(args, keyword) {
    const { img } = this;
    const read = (a, b) => {
      const [x, y] = img.trim(a, b);
      return img.flat.slice(x, y) === "\"\"" ? normalizeCondition(img.stringAt(x)) : img.condition(x, y);
    };
    for (const r of args) {
      const text = img.slice(r);
      const kw = /^([A-Za-z_]\w*)\s*=(?!=)/.exec(text);
      if (!kw) return read(...r);
      if (kw[1] === keyword) return read(r[0] + kw[0].length, r[1]);
    }
    return null;
  }

  isTestAnnotation(item) {
    if (item.style === "at" && this.lang === "python") return false;
    if (TEST_ANNOTATIONS.has(item.name)) return true;
    return item.style === "hash" && this.lang === "rust" && /(?:^|::)test$/.test(item.path);
  }

  isHookAnnotation(item) {
    if (this.lang === "python") {
      return /(?:^|\.)fixture$/.test(item.path) && item.args !== null &&
        /\bautouse\s*=\s*True\b/.test(this.img.flat.slice(item.args, this.img.closeOf(item.args)));
    }
    return HOOK_ANNOTATION.test(item.name);
  }

  // -------------------------------------------------------- heads

  // Parse the heads on line n from offset `at`; returns the new decl indexes.
  // inside: the line is read again after a group's `{` on it, where only a
  // statement head is new (call heads were read with the whole line).
  heads(n, at, run, inside = false) {
    const { img, lang } = this;
    const added = [];
    const end = img.lineEnd(n);
    const rest = img.flat.slice(at, end);
    const items = run ? run.items.flatMap((item) => this.attributeItems(item)) : EMPTY;
    const statement = this.statementHead(n, at, rest, items.length > 0);
    if (statement) {
      const index = this.addDecl(statement, n, items, run);
      added.push(index);
      if (run) run.target = index;
      if (lang === "php") this.phpDocRequires(run ? run.line : n, index);
    }
    if (!inside && (CALL_LANGS.has(lang) || lang === "ruby" || (lang === "go" && this.ginkgo))) {
      for (const head of this.callHeads(n, at, rest)) {
        if (head.statement) { this.playwright.push(head); continue; }
        const index = this.addDecl(head, n, EMPTY, null);
        added.push(index);
        if (run && run.target === undefined && head.at === at) run.target = index;
        // A test call under an if or else, or after && or ?, is declared
        // with its markers only on that branch: the guards are their condition.
        const guard = head.markers.length ? joinAll(this.guards(n, head.at, this.decls[index].parent)) : null;
        for (const mk of head.markers) {
          const condition = guard === null ? mk.condition : joinAll([guard, mk.condition === undefined ? null : mk.condition]);
          this.addMarker({ ...mk, condition, owner: index, form: mk.form || "call", line: mk.line !== undefined ? mk.line : n, at: mk.at !== undefined ? mk.at : head.at });
        }
      }
    }
    if (run && run.target === undefined) run.target = -1;
    return added;
  }

  // A function, method, or group head at the statement start, or null.
  statementHead(n, at, rest, annotated) {
    const { img, lang } = this;
    const group = GROUP_HEAD.exec(rest);
    if (group && !(lang === "ruby" && /^class\s*<</.test(rest))) {
      const after = rest.slice(group[0].length);
      let name = null;
      if (group[1] === "impl") {
        const m = /^(?:\s*<[^{]*?>)?\s+([^{]+?)\s*(?:\{|where\b|$)/.exec(after);
        if (m) {
          const target = m[1].split(/\s+for\s+/).pop();
          name = target.replace(/<.*$/, "").trim() || null;
        }
      } else {
        const m = /^\s+([A-Za-z_]\w*(?:(?:::|\.)[A-Za-z_]\w*)*)/.exec(after);
        name = m ? m[1] : (group[1] === "object" && /companion\s+object/.test(group[0]) ? "Companion" : null);
      }
      return this.shapeHead({ kind: "group", name, at, n, nameEnd: at + group[0].length });
    }
    for (const re of FUNCTION_HEADS[lang] || EMPTY) {
      const m = re.exec(rest);
      if (!m) continue;
      let name = m[m.length - 1];
      let receiver = null;
      if (lang === "go" && m[1]) receiver = (m[1].match(/([A-Za-z_]\w*)\s*$/) || [])[1] || null;
      const nameAt = at + m[0].length - name.length;
      if (name === "\"\"") name = img.stringAt(nameAt);
      else if (name.startsWith("`")) name = name.slice(1, -1);
      return this.shapeHead({ kind: "function", name, at, n, nameEnd: at + m[0].length, receiver });
    }
    if (lang === "js" || lang === null) {
      const m = JS_ARROW_HEAD.exec(rest);
      if (m) {
        let i = at + m[0].length;
        let fn = false;
        if (img.flat.startsWith("function", i)) fn = true;
        else {
          if (img.flat[i] === "(") i = img.closeOf(i) + 1;
          else { const id = /^[A-Za-z_$][\w$]*/.exec(img.flat.slice(i, i + 100)); if (id) i += id[0].length; else i = -1; }
          if (i > 0) {
            i = img.skipSpace(i);
            const type = /^:\s*[^=]*?(?==>)/.exec(img.flat.slice(i, i + 200));
            if (type) i += type[0].length;
            fn = img.flat.startsWith("=>", i);
          }
        }
        if (fn) return this.shapeHead({ kind: "function", name: m[1], at, n, nameEnd: at + m[0].length });
      }
    }
    if (TYPED_LANGS.has(lang)) {
      const m = TYPED_HEAD.exec(rest);
      if (m && !NOT_TYPES.has(m[2]) && (annotated || m[1].trim() || m[2] === "void")) {
        let name = m[3];
        if (name === "\"\"") name = img.stringAt(at + m[0].lastIndexOf("\"\""));
        return this.shapeHead({ kind: "function", name, at, n, nameEnd: at + m[0].length - 1 });
      }
    }
    return null;
  }

  // Body span and openness of a statement head.
  shapeHead(head) {
    const { img, lang } = this;
    const end = img.lineEnd(head.n);
    let i = head.nameEnd;
    // Skip generics and a parameter list.
    const paren = img.flat.indexOf("(", i);
    if (head.kind === "function" && paren >= 0 && paren < end && /^[\s\w<>,.?:[\]`'&*]*$/.test(img.flat.slice(i, paren))) {
      head.params = paren;
      i = img.closeOf(paren) + 1;
    }
    head.bodyOpen = -1;
    head.bodyClose = -1;
    if (lang === "python" || lang === "ruby" || lang === "elixir" || lang === "coffee" || lang === "shell") {
      head.bodyOpen = Math.min(i, end);
      head.open = true;
      return head;
    }
    const brace = img.flat.indexOf("{", i);
    if (brace >= 0 && brace < end) {
      head.bodyOpen = brace;
      head.bodyClose = img.partner[brace];
      head.open = head.bodyClose < 0 || head.bodyClose > end;
    } else head.open = true;
    return head;
  }

  // Call heads (it, test, describe, hooks, RSpec, Kotest strings) on line n.
  callHeads(n, at, rest) {
    const { img, lang } = this;
    const out = [];
    if (lang === "ruby") {
      const m = RUBY_CALL.exec(rest);
      if (m) out.push(this.rubyHead(n, at, m));
      return out.filter(Boolean);
    }
    if (lang === "coffee") {
      const m = COFFEE_CALL.exec(rest);
      if (m && !/^\s*\(/.test(rest.slice(m[0].length))) out.push(this.rubyHead(n, at, [m[0], "", m[1]]));
    }
    if (lang === "go") {
      GINKGO_CALL.lastIndex = 0;
      for (let m = GINKGO_CALL.exec(rest); m; m = GINKGO_CALL.exec(rest)) out.push(this.ginkgoHead(n, at + m.index, at + m.index + m[0].length, m));
      return out.filter(Boolean);
    }
    if (lang === "kotlin" && /^""\s*(?:\{|-\s*\{|\.config\s*\()/.test(rest)) out.push(this.kotestString(n, at));
    const callRe = lang === "kotlin" ? KOTLIN_CALL : JS_CALL;
    callRe.lastIndex = 0;
    for (let m = callRe.exec(rest); m; m = callRe.exec(rest)) {
      const head = this.jsHead(n, at + m.index, m[1], m[2]);
      if (head) out.push(head);
    }
    // node:test's subtest: t.test(title, [options], fn) on the context a
    // test callback takes, read as a test call from its `test` word.
    if (callRe === JS_CALL && rest.includes(".test")) {
      CONTEXT_TEST.lastIndex = 0;
      for (let m = CONTEXT_TEST.exec(rest); m; m = CONTEXT_TEST.exec(rest)) {
        if (!this.contextNamed(n, at + m.index, m[1])) continue;
        const head = this.jsHead(n, at + m.index + m[0].length - "test".length, "test", "");
        if (head) out.push(head);
      }
    }
    if (this.aliasRe) {
      const re = this.aliasRe;
      re.lastIndex = 0;
      for (let m = re.exec(rest); m; m = re.exec(rest)) {
        if (!this.aliases.has(m[1])) continue;
        const head = this.aliasHead(n, at + m.index, m[1], m[2]);
        if (head) out.push(head);
      }
      if (out.length > 1) out.sort((x, y) => x.at - y.at);
    }
    return out.filter(Boolean);
  }

  // A call through a test-call alias or wrapper with a title: a test or
  // group with the alias's markers, and the member's when one is called.
  aliasHead(n, at, name, member) {
    const { img } = this;
    const alias = this.aliases.get(name);
    const open = img.skipSpace(at + name.length + (member ? member.length + 1 : 0));
    if (img.flat[open] !== "(") return null;
    const args = img.args(open);
    if (!args.length || !isString(img.slice(args[0]))) return null;
    const close = img.partner[open];
    return {
      kind: alias.kind, name: img.stringAt(args[0][0]), at, n, bodyOpen: open, bodyClose: close,
      open: this.opensPast(n, at) || close < 0 || img.lineOf(close) > n,
      markers: [...alias.markers.map((mk, k) => ({ kind: mk.kind, condition: mk.condition, dup: k, existing: mk.existing })),
        ...(member ? [{ kind: KIND_OF[member], dup: alias.markers.length }] : [])],
      ctx: alias.kind === "test" ? this.callbackContext(args, close) : null,
    };
  }

  // Wrapper functions: a named function whose first parameter is the title
  // of a test or group call inside it. [[name, { kind, markers }]], the
  // markers being those of the calls inside it and of its own statements.
  wrappers() {
    const { img, decls } = this;
    if (this.lang !== "js" && this.lang !== null) return EMPTY;
    // The function each declaration sits in, nearest first, found once in
    // declaration order (a parent always comes first). A one-line arrow
    // with no braced body holds the calls after it on its line.
    const within = new Int32Array(decls.length).fill(-1);
    for (let d = 0; d < decls.length; d++) {
      const p = decls[d].parent;
      within[d] = p < 0 ? -1 : decls[p].kind === "function" ? p : within[p];
    }
    for (let f = 0; f < decls.length; f++) {
      const F = decls[f];
      if (F.kind !== "function" || F.bodyOpen >= 0) continue;
      for (const t of this.headsOn.get(F.line) || EMPTY) if (t > f && decls[t].at > F.at) within[t] = f;
    }
    const param = new Map();
    const firstParam = (f) => {
      if (!param.has(f)) {
        const F = decls[f];
        const m = F.name && F.params >= 0 && !TEST_CALL_WORD.test(F.name) ? /^\(\s*([A-Za-z_$][\w$]*)/.exec(img.flat.slice(F.params, F.params + 200)) : null;
        param.set(f, m ? m[1] : null);
      }
      return param.get(f);
    };
    const kinds = new Map();
    const registrations = new Map();
    for (let t = 0; t < decls.length; t++) {
      const d = decls[t];
      const f = within[t];
      if ((d.kind !== "test" && d.kind !== "group") || !d.titleArg || f < 0 || firstParam(f) !== d.titleArg) continue;
      if (!kinds.has(f)) kinds.set(f, new Set());
      kinds.get(f).add(d.kind);
      registrations.set(f, (registrations.get(f) || 0) + 1);
    }
    const found = new Map();
    for (const [f, set] of kinds) if (set.size === 1) found.set(f, { kind: [...set][0], markers: [] });
    if (!found.size) return EMPTY;
    for (const mk of this.markers) {
      if (mk.row || typeof mk.owner !== "number") continue;
      const f = decls[mk.owner].kind === "function" ? mk.owner : within[mk.owner];
      // Guards around a wrapper's one registration make its calls
      // conditional; around several (`DB ? it(n, f) : it.skip(n, f)`) they
      // pick a branch, whose call markers already carry them.
      if (mk.form === "guard" && registrations.get(f) > 1) continue;
      if (found.has(f)) found.get(f).markers.push({ kind: mk.kind, condition: mk.condition, existing: mk.existing });
    }
    return [...found].map(([f, alias]) => [decls[f].name, alias]);
  }

  // The test context a test or hook callback takes: `(ctx) => ctx.skip()`,
  // `({ skip }) => skip()`, `(t) => t.todo()`. { object, skip, todo, from, to }:
  // the parameter's name or null, the names bound to skip and todo when it is
  // destructured, and the callback's [from, to) range. Null without one.
  callbackContext(args, close) {
    const { img } = this;
    for (const r of args) {
      const text = img.flat.slice(r[0], Math.min(r[1], r[0] + 400));
      const m = /^(?:async\s*)?(?:function\b\s*\*?\s*[A-Za-z_$]*\s*)?(\(|[A-Za-z_$][\w$]*\s*=>)/.exec(text);
      if (!m) continue;
      const to = close >= 0 ? close : img.lineEnd(img.lineOf(r[1]));
      if (m[1] !== "(") return { object: m[1].replace(/\s*=>$/, ""), skip: EMPTY, todo: EMPTY, from: r[0], to };
      const open = r[0] + m[0].length - 1;
      if (img.partner[open] < 0) return null;
      const after = img.flat.slice(img.partner[open] + 1, img.partner[open] + 40);
      if (!/^\s*(?::[^=]*)?=>/.test(after) && !/^\s*\{/.test(after)) continue;
      const params = img.flat.slice(open + 1, img.partner[open]).trim();
      const first = /^[A-Za-z_$][\w$]*/.exec(params);
      if (first) return { object: first[0], skip: EMPTY, todo: EMPTY, from: r[0], to };
      if (params[0] !== "{") return null;
      const skip = [];
      const todo = [];
      const inner = params.slice(1, params.indexOf("}") < 0 ? params.length : params.indexOf("}"));
      for (const part of inner.split(",")) {
        const p = /^\s*(skip|todo)\s*(?::\s*([A-Za-z_$][\w$]*))?\s*(?:=.*)?$/.exec(part);
        if (p) (p[1] === "skip" ? skip : todo).push(p[2] || p[1]);
      }
      return { object: null, skip, todo, from: r[0], to };
    }
    return null;
  }

  // A JS-like test, group, or hook call at offset `at`.
  jsHead(n, at, base, chainText) {
    const { img, lang } = this;
    // A test's context parameter named like a call (`(context) =>
    // context.skip()`) is the context, not a group call.
    const container = this.containerAt(n, at);
    const ctx = container >= 0 ? this.decls[container].ctx : null;
    if (ctx && (ctx.object === base || ctx.skip.includes(base) || ctx.todo.includes(base))) return null;
    const chain = chainText ? chainText.slice(1).split(".") : [];
    let core = base;
    const markers = [];
    let prefix = "";
    // Kotest's ShouldSpec, BehaviorSpec, FeatureSpec, and ExpectSpec calls.
    const kotest = lang === "kotlin" && KOTEST_ONLY.test(base);
    if (kotest && (chain.length || !this.kotest)) return null;
    if (kotest) {
      if (base[0] === "x") { prefix = "x"; core = base.slice(1); }
      core = core.toLowerCase();
    } else if (/^[xf](?:it|test|describe|context|specify)$/.test(base)) { prefix = base[0]; core = base.slice(1); }
    let kind = GROUP_CORES.has(core) || (kotest && KOTEST_GROUPS.has(core)) ? "group" : HOOK_CORES.has(core) ? "hook" : "test";
    for (const member of chain) {
      if (member === "describe") kind = "group";
      else if (HOOK_MEMBERS.has(member)) kind = "hook";
      else if (!SKIP_MEMBERS.has(member) && !PLAIN_MEMBERS.has(member) && member !== "only" && member !== "todo" &&
        member !== "skipIf" && member !== "runIf" && !(member === "fail" && core === "test")) return null;
    }
    if (kind === "hook" && HOOK_CORES.has(core) && chain.length) return null;
    let i = at + base.length + chainText.length;
    if (img.flat[i] === "<") {
      i = typeArgsEnd(img.flat, i);
      if (i < 0) return null;
      // A tagged template may follow the type arguments after a space.
      if (img.flat.startsWith("\"\"", img.skipSpace(i))) i = img.skipSpace(i);
    }
    let open;
    let curried = false;
    const calls = [];
    let template = -1;
    if (img.flat.startsWith("\"\"", i)) {
      template = i;
      i += 2;
      for (;;) {
        i = img.skipSpace(i);
        if (img.flat.startsWith("${", i) && img.partner[i + 1] > i) { i = img.partner[i + 1] + 1; continue; }
        break;
      }
      if (img.flat[i] !== "(") {
        // A tagged template with no call after it (describe.skip`x`) is a
        // call whose markers have no declaration to own them.
        const kinds = [];
        if (prefix) kinds.push(prefix === "x" ? "skip" : "focus");
        for (const member of chain) {
          if (SKIP_MEMBERS.has(member)) kinds.push("skip");
          else if (member === "only") kinds.push("focus");
          else if (member === "todo") kinds.push("todo");
        }
        for (const kind of kinds) this.addMarker({ kind, form: "reference", line: n, owner: null, at });
        return null;
      }
      open = i;
      curried = true;
    } else {
      open = img.skipSpace(i);
      if (img.flat[open] !== "(") return null;
    }
    calls.push(open);
    for (;;) {
      const close = img.partner[open];
      if (close < 0) break;
      const next = img.skipSpace(close + 1);
      if (img.flat[next] !== "(") break;
      open = next;
      calls.push(open);
      curried = true;
    }
    const last = calls[calls.length - 1];
    const args = img.args(last);
    const first = args.length ? img.slice(args[0]) : "";
    const firstIsString = isString(first);
    // x and f prefixes need a string title, as the line rules always required;
    // so do Kotest's other spec calls.
    if ((prefix || kotest) && !firstIsString) return null;
    const js = lang === "js" || lang === null;
    if (kind === "hook") {
      return { kind: "hook", name: null, at, n, bodyOpen: last, bodyClose: img.partner[last], open: this.opensPast(n, at), markers,
        ctx: js ? this.callbackContext(args, img.partner[last]) : null };
    }
    // Playwright statement forms: test.skip(), test.skip(cond, "reason").
    if (core === "test" && !curried && chain.length === 1 && PLAYWRIGHT_STATEMENTS.has(chain[0]) && !firstIsString &&
      (args.length <= 1 || isString(img.slice(args[args.length - 1])))) {
      return { statement: true, at, n, kind: "skip", condition: args.length ? img.condition(...args[0]) : null };
    }
    let name = null;
    if (firstIsString) name = img.stringAt(args[0][0]);
    else if (kind === "group" && /^[A-Za-z_$][\w$.]*$/.test(first)) name = first;
    if (prefix === "x") markers.push({ kind: "skip" });
    if (prefix === "f") markers.push({ kind: "focus" });
    let k = 0;
    for (const member of chain) {
      if (SKIP_MEMBERS.has(member) || (member === "fail" && core === "test")) markers.push({ kind: "skip" });
      else if (member === "only") markers.push({ kind: "focus" });
      else if (member === "todo") markers.push({ kind: "todo" });
      else if (member === "skipIf" || member === "runIf") {
        const condOpen = calls[k];
        const condArgs = condOpen !== undefined && (condOpen !== last || !curried) ? img.args(condOpen) : [];
        const c = condArgs.length ? img.condition(...condArgs[0]) : null;
        markers.push({ kind: "skip", condition: member === "runIf" ? (c === null ? null : negate(c)) : c });
        k++;
      } else if (member === "each" || member === "for") k++;
    }
    if ((chain.includes("skipIf") || chain.includes("runIf") || chain.includes("each") || chain.includes("for")) && !curried) {
      // it.runIf(cond) with no call after it: a reference, not a declaration.
      for (const mk of markers) this.addMarker({ ...mk, form: "reference", line: n, owner: null, at });
      return null;
    }
    if (lang === "kotlin" && name !== null) {
      if (name.startsWith("!")) { markers.push({ kind: "skip" }); name = name.slice(1); }
      else if (name.startsWith("f:")) { markers.push({ kind: "focus" }); name = name.slice(2); }
    }
    // node:test options: the second argument, inline or through an identifier.
    if (args.length >= 2 && (kind === "test" || kind === "group")) {
      const second = args[1];
      if (img.flat[second[0]] === "{" && img.partner[second[0]] > 0) {
        markers.push(...this.options(second[0]).map((o) => ({ ...o, form: "data" })));
      } else if (/^[A-Za-z_$][\w$]*$/.test(img.slice(second))) {
        const head = { pendingIdent: img.slice(second) };
        markers.push(head);
      }
    }
    const close = img.partner[last];
    const tail = this.chainMarkers(close);
    markers.push(...tail);
    // A titled test call with no function (Mocha's and Jasmine's pending
    // test, Vitest's todo, Pest's todo) runs nothing: a todo.
    const bareTodo = js || (lang === "php" && (core === "it" || core === "test"));
    if (bareTodo && kind === "test" && !curried && args.length === 1 && firstIsString && !markers.length) markers.push({ kind: "todo" });
    const ident = markers.find((mk) => mk.pendingIdent);
    // A .each or .for table's rows: an array literal's elements, or a tagged
    // template's lines that hold a ${} value (its first line is the header).
    let cases;
    const each = chain.findIndex((member) => member === "each" || member === "for");
    if (kind === "test" && each >= 0 && curried) {
      if (template >= 0) {
        cases = 0;
        for (let k = img.lineOf(template); k <= img.lineOf(calls[0]); k++) if ((img.raw[k] || "").includes("${")) cases++;
      } else {
        const consumed = chain.slice(0, each).filter((member) => member === "skipIf" || member === "runIf" || member === "each" || member === "for").length;
        const tableArgs = calls[consumed] !== undefined && calls[consumed] !== last ? img.args(calls[consumed]) : [];
        const table = tableArgs.length === 1 ? tableArgs[0] : null;
        if (table && img.flat[table[0]] === "[" && img.partner[table[0]] + 1 === table[1]) cases = img.elements(table[0]);
      }
    }
    const head = {
      kind, name, at, n, bodyOpen: last, bodyClose: close, open: this.opensPast(n, at) || close < 0 || img.lineOf(close) > n,
      markers: markers.filter((mk) => !mk.pendingIdent), optionIdent: ident ? ident.pendingIdent : null,
      titleArg: !firstIsString && /^[A-Za-z_$][\w$]*$/.test(first) ? first : null,
      ctx: js && kind === "test" ? this.callbackContext(args, close) : null, cases,
    };
    return head;
  }

  // A Ginkgo container, spec, table entry, or hook call at `at`, its name
  // ending at `nameEnd` (m: the GINKGO_CALL match). P and X prefixes and the
  // Pending decorator make a pending node, a skip; F and the Focus decorator
  // a focused one. A spec given only its title is pending too, read as a
  // todo, as a JS it("x").
  ginkgoHead(n, at, nameEnd, m) {
    const { img } = this;
    const open = img.skipSpace(nameEnd);
    if (img.flat[open] !== "(") return null;
    const close = img.partner[open];
    const isOpen = this.opensPast(n, at) || close < 0 || img.lineOf(close) > n;
    if (m[3]) return { kind: "hook", name: null, at, n, bodyOpen: open, bodyClose: close, open: isOpen, markers: [] };
    const args = img.args(open);
    if (!args.length || !isString(img.slice(args[0]))) return null;
    const kind = GINKGO_GROUPS.has(m[2]) ? "group" : "test";
    const markers = [];
    if (m[1] === "P" || m[1] === "X") markers.push({ kind: "skip" });
    if (m[1] === "F") markers.push({ kind: "focus" });
    for (const r of args.slice(1)) {
      const word = /^(?:ginkgo\.)?(Pending|Focus)$/.exec(img.slice(r));
      if (word) markers.push({ kind: word[1] === "Pending" ? "skip" : "focus", at: r[0], line: img.lineOf(r[0]) });
    }
    if (kind === "test" && m[2] !== "Entry" && args.length === 1 && !markers.length) markers.push({ kind: "todo" });
    return { kind, name: img.stringAt(args[0][0]), at, n, bodyOpen: open, bodyClose: close, open: isOpen, markers };
  }

  // A Kotest string spec: "name" { }, "name" - { }, "name".config(...) { }.
  kotestString(n, at) {
    const { img } = this;
    let name = img.stringAt(at);
    const markers = [];
    if (name.startsWith("!")) { markers.push({ kind: "skip" }); name = name.slice(1); } else if (name.startsWith("f:")) { markers.push({ kind: "focus" }); name = name.slice(2); }
    const container = /^""\s*-\s*\{/.test(img.flat.slice(at, at + 20));
    markers.push(...this.chainMarkers(at + 1));
    const brace = img.flat.indexOf("{", at);
    return { kind: container ? "group" : "test", name, at, n, bodyOpen: brace, bodyClose: img.partner[brace], open: this.opensPast(n, at), markers };
  }

  // Markers chained after a call's closing bracket: Pest ->skip(), ->only(),
  // ->todo(), ->skipOn*(), ->onlyOn*(); Kotest .config(enabled = false).
  chainMarkers(close) {
    const { img } = this;
    const out = [];
    if (close < 0) return out;
    let i = close + 1;
    for (let guard = 0; guard < 20; guard++) {
      const j = img.skipSpace(i);
      const m = /^(->|\.)\s*([A-Za-z_]\w*)\s*\(/.exec(img.flat.slice(j, j + 80));
      if (!m) break;
      const open = j + m[0].length - 1;
      const found = m[1] === "->" ? this.pestMember(m[2], open, true) : m[2] === "config" ? this.kotestConfig(open) : null;
      if (found) out.push({ ...found, line: img.lineOf(j), at: j });
      i = img.closeOf(open) + 1;
    }
    return out;
  }

  // Kotest's .config(enabled = X), .config(enabledIf = { ... }), and
  // .config(enabledOrReasonIf = ...): skipped where X does not hold, so
  // `enabled = false` is unconditional and `enabled = true` none. A
  // lambda's body is the condition.
  kotestConfig(open) {
    const { img } = this;
    for (const r of img.args(open)) {
      const kv = /^(enabled|enabledIf|enabledOrReasonIf)\s*=\s*/.exec(img.slice(r));
      if (!kv) continue;
      let value = img.condition(r[0] + kv[0].length, r[1]);
      const lambda = /^\{(?:[\w,]*->)?([^]*)\}$/.exec(value);
      if (lambda) value = normalizeCondition(lambda[1]);
      return { kind: "skip", condition: negate(value) };
    }
    return null;
  }

  // Pest's chained marker methods; null for anything else (->with, ->group).
  // chained: the call hangs off a test call's closing bracket, where any
  // argument but a string or a count is the skip's condition.
  pestMember(member, open, chained = false) {
    const { img } = this;
    const args = img.args(open);
    const first = args.length ? img.slice(args[0]) : "";
    if (member === "skip") {
      // A collection's ->skip(10) takes a count and is not a marker.
      if (!args.length || isString(first)) return { kind: "skip" };
      if (/^(?:fn|function|static)\b|^true$|^!/.test(first)) return { kind: "skip", condition: img.condition(...args[0]) };
      if (chained && !/^\d+$/.test(first)) return { kind: "skip", condition: img.condition(...args[0]) };
      return null;
    }
    if (member === "only") return args.length ? null : { kind: "focus" };
    if (member === "todo") return !args.length || isString(first) ? { kind: "todo" } : null;
    if (/^skipOn\w+$|^onlyOn\w+$/.test(member)) return { kind: "skip", condition: img.condition(open - member.length, img.closeOf(open) + 1) };
    return null;
  }

  // RSpec, Minitest, and CoffeeScript calls: it "x" do, describe Foo do,
  // it("x", skip: true) { }, before do.
  rubyHead(n, at, m) {
    const { img } = this;
    const base = m[2];
    let core = base;
    let prefix = "";
    if (/^[xf](?:it|specify|example|scenario|describe|context|feature)$/.test(base)) { prefix = base[0]; core = base.slice(1); }
    const kind = HOOK_CORES.has(core) ? "hook" : GROUP_CORES.has(core) ? "group" : "test";
    let i = img.skipSpace(at + m[0].length, img.lineEnd(n));
    const paren = img.flat[i] === "(";
    let argsEnd;
    if (paren) argsEnd = img.closeOf(i);
    else {
      // Arguments run to a `do` or `{` block, or the end of the line.
      const lineEnd = img.lineEnd(n);
      argsEnd = lineEnd;
      for (let j = i; j < lineEnd; j++) {
        const c = img.flat[j];
        if ((c === "(" || c === "[") && img.partner[j] > j) { j = img.partner[j]; continue; }
        if (c === "{" || (/\bdo\b/y.test(img.flat.slice(j, j + 3)) && !/[\w$]/.test(img.flat[j - 1] || " ") && img.flat.slice(j, j + 2) === "do" && !/[\w$]/.test(img.flat[j + 2] || " "))) { argsEnd = j; break; }
        if (c === "-" && img.flat[j + 1] === ">") { argsEnd = j; break; }
      }
    }
    const argsFrom = paren ? i + 1 : i;
    const args = [];
    {
      let from = argsFrom;
      for (let j = argsFrom; j < argsEnd; j++) {
        const c = img.flat[j];
        if ((c === "(" || c === "[" || c === "{") && img.partner[j] > j && img.partner[j] < argsEnd) { j = img.partner[j]; continue; }
        if (c === ",") { args.push(img.trim(from, j)); from = j + 1; }
      }
      const lastArg = img.trim(from, argsEnd);
      if (lastArg[1] > lastArg[0]) args.push(lastArg);
    }
    const first = args.length ? img.slice(args[0]) : "";
    if (prefix && !isString(first) && !/^[A-Z]/.test(first)) return null;
    if (kind === "hook") {
      return { kind, name: null, at, n, bodyOpen: argsEnd, bodyClose: img.flat[argsEnd] === "{" ? img.partner[argsEnd] : -1, open: true, markers: [] };
    }
    let name = null;
    if (isString(first)) name = img.stringAt(args[0][0]);
    else if (kind === "group" && /^[A-Z][\w:]*$/.test(first)) name = first;
    const markers = [];
    if (prefix === "x") markers.push({ kind: "skip" });
    if (prefix === "f") markers.push({ kind: "focus" });
    for (const r of args.slice(name !== null || first === "" ? 1 : 0)) {
      const text = img.slice(r);
      const sym = /^:(skip|pending|focus)$/.exec(text);
      if (sym) { markers.push({ kind: sym[1] === "focus" ? "focus" : "skip" }); continue; }
      // `skip: v`, or the hash-rocket `:skip => v`.
      const kv = /^(skip|pending|focus)\s*:\s*|^:(skip|pending|focus)\s*=>\s*/.exec(text);
      if (!kv) continue;
      const value = text.slice(kv[0].length);
      const kindOf = (kv[1] || kv[2]) === "focus" ? "focus" : "skip";
      if (/^(?:false|nil)$/.test(value)) continue;
      if (value === "true" || isString(value)) markers.push({ kind: kindOf });
      else markers.push({ kind: kindOf, condition: img.condition(r[0] + kv[0].length, r[1]) });
    }
    if (args.length) this.optionSpans.push([args[0][0], argsEnd]);
    // A titled RSpec example or CoffeeScript Mocha test with no block is
    // pending: a todo, as a bare it("x") in JS.
    if (kind === "test" && !prefix && name !== null && !markers.length && (this.lang === "ruby" ? /^(?:it|specify|example|scenario)$/ : /^(?:it|specify|test)$/).test(core)) {
      const lineEnd = img.lineEnd(n);
      const after = paren ? img.skipSpace(argsEnd + 1, lineEnd) : argsEnd;
      const code = img.flat.slice(img.starts[n], lineEnd).trimEnd();
      if (after >= lineEnd && img.lineOf(argsEnd) === n && !/[,\\]$/.test(code)) markers.push({ kind: "todo" });
    }
    return { kind, name, at, n, bodyOpen: argsEnd, bodyClose: img.flat[argsEnd] === "{" ? img.partner[argsEnd] : -1, open: true, markers };
  }

  // Keys skip, only, todo of an options object at `open`: true or a string is
  // unconditional, false nothing, anything else conditional.
  options(open) {
    const { img } = this;
    const close = img.partner[open];
    this.optionSpans.push([open, close]);
    const out = [];
    for (const r of img.args(open)) {
      const text = img.slice(r);
      const kv = /^(skip|only|todo)\s*:\s*/.exec(text);
      if (!kv) continue;
      const value = text.slice(kv[0].length);
      if (value === "false") continue;
      const kind = KIND_OF[kv[1]];
      if (value === "true" || isString(value)) out.push({ kind, line: img.lineOf(r[0]), at: r[0] });
      else out.push({ kind, condition: img.condition(r[0] + kv[0].length, r[1]), line: img.lineOf(r[0]), at: r[0] });
    }
    return out;
  }

  // True when a bracket opened on line n at or after `at` stays open past it.
  // Each line's last such bracket is found once, so many heads on one line
  // cost linear time.
  opensPast(n, at) {
    if (this.lang === "ruby" || this.lang === "coffee" || this.lang === "python") return true;
    const { img } = this;
    if (!this.lastOpenPast) this.lastOpenPast = new Map();
    let last = this.lastOpenPast.get(n);
    if (last === undefined) {
      const end = img.lineEnd(n);
      last = -1;
      for (let i = end - 1; i >= img.starts[n]; i--) {
        const c = img.flat[i];
        if ((c === "(" || c === "[" || c === "{") && (img.partner[i] < 0 || img.partner[i] > end)) { last = i; break; }
      }
      this.lastOpenPast.set(n, last);
    }
    return last >= at;
  }

  addDecl(head, n, items, run) {
    const { img, lang } = this;
    let kind = head.kind;
    if (kind === "function") {
      const name = head.name || "";
      const annotatedTest = items.some((item) => this.isTestAnnotation(item)) || (lang === "php" && this.phpDocTest(run ? run.line : n));
      if (annotatedTest) kind = "test";
      else if (items.some((item) => this.isHookAnnotation(item)) || HOOK_NAME.test(name)) kind = "hook";
      else if (TEST_NAME[lang] && TEST_NAME[lang].test(name)) kind = "test";
      else if ((lang === "groovy" || lang === "scala") && /^def\s+""/.test(img.flat.slice(head.at, head.at + 10))) kind = "test";
    }
    const index = this.decls.length;
    const parent = this.containerAt(n, head.at);
    const decl = {
      kind, name: head.name === undefined ? null : head.name, line: n, end: n, at: head.at, indent: img.lines[n].column,
      parent, bodyOpen: head.bodyOpen, bodyClose: head.bodyClose, open: head.open, params: head.params === undefined ? -1 : head.params,
      receiver: head.receiver || null, titleArg: head.titleArg || null, ctx: head.ctx || null,
    };
    // How many table rows the test runs, when its tables are literals.
    const cases = kind === "test" ? (head.cases !== undefined ? head.cases : this.rowCount(items)) : undefined;
    if (cases !== undefined) decl.cases = cases;
    // A pytest fixture that is not autouse (an autouse one is a hook).
    if (lang === "python" && kind === "function" && items.some((item) => item.style === "at" && /(?:^|\.)fixture$/.test(item.path || ""))) decl.fixture = true;
    // MSTest runs a [TestMethod] only in a class marked [TestClass].
    if (lang === "csharp" && items.length) {
      if (kind === "test" && items.some((item) => item.name === "TestMethod" || item.name === "DataTestMethod")) decl.mstest = true;
      if (kind === "group" && items.some((item) => /TestClass$/.test(item.name))) decl.testClass = true;
    }
    this.decls.push(decl);
    if (!this.headsOn.has(n)) this.headsOn.set(n, []);
    this.headsOn.get(n).push(index);
    if (head.optionIdent) {
      if (!this.optionIdents.has(head.optionIdent)) this.optionIdents.set(head.optionIdent, []);
      this.optionIdents.get(head.optionIdent).push(index);
    }
    return index;
  }

  // How many cases a test's literal tables give, the product over its
  // tables: a pytest parametrize list, a JUnit source array, or a run of
  // per-case attributes ([InlineData], [TestCase], [DataRow], #[case],
  // #[test_case]). Undefined when the test has none, or when a parametrize
  // table is read from a name.
  rowCount(items) {
    if (!items.length) return undefined;
    const { img } = this;
    let product = 1;
    let found = false;
    const perCase = new Map();
    for (const item of items) {
      if (PER_CASE.has(item.name)) { perCase.set(item.name, (perCase.get(item.name) || 0) + 1); found = true; continue; }
      if (item.args === null || item.args === undefined) continue;
      if (item.name === "parametrize" && this.lang === "python") {
        const args = img.args(item.args);
        const keyword = args.find((r) => /^argvalues\s*=/.test(img.slice(r)));
        let values = keyword ? [keyword[0] + /^argvalues\s*=\s*/.exec(img.slice(keyword))[0].length, keyword[1]] : args[1];
        if (!keyword && values && /^\w+\s*=/.test(img.slice(values))) values = undefined;
        if (!values) continue;
        const open = values[0];
        if ((img.flat[open] !== "[" && img.flat[open] !== "(") || img.partner[open] + 1 !== values[1]) return undefined;
        product *= img.elements(open);
        found = true;
      } else if (JVM_SOURCES.has(item.name)) {
        const close = img.closeOf(item.args);
        const brace = img.flat.indexOf("{", item.args);
        if (brace >= 0 && brace < close) product *= img.elements(brace);
        found = true;
      }
    }
    for (const count of perCase.values()) product *= count;
    return found ? product : undefined;
  }

  // PHPUnit's @requires in the doc comment above a test or a class head: the
  // test or class is skipped where the requirement is not met.
  phpDocRequires(n, index) {
    if (!this.gates(index)) return;
    const { img } = this;
    for (let k = n - 1; k >= 0 && k >= n - 40; k--) {
      const line = img.lines[k];
      if (line.column >= 0) return;
      const m = /(?:^|[\s*])@requires\s+(\S.*?)\s*$/.exec(line.comment);
      if (!m) continue;
      this.addMarker({ kind: "skip", form: "annotation", line: k, owner: index, condition: negate(normalizeCondition("requires " + m[1])),
        at: img.starts[k], target: this.decls[index].line, existing: true });
    }
  }

  // PHPUnit's /** @test */ in the comment lines above a head.
  phpDocTest(n) {
    const { img } = this;
    for (let k = n - 1; k >= 0 && k >= n - 40; k--) {
      const line = img.lines[k];
      if (line.column >= 0) return false;
      if (/(?:^|[\s*])@test\b/.test(line.comment)) return true;
    }
    return false;
  }

  // The innermost declaration containing offset `at` on line n: of the heads
  // on the line before `at` whose body holds it, the one starting last (on a
  // tie, the one added last), else the line's enclosing declaration.
  containerAt(n, at) {
    const heads = this.headsOn.get(n);
    if (!heads) return this.innermost[n];
    let best = -1;
    if (heads.length <= SWEEP_FROM) {
      let bestAt = -1;
      for (const index of heads) {
        const d = this.decls[index];
        if (d.at >= at || d.at < bestAt) continue;
        if (d.bodyOpen >= 0 && d.bodyOpen < at && (d.bodyClose < 0 || at < d.bodyClose)) { best = index; bestAt = d.at; }
      }
    } else {
      best = this.sweepOf(n, heads).query(at);
    }
    return best >= 0 ? best : this.innermost[n];
  }

  // True when `name` is the context parameter of a test callback that
  // encloses offset `at` on line n.
  contextNamed(n, at, name) {
    for (let d = this.containerAt(n, at); d >= 0; d = this.decls[d].parent) {
      const ctx = this.decls[d].ctx;
      if (ctx && ctx.object === name && at >= ctx.from && at < ctx.to) return true;
    }
    return false;
  }

  // A line holding many heads answers containerAt with a sweep, so the cost
  // stays near linear in the heads however they are packed.
  sweepOf(n, heads) {
    if (!this.sweeps) this.sweeps = new Map();
    let sweep = this.sweeps.get(n);
    if (!sweep) { sweep = new Sweep(this.decls, heads); this.sweeps.set(n, sweep); }
    return sweep;
  }

  // -------------------------------------------------------- markers

  addMarker(marker) {
    const { img } = this;
    const line = marker.line;
    const at = marker.at !== undefined ? marker.at : (marker.owner !== null && marker.owner !== undefined && typeof marker.owner === "number" ? this.decls[marker.owner].at : img.starts[line]);
    this.markers.push({
      kind: marker.kind, form: marker.form, line, owner: marker.owner === undefined ? null : marker.owner, via: marker.via || null,
      condition: marker.condition === undefined ? null : marker.condition, at, target: marker.target === undefined ? -1 : marker.target,
      row: Boolean(marker.row), dup: marker.dup === undefined ? null : marker.dup, existing: Boolean(marker.existing),
      collect: Boolean(marker.collect),
    });
  }

  // -------------------------------------------------------- structural skips

  // A test or group head under a guard within its parent (`if (!CI) {
  // it(...) }`, a Python def under an if, `win && it(...)`) is registered
  // only where the guard holds: a skip marker of form "guard", conditional on
  // the guard failing, at the innermost guard line. A guard that never holds
  // (`if (false) {`) skips for good; one that always holds, such as Kotest's
  // `when("adding") {` read as a guard on a string, is none.
  headGuard(index, n) {
    const d = this.decls[index];
    const stopLine = d.parent >= 0 ? this.decls[d.parent].line : -1;
    const entries = stopLine >= n ? EMPTY : this.lineGuards(n, stopLine);
    const same = this.sameLineGuards(n, d.at, false);
    if (!entries.length && !same.length) return;
    const guard = joinAll([...entries.map((entry) => entry.cond), ...same]);
    if (guard === null) return;
    const skip = negate(guard);
    const strength = classifyCondition(skip);
    // A guard broken over lines reports where its statement starts.
    const line = same.length ? this.img.lineOf(same.start) : entries[entries.length - 1].line;
    this.addMarker({ kind: "skip", form: "guard", line, owner: index, condition: skip, existing: strength === "conditional", at: d.at });
  }

  // A return directly in a JS group's callback, or in an if or else block
  // there, stops the callback before it registers the tests and groups after
  // it: each of them gets a skip marker of form "guard" at the last such
  // return before it, conditional on any of those returns' guards. A return
  // in a nested function or callback is not one.
  earlyReturns() {
    const { img } = this;
    if ((this.lang !== "js" && this.lang !== null) || !/(?<![\w$.])return\b/.test(img.flat)) return;
    const byGroup = new Map();
    const re = /(?<![\w$.])return\b/g;
    for (let n = 0; n < img.N; n++) {
      const code = img.lines[n].code;
      if (img.lines[n].column < 0 || !code.includes("return")) continue;
      // The innermost open bracket at each return, from one scan of the line.
      const at = [];
      re.lastIndex = 0;
      for (let m = re.exec(code); m; m = re.exec(code)) at.push(m.index);
      if (!at.length) continue;
      const inner = [];
      const stack = [];
      let base = img.openAt[n]; // the innermost bracket open before the line
      let k = 0;
      for (let i = 0; i <= code.length && k < at.length; i++) {
        if (i === at[k]) { inner.push(stack.length ? img.starts[n] + stack[stack.length - 1] : base); k++; }
        const c = code[i];
        if (c === "(" || c === "[" || c === "{") stack.push(i);
        else if (c === ")" || c === "]" || c === "}") {
          if (stack.length) stack.pop();
          else if (base >= 0) base = this.outerBracket(base);
        }
      }
      at.forEach((col, j) => {
        const offset = img.starts[n] + col;
        const g = this.containerAt(n, offset);
        // Only a group made by a call (describe(..., () => { })) has a
        // callback to return from; a class's methods are no such callback.
        if (g < 0 || this.decls[g].kind !== "group" || img.flat[this.decls[g].bodyOpen] !== "(" || !this.directlyIn(inner[j], g)) return;
        const guard = joinAll(this.guards(n, offset, g));
        const strength = guard === null ? "always" : classifyCondition(guard);
        if (strength === "never") return;
        if (!byGroup.has(g)) byGroup.set(g, []);
        byGroup.get(g).push({ line: n, at: offset, cond: strength === "always" ? null : guard });
      });
    }
    if (!byGroup.size) return;
    const children = new Map();
    this.decls.forEach((d, i) => {
      if (byGroup.has(d.parent) && (d.kind === "test" || d.kind === "group")) {
        if (!children.has(d.parent)) children.set(d.parent, []);
        children.get(d.parent).push(i);
      }
    });
    for (const [g, returns] of byGroup) {
      let r = 0;
      let combined = null;
      let always = false;
      for (const i of children.get(g) || EMPTY) {
        const d = this.decls[i];
        for (; r < returns.length && returns[r].at < d.at; r++) {
          const { cond } = returns[r];
          if (cond === null) { always = true; continue; }
          combined = combined === null ? cond : combined + "||" + cond;
          if (combined.length > LINE_KEY) combined = "#" + createHash("sha1").update(combined).digest("hex").slice(0, 16);
        }
        if (!r) continue;
        const last = returns[r - 1];
        this.addMarker({ kind: "skip", form: "guard", line: last.line, owner: i, condition: always ? null : combined, existing: !always, at: last.at });
      }
    }
  }

  // Whether the bracket `b` enclosing a return is group g's callback body, or
  // an if or else block nested only in such blocks inside it.
  directlyIn(b, g) {
    const { img } = this;
    const call = this.decls[g].bodyOpen;
    for (let step = 0; step < 64 && b >= 0; step++) {
      if (img.flat[b] !== "{") return false;
      const outer = this.outerBracket(b);
      if (outer === call) return true;
      if (!this.branchBefore(b)) return false;
      b = outer;
    }
    return false;
  }

  // Blocks inside a test that keep an assertion from failing it: a handler
  // that catches assertion failures and swallows them (a body of nothing,
  // pass, a log or print call, or a jump out), and an if or unless block
  // whose condition never holds. Each is { kind: "swallow" | "dead", line,
  // from, to, owner }: the handler's or the if's line, the lines [from, to]
  // it covers (the try block, or the if block), and the test it is in.
  // test-integrity.mjs counts the assertions those lines hold.
  findBlocks() {
    const { img, lang } = this;
    const brace = lang === "js" || lang === null || lang === "csharp" || lang === "php" || Boolean(CATCHES[lang] && lang !== "python" && lang !== "ruby");
    // Go, Rust, and Swift: never-run blocks only. Go and Rust have no
    // handlers, and a Swift catch never sees an XCTest assertion failure.
    const deadOnly = lang === "go" || lang === "rust" || lang === "swift";
    if (!brace && !deadOnly && lang !== "python" && lang !== "ruby") return EMPTY;
    const out = [];
    const testAt = (n, at) => {
      let k = this.containerAt(n, at);
      while (k >= 0 && this.decls[k].kind !== "test") k = this.decls[k].parent;
      return k;
    };
    const handler = brace ? /(?<![\w$.])catch\b/g : lang === "python" ? /^except\b/ : /^rescue\b(?!\s*nil\s*$)/;
    for (let n = 0; n < img.N; n++) {
      const line = img.lines[n];
      if (line.column < 0) continue;
      const code = line.code;
      if (/\b(?:if|unless|elseif|elif|elsif)\b/.test(code)) {
        const block = this.deadBlock(n);
        if (block) {
          const owner = testAt(n, img.starts[n] + line.column);
          if (owner >= 0) out.push({ kind: "dead", line: n, from: block[0], to: block[1], owner, fromAt: block[2], toAt: block[3] });
        }
        // An if after another statement or a block's `{` on the line
        // (`const s = 1; if (false) {`; formatter fixes, stage 2), or an
        // else-if after a block's `}` (`} else if (false) {`, PHP's
        // `} elseif (false) {`; layout V12-1).
        if (!INDENT_BODIES.has(lang)) {
          for (const m of code.matchAll(/(?<=[;{]\s*)if\b|(?<=\}\s*)(?:else\s+if|elseif)\b/g)) {
            const at = img.starts[n] + m.index;
            const mid = this.deadBlock(n, at);
            if (!mid) continue;
            const owner = testAt(n, at);
            if (owner >= 0) out.push({ kind: "dead", line: n, from: mid[0], to: mid[1], owner, fromAt: mid[2], toAt: mid[3] });
          }
        }
      }
      if (deadOnly || !/\b(?:catch|except|rescue)\b/.test(code)) continue;
      if (brace) {
        handler.lastIndex = 0;
        for (let m = handler.exec(code); m; m = handler.exec(code)) {
          const at = img.starts[n] + m.index;
          const span = this.braceHandler(at);
          if (!span) continue;
          const owner = testAt(n, at);
          if (owner >= 0) out.push({ kind: "swallow", line: n, from: span[0], to: span[1], owner });
        }
      } else if (handler.test(code.trim())) {
        const span = this.indentHandler(n);
        if (!span) continue;
        const owner = testAt(n, img.starts[n] + line.column);
        if (owner >= 0) out.push({ kind: "swallow", line: n, from: span[0], to: span[1], owner });
      }
    }
    return out;
  }

  // The try block's lines [from, to] of a brace-language catch at `at` that
  // catches assertion failures and swallows them, or null.
  braceHandler(at) {
    const { img, lang } = this;
    const f = img.flat;
    const back = (i) => { let j = i; while (j >= 0 && /\s/.test(f[j])) j--; return j; };
    // Walk back over earlier catch blocks to the try block.
    let close = back(at - 1);
    let tryOpen = -1;
    for (let step = 0; step < 16 && close >= 0 && f[close] === "}"; step++) {
      const open = img.partner[close];
      if (open < 0) return null;
      let j = back(open - 1);
      if (f[j] === ")" && img.partner[j] >= 0) j = back(img.partner[j] - 1);
      if (/(?<![\w$.])try$/.test(f.slice(Math.max(0, j - 3), j + 1))) { tryOpen = open; break; }
      if (!/(?<![\w$.])catch$/.test(f.slice(Math.max(0, j - 5), j + 1))) return null;
      close = back(j - 5);
    }
    if (tryOpen < 0) return null;
    let k = img.skipSpace(at + 5);
    let types = "";
    if (f[k] === "(") {
      if (img.partner[k] < 0) return null;
      types = f.slice(k + 1, img.partner[k]);
      k = img.skipSpace(img.partner[k] + 1);
    }
    if (f[k] !== "{" || img.partner[k] < 0) return null;
    const caught = CATCHES[lang];
    if (caught && !caught.test(types)) return null;
    if (img.partner[k] - k > SWALLOW_LIMIT || !this.swallows(f.slice(k + 1, img.partner[k]))) return null;
    return [img.lineOf(tryOpen), img.lineOf(img.partner[tryOpen])];
  }

  // For indentation languages, found once per image: prev[k], the nearest
  // code line above k at or left of its column, and end[k], the last code
  // line of the block that k heads (k itself when nothing deeper follows).
  indentIndex() {
    if (this.indentCache) return this.indentCache;
    const { img } = this;
    const prev = new Int32Array(img.N).fill(-1);
    const end = new Int32Array(img.N).fill(-1);
    const stack = [];
    let last = -1;
    const top = () => stack[stack.length - 1];
    for (let k = 0; k < img.N; k++) {
      const column = img.lines[k].column;
      if (column < 0) continue;
      while (stack.length && img.lines[top()].column > column) end[stack.pop()] = last;
      if (stack.length && img.lines[top()].column === column) { prev[k] = top(); end[stack.pop()] = last; }
      else if (stack.length) prev[k] = top();
      stack.push(k);
      last = k;
    }
    while (stack.length) end[stack.pop()] = last;
    this.indentCache = { prev, end };
    return this.indentCache;
  }

  // The try lines [from, to] of a Python except or Ruby rescue on line n that
  // catches assertion failures and swallows them, or null. The try block is
  // the lines between the try (Python), the begin or block head at the
  // handler's column (Ruby), and the first handler.
  indentHandler(n) {
    const { img, lang } = this;
    const col = img.lines[n].column;
    const text = img.lines[n].code.trim();
    const keyword = lang === "python" ? "except" : "rescue";
    let rest = text.slice(keyword.length);
    let body = null;
    if (lang === "python") {
      let depth = 0;
      let colon = -1;
      for (let i = 0; i < rest.length; i++) {
        const c = rest[i];
        if (c === "(" || c === "[" || c === "{") depth++;
        else if (c === ")" || c === "]" || c === "}") depth--;
        else if (c === ":" && depth === 0) { colon = i; break; }
      }
      if (colon < 0) return null;
      const after = rest.slice(colon + 1).trim();
      rest = rest.slice(0, colon).replace(/\s+as\s+\w+\s*$/, "");
      if (after) body = after;
    } else {
      rest = rest.replace(/=>.*$/, "").replace(/\bthen\b.*$/, "");
    }
    if (!CATCHES[lang].test(rest)) return null;
    const { prev, end } = this.indentIndex();
    if (body === null) {
      if (img.starts[end[n] + 1] - img.starts[n + 1] > SWALLOW_LIMIT) return null;
      body = img.flat.slice(img.starts[n + 1], img.lineEnd(end[n]));
    }
    if (body.length > SWALLOW_LIMIT || !this.swallows(body)) return null;
    let first = n;
    for (let k = prev[n]; k >= 0; k = prev[k]) {
      if (img.lines[k].column < col) return null;
      const code = img.lines[k].code.trim();
      if (/^(?:except|rescue|else|ensure)\b/.test(code)) { first = k; continue; }
      if (lang === "python" && !/^try\s*:/.test(code)) return null;
      return [k, first - 1];
    }
    return null;
  }

  // Whether a handler body only swallows: every top-level statement is empty,
  // pass, nil, a log or print call, or a jump out of the test.
  swallows(body) {
    const parts = [];
    let depth = 0;
    let from = 0;
    for (let i = 0; i <= body.length; i++) {
      const c = body[i];
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") depth--;
      else if (i === body.length || (depth === 0 && (c === ";" || c === "\n"))) { parts.push(body.slice(from, i).trim()); from = i + 1; }
    }
    return parts.every((part) => SWALLOW_STATEMENT.test(part));
  }

  // The lines [from, to] of an if or unless block on line n whose condition
  // never holds (`if (false) {`, `if False:`), or null. A brace language's
  // block also gives the offsets [fromAt, toAt) of the if and the end of its
  // body, so an else on the body's last line is outside it. The if is the
  // statement heading line n, or the one at `start` on it (an if after
  // another statement on its line). The condition is read to its end by
  // bracket depth, over lines (formatter fixes, stage 2): Black's `if (`
  // ... `):`, rustfmt's `if false` then `&& x` then `{`, gofmt's
  // `if false &&` then `x {`.
  deadBlock(n, start = null) {
    const { img, lang } = this;
    const branch = start === null ? this.branchAtLine(n) : this.branchFrom(start, n);
    // An else-if branch whose own condition never holds never runs, whatever
    // the branches before it (layout V12-1, hunt V12H-6).
    if (!branch || !NEVER_RUN_HEADS.has(branch.keyword)) return null;
    if (start === null && /^\s*[)\]}]/.test(img.lines[n].code)) return null;
    const span = this.guardSpan(branch.exprAt);
    if (span === null) return null;
    if (classifyCondition(branch.keyword === "unless" ? negate(span.cond) : span.cond) !== "never") return null;
    if (INDENT_BODIES.has(lang)) {
      // The body is the block under the line the condition ends on (Black's
      // `):` at the if's column), or under the if's own line.
      const { end } = this.indentIndex();
      return [n, Math.max(end[n], end[img.lineOf(Math.max(branch.exprAt, span.end - 1))])];
    }
    const f = img.flat;
    // Go, Rust, and Swift write the condition bare: it ends at the `{` that
    // opens the body, past its own brackets.
    const i = img.skipSpace(span.end);
    if (f[i] === "{") return img.partner[i] < 0 ? null : [n, img.lineOf(img.partner[i]), branch.stmt, img.partner[i] + 1];
    // A body with no braces is the one statement after the condition, up to
    // its `;` or line end outside brackets.
    if (i >= f.length || /[)\]};,]/.test(f[i])) return null;
    const limit = Math.min(f.length, i + 4000);
    let j = i;
    for (; j < limit && f[j] !== ";" && f[j] !== "\n"; j++) if ((f[j] === "(" || f[j] === "[" || f[j] === "{") && img.partner[j] > j) j = img.partner[j];
    return [n, img.lineOf(j), branch.stmt, f[j] === ";" ? j + 1 : j];
  }

  // Whether a bare call of a name imported from pytest on line n, after
  // `before` on its line, calls a function the file defines under that name
  // instead: the def's own head, or a call that a def of that name binds,
  // in binding order (layout fixes, stage 2). The scope that binds the name
  // decides: the call's own function or module, else the nearest enclosing
  // function or the module that binds it. In the call's own scope the last
  // binding before the call counts; in an enclosing scope, which a nested
  // function reads when it runs, after the module has loaded, the scope's
  // last binding counts. A def binds the name to the file's function, a
  // `from pytest import` of it binds it back. A binding inside an if, try,
  // with, or loop block may not run and counts for nothing, and a class body
  // is no enclosing scope of its methods, so a method of that name shadows
  // nothing.
  pyShadowed(name, n, before) {
    if (/(?:^|[^\w.])def\s+$/.test(before)) return true;
    if (!this.pyShadows) this.pyShadows = new Map();
    let index = this.pyShadows.get(name);
    if (!index) {
      // Each line's enclosing line is found once, from a stack of the open
      // statements' first lines, and the bindings are listed per scope, so
      // many defs and calls stay linear. A line that continues a statement
      // (a Black-wrapped signature's `self,` and `):` lines, an import list)
      // takes that statement's enclosing line: only a statement's first
      // line, by its indentation, opens or closes a scope.
      const { img } = this;
      const head = new RegExp(String.raw`^\s*(?:async\s+)?def\s+${name}\s*\(`);
      const imports = new Set(this.pyImports.pytestBinds.get(name) || []);
      const parent = new Int32Array(img.N).fill(-1);
      const scope = new Int32Array(img.N).fill(-1);
      const kind = new Uint8Array(img.N);
      const bindings = new Map();
      const open = [];
      for (let k = 0; k < img.N; k++) {
        const column = img.lines[k].column;
        if (column < 0) continue;
        let q;
        if (open.length && this.continues(k)) q = parent[open[open.length - 1]];
        else {
          while (open.length && img.lines[open[open.length - 1]].column >= column) open.pop();
          q = open.length ? open[open.length - 1] : -1;
          open.push(k);
        }
        parent[k] = q;
        scope[k] = q < 0 ? -1 : kind[q] ? q : scope[q];
        const code = img.lines[k].code;
        if (/^\s*(?:async\s+)?def\s/.test(code)) kind[k] = 1;
        else if (/^\s*class\s/.test(code)) kind[k] = 2;
        const shadows = code.includes(name) && head.test(code) ? true : imports.has(k) ? false : null;
        if (shadows === null || q !== scope[k]) continue;
        if (!bindings.has(q)) bindings.set(q, []);
        bindings.get(q).push([k, shadows]);
      }
      index = { scope, kind, bindings };
      this.pyShadows.set(name, index);
    }
    const { scope, kind, bindings } = index;
    for (let s = scope[n], own = true; ; s = scope[s], own = false) {
      const list = own || s < 0 || kind[s] === 1 ? bindings.get(s) : null;
      if (list) {
        if (!own) return list[list.length - 1][1];
        let lo = 0;
        let hi = list.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][0] < n) lo = mid + 1; else hi = mid; }
        return lo > 0 && list[lo - 1][1];
      }
      if (s < 0) return false;
    }
  }

  // Collection opt-outs: a test the runner no longer collects is skipped for
  // good, a skip marker of form "collect" on the declaration that opts out.
  // pytest collects test methods only in classes named Test* (or classes
  // with bases, which may be unittest.TestCase), never in a Test* class with
  // an __init__, never one whose class or function sets __test__ to false,
  // and never a def nested in a function. MSTest runs a [TestMethod] only in
  // a [TestClass]. A class that another class in the image inherits (a mixin
  // or a base), an abstract or partial C# class, is no finding.
  collection() {
    const { img, lang } = this;
    if (lang !== "python" && lang !== "csharp") return;
    const mark = (owner, line, at, condition = null) =>
      this.addMarker({ kind: "skip", form: "collect", line, owner, condition, existing: true, collect: true, at });
    const classes = [];
    const inherited = new Set();
    this.decls.forEach((d, i) => {
      if (d.kind !== "group" || !d.name) return;
      const head = img.flat.slice(d.at, Math.min(img.lineEnd(d.line), d.at + 400));
      if (!/^(?:\w+\s+)*class\b/.test(head)) return;
      let bases = [];
      if (lang === "python") {
        const open = d.at + head.indexOf("(");
        if (open >= d.at && /^class\s+\w+\s*$/.test(img.flat.slice(d.at, open))) {
          bases = img.args(open).map((r) => img.slice(r)).filter((text) => !/^\w+\s*=/.test(text) && text !== "object");
        }
      } else {
        const m = /^[^:{]*?\bclass\s+\w+(?:<[^>]*>)?\s*:\s*([^{]*)/.exec(head);
        if (m) bases = m[1].split(/\bwhere\b/)[0].split(",").map((text) => text.trim()).filter(Boolean);
      }
      for (const base of bases) inherited.add(base.replace(/<.*$/, "").split(".").pop());
      classes.push({ i, d, head, bases });
    });
    // Classes with an __init__ (pytest) or a [TestMethod] (MSTest) directly in them.
    const holds = new Set();
    for (const c of this.decls) if (c.parent >= 0 && (lang === "python" ? c.name === "__init__" : c.mstest)) holds.add(c.parent);
    for (const { i, d, head, bases } of classes) {
      if (inherited.has(d.name)) continue;
      if (lang === "python") {
        if (!/^Test/.test(d.name)) { if (!bases.length) mark(i, d.line, d.at); continue; }
        if (!bases.length && holds.has(i)) mark(i, d.line, d.at);
      } else if (!d.testClass && !/\b(?:abstract|partial|static)\b/.test(head) && holds.has(i)) {
        mark(i, d.line, d.at);
      }
    }
    if (lang !== "python") return;
    // A def nested in a function, a test, or a hook.
    this.decls.forEach((d, i) => {
      if ((d.kind === "test" || d.kind === "group") && d.parent >= 0 && this.decls[d.parent].kind !== "group") mark(i, d.line, d.at);
    });
    // __test__ = <value> in a class body, or NAME.__test__ = <value> beside
    // the def or class it names.
    if (!img.flat.includes("__test__")) return;
    for (let n = 0; n < img.N; n++) {
      const code = img.lines[n].code;
      if (!code.includes("__test__")) continue;
      const lead = code.length - code.trimStart().length;
      const m = /^(?:([A-Za-z_]\w*)\.)?__test__\s*=\s*/.exec(code.slice(lead));
      if (!m) continue;
      const scope = this.innermost[n];
      let owner = -1;
      if (!m[1]) {
        if (scope >= 0 && this.decls[scope].kind === "group") owner = scope;
      } else {
        owner = this.decls.findIndex((d) => d.name === m[1] && d.parent === scope && (d.kind === "test" || d.kind === "group"));
      }
      if (owner < 0) continue;
      const value = img.condition(img.starts[n] + lead + m[0].length, img.lineEnd(n));
      const skip = negate(value);
      const strength = classifyCondition(skip);
      if (strength === "never") continue;
      mark(owner, n, img.starts[n] + lead, strength === "always" ? null : skip);
    }
  }

  constraint(n, text) {
    if (GO_IGNORE.test(text)) this.addMarker({ kind: "skip", form: "module", line: n, owner: "module", at: this.img.starts[n] });
    else this.constraints.push({ line: n + 1, text: text.trim() });
  }

  statementMarkers() {
    const { img, lang } = this;
    for (const head of this.playwright) this.statement({ kind: "skip", line: head.n, at: head.at, condition: head.condition });
    this.contextMarkers();
    let rules = STATEMENTS.filter((s) => s.langs.has(lang));
    if (!rules.length) return;
    let prefilter = PREFILTER;
    if (lang === "python" && (this.pyImports.pytestNames.size > 1 || this.pyImports.pytestFns.size)) {
      // `import pytest as pt`: pt.skip(), pt.mark.skip, pt.importorskip();
      // `from pytest import skip, importorskip as ios`: skip(), ios().
      const { pytestNames, pytestFns } = this.pyImports;
      const names = "(?:" + [...pytestNames].join("|") + ")";
      rules = rules.map((s) => {
        if (!/pytest\\\./.test(s.re.source)) return s;
        if (!s.pyFns) return { ...s, re: new RegExp(s.re.source.replace(/pytest\\\./g, names + "\\."), "g") };
        const bare = [...pytestFns].filter(([, fn]) => s.pyFns.includes(fn)).map(([local]) => "|" + local).join("");
        return { ...s, re: new RegExp(String.raw`(?<![\w.])(?:${names}\.(?:${s.pyFns.join("|")})${bare})\(`, "g") };
      });
      if (pytestFns.size) prefilter = new RegExp(PREFILTER.source + String.raw`|(?<![\w.])(?:${[...pytestFns.keys()].join("|")})\(`);
    }
    const pytestmark = lang === "python" ? this.pytestmarkSpans() : [];
    if (pytestmark.length) this.pytestmarkAliases(pytestmark);
    const ownPending = rules.some((s) => s.jasmine) && /(?:function\s*\*?\s*|(?:const|let|var)\s+)pending\b|[{,]\s*pending\s*[,}]|\bimport\b[^;\n]*\bpending\b/.test(img.flat);
    for (let n = 0; n < img.N; n++) {
      const code = img.lines[n].code;
      if (img.lines[n].column < 0 || !prefilter.test(code)) continue;
      for (const rule of rules) {
        if (rule.ginkgo && !this.ginkgo) continue;
        rule.re.lastIndex = 0;
        for (let m = rule.re.exec(code); m; m = rule.re.exec(code)) {
          const at = img.starts[n] + m.index + (rule.word ? m[0].search(/(?:skip|pending)$/) : 0);
          if (this.inAnnotation(at)) continue;
          if (rule.pyFns && !m[0].includes(".") && this.pyShadowed(m[0].slice(0, -1), n, code.slice(0, m.index))) continue;
          if (rule.reference) {
            // test.skip<T>(...) and test.skip<T>`table`(...) are calls, read
            // with their heads.
            const after = img.starts[n] + m.index + m[0].length;
            if (img.flat[after] === "<") {
              const next = img.skipSpace(Math.max(after, typeArgsEnd(img.flat, after)));
              if (img.flat[next] === "(" || img.flat.startsWith("\"\"", next)) continue;
            }
            this.addMarker({ kind: m[1] === "only" ? "focus" : "skip", form: "reference", line: n, owner: null, at, condition: joinAll(this.sameLineGuards(n, at)) });
            continue;
          }
          const open = img.starts[n] + m.index + m[0].length - 1;
          const hasArgs = img.flat[open] === "(";
          const args = hasArgs ? img.args(open) : [];
          let kind = rule.kind;
          let own = null;
          if (rule.jasmine) {
            // Jasmine's pending() at the start of a statement, in a file
            // that does not define a pending of its own.
            if (ownPending) continue;
            let j = at - 1;
            while (j >= 0 && (img.flat[j] === " " || img.flat[j] === "\t")) j--;
            if (j >= 0 && !/[\n{;})]/.test(img.flat[j]) && !(img.flat[j] === ">" && img.flat[j - 1] === "=")) continue;
          }
          if (rule.pest) {
            const arrow = img.starts[n] + m.index;
            const close = img.flat.lastIndexOf(")", arrow);
            if (close >= 0 && /^\s*$/.test(img.flat.slice(close + 1, arrow)) && this.chainedToHead(close)) continue;
            // Only a chain on a test call is Pest's: a collection's
            // ->skip(...) inside an expression is not a marker, and a chain
            // on a declaration's call is read with that call.
            const root = this.chainRoot(arrow);
            if (!root || !PEST_ROOTS.has(root.name) || (root.open >= 0 && this.chainedToHead(img.partner[root.open]))) continue;
            const found = this.pestMember(m[1], open);
            if (!found) continue;
            kind = found.kind;
            own = found.condition || null;
          } else if (rule.assume) {
            const c = args.length ? img.condition(...args[0]) : null;
            own = m[1] === "True" ? (c === null ? null : negate(c)) : m[1] === "False" ? c : img.condition(at, img.closeOf(open) + 1);
          } else if (rule.dotnet) {
            const c = args.length ? img.condition(...args[0]) : null;
            if (m[1] === "SkipWhen" || m[1] === "If") own = c;
            else if (m[1] === "SkipUnless" || m[1] === "IfNot") own = c === null ? null : negate(c);
          } else if (rule.xct) {
            const c = args.length ? img.condition(...args[0]) : null;
            own = m[1] === "If" ? c : c === null ? null : negate(c);
          } else if (rule.whole) own = img.condition(at, img.closeOf(open) + 1);
          if (rule.pyMark) {
            const inMark = pytestmark.find(([a, b]) => at >= a && at < b);
            const markOpen = at + m[0].length;
            const markCond = m[0].endsWith("skip") || img.flat[markOpen] !== "(" ? null : this.positionalOrKeyword(img.args(markOpen), "condition");
            if (inMark) {
              const container = this.innermost[n] >= 0 ? this.groupOf(this.innermost[n]) : null;
              this.addMarker({ kind: "skip", form: "module", line: n, owner: container === null ? "module" : container, at, condition: markCond });
              continue;
            }
            own = markCond;
          }
          let moduleLevel = Boolean(rule.module);
          if (rule.moduleLevel && hasArgs && args.some((r) => /^allow_module_level\s*=\s*True$/.test(img.slice(r)))) moduleLevel = true;
          this.statement({ kind, line: n, at, condition: own, moduleLevel, existing: rule.existing });
        }
      }
    }
  }

  // The identifier a member chain ending before `arrow` starts from, and
  // the "(" of its call or -1: `it('x', f)->with(...)` gives "it",
  // `collect([1])->map(f)` gives "collect", `$items` gives "$items"; null
  // when it starts elsewhere.
  chainRoot(arrow) {
    const { img } = this;
    const f = img.flat;
    let j = arrow - 1;
    for (let step = 0; step < 64; step++) {
      while (j >= 0 && /\s/.test(f[j])) j--;
      let open = -1;
      if (f[j] === ")" || f[j] === "]") {
        open = img.partner[j];
        if (open < 0 || open > j) return null;
        j = open - 1;
        while (j >= 0 && /\s/.test(f[j])) j--;
      }
      let k = j;
      while (k >= 0 && /[\w$]/.test(f[k])) k--;
      if (k === j) return null;
      const name = f.slice(k + 1, j + 1);
      j = k;
      while (j >= 0 && /\s/.test(f[j])) j--;
      if (f[j] === ">" && f[j - 1] === "-") { j -= 2; continue; }
      if (f[j] === ":" && f[j - 1] === ":") { j -= 2; continue; }
      return { name, open: f[open] === "(" ? open : -1 };
    }
    return null;
  }

  // Test context skips: `ctx.skip()`, `ctx.skip(cond, "why")`, `t.todo()`,
  // and a destructured `skip()`, in the callback of the test or hook that
  // passes the context. A string or no argument is unconditional.
  // A callback nested in another is read once, by its own context: the outer
  // one skips it, so nesting costs linear time.
  // A helper function of the file that a callback passes its context to
  // (`needDb(ctx)`) skips through the parameter that receives it, one level
  // deep (final fixes, stage 3); the helper's statements reach the tests
  // that call it, as any helper's do.
  contextMarkers() {
    const { img } = this;
    const cache = new Map();
    const read = (a, b, re, todo) => {
      const text = img.flat.slice(a, b);
      re.lastIndex = 0;
      for (let m = re.exec(text); m; m = re.exec(text)) {
        const word = m.slice(1).find((g) => g !== undefined);
        const kind = word === "todo" || todo.includes(word) ? "todo" : "skip";
        const at = a + m.index;
        const open = at + m[0].length - 1;
        const args = img.args(open);
        const first = args.length ? img.slice(args[0]) : "";
        const condition = !args.length || isString(first) ? null : img.condition(...args[0]);
        this.statement({ kind, line: img.lineOf(at), at, condition });
      }
    };
    const helpers = new Map();
    if (this.lang === "js" || this.lang === null) {
      for (const d of this.decls) if (d.kind === "function" && d.name && d.params >= 0 && d.bodyOpen >= 0 && d.bodyClose > d.bodyOpen) helpers.set(d.name, d);
    }
    const passed = new Map(); // helper declaration -> argument positions given a context
    const CALL = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g;
    const items = this.decls.filter((d) => d.ctx).map((d) => ({ ctx: d.ctx, holes: [] })).sort((a, b) => a.ctx.from - b.ctx.from);
    const stack = [];
    for (const item of items) {
      while (stack.length && stack[stack.length - 1].ctx.to <= item.ctx.from) stack.pop();
      if (stack.length) stack[stack.length - 1].holes.push(item.ctx);
      stack.push(item);
    }
    for (const { ctx, holes } of items) {
      const words = [];
      if (ctx.object && ctx.object !== "this") words.push(ctx.object.replace(/\$/g, "\\$") + String.raw`\s*\.\s*(skip|todo)`);
      for (const name of ctx.skip) words.push("(" + name.replace(/\$/g, "\\$") + ")");
      for (const name of ctx.todo) words.push("(" + name.replace(/\$/g, "\\$") + ")");
      if (!words.length) continue;
      const source = String.raw`(?<![\w$.])(?:${words.join("|")})\s*\(`;
      if (!cache.has(source)) cache.set(source, new RegExp(source, "g"));
      const re = cache.get(source);
      const segments = [];
      let from = ctx.from;
      for (const hole of holes) { if (hole.from > from) segments.push([from, hole.from]); from = Math.max(from, hole.to); }
      if (ctx.to > from) segments.push([from, ctx.to]);
      for (const [a, b] of segments) {
        read(a, b, re, ctx.todo);
        if (!helpers.size || !ctx.object || ctx.object === "this") continue;
        const text = img.flat.slice(a, b);
        CALL.lastIndex = 0;
        for (let m = CALL.exec(text); m; m = CALL.exec(text)) {
          const helper = helpers.get(m[1]);
          if (!helper) continue;
          const args = img.args(a + m.index + m[0].length - 1);
          for (let k = 0; k < args.length; k++) {
            if (img.slice(args[k]).trim() !== ctx.object) continue;
            if (!passed.has(helper)) passed.set(helper, new Set());
            passed.get(helper).add(k);
          }
        }
      }
    }
    for (const [helper, positions] of passed) {
      const params = img.flat.slice(helper.params + 1, Math.max(helper.params + 1, img.partner[helper.params])).split(",");
      for (const k of positions) {
        const m = /^\s*([A-Za-z_$][\w$]*)/.exec(params[k] || "");
        if (!m || m[1] === "this") continue;
        // `t.skip(` is read anywhere by the statement rules already.
        const kinds = m[1] === "t" ? "todo" : "skip|todo";
        const source = String.raw`(?<![\w$.])${m[1].replace(/\$/g, "\\$")}\s*\.\s*(${kinds})\s*\(`;
        if (!cache.has(source)) cache.set(source, new RegExp(source, "g"));
        read(helper.bodyOpen, helper.bodyClose, cache.get(source), EMPTY);
      }
    }
  }

  // pytestmark entries through an alias: `pytestmark = broken`,
  // `pytestmark = [requires_net, pytest.mark.usefixtures("db")]`.
  pytestmarkAliases(spans) {
    const { img } = this;
    for (const [a, b] of spans) {
      const n = img.lineOf(a);
      const container = this.innermost[n] >= 0 ? this.groupOf(this.innermost[n]) : null;
      const text = img.flat.slice(a, b);
      const re = /(?<![\w.])([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/g;
      for (let m = re.exec(text); m; m = re.exec(text)) {
        const at = a + m.index;
        const open = img.skipSpace(at + m[0].length, b);
        const own = img.flat[open] === "(" ? open : null;
        const alias = this.pyAliases.get(m[1]);
        const found = alias ? this.pyMarkers(alias.path, alias.args !== null ? alias.args : own)
          : pytestMark(m[1], this.pyImports) === "usefixtures" ? this.pyMarkers(m[1], own) : [];
        for (const mk of found) {
          if (mk.uses) {
            if (container === null) this.moduleUses.push(...mk.uses);
            else (this.decls[container].uses ||= []).push(...mk.uses);
          } else {
            this.addMarker({ kind: mk.kind, form: "module", line: img.lineOf(at), owner: container === null ? "module" : container, at, condition: mk.condition || null });
          }
        }
      }
    }
  }

  // Whether the call closing at `close` is a declaration head's call.
  chainedToHead(close) {
    const open = this.img.partner[close];
    if (open < 0) return false;
    if (!this.bodyOpens) this.bodyOpens = new Set(this.decls.map((d) => d.bodyOpen));
    return this.bodyOpens.has(open);
  }

  // Whether `at` lies inside an annotation; spans are in offset order.
  inAnnotation(at) {
    return inSpans(this.annotationSpans, at);
  }

  // pytestmark statements: [a, b) flat ranges.
  pytestmarkSpans() {
    const { img } = this;
    const spans = [];
    for (let n = 0; n < img.N; n++) {
      const code = img.lines[n].code;
      if (!/^\s*pytestmark\s*(?::[^=]*)?=/.test(code)) continue;
      const a = img.starts[n];
      let b = img.lineEnd(n);
      const open = code.search(/[([]/);
      if (open >= 0) b = Math.max(b, img.closeOf(a + open) + 1);
      spans.push([a, b]);
    }
    return spans;
  }

  // The nearest enclosing group of decl `index` (itself if a group), or null.
  groupOf(index) {
    for (let k = index; k >= 0; k = this.decls[k].parent) if (this.decls[k].kind === "group") return k;
    return null;
  }

  // Place a statement marker: owner by scope, condition by guards.
  statement({ kind, line, at, condition, moduleLevel, existing }) {
    const container = this.containerAt(line, at);
    let owner = null;
    let via = null;
    let form = "statement";
    if (container >= 0) {
      const d = this.decls[container];
      if (moduleLevel && d.kind === "group") { owner = container; form = "module"; }
      else if (d.kind === "hook") {
        const group = d.parent >= 0 ? this.groupOf(d.parent) : null;
        owner = group === null ? "module" : group;
        via = "hook";
      } else if (d.kind === "function") { owner = container; via = "helper"; }
      else owner = container;
    } else if (moduleLevel) { owner = "module"; form = "module"; }
    const guards = this.guards(line, at, container);
    const parts = [...guards];
    if (condition) parts.push(condition);
    const joined = joinAll(parts);
    this.addMarker({ kind, form, line, owner, via, at, condition: joined, existing });
  }

  // -------------------------------------------------------- guards

  // The guard conditions of a statement at `at` on line n, outermost first:
  // every enclosing guard line within its container, then same-line guards.
  guards(n, at, container) {
    const stopLine = container >= 0 ? this.decls[container].line : -1;
    const out = this.lineGuards(n, stopLine).map((entry) => entry.cond);
    out.push(...this.sameLineGuards(n, at));
    return out;
  }

  // The enclosing guard lines of line n, up to stopLine, outermost first, as
  // { cond, line }. A line at n's column passed on the way up has the same
  // answer, so answers are remembered and a block of many sibling statements
  // costs linear time.
  lineGuards(n, stopLine) {
    const { img } = this;
    if (!this.guardMemo) this.guardMemo = new Map();
    const memo = this.guardMemo;
    const key = (k) => k + "|" + stopLine;
    if (memo.has(key(n))) return memo.get(key(n));
    let out = [];
    const siblings = [n];
    let limit = img.lines[n].column;
    let initial = true; // limit is still line n's column
    for (let k = n - 1; k > stopLine && limit > 0; k--) {
      const line = img.lines[k];
      if (initial && line.column === limit) {
        if (memo.has(key(k))) { out = memo.get(key(k)); break; }
        siblings.push(k);
      }
      if (line.column < 0 || line.column >= limit) continue;
      let target = k;
      const code = line.code.trim();
      const leading = /^[)\]}]+/.exec(code);
      if (leading && !GUARD.test(code.slice(leading[0].length).trim())) {
        // `) {`, `):`, or `})` closes a bracket opened above: read the line
        // that opened it.
        const closer = img.starts[k] + line.code.indexOf(leading[0]) + leading[0].length - 1;
        const opener = img.partner[closer];
        if (opener < 0) continue;
        target = img.lineOf(opener);
        if (target <= stopLine) break;
      } else if (!leading && this.continues(k)) continue;
      limit = img.lines[target].column;
      initial = false;
      const guard = this.guardAt(target);
      if (guard !== null) out.unshift({ cond: guard, line: target });
      k = target;
    }
    for (const k of siblings) memo.set(key(k), out);
    return out;
  }

  // Line k continues a statement: it starts inside a ( or [ bracket opened
  // above, or inside a multi-line literal.
  continues(k) {
    const { img } = this;
    const open = img.openAt[k];
    if (open >= 0 && img.flat[open] !== "{") return true;
    return img.contLimit[k] >= 0 && (open < 0 || img.lineOf(open) < img.contLimit[k]);
  }

  // The condition of the guard that opens the block on line k, or null. The
  // block is the last `{` on the line that stays open past it; without one,
  // the line's head (after leading closers) is read, as in Python and Ruby.
  guardAt(k) {
    const { img } = this;
    const lineStart = img.starts[k];
    const end = img.lineEnd(k);
    let brace = -1;
    for (let i = end - 1; i >= lineStart; i--) {
      if (img.flat[i] === "{" && (img.partner[i] < 0 || img.partner[i] > end)) { brace = i; break; }
    }
    const branch = brace >= 0 ? this.branchBefore(brace) : this.branchAtLine(k);
    return branch ? this.guardCondition(branch) : null;
  }

  // The branch statement whose block opens at `opener` ({, or Python's :).
  branchBefore(opener) {
    const { img } = this;
    // `if (A) if (B) {` opens B's block: the if whose condition closes right
    // before the opener, read by bracket depth.
    let c = opener - 1;
    while (c >= 0 && (img.flat[c] === " " || img.flat[c] === "	")) c--;
    if (c >= 0 && img.flat[c] === ")" && img.partner[c] >= 0 && img.partner[c] < c) {
      const inner = this.ifHeadAt(img.partner[c]);
      if (inner) return inner;
    }
    const k = img.lineOf(opener);
    const { start } = this.statementStart(img.starts[k], opener);
    const branch = this.branchFrom(start, k);
    if (branch) return branch;
    // Go's `if x := f(); x != nil {` holds a ; in its head.
    const head = this.branchAtLine(k);
    if (head && !/[{}]/.test(img.flat.slice(head.stmt, opener))) return head;
    return null;
  }

  branchAtLine(k) {
    const { img } = this;
    const lead = /^\s*[)\]}]*\s*/.exec(img.lines[k].code)[0].length;
    return this.branchFrom(img.starts[k] + lead, k);
  }

  // The branch heading the statement that ends at the `;` at `semi`: its
  // start is found by reading back through closed brackets (so a call broken
  // over lines counts as one) to a `;`, an open bracket, or a line start,
  // stopping at the first if condition passed on the way: a brace-less else
  // binds to the nearest unmatched if, so in `if (A) if (B) x(); else` the
  // statement that `;` ends is B's.
  branchEndingAt(semi) {
    const { img } = this;
    let i = semi - 1;
    for (let steps = 0; i >= 0 && steps < 4000; i--, steps++) {
      const c = img.flat[i];
      if (c === ")" || c === "]" || c === "}") {
        const open = img.partner[i];
        if (open >= 0 && open < i) {
          const head = c === ")" ? this.ifHeadAt(open) : null;
          if (head) return head;
          i = open;
          continue;
        }
        break;
      }
      if (c === "\n" || c === ";" || c === "(" || c === "[" || c === "{") break;
    }
    const start = i + 1;
    return this.branchFrom(start, img.lineOf(start));
  }

  // The if or else-if branch whose condition is the parenthesized group
  // opening at `open`, or null.
  ifHeadAt(open) {
    const { img } = this;
    let i = open - 1;
    while (i >= 0 && (img.flat[i] === " " || img.flat[i] === "	")) i--;
    if (i < 1 || img.flat[i] !== "f" || img.flat[i - 1] !== "i" || /[\w$.]/.test(img.flat[i - 2] || "")) return null;
    let start = i - 1;
    let j = start - 1;
    while (j >= 0 && (img.flat[j] === " " || img.flat[j] === "	")) j--;
    if (j >= 3 && j < start - 1 && img.flat.slice(j - 3, j + 1) === "else" && !/[\w$.]/.test(img.flat[j - 4] || "")) start = j - 3;
    return this.branchFrom(start, img.lineOf(start));
  }

  // The brace-less if on the same line whose body is the statement that
  // starts at `stmt` (`if (A) if (B) ...` for B's if), or null.
  outerIf(stmt) {
    const { img } = this;
    let c = stmt - 1;
    while (c >= 0 && (img.flat[c] === " " || img.flat[c] === "	")) c--;
    if (c < 0 || img.flat[c] !== ")" || img.partner[c] < 0 || img.partner[c] >= c) return null;
    return this.ifHeadAt(img.partner[c]);
  }

  // A branch keyword at the statement starting at `start` on line k.
  branchFrom(start, k) {
    const { img } = this;
    const text = img.flat.slice(start, img.lineEnd(k));
    const lead = /^\s*/.exec(text)[0].length;
    const g = GUARD.exec(text.slice(lead));
    if (!g) return null;
    return { keyword: g[1] === "elseif" ? "else if" : g[1].replace(/\s+/g, " "), stmt: start + lead, exprAt: start + lead + g[0].length, line: k };
  }

  // A guard's condition. else, elif, else if, elsif, and when add the
  // negated conditions of the branches before them.
  guardCondition(branch) {
    const { keyword } = branch;
    // A switch head is read through its cases, which carry its subject; so is
    // Ruby's case head.
    if (keyword === "switch" || (keyword === "case" && this.lang === "ruby")) return null;
    const own = keyword === "else" || keyword === "default" ? null : this.guardExpression(branch.exprAt);
    if (keyword === "case" || keyword === "default" || (keyword === "when" && this.lang === "ruby")) {
      const subject = this.switchSubject(branch);
      if (subject) return "switch(" + subject + ")" + (keyword === "default" ? "default" : "case(" + (own || "") + ")");
      if (keyword === "default") return "default";
      if (keyword === "case") return own;
    }
    if (keyword === "except" || keyword === "catch" || keyword === "rescue") return keyword + "(" + (own || "") + ")";
    const mine = keyword === "unless" ? (own === null ? null : negate(own)) : own;
    // The brace-less ifs whose body is this branch's if statement guard it too.
    const around = (head) => {
      const outer = head ? this.outerIf(head.stmt) : null;
      return outer ? this.guardCondition(outer) : null;
    };
    if (keyword === "else" || keyword === "elif" || keyword === "else if" || keyword === "elsif" || keyword === "when") {
      const earlier = this.earlierBranches(branch);
      return joinAll([around(earlier.head), ...earlier.map(negate), mine]) || keyword;
    }
    if (keyword === "if") return joinAll([around(branch), mine]);
    return mine;
  }

  // The subject of the switch, match, or case statement that a case, default,
  // or when branch belongs to, or null (a tagless switch has none). gofmt and
  // some lint styles put the case at the switch's column, so the subject is
  // found from the case, not by walking the enclosing lines.
  switchSubject(branch) {
    const { img, lang } = this;
    const k = branch.line;
    const column = img.lines[k].column;
    if (lang === "python" || lang === "ruby") {
      for (let j = k - 1; j >= 0; j--) {
        const line = img.lines[j];
        if (line.column < 0 || line.column > column || this.continues(j)) continue;
        const code = line.code.trim();
        const head = (lang === "python" ? /^match(?=[\s(])/ : /^case(?![\w$])/).exec(code);
        if (head) return this.guardExpression(img.starts[j] + line.code.indexOf(code) + head[0].length);
        if (line.column < column || !/^(?:when|in|else|case)(?![\w$])/.test(code)) return null;
      }
      return null;
    }
    const open = img.openAt[k];
    if (open < 0 || img.flat[open] !== "{") return null;
    const head = this.branchBefore(open);
    return head && head.keyword === "switch" ? this.guardExpression(head.exprAt) || null : null;
  }

  // The expression after a guard keyword: a parenthesized expression followed
  // by the body, or the text up to a body opener (`{`, Python `:`, Ruby
  // `then`) or the end of the line.
  guardExpression(at) {
    const span = this.guardSpan(at);
    return span === null ? null : span.cond;
  }

  // The expression after a guard keyword as { cond, end }: its normalized
  // text and the offset after it. A language whose if always takes parentheses (JS,
  // the JVM languages, C#, PHP, C) reads the group whatever follows it, so
  // `if (false) (a(), b());` is read as `false`. A bare condition reads on
  // past a line break that an operator ends (`if false &&`, gofmt) or that
  // the next line starts with `&&`, `||`, or the body's `{` (rustfmt), and
  // past a Python backslash; brackets are passed by depth, over lines.
  guardSpan(at) {
    const { img, lang } = this;
    const lineEnd = img.lineEnd(img.lineOf(at));
    const i = img.skipSpace(at, lineEnd);
    if (i >= lineEnd) return null;
    if (img.flat[i] === "(" && img.partner[i] > i) {
      const close = img.partner[i];
      const closeEnd = img.lineEnd(img.lineOf(close));
      const after = img.skipSpace(close + 1, closeEnd);
      const rest = img.flat.slice(after, Math.min(closeEnd, after + 5));
      if (PAREN_IFS.has(lang) || after >= closeEnd || /^[{:]/.test(rest) || /^(?:then|do)\b/.test(rest) || (/^[A-Za-z_$]/.test(rest) && !/^(?:and|or|is|in|not)\b/.test(rest))) {
        return { cond: img.condition(i, close + 1), end: close + 1 };
      }
    }
    let j = i;
    const limit = Math.min(img.flat.length, i + 4000);
    for (; j < limit; j++) {
      const c = img.flat[j];
      if (c === "(" || c === "[" || (c === "{" && (lang === "python" || lang === "ruby"))) {
        if (img.partner[j] > j) { j = img.partner[j]; continue; }
        break;
      }
      if (c === "\n") {
        const tail = img.flat.slice(i, j).trimEnd();
        if (lang === "python") { if (tail.endsWith("\\")) continue; break; }
        const next = img.flat.slice(j + 1, Math.min(img.flat.length, j + 200)).trimStart();
        if (tail && (/(?:&&|\|\||[=!<>]=|[<>+\-*/%|&^]|(?<![\w$])(?:and|or|not))$/.test(tail) || (lang === "ruby" ? /^(?:&&|\|\|)/ : /^(?:&&|\|\||\{)/).test(next))) continue;
        break;
      }
      if (c === "{" || (c === ";" && lang !== "go")) break;
      if (c === ":" && lang === "python") break;
      if (lang === "ruby" && (c === "t" || c === "d") && /^(?:then|do)\b/.test(img.flat.slice(j, j + 5)) && !/[\w$]/.test(img.flat[j - 1])) break;
    }
    return { cond: img.condition(i, j), end: j };
  }

  // Conditions of the branches before an else, elif, else if, elsif, or when
  // branch, in order. A brace chain is followed through the `}` before each
  // branch; an indentation chain through the line above at the same column.
  // The returned list's head is the chain's if, when it was reached.
  earlierBranches(branch) {
    const { img } = this;
    const out = [];
    out.head = null;
    let cur = branch;
    for (let step = 0; step < 64; step++) {
      let i = cur.stmt - 1;
      while (i >= 0 && /\s/.test(img.flat[i])) i--;
      let prev = null;
      // A brace-less if body ends at its `;`, on the else's line or on a
      // line of its own after a call broken over lines: the branch is the
      // statement that `;` ends, read back through its brackets to the
      // nearest if, before the line above at the else's column is read.
      if (i >= 0 && img.flat[i] === "}" && img.partner[i] >= 0) prev = this.branchBefore(img.partner[i]);
      else if (i >= 0 && img.flat[i] === ";") prev = this.branchEndingAt(i);
      if (!prev && !(i >= 0 && img.flat[i] === "}") && img.flat.slice(img.starts[cur.line], cur.stmt).trim() === "") {
        const col = img.lines[cur.line].column;
        for (let j = cur.line - 1; j >= 0; j--) {
          const l = img.lines[j];
          if (l.column < 0 || l.column > col) continue;
          if (l.column === col) prev = this.branchAtLine(j);
          break;
        }
      }
      if (!prev || prev.keyword === "else") break;
      const expr = this.guardExpression(prev.exprAt);
      if (expr !== null) out.unshift(prev.keyword === "unless" ? negate(expr) : expr);
      if (prev.keyword === "if") out.head = prev;
      if (prev.keyword !== "elif" && prev.keyword !== "else if" && prev.keyword !== "elsif" && prev.keyword !== "when") break;
      cur = prev;
    }
    return out;
  }

  // Where the statement holding `at` starts on its line, and the `{` (or
  // Python `:`) on this line whose block encloses it, or -1.
  statementStart(lineStart, at) {
    const { img, lang } = this;
    for (let i = at - 1; i >= lineStart; i--) {
      const c = img.flat[i];
      if (c === ")" || c === "]" || c === "}") {
        const opener = img.partner[i];
        if (c !== "}" && opener >= lineStart && opener < i) { i = opener; continue; }
        return { start: i + 1, opener: -1 };
      }
      if (c === "{" || (c === ":" && lang === "python")) return { start: i + 1, opener: i };
      if (c === "(" || c === "[" || c === ";" || c === ",") return { start: i + 1, opener: -1 };
      if (c === "=" && !/[=!<>+\-*/%&|^:]/.test(img.flat[i - 1] || "") && !/[=>~]/.test(img.flat[i + 1] || "")) return { start: i + 1, opener: -1 };
    }
    return { start: lineStart, opener: -1 };
  }

  // Where line n's statement begins when a guard or ternary is broken over
  // lines before it (formatter fixes, stage 2): Prettier ends a line with
  // `cond &&` or `cond ?`, or starts one with `&&`, `||`, `? `, or `: `; a
  // hand-broken ternary may end one with ` :` (not in Python, where a colon
  // opens a block). The start of the first line of that run, else of line n.
  guardLineStart(n) {
    const { img } = this;
    const tailOp = this.lang === "python" ? /(?:&&|\|\||\s\?)$/ : /(?:&&|\|\||\s[?:])$/;
    let k = n;
    for (let step = 0; step < 64; step++) {
      let p = k - 1;
      while (p >= 0 && img.lines[p].column < 0) p--;
      if (p < 0) break;
      const head = img.lines[k].code.trimStart();
      const tail = img.lines[p].code.trimEnd();
      if (!/^(?:&&|\|\||[?:](?=\s))/.test(head) && !tailOp.test(tail)) break;
      k = p;
    }
    return img.starts[k];
  }

  // Same-line guards: an if or else block opened earlier on the line, an if
  // or unless, &&, ||, or ternary ? (not ?. or ??) before the marker in its
  // statement, or a trailing Ruby or Python if or unless after it (unless
  // trailing is false: after a declaration head, it is in the body). A guard
  // or ternary broken over lines before the marker's line counts as on that
  // line; the list's `start` is where the statement starts.
  sameLineGuards(n, at, trailing = true) {
    const { img, lang } = this;
    const out = [];
    const lineStart = this.guardLineStart(n);
    const { start, opener } = this.statementStart(lineStart, at);
    out.start = start;
    if (opener >= 0) {
      const branch = this.branchBefore(opener);
      const c = branch ? this.guardCondition(branch) : null;
      if (c !== null) out.push(c);
    }
    // A leading return, yield, await, void, or else is not part of a guard;
    // PHP's elseif reads as else if.
    const lead = /^\s*(?:(return|yield|await|void|else)\b|(else)(?=if\b))?/.exec(img.flat.slice(start, at));
    const word = lead[1] || lead[2];
    const base = start + lead[0].length;
    const stmt = img.flat.slice(base, at);
    // A brace-less else (`else it.skip(...)`, `} else this.skip()`) guards
    // its statement as `else {` does: the earlier branches failed.
    if (word === "else" && opener < 0 && !/^\s*if\b/.test(stmt)) {
      const elseAt = start + lead[0].length - "else".length;
      const c = this.guardCondition({ keyword: "else", stmt: elseAt, exprAt: base, line: n });
      if (c !== null) out.push(c);
    }
    const ifm = /(?:^|[^\w$.])(if|unless)\b/.exec(stmt);
    if (ifm) {
      const c = this.guardExpression(base + ifm.index + ifm[0].length);
      if (c) out.push(ifm[1] === "unless" ? negate(c) : c);
      return out;
    }
    const ops = [];
    for (let i = 0; i < stmt.length; i++) {
      const c = stmt[i];
      const abs = base + i;
      if ((c === "(" || c === "[" || c === "{") && img.partner[abs] > abs && img.partner[abs] < at) { i = img.partner[abs] - base; continue; }
      if (c === "&" && stmt[i + 1] === "&") { ops.push({ op: "&&", i }); i++; }
      else if (c === "|" && stmt[i + 1] === "|") { ops.push({ op: "||", i }); i++; }
      else if (c === "?" && /\s/.test(stmt[i - 1] || "") && !/[.?:]/.test(stmt[i + 1] || "")) ops.push({ op: "?", i });
      else if (c === ":" && ops.some((o) => o.op === "?")) ops.push({ op: ":", i });
    }
    const ternary = ops.find((o) => o.op === "?");
    if (ternary) {
      const c = img.condition(base, base + ternary.i);
      if (c) out.push(ops.some((o) => o.op === ":" && o.i > ternary.i) ? negate(c) : c);
    } else if (ops.length) {
      const last = ops[ops.length - 1];
      const c = img.condition(base, base + last.i);
      if (c) out.push(last.op === "||" ? negate(c) : c);
    }
    if (trailing && (lang === "ruby" || lang === "python")) {
      const lineEnd = img.lineEnd(n);
      for (let j = at; j < lineEnd; j++) {
        const c = img.flat[j];
        if ((c === "(" || c === "[" || c === "{") && img.partner[j] > j) { j = img.partner[j]; continue; }
        if (c === ";") break; // the statement ends: a later if guards another one
        const t = /^(if|unless)\b/.exec(img.flat.slice(j, j + 7));
        if (!t || /[\w$.]/.test(img.flat[j - 1])) continue;
        let to = lineEnd;
        const rest = img.flat.slice(j, lineEnd);
        const elseAt = lang === "python" ? rest.search(/(?<![\w$.])else\b/) : -1;
        if (elseAt > 0) to = j + elseAt;
        const cond = img.condition(j + t[0].length, to);
        if (cond) out.push(t[1] === "unless" ? negate(cond) : cond);
        break;
      }
    }
    return out;
  }

  // -------------------------------------------------------- data markers

  dataMarkers() {
    const { img, lang } = this;
    // Options objects bound to an identifier that a test call passes.
    const bound = this.objectBindings();
    for (const [ident, users] of this.optionIdents) {
      const open = bound.get(ident);
      if (open === undefined || img.partner[open] < 0) continue;
      for (const found of this.options(open)) {
        for (const user of users) this.addMarker({ ...found, form: "data", owner: user });
      }
    }
    if (!DATA_LANGS.has(lang)) return;
    // Production Rust code with no test module holds no test to gate.
    if (lang === "rust" && !RUST_TEST_MODULE.test(img.flat)) return;
    const covered = mergeSpans(this.optionSpans);
    for (let n = 0; n < img.N; n++) {
      const code = img.lines[n].code;
      if (img.lines[n].column < 0 || !/(?:skip|only|todo)\s*:/.test(code)) continue;
      DATA_KEY.lastIndex = 0;
      for (let m = DATA_KEY.exec(code); m; m = DATA_KEY.exec(code)) {
        const at = img.starts[n] + m.index;
        if (inSpans(covered, at)) continue;
        const open = this.enclosingBracket(at);
        if (img.flat[open] !== "{" || !this.gatesTest(open, m[1])) continue;
        this.addMarker({ kind: KIND_OF[m[1]], form: "data", line: n, owner: null, at, row: true });
      }
    }
  }

  // Whether the literal opening at `open`, holding `key`, can gate a test
  // (final fixes, stage 1): an options or config argument of a test or group
  // call (`test.describe.configure({...})`), or a row of a test table, an
  // array of literals that the file iterates (`for (const c of cases)`,
  // `cases.forEach(`, `cases.each do`, `it.each(cases)`, `it.each([...])`),
  // and in Go or Rust any slice, array, or map literal of rows in a test file
  // or test module. A row's key gates only as a top-level key of the row (the
  // literal directly in the list) that the file reads (closing fixes, stage
  // 2): a key nested in a row's field (`want: { skip: true }`) is data, and
  // so is one no code reads. A literal bound to a name for an assertion,
  // passed to the code under test or to an assertion, or returned, is data.
  gatesTest(open, key) {
    const { img, lang } = this;
    const typed = lang === "go" || lang === "rust";
    let cur = open;
    let prevCur = -1;
    let inList = false;
    // Whether `open` is the row: the literal directly inside the first list.
    let isRow = false;
    for (let depth = 0; depth < 64; depth++) {
      const head = this.literalHead(cur);
      if (head.list && !inList) { inList = true; isRow = prevCur === open; }
      const prev = this.prevCode(head.start);
      const pc = prev >= 0 ? img.flat[prev] : "";
      const outer = this.outerBracket(cur);
      const oc = outer >= 0 ? img.flat[outer] : "";
      const element = outer >= 0 && (prev === outer || pc === ",");
      const value = pc === ":" || (pc === ">" && img.flat[prev - 1] === "=");
      if (oc === "(" && element) {
        const callee = /([A-Za-z_$][\w$]*)((?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*$/.exec(img.flat.slice(Math.max(0, outer - 120), outer));
        if (!callee) return false;
        const last = callee[2] ? callee[2].replace(/^[\s\S]*\.\s*/, "") : callee[1];
        if (ASSERT_CALLEE.test(last)) return false;
        // Options keep their rule; a row of `it.each([...])` is a row.
        return TEST_CALL_WORD.test(callee[1]) && (!inList || (isRow && this.readsKey(key)));
      }
      if (oc === "[" && (element || value) && this.arrayLiteral(outer)) {
        if (!inList) { inList = true; isRow = cur === open; }
        prevCur = cur;
        cur = outer;
        continue;
      }
      if (oc === "{" && (value || (typed && element))) { prevCur = cur; cur = outer; continue; }
      // The top literal: rows iterate, anything else is data.
      if (!inList || !isRow || !this.readsKey(key)) return false;
      if (typed) return true;
      if (img.flat[cur] === "[" && /^\s*\.\s*(?:forEach|each\w*|map|flatMap)\b/.test(img.flat.slice(img.closeOf(cur) + 1, img.closeOf(cur) + 40))) return true;
      const before = img.flat.slice(Math.max(0, head.start - 120), head.start);
      if (/(?<![\w$.])(?:of|in)\s*$/.test(before)) return true;
      const bound = /([A-Za-z_$][\w$]*)\s*(?::[^=;\n]*)?=\s*$/.exec(before);
      return Boolean(bound) && this.iterated(bound[1]);
    }
    return false;
  }

  // The start of a literal opening at `open` and whether it is a list: a Go
  // or Rust type before the brace (`Case{`, `[]Case{`, `map[string]Case{`,
  // `[]struct{ ... }{`) belongs to the literal, and a slice, array, or map
  // type makes it a list of rows.
  literalHead(open) {
    const { img, lang } = this;
    if (img.flat[open] !== "{" || (lang !== "go" && lang !== "rust")) return { start: open, list: false };
    let i = open - 1;
    while (i >= 0 && /\s/.test(img.flat[i])) i--;
    let start = open;
    if (img.flat[i] === "}" && img.partner[i] >= 0 && img.partner[i] < i) {
      let j = img.partner[i] - 1;
      while (j >= 0 && /\s/.test(img.flat[j])) j--;
      if (img.flat.slice(j - 5, j + 1) !== "struct") return { start: open, list: false };
      i = j - 6;
      start = i + 1;
    } else {
      // A type path: `Case`, `pkg.Case`, Rust's `a::Case`.
      const end = i;
      while (i >= 0 && (/[\w.]/.test(img.flat[i]) || (img.flat[i] === ":" && img.flat[i - 1] === ":"))) i -= img.flat[i] === ":" ? 2 : 1;
      if (i === end || !/[A-Za-z_]/.test(img.flat[i + 1])) return { start: open, list: false };
      start = i + 1;
    }
    let list = false;
    for (let k = 0; k < 8; k++) {
      // `&Case{` and `*T` belong to the literal too.
      while (i >= 0 && /[\s*&]/.test(img.flat[i])) { if (img.flat[i] !== " " && !/\s/.test(img.flat[i])) start = i; i--; }
      if (img.flat[i] !== "]" || img.partner[i] < 0 || img.partner[i] > i) break;
      list = true;
      i = img.partner[i] - 1;
      if (img.flat.slice(i - 2, i + 1) === "map") i -= 3;
      start = i + 1;
    }
    return { start, list };
  }

  // The offset of the last code character before `at`, or -1.
  prevCode(at) {
    let i = at - 1;
    while (i >= 0 && /\s/.test(this.img.flat[i])) i--;
    return i;
  }

  // A `[` that opens an array literal, not an index (`a[i]`).
  arrayLiteral(open) {
    const prev = this.prevCode(open);
    if (prev < 0) return true;
    const c = this.img.flat[prev];
    if (c === "!") return true; // vec![
    return !/[\w$)\]]/.test(c) || /(?<![\w$.])(?:return|of|in)$/.test(this.img.flat.slice(Math.max(0, prev - 6), prev + 1));
  }

  // Whether the file iterates the rows bound to `name`.
  iterated(name) {
    if (!this.iteratedMemo) this.iteratedMemo = new Map();
    if (this.iteratedMemo.has(name)) return this.iteratedMemo.get(name);
    const id = name.replace(/\$/g, "\\$");
    // A filter on the way counts (`.each(rows.filter(...))`,
    // `rows.filter(...).forEach(`).
    const re = new RegExp(String.raw`(?<![\w$.])(?:of|in)\s+` + id + String.raw`(?![\w$])|(?<![\w$.])` + id
      + String.raw`\s*\.\s*(?:filter\s*\([^;\n]*\)\s*\.\s*)?(?:forEach|each\w*|map|flatMap)\b|\.(?:each|for)\s*\(\s*` + id
      + String.raw`\s*(?:[,)]|\.\s*filter\s*\()`);
    const found = re.test(this.img.flat);
    this.iteratedMemo.set(name, found);
    return found;
  }

  // Whether the file reads a row's `key` (closing fixes, stage 2): a member
  // (`r.skip`, `r?.skip`, Go's `tc.skip`) that is not called and not a member
  // of a test call word (`it.skip`, `describe.only.each`), an index by string
  // or Ruby symbol (`c['skip']`, `c[:skip]`, `c.fetch(:skip)`), a destructured
  // binding (`({ input, skip }) =>`, `for Case { skip, .. } in`), or a row
  // passed whole as a test call's options (`test(c.name, c, fn)`), which the
  // runner reads.
  readsKey(key) {
    if (!this.readsMemo) this.readsMemo = new Map();
    if (this.readsMemo.has(key)) return this.readsMemo.get(key);
    const { img } = this;
    const f = img.flat;
    let found = false;
    const member = new RegExp(String.raw`(?:([A-Za-z_$][\w$]*)|[)\]])\s*\??\.\s*` + key + String.raw`(?![\w$])(?!\s*\()`, "g");
    for (let m = member.exec(f); m && !found; m = member.exec(f)) found = !(m[1] && TEST_CALL_WORD.test(m[1]));
    if (!found) found = new RegExp(String.raw`\[\s*:` + key + String.raw`\s*\]|(?<![\w$])(?:fetch|dig)\s*\(\s*:` + key + String.raw`(?![\w$])`).test(f);
    if (!found) {
      const index = /(?:\[|(?<![\w$])(?:fetch|dig)\s*\()\s*""/g;
      for (let m = index.exec(f); m && !found; m = index.exec(f)) found = img.stringAt(m.index + m[0].length - 2) === key;
    }
    if (!found) found = new RegExp(String.raw`[{,]\s*` + key + String.raw`\s*(?=[,}]|=(?![=>]))`).test(f);
    // A renamed binding (`{ skip: skipped }`, Rust's `skip: ref ignored`)
    // is a destructuring only where a pattern stands (patternAt). An object
    // literal passed to a call, in a ternary branch, as a default value, or
    // as an inline type is not one.
    if (!found) {
      const renamed = new RegExp(String.raw`[{,]\s*` + key + String.raw`\s*:\s*(?:(?:ref|mut)\s+)*[A-Za-z_$][\w$]*\s*(?=[,}=])`, "g");
      for (let m = renamed.exec(f); m && !found; m = renamed.exec(f)) {
        const open = this.enclosingBracket(m.index + 1);
        if (open >= 0 && f[open] === "{") found = this.patternAt(open);
      }
    }
    if (!found) {
      const bound = this.objectBindings();
      for (const ident of this.optionIdents.keys()) if (!bound.has(ident)) { found = true; break; }
    }
    this.readsMemo.set(key, found);
    return found;
  }

  // Whether the `{` or `[` at `open` opens a destructuring pattern, told from
  // a literal by what stands before it (formatter fixes, stage 3): a
  // declaration's const, let, or var; Rust's let, for, or closure `|` before
  // a struct pattern's type; the `[` or `,` of an array pattern, or the `:` of
  // an object pattern, around it; the `(` or `,` of a parameter list, whose
  // `)` is followed by `=>`, `{`, or a return type's `:`, or of a for head or
  // Rust's let; or a statement's start or a `(` when an assignment's `=`
  // follows it, or (after a `(`) a type annotation's `:`, `of`, or `in`. An
  // object in a ternary branch, after a default value's `=`, as an inline type
  // after a `:`, or among a call's arguments is a literal.
  patternAt(open, depth = 0) {
    const { img } = this;
    const f = img.flat;
    const close = img.partner[open];
    if (depth > 32 || !(close > open)) return false;
    const follows = (at, re) => re.test(f.slice(at + 1, at + 40));
    let start = open;
    let p = this.prevCode(open);
    if (p >= 0 && /[\w$]/.test(f[p])) {
      let s = p;
      while (s > 0 && /[\w$:]/.test(f[s - 1])) s--;
      const word = f.slice(s, p + 1);
      if (/^(?:const|let|var)$/.test(word)) return true;
      // Rust's struct pattern: `Case { .. }`, `&mod::Case { .. }`.
      if (f[open] !== "{" || !/^(?:[A-Za-z_]\w*::)*[A-Z]\w*$/.test(word)) return false;
      start = s;
      p = this.prevCode(s);
      if (p >= 0 && f[p] === "&") p = this.prevCode(p);
      if (p >= 0 && /[\w$]/.test(f[p])) return /(?<![\w$])(?:let|for)$/.test(f.slice(Math.max(0, p - 3), p + 1));
      // A closure's parameter stands before its `|` or type; after the
      // closing `|` the struct is the closure's value.
      if (p >= 0 && f[p] === "|" && f[p - 1] !== "|") return follows(close, /^\s*(?:\||:(?!:))/);
    }
    if (p < 0 || f[p] === ";" || f[p] === "{" || f[p] === "}") return follows(close, /^\s*=(?![=>])/);
    const c = f[p];
    const outer = c === "(" || c === "[" ? p : c === "," || c === ":" ? this.enclosingBracket(start) : -1;
    if (outer < 0) return false;
    if (f[outer] === "[") return c !== ":" && this.patternAt(outer, depth + 1);
    if (f[outer] === "{") return c === ":" && this.patternAt(outer, depth + 1);
    if (f[outer] !== "(" || c === ":") return false;
    if (follows(close, /^\s*(?:=(?![=>])|:(?!:)|(?:of|in)(?![\w$]))/)) return true;
    if (/(?<![\w$])(?:for(?:\s+await)?|let)\s*$/.test(f.slice(Math.max(0, outer - 12), outer))) return true;
    const end = img.partner[outer];
    return end > outer && follows(end, /^\s*(?:=>|\{|:(?!:))/);
  }

  // Each name a `const`, `let`, or `var` binds to an object literal, with the
  // offset of its first such literal's `{`, read in one pass over the file
  // (layout fixes, stage 2), so a file of many options objects stays linear.
  objectBindings() {
    if (this.objectBindingsMemo) return this.objectBindingsMemo;
    const out = new Map();
    const re = /(?<![\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]*)?=\s*\{/g;
    for (let m = re.exec(this.img.flat); m; m = re.exec(this.img.flat)) if (!out.has(m[1])) out.set(m[1], m.index + m[0].length - 1);
    this.objectBindingsMemo = out;
    return out;
  }

  // The offset of the innermost bracket enclosing `at`, or -1.
  enclosingBracket(at) {
    const { img } = this;
    for (let i = at - 1; i >= 0 && i > at - 20000; i--) {
      const c = img.flat[i];
      if (c === ")" || c === "]" || c === "}") {
        if (img.partner[i] >= 0 && img.partner[i] < i) { i = img.partner[i]; continue; }
        return -1;
      }
      if (c === "(" || c === "[" || c === "{") return i;
    }
    return -1;
  }


  // The bracket enclosing the opening bracket at `open`, or -1. Brackets that
  // close before `open` are its siblings and share its answer, which is
  // remembered, so a line of many sibling literals costs linear time.
  outerBracket(open) {
    const { img } = this;
    if (!this.outerMemo) this.outerMemo = new Map();
    const memo = this.outerMemo;
    if (memo.has(open)) return memo.get(open);
    const visited = [open];
    let result = -1;
    for (let i = open - 1; i >= 0; i--) {
      const c = img.flat[i];
      if (c === ")" || c === "]" || c === "}") {
        const p = img.partner[i];
        if (p < 0 || p > i) break;
        if (memo.has(p)) { result = memo.get(p); break; }
        visited.push(p);
        i = p;
        continue;
      }
      if (c === "(" || c === "[" || c === "{") { result = i; break; }
    }
    for (const v of visited) memo.set(v, result);
    return result;
  }

  // The nearest line above n that encloses it: a smaller column, not a
  // continuation; a line of leading closers is read as the line it closes.
  // A line at the same column above n, skipped on the way, has the same
  // answer, so answers are remembered and a block of many sibling lines costs
  // linear time.
  enclosingLine(n) {
    const { img } = this;
    let limit = img.lines[n].column;
    if (limit < 0) return -1;
    if (!this.enclosingMemo) this.enclosingMemo = new Map();
    const memo = this.enclosingMemo;
    if (memo.has(n)) return memo.get(n);
    const siblings = [n];
    let result = -1;
    for (let k = n - 1; k >= 0; k--) {
      const line = img.lines[k];
      if (line.column === limit) {
        if (memo.has(k)) { result = memo.get(k); break; }
        siblings.push(k);
      }
      if (line.column < 0 || line.column >= limit) continue;
      const leading = /^\s*([)\]}]+)/.exec(line.code);
      if (leading && !GUARD.test(line.code.slice(leading[0].length).trim())) {
        const opener = img.partner[img.starts[k] + leading[0].length - 1];
        if (opener < 0) continue;
        result = img.lineOf(opener);
        break;
      }
      if (!leading && this.continues(k)) continue;
      result = k;
      break;
    }
    for (const k of siblings) memo.set(k, result);
    return result;
  }

  // -------------------------------------------------------- names and calls

  // A qualified name is the names of the enclosing groups and tests, the
  // receiver, and the name, joined by " > ". Each declaration's path of
  // enclosing names is built from its parent's (a parent always comes first),
  // and a path longer than QNAME_PATH characters is replaced by a digest of
  // itself, so deep nesting costs linear time and space while equal paths stay
  // equal.
  qualify() {
    const paths = new Array(this.decls.length).fill(null); // null: no enclosing names
    const join = (above, name) => (above === null ? "" : above + " > ") + name;
    for (let i = 0; i < this.decls.length; i++) {
      const d = this.decls[i];
      const above = d.parent >= 0 && d.parent < i ? paths[d.parent] : null;
      paths[i] = above;
      if (d.kind === "group" || d.kind === "test") {
        const joined = join(above, d.name === null ? "?" : d.name);
        paths[i] = joined.length > QNAME_PATH ? "#" + createHash("sha1").update(joined).digest("hex").slice(0, 16) : joined;
      }
      if ((d.kind !== "test" && d.kind !== "group") || d.name === null) { d.qname = null; continue; }
      d.qname = join(d.receiver ? join(above, d.receiver) : above, d.name);
    }
  }

  calls() {
    const { img } = this;
    const helpers = new Set(this.decls.filter((d) => d.kind === "function" && d.name).map((d) => d.name));
    this.moduleCalls = this.moduleUses.filter((name) => helpers.has(name));
    for (const d of this.decls) {
      d.calls = EMPTY;
      // Fixtures named by usefixtures on a test or a class.
      const uses = (d.uses || EMPTY).filter((name) => helpers.has(name) && name !== d.name);
      if (d.kind === "group") { if (uses.length) d.calls = [...new Set(uses)]; continue; }
      if (!helpers.size || (d.kind !== "test" && d.kind !== "hook")) continue;
      const from = d.params >= 0 ? d.params : d.at;
      const to = img.lineEnd(d.end);
      const found = new Set(uses);
      const re = /[A-Za-z_$][\w$]*/g;
      const text = img.flat.slice(from, to);
      // A Go method test reaches its suite's helpers through its receiver.
      const goReceiver = this.lang === "go" ? (/^func\s*\(\s*([A-Za-z_]\w*)/.exec(img.flat.slice(d.at, d.at + 100)) || [])[1] : undefined;
      for (let m = re.exec(text); m; m = re.exec(text)) {
        const name = m[0];
        if (!helpers.has(name) || name === d.name || found.has(name)) continue;
        if (m.index === 0 && from === d.at && this.aliases.has(name)) continue; // the wrapper the test is called through
        const object = memberObject(text, m.index);
        if (object !== null && !SELF_OBJECTS.has(object) && object !== goReceiver) continue;
        found.add(name);
      }
      d.calls = [...found];
    }
  }

  // -------------------------------------------------------- result

  result() {
    const { img } = this;
    const bodies = this.bodyDigests();
    const decls = this.decls.map((d, index) => {
      const out = {
        kind: d.kind, name: d.name, qname: d.qname, line: d.line + 1, end: d.end + 1, column: img.lines[d.line].column,
        parent: d.parent, calls: d.calls,
      };
      if (d.cases !== undefined) out.cases = d.cases;
      if (d.fixture) out.fixture = true;
      if (d.kind === "test") out.body = bodies.get(index);
      return out;
    });
    const markers = [];
    const seen = new Set();
    const rowLines = new Set();
    for (const mk of this.markers) {
      let conditional = false;
      let condition = null;
      if (mk.condition !== null) {
        const c = classifyCondition(mk.condition);
        if (c === "never") continue;
        if (c === "conditional") { conditional = true; condition = mk.condition; }
      }
      // An alias's markers share their call's offset; dup tells them apart.
      const id = mk.kind + "|" + mk.form + "|" + mk.at + "|" + mk.owner + (mk.dup === null ? "" : "|" + mk.dup);
      if (seen.has(id)) continue;
      seen.add(id);
      const ownerLine = typeof mk.owner === "number" ? this.decls[mk.owner].line : -1;
      let key = img.lineKey(mk.line) + "|" + img.lineKey(this.enclosingLine(mk.line));
      if (mk.form === "annotation") key += "|" + img.lineKey(mk.target >= 0 ? mk.target : ownerLine);
      const out = {
        kind: mk.kind, form: mk.form, line: mk.line + 1, owner: mk.owner, via: mk.via, conditional, condition,
        text: (img.raw[mk.line] || "").trim(), key, row: mk.row,
      };
      if (mk.existing) out.existing = true;
      if (mk.collect) out.collect = true;
      if (mk.row) {
        out.bare = this.rowText(mk.line);
        out.scope = this.scopeName(typeof mk.owner === "number" ? mk.owner : this.innermost[mk.line]);
        rowLines.add(mk.line);
      }
      markers.push(out);
    }
    markers.sort((a, b) => a.line - b.line);
    return {
      language: img.language, family: img.family, decls, markers, constraints: this.constraints, bindings: bindings(img, this),
      moduleCalls: this.moduleCalls,
      rows: this.unmarkedRows(rowLines),
      blocks: this.blocks.map((b) => ({
        kind: b.kind, line: b.line + 1, from: b.from + 1, to: b.to + 1, owner: b.owner, text: (img.raw[b.line] || "").trim(),
        ...(b.fromAt === undefined ? {} : { fromCol: b.fromAt - img.starts[b.from], toCol: b.toAt - img.starts[b.to] }),
      })),
    };
  }

  // A digest of each test's body, read as normalized code with its strings'
  // values kept: a call's callback (the argument past its title that is a
  // function expression: an arrow, a function, Go's func, PHP's fn, async or
  // not; a reference to a named function is not one), a braced body, or the
  // rest of the declaration after its parameters. A trailing timeout,
  // options, or retry argument (Jest, Vitest, Bun, Mocha, Ginkgo) is never
  // the body. Of a callback only the parameter list and the body count, so
  // an arrow and a function with the same block body are the same body. The
  // reading ignores line layout: whitespace counts only between two word
  // characters, and a comma before a closing bracket not at all, so Prettier
  // breaking a call over lines (`it(`, the title, the callback, `);`) keeps
  // its digest. A call with no function argument past its title has no body
  // to read, and its digest is its own: it matches no other test's, not even
  // another unread body, so pairing falls back to marker state for it alone.
  // Pairing tells same-titled tests apart by the digest, so a body that
  // reappears under a new marker is the test that gained it. A test nested
  // in another (a node:test subtest) enters its parent's digest as its own
  // digest, so deep nesting reads each character once.
  bodyDigests() {
    const { img } = this;
    // { region, params, body }: the text a test takes up in its parent, the
    // normalized parameter list, and the body read for the digest.
    const read = (d) => {
      let from = d.bodyOpen >= 0 ? d.bodyOpen : d.params >= 0 ? d.params : d.at;
      let to = img.lineEnd(d.end);
      if (d.bodyOpen >= 0 && d.bodyClose > d.bodyOpen) {
        to = d.bodyClose + 1;
        if (img.flat[d.bodyOpen] === "(") {
          const args = img.args(d.bodyOpen).filter((r) => r[1] > r[0]);
          for (let k = args.length - 1; k >= 1; k--) {
            const fn = this.callbackParts(args[k]);
            if (fn) return { region: args[k], params: fn.params, body: fn.body };
          }
          return { region: [from, from], params: "", body: [from, from] };
        }
      }
      const span = [from, Math.max(from, to)];
      return { region: span, params: "", body: span };
    };
    const spans = new Map();
    const inner = new Map();
    this.decls.forEach((d, i) => {
      if (d.kind !== "test") return;
      spans.set(i, read(d));
      let p = d.parent;
      while (p >= 0 && this.decls[p].kind !== "test") p = this.decls[p].parent;
      if (p >= 0) { if (!inner.has(p)) inner.set(p, []); inner.get(p).push(i); }
    });
    const out = new Map();
    for (let i = this.decls.length - 1; i >= 0; i--) {
      if (!spans.has(i)) continue;
      const { region, params, body: [from, to] } = spans.get(i);
      if (region[1] <= region[0] || to <= from) { out.set(i, "unread:" + ++unreadBodies); continue; }
      const hash = createHash("sha1");
      hash.update(params + "\u0002");
      let at = from;
      for (const c of inner.get(i) || []) {
        const [a, b] = spans.get(c).region;
        if (a < at || b > to) continue;
        hash.update(this.bodyPiece(at, a) + "\u0000" + out.get(c) + "\u0000");
        at = b;
      }
      hash.update(this.bodyPiece(at, to));
      out.set(i, hash.digest("hex").slice(0, 16));
    }
    return out;
  }

  // The parameter list and body of the function expression that argument
  // range r holds, or null: an arrow (`(a) =>`, `a =>`, with a return type or
  // not), a function, Go's func, or PHP's fn or function with its use list,
  // any of them async or static. A bare parameter reads as its parenthesized
  // list, so `done =>` and `function (done)` hold the same parameters.
  callbackParts(r) {
    const { img } = this;
    const text = img.flat.slice(r[0], Math.min(r[1], r[0] + 400));
    const m = /^(?:(?:async|static)\s+)*(?:(function|func|fn)\b\s*\*?\s*(?:[A-Za-z_$][\w$]*\s*)?)?(?:<[^()]*>\s*)?(?:(\()|([A-Za-z_$][\w$]*)\s*=>)/.exec(text);
    if (!m) return null;
    const keyword = m[1];
    if (m[3]) {
      if (keyword) return null;
      return { params: "(" + m[3] + ")", body: img.trim(r[0] + m[0].length, r[1]) };
    }
    const open = r[0] + m[0].length - 1;
    const close = img.partner[open];
    if (close < open || close >= r[1]) return null;
    let j = img.skipSpace(close + 1, r[1]);
    if (keyword && /^use\s*\(/.test(img.flat.slice(j, j + 8))) {
      const use = img.flat.indexOf("(", j);
      if (img.partner[use] < use || img.partner[use] >= r[1]) return null;
      j = img.skipSpace(img.partner[use] + 1, r[1]);
    }
    // A return type (TypeScript's or PHP's `: T`, Go's result) before the body.
    let k = j;
    for (; k < r[1]; k++) {
      const c = img.flat[k];
      if (c === "{" || (c === "=" && img.flat[k + 1] === ">")) break;
      if ((c === "(" || c === "[") && img.partner[k] > k) k = img.partner[k];
    }
    if (k >= r[1] || (k > j && img.flat[j] !== ":" && keyword !== "func")) return null;
    const params = this.bodyPiece(open, close + 1);
    if (img.flat[k] === "=") {
      if (keyword === "function" || keyword === "func") return null;
      return { params, body: img.trim(k + 2, r[1]) };
    }
    if (!keyword) return null;
    const end = img.partner[k] > k && img.partner[k] < r[1] ? img.partner[k] + 1 : r[1];
    return { params, body: [k, end] };
  }

  // Code [a, b) with whitespace kept only as one space between two word
  // characters and no comma before a closing bracket, then the values of
  // the strings whose placeholders it holds.
  bodyPiece(a, b) {
    const { img } = this;
    if (b <= a) return "";
    let out = img.flat.slice(a, b).replace(/\s+/g, " ").replace(/ (?![\w$])|(?<![\w$]) |,(?= ?[)\]}])/g, "");
    const last = img.lineOf(b - 1);
    for (let n = img.lineOf(a); n <= last; n++) {
      const { strings } = img.lines[n];
      if (!strings.length) continue;
      const cols = img.placeholders(n);
      const base = img.starts[n];
      // The first placeholder at or after a, found by halving, so many
      // tests on one line cost no more than their own strings.
      let lo = 0;
      let hi = cols.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (base + cols[mid] < a) lo = mid + 1; else hi = mid;
      }
      for (let k = lo; k < cols.length && base + cols[k] < b; k++) out += "\u0001" + (strings[k] === undefined ? "" : strings[k]);
    }
    return out;
  }

  // A row's code with its own marker taken out, so the same row with and
  // without a skip compares equal: `{ name: "a", skip: true }` reads as
  // `{name:"a"}`, `pytest.param(1, 2, marks=pytest.mark.skip)` as `(1,2)`.
  rowText(n) {
    if (!this.rowCache) this.rowCache = new Map();
    let text = this.rowCache.get(n);
    if (text === undefined) { text = this.readRow(n); this.rowCache.set(n, text); }
    return text;
  }

  readRow(n) {
    let out = this.img.lineNorm(n).replace(/(^|[^\w$.?:])(?:skip|only|todo):true(?![\w$]),?/g, "$1");
    if (out.startsWith("pytest.param(")) {
      out = "(" + out.slice("pytest.param(".length);
      const at = out.search(/(?<![\w$])marks=/);
      if (at >= 0) {
        let j = at + "marks=".length;
        for (let depth = 0; j < out.length; j++) {
          const c = out[j];
          if (c === "(" || c === "[" || c === "{") depth++;
          else if (c === ")" || c === "]" || c === "}") { if (depth === 0) break; depth--; } else if (c === "," && depth === 0) { j++; break; }
        }
        out = out.slice(0, at) + out.slice(j);
      }
    }
    out = out.replace(/,(?=[)\]}])/g, "").replace(/,+$/, "");
    return out.length > LINE_KEY ? "#" + createHash("sha1").update(out).digest("hex").slice(0, 16) : out;
  }

  // The rows beside the marked ones that hold no row marker: every line the
  // same table line encloses, read as rowText. Pairing uses them to tell a
  // skip moved onto an unchanged row from a skipped row edited in place.
  unmarkedRows(rowLines) {
    const { img } = this;
    const out = new Set();
    const tables = new Set();
    for (const n of rowLines) tables.add(this.enclosingLine(n));
    for (const table of tables) {
      if (table < 0) continue;
      const column = img.lines[table].column;
      for (let k = table + 1; k < img.N; k++) {
        const line = img.lines[k];
        if (line.column < 0) continue;
        if (line.column <= column && !BRACKET_ONLY.test(line.code) && !this.continues(k)) break;
        if (!rowLines.has(k) && this.enclosingLine(k) === table) out.add(this.rowText(k));
      }
    }
    return [...out];
  }

  // The qualified name of decl d or of the nearest enclosing named one, or
  // "module".
  scopeName(d) {
    for (let k = d; k >= 0; k = this.decls[k].parent) {
      const decl = this.decls[k];
      if (decl.qname || decl.name) return decl.qname || decl.name;
    }
    return "module";
  }
}

// The objects through which a test calls a helper of its own file as a method.
const SELF_OBJECTS = new Set(["self", "this", "cls", "$this"]);

// For a name at `at` in `text`: null when it is not a member access, else the
// identifier before its `.` or `->` ("" when that is not an identifier, as
// in `f().load` or `db?.load`).
function memberObject(text, at) {
  let j = at - 1;
  while (j >= 0 && /\s/.test(text[j])) j--;
  if (text[j] === ".") j--;
  else if (text[j] === ">" && text[j - 1] === "-") j -= 2;
  else return null;
  while (j >= 0 && /\s/.test(text[j])) j--;
  let k = j;
  while (k >= 0 && /[\w$]/.test(text[k])) k--;
  return text.slice(k + 1, j + 1);
}

// containerAt scans a line's heads directly up to this many; past it, a sweep.
const SWEEP_FROM = 64;
// A qualified name's path of enclosing names past this length is a digest.
const QNAME_PATH = 1000;
// A marker key's line past this length is a digest.
const LINE_KEY = 256;

// A binary heap ordered by `before(a, b)` (a comes out first).
class Heap {
  constructor(before) { this.before = before; this.items = []; }
  get size() { return this.items.length; }
  top() { return this.items[0]; }
  push(x) {
    const a = this.items;
    a.push(x);
    for (let i = a.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (!this.before(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop() {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.before(a[l], a[m])) m = l;
        if (r < a.length && this.before(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

// Answers containerAt for one line's heads, exactly as the direct scan does,
// for queries that mostly rise. A head becomes a candidate once the query
// passes both its start and its body's opener (pending, ordered by that
// point), and is dropped for good once the query reaches its body's closer;
// the candidate starting last wins. A query below the previous one, or a head
// added that should already have been a candidate, starts the sweep over.
class Sweep {
  constructor(decls, heads) {
    this.decls = decls;
    this.heads = heads; // the line's head list, shared, so later heads appear
    this.reset();
  }

  reset() {
    const { decls } = this;
    this.pending = new Heap((a, b) => a.key < b.key);
    this.active = new Heap((a, b) => a.at > b.at || (a.at === b.at && a.pos > b.pos));
    this.seen = 0;
    this.last = -Infinity;
    this.ingest(decls);
  }

  ingest(decls) {
    for (; this.seen < this.heads.length; this.seen++) {
      const d = decls[this.heads[this.seen]];
      if (d.bodyOpen < 0) continue;
      const entry = { pos: this.seen, at: d.at, key: Math.max(d.at, d.bodyOpen), close: d.bodyClose };
      if (entry.key < this.last) return false;
      this.pending.push(entry);
    }
    return true;
  }

  query(q) {
    if (q < this.last || !this.ingest(this.decls)) this.reset();
    this.last = q;
    const { pending, active } = this;
    while (pending.size && pending.top().key < q) active.push(pending.pop());
    while (active.size && active.top().close >= 0 && active.top().close <= q) active.pop();
    return active.size ? this.heads[active.top().pos] : -1;
  }
}

// Sorted, disjoint [a, b) spans from any list of spans.
function mergeSpans(spans) {
  const sorted = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

// Whether `at` lies in one of sorted, disjoint spans.
function inSpans(spans, at) {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid][1] <= at) lo = mid + 1;
    else if (spans[mid][0] > at) hi = mid - 1;
    else return true;
  }
  return false;
}

// Names Python imports straight from unittest and pytest, each to the name it
// imports (`from unittest import skip as sk`, `from pytest import mark as m`,
// `from pytest import skip`), a parenthesized list over several lines
// included, and the names the pytest and unittest modules go by (`import
// pytest as pt`).
const PYTEST_FNS = new Set(["skip", "xfail", "importorskip"]);
function pythonImports(img) {
  const unittest = new Map();
  const markNames = new Set();
  const pytestFns = new Map();
  // The lines of the from-imports that bind each local name to pytest's
  // function, for pyShadowed's binding order.
  const pytestBinds = new Map();
  const bind = (local, fn, k) => {
    pytestFns.set(local, fn);
    if (!pytestBinds.has(local)) pytestBinds.set(local, []);
    pytestBinds.get(local).push(k);
  };
  const pytestNames = new Set(["pytest"]);
  const unittestNames = new Set(["unittest"]);
  const lines = img.lines;
  // Each simple statement of a line counts: an import after a `;`
  // (`import os; from pytest import skip`) binds like one at the line start
  // (formatter fixes, stage 3). Strings are blanked, so a `;` is code.
  for (let k = 0; k < lines.length; k++) for (const code of (lines[k].code || "").split(";")) {
    const from = /^\s*from\s+(pytest|unittest|_pytest\.outcomes)\s+import\s+(.+)$/.exec(code);
    if (from) {
      const parts = [from[2]];
      let closed = !from[2].includes("(") || from[2].includes(")");
      for (let j = k + 1; !closed && j < lines.length && j <= k + 200; j++) {
        parts.push(lines[j].code || "");
        closed = parts[parts.length - 1].includes(")");
      }
      for (const part of parts.join(" ").replace(/[()\\]/g, " ").split(",")) {
        const m = /^\s*([A-Za-z_]\w*|\*)(?:\s+as\s+([A-Za-z_]\w*))?\s*$/.exec(part);
        if (!m) continue;
        const local = m[2] || m[1];
        if (from[1] === "unittest") unittest.set(local, m[1]);
        else if (from[1] === "_pytest.outcomes") { if (PYTEST_FNS.has(m[1])) bind(local, m[1], k); }
        else if (m[1] === "*") { markNames.add("mark"); for (const w of PYTEST_FNS) bind(w, w, k); }
        else if (m[1] === "mark") markNames.add(local);
        else if (PYTEST_FNS.has(m[1])) bind(local, m[1], k);
      }
    }
    const i = /^\s*import\s+(.+)$/.exec(code);
    if (i) {
      for (const part of i[1].split(",")) {
        const as = /^\s*(pytest|unittest)\s+as\s+([A-Za-z_]\w*)\s*$/.exec(part);
        if (as) (as[1] === "pytest" ? pytestNames : unittestNames).add(as[2]);
      }
    }
  }
  if (unittest.has("*")) for (const w of ["skip", "skipIf", "skipUnless", "expectedFailure"]) unittest.set(w, w);
  return { unittest, markNames, pytestFns, pytestBinds, pytestNames, unittestNames };
}

// The pytest mark a decorator path names (`pytest.mark.skip`, `pt.mark.skip`,
// `mark.skip` or `m.skip` after `from pytest import mark [as m]`), or null.
function pytestMark(path, imported) {
  const parts = path.split(".");
  if (parts.length === 3 && parts[1] === "mark" && imported.pytestNames.has(parts[0])) return parts[2];
  if (parts.length === 2 && imported.markNames.has(parts[0])) return parts[1];
  return null;
}

// The unittest decorator a path names (`unittest.skip`, `ut.skipIf`, or a
// name imported from unittest, under its own name or an alias), or null.
function unittestWord(path, imported) {
  const parts = path.split(".");
  if (parts.length === 2 && imported.unittestNames.has(parts[0])) return parts[1];
  if (parts.length === 1 && imported.unittest.has(parts[0])) return imported.unittest.get(parts[0]);
  return null;
}

// JS bindings that name a test call: `const itDb = process.env.DB ? it :
// it.skip;`, `const xtest = it.skip`, `const itPg = it.skipIf(!PG)`. The value
// must be a reference to a test or group call, or a ternary whose branches
// all are. Name to { kind, markers: [{ kind, condition }] }, each branch's
// markers conditional on the ternary conditions that choose it.
function jsAliases(img) {
  const out = new Map();
  for (let n = 0; n < img.N; n++) {
    const code = img.lines[n].code;
    if (img.lines[n].column >= 0 && /^\s*import\s*\{/.test(code)) importAliases(img, img.starts[n] + code.indexOf("{"), out);
    if (img.lines[n].column < 0 || !/^\s*(?:export\s+)?(?:const|let|var)\s/.test(code)) continue;
    const m = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=(?![=>])\s*/.exec(code);
    if (!m) continue;
    const a = img.starts[n] + m[0].length;
    const b = valueEnd(img, a);
    if (!ALIAS_HINT.test(img.flat.slice(a, b))) continue;
    const leaves = [];
    if (!aliasBranches(img, a, b, [], leaves) || !leaves.length) continue;
    const kinds = new Set(leaves.map((leaf) => leaf.kind));
    if (kinds.size !== 1) continue;
    out.set(m[1], { kind: leaves[0].kind, markers: leaves.flatMap((leaf) => leaf.markers) });
  }
  return out;
}
const ALIAS_HINT = /(?<![\w$.])[xf]?(?:it|test|specify|describe|context|suite)\b/;

// A test or group call imported under another name (final fixes, stage 3):
// `import { test as check, describe as group } from 'vitest'`, over one line
// or several. `open` is the import list's `{`.
function importAliases(img, open, out) {
  const close = img.partner[open];
  if (close < 0) return;
  for (const part of img.flat.slice(open + 1, close).split(",")) {
    const m = /^\s*(it|test|specify|describe|context|suite)\s+as\s+([A-Za-z_$][\w$]*)\s*$/.exec(part);
    if (m) out.set(m[2], { kind: GROUP_CORES.has(m[1]) ? "group" : "test", markers: [] });
  }
}

// Where a binding's value that starts at `a` ends: a `;` outside brackets,
// or a line end the expression does not continue past (a ternary or an
// operator broken over lines continues). A value that starts on the line
// after the `=` (Prettier's `const x =` then the value indented below)
// is read from there.
function valueEnd(img, a) {
  const { flat } = img;
  const limit = Math.min(flat.length, a + 2000);
  for (let i = a; i < limit; i++) {
    const c = flat[i];
    if ((c === "(" || c === "[" || c === "{") && img.partner[i] > i) { i = img.partner[i]; continue; }
    if (c === ";" || c === "," || c === ")" || c === "]" || c === "}") return i;
    if (c === "\n") {
      const before = flat.slice(a, i).trimEnd();
      if (!before) continue;
      const after = flat.slice(i + 1, Math.min(flat.length, i + 200)).trimStart();
      if (/(?:[?:=(]|&&|\|\|)$/.test(before) || /^(?:[?:.]|&&|\|\|)/.test(after)) continue;
      return i;
    }
  }
  return limit;
}

// Read [a, b) as a ternary tree of test-call references, pushing each leaf
// { kind, markers } with `conds` (the conditions that choose it). False when
// some branch is not such a reference.
function aliasBranches(img, a, b, conds, leaves) {
  const { flat } = img;
  let [x, y] = img.trim(a, b);
  while (flat[x] === "(" && img.partner[x] === y - 1) [x, y] = img.trim(x + 1, y - 1);
  if (x >= y) return false;
  let q = -1;
  for (let i = x; i < y; i++) {
    const c = flat[i];
    if ((c === "(" || c === "[" || c === "{") && img.partner[i] > i) { i = img.partner[i]; continue; }
    if (c === "?" && flat[i - 1] !== "?" && !/[.?]/.test(flat[i + 1] || "")) { q = i; break; }
  }
  if (q >= 0) {
    let depth = 0;
    let colon = -1;
    for (let i = q + 1; i < y; i++) {
      const c = flat[i];
      if ((c === "(" || c === "[" || c === "{") && img.partner[i] > i) { i = img.partner[i]; continue; }
      if (c === "?" && flat[i - 1] !== "?" && !/[.?]/.test(flat[i + 1] || "")) depth++;
      else if (c === ":") { if (depth === 0) { colon = i; break; } depth--; }
    }
    if (colon < 0) return false;
    const cond = img.condition(x, q);
    return aliasBranches(img, q + 1, colon, [...conds, cond], leaves) && aliasBranches(img, colon + 1, y, [...conds, negate(cond)], leaves);
  }
  const m = /^([xf]?)(it|test|specify|describe|context|suite)((?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*$/.exec(flat.slice(x, y).replace(/\s*\([^]*$/, ""));
  if (!m) return false;
  if (m[1] && !TEST_CALL_WORD.test(m[1] + m[2])) return false;
  const chain = m[3] ? m[3].replace(/\s+/g, "").slice(1).split(".") : [];
  const call = x + flat.slice(x, y).search(/\(|$/);
  const last = chain[chain.length - 1];
  if (call < y && !((last === "skipIf" || last === "runIf") && img.partner[call] === y - 1)) return false;
  let kind = GROUP_CORES.has(m[2]) ? "group" : "test";
  const markers = [];
  const base = joinAll(conds);
  const add = (k, own = null) => markers.push({ kind: k, condition: joinAll([base, own]) });
  if (m[1] === "x") add("skip");
  if (m[1] === "f") add("focus");
  for (const member of chain) {
    if (member === "describe") kind = "group";
    else if (SKIP_MEMBERS.has(member)) add("skip");
    else if (member === "only") add("focus");
    else if (member === "todo") add("todo");
    else if (member === "skipIf" || member === "runIf") {
      const args = call < y ? img.args(call) : [];
      const c = args.length ? img.condition(...args[0]) : null;
      add("skip", member === "runIf" ? (c === null ? null : negate(c)) : c);
    } else if (!PLAIN_MEMBERS.has(member) || member === "each" || member === "for") return false;
  }
  leaves.push({ kind, markers });
  return true;
}

const PY_MARKS = new Set(["skip", "skipif", "xfail", "usefixtures"]);
const PY_UNIT = new Set(["skip", "skipIf", "skipUnless", "expectedFailure"]);

// Module-level aliases of a skip mark or decorator: `broken =
// pytest.mark.skip(...)`, `requires_net = pytest.mark.skipif(...)`, `slow =
// pytest.mark.skipif`, `skip_ci = unittest.skipIf(...)`, `with_db =
// pytest.mark.usefixtures("db")`. Name to { path, args }: the aliased path and
// the offset of its call's "(" (null for an alias of the bare mark, which
// takes the decorator's own arguments).
function pythonAliases(img, imported) {
  const out = new Map();
  for (let n = 0; n < img.N; n++) {
    const line = img.lines[n];
    if (line.column !== 0 || img.contLimit[n] >= 0) continue;
    const m = /^([A-Za-z_]\w*)\s*(?::[^=]*)?=\s*([A-Za-z_][\w.]*)\s*(\(|$)/.exec(line.code);
    if (!m || m[1] === "pytestmark") continue;
    const mark = pytestMark(m[2], imported);
    const word = unittestWord(m[2], imported);
    if (!(mark && PY_MARKS.has(mark)) && !(word && PY_UNIT.has(word))) continue;
    const args = m[3] === "(" ? img.starts[n] + m[0].length - 1 : null;
    out.set(m[1], { path: m[2], args });
  }
  return out;
}

// Module-level bindings: NAME =, const|let|var NAME =, def NAME, func NAME,
// function NAME. The value is a digest of the binding's normalized code.
const BINDING = [
  /^(?:export\s+)?(?:const|let|var|val|static)\s+(?:mut\s+)?([A-Za-z_$][\w$]*)/,
  /^(?:async\s+)?def\s+([A-Za-z_]\w*)/,
  /^func\s+([A-Za-z_]\w*)/,
  /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
  /^([A-Za-z_][\w]*)\s*(?::[^=]*)?=(?![=>])/,
];
function bindings(img, m) {
  const out = Object.create(null);
  for (let n = 0; n < img.N; n++) {
    const line = img.lines[n];
    if (line.column !== 0 || m.innermost[n] >= 0 || img.contLimit[n] >= 0) continue;
    let name = null;
    for (const re of BINDING) { const b = re.exec(line.code); if (b) { name = b[1]; break; } }
    if (!name) continue;
    let end = n;
    for (let k = n + 1; k < img.N; k++) {
      const l = img.lines[k];
      if (l.column < 0) continue;
      if (l.column === 0 && img.contLimit[k] < n && !BRACKET_ONLY.test(l.code)) break;
      end = k;
    }
    const text = img.norm(img.starts[n], img.lineEnd(end));
    const digest = createHash("sha1").update(text).digest("hex").slice(0, 16);
    out[name] = out[name] ? createHash("sha1").update(out[name] + digest).digest("hex").slice(0, 16) : digest;
  }
  return out;
}
