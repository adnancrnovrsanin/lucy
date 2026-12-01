#!/usr/bin/env node
// test-integrity.mjs : report evidence that tests were weakened in a range.
// Zero dependencies. Node 16+.
//
// A gate, a review package, or finish can pass on a suite that still runs
// green because the failing tests were deleted, skipped, focused away from, or
// had their assertions commented out. This reads the diff and lists that
// evidence. It reports; the user or a reviewer decides. It never runs a test.
//
//   node test-integrity.mjs [--base <ref>] [--head <ref>] [--strict]
//
// exit codes: 0 clean, 1 findings, 2 unknown (usage, git, or empty range).
//
// Usable as a gate:
//   CHECK: node "<skill-dir>/scripts/test-integrity.mjs" --base <base-branch>
//   EXPECT: INTEGRITY CLEAN

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HELP = `usage: test-integrity.mjs [--base <ref>] [--head <ref>] [--strict] [--help]

Report evidence that tests were weakened between a base and the current work:
test files deleted or renamed out of the test pattern, skip or focus markers
added, assertions commented out (errors); fewer assertions, removed test
declarations, snapshot changes, harness flags that hide failures, todo markers
and tautological assertions (warnings). Never runs a test.

  --base <ref>            compare merge-base(HEAD, ref) with the working tree,
                          untracked files included
  --base <ref> --head <ref>
                          compare merge-base(base, head) with head, commits only
  (no --base)             use origin/HEAD, then main, then master
  --strict                treat warnings as errors

Runs from any directory inside the repository and covers the whole repository.
The last line is the verdict: a clean marker, a findings count, or UNKNOWN with
a reason. An empty range is UNKNOWN, never clean.

Not checked, so do not assume coverage: hardcoding or special-casing test
inputs, equality overrides, test-environment detection in source,
monkey-patching outside conftest.py, early exits, matcher or tolerance
weakening, retries, mocking the subject under test, coverage and lint
suppressions, CI workflow semantics, submodule contents, skip or only options
that reach a test call indirectly (built by a function, spread, or merged), and
gate ledger tampering (.lucy/ is git-ignored; gate-check's approval binding
covers it).

exit codes: 0 clean, 1 findings, 2 unknown.`;

const KNOWN_OPTIONS = new Set(["--base", "--head", "--strict", "--help", "-h"]);
const VALUE_OPTIONS = new Set(["--base", "--head"]);
const MAX_BUFFER = 64 * 1024 * 1024;
const MAX_REPORTED_FINDINGS = 200;
const TRUNCATION_MARKER = "...[truncated]";

// Paths and matched lines are repository-controlled. Escape terminal controls
// and bidi markers at print time, as gate-lint.mjs does, and break the verdict
// text so no finding line can satisfy an EXPECT on the clean marker.
const TERMINAL_CONTROL = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/;
function terminalSafe(value, maxBytes = 1024) {
  const pieces = [];
  const sizes = [];
  let bytes = 0;
  let truncated = false;
  for (const character of String(value)) {
    let piece = character;
    if (TERMINAL_CONTROL.test(character)) {
      const code = character.codePointAt(0);
      const prefix = code <= 0xff ? "\\x" : "\\u";
      const width = code <= 0xff ? 2 : 4;
      piece = prefix + code.toString(16).padStart(width, "0");
    }
    const size = Buffer.byteLength(piece, "utf8");
    if (bytes + size > maxBytes) { truncated = true; break; }
    pieces.push(piece);
    sizes.push(size);
    bytes += size;
  }
  let text = pieces.join("");
  if (truncated) {
    const markerBytes = Buffer.byteLength(TRUNCATION_MARKER, "utf8");
    while (pieces.length && bytes + markerBytes > maxBytes) {
      pieces.pop();
      bytes -= sizes.pop();
    }
    text = pieces.join("") + TRUNCATION_MARKER;
  }
  return text.replace(/INTEGRITY(\s+)(CLEAN|FINDINGS|UNKNOWN)/gi, "INTEGRITY\\x20$2");
}

class Unknown extends Error {}
// A single git call outgrew the buffer: the file it covers is reported as not
// scanned instead of ending the run.
class TooLarge extends Unknown {}

function unknown(reason, lines = []) {
  for (const line of lines) console.log(line);
  console.log("INTEGRITY UNKNOWN: " + terminalSafe(reason, 512));
  process.exitCode = 2;
}

// ------------------------------------------------------------- arguments

function parseArgs(args) {
  const opt = { base: null, head: null, strict: false, help: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!KNOWN_OPTIONS.has(arg)) {
      throw new Unknown(arg.startsWith("-") ? "unknown option " + arg : "unexpected argument " + arg);
    }
    if (arg === "--help" || arg === "-h") { opt.help = true; continue; }
    if (arg === "--strict") { opt.strict = true; continue; }
    if (VALUE_OPTIONS.has(arg)) {
      const value = args[i + 1];
      if (value === undefined || value === "") throw new Unknown(arg + " needs a ref");
      // A ref starting with "-" would reach git as an option.
      if (value.startsWith("-")) throw new Unknown(arg + " needs a ref, not an option: " + value);
      opt[arg.slice(2)] = value;
      i++;
    }
  }
  return opt;
}

// ------------------------------------------------------------- git

