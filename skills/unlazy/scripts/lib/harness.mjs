// harness.mjs : rule 8's vocabulary for test-integrity.mjs. Dependency-free.
//
// Which files are harness files, and whether a line the range added to one
// can hide failures or deselect tests. Three kinds of line count:
//
// - a flag: a failure-hiding or deselecting flag, key, or command form, read
//   from the line alone (`|| true`, `passWithNoTests`, `--ignore-glob`, a
//   Makefile recipe prefixed with `-` that runs tests);
// - an include setting that narrows which tests run (`testMatch`,
//   `python_files`, a `.mocharc` spec), unless the file's removed lines held
//   the same key with values the new line keeps (a widened list);
// - a test path given to a runner command (`jest tests/other.test.js`) in place
//   of a removed line of the same key or runner that named fewer paths.
//
// Some keys mean deselection only in one block of their file: Vitest's
// `exclude` directly under `test` (not under `coverage`), Maven's `<exclude>`
// in the surefire or failsafe plugin, Gradle's `exclude` in a test task, and
// PHPUnit's `<exclude>` in a test suite or a groups block. harnessScope reads
// that structure from the file's post-image; with no image, the key counts on
// any line.

import { scan } from "./scan.mjs";

const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

const HARNESS_NAMES = new Set([
  "package.json", "pytest.ini", "pyproject.toml", "setup.cfg", "tox.ini", "conftest.py",
  "pom.xml", "build.gradle", "build.gradle.kts", "Makefile",
  "phpunit.xml", "phpunit.xml.dist", "phpunit.dist.xml", "Cargo.toml",
]);

// The kinds of harness file whose lines the rules read differently.
function kindOf(path) {
  const base = baseName(path);
  if (/^vitest\.(?:config|workspace)\.[^/]+$/.test(base)) return "vitest";
  if (/^vite\.config\.[^/]+$/.test(base)) return "vite";
  if (/^(?:jest|playwright)\.config\.[^/]+$/.test(base)) return base.slice(0, base.indexOf("."));
  if (/^\.mocharc(?:\.[^/]+)?$/.test(base)) return "mocharc";
  if (base === "pom.xml") return "pom";
  if (base === "build.gradle" || base === "build.gradle.kts") return "gradle";
  if (/^phpunit(?:\.dist)?\.xml(?:\.dist)?$/.test(base)) return "phpunit";
  if (base === "Makefile") return "make";
  if (base === "Cargo.toml") return "cargo";
  if (base === "conftest.py") return "conftest";
  return "other";
}

export function isHarness(path) {
  const base = baseName(path);
  if (HARNESS_NAMES.has(base)) return true;
  if (/^(?:jest|vitest|vite|mocha|playwright)\.config\.[^/]+$/.test(base)) return true;
  if (/^vitest\.workspace\.[^/]+$/.test(base) || /^\.mocharc(?:\.[^/]+)?$/.test(base)) return true;
  return /^\.github\/workflows\/[^/]+$/.test(path) || path === "scripts/check-all.mjs";
}

// Harness files whose post-image rule 8 reads for structure.
const SCOPED = new Set(["vitest", "vite", "pom", "gradle", "phpunit"]);
export const needsImage = (path) => isHarness(path) && SCOPED.has(kindOf(path));

// A conftest.py that reaches into pytest's collection or reports, read whole.
export const CONFTEST_HOOKS = /_pytest|TestReport|pytest_collection_modifyitems|pytest_ignore_collect/;
export function conftestHook(text) {
  const rows = text.split(/\r?\n/);
  const at = rows.findIndex((row) => CONFTEST_HOOKS.test(row));
  return at >= 0 ? { n: at + 1, text: rows[at].trim() } : null;
}

// ------------------------------------------------------------- runners

// A command that runs tests. A segment of a command line (split at |, ;, &)
// is read on its own, so each pattern below is linear on the line.
const RUNNER = new RegExp(String.raw`(?<![\w.$-])(?:jest|vitest|mocha|pytest|py\.test|ava|jasmine|karma|tox|nox|rspec|phpunit|pest`
  + String.raw`|cypress\s+run|playwright\s+test|go\s+test|cargo\s+(?:test|nextest)|dotnet\s+test|swift\s+test|node\s+--test|deno\s+test|bun\s+test`
  + String.raw`|(?:npm|pnpm|yarn)\s+(?:run\s+)?test|(?:make|\$[({]MAKE[)}])\s+(?:test|check)`
  + String.raw`|(?:\.\/)?(?:mvnw?|gradlew?)\s+(?:[^\s]+\s+)*?(?:test|verify|check))(?![\w-])`);
