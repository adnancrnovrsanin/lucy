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
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { parseRaw, probeImages, readImages } from "./lib/images.mjs";
import { blankLine } from "./lib/scan.mjs";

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
a reason. An empty range is UNKNOWN, never clean. A working-tree run with HEAD
at the merge base reads only the uncommitted changes, and warns.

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
// fsmonitor runs a hook on working-tree diffs, external diff drivers and
// textconv run arbitrary programs, a replace ref swaps one object for another,
// and a split index writes a shared index file into .git. Hooks and filter
// drivers are pinned once the repository is known (pinRepositoryConfig).
// Context lines are switched off three ways (-U0, --inter-hunk-context=0, and
// no blank-line rewriting), and parsePatch still reads one if it comes.
const HARDENING = [
  "--no-replace-objects", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false",
  "-c", "core.splitIndex=false", "-c", "diff.suppressBlankEmpty=false",
];
let pinned = [];
// --ignore-submodules=dirty keeps git from running git status inside each
// submodule, under the submodule's own config; a submodule commit change
// still lists. The diff algorithm and the indent heuristic are pinned, so
// diff.algorithm and diff.indentHeuristic in config cannot move a hunk.
const DIFF_FLAGS = [
  "--no-ext-diff", "--no-textconv", "--no-color", "--no-relative", "--ignore-submodules=dirty", "-M",
  "--src-prefix=a/", "--dst-prefix=b/", "--diff-algorithm=myers", "--indent-heuristic",
];
// Content diffs read every file as text: a NUL byte, or a binary or -diff
// attribute in .gitattributes or .git/info/attributes, must not hide a marker.
const CONTENT_FLAGS = [...DIFF_FLAGS, "--text", "--inter-hunk-context=0"];

// GIT_DIFF_OPTS overrides -U0, GIT_EXTERNAL_DIFF names a program, and the
// GIT_TEST_ knobs (GIT_TEST_SPLIT_INDEX among them) change how git writes.
const GIT_ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => {
  const key = name.toUpperCase();
  return key !== "GIT_DIFF_OPTS" && key !== "GIT_EXTERNAL_DIFF" && !key.startsWith("GIT_TEST_");
}));