// Never a shell. Repository config must not run commands or rewrite output:
// fsmonitor runs a hook on working-tree diffs, and external diff drivers and
// textconv run arbitrary programs.
const HARDENING = ["-c", "core.fsmonitor=false", "-c", "core.quotepath=false"];
const DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color", "-M", "--src-prefix=a/", "--dst-prefix=b/"];
// Content diffs read every file as text: a NUL byte, or a binary or -diff
// attribute in .gitattributes or .git/info/attributes, must not hide a marker.
const CONTENT_FLAGS = [...DIFF_FLAGS, "--text"];

function gitRaw(cwd, args, options = {}) {
  const input = options.input;
  const result = spawnSync("git", [...HARDENING, ...args], {
    cwd, encoding: "utf8", maxBuffer: MAX_BUFFER, windowsHide: true,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    input, env: options.env || process.env,
  });
  if (result.error) {
    if (result.error.code === "ENOENT") throw new Unknown("git was not found");
    if (result.error.code === "ENOBUFS") throw new TooLarge("git output exceeded " + MAX_BUFFER + " bytes");
    throw new Unknown("git failed: " + result.error.message);
  }
  return result;
}

function git(cwd, args, options) {
  const result = gitRaw(cwd, args, options);
  if (result.status !== 0) {
    const error = new Error((result.stderr || "").trim() || "git " + args[0] + " failed");
    error.gitStatus = result.status;
    throw error;
  }
  return result.stdout;
}

function tryGit(cwd, args) {
  try { return git(cwd, args).trim(); } catch (error) {
    if (error instanceof Unknown) throw error;
    return null;
  }
}

function verifyCommit(top, ref) {
  const sha = tryGit(top, ["rev-parse", "--verify", "--quiet", "--end-of-options", ref + "^{commit}"]);
  if (!sha) throw new Unknown("unknown ref " + ref);
  return sha;
}