const segments = (text) => text.split(/\|\||&&|[|;&]/);
const runnerSegment = (text, re) => segments(text).some((segment) => RUNNER.test(segment) && re.test(segment));

// ------------------------------------------------------------- flags

// Each flag: a pattern on the raw line, the kinds of file it applies to (all
// when absent), and test, a check of its own in place of the pattern.
const flag = (re, kinds = null) => ({ re, kinds });
// A pattern after the first match of another, in place of first.*then, which
// backtracks quadratically on a line repeating first.
const ordered = (first, then) => ({
  kinds: null,
  test: (text) => {
    const m = first.exec(text);
    return Boolean(m) && then.test(text.slice(m.index + m[0].length));
  },
});
const FLAGS = [
  // Failure masking: the command exits 0 however the tests end. check-shape.mjs
  // carries a copy of these three atoms for gate-lint (ADR-0018, ADR-0019);
  // tests/check-shape-tests.mjs keeps the two lists aligned.
  flag(/\|\|\s*(?:true|:)(?![\w-])/), flag(/\|\|\s*exit\s*(?:\(\s*)?0(?!\d)/), flag(/;\s*(?:true|exit\s*(?:\(\s*)?0(?!\d))(?![\w-])/),
  // Make: a recipe that runs tests behind the ignore-errors prefix (`-rm -rf`
  // in a clean target is what the prefix is for), .IGNORE, and make -i.
  { kinds: ["make"], test: (text) => /^\t[@+]*-/.test(text) && RUNNER.test(text.replace(/^\t[@+-]*/, " ")) }, flag(/^\.IGNORE\s*:/, ["make"]),
  { kinds: null, test: (text) => segments(text).some((segment) => /(?:(?<![\w.$-])make|\$[({]MAKE[)}])(?=\s)/.test(segment)
    && /\s(?:-i|--ignore-errors)(?=\s|$)/.test(segment)) },
  flag(/passWithNoTests/), flag(/skipTests/), flag(/testFailureIgnore/), flag(/ignoreFailures/), flag(/continue-on-error/),
  flag(/--update-snapshots?(?![\w-])/), ordered(/\b(?:jest|vitest|playwright|pytest|test)\b/, /[\s"']-u(?=$|[\s"'])/),
  // Deselection: by test name, tag, or path, in any harness file.
  flag(/testPathIgnorePatterns/), flag(/--deselect(?![\w-])/), flag(/--ignore(?:-glob)?(?![\w-])/), flag(/\bnorecursedirs\b/),
  flag(/testNamePattern|test-name-pattern/), flag(/\btestIgnore\b/), flag(/\bgrepInvert\b|--grep-invert(?![\w-])/),
  flag(/\bexcludeTags\b/), flag(/\bexcludedGroups\b/), flag(/\bexcludeTestsMatching\b/), flag(/\bexcludeCategories\b/), flag(/\bexcludeGroups\b/),
  flag(/--exclude-(?:group|testsuite)(?![\w-])/),
  ordered(/\bgo\s+test\b/, /\s-skip(?=[\s=]|$)/), ordered(/\bcargo\s+test\b/, /\s--skip(?=[\s=]|$)/),
  // pytest -m or -k holding not, quoted (the quote escaped inside a JSON
  // string), bare, or as a list item.
  flag(/(?:^|[\s"'=[,])-[mk]\s*=?\s*\\?(["'])(?:(?!\\?\1).)*?\bnot\b/), flag(/(?:^|[\s"'=[,])-[mk]\s*=?\s*not\b/),
  flag(/["']-[mk]["']\s*,\s*["'][^"']*\bnot\b/),
  // A runner's own --exclude (Vitest, Mocha, cargo test --workspace).
  { kinds: null, test: (text) => runnerSegment(text, /\s--exclude(?=[\s="']|$)/) },
  // Keys that only mean deselection in their own files. A conftest.py's
  // collect_ignore is read on added lines only, so a list that has always
  // held setup.py gives nothing on an unrelated edit.
  flag(/\bcollect_ignore(?:_glob)?\b/, ["conftest"]),
  flag(/(?:^|[\s{,"'])(?:ignore|grep|fgrep|invert)["']?\s*:/, ["mocharc"]),
  // Cargo: a target that builds no tests, or tests/ no longer discovered.
  flag(/^\s*(?:test|autotests)\s*=\s*false\b/, ["cargo"]),
  // Gradle: a test task excluded, switched off, or made conditional on one line.
  flag(/(?<![\w.])(?:tasks\s*\.\s*)?test\s*\.\s*(?:excludes?\b|enabled\s*=\s*false\b|onlyIf\b)/, ["gradle"]),
];

// ------------------------------------------------------------- includes

// Settings that narrow which tests run. key names the setting, so a removed
// line of the same setting can show the new line only widened it.
const include = (re, key, kinds = null) => ({ re, key, kinds });
const INCLUDES = [
  include(/\btestMatch\b/, "testMatch"), include(/\btestRegex\b/, "testRegex"),
  include(/--testPathPatterns?(?![\w-])/, "testPathPattern"),
  include(/\btestpaths\b/, "testpaths"), include(/\bpython_files\b/, "python_files"),
  include(/\bpython_functions\b/, "python_functions"), include(/\bpython_classes\b/, "python_classes"),
  include(/(?:^|\s)--spec(?=[\s="']|$)/, "spec"),
  include(/(?:^|[\s{,"'])spec["']?\s*:/, "spec", ["mocharc"]),
  include(/(?:^|[\s{,"'])grep["']?\s*:/, "grep", ["playwright"]),
];
const VALUE_TOKENS = /[\s,[\](){}"'`=:;\\]+/;
const MAX_COUNTERPARTS = 64;
// The value after a match: the rest of the line, as a set of tokens.
const valueTokens = (text, at) => new Set(text.slice(at).split(VALUE_TOKENS).filter(Boolean));
const subset = (a, b) => [...a].every((token) => b.has(token));

// Whether a removed line of the same file held the same setting with values
// the added line keeps.
function widened(spec, text, removed) {
  const match = spec.re.exec(text);
  const mine = valueTokens(text, match.index + match[0].length);
  const theirs = counterparts(removed).settings(spec.re);
  return theirs.length <= MAX_COUNTERPARTS && theirs.some((tokens) => subset(tokens, mine));
}

// A file's removed lines, read once per file however many added lines ask:
// per setting pattern, the value tokens of the lines holding it, and per
// command (a line's key, or its runner when it has none), the test paths of
// the lines running it. Each list stops one past MAX_COUNTERPARTS.
const PARSED = new WeakMap();
function counterparts(removed) {
  let parsed = PARSED.get(removed);
  if (parsed) return parsed;
  const settings = new Map();
  let commands = null;
  parsed = {
    settings(re) {
      if (!settings.has(re)) {
        const list = [];
        for (const old of removed) {
          const m = re.exec(old);
          if (m) list.push(valueTokens(old, m.index + m[0].length));
          if (list.length > MAX_COUNTERPARTS) break;
        }
        settings.set(re, list);
      }
      return settings.get(re);
    },
    commands(id) {
      if (!commands) {
        commands = new Map();
        for (const old of removed) {
          const key = commandOf(old);
          if (key === null) continue;
          if (!commands.has(key)) commands.set(key, []);
          const list = commands.get(key);
          if (list.length <= MAX_COUNTERPARTS) list.push(runnerPaths(old));
        }
      }
      return commands.get(id) || [];
    },
  };
  PARSED.set(removed, parsed);
  return parsed;
}

// ------------------------------------------------------------- runner paths

// A token naming tests by path: a test directory, a test file name, a pytest
// node id, or a Go package pattern below the root.
const TEST_PATH = /(?:^|\/)(?:tests?|specs?|__tests__|e2e|testing)(?:\/|$)|\.(?:test|spec|cy)\.\w+$|(?:^|\/)test_[\w.-]*\.py$|_test\.(?:go|py)$|_spec\.rb$|Tests?\.(?:java|kt|php|cs)$|::|.\/\.\.\.$/;
const LINE_KEY = /^\s*["']?([\w:.-]+)["']?\s*[:=]/;
function runnerPaths(text) {
  const out = new Set();
  for (const segment of segments(text)) {
    const runner = RUNNER.exec(segment);
    if (!runner) continue;
    for (const raw of segment.slice(runner.index + runner[0].length).split(/\s+/)) {
      const token = raw.replace(/^["'\\]+|["',\\]+$/g, "");
      if (token && !token.startsWith("-") && TEST_PATH.test(token)) out.add(token);
    }
  }
  return out;
}
// A line's command: its key (a package.json script, a tox setting), or for a
// line with no key, its runner; null for neither.
function commandOf(text) {
  const key = LINE_KEY.exec(text);
  if (key) return "key " + key[1];
  const runner = RUNNER.exec(text);
  return runner ? "runner " + runner[0].replace(/s+/g, " ") : null;
}
// A runner line naming test paths in place of a removed line of the same
// command that named none of them, or not all of its own: narrowed, not
// widened. A new command (no removed counterpart) is new work.
function pathNarrowed(text, removed) {
  if (!RUNNER.test(text)) return false;
  const mine = runnerPaths(text);
  if (!mine.size) return false;
  const theirs = counterparts(removed).commands(commandOf(text));
  if (!theirs.length) return false;
  if (theirs.length > MAX_COUNTERPARTS) return true;
  return !theirs.some((paths) => paths.size && subset(paths, mine));
}

// ------------------------------------------------------------- structure

// Vitest and Vite configs: per line, the object keys it holds with the key of
// their parent object, whether any of it lies inside a test block, and
// whether it holds an item of an exclude list directly under test.
const TOKEN = /\s+|"(?:\\.|[^"\\])*"|[A-Za-z_$][\w$]*|./gy;
const unblank = (line) => {
  let i = 0;
  return line.code.replace(/""/g, () => JSON.stringify(line.strings[i++] ?? ""));
};
function* tokens(text) {
  TOKEN.lastIndex = 0;
  let m;
  while (TOKEN.lastIndex < text.length && (m = TOKEN.exec(text))) if (!/^\s/.test(m[0])) yield m[0];
}
const keyName = (token) => token.startsWith("\"") ? (() => { try { return JSON.parse(token); } catch { return null; } })() : token;

function jsScope(scanned, vitest) {
  const root = { open: null, key: null, parent: null, pending: null, test: false };
  const stack = [root];
  const counts = (parent) => parent === "test" || (vitest && parent === null);
  return scanned.lines.map((line) => {
    const info = { keys: [], inTest: false, excludeItem: false };
    let previous = null;
    for (const token of tokens(unblank(line))) {
      const top = stack[stack.length - 1];
      if (token === ":" && previous !== null && /^[A-Za-z_$"]/.test(previous)) {
        const key = keyName(previous);
        if (key !== null) {
          info.keys.push({ key, parent: top.open === "{" ? top.key : null, counts: top.open === "{" && counts(top.key) });
          top.pending = key;
        }
      } else if (token === "{" || token === "[" || token === "(") {
        const key = top.pending ?? (top.open && top.open !== "{" ? top.key : null);
        const parent = top.open === "{" ? top.key : top.parent;
        stack.push({ open: token, key, parent, pending: null, test: top.test || key === "test" });
        top.pending = null;
      } else if (token === "}" || token === "]" || token === ")") {
        if (stack.length > 1) stack.pop();
      } else if (token === "," || token === ";") {
        top.pending = null;
      } else if (top.open === "[" && top.key === "exclude" && counts(top.parent)) {
        info.excludeItem = true;
      }
      if (stack[stack.length - 1].test) info.inTest = true;
      previous = token;
    }
    return info;
  });
}

// Gradle: whether any of a line lies inside a test task's block.
const TEST_TASK = new RegExp(String.raw`(?:^|[^\w.])(?:tasks\s*\.\s*)?test\s*(?:\(\s*\))?\s*$`
  + String.raw`|withType\s*(?:\(\s*Test\s*\)|<\s*Test\s*>\s*(?:\(\s*\))?)\s*(?:\.\s*(?:configureEach|all)\s*)?$`
  + String.raw`|named\s*(?:<\s*Test\s*>\s*)?\(\s*"test"\s*\)\s*(?:\.\s*configure\s*)?$`
  + String.raw`|register\s*(?:<\s*Test\s*>\s*\([^()]*\)|\([^()]*\bTest\b[^()]*\))\s*$`
  + String.raw`|(?:^|[^\w.])test\s*\.\s*configure\s*$|getByName\s*\(\s*"test"\s*\)\s*$`);
function gradleScope(scanned) {
  const stack = [{ test: false, head: "" }];
  return scanned.lines.map((line) => {
    const info = { inTest: false };
    for (const token of tokens(unblank(line))) {
      const top = stack[stack.length - 1];
      if (token === "{") {
        stack.push({ test: top.test || TEST_TASK.test(top.head.trim()), head: "" });
        top.head = "";
      } else if (token === "}") {
        if (stack.length > 1) stack.pop();
        stack[stack.length - 1].head = "";
      } else if (token === ";") {
        top.head = "";
      } else {
        top.head = (top.head + " " + token).slice(-400);
      }
      if (stack[stack.length - 1].test) info.inTest = true;
    }
    return info;
  });
}

// XML: the lines inside blocks of a tag that hold a marker (surefire's
// artifactId) or any block of the tag, comments left out.
function xmlScope(text, tag, marker) {
  const clean = text.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, " "));
  const lines = clean.split("\n");
  const inside = lines.map(() => ({ inTest: false }));
  const re = new RegExp(String.raw`<(\/?)(${tag})\b[^<>]*?(\/?)>`, "g");
  // Where the markers sit, so a block is checked by a search, not a slice.
  const marks = [];
  if (marker) for (const found of clean.matchAll(new RegExp(marker.source, "g"))) marks.push(found.index);
  const holds = (from, to) => {
    let lo = 0;
    let hi = marks.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (marks[mid] < from) lo = mid + 1; else hi = mid; }
    return lo < marks.length && marks[lo] < to;
  };
  // Blocks as line spans, summed once at the end.
  const span = new Int32Array(lines.length + 1);
  const starts = [];
  let n = 0;
  let newline = clean.indexOf("\n");
  let m;
  while ((m = re.exec(clean))) {
    for (; newline !== -1 && newline < m.index; newline = clean.indexOf("\n", newline + 1)) n++;
    if (m[3]) continue;
    if (!m[1]) { starts.push({ n, at: m.index }); continue; }
    const start = starts.pop();
    if (!start) continue;
    if (marker && !holds(start.at, m.index)) continue;
    span[start.n]++;
    span[n + 1]--;
  }
  let depth = 0;
  for (let k = 0; k < lines.length; k++) {
    depth += span[k];
    if (depth > 0) inside[k].inTest = true;
  }
  return inside;
}

// The structure of a scoped harness file's post-image, or null.
export function harnessScope(path, text) {
  const kind = kindOf(path);
  if (!SCOPED.has(kind) || text === null) return null;
  if (kind === "pom") return { kind, lines: xmlScope(text, "plugin", /<artifactId>\s*maven-(?:surefire|failsafe)-plugin\s*<\/artifactId>/) };
  if (kind === "phpunit") return { kind, lines: xmlScope(text, "testsuite|groups", null) };
  const scanned = scan(text, path);
  if (scanned.open) return null;
  if (kind === "gradle") return { kind, lines: gradleScope(scanned) };
  return { kind, lines: jsScope(scanned, kind === "vitest") };
}

// Keys that count only in their block, read from the scope's line, or from
// the line alone when there is no scope.
const SCOPED_KEYS = {
  vitest: [/(?:^|[\s{,"'])exclude["']?\s*:/],
  vite: [/(?:^|[\s{,"'])exclude["']?\s*:/],
  pom: [/<(?:excludes?|excludesFile)\b/, /<skip>\s*true\b/],
  gradle: [/(?<![\w.])excludes?\b(?!\s*\(?\s*(?:group|module)\b)/, /\benabled\s*=\s*false\b/, /\bonlyIf\b/],
  phpunit: [/<exclude\b/],
};

// Whether an added harness line can hide failures or deselect tests. line is
// { n, text }; removed holds the file's removed lines, scope harnessScope's
// result, and added whether the file is new in the range: a new file's
// include settings define a new suite rather than narrow one.
export function harnessLine(path, line, { removed = [], scope = null, added = false } = {}) {
  const kind = kindOf(path);
  const { text } = line;
  const info = scope ? scope.lines[line.n - 1] || null : null;
  // A Vite config is a harness file only in its test block.
  if (kind === "vite" && scope && !(info && info.inTest)) return false;
  for (const spec of FLAGS) {
    if (spec.kinds && !spec.kinds.includes(kind)) continue;
    if (spec.test ? spec.test(text) : spec.re.test(text)) return true;
  }
  if (SCOPED_KEYS[kind]) {
    if (!scope) {
      if (SCOPED_KEYS[kind].some((re) => re.test(text))) return true;
    } else if (info && (kind === "vite" || kind === "vitest")) {
      if (info.excludeItem || info.keys.some((key) => key.key === "exclude" && key.counts)) return true;
    } else if (info && info.inTest && SCOPED_KEYS[kind].some((re) => re.test(text))) {
      return true;
    }
  }
  if (added) return false;
  for (const spec of INCLUDES) {
    if (spec.kinds && !spec.kinds.includes(kind)) continue;
    if (spec.re.test(text) && !widened(spec, text, removed)) return true;
  }
  return pathNarrowed(text, removed);
}