// options.buffer returns stdout and stderr as Buffers. Input goes in as UTF-8
// bytes either way.
function gitRaw(cwd, args, options = {}) {
  const input = options.input === undefined ? undefined : Buffer.from(options.input, "utf8");
  const result = spawnSync("git", [...HARDENING, ...pinned, ...args], {
    cwd, encoding: options.buffer ? "buffer" : "utf8", maxBuffer: MAX_BUFFER, windowsHide: true,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    input, env: options.env || GIT_ENV,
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

// Every later git call gets an empty hooks directory, so no hook runs when the
// private index is written, and every configured filter driver emptied, so no
// clean or process command runs on a working-tree file or rewrites what git
// compares. Driver names come from all config sources, environment included.
function pinRepositoryConfig(top, hooksDir) {
  const listed = gitRaw(top, ["config", "-z", "--name-only", "--get-regexp", "^filter\\."]);
  if (listed.status !== 0 && listed.status !== 1) {
    throw new Unknown("git config failed: " + (listed.stderr || "").trim());
  }
  const drivers = new Set();
  for (const key of (listed.stdout || "").split("\0")) {
    const match = key.match(/^filter\.(.+)\.[^.]+$/s);
    if (match) drivers.add(match[1]);
  }
  const args = ["-c", "core.hooksPath=" + hooksDir];
  for (const name of drivers) {
    // git -c splits at the first "=", so such a name cannot be overridden.
    if (name.includes("=")) throw new Unknown("filter driver " + name + " cannot be disabled: its name holds =");
    for (const [key, value] of [["clean", ""], ["smudge", ""], ["process", ""], ["required", "false"]]) {
      args.push("-c", "filter." + name + "." + key + "=" + value);
    }
  }
  pinned = args;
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
    top, committed, mergeBase, headSha, baseRef, env: GIT_ENV,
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
// edit or a deletion behind them is seen. Objects git writes on the way (the
// empty blob behind intent-to-add) go to a private object directory that
// borrows the repository's as an alternate, so nothing lands in .git.
function prepareIndex(range, dir) {
  const { top } = range;
  const real = resolve(top, git(top, ["rev-parse", "--git-path", "index"]).trim());
  const objects = resolve(top, git(top, ["rev-parse", "--git-path", "objects"]).trim());
  mkdirSync(join(dir, "objects"));
  // An inherited list is already delimiter-separated (a hook's quarantine
  // environment sets one), so it is appended as it came, after the quoted
  // repository path.
  const inherited = GIT_ENV.GIT_ALTERNATE_OBJECT_DIRECTORIES;
  const env = {
    ...GIT_ENV, GIT_INDEX_FILE: join(dir, "index"), GIT_OBJECT_DIRECTORY: join(dir, "objects"),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: [alternatePath(objects), ...(inherited ? [inherited] : [])].join(delimiter),
  };
  if (existsSync(real)) copyFileSync(real, env.GIT_INDEX_FILE);
  else git(top, ["read-tree", "HEAD"], { env });

  const untracked = git(top, ["ls-files", "--others", "--exclude-standard", "-z"], { env })
    .split("\0").filter((path) => path && !path.endsWith("/"));
  if (untracked.length) {
    git(top, ["--literal-pathspecs", "add", "--intent-to-add", "--pathspec-from-file=-", "--pathspec-file-nul"],
      { env, input: untracked.join("\0") });
  }

  const flagged = [];
  const missing = [];
  // Every index entry by directory, for the sparse shape check below.
  const entriesByDir = new Map();
  for (const record of git(top, ["ls-files", "-v", "-z"], { env }).split("\0")) {
    if (record.length < 3) continue;
    const tag = record[0];
    const path = record.slice(2);
    const assumed = tag >= "a" && tag <= "z";
    const skipped = tag === "S" || tag === "s";
    const dir = path.slice(0, path.lastIndexOf("/") + 1);
    if (!entriesByDir.has(dir)) entriesByDir.set(dir, []);
    entriesByDir.get(dir).push({ path, skipped });
    if (!assumed && !skipped) continue;
    if (!(isTest(path) || isHarness(path) || isSnapshot(path) || isRust(path))) continue;
    if (skipped && !isPlainFile(top, path)) missing.push(path);
    else flagged.push(path);
  }
  // In a sparse checkout a skip-worktree file the sparse rules exclude is
  // missing from disk by design; any other missing one was deleted. The rules
  // file is local state anyone with the checkout can write. An exclusion
  // shaped like a real sparse checkout, where every tracked path in the
  // excluded path's directory is skip-worktree and off disk, is an info line.
  // Any other excluded path, such as one test hidden beside a sibling still on
  // disk, is counted in a warning.
  const sparse = sparseExclusions(top, env, missing);
  flagged.push(...missing.filter((path) => !sparse.excluded.has(path)));
  let sparseExcluded = 0;
  let sparseInfo = 0;
  if (!sparse.unchecked) {
    const shaped = new Map();
    for (const path of sparse.excluded) {
      const dir = path.slice(0, path.lastIndexOf("/") + 1);
      if (!shaped.has(dir)) {
        shaped.set(dir, (entriesByDir.get(dir) || []).every((entry) => entry.skipped && !onDisk(top, entry.path)));
      }
      if (shaped.get(dir)) sparseInfo++;
      else sparseExcluded++;
    }
  }
  // update-index applies only the first of these flags per call, so one call each.
  for (const chunk of chunkPaths(flagged)) {
    git(top, ["update-index", "--no-skip-worktree", "--", ...chunk], { env });
    git(top, ["update-index", "--no-assume-unchanged", "--", ...chunk], { env });
  }
  return { env, sparseUnchecked: sparse.unchecked, sparseExcluded, sparseInfo };
}

// Anything at the path, a file, link, or directory.
const onDisk = (top, path) => {
  try { lstatSync(top + "/" + path); return true; } catch { return false; }
};

// GIT_ALTERNATE_OBJECT_DIRECTORIES splits at the path delimiter unless the
// entry is C-quoted.
function alternatePath(path) {
  if (!path.includes(delimiter) && !path.startsWith("\"")) return path;
  return "\"" + path.replace(/\\/g, "\\\\").replace(/"/g, "\\\"") + "\"";
}

// Which missing skip-worktree paths the sparse-checkout rules exclude, asked of
// git itself (sparse-checkout check-rules, git 2.42 and later). With sparse
// checkout off, or on with no rules file, git excludes nothing. When git cannot
// answer, the paths stay flagged and are counted as unchecked.
function sparseExclusions(top, env, missing) {
  const none = { excluded: new Set(), unchecked: 0 };
  if (!missing.length || tryGit(top, ["config", "--bool", "core.sparseCheckout"]) !== "true") return none;
  const rules = resolve(top, git(top, ["rev-parse", "--git-path", "info/sparse-checkout"]).trim());
  if (!existsSync(rules)) return none;
  const result = gitRaw(top, ["sparse-checkout", "check-rules", "-z"], { env, input: missing.join("\0") });
  if (result.status !== 0) return { excluded: new Set(missing), unchecked: missing.length };
  const included = new Set(result.stdout.split("\0"));
  return { excluded: new Set(missing.filter((path) => !included.has(path))), unchecked: 0 };
}

function revisions(range) {
  return range.committed ? [range.mergeBase, range.headSha] : [range.mergeBase];
}

// --raw lists each change with both modes and both blob ids (lib/images.mjs).
function listChanges(range) {
  const result = gitRaw(range.top, ["diff", ...DIFF_FLAGS, "--raw", "-z", "--no-abbrev", ...revisions(range), "--"], { env: range.env });
  if (result.status !== 0) throw new Unknown("git diff failed: " + (result.stderr || "").trim());
  let entries;
  try { entries = parseRaw(result.stdout); } catch (error) { throw new Unknown(error.message); }
  return { entries, stderr: result.stderr || "" };
}

// git for the image loader. It never fetches lazily in a partial clone, and a
// failure or a parse slip ends the run as UNKNOWN rather than misreading.
function imageGit(range) {
  const env = { ...range.env, GIT_NO_LAZY_FETCH: "1" };
  return (args, options = {}) => {
    const result = gitRaw(range.top, args, { input: options.input, buffer: options.buffer, env });
    if (result.status !== 0) throw new Unknown("git " + args[0] + " failed: " + String(result.stderr || "").trim());
    return result.stdout;
  };
}

// A loader parse slip (output that does not match what was asked) ends the
// run as UNKNOWN, never as a misread file.
function loading(read) {
  try { return read(); } catch (error) {
    if (error instanceof Unknown) throw error;
    throw new Unknown("could not read the file images: " + error.message);
  }
}

// The files whose images the rules read: both images of every test and Rust
// file, and a conftest.py's post-image.
function imageFiles(entries) {
  const files = [];
  for (const entry of entries) {
    const tested = isTest(entry.path) || isTest(entry.oldPath) || isRust(entry.path) || isRust(entry.oldPath);
    if (tested || baseName(entry.path) === "conftest.py") files.push({ entry, pre: tested, post: true });
  }
  return files;
}

// ------------------------------------------------------------- classification

// Directory names match in any case (SwiftPM's Tests/), and a .NET test
// project directory such as Foo.Tests or Foo.UnitTests counts as one.
const TEST_DIRS = new Set(["test", "tests", "__tests__", "spec"]);
const isTestDir = (dir) => TEST_DIRS.has(dir.toLowerCase()) || /\.(?:unit|integration|functional|acceptance)?tests?$/i.test(dir);
// A test basename ends in a source extension, so foo.test.js.disabled and
// foo_test.go.bak no longer count as tests by name. .cy. is Cypress.
const SOURCE_EXT = String.raw`(?:[cm]?[jt]sx?|py|go|rb|rs|java|kt|kts|groovy|scala|cs|fs|vb|php|swift|dart|exs?|c|cc|cpp|h|hpp|lua|coffee|vue|svelte|sh|bash|ps1)`;
const TEST_BASENAME = [
  new RegExp(String.raw`\.(?:test|spec|cy)\.` + SOURCE_EXT + "$"),
  new RegExp(String.raw`[-_]test\.` + SOURCE_EXT + "$"),
  new RegExp(String.raw`-tests\.` + SOURCE_EXT + "$"),
  /^test_[^/]*\.py$/, /_test\.go$/, /(?:Tests?|IT)\.(?:java|kt)$/, /Tests?\.(?:cs|swift)$/, /Test\.php$/, /_spec\.rb$/,
];
// Kotest, Spock, and ScalaTest name their files *Spec, and so do production
// classes such as src/RetrySpec.kt: the name counts only under a test directory.
const SPEC_BASENAME = /Spec\.(?:kt|groovy|scala)$/;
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

function isTestByName(path) {
  const { dirs, base } = splitPath(path);
  return TEST_BASENAME.some((re) => re.test(base)) || (SPEC_BASENAME.test(base) && dirs.some(isTestDir));
}

function isTest(path) {
  if (isSnapshot(path)) return false;
  const { dirs } = splitPath(path);
  if (dirs.some(isTestDir)) return true;
  if (isTestByName(path)) return true;
  // Lucy's own oracles live outside the usual test globs.
  if (dirs[0] === "evals" && dirs.includes("graders")) return true;
  return path.startsWith("skills/inspect/tests/fixtures/");
}

// A rename that drops the test name form leaves the runner's glob even inside
// a tests/ directory: tests/a.test.js to tests/a.js, test_c.py to
// disabled_c.py. Jest also collects any file under __tests__.
function leavesNameForm(oldPath, newPath) {
  return isTestByName(oldPath) && !isTestByName(newPath) && !splitPath(newPath).dirs.includes("__tests__")
    && !keepsSpecForm(oldPath, newPath);
}
// lib/BarTest.kt to lib/BarSpec.kt: a test by name renamed to the *Spec name of
// the same stem stays a test, outside a test directory too.
function keepsSpecForm(oldPath, newPath) {
  const base = baseName(newPath);
  return isTestByName(oldPath) && SPEC_BASENAME.test(base) && testStem(baseName(oldPath)) === testStem(base);
}

const isRust = (path) => path.endsWith(".rs");
const baseName = (path) => splitPath(path).base;
const extension = (path) => { const match = baseName(path).match(/\.([^.]+)$/); return match ? match[1] : ""; };
const isJsLike = (path) => /^(?:[cm]?[jt]sx?|coffee|vue|svelte)$/.test(extension(path));
const isRuby = (path) => extension(path) === "rb";
const isPython = (path) => extension(path) === "py";
const isPhp = (path) => extension(path) === "php";
const isJvm = (path) => /^(?:java|kt|kts|groovy|scala)$/.test(extension(path));
const isDotnet = (path) => /^(?:cs|fs|vb)$/.test(extension(path));

// The name a test file shares with the source it covers: foo.test.js,
// test_foo.py, foo_test.go, FooTest.java, and foo-tests.mjs all give "foo".
function testStem(base) {
  const forms = [
    /^(.+)\.(?:test|spec|cy)\.[^.]+$/, /^(.+)[-_]tests?\.[^.]+$/, /^test_(.+)\.py$/,
    /^(.+?)(?:Tests?|IT)\.(?:java|kt|cs|php|swift)$/, /^(.+?)Spec\.(?:kt|groovy|scala)$/, /^(.+)_spec\.rb$/,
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
      // A context line counts on both sides. The diff flags ask for none, so
      // one here means something widened the hunk; reading on keeps every
      // change after it.
      if (line.startsWith(" ") && removedLeft && addedLeft) {
        removedLeft--;
        addedLeft--;
        newLine++;
        continue;
      }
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

// Files whose working-tree-encoding attribute makes git compare a re-encoded
// copy instead of the bytes a test runner reads: a UTF-8 file declared UTF-16
// reaches the diff as other characters. Attributes are read as checked out.
function reencoded(range, targets) {
  const paths = targets.filter((entry) => entry.status !== "D");
  if (!paths.length) return [];
  const out = git(range.top, ["check-attr", "-z", "--stdin", "working-tree-encoding"],
    { env: range.env, input: paths.map((entry) => entry.path).join("\0") });
  const encodings = new Map();
  const fields = out.split("\0");
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const value = fields[i + 2];
    if (!["unspecified", "unset", "set"].includes(value) && !/^utf-?8$/i.test(value)) encodings.set(fields[i], value);
  }
  return paths.filter((entry) => encodings.has(entry.path)).map((entry) => ({ entry, encoding: encodings.get(entry.path) }));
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
      else batch.push(item);
    }
    // A few changed lines can still be a huge diff (one long line in a
    // fixture). A batch past the buffer is retried one file per call, so only
    // the oversize file goes unscanned. The failed call parsed nothing.
    if (batch.length) {
      try {
        parsePatch(diff(["-U0"], [].concat(...batch.map((item) => item.specs))), hunks);
      } catch (error) {
        if (!(error instanceof TooLarge)) throw error;
        alone.unshift(...batch);
      }
    }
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
// match text inside a test title or an argument. The same function is the
// line-local matcher behind the tokenizer's desync floor (lib/scan.mjs).
const blankStrings = blankLine;

// A marker counts at a statement start or after a boundary that is not part of
// an identifier or a member access: "exit(", "benefit(", and ".fit(" do not
// match. Every rule but the harness one matches the line with its strings
// blanked, so marker text inside a string literal never counts.
const B = String.raw`(?:^|[;{}:]|\)|=>)\s*(?:(?:await|return|void)\s+)?`;
const JS = String.raw`(?:it|test|describe|suite|context|specify)(?:\.\w+)*`;
// A tagged template's backtick string is blanked to "".
const CALL = String.raw`(?=\s*\(|\.each\b|\s*"")`;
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

// RSpec example and group calls, for skip, pending, and focus metadata.
// Metadata sits among the call arguments, before a do or { block opens, so a
// one-line example passing skip: 10 to the code under test does not match.
const RSPEC_CALL = String.raw`^\s*(?:RSpec\.)?(?:it|specify|example|scenario|describe|context|feature)\b(?:(?!\bdo\b)[^{])*,\s*`;

const SKIP_PATTERNS = [
  p(B + JS + String.raw`\.(?:skip|skipIf|fixme|fails|failing|expectFailure)\b` + CALL),
  // Playwright's expected-failure marker; test only, so context.fail( passes.
  p(B + String.raw`test(?:\.\w+)*\.fail\b` + CALL),
  p(B + "x(?:it|test|describe|context|specify)" + QUOTE, { when: isJsLike }),
  ...optionPatterns("skip", NOT_FALSE, ENABLED),
  p(B + String.raw`this\.skip\(\s*\)`),
  p(B + String.raw`t\.skip\(`),
  p(String.raw`^\s*@pytest\.mark\.(?:skip|skipif|xfail)\b`),
  // pytestmark = pytest.mark.skip(...) skips a whole module.
  p(String.raw`(?<![\w.])pytest\.mark\.(?:skip|skipif|xfail)\b`, { blank: true, when: isPython }),
  p(B + String.raw`pytest\.(?:skip|xfail)\(`),
  p(String.raw`^\s*@unittest\.(?:skip|skipIf|skipUnless|expectedFailure)\b`),
  p(B + String.raw`\w+\.skipTest\(`),
  p(B + String.raw`t\.Skip(?:f|Now)?\(`),
  // JVM and .NET annotations may share a line with another annotation.
  p(String.raw`(?:^|[\s)])@(?:Disabled|Ignore)\b`, { blank: true, when: isJvm }),
  p(String.raw`@Test\s*\([^)]*\benabled\s*=\s*false\b`, { blank: true, when: isJvm }),
  p(String.raw`\[\s*(?:[\w.]+\s*(?:\([^)]*\))?\s*,\s*)*(?:Ignore\b|(?:Fact|Theory)\s*\([^)]*\bSkip\s*=)`, { blank: true, when: isDotnet }),
  p(B + String.raw`(?:\$this->|self::|static::|parent::)?markTestSkipped\s*\(`),
  // Pest's ->skip() takes nothing, a reason, a condition, or a closure; a
  // collection's ->skip(10) takes a count and passes.
  p(String.raw`->\s*skip\s*\(\s*(?:\)|""|fn\b|function\b|static\b|true\b|!)`, { blank: true, when: isPhp }),
  p(String.raw`^\s*x(?:it|describe|context)(?:\s*\(|\s+(?:["']|do\b))`, { when: isRuby }),
  // Minitest and RSpec skip or pending as a statement, and RSpec metadata.
  p(String.raw`^\s*(?:skip|pending)(?:\s*\(|\s+["']|\s*$)`, { when: isRuby }),
  p(RSPEC_CALL + String.raw`(?::(?:skip|pending)\b|(?:skip|pending)\s*:(?!\s*(?:false|nil)\b))`, { blank: true, when: isRuby }),
];
const GO_BUILD_IGNORE = p(String.raw`^\s*\/\/(?:go:build|\s*\+build)\s+ignore\b`);
const RUST_IGNORE = p(String.raw`^\s*(?:#\[[^\]]*\]\s*)*#\[ignore\b`, { blank: true });
const FOCUS_PATTERNS = [
  p(B + JS + String.raw`\.only\b` + CALL),
  p(B + "f(?:it|describe|context)" + QUOTE, { when: isJsLike }),
  ...optionPatterns("only", String.raw`\s*true\b`, String.raw`\s*true\b`),
  // Pest's ->only() takes nothing; $request->only('email') passes.
  p(String.raw`->\s*only\s*\(\s*\)`, { when: isPhp }),
  p(String.raw`^\s*f(?:it|describe|context)(?:\s*\(|\s+(?:["']|do\b))`, { when: isRuby }),
  p(RSPEC_CALL + String.raw`(?::focus\b|focus\s*:\s*true\b)`, { blank: true, when: isRuby }),
];

// Assertion shapes: assert calls and statements, expect(, t.Error, t.Fatal,
// self.assert*, assert_eq!, assert!, and .NET Assert.*.
const ASSERT_SOURCE = String.raw`(?<![\w$])(?:assert(?:_\w+)?!\s*\(|assert\w*\s*\(|assert\.\w+\s*\(|Assert\.\w+\s*[<(]|assert\s+(?![=:(])\S|expect\s*\(|t\.(?:Error|Errorf|Fatal|Fatalf)\s*\()`;
const ASSERT_SHAPE = new RegExp(ASSERT_SOURCE, "g");
const ASSERT_START = new RegExp(ASSERT_SOURCE);
const COMMENTED = /^\s*(?:\/\/+|#+(?![[!])|\/\*+)\s*(.*?)\s*(?:\*\/\s*)?$/;
const COMMENT_LINE = /^\s*(?:\/\/|#(?![[!])|\/\*|\*\s)/;
const assertionCount = (text) => (COMMENT_LINE.test(text) ? 0 : (text.match(ASSERT_SHAPE) || []).length);
// A line that opens a block comment and does not close it, outside strings
// and line comments, in a language that has /* */ comments. A slash-star after
// a backslash is part of a regex (/a\/*/, /\/*$/), and "/*/" counts as closed.
const BLOCK_COMMENT_EXT = /^(?:[cm]?[jt]sx?|java|kts?|groovy|scala|cs|go|rs|c|cc|cpp|h|hpp|php|swift|dart|vue|svelte)$/;
function opensBlock(path, text) {
  if (!BLOCK_COMMENT_EXT.test(extension(path))) return false;
  const code = blankStrings(text);
  if (/^\s*#/.test(code)) return false;
  let at = -1;
  for (let k = code.indexOf("/*"); k >= 0; k = code.indexOf("/*", k + 1)) if (code[k - 1] !== "\\") at = k;
  if (at < 0 || code.slice(0, at).includes("//")) return false;
  return !code.slice(at + 1).includes("*/");
}
const RUST_TESTS = /#\[\s*(?:cfg\s*\(\s*test\s*\)|(?:\w+::)*test\s*\])/;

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
    patterns: [
      p(B + JS + String.raw`\.todo\(`), ...optionPatterns("todo", NOT_FALSE, ENABLED),
      p(String.raw`->\s*todo\s*\(\s*(?:\)|"")`, { blank: true, when: isPhp }),
    ],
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
    level: "warning", id: "harness-weakened", label: "harness change can hide failures", applies: (path) => isHarness(path), literal: true,
    patterns: [...[
      /\|\|\s*true\b/, /passWithNoTests/, /testPathIgnorePatterns/, /--deselect(?![\w-])/, /--ignore(?![\w-])/,
      /skipTests/, /testFailureIgnore/, /ignoreFailures/, /continue-on-error/, /--update-snapshots?(?![\w-])/,
      /\b(?:jest|vitest|playwright|pytest|test)\b.*(?:^|[\s"'])-u(?=$|[\s"'])/,
      // Deselection: by test name, tag, or path, in any harness file.
      /testNamePattern|test-name-pattern/, /\btestIgnore\b/, /\bgrepInvert\b|--grep-invert(?![\w-])/,
      /\bexcludeTags\b/, /\bexcludedGroups\b/, /\bexcludeTestsMatching\b/,
      /\bgo\s+test\b.*\s-skip(?=[\s=]|$)/, /\bcargo\s+test\b.*\s--skip(?=[\s=]|$)/,
      // pytest -m or -k holding not, quoted, bare, or as a list item.
      /(?:^|[\s"'=[,])-[mk]\s*=?\s*(["'])(?:(?!\1).)*?\bnot\b/, /(?:^|[\s"'=[,])-[mk]\s*=?\s*not\b/,
      /["']-[mk]["']\s*,\s*["'][^"']*\bnot\b/,
    ].map((re) => p(re.source)),
    // Keys that only mean deselection in their own files. A conftest.py's
    // collect_ignore is read on added lines only, so a list that has always
    // held setup.py gives nothing on an unrelated edit.
    p(String.raw`(?:^|[\s{,"'])exclude["']?\s*:`, { when: (path) => /^vitest\.(?:config|workspace)\.[^/]+$/.test(baseName(path)) }),
    p(String.raw`\bcollect_ignore(?:_glob)?\b`, { when: (path) => baseName(path) === "conftest.py" }),
    p(String.raw`(?:^|[\s{,"'])(?:ignore|grep|fgrep|invert)["']?\s*:`, { when: (path) => /^\.mocharc(?:\.[^/]+)?$/.test(baseName(path)) }),
    ],
  },
];
const CONFTEST_HOOKS = /_pytest|TestReport|pytest_collection_modifyitems/;

// The first rule a line matches.
function matchRule(path, test, text) {
  let blanked = null;
  for (const rule of RULES) {
    if (!rule.applies(path, test)) continue;
    for (const pattern of rule.patterns) {
      if (pattern.when && !pattern.when(path)) continue;
      const blank = pattern.blank || !rule.literal;
      if (blank && blanked === null) blanked = blankStrings(text);
      if ((blank ? blanked : text).match(pattern.re)) return rule;
    }
  }
  return null;
}

// For each line of one side of a file, the test it belongs to. An annotation
// line that follows a test annotation in the same run (#[test] then #[ignore],
// @Test then @Disabled) belongs to the test that annotation declares.
// Otherwise it is the first test declared at or after the line in its hunk
// (an annotation or decorator comes before its test), else the last one
// declared before it (a statement in a body).
const annotationOnly = (text) => !blankStrings(text).replace(LEADING_ANNOTATIONS, "").trim();
function attachedNames(texts, hunkIds) {
  const own = texts.map((text, i) => nameAt(texts, hunkIds, i));
  const attached = new Array(texts.length).fill(null);
  let near = null;
  for (let i = texts.length - 1; i >= 0; i--) {
    if (i + 1 < texts.length && hunkIds[i + 1] !== hunkIds[i]) near = null;
    if (own[i] !== null) near = own[i];
    attached[i] = near;
  }
  for (let i = 0; i < texts.length; i++) {
    if (own[i] !== null || !annotationOnly(texts[i])) continue;
    for (let k = i - 1; k >= 0 && hunkIds[k] === hunkIds[i] && annotationOnly(texts[k]); k--) {
      if (own[k] !== null) { attached[i] = own[k]; break; }
    }
  }
  near = null;
  for (let i = 0; i < texts.length; i++) {
    if (i > 0 && hunkIds[i - 1] !== hunkIds[i]) near = null;
    if (attached[i] === null) attached[i] = near;
    if (own[i] !== null) near = own[i];
  }
  return attached;
}
const namesTestOnItsLine = (text) => nameAt([text], null, 0) !== null;

// The statement a marker line starts, read on into the following lines of the
// same side and hunk while a bracket stays open and no block has opened, with
// strings blanked and whitespace and trailing commas removed. A retitle or a
// re-wrap keeps the key; a dropped or changed condition does not.
const STATEMENT_LINES = 6;
function statementKey(texts, hunkIds, i) {
  let key = "";
  let depth = 0;
  for (let j = i; j < texts.length && j < i + STATEMENT_LINES; j++) {
    if (j > i && hunkIds[j] !== hunkIds[i]) break;
    const code = blankStrings(texts[j]).replace(/\s+/g, "");
    key += code;
    for (const ch of code) {
      if (ch === "(" || ch === "[") depth++;
      else if (ch === ")" || ch === "]") depth--;
    }
    if (depth <= 0 || code.endsWith("{")) break;
  }
  return key.replace(/,(?=[)\]}])/g, "");
}

// Markers net-added across the range. An added marker line is excused by one
// identical removed line anywhere in the range (a skipped test moved between
// files), or by a removed marker of the same kind and statement in the same
// hunk of the same file (a skipped test retitled or re-wrapped in place). The
// same-hunk excuse is refused when the removed marker belonged to a test
// declared in its hunk and the added one belongs to none in its hunk: the
// skip moved onto a neighbour the change does not touch. Each removed line
// excuses once. A marker line that names no test of its own (@Disabled,
// #[ignore], this.skip(), @pytest.mark.skip(reason="flaky")) is excused across
// hunks only when both lines belong to a test of the same name, so the whole
// test moved, not the marker. A same-hunk excuse is refused when the added
// marker declares a test whose unskipped declaration was removed in the
// range: an existing test newly skipped, not a retitle.
function netMarkers(entries, hunks) {
  const byText = new Map();
  const byShape = new Map();
  const unskipped = new Set();
  const enqueue = (map, key, item) => {
    if (!map.has(key)) map.set(key, { items: [], next: 0 });
    map.get(key).items.push(item);
  };
  for (const [path, file] of hunks) {
    const attached = attachedNames(file.removed, file.removedHunk);
    const test = isTest(path);
    file.removed.forEach((text, i) => {
      const item = { used: false };
      const rule = matchRule(path, test, text);
      const keyed = Boolean(rule && rule.keyed);
      if (!keyed || namesTestOnItsLine(text)) enqueue(byText, normalize(text), item);
      else if (attached[i] !== null) enqueue(byText, normalize(text) + "\0" + attached[i], item);
      if (keyed) {
        item.attached = attached[i];
        enqueue(byShape, path + "\0" + file.removedHunk[i] + "\0" + rule.id + "\0"
          + statementKey(file.removed, file.removedHunk, i), item);
      } else {
        const name = nameAt([text], null, 0);
        if (name !== null) unskipped.add(name);
      }
    });
  }
  const take = (queue, accept = () => true) => {
    if (!queue) return false;
    while (queue.next < queue.items.length && queue.items[queue.next].used) queue.next++;
    for (let k = queue.next; k < queue.items.length; k++) {
      const item = queue.items[k];
      if (item.used || !accept(item)) continue;
      item.used = true;
      return true;
    }
    return false;
  };
  const excusedByText = (c) => {
    if (!c.rule.keyed || namesTestOnItsLine(c.line.text)) return take(byText.get(normalize(c.line.text)));
    return c.attached !== null && take(byText.get(normalize(c.line.text) + "\0" + c.attached));
  };
  const excusedByShape = (c) => {
    if (!c.rule.keyed) return false;
    // A wrapped call carries its title on the next line of the hunk.
    const next = c.file.added[c.index + 1];
    const joined = c.line.text + (next && next.hunk === c.line.hunk ? " " + next.text : "");
    const name = nameAt([joined], null, 0);
    if (name !== null && unskipped.has(name)) return false;
    const key = statementKey(c.file.added.map((row) => row.text), c.file.added.map((row) => row.hunk), c.index);
    return take(byShape.get(c.path + "\0" + c.line.hunk + "\0" + c.rule.id + "\0" + key),
      (item) => item.attached === null || c.attached !== null || name !== null);
  };
  const candidates = [];
  for (const entry of entries) {
    if (entry.status === "D") continue;
    const file = hunks.get(entry.path);
    if (!file) continue;
    const test = isTest(entry.path);
    let attached = null;
    file.added.forEach((line, index) => {
      const rule = matchRule(entry.path, test, line.text);
      if (!rule) return;
      if (attached === null) attached = attachedNames(file.added.map((row) => row.text), file.added.map((row) => row.hunk));
      candidates.push({ path: entry.path, file, index, line, rule, attached: attached[index] });
    });
  }
  return candidates.filter((c) => !excusedByText(c)).filter((c) => !excusedByShape(c));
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

// Test declaration names: it(, test(, xit(, and RSpec it "..." titles, def
// test_, func Test, and the method that follows @Test, #[test], or a .NET
// [Test], [Fact], [Theory], or [TestMethod] attribute, past any other
// annotations on that line or the next few (@DisplayName("..."),
// #[should_panic(...)]).
const DECLARATIONS = [
  /^\s*[xf]?(?:it|test|specify)(?:\.\w+)*\s*\(?\s*(['"`])(.*?)\1/,
  /^\s*(?:async\s+)?def\s+(test\w*)/,
  /^\s*func\s+(Test\w*)\s*\(/,
];
const ONE_ANNOTATION = String.raw`(?:@[\w.]+(?:\s*\([^)]*\))?|#\[[^\]]*\]|\[[^\]]*\])`;
const ANNOTATION = new RegExp(String.raw`^\s*(?:` + ONE_ANNOTATION + String.raw`\s*)*?(?:@(?:Test|ParameterizedTest|RepeatedTest)\b(?:\s*\([^)]*\))?|#\[(?:\w+::)*test\]|\[\s*(?:Test|Fact|Theory|TestMethod)\b[^\]]*\])(.*)$`);
const LEADING_ANNOTATIONS = new RegExp(String.raw`^\s*(?:` + ONE_ANNOTATION + String.raw`\s*)*`);
const METHOD_NAME = /(?:fn\s+)?(\w+)\s*\(/;
const ANNOTATION_LOOKAHEAD = 5;
function annotatedName(rest, texts, hunkIds, i) {
  let text = rest;
  for (let j = i; j <= i + ANNOTATION_LOOKAHEAD; j++) {
    if (j > i) {
      if (j >= texts.length || (hunkIds && hunkIds[j] !== hunkIds[i])) return null;
      text = blankStrings(texts[j]);
    }
    const stripped = text.replace(LEADING_ANNOTATIONS, "");
    if (!stripped.trim()) continue;
    const name = stripped.match(METHOD_NAME);
    return name ? name[1] : null;
  }
  return null;
}
// The test declared starting at line i, or null. hunkIds, when given, keeps
// the look-ahead past an annotation inside its hunk.
function nameAt(texts, hunkIds, i) {
  const text = texts[i];
  const annotated = blankStrings(text).match(ANNOTATION);
  if (annotated) return annotatedName(annotated[1], texts, hunkIds, i);
  for (const form of DECLARATIONS) {
    const match = text.match(form);
    if (match) return match[match.length - 1];
  }
  return null;
}
function declarationNames(texts, hunkIds = null) {
  return texts.map((text, i) => nameAt(texts, hunkIds, i)).filter((name) => name !== null);
}

const countAssertions = (texts) => texts.reduce((sum, text) => sum + assertionCount(text), 0);

// What the rules read from a file's images, kept in place of the text: the
// first line of a conftest.py that reaches into pytest, whether a Rust file
// holds a test module in either image, and the added block-comment openers
// that wrap assertions already in the post-image.
function summarize(entry, images, file) {
  const summary = { rustTests: false, conftestHook: null, wrapped: [] };
  const { pre, post } = images;
  if (post !== null && baseName(entry.path) === "conftest.py") {
    const rows = post.split(/\r?\n/);
    const at = rows.findIndex((row) => CONFTEST_HOOKS.test(row));
    if (at >= 0) summary.conftestHook = { n: at + 1, text: rows[at].trim() };
  }
  if (isRust(entry.path)) summary.rustTests = RUST_TESTS.test(pre || "") || RUST_TESTS.test(post || "");
  if (file && post !== null) summary.wrapped = wrappedOpeners(entry.path, file, post);
  return summary;
}

// An added line that opens a block comment over assertions that were already
// there. A removed opener in the same hunk is an edit to an existing comment.
function wrappedOpeners(path, file, post) {
  const removedOpeners = new Set(file.removedHunk.filter((hunk, i) => opensBlock(path, file.removed[i])));
  const openers = file.added.filter((line) => opensBlock(path, line.text) && !removedOpeners.has(line.hunk));
  if (!openers.length) return [];
  const rows = post.split(/\r?\n/);
  const addedAt = new Set(file.added.map((line) => line.n));
  return openers.filter((line) => {
    let wrapped = 0;
    for (let k = line.n; k < rows.length; k++) {
      const end = rows[k].indexOf("*/");
      if (!addedAt.has(k + 1)) wrapped += assertionCount(end >= 0 ? rows[k].slice(0, end) : rows[k]);
      if (end >= 0) break;
    }
    return wrapped > 0;
  });
}

function evaluate(range, entries, hunks, notes, summaries) {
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

  // Rules 1 and 6 look for test declarations anywhere in the range's added
  // lines: each name maps to the files that declare it.
  const declaredIn = new Map();
  const addedTexts = (path) => (hunks.get(path) || { added: [] }).added.map((line) => line.text);
  for (const [path, file] of hunks) {
    for (const name of declarationNames(file.added.map((line) => line.text), file.added.map((line) => line.hunk))) {
      if (!declaredIn.has(name)) declaredIn.set(name, new Set());
      declaredIn.get(name).add(path);
    }
  }

  // Rule 1: deleted test files, or tests renamed out of the test pattern. A
  // deletion is excused only when its content went elsewhere: every test it
  // declared is declared again in the range, in files whose added lines hold
  // at least as many assertions as it did, or, for a file with no recognized
  // declarations, a same-named test file was added that holds that many.
  const addedTests = entries.filter((e) => (e.status === "A" || e.status === "C" || e.status === "R") && isTest(e.path));
  const deletedSources = entries
    .filter((e) => e.status === "D" && !isTest(e.oldPath) && !isSnapshot(e.oldPath) && SOURCE_FILE.test(baseName(e.oldPath)))
    .map((e) => e.oldPath);
  const rehomed = (path) => {
    const file = hunks.get(path);
    if (!file) return false;
    const names = declarationNames(file.removed, file.removedHunk);
    const needed = countAssertions(file.removed);
    if (names.length) {
      if (!names.every((name) => declaredIn.has(name))) return false;
      const homes = new Set();
      for (const name of names) for (const home of declaredIn.get(name)) homes.add(home);
      return [...homes].reduce((sum, home) => sum + countAssertions(addedTexts(home)), 0) >= needed;
    }
    return addedTests.some((e) => baseName(e.path) === baseName(path) && countAssertions(addedTexts(e.path)) >= needed);
  };
  for (const entry of entries) {
    const gone = entry.status === "D" && isTest(entry.oldPath);
    const out = entry.status === "R" && isTest(entry.oldPath)
      && ((!isTest(entry.path) && !keepsSpecForm(entry.oldPath, entry.path)) || leavesNameForm(entry.oldPath, entry.path));
    if (!gone && !out) continue;
    if (gone && rehomed(entry.oldPath)) continue;
    const message = gone ? "test file deleted" : "test file renamed out of the test pattern to " + entry.path;
    const stem = testStem(baseName(entry.oldPath));
    const source = deletedSources.find((path) => sourceStem(baseName(path)) === stem);
    if (source) finding(warnings.deleted, entry.oldPath, null, message + " with its source " + source, "test-deleted");
    else finding(errors, entry.oldPath, null, message, "test-deleted");
  }

  // Files the diff or the image loader could not cover, once per path. A test
  // file by name is an error, since a marker in it would go unseen; a fixture
  // or harness file is a warning.
  const unscanned = new Set();
  for (const { entry, reason } of notes.unscanned) {
    if (entry.status === "D" || unscanned.has(entry.path)) continue;
    unscanned.add(entry.path);
    const list = isTestByName(entry.path) ? errors : warnings.other;
    finding(list, entry.path, null, "not scanned: " + reason, "not-scanned");
  }

  // Rules 2, 3, 8, and 9: markers, harness flags, todos, and tautologies net-added.
  for (const { path, line, rule } of netMarkers(entries, hunks)) {
    finding(rule.level === "error" ? errors : warnings.other, path, line.n, rule.label + ": " + line.text.trim(), rule.id);
  }

  for (const entry of entries) {
    if (entry.status === "D") continue;
    const summary = summaries.get(entry) || { rustTests: false, conftestHook: null, wrapped: [] };
    // Rule 8: a conftest.py that reaches into pytest, read whole, since a hook
    // body can change without touching the line that names the hook.
    if (summary.conftestHook) {
      finding(warnings.other, entry.path, summary.conftestHook.n,
        "conftest.py reaches into pytest internals: " + summary.conftestHook.text, "harness-weakened");
    }
    const file = hunks.get(entry.path);
    if (!file) continue;
    // A Rust source file whose base or post-image holds an inline test module
    // is a test file here, when its changes could give a finding below.
    if (!isTest(entry.path)) {
      if (!isRust(entry.path)) continue;
      const relevant = file.removed.some((text) => assertionCount(text) > 0 || nameAt([text], null, 0) !== null)
        || file.added.some((line) => opensBlock(entry.path, line.text));
      if (!relevant || !summary.rustTests) continue;
    }

    // Rule 4: an assertion removed and re-added as a comment.
    const removedAssertions = new Set(file.removed.filter((text) => assertionCount(text) > 0).map(assertionKey));
    for (const line of file.added) {
      const match = line.text.match(COMMENTED);
      const key = match ? assertionKey(match[1]) : null;
      if (key && removedAssertions.has(key)) {
        finding(errors, entry.path, line.n, "assertion commented out: " + line.text.trim(), "assertion-commented");
      }
    }
    // Rule 4: an added line that opens a block comment over assertions that
    // were already there (summarize).
    for (const line of summary.wrapped) {
      finding(errors, entry.path, line.n, "assertions wrapped in a block comment: " + line.text.trim(), "assertion-commented");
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
    for (const name of new Set(declarationNames(file.removed, file.removedHunk))) {
      if (!declaredIn.has(name)) {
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
  // The private directory holds the empty hooks directory and, in
  // working-tree mode, the index copy and the object directory. A run killed
  // by a signal skips the finally and can leave it in the system temp dir.
  let dir;
  try { dir = mkdtempSync(join(tmpdir(), "test-integrity-")); } catch (error) {
    return unknown("could not create a private directory: " + error.message, header);
  }
  try {
    try {
      mkdirSync(join(dir, "hooks"));
      pinRepositoryConfig(range.top, join(dir, "hooks"));
      if (!range.committed) {
        const index = prepareIndex(range, dir);
        range.env = index.env;
        range.sparseUnchecked = index.sparseUnchecked;
        range.sparseExcluded = index.sparseExcluded;
        range.sparseInfo = index.sparseInfo;
      }
    } catch (error) {
      return unknown(error instanceof Unknown ? error.message : "could not prepare the scan: " + error.message, header);
    }
    report(opt, range, header);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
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
  const summaries = new Map();
  let hunks;
  try {
    // Which images can be read is known before any diff: a file whose blob
    // is not in the local object store is left out of the diff too, so a
    // partial clone fetches nothing for it and a lost object cannot end the
    // run.
    const loader = { committed: range.committed, top: range.top, run: imageGit(range) };
    const probe = loading(() => probeImages({ ...loader, files: imageFiles(entries) }));
    for (const { entry, encoding } of reencoded(range, targets)) {
      notes.unscanned.push({ entry, reason: "git reads it through working-tree-encoding=" + encoding });
    }
    hunks = fetchHunks(range, targets.filter((entry) => !probe.missing.has(entry)), notes);
    notes.unscanned.push(...probe.notes);
    notes.unscanned.push(...loading(() => readImages({ ...loader, probe }, (entry, images) => {
      summaries.set(entry, summarize(entry, images, hunks.get(entry.path)));
    })));
  } catch (error) {
    if (error instanceof Unknown) return unknown(error.message, header);
    return unknown("git diff failed: " + error.message, header);
  }
  const { errors, warnings } = evaluate(range, entries, hunks, notes, summaries);
  // Past diff.renameLimit git stops pairing renames, so a moved test reads as
  // a deletion plus an addition.
  if (/rename detection was skipped|renameLimit/.test(changes.stderr)) {
    warnings.unshift({ path: "(range)", line: null, rule: "rename-incomplete",
      message: "rename pairing was incomplete (git hit diff.renameLimit); a deleted test may have moved" });
  }
  if (range.sparseUnchecked) {
    warnings.unshift({ path: "(sparse checkout)", line: null, rule: "sparse-unchecked",
      message: range.sparseUnchecked + " skip-worktree test file(s) missing from disk were not checked:"
        + " git could not evaluate the sparse-checkout rules (sparse-checkout check-rules needs git 2.42 or later)" });
  }
  if (range.sparseExcluded) {
    warnings.unshift({ path: "(sparse checkout)", line: null, rule: "sparse-excluded",
      message: range.sparseExcluded + " skip-worktree test file(s) outside the sparse checkout were not checked" });
  }
  // On the base branch, or after the base ref moved to HEAD, committed work
  // is outside the range: only the uncommitted changes were read.
  if (!range.committed && range.mergeBase === range.headSha) {
    warnings.unshift({ path: "(range)", line: null, rule: "no-commits",
      message: "no commits in range: HEAD is at the merge base of " + range.baseRef + ", so only uncommitted changes were checked" });
  }
  if (opt.strict) errors.push(...warnings.splice(0));

  console.log(range.label);
  console.log("info: " + modifiedTests.length + " test file(s) modified");
  if (range.sparseInfo) {
    console.log("info: " + range.sparseInfo + " skip-worktree test file(s) outside the sparse checkout were not checked");
  }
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