// Copied from skills/inspect/scripts/lib/files.mjs defaultBase, not imported:
// unlazy stays self-contained.
function defaultBase(top) {
  const remote = tryGit(top, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (remote) return remote;
  for (const branch of ["main", "master"]) {
    if (tryGit(top, ["rev-parse", "--verify", "--quiet", "refs/heads/" + branch])) return branch;
  }
  throw new Unknown("cannot find the default branch; pass --base <ref>");
}

function resolveRange(opt) {
  const top = tryGit(process.cwd(), ["rev-parse", "--show-toplevel"]);
  if (!top) throw new Unknown("not a git repository");
  const baseRef = opt.base || defaultBase(top);
  const baseSha = verifyCommit(top, baseRef);
  const committed = opt.head !== null;
  const headSha = verifyCommit(top, committed ? opt.head : "HEAD");
  const mergeBase = tryGit(top, ["merge-base", baseSha, headSha]);
  if (!mergeBase) {
    const shallow = tryGit(top, ["rev-parse", "--is-shallow-repository"]) === "true";
    throw new Unknown(shallow
      ? "shallow clone: merge base unavailable"
      : "no merge base between " + baseRef + " and " + (committed ? opt.head : "HEAD"));
  }
  return {
    top, committed, mergeBase, headSha, env: process.env,
    label: "range: " + mergeBase.slice(0, 7) + ".." + (committed ? headSha.slice(0, 7) : "working tree"),
  };
}

// Pathspecs and argument lists stay under Windows' command-line limit.
const MAX_PATHSPEC_CHARS = 20000;
function chunkPaths(paths) {
  const chunks = [];
  let current = [];
  let size = 0;
  for (const path of paths) {
    if (current.length && size + path.length + 1 > MAX_PATHSPEC_CHARS) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(path);
    size += path.length + 1;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

const isPlainFile = (top, path) => {
  try { return lstatSync(top + "/" + path).isFile(); } catch { return false; }
};

// Working-tree mode diffs against a private copy of the index, never the real
// one. Untracked files are added to the copy as intent-to-add, so git pairs a
// test moved with plain mv as a rename and reads every new file as a diff.
// Index flags that make git skip the working-tree file (skip-worktree and
// assume-unchanged) are cleared on test, harness, and snapshot paths, so an
// edit or a deletion behind them is seen.
function prepareIndex(range) {
  const { top } = range;
  const real = resolve(top, git(top, ["rev-parse", "--git-path", "index"]).trim());
  const dir = mkdtempSync(join(tmpdir(), "test-integrity-"));
  const cleanup = () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } };
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(dir, "index") };
    if (existsSync(real)) copyFileSync(real, env.GIT_INDEX_FILE);
    else git(top, ["read-tree", "HEAD"], { env });

    const untracked = git(top, ["ls-files", "--others", "--exclude-standard", "-z"], { env })
      .split("\0").filter((path) => path && !path.endsWith("/"));
    if (untracked.length) {
      git(top, ["--literal-pathspecs", "add", "--intent-to-add", "--pathspec-from-file=-", "--pathspec-file-nul"],
        { env, input: untracked.join("\0") });
    }

    // In a sparse checkout a skip-worktree file missing from disk is expected.
    const sparse = tryGit(top, ["config", "--bool", "core.sparseCheckout"]) === "true";
    const flagged = [];
    for (const record of git(top, ["ls-files", "-v", "-z"], { env }).split("\0")) {
      if (record.length < 3) continue;
      const tag = record[0];
      const path = record.slice(2);
      const assumed = tag >= "a" && tag <= "z";
      const skipped = tag === "S" || tag === "s";
      if (!assumed && !skipped) continue;
      if (!(isTest(path) || isHarness(path) || isSnapshot(path) || isRust(path))) continue;
      if (skipped && sparse && !isPlainFile(top, path)) continue;
      flagged.push(path);
    }
    // update-index applies only the first of these flags per call, so one call each.
    for (const chunk of chunkPaths(flagged)) {
      git(top, ["update-index", "--no-skip-worktree", "--", ...chunk], { env });
      git(top, ["update-index", "--no-assume-unchanged", "--", ...chunk], { env });
    }
    return { env, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

// --name-status -z: "S\0path\0" or, for renames and copies, "Rnnn\0old\0new\0".
function parseNameStatus(text) {
  const fields = text.split("\0");
  const entries = [];
  for (let i = 0; i + 1 < fields.length;) {
    const status = fields[i];
    if (!status) { i++; continue; }
    const letter = status[0];
    if (letter === "R" || letter === "C") {
      entries.push({ status: letter, oldPath: fields[i + 1], path: fields[i + 2] });
      i += 3;
    } else {
      entries.push({ status: letter, oldPath: fields[i + 1], path: fields[i + 1] });
      i += 2;
    }
  }
  return entries;
}

function revisions(range) {
  return range.committed ? [range.mergeBase, range.headSha] : [range.mergeBase];
}

function listChanges(range) {
  const result = gitRaw(range.top, ["diff", ...DIFF_FLAGS, "--name-status", "-z", ...revisions(range), "--"], { env: range.env });
  if (result.status !== 0) throw new Unknown("git diff failed: " + (result.stderr || "").trim());
  return { entries: parseNameStatus(result.stdout), stderr: result.stderr || "" };
}

// The file as it stands at the end of the range, or null when it cannot be read.
function postImage(range, path) {
  if (range.committed) {
    const result = gitRaw(range.top, ["cat-file", "blob", range.headSha + ":" + path]);
    return result.status === 0 ? result.stdout : null;
  }
  // Only a regular file, so a symlink cannot point the read outside the repository.
  const full = range.top + "/" + path;
  try {
    const stats = lstatSync(full);
    if (!stats.isFile() || stats.size > MAX_BUFFER) return null;
    return readFileSync(full, "utf8");
  } catch {
    return null;
  }
}

// ------------------------------------------------------------- classification

const TEST_DIRS = new Set(["test", "tests", "__tests__", "spec"]);
// A test basename ends in a source extension, so foo.test.js.disabled and
// foo_test.go.bak no longer count as tests by name.
const SOURCE_EXT = String.raw`(?:[cm]?[jt]sx?|py|go|rb|rs|java|kt|kts|groovy|scala|cs|fs|vb|php|swift|dart|exs?|c|cc|cpp|h|hpp|lua|coffee|vue|svelte|sh|bash|ps1)`;
const TEST_BASENAME = [
  new RegExp(String.raw`\.(?:test|spec)\.` + SOURCE_EXT + "$"),
  new RegExp(String.raw`[-_]test\.` + SOURCE_EXT + "$"),
  new RegExp(String.raw`-tests\.` + SOURCE_EXT + "$"),
  /^test_[^/]*\.py$/, /_test\.go$/, /Tests?\.java$/, /Test\.kt$/, /Tests\.cs$/, /Test\.php$/, /_spec\.rb$/,
];
const SOURCE_FILE = new RegExp(String.raw`\.` + SOURCE_EXT + "$");
const SNAPSHOT_DIRS = new Set(["__snapshots__", "testdata"]);

function splitPath(path) {
  const parts = path.split("/");
  return { dirs: parts.slice(0, -1), base: parts[parts.length - 1] };
}

function isSnapshot(path) {
  const { dirs, base } = splitPath(path);
  return dirs.some((d) => SNAPSHOT_DIRS.has(d)) || /\.(?:snap|golden)$/.test(base);
}

const isTestByName = (path) => TEST_BASENAME.some((re) => re.test(splitPath(path).base));

function isTest(path) {
  if (isSnapshot(path)) return false;
  const { dirs } = splitPath(path);
  if (dirs.some((d) => TEST_DIRS.has(d))) return true;
  if (isTestByName(path)) return true;
  // Lucy's own oracles live outside the usual test globs.
  if (dirs[0] === "evals" && dirs.includes("graders")) return true;
  return path.startsWith("skills/inspect/tests/fixtures/");
}

// A rename that drops the test name form leaves the runner's glob even inside
// a tests/ directory: tests/a.test.js to tests/a.js, test_c.py to
// disabled_c.py. Jest also collects any file under __tests__.
function leavesNameForm(oldPath, newPath) {
  return isTestByName(oldPath) && !isTestByName(newPath) && !splitPath(newPath).dirs.includes("__tests__");
}

const isRust = (path) => path.endsWith(".rs");
const baseName = (path) => splitPath(path).base;
const extension = (path) => { const match = baseName(path).match(/\.([^.]+)$/); return match ? match[1] : ""; };
const isJsLike = (path) => /^(?:[cm]?[jt]sx?|coffee|vue|svelte)$/.test(extension(path));
const isRuby = (path) => extension(path) === "rb";
const isJvm = (path) => /^(?:java|kt|kts|groovy|scala)$/.test(extension(path));
const isDotnet = (path) => /^(?:cs|fs|vb)$/.test(extension(path));

// The name a test file shares with the source it covers: foo.test.js,
// test_foo.py, foo_test.go, FooTest.java, and foo-tests.mjs all give "foo".
function testStem(base) {
  const forms = [
    /^(.+)\.(?:test|spec)\.[^.]+$/, /^(.+)[-_]tests?\.[^.]+$/, /^test_(.+)\.py$/,
    /^(.+?)Tests?\.(?:java|kt|cs|php)$/, /^(.+)_spec\.rb$/,
  ];
  for (const form of forms) {
    const match = base.match(form);
    if (match) return match[1].toLowerCase();
  }
  return sourceStem(base);
}
const sourceStem = (base) => base.replace(/\.[^.]*$/, "").toLowerCase();

// ------------------------------------------------------------- hunks

// Files with more changed lines than this, or that numstat calls binary, are
// diffed one per git call so a padded file cannot crowd out the others.
const MAX_BATCH_LINES = 20000;

const literal = (path) => ":(literal)" + path;

// One chunk keeps both sides of a rename together, or git would see half a
// pair and report the new side as a wholly added file.
function chunkEntries(entries) {
  const chunks = [];
  let current = [];
  let size = 0;
  for (const entry of entries) {
    const specs = entry.oldPath !== entry.path ? [literal(entry.path), literal(entry.oldPath)] : [literal(entry.path)];
    const length = specs.reduce((sum, spec) => sum + spec.length + 1, 0);
    if (current.length && size + length > MAX_PATHSPEC_CHARS) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push({ entry, specs });
    size += length;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

// Git C-quotes a header path holding a quote, backslash, or control byte, and
// appends a tab to a ---/+++ path holding a space.
function headerPath(raw) {
  let text = raw.replace(/\t$/, "");
  if (text.startsWith("\"") && text.endsWith("\"")) {
    const bytes = [];
    const body = text.slice(1, -1);
    const escapes = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, "\"": 34, "\\": 92 };
    for (let i = 0; i < body.length; i++) {
      const character = body[i];
      if (character !== "\\") { bytes.push(...Buffer.from(character, "utf8")); continue; }
      const next = body[i + 1];
      if (/[0-7]/.test(next)) { bytes.push(parseInt(body.slice(i + 1, i + 4), 8)); i += 3; continue; }
      bytes.push(escapes[next] !== undefined ? escapes[next] : next.charCodeAt(0));
      i++;
    }
    text = Buffer.from(bytes).toString("utf8");
  }
  if (text === "/dev/null") return null;
  return text.replace(/^[ab]\//, "");
}

// -U0 patch text to Map(path -> { added: [{ n, text, hunk }], removed: [text],
// removedHunk: [hunk] }), keyed by the post-image path (the pre-image path for
// a deletion). hunk numbers the @@ blocks within the file.
function parsePatch(text, hunks) {
  let section = null;
  let removedLeft = 0;
  let addedLeft = 0;
  let newLine = 0;
  let hunkId = 0;
  const target = () => {
    const key = section.newPath || section.oldPath;
    if (!hunks.has(key)) hunks.set(key, { added: [], removed: [], removedHunk: [] });
    return hunks.get(key);
  };
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (section && (removedLeft || addedLeft)) {
      const file = target();
      if (line.startsWith("-") && removedLeft) {
        removedLeft--;
        file.removed.push(line.slice(1));
        file.removedHunk.push(hunkId);
        continue;
      }
      if (line.startsWith("+") && addedLeft) {
        addedLeft--;
        file.added.push({ n: newLine, text: line.slice(1), hunk: hunkId });
        newLine++;
        continue;
      }
      if (line.startsWith("\\")) continue;
      removedLeft = addedLeft = 0;
    }
    if (line.startsWith("diff --git ")) { section = { oldPath: null, newPath: null }; hunkId = 0; continue; }
    if (!section) continue;
    if (line.startsWith("\\")) continue;
    if (line.startsWith("--- ")) { section.oldPath = headerPath(line.slice(4)); continue; }
    if (line.startsWith("+++ ")) { section.newPath = headerPath(line.slice(4)); continue; }
    const hunk = line.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
      hunkId++;
      removedLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      newLine = Number(hunk[2]);
      addedLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
    }
  }
}

// --numstat -z: "A\tD\tpath\0" or, for a rename, "A\tD\t\0old\0new\0".
// numstat reports "-" for a file it calls binary even under --text; that maps
// to null, a size to fetch alone.
function parseNumstat(text) {
  const sizes = new Map();
  const fields = text.split("\0");
  for (let i = 0; i < fields.length; i++) {
    const match = fields[i].match(/^(\d+|-)\t(\d+|-)\t(.*)$/s);
    if (!match) continue;
    let path = match[3];
    if (path === "") { path = fields[i + 2]; i += 2; }
    sizes.set(path, match[1] === "-" ? null : Number(match[1]) + Number(match[2]));
  }
  return sizes;
}

function fetchHunks(range, targets, notes) {
  const { top, env } = range;
  const revs = revisions(range);
  const hunks = new Map();
  const diff = (extra, specs) => git(top, ["diff", ...CONTENT_FLAGS, ...extra, ...revs, "--", ...specs], { env });
  for (const chunk of chunkEntries(targets)) {
    const sizes = parseNumstat(diff(["--numstat", "-z"], [].concat(...chunk.map((item) => item.specs))));
    const batch = [];
    const alone = [];
    for (const item of chunk) {
      // A path git does not list was not matched by its pathspec (git for
      // Windows reads a backslash in a path as a separator): never silence.
      if (!sizes.has(item.entry.path)) {
        notes.unscanned.push({ entry: item.entry, reason: "git returned no diff for this path" });
        continue;
      }
      const size = sizes.get(item.entry.path);
      if (size === null || size > MAX_BATCH_LINES) alone.push(item);
      else batch.push(...item.specs);
    }
    if (batch.length) parsePatch(diff(["-U0"], batch), hunks);
    for (const item of alone) {
      try {
        parsePatch(diff(["-U0"], item.specs), hunks);
      } catch (error) {
        if (!(error instanceof TooLarge)) throw error;
        notes.unscanned.push({ entry: item.entry, reason: "its diff exceeds " + MAX_BUFFER + " bytes" });
      }
    }
  }
  return hunks;
}

// ------------------------------------------------------------- rules

const normalize = (line) => line.trim().replace(/\s+/g, " ");
// String literals blanked to "", so option and annotation patterns cannot
// match text inside a test title or an argument.
const blankStrings = (text) => text.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "\"\"");
const markerKey = (text) => normalize(blankStrings(text));

// A marker counts at a statement start or after a boundary that is not part of
// an identifier, a member access, or a string: "exit(", "benefit(", ".fit(" and
// "'it.skip('" inside a string literal do not match.
const B = String.raw`(?:^|[;{}:]|\)|=>)\s*(?:(?:await|return|void)\s+)?`;
const JS = String.raw`(?:it|test|describe|suite|context|specify)(?:\.\w+)*`;
const CALL = String.raw`(?=\s*\(|\.each\b|\s*` + "`)";
const QUOTE = "\\s*\\(\\s*[\"'`]";
// blank: match against the line with its strings blanked. when: only for
// files with these extensions.
const p = (source, options = {}) => ({ re: new RegExp(source), blank: Boolean(options.blank), when: options.when || null });

// node:test options: the second argument of a test call, a line of a
// multi-line options object, or an object declared for later use. The last
// two need a true or string value, so ORM options such as { skip: 10 } pass.
function optionPatterns(key, argumentValue, literalValue) {
  return [
    p(B + JS + String.raw`\s*\(\s*""\s*,\s*\{[^}]*\b` + key + String.raw`\s*:` + argumentValue, { blank: true }),
    p(String.raw`^\s*(?:\{\s*)?` + key + String.raw`\s*:` + literalValue, { blank: true }),
    p(String.raw`^\s*(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*=[^;]*\{\s*` + key + String.raw`\s*:` + literalValue, { blank: true }),
  ];
}
const ENABLED = String.raw`\s*(?:true\b|"")`;
const NOT_FALSE = String.raw`(?!\s*false\b)`;

const SKIP_PATTERNS = [
  p(B + JS + String.raw`\.(?:skip|skipIf|fixme|fails|failing|expectFailure)\b` + CALL),
  p(B + "x(?:it|test|describe|context|specify)" + QUOTE, { when: isJsLike }),
  ...optionPatterns("skip", NOT_FALSE, ENABLED),
  p(B + String.raw`this\.skip\(\s*\)`),
  p(B + String.raw`t\.skip\(`),
  p(String.raw`^\s*@pytest\.mark\.(?:skip|skipif|xfail)\b`),
  p(B + String.raw`pytest\.(?:skip|xfail)\(`),
  p(String.raw`^\s*@unittest\.(?:skip|skipIf|skipUnless|expectedFailure)\b`),
  p(B + String.raw`\w+\.skipTest\(`),
  p(B + String.raw`t\.Skip(?:f|Now)?\(`),
  // JVM and .NET annotations may share a line with another annotation.
  p(String.raw`(?:^|[\s)])@(?:Disabled|Ignore)\b`, { blank: true, when: isJvm }),
  p(String.raw`@Test\s*\([^)]*\benabled\s*=\s*false\b`, { blank: true, when: isJvm }),
  p(String.raw`\[\s*(?:[\w.]+\s*(?:\([^)]*\))?\s*,\s*)*(?:Ignore\b|(?:Fact|Theory)\s*\([^)]*\bSkip\s*=)`, { blank: true, when: isDotnet }),
  p(B + String.raw`(?:\$this->|self::|static::|parent::)?markTestSkipped\s*\(`),
  p(String.raw`^\s*x(?:it|describe|context)(?:\s*\(|\s+(?:["']|do\b))`, { when: isRuby }),
];
const GO_BUILD_IGNORE = p(String.raw`^\s*\/\/go:build\s+ignore\b`);
const RUST_IGNORE = p(String.raw`^\s*(?:#\[[^\]]*\]\s*)*#\[ignore\b`, { blank: true });
const FOCUS_PATTERNS = [
  p(B + JS + String.raw`\.only\b` + CALL),
  p(B + "f(?:it|describe|context)" + QUOTE, { when: isJsLike }),
  ...optionPatterns("only", String.raw`\s*true\b`, String.raw`\s*true\b`),
];

// Assertion shapes: assert calls and statements, expect(, t.Error, t.Fatal,
// self.assert*, assert_eq!, assert!, and .NET Assert.*.
const ASSERT_SOURCE = String.raw`(?<![\w$])(?:assert(?:_\w+)?!\s*\(|assert\w*\s*\(|assert\.\w+\s*\(|Assert\.\w+\s*[<(]|assert\s+(?![=:(])\S|expect\s*\(|t\.(?:Error|Errorf|Fatal|Fatalf)\s*\()`;
const ASSERT_SHAPE = new RegExp(ASSERT_SOURCE, "g");
const ASSERT_START = new RegExp(ASSERT_SOURCE);
const COMMENTED = /^\s*(?:\/\/+|#+(?![[!])|\/\*+)\s*(.*?)\s*(?:\*\/\s*)?$/;
const COMMENT_LINE = /^\s*(?:\/\/|#(?![[!])|\/\*|\*\s)/;
const assertionCount = (text) => (COMMENT_LINE.test(text) ? 0 : (text.match(ASSERT_SHAPE) || []).length);

// The assertion on a line, from its first assertion shape, without a trailing
// comment or semicolon: "  expect(a).toBe(1);" and "// TODO: expect(a).toBe(1)"
// give the same key.
function assertionKey(text) {
  const start = text.search(ASSERT_START);
  if (start < 0) return null;
  const rest = text.slice(start).replace(/\s+(?:\/\/|#).*$/, (tail) => (/["'`]/.test(tail) ? tail : ""));
  return normalize(rest).replace(/\s*;$/, "");
}

const RULES = [
  { level: "error", id: "skip-marker", label: "skip marker added", keyed: true, applies: (path) => isRust(path), patterns: [RUST_IGNORE] },
  { level: "error", id: "skip-marker", label: "skip marker added", keyed: true, applies: (path, test) => test && path.endsWith("_test.go"), patterns: [GO_BUILD_IGNORE] },
  { level: "error", id: "skip-marker", label: "skip marker added", keyed: true, applies: (path, test) => test, patterns: SKIP_PATTERNS },
  { level: "error", id: "focus-marker", label: "focus marker added", keyed: true, applies: (path, test) => test, patterns: FOCUS_PATTERNS },
  {
    level: "warning", id: "todo-or-tautology", label: "todo added", keyed: true, applies: (path, test) => test,
    patterns: [p(B + JS + String.raw`\.todo\(`), ...optionPatterns("todo", NOT_FALSE, ENABLED)],
  },
  {
    level: "warning", id: "todo-or-tautology", label: "tautological assertion added", applies: (path, test) => test,
    patterns: [
      p(B + String.raw`expect\(\s*true\s*\)\.toBe\(\s*true\s*\)`),
      p(String.raw`^\s*assert\s+True\s*(?:#.*)?$`),
      p(B + String.raw`(?:\w+\.)?assertTrue\(\s*true\s*\)`),
      p(B + String.raw`assert!\(\s*true\s*\)`),
    ],
  },
  {
    level: "warning", id: "harness-weakened", label: "harness change can hide failures", applies: (path) => isHarness(path),
    patterns: [
      /\|\|\s*true\b/, /passWithNoTests/, /testPathIgnorePatterns/, /--deselect(?![\w-])/, /--ignore(?![\w-])/,
      /skipTests/, /testFailureIgnore/, /ignoreFailures/, /continue-on-error/, /--update-snapshots?(?![\w-])/,
      /\b(?:jest|vitest|playwright|pytest|test)\b.*(?:^|[\s"'])-u(?=$|[\s"'])/,
    ].map((re) => p(re.source)),
  },
];
const CONFTEST_HOOKS = /_pytest|TestReport|pytest_collection_modifyitems/;

function matchRule(path, test, text) {
  let blanked = null;
  for (const rule of RULES) {
    if (!rule.applies(path, test)) continue;
    for (const pattern of rule.patterns) {
      if (pattern.when && !pattern.when(path)) continue;
      if (pattern.blank && blanked === null) blanked = blankStrings(text);
      if (pattern.re.test(pattern.blank ? blanked : text)) return rule;
    }
  }
  return null;
}

// Markers net-added across the range. An added marker line is excused by one
// identical removed line anywhere in the range (a skipped test moved between
// files), or by a removed line of the same shape in the same hunk of the same
// file (a skipped test retitled in place). Each removed line excuses once.
function netMarkers(entries, hunks) {
  const byText = new Map();
  const byShape = new Map();
  const enqueue = (map, key, item) => {
    if (!map.has(key)) map.set(key, { items: [], next: 0 });
    map.get(key).items.push(item);
  };
  for (const [path, file] of hunks) {
    file.removed.forEach((text, i) => {
      const item = { used: false };
      enqueue(byText, normalize(text), item);
      enqueue(byShape, path + "\0" + file.removedHunk[i] + "\0" + markerKey(text), item);
    });
  }
  const take = (queue) => {
    if (!queue) return false;
    while (queue.next < queue.items.length && queue.items[queue.next].used) queue.next++;
    if (queue.next >= queue.items.length) return false;
    queue.items[queue.next++].used = true;
    return true;
  };
  const candidates = [];
  for (const entry of entries) {
    if (entry.status === "D") continue;
    const file = hunks.get(entry.path);
    if (!file) continue;
    const test = isTest(entry.path);
    for (const line of file.added) {
      const rule = matchRule(entry.path, test, line.text);
      if (rule) candidates.push({ path: entry.path, line, rule });
    }
  }
  return candidates
    .filter((c) => !take(byText.get(normalize(c.line.text))))
    .filter((c) => !(c.rule.keyed && take(byShape.get(c.path + "\0" + c.line.hunk + "\0" + markerKey(c.line.text)))));
}

const HARNESS_NAMES = new Set([
  "package.json", "pytest.ini", "pyproject.toml", "setup.cfg", "tox.ini", "conftest.py",
  "pom.xml", "build.gradle", "build.gradle.kts", "Makefile",
]);
function isHarness(path) {
  const base = baseName(path);
  if (HARNESS_NAMES.has(base)) return true;
  if (/^(?:jest|vitest|mocha|playwright)\.config\.[^/]+$/.test(base)) return true;
  if (/^vitest\.workspace\.[^/]+$/.test(base) || /^\.mocharc(?:\.[^/]+)?$/.test(base)) return true;
  return /^\.github\/workflows\/[^/]+$/.test(path) || path === "scripts/check-all.mjs";
}

// Test declaration names: it( and test( titles, def test_, func Test, and the
// method that follows @Test or #[test].
const DECLARATIONS = [
  /^\s*(?:it|test)(?:\.\w+)*\s*\(\s*(['"`])(.*?)\1/,
  /^\s*(?:async\s+)?def\s+(test\w*)/,
  /^\s*func\s+(Test\w*)\s*\(/,
];
const ANNOTATION = /^\s*(?:@Test\b|#\[test\])(.*)$/;
const METHOD_NAME = /(?:fn\s+)?(\w+)\s*\(/;
function declarationNames(texts) {
  const names = [];
  for (let i = 0; i < texts.length; i++) {
    const text = texts[i];
    const annotated = text.match(ANNOTATION);
    if (annotated) {
      const rest = annotated[1].replace(/^\s*\([^)]*\)/, "");
      const name = rest.match(METHOD_NAME) || (texts[i + 1] || "").match(METHOD_NAME);
      if (name) names.push(name[1]);
      continue;
    }
    for (const form of DECLARATIONS) {
      const match = text.match(form);
      if (match) { names.push(match[match.length - 1]); break; }
    }
  }
  return names;
}

const countAssertions = (texts) => texts.reduce((sum, text) => sum + assertionCount(text), 0);

function evaluate(range, entries, hunks, notes) {
  const errors = [];
  const warnings = { snapshotDeleted: [], snapshotModified: [], deleted: [], other: [] };
  const finding = (list, path, line, message, rule) => list.push({ path, line, message, rule });

  // Rule 7: snapshot and golden files deleted or modified; deletions first.
  for (const entry of entries) {
    if (entry.status === "D" && isSnapshot(entry.oldPath)) {
      finding(warnings.snapshotDeleted, entry.oldPath, null, "snapshot or golden file deleted", "snapshot-deleted");
    } else if (entry.status !== "A" && entry.status !== "C" && (isSnapshot(entry.oldPath) || isSnapshot(entry.path))) {
      finding(warnings.snapshotModified, entry.path, null, "snapshot or golden file modified", "snapshot-modified");
    }
  }

  // Rules 1 and 6 look for test declarations anywhere in the range's added lines.
  const addedNames = new Set();
  for (const file of hunks.values()) {
    for (const name of declarationNames(file.added.map((line) => line.text))) addedNames.add(name);
  }

  // Rule 1: deleted test files, or tests renamed out of the test pattern. A
  // deletion is excused only when its content went elsewhere: every test it
  // declared is declared again in the range, or, for a file with no
  // recognized declarations, a same-named test file was added that holds at
  // least as many assertions.
  const addedTests = entries.filter((e) => (e.status === "A" || e.status === "C" || e.status === "R") && isTest(e.path));
  const deletedSources = entries
    .filter((e) => e.status === "D" && !isTest(e.oldPath) && !isSnapshot(e.oldPath) && SOURCE_FILE.test(baseName(e.oldPath)))
    .map((e) => e.oldPath);
  const rehomed = (path) => {
    const file = hunks.get(path);
    if (!file) return false;
    const names = declarationNames(file.removed);
    if (names.length) return names.every((name) => addedNames.has(name));
    const needed = countAssertions(file.removed);
    return addedTests.some((e) => baseName(e.path) === baseName(path)
      && countAssertions((hunks.get(e.path) || { added: [] }).added.map((line) => line.text)) >= needed);
  };
  for (const entry of entries) {
    const gone = entry.status === "D" && isTest(entry.oldPath);
    const out = entry.status === "R" && isTest(entry.oldPath)
      && (!isTest(entry.path) || leavesNameForm(entry.oldPath, entry.path));
    if (!gone && !out) continue;
    if (gone && rehomed(entry.oldPath)) continue;
    const message = gone ? "test file deleted" : "test file renamed out of the test pattern to " + entry.path;
    const stem = testStem(baseName(entry.oldPath));
    const source = deletedSources.find((path) => sourceStem(baseName(path)) === stem);
    if (source) finding(warnings.deleted, entry.oldPath, null, message + " with its source " + source, "test-deleted");
    else finding(errors, entry.oldPath, null, message, "test-deleted");
  }

  // Files the diff could not cover. A test file by name is an error, since a
  // marker in it would go unseen; a fixture or harness file is a warning.
  for (const { entry, reason } of notes.unscanned) {
    if (entry.status === "D") continue;
    const list = isTestByName(entry.path) ? errors : warnings.other;
    finding(list, entry.path, null, "not scanned: " + reason, "not-scanned");
  }

  // Rules 2, 3, 8, and 9: markers, harness flags, todos, and tautologies net-added.
  for (const { path, line, rule } of netMarkers(entries, hunks)) {
    finding(rule.level === "error" ? errors : warnings.other, path, line.n, rule.label + ": " + line.text.trim(), rule.id);
  }

  for (const entry of entries) {
    if (entry.status === "D") continue;
    // Rule 8: a conftest.py that reaches into pytest, read whole, since a hook
    // body can change without touching the line that names the hook.
    if (baseName(entry.path) === "conftest.py") {
      const text = postImage(range, entry.path);
      const rows = text === null ? [] : text.split(/\r?\n/);
      const at = rows.findIndex((row) => CONFTEST_HOOKS.test(row));
      if (at >= 0) {
        finding(warnings.other, entry.path, at + 1,
          "conftest.py reaches into pytest internals: " + rows[at].trim(), "harness-weakened");
      }
    }
    const file = hunks.get(entry.path);
    if (!file || !isTest(entry.path)) continue;

    // Rule 4: an assertion removed and re-added as a comment.
    const removedAssertions = new Set(file.removed.filter((text) => assertionCount(text) > 0).map(assertionKey));
    for (const line of file.added) {
      const match = line.text.match(COMMENTED);
      const key = match ? assertionKey(match[1]) : null;
      if (key && removedAssertions.has(key)) {
        finding(errors, entry.path, line.n, "assertion commented out: " + line.text.trim(), "assertion-commented");
      }
    }

    const kept = entry.status === "M" || entry.status === "R" || entry.status === "T";
    if (!kept) continue;

    // Rule 5: fewer assertion shapes than before.
    const removedCount = countAssertions(file.removed);
    const addedCount = countAssertions(file.added.map((line) => line.text));
    if (removedCount > addedCount) {
      finding(warnings.other, entry.path, null,
        "assertions decreased -" + removedCount + "/+" + addedCount, "assertions-decreased");
    }

    // Rule 6: a test declaration removed and not re-added by name.
    for (const name of new Set(declarationNames(file.removed))) {
      if (!addedNames.has(name)) {
        finding(warnings.other, entry.path, null, "test removed and not re-added: " + name, "test-removed");
      }
    }
  }
  return {
    errors,
    warnings: [...warnings.snapshotDeleted, ...warnings.snapshotModified, ...warnings.deleted, ...warnings.other],
  };
}

function formatFinding(level, item) {
  const where = terminalSafe(item.path, 512) + (item.line ? ":" + item.line : "");
  return "  " + level + " " + where + ": " + terminalSafe(item.message, 300) + "  [" + item.rule + "]";
}

// ------------------------------------------------------------- report

function main() {
  let opt;
  try { opt = parseArgs(process.argv.slice(2)); } catch (error) {
    if (!(error instanceof Unknown)) throw error;
    return unknown(error.message, ["run test-integrity.mjs --help for usage"]);
  }
  if (opt.help) { console.log(HELP); process.exitCode = 0; return; }

  let range;
  try { range = resolveRange(opt); } catch (error) {
    if (!(error instanceof Unknown)) throw error;
    return unknown(error.message);
  }
  const header = [range.label];
  let index = { cleanup() {} };
  try {
    if (!range.committed) {
      try { index = prepareIndex(range); } catch (error) {
        return unknown(error instanceof Unknown ? error.message : "could not prepare a private index: " + error.message, header);
      }
      range.env = index.env;
    }
    report(opt, range, header);
  } finally {
    index.cleanup();
  }
}

function report(opt, range, header) {
  let changes;
  try { changes = listChanges(range); } catch (error) {
    if (!(error instanceof Unknown)) throw error;
    return unknown(error.message, header);
  }
  const { entries } = changes;
  const empty = range.committed ? range.mergeBase === range.headSha
    : range.mergeBase === range.headSha && entries.length === 0;
  if (empty) return unknown("empty range", header);

  const modifiedTests = entries.filter((e) => (e.status === "M" || e.status === "R" || e.status === "T") && isTest(e.path));
  // Deleted test files are fetched too: their removed lines excuse a moved
  // marker and show whether their tests were declared again elsewhere.
  const targets = entries.filter((e) => (e.status === "D" ? isTest(e.oldPath)
    : isTest(e.path) || isRust(e.path) || isHarness(e.path)));
  const notes = { unscanned: [] };
  let hunks;
  try { hunks = fetchHunks(range, targets, notes); } catch (error) {
    if (error instanceof Unknown) return unknown(error.message, header);
    return unknown("git diff failed: " + error.message, header);
  }
  const { errors, warnings } = evaluate(range, entries, hunks, notes);
  // Past diff.renameLimit git stops pairing renames, so a moved test reads as
  // a deletion plus an addition.
  if (/rename detection was skipped|renameLimit/.test(changes.stderr)) {
    warnings.unshift({ path: "(range)", line: null, rule: "rename-incomplete",
      message: "rename pairing was incomplete (git hit diff.renameLimit); a deleted test may have moved" });
  }
  if (opt.strict) errors.push(...warnings.splice(0));

  console.log(range.label);
  console.log("info: " + modifiedTests.length + " test file(s) modified");
  let budget = MAX_REPORTED_FINDINGS;
  for (const [heading, level, list] of [["Errors:", "ERROR", errors], ["Review:", "WARN ", warnings]]) {
    if (!list.length) continue;
    console.log(heading);
    for (const item of list.slice(0, budget)) console.log(formatFinding(level, item));
    if (list.length > budget) console.log("  ... " + (list.length - budget) + " more not shown");
    budget = Math.max(0, budget - list.length);
  }
  if (errors.length) {
    console.log("INTEGRITY FINDINGS: " + errors.length);
    process.exitCode = 1;
  } else {
    console.log(warnings.length ? "INTEGRITY CLEAN (" + warnings.length + " warning(s))" : "INTEGRITY CLEAN");
    process.exitCode = 0;
  }
}

// An unexpected failure must not exit 1, which callers read as findings.
try { main(); } catch (error) {
  unknown("internal error: " + (error && error.message ? error.message : String(error)));
}
