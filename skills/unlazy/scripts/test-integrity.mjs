#!/usr/bin/env node
// test-integrity.mjs : report evidence that tests were weakened in a range.
// Zero dependencies. Node 16+.
//
// A gate, a review package, or finish can pass on a suite that still runs
// green because the failing tests were deleted, skipped, focused away from, or
// had their assertions commented out. This reads both copies of every changed
// test file, and the diff of harness files, and lists that evidence. It
// reports; the user or a reviewer decides. It never runs a test.
//
//   node test-integrity.mjs [--base <ref>] [--head <ref>] [--strict]
//
// exit codes: 0 clean, 1 findings, 2 unknown (usage, git, or empty range).
//
// Usable as a gate:
//   CHECK: node "<skill-dir>/scripts/test-integrity.mjs" --base <base-branch>
//   EXPECT: INTEGRITY CLEAN

import { spawnSync } from "node:child_process";
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, rmSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { parseRaw, probeImages, readImages } from "./lib/images.mjs";
import { blankLine, desyncFloor, scan } from "./lib/scan.mjs";
import { definitions, model } from "./lib/model.mjs";
import { compare } from "./lib/status.mjs";
import { assertionFacts, assertionKeys, inlineSnapshots, liveText } from "./lib/assertions.mjs";
import { conftestHook, harnessLine, harnessScope, isHarness, needsImage } from "./lib/harness.mjs";

const HELP = `usage: test-integrity.mjs [--base <ref>] [--head <ref>] [--strict] [--help]

Report evidence that tests were weakened between a base and the current work,
read from both copies of every changed test file: test files deleted or
renamed out of the test pattern, existing tests newly skipped, gated, expected
to fail, focused, marked todo, or no longer collected (registered under a
guard or after an early return, in a class or under a name the runner skips),
new skip or focus markers, assertions commented out or wrapped in a bare
string, swallowed by a handler, or put in a block that never runs, Python or
Ruby tests shadowed by a later definition (errors); fewer assertions,
removed tests, rows removed from a test's table, a changed skip condition or
condition input, build constraints added to Go test files, test files moved
where runners often skip, snapshot files and inline snapshots changed, harness
lines that hide failures, deselect tests, or narrow which tests run, todo
markers on new tests, and tautological assertions (warnings). Never runs a
test.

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

The check recognizes a named vocabulary of frameworks and forms; a form outside
it is a known gap, not a bug. Lucy's test integrity notes
(docs/notes/2026-12-01-test-integrity-rules.md in the Lucy repository) list
that vocabulary and, under "Vocabulary not yet recognized", the forms it does
not read yet.

A test file is read by name: a basename that follows a test-file naming
convention of any language (*.test.*, *_test.*, *-spec.*, test_*, *Test.*,
*Tests.*, *Spec.*, *.bats, runtests.jl, and the like, in a source language or
a named test format such as .bats, .R, or .jl) and Lucy's own oracles are
errors when deleted or renamed out of the pattern, whatever they hold, unless
their tests moved to another source test file (a .disabled, .bak, or .txt
copy under a test directory is none) or to a source file that holds tests the
check reads (a Rust file with a #[cfg(test)] module), or their source went
with them. A rename out of the pattern is read as a deletion and an addition,
whether or not git pairs it: a Rust test file renamed into a src file's
#[cfg(test)] module is re-homed, tests/a.test.js renamed to tests/a.js is not.
A test-named image, document, page, schema, or data file under a test
directory is a resource, not a test file. A file that is not
test-named and holds no recognized test or assertion (a helper, __init__.py,
a README) is no finding, nor is a runner's support file (conftest.py,
setupTests.ts, test_helper.rb) moved elsewhere. A deleted package's
__init__.py excuses a deleted Python test only when the package keeps no .py
file.

Not checked, so do not assume coverage: hardcoding or special-casing test
inputs, equality overrides, test-environment detection in source,
monkey-patching outside conftest.py, early exits, matcher or tolerance
weakening, retries, mocking the subject under test, coverage and lint
suppressions, CI workflow semantics, submodule contents, skip or only options
that reach a test call indirectly (built by a function, spread, or merged),
a skip key in a Python dict, a PHP array, a C# initializer, or a named
argument (JS, Go, Ruby, and Rust literals are read, as a test call's options
or a top-level key of a row of a table the file iterates, when the file reads
that key: r.skip, c['skip'], c[:skip], a destructured skip, renamed or not
(skip: skipped) where a pattern stands, or the row passed as a test's
options; a key nested in a row's field, a row key no code reads, a skip key
in an expected value, an object in a ternary branch or a default value, and
an argument to the code under test are data; a key read anywhere in the file
counts for every row, so a new unrelated read such as opts.skip makes an
unchanged row's unread skip key a marker), a row key read only in another
file or through a computed index (c[key]), a JS or Ruby table iterated only
through a helper or another file, a test-named file outside the source
extensions and the named test formats (test_cases.json, test-image.png), or
one in a named test format outside a test directory, deleted, markers built at run time or reached through more than one helper level, a
helper in another file or called through an object other than self, this,
cls, $this, or a Go test's receiver, or a fixture in an unchanged
conftest.py, a test-call alias, mark alias, or test wrapper defined in
another file or through another alias, a wrapper whose first parameter is not
the title, a test call reached through a namespace import (v.test.skip after
import * as v) or a destructured require (const { test: check } =
require('vitest')), type arguments written after a space (it <T>(...)), a
helper that destructures the test context a test passes it ({ skip }), skip
conditions whose inputs are imported from another file, tests named at run
time (.each titles built from data, computed names),
tag-based deselection (a test gaining a tag a harness setting already
excludes), a skip carried between two tests retitled together (their bodies
swapped) or onto a table row the same change edits, an existing test whose
body the change edits while it moves under a new conditional gate beside an
empty test left under its title, or whose body moves under a new title
behind a guard (an if, cond && it(...), an early return) beside it,
which tests a changed conftest.py fixture reaches
(a conditional skip in a fixture that is not autouse is a warning,
even when an existing test in another file newly requests the fixture
or one in its file reaches it through another fixture or its name= alias),
a gate (#[cfg], #if, a PHPUnit requirement), an expected failure
(#[should_panic], an expected exception), or a conditional skip or run gate
(skipIf, runIf, pytest's skipif, a guarded t.Skip) on a new test, or in a
test file added whole (a test file moved by a rewrite that git does not pair
as a rename is added whole),
Ginkgo specs or Kotest's other spec styles in a file
that does not import them, a conditional return added to an existing test's
body (if (!db) return; before its assertions), a Rust test declared on the
line that opens its module (mod tests { #[test] fn ...), a gate on a Rust
mod tests; declaration in a file the range leaves alone, a Rust test file
moved into a subdirectory of tests/ (Cargo builds it only when a target
declares it), a test file renamed within the pattern while one of its tests
is retitled (an error or a warning, by whether git pairs the rename),
in-source tests outside Rust (Vitest's if (import.meta.vitest) block: its
file is not scanned, so a test file moved into one is deleted),
a dropped await, an assertion moved into a callback that never runs,
failures swallowed by a helper or decorator rather than in the test's own
body, failures swallowed by a form other than a catch, except, or rescue
handler (contextlib.suppress,
pytest.raises(Exception), runCatching, catch_unwind, a return in finally,
the else of a literal true), an if whose condition is an empty string (falsy
in JS and Python, truthy in Ruby) or compares anything but two whole number
literals (if 1.5 > 2, if MAX < 0), pytest's skip rebound other than by a def
or a from-import of the same name at a function's or the module's top level
(read in binding order), a handler or never-run block left by a deleted test and
taken up by a new test in its file (read as a retitle), marks a test class inherits from a base class, a Python test class defined
again or a test name assigned another value later in its module, runner rules
that drop a test: a private JUnit 5 test method, tests registered after an
await in an async describe, rows of a table read from a name or of a
describe.each table, which tests the collection settings a harness file holds
leave out (pytest's python_classes, Jest's testPathIgnorePatterns; a changed
setting is only a harness warning), assertions made through a custom helper
or a library outside the known shapes, a matcher commented out alone after a
live assertion block (} // .message shouldBe ...: fewer assertions, a
warning), a commented-out statement that ends in a word or a number before a
blank line (it ends its comment group, as prose does), a block comment
around an assertion that holds a blank line, or a commented-out assertion
whose argument is a string over several lines, such as an inline snapshot
(each gives only warnings, which still fail --strict), a one-line C# array
initializer of assertions (new[] { a.Should()..., b.Should()... } keys as one
statement), a Rust module declaration's gate widened to cfg(any(test, ...))
(a skip marker: a predicate is compared, not evaluated), a variable or call
compared with itself (only literals count as tautologies), harness lines a
pattern cannot
read: a command after || other than true, :, or exit 0 (|| echo), a name
filter with no not (pytest -k name, go test -run, mocha --grep), a path
argument that names no test file or test directory (jest src), an item added
below its key's line in a list written over several lines (except a Vite or
Vitest exclude list), include settings in a new harness file, Vitest's
include list, and a test task or plugin configured through a variable or a
parent build file, and gate ledger tampering (.lucy/ is git-ignored;
gate-check's approval binding covers it).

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
    const piece = TERMINAL_CONTROL.test(character) ? escapeCharacter(character) : character;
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
  // Each whitespace character between the words is escaped, and the casing is
  // kept, so a printed path still names the real file.
  return text.replace(/(INTEGRITY)(\s+)(CLEAN|FINDINGS|UNKNOWN)/gi,
    (match, word, space, verdict) => word + Array.from(space, escapeCharacter).join("") + verdict);
}

function escapeCharacter(character) {
  const code = character.codePointAt(0);
  return code <= 0xff ? "\\x" + code.toString(16).padStart(2, "0") : "\\u" + code.toString(16).padStart(4, "0");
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
  // The copy keeps the index's mtime. Git rereads an entry whose file changed
  // in the same second as the index was written (a racily clean entry); a copy
  // stamped now would trust that entry's stat data and miss a same-size edit.
  if (existsSync(real)) {
    copyFileSync(real, env.GIT_INDEX_FILE);
    const { atime, mtime } = statSync(real);
    utimesSync(env.GIT_INDEX_FILE, atime, mtime);
  } else git(top, ["read-tree", "HEAD"], { env });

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
  const sparseExcluded = [];
  const sparseInfo = [];
  if (!sparse.unchecked.length) {
    const shaped = new Map();
    for (const path of sparse.excluded) {
      const dir = path.slice(0, path.lastIndexOf("/") + 1);
      if (!shaped.has(dir)) {
        shaped.set(dir, (entriesByDir.get(dir) || []).every((entry) => entry.skipped && !onDisk(top, entry.path)));
      }
      (shaped.get(dir) ? sparseInfo : sparseExcluded).push(path);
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
// answer, the paths stay flagged and are counted as unchecked. A rules path
// that is not a readable file counts as unanswered before git is asked: git
// for Windows reads a directory there as an empty rule set and exits 0, where
// git elsewhere fails, so trusting its answer would hide the paths.
function sparseExclusions(top, env, missing) {
  const none = { excluded: new Set(), unchecked: [] };
  if (!missing.length || tryGit(top, ["config", "--bool", "core.sparseCheckout"]) !== "true") return none;
  const rules = resolve(top, git(top, ["rev-parse", "--git-path", "info/sparse-checkout"]).trim());
  if (!existsSync(rules)) return none;
  const unanswered = { excluded: new Set(missing), unchecked: missing };
  if (!readableFile(rules)) return unanswered;
  const result = gitRaw(top, ["sparse-checkout", "check-rules", "-z"], { env, input: missing.join("\0") });
  if (result.status !== 0) return unanswered;
  const included = new Set(result.stdout.split("\0"));
  return { excluded: new Set(missing.filter((path) => !included.has(path))), unchecked: [] };
}

function readableFile(path) {
  try {
    if (!statSync(path).isFile()) return false;
    closeSync(openSync(path, "r"));
    return true;
  } catch {
    return false;
  }
}

// The count of skip-worktree paths left unchecked, named by kind, since the
// flags are cleared on harness, snapshot, and .rs paths as well as tests:
// `2 skip-worktree file(s) outside the sparse checkout were not checked (1 test file, 1 harness file)`.
function sparseCount(paths, where) {
  const kinds = new Map();
  for (const path of paths) {
    const kind = isTest(path) ? "test" : isSnapshot(path) ? "snapshot" : isHarness(path) ? "harness" : "Rust";
    kinds.set(kind, (kinds.get(kind) || 0) + 1);
  }
  const parts = ["test", "harness", "snapshot", "Rust"].filter((kind) => kinds.has(kind))
    .map((kind) => kinds.get(kind) + " " + kind + (kinds.get(kind) === 1 ? " file" : " files"));
  return paths.length + " skip-worktree file(s) " + where + " were not checked (" + parts.join(", ") + ")";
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
// file and of every conftest.py, wherever it lives (its fixtures' markers and
// their condition inputs are compared like a test file's), and the post-image
// of a harness file whose keys count only in one block (lib/harness.mjs).
const isConftest = (path) => baseName(path) === "conftest.py";
function imageFiles(entries) {
  const files = [];
  for (const entry of entries) {
    const tested = isTest(entry.path) || isTest(entry.oldPath) || isRust(entry.path) || isRust(entry.oldPath)
      || isConftest(entry.path) || isConftest(entry.oldPath);
    if (tested || needsImage(entry.path)) files.push({ entry, pre: tested, post: true });
  }
  return files;
}

// ------------------------------------------------------------- classification

// Directory names match in any case (SwiftPM's Tests/), and a .NET test
// project directory such as Foo.Tests or Foo.UnitTests counts as one.
const TEST_DIRS = new Set(["test", "tests", "__tests__", "spec"]);
const isTestDir = (dir) => TEST_DIRS.has(dir.toLowerCase()) || /\.(?:unit|integration|functional|acceptance)?tests?$/i.test(dir);
// A test basename ends in a source extension, so foo.test.js.disabled and
// foo_test.go.bak no longer count as tests by name. .cy. is Cypress. The
// extensions include the other source extensions of covered languages: C++'s
// .cxx, .hh, and .hxx, CUDA's .cu and .cuh, Cython's .pyx, and zsh
// (formatter fixes, stage 3). Pester names its files *.Tests.ps1.
const SOURCE_EXT = String.raw`(?:[cm]?[jt]sx?|py|pyx|go|rb|rs|java|kt|kts|groovy|scala|cs|fs|vb|php|swift|dart|exs?|c|cc|cpp|cxx|cuh?|h|hh|hpp|hxx|lua|coffee|vue|svelte|sh|bash|zsh|ps1)`;
const TEST_BASENAME = [
  new RegExp(String.raw`\.(?:test|spec|cy)\.` + SOURCE_EXT + "$"),
  new RegExp(String.raw`[-_]test\.` + SOURCE_EXT + "$"),
  new RegExp(String.raw`-tests\.` + SOURCE_EXT + "$"),
  /^test_[^/]*\.py$/, /_test\.go$/, /(?:Tests?|IT)\.(?:java|kt)$/, /Tests?\.(?:cs|swift)$/, /Test\.php$/, /_spec\.rb$/, /\.Tests\.ps1$/,
];
// Kotest, Spock, and ScalaTest name their files *Spec, and so do production
// classes such as src/RetrySpec.kt: the name counts only under a test directory.
const SPEC_BASENAME = /Spec\.(?:kt|groovy|scala)$/;
const SOURCE_FILE = new RegExp(String.raw`\.` + SOURCE_EXT + "$");
// Support files a runner loads around the tests: conftest.py and setup files
// (jest.setup.js, vitest.setup.ts, setupTests.ts, setup-tests.js,
// test-setup.js, setup.js), RSpec's and Minitest's helpers, and ExUnit's
// test_helper.exs. Moved out of a test directory they stay support files, not
// tests renamed out of the pattern. A test file's own name never matches:
// setup.test.js, account-setup.test.ts, and db_setup_test.js are tests
// (closing fixes, stage 2).
const SUPPORT_FILE = /^(?:conftest\.py|(?:[\w-]+[._-])?[Ss]etup(?:Tests?|[-_]tests|[._-]?(?:[Ee]nv|[Aa]fter[._-]?[Ee]nv|[Ff]iles?))?\.[cm]?[jt]sx?|(?:spec|rails|test)_helper\.rb|test_helper\.exs)$/;
// A basename that follows a test-file naming convention of any language,
// whatever its extension (closing fixes, stage 2): *.test.*, *.spec.*,
// *.cy.*, *_test.*, *-test.*, *_spec.*, *-spec.*, test_*, test-*, test.*,
// *Test.*, *Tests.*, *Spec.*, *IT.*, *.bats, Julia's runtests.jl, and
// Pester's *.Tests.ps1. Rule 1's
// excuses for files that hold nothing it reads never apply to one. A runner's
// support file (above) is not test-named. Nor is a file in any format but
// source (SOURCE_EXT) or a test language outside it (TEST_FORMAT: bats, R,
// Julia, OCaml, Perl, Haskell, Clojure, Erlang, Zig, Nim, Crystal,
// Objective-C): a test-named image, document, page, schema, or data file
// under a test directory is a resource (Spring's application-test.yml is a
// profile, test-image.png a picture; layout fixes, stage 1).
const TEST_NAMED = /[._-](?:tests?|specs?)\.|^(?:tests?|specs?)[._-]|\.cy\.|(?:^|[a-z0-9_])(?:Tests?|Specs?)\.|[a-z0-9]IT\.|\.bats$|^runtests\.|\.Tests\.ps1$/;
const TEST_FORMAT = /\.(?:bats|[Rr]|jl|mli?|pl|pm|t|hs|clj[cs]?|erl|zig|nim|cr|m|mm)$/;
const testNamed = (path) => {
  const base = splitPath(path).base;
  return TEST_NAMED.test(base) && !SUPPORT_FILE.test(base) && (SOURCE_FILE.test(base) || TEST_FORMAT.test(base));
};
const SNAPSHOT_DIRS = new Set(["__snapshots__", "testdata"]);

function splitPath(path) {
  const parts = path.split("/");
  return { dirs: parts.slice(0, -1), base: parts[parts.length - 1] };
}

// Golden and fixture directories hold data a test compares with: their data
// files (anything but source code) are snapshots too, so regenerating them is
// a review warning, not a deleted test.
const DATA_DIRS = new Set(["golden", "goldens", "__golden__", "fixtures", "__fixtures__"]);

// Lucy's own oracles are tests whatever their extension.
const isOracle = (path) => (path.startsWith("evals/") && splitPath(path).dirs.includes("graders")) || path.startsWith("skills/inspect/tests/fixtures/");

function isSnapshot(path) {
  if (isOracle(path)) return false;
  const { dirs, base } = splitPath(path);
  return dirs.some((d) => SNAPSHOT_DIRS.has(d)) || /\.(?:snap|golden)$/.test(base)
    || (dirs.some((d) => DATA_DIRS.has(d.toLowerCase())) && !SOURCE_FILE.test(base));
}

function isTestByName(path) {
  const { dirs, base } = splitPath(path);
  return TEST_BASENAME.some((re) => re.test(base)) || (SPEC_BASENAME.test(base) && dirs.some(isTestDir));
}

function isTest(path) {
  // Lucy's own oracles live outside the usual test globs.
  if (isOracle(path)) return true;
  if (isSnapshot(path)) return false;
  const { dirs } = splitPath(path);
  return dirs.some(isTestDir) || isTestByName(path);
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
    /^(.+)\.(?:test|spec|cy)\.[^.]+$/, /^(.+)\.Tests\.ps1$/, /^(.+)[-_]tests?\.[^.]+$/, /^test_(.+)\.pyx?$/,
    /^(.+?)(?:Tests?|IT)\.(?:java|kt|cs|php|swift)$/, /^(.+?)Spec\.(?:kt|groovy|scala)$/, /^(.+)_spec\.rb$/,
  ];
  for (const form of forms) {
    const match = base.match(form);
    if (match) return match[1].toLowerCase();
  }
  return sourceStem(base);
}
const sourceStem = (base) => base.replace(/\.[^.]*$/, "").toLowerCase();

// Go builds a file named *_GOOS, *_GOARCH, or *_GOOS_GOARCH (before _test.go)
// only for that target. The suffix, or null.
const GOOS = new Set(["aix", "android", "darwin", "dragonfly", "freebsd", "hurd", "illumos", "ios", "js", "linux", "nacl", "netbsd", "openbsd",
  "plan9", "solaris", "wasip1", "windows", "zos"]);
const GOARCH = new Set(["386", "amd64", "amd64p32", "arm", "armbe", "arm64", "arm64be", "loong64", "mips", "mipsle", "mips64", "mips64le",
  "mips64p32", "mips64p32le", "ppc", "ppc64", "ppc64le", "riscv", "riscv64", "s390", "s390x", "sparc", "sparc64", "wasm"]);
function goFileConstraint(path) {
  const parts = baseName(path).replace(/\.go$/, "").replace(/_test$/, "").split("_");
  if (parts.length < 2) return null;
  const last = parts[parts.length - 1];
  if (GOARCH.has(last)) return parts.length >= 3 && GOOS.has(parts[parts.length - 2]) ? parts[parts.length - 2] + "_" + last : last;
  return GOOS.has(last) ? last : null;
}

// Directories test runners commonly leave out of collection: fixture and
// golden data, dependencies, build output, and hidden directories.
const SKIPPED_DIRS = new Set([...DATA_DIRS, "node_modules", "vendor", "build", "dist", "venv"]);
const inSkippedDir = (path) => splitPath(path).dirs.some((dir) => SKIPPED_DIRS.has(dir.toLowerCase()) || (dir.startsWith(".") && dir.length > 1));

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

// -U0 patch text to Map(path -> { added: [{ n, text }], removed: [text] }),
// keyed by the post-image path (the pre-image path for a deletion).
function parsePatch(text, hunks) {
  let section = null;
  let removedLeft = 0;
  let addedLeft = 0;
  let newLine = 0;
  const target = () => {
    const key = section.newPath || section.oldPath;
    if (!hunks.has(key)) hunks.set(key, { added: [], removed: [] });
    return hunks.get(key);
  };
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (section && (removedLeft || addedLeft)) {
      const file = target();
      if (line.startsWith("-") && removedLeft) {
        removedLeft--;
        file.removed.push(line.slice(1));
        continue;
      }
      if (line.startsWith("+") && addedLeft) {
        addedLeft--;
        file.added.push({ n: newLine, text: line.slice(1) });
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
    if (line.startsWith("diff --git ")) { section = { oldPath: null, newPath: null }; continue; }
    if (!section) continue;
    if (line.startsWith("\\")) continue;
    if (line.startsWith("--- ")) { section.oldPath = headerPath(line.slice(4)); continue; }
    if (line.startsWith("+++ ")) { section.newPath = headerPath(line.slice(4)); continue; }
    const hunk = line.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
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

// The marker patterns below serve only the desync floor (see MARKER_RULES). A
// pattern counts at a statement start or after a boundary that is not part of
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

const RUST_TESTS = /#\[\s*(?:cfg\s*\(\s*test\s*\)|(?:\w+::)*test\s*\])/;

// The line-local marker vocabulary. Markers themselves come from whole images
// (lib/model.mjs, compared by lib/status.mjs); these patterns are the floor
// that tells when the tokenizer read marker text as a string or a comment
// (desyncFloor in lib/scan.mjs). Each line is matched with its strings blanked.
const TODO_PATTERNS = [
  p(B + JS + String.raw`\.todo\(`), ...optionPatterns("todo", NOT_FALSE, ENABLED),
  p(String.raw`->\s*todo\s*\(\s*(?:\)|"")`, { blank: true, when: isPhp }),
];
const MARKER_RULES = [
  { applies: (path) => isRust(path), patterns: [RUST_IGNORE] },
  { applies: (path, test) => test && path.endsWith("_test.go"), patterns: [GO_BUILD_IGNORE] },
  { applies: (path, test) => test, patterns: SKIP_PATTERNS },
  { applies: (path, test) => test, patterns: FOCUS_PATTERNS },
  { applies: (path, test) => test, patterns: TODO_PATTERNS },
];

// Whether a line holds marker text by the line-local vocabulary. The floor
// calls this on every line of both images, so the patterns that apply to the
// path are picked once, and a line holding none of the words every pattern
// needs is passed over before its strings are blanked.
const MARKER_WORDS = /skip|only|todo|fixme|fail|pending|disabled|ignore|enabled|focus|x(?:it|test|describe|context|specify)|f(?:it|describe|context)/i;
const markerLine = (path) => {
  const test = isTest(path);
  const patterns = MARKER_RULES.filter((rule) => rule.applies(path, test))
    .flatMap((rule) => rule.patterns).filter((pattern) => !pattern.when || pattern.when(path)).map((pattern) => pattern.re);
  return (text) => {
    if (!patterns.length || !MARKER_WORDS.test(text)) return false;
    const blanked = blankStrings(text);
    return patterns.some((re) => re.test(blanked));
  };
};

// Rule 8: harness lines added, net of the range's removed harness lines. One
// identical removed line anywhere in the range excuses one added line (a line
// moved between files), and each removed line excuses once. Whether a line
// counts is lib/harness.mjs's call, given the file's removed lines and, for a
// config whose keys count only in one block, its post-image's structure.
function netAdded(entries, hunks, summaries) {
  const removed = new Map();
  for (const file of hunks.values()) {
    for (const text of file.removed) removed.set(normalize(text), (removed.get(normalize(text)) || 0) + 1);
  }
  const found = [];
  for (const entry of entries) {
    if (entry.status === "D") continue;
    const file = hunks.get(entry.path);
    if (!file) continue;
    const context = { removed: file.removed, scope: (summaries.get(entry) || EMPTY_SUMMARY).scope, added: entry.status === "A" || entry.status === "C" };
    for (const line of file.added) {
      if (!harnessLine(entry.path, line, context)) continue;
      const key = normalize(line.text);
      if (removed.get(key)) { removed.set(key, removed.get(key) - 1); continue; }
      found.push({ entry, line });
    }
  }
  return found;
}

// ------------------------------------------------------------- image summaries

const count = (map, key, by = 1) => map.set(key, (map.get(key) || 0) + by);
const EMPTY = Object.freeze([]);

// The model's swallowing handlers and never-run blocks (lib/model.mjs
// blocks) that hold a live assertion: { kind, line, text, key, count }, key
// being the test's name and the kind, count the assertions on the lines the
// block covers. The block's own line is left out of the key, so editing an
// existing handler's line is no new block.
function blockFacts(scanned, result) {
  const out = [];
  if (!result.blocks.length) return out;
  // Assertions up to each line, counted once, so nested blocks cost no more.
  const upTo = new Int32Array(scanned.lines.length + 1);
  scanned.lines.forEach((line, k) => { upTo[k + 1] = upTo[k] + (line.code ? assertionKeys(liveText(line.code), scanned.language).length : 0); });
  const keysIn = (line, from, to) => {
    const code = scanned.lines[line - 1].code || "";
    return assertionKeys(liveText(code.slice(from, to)), scanned.language).length;
  };
  for (const block of result.blocks) {
    // A never-run block in a brace language counts its first and last lines
    // only from its if to the end of its body: an else after the body runs.
    const count = block.fromCol === undefined ? upTo[block.to] - upTo[block.from - 1]
      : block.from === block.to ? keysIn(block.from, block.fromCol, block.toCol)
        : keysIn(block.from, block.fromCol) + upTo[block.to - 1] - upTo[block.from] + keysIn(block.to, 0, block.toCol);
    if (!count) continue;
    const key = (result.decls[block.owner].name || "?") + "\0" + block.kind;
    out.push({ kind: block.kind, line: block.line, text: block.text, key, count });
  }
  return out;
}

// What the rules read from a file's images, kept in place of the text: the
// first line of a conftest.py that reaches into pytest, whether a Rust file
// holds a test module in either image, and, for each image of a test or Rust
// file, its declaration and marker model (lib/model.mjs), its assertion facts,
// its test definitions per scope, and its swallowing and never-run blocks;
// plus the lines the desync floor reports. An image whose scan ends inside a
// multi-line string or comment is not scanned (note), and neither side of its
// file is modeled.

const EMPTY_SUMMARY = Object.freeze({ rustTests: false, conftestHook: null, scope: null, models: null, facts: null, defs: null, blocks: null,
  inline: null, hidden: [], refs: [], imports: [], rustMods: null });
function summarize(entry, images, { committed, note }) {
  const summary = { ...EMPTY_SUMMARY, hidden: [] };
  const { pre, post } = images;
  if (!images.preFailed && !images.postFailed) {
    const sides = [
      ["pre", entry.oldPath, pre, "base version"],
      ["post", entry.path, post, committed ? "head version" : "working-tree file"],
    ];
    const scans = {};
    let open = null;
    for (const [side, path, text, label] of sides) {
      scans[side] = text !== null && (isTest(path) || isRust(path) || isConftest(path)) ? scan(text, path) : null;
      if (!open && scans[side] && scans[side].open) {
        open = "its " + label + " ends inside a " + scans[side].open.construct + " opened on line " + scans[side].open.line;
      }
    }
    if (open) note(open);
    else if (scans.pre || scans.post) {
      const models = {
        pre: scans.pre ? model(scans.pre, entry.oldPath) : null,
        post: scans.post ? model(scans.post, entry.path) : null,
      };
      summary.models = models;
      summary.facts = { pre: scans.pre ? assertionFacts(scans.pre) : null, post: scans.post ? assertionFacts(scans.post) : null };
      summary.defs = {
        pre: scans.pre ? definitions(scans.pre, models.pre) : null,
        post: scans.post ? definitions(scans.post, models.post) : null,
      };
      summary.blocks = { pre: scans.pre ? blockFacts(scans.pre, models.pre) : [], post: scans.post ? blockFacts(scans.post, models.post) : [] };
      summary.inline = { pre: scans.pre ? inlineSnapshots(scans.pre) : [], post: scans.post ? inlineSnapshots(scans.post) : [] };
      if (isRust(entry.path)) summary.rustMods = { pre: scans.pre ? rustModules(scans.pre) : [], post: scans.post ? rustModules(scans.post) : [] };
      if (scans.post) summary.hidden = desyncFloor(scans.pre, scans.post, markerLine(entry.path));
      if (entry.status === "D" && scans.pre) {
        summary.refs = pathStrings(scans.pre);
        if (isPython(entry.oldPath)) summary.imports = pythonImports(scans.pre);
      }
    }
  }
  if (post !== null && baseName(entry.path) === "conftest.py") summary.conftestHook = conftestHook(post);
  if (post !== null && needsImage(entry.path)) summary.scope = harnessScope(entry.path, post);
  if (isRust(entry.path)) summary.rustTests = RUST_TESTS.test(pre || "") || RUST_TESTS.test(post || "");
  return summary;
}

// A Rust file's file-module declarations (`mod name;`) with the cfg gates
// before them (layout R12-1): each is { name, gates: [{ cfg, line, text }] },
// cfg being the squeezed predicate (`test`, `all(test,feature="")`, strings
// blanked), line the 1-based line of its attribute, and text that line.
const RUST_MOD = /(?<![\w$])(?:pub(?:\s*\([^()]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;/g;
function rustModules(scanned) {
  const starts = [];
  let offset = 0;
  for (const line of scanned.lines) { starts.push(offset); offset += (line.code || "").length + 1; }
  const text = scanned.lines.map((line) => line.code || "").join("\n");
  const lineOf = (at) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= at) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
  const out = [];
  for (const m of text.matchAll(RUST_MOD)) {
    const gates = [];
    // The attributes before it, read back by bracket depth.
    let i = m.index;
    for (let n = 0; n < 50; n++) {
      let j = i - 1;
      while (j >= 0 && /\s/.test(text[j])) j--;
      if (text[j] !== "]") break;
      let depth = 0;
      let k = j;
      for (; k >= 0 && j - k < 2000; k--) {
        if (text[k] === "]") depth++;
        else if (text[k] === "[" && --depth === 0) break;
      }
      if (k < 1 || text[k] !== "[" || text[k - 1] !== "#") break;
      const cfg = /^cfg\((.*)\)$/s.exec(text.slice(k + 1, j).replace(/\s+/g, ""));
      if (cfg) gates.unshift({ cfg: cfg[1], line: lineOf(k - 1), text: (scanned.raw[lineOf(k - 1) - 1] || "").trim() });
      i = k - 1;
    }
    out.push({ name: m[1], gates });
  }
  return out;
}
// A gate other than cfg(test) on a file module compiles it only where its
// predicate holds. any() and FALSE never hold, which the model reports as an
// unconditional skip already.
const offGate = (gate) => gate.cfg !== "test" && gate.cfg !== "any()" && gate.cfg !== "FALSE";
// A declaration of a test module: a gate reads `test`, or the module is
// named like one.
const testModule = (decl) => /^tests?$|_tests?$/.test(decl.name) || decl.gates.some((gate) => /(?<![\w$])test(?![\w$])/.test(gate.cfg));
// The predicate a declaration's gates hold together: stacked cfg attributes
// and all(...) flattened into one sorted conjunction, so a reordered or
// merged predicate reads as the same one (hunt V13H-4).
function conjunction(gates) {
  const terms = new Set();
  const add = (cfg) => {
    const all = /^all\((.*)\)$/s.exec(cfg);
    if (!all) { terms.add(cfg); return; }
    const inner = all[1];
    let depth = 0;
    let from = 0;
    for (let i = 0; i <= inner.length; i++) {
      const c = inner[i];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (i === inner.length || (c === "," && depth === 0)) {
        if (i > from) add(inner.slice(from, i));
        from = i + 1;
      }
    }
  };
  for (const gate of gates) add(gate.cfg);
  return [...terms].sort().join(",");
}
// The gates a Rust file's head image adds to its test modules' declarations
// (layout R12-1): a gate other than cfg(test) on `mod name;` whose predicate
// no base declaration of that name held, the way the same gate on an inline
// `mod tests { }` is a skip marker, or, when a base declaration was already
// gated so, a changed skip condition (a warning, changed). A declaration new
// in the range adds none; rule 1 reads its gate (gatedHome). Each is
// { line, text, changed }.
function rustGatesAdded(summary) {
  const mods = summary.rustMods;
  if (!mods) return [];
  const out = [];
  const byName = new Map();
  for (const decl of mods.pre) {
    if (!byName.has(decl.name)) byName.set(decl.name, []);
    byName.get(decl.name).push(decl);
  }
  for (const decl of mods.post) {
    const before = byName.get(decl.name) || [];
    if (!before.length || !(testModule(decl) || before.some(testModule))) continue;
    const off = decl.gates.filter(offGate);
    const now = conjunction(decl.gates);
    if (!off.length || before.some((other) => conjunction(other.gates) === now)) continue;
    const had = new Set(before.flatMap((other) => other.gates.map((gate) => gate.cfg)));
    if (before.some((other) => other.gates.some(offGate))) {
      const gate = off.find((g) => !had.has(g.cfg)) || off[0];
      out.push({ line: gate.line, text: gate.text, changed: true });
    } else {
      for (const gate of off) out.push({ line: gate.line, text: gate.text, changed: false });
    }
  }
  return out;
}

// The strings of a deleted test file that name a path: an import specifier
// or a file the test runs, so a deletion can be told to go with its source.
const PATH_STRING = /^[\w@.~+-]*\/[\w@.~+/-]*$|^[\w@.~+-]+\.\w+$/;
function pathStrings(scanned) {
  const out = new Set();
  for (const line of scanned.lines) {
    for (const value of line.strings) if (value.length <= 300 && PATH_STRING.test(value)) out.add(value);
  }
  return [...out];
}

// The range's deleted source files, indexed once so that each deleted test
// looks its source up in constant time (final fixes, stage 2: a range that
// deletes thousands of tests and sources stays linear). Each map holds a
// key's first source in list order, by its position, so a lookup answers
// what a scan of the list in order would.
const stripExt = (path) => path.replace(/\.[^./]+$/, "");
const goSource = (path) => path.endsWith(".go") && !path.endsWith("_test.go");
function sourceIndex(deletedSources) {
  const first = (map, key, k) => { if (!map.has(key)) map.set(key, k); };
  // Every key the path ends with at a slash, the whole path included.
  const suffixes = (map, path, k) => {
    first(map, path, k);
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) first(map, path.slice(i + 1), k);
  };
  const index = { list: deletedSources, stem: new Map(), exact: new Map(), noExt: new Map(), ends: new Map(),
    pyStem: new Map(), pyStemEnds: new Map(), pyDir: new Map(), pyDirEnds: new Map(), goDir: new Map() };
  deletedSources.forEach((path, k) => {
    first(index.stem, sourceStem(baseName(path)), k);
    first(index.exact, path, k);
    first(index.noExt, stripExt(path), k);
    suffixes(index.ends, path, k);
    if (path.endsWith(".py")) {
      first(index.pyStem, path.slice(0, -3), k);
      suffixes(index.pyStemEnds, path.slice(0, -3), k);
      first(index.pyDir, dirOf(path), k);
      suffixes(index.pyDirEnds, dirOf(path), k);
    }
    if (goSource(path)) first(index.goDir, dirOf(path), k);
  });
  return index;
}
// The first source among maps' answers for keys, or null.
function firstOf(index, pairs) {
  let best = Infinity;
  for (const [map, key] of pairs) { const k = map.get(key); if (k !== undefined && k < best) best = k; }
  return best === Infinity ? null : index.list[best];
}

// The deleted source a deleted test file references, or null: a relative
// specifier resolved from the test's directory (with or without its
// extension, or naming its directory's index), or a path with a directory
// that a deleted source ends with.
function referencedSource(testPath, refs, sources) {
  for (const ref of refs) {
    let found;
    if (/^\.\.?\//.test(ref)) {
      const parts = splitPath(testPath).dirs.slice();
      for (const part of ref.split("/")) {
        if (part === "..") parts.pop();
        else if (part !== "." && part !== "") parts.push(part);
      }
      const resolved = parts.join("/");
      found = firstOf(sources, [[sources.exact, resolved], [sources.noExt, resolved], [sources.noExt, resolved + "/index"]]);
    } else if (!ref.includes("/")) continue;
    else found = firstOf(sources, [[sources.ends, ref]]);
    if (found) return found;
  }
  return null;
}

// The modules a deleted Python test imports: { module, names }, module as
// written (`app.legacy.csv_reader`, `.helpers`), names the ones a `from`
// import takes, a parenthesized list over several lines included.
function pythonImports(scanned) {
  const out = [];
  const rows = scanned.lines;
  for (let k = 0; k < rows.length; k++) {
    const code = rows[k].code || "";
    const from = /^\s*from\s+(\.*[\w.]*)\s+import\s+(.*)$/.exec(code);
    if (from) {
      // The list's lines are collected and joined once, and only each new
      // line is searched for the closing parenthesis, so a long list stays
      // linear.
      const parts = [from[2]];
      let closed = !from[2].includes("(") || from[2].includes(")");
      while (!closed && k + 1 < rows.length) {
        parts.push(rows[++k].code || "");
        closed = parts[parts.length - 1].includes(")");
      }
      const list = parts.join(" ").replace(/[()\\]/g, " ").split(",").map((part) => part.trim().split(/\s+as\s+/)[0].trim()).filter((name) => /^\w+$/.test(name));
      out.push({ module: from[1], names: list });
      continue;
    }
    const plain = /^\s*import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)\s*$/.exec(code);
    if (plain) for (const part of plain[1].split(",")) out.push({ module: part.trim().split(/\s+/)[0], names: [] });
  }
  return out;
}

const dirOf = (path) => splitPath(path).dirs.join("/");

// The deleted source a deleted Python test imports, or null: the module as a
// file (`a/b/c.py`), as a package (`a/b/c/__init__.py`, only when the
// package keeps no .py file), a module a `from` import takes by name, or a
// package directory left with no .py file, matched at the end of a deleted
// path so a `src/` layout counts. A relative import resolves from the test's
// directory and must match whole. remaining(dir, true) tells whether a .py
// file is left under a directory on the head side.
function pythonSource(testPath, imports, sources, remaining) {
  if (!sources.pyStem.size) return null;
  for (const { module, names } of imports) {
    const dots = /^\.*/.exec(module)[0].length;
    const rest = module.slice(dots).replace(/\./g, "/");
    let base = rest;
    if (dots) {
      const parts = splitPath(testPath).dirs.slice();
      for (let d = 1; d < dots; d++) parts.pop();
      base = [...parts, ...(rest ? [rest] : [])].join("/");
    }
    // A relative import matches a path whole, an absolute one its end.
    const stems = dots ? sources.pyStem : sources.pyStemEnds;
    const candidates = [base, ...names.map((name) => (base ? base + "/" : "") + name)].filter(Boolean);
    for (const cand of candidates) {
      const found = firstOf(sources, [[stems, cand]]);
      if (found) return found;
      // A package's __init__.py excuses only when the package keeps no .py
      // file: without it the modules still import as a namespace package.
      const init = firstOf(sources, [[stems, cand + "/__init__"]]);
      if (init && !remaining(dirOf(init), true)) return init;
    }
    if (!base) continue;
    const inPackage = firstOf(sources, [[dots ? sources.pyDir : sources.pyDirEnds, base]]);
    if (inPackage && !remaining(dirOf(inPackage), true)) return inPackage;
  }
  return null;
}

// The deleted source of a deleted Go test file whose package directory lost
// every non-test .go file in the range, or null.
function goPackageSource(testPath, sources, remaining) {
  if (!testPath.endsWith("_test.go")) return null;
  const dir = dirOf(testPath);
  const found = firstOf(sources, [[sources.goDir, dir]]);
  return found && !remaining(dir, false, goSource) ? found : null;
}

// Rule 4: per assertion key, min(rise in comment occurrences, fall in live
// occurrences) commented-out assertions. The comment lines the base did not
// hold are blamed first. Lines in one block comment over several lines are
// reported once, at its opener; a line comment or a one-line block per line.
function commentedOut(pre, post) {
  if (!pre) return [];
  const before = new Map();
  // Per key, the base lines holding it, by text: a map of maps, so a long
  // line holding many keys is hashed once, not once per key (layout V12-3).
  const beforeLines = new Map();
  const linesOf = (key) => beforeLines.get(key) || beforeLines.set(key, new Map()).get(key);
  for (const item of pre.commented) { count(before, item.key); count(linesOf(item.key), item.text); }
  const byKey = new Map();
  for (const item of post.commented) {
    if (!byKey.has(item.key)) byKey.set(item.key, []);
    byKey.get(item.key).push(item);
  }
  // Live expect() assertions gained per subject: a comment that quotes an
  // assertion replaced by another on the same subject (`// was
  // expect(x).toBe(2)` above expect(x).toStrictEqual(2)) explains a matcher
  // change, which is not checked, so it is not counted as commented out.
  const replaced = new Map();
  for (const [key, n] of post.live) {
    const subject = expectSubject(key);
    if (subject && n > (pre.live.get(key) || 0)) count(replaced, subject, n - (pre.live.get(key) || 0));
  }
  const picked = [];
  for (const [key, list] of byKey) {
    const rise = list.length - (before.get(key) || 0);
    const fall = (pre.live.get(key) || 0) - (post.live.get(key) || 0);
    let n = Math.min(rise, fall);
    const subject = expectSubject(key);
    if (n > 0 && subject && replaced.get(subject)) {
      const used = Math.min(n, replaced.get(subject));
      count(replaced, subject, -used);
      n -= used;
    }
    if (n <= 0) continue;
    const fresh = [];
    const old = [];
    const held = linesOf(key);
    for (const item of list) {
      if (held.get(item.text)) { count(held, item.text, -1); old.push(item); } else fresh.push(item);
    }
    picked.push(...fresh.concat(old).slice(0, n));
  }
  const out = new Map();
  for (const item of picked.sort((a, b) => a.n - b.n)) {
    const id = item.opener ? "block " + item.opener : "line " + item.n;
    if (out.has(id)) continue;
    out.set(id, item.string ? { n: item.opener, message: "assertions wrapped in a string: " + item.openerText }
      : item.opener ? { n: item.opener, message: "assertions wrapped in a block comment: " + item.openerText }
      : { n: item.n, message: "assertion commented out: " + item.text });
  }
  return [...out.values()].sort((a, b) => a.n - b.n);
}

// The subject of an assertion key `expect(<subject>)...`: the expect call
// itself, or null for any other shape.
function expectSubject(key) {
  if (!key.startsWith("expect(")) return null;
  let depth = 0;
  for (let i = "expect".length; i < key.length; i++) {
    const c = key[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if ((c === ")" || c === "]" || c === "}") && --depth === 0) return i + 1 < key.length ? key.slice(0, i + 1) : null;
  }
  return null;
}

// Rule 5: the multiset difference of live assertion keys. A Rust
// debug_assert gained counts only against one lost: a release build drops
// it, so an assert swapped for its debug form still reads as fewer. The
// opener of a block or arguments that hold assertions of their own
// (assertSoftly(user) {, Assert.Multiple(() => a.Should()...)), or of a call
// that only gathers assertions, counts for nothing: the assertions inside
// count (replay V12R-2, round 4).
const DEBUG_KEY = /^debug_assert/;
function assertionChange(pre, post) {
  let removed = 0;
  let added = 0;
  let debugRemoved = 0;
  let debugAdded = 0;
  const counted = (facts, key) => (facts.live.get(key) || 0) - (facts.openers.get(key) || 0);
  for (const key of pre.live.keys()) {
    const lost = Math.max(0, counted(pre, key) - counted(post, key));
    removed += lost;
    if (DEBUG_KEY.test(key)) debugRemoved += lost;
  }
  for (const key of post.live.keys()) {
    const gained = Math.max(0, counted(post, key) - counted(pre, key));
    if (DEBUG_KEY.test(key)) debugAdded += gained;
    else added += gained;
  }
  return { removed, added: added + Math.min(debugAdded, debugRemoved) };
}

// Rule 9: tautological lines a test file's post-image holds beyond its base,
// net of those other files in the range lost (a line moved between files).
function tautologiesAdded(entries, summaries) {
  const lost = new Map();
  const gained = [];
  for (const entry of entries) {
    const facts = (summaries.get(entry) || EMPTY_SUMMARY).facts;
    if (!facts) continue;
    const before = new Map();
    const after = new Map();
    if (facts.pre && isTest(entry.oldPath)) for (const item of facts.pre.tautologies) count(before, item.key);
    const tested = entry.status !== "D" && facts.post && isTest(entry.path);
    if (tested) for (const item of facts.post.tautologies) count(after, item.key);
    for (const [key, n] of before) if (n > (after.get(key) || 0)) count(lost, key, n - (after.get(key) || 0));
    if (!tested) continue;
    const held = new Map(before);
    for (const item of facts.post.tautologies) {
      if (held.get(item.key)) count(held, item.key, -1);
      else gained.push({ entry, item });
    }
  }
  return gained.filter(({ item }) => {
    if (!lost.get(item.key)) return true;
    count(lost, item.key, -1);
    return false;
  });
}

// Assertions newly kept from failing their test: in a handler that catches
// assertion failures and swallows them, or in an if block that never runs.
// The range's base copies pay by key (the test's name and the kind), one
// assertion each, so a test moved with its handler, or a handler's line
// edited, gives nothing. What is left is paid by the base blocks of the same
// kind in the same file whose test's name the head copy no longer holds: a
// retitled test keeps its handler (final fixes, stage 2), but only when the
// block's own test is new in the file: an existing test that takes one up
// gained it (closing fixes, stage 1). A .rs file holding a test module counts
// as a test file here too.
function blocksAdded(entries, summaries) {
  const holdsTests = (entry, path) => isTest(path) || (isRust(path) && (summaries.get(entry) || EMPTY_SUMMARY).rustTests);
  const before = new Map();
  for (const entry of entries) {
    const blocks = (summaries.get(entry) || EMPTY_SUMMARY).blocks;
    if (blocks && holdsTests(entry, entry.oldPath)) for (const block of blocks.pre) count(before, block.key, block.count);
  }
  const unpaid = [];
  for (const entry of entries) {
    const blocks = (summaries.get(entry) || EMPTY_SUMMARY).blocks;
    if (entry.status === "D" || !blocks || !holdsTests(entry, entry.path)) continue;
    for (const block of blocks.post) {
      const paid = Math.min(before.get(block.key) || 0, block.count);
      count(before, block.key, -paid);
      if (paid < block.count) unpaid.push({ entry, block, owed: block.count - paid });
    }
  }
  const found = [];
  const retitled = new Map(); // entry -> { byKind: kind -> { keys, at }, existing }
  for (const item of unpaid) {
    const { entry, block } = item;
    if (!retitled.has(entry)) {
      const summary = summaries.get(entry);
      const post = summary.models && summary.models.post;
      const pre = summary.models && summary.models.pre;
      const names = new Set(post ? post.decls.map((decl) => decl.name) : []);
      const existing = new Set(pre ? pre.decls.filter((decl) => decl.kind === "test").map((decl) => decl.name) : []);
      const byKind = new Map();
      for (const old of holdsTests(entry, entry.oldPath) ? summary.blocks.pre : []) {
        if (names.has(old.key.slice(0, old.key.lastIndexOf("\0")))) continue;
        if (!byKind.has(old.kind)) byKind.set(old.kind, { keys: [], at: 0 });
        byKind.get(old.kind).keys.push(old.key);
      }
      retitled.set(entry, { byKind, existing });
    }
    const { byKind, existing } = retitled.get(entry);
    const pool = existing.has(block.key.slice(0, block.key.lastIndexOf("\0"))) ? null : byKind.get(block.kind);
    let owed = item.owed;
    while (pool && owed > 0 && pool.at < pool.keys.length) {
      const key = pool.keys[pool.at];
      const used = Math.min(before.get(key) || 0, owed);
      count(before, key, -used);
      owed -= used;
      if (!before.get(key)) pool.at++;
    }
    if (owed > 0) found.push({ entry, block });
  }
  return found;
}

// The inline snapshots of a post-image whose value the pre-image does not
// hold, paired with as many pre-image values the post-image no longer holds:
// a snapshot only added or only removed is a new or a deleted test's.
function inlineChanged({ pre, post }) {
  const left = new Map();
  for (const item of pre) count(left, item.body);
  const fresh = [];
  for (const item of post) {
    if (left.get(item.body)) count(left, item.body, -1);
    else fresh.push(item);
  }
  let gone = 0;
  for (const n of left.values()) gone += n;
  return fresh.slice(0, gone);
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
  // Inline snapshots whose expected value changed in a kept test file: as
  // many as both copies' differences hold, at the new values' lines.
  for (const entry of entries) {
    const summary = summaries.get(entry);
    if (entry.status === "D" || !summary || !summary.inline) continue;
    for (const item of inlineChanged(summary.inline)) {
      finding(warnings.snapshotModified, entry.path, item.n, "inline snapshot modified", "snapshot-modified");
    }
  }

  // The status engine (lib/status.mjs) over every modeled file: the marker
  // findings, and which tests match across the range, for rules 1 and 6.
  const records = [];
  const recordOf = new Map();
  for (const entry of entries) {
    const summary = summaries.get(entry);
    if (!summary || !summary.models) continue;
    recordOf.set(entry, records.length);
    records.push({ entry, path: entry.path, oldPath: entry.oldPath, ...summary.models });
  }
  const compared = compare(records);
  // Rule 1 reads source files: a README, a tsconfig, or a YAML resource
  // under a test directory is never a test file here. A test-named file
  // (whatever its extension) and Lucy's oracles always are, and the excuses
  // for files that hold nothing (a non-source file, no recognized test or
  // assertion, a runner's support file) never apply to them.
  const excusable = (entry) => !isOracle(entry.oldPath) && !testNamed(entry.oldPath);
  const testLike = (entry) => isTest(entry.oldPath) && (SOURCE_FILE.test(baseName(entry.oldPath)) || !excusable(entry));
  // A test file renamed out of the test pattern. A conftest.py or a runner's
  // setup file moved elsewhere is a support file, never a test renamed out.
  const renamedOut = (entry) => entry.status === "R" && testLike(entry) && !(excusable(entry) && SUPPORT_FILE.test(baseName(entry.oldPath)))
    && ((!isTest(entry.path) && !keepsSpecForm(entry.oldPath, entry.path)) || leavesNameForm(entry.oldPath, entry.path));
  // Only a source test file (or a test language's file, or an oracle) can be
  // a deleted test file's home in rule 1: a copy in a .disabled, .bak, or
  // .txt file under a test directory runs nothing (formatter fixes, stage 2).
  // A source file outside the test pattern that holds live tests the checker
  // reads, a Rust file with a #[cfg(test)] module, is a source test file too
  // (hunt F4). A file renamed out of the pattern is a home only by what it
  // holds, never by its directory: tests/a.test.js renamed to tests/a.js
  // leaves the runner's glob, tests/util.rs renamed into src/util.rs's test
  // module does not (hunt R5).
  const holdsLiveTests = (entry) => {
    const models = (summaries.get(entry) || EMPTY_SUMMARY).models;
    return Boolean(models && models.post && models.post.decls.some((decl) => decl.kind === "test"));
  };
  // Whether a Rust file is declared, by the declaring files the range
  // touches, only behind a gate other than cfg(test) (`#[cfg(all(test,
  // feature = "slow"))] mod tests;`), so default `cargo test` never builds
  // its tests (layout R12-1). A declaring file the range leaves alone is not
  // read.
  const touched = new Map(entries.filter((e) => e.status !== "D").map((e) => [e.path, e]));
  const gatedHome = (path) => {
    const file = baseName(path).replace(/\.rs$/, "");
    if (file === "lib" || file === "main") return false;
    const dir = dirOf(path);
    const name = file === "mod" ? baseName(dir) : file;
    const parent = file === "mod" ? dirOf(dir) : dir;
    const join = (d, f) => (d ? d + "/" + f : f);
    const declaring = [join(parent, "lib.rs"), join(parent, "main.rs"), join(parent, "mod.rs")];
    if (parent) declaring.push(join(dirOf(parent), baseName(parent) + ".rs"));
    const decls = [];
    for (const p of declaring) {
      const e = touched.get(p);
      const mods = e && (summaries.get(e) || EMPTY_SUMMARY).rustMods;
      if (mods) decls.push(...mods.post.filter((decl) => decl.name === name));
    }
    return decls.length > 0 && decls.every((decl) => decl.gates.some((gate) => gate.cfg !== "test"));
  };
  const canHold = (entry) => {
    const path = entry.path;
    if (isOracle(path)) return true;
    if (!SOURCE_FILE.test(baseName(path)) && !TEST_FORMAT.test(baseName(path))) return false;
    if (isRust(path) && gatedHome(path)) return false;
    return (isTest(path) && !renamedOut(entry)) || (isRust(path) && holdsLiveTests(entry));
  };
  const partner = new Map();
  for (const { pre, post } of compared.matched) if (canHold(records[post.file].entry)) partner.set(pre.file + ":" + pre.test, post.file);
  const factsOf = (entry) => (summaries.get(entry) || EMPTY_SUMMARY).facts;
  // What a home gained: its live assertions less its base image's, or all of
  // them when its base image was a test file renamed out of the pattern into
  // it, which rule 1 reads as a deletion and an addition (hunt R5). Rust's
  // debug_assert macros are counted apart (debug), since one gained answers
  // only one the deleted file held, as in rule 5 (hunt V12H-5).
  const plain = (facts) => facts.total - facts.debug;
  const rise = (f, debug = false) => {
    const entry = records[f].entry;
    const facts = factsOf(entry);
    if (!facts || !facts.post) return 0;
    const of = debug ? (side) => side.debug : plain;
    return of(facts.post) - (facts.pre && !renamedOut(entry) ? of(facts.pre) : 0);
  };
  // Whether the budgets cover a deleted file's assertions: its plain ones
  // from the plain budgets, its debug ones from either.
  const affords = (plainKeys, debugKeys, facts) => {
    let have = 0;
    for (const [key, initial] of plainKeys) have += left(key, initial);
    if (have < plain(facts)) return false;
    for (const [key, initial] of debugKeys) have += left(key, initial);
    return have >= facts.total;
  };
  const spendOn = (plainKeys, debugKeys, facts) => {
    spend(plainKeys, plain(facts));
    spend([...debugKeys, ...plainKeys], facts.debug);
  };

  // Rule 1: deleted test files, or tests renamed out of the test pattern. A
  // deletion is excused only when its content went elsewhere: every named
  // test of its base image matched a test in the range (or, when a name sits
  // in several files on both sides so the matching cannot pair it, has new
  // tests of that name), in files whose live assertion count rose by at least
  // as many as it held; or, for a file with no named tests, a same-named test
  // file was added that holds that many. What a home gives is spent: each new
  // test of a name answers one unpaired test, and each assertion a home gained
  // answers one deleted assertion, so one home cannot excuse two deletions.
  const freshIn = new Map();
  const freshLeft = new Map();
  for (const { file, test } of compared.fresh) {
    if (!canHold(records[file].entry)) continue;
    const name = records[file].post.decls[test].name;
    if (!freshIn.has(name)) freshIn.set(name, new Set());
    freshIn.get(name).add(file);
    count(freshLeft, name);
  }
  const budget = new Map();
  const left = (key, initial) => (budget.has(key) ? budget.get(key) : Math.max(0, initial()));
  const spend = (keys, needed) => {
    let owed = needed;
    for (const [key, initial] of keys) {
      const have = left(key, initial);
      const used = Math.min(have, owed);
      budget.set(key, have - used);
      owed -= used;
    }
  };
  // Added test files by basename, and the deleted sources indexed, so each
  // deletion looks up its home or source without scanning the range.
  const addedTests = new Map();
  for (const e of entries) {
    if ((e.status !== "A" && e.status !== "R") || !canHold(e)) continue;
    if (!addedTests.has(baseName(e.path))) addedTests.set(baseName(e.path), []);
    addedTests.get(baseName(e.path)).push(e);
  }
  const sources = sourceIndex(entries
    .filter((e) => e.status === "D" && !isTest(e.oldPath) && !isSnapshot(e.oldPath) && SOURCE_FILE.test(baseName(e.oldPath)))
    .map((e) => e.oldPath));
  const rehomed = (entry) => {
    const f = recordOf.get(entry);
    const facts = factsOf(entry);
    if (f === undefined || !facts || !facts.pre || !records[f].pre) return false;
    const named = [];
    records[f].pre.decls.forEach((decl, t) => { if (decl.kind === "test" && decl.name) named.push(t); });
    if (named.length) {
      const homes = new Set();
      const unpairedNames = new Map();
      for (const t of named) {
        const home = partner.get(f + ":" + t);
        const name = records[f].pre.decls[t].name;
        const unpaired = home === undefined ? freshIn.get(name) : null;
        if (home === undefined && !unpaired) return false;
        if (home !== undefined) homes.add(home);
        else { for (const file of unpaired) homes.add(file); count(unpairedNames, name); }
      }
      for (const [name, n] of unpairedNames) if ((freshLeft.get(name) || 0) < n) return false;
      const plainKeys = [...homes].map((home) => ["record:" + home, () => rise(home)]);
      const debugKeys = [...homes].map((home) => ["debug:" + home, () => rise(home, true)]);
      if (!affords(plainKeys, debugKeys, facts.pre)) return false;
      for (const [name, n] of unpairedNames) count(freshLeft, name, -n);
      spendOn(plainKeys, debugKeys, facts.pre);
      return true;
    }
    const budgetsOf = (e) => [[["entry:" + e.path, () => plain(factsOf(e).post)]], [["entry-debug:" + e.path, () => factsOf(e).post.debug]]];
    const home = (addedTests.get(baseName(entry.oldPath)) || EMPTY).find((e) => {
      const added = factsOf(e);
      return Boolean(added && added.post) && affords(...budgetsOf(e), facts.pre);
    });
    if (!home) return false;
    spendOn(...budgetsOf(home), facts.pre);
    return true;
  };
  // A file under a test directory that holds no test the model recognizes
  // and no assertion (a helper, __init__.py, a mock, a setup file) hides
  // nothing when it goes.
  const holdsNothing = (entry) => {
    const f = recordOf.get(entry);
    const facts = factsOf(entry);
    if (f === undefined || !facts || !facts.pre || !records[f].pre) return false;
    return facts.pre.total === 0 && !records[f].pre.decls.some((decl) => decl.kind === "test");
  };
  // Whether a file is left on the head side in a directory (or under it):
  // the head's tracked files (the private index in working-tree mode, which
  // holds untracked files as intent-to-add) less the range's deletions and
  // renames away. Listed once, only when a deletion asks, and indexed: the
  // directories holding a .py file at any depth, and each directory's own
  // files.
  let head = null;
  const gonePaths = new Set(entries.filter((e) => e.status === "D" || e.status === "R").map((e) => e.oldPath));
  // remaining(dir, true): a .py file at any depth; remaining(dir, false,
  // goSource): a Go source file directly in dir, remembered per directory.
  const answers = new Map();
  const remaining = (dir, recursive, accept = null) => {
    if (head === null) {
      const args = range.committed ? ["ls-tree", "-r", "-z", "--name-only", range.headSha] : ["ls-files", "-z"];
      // A listing that fails leaves every directory full: no excuse.
      try {
        head = { under: new Set(), files: new Map() };
        for (const path of git(range.top, args, { env: range.env }).split("\0")) {
          if (!path || gonePaths.has(path)) continue;
          const dirOfPath = dirOf(path);
          if (!head.files.has(dirOfPath)) head.files.set(dirOfPath, []);
          head.files.get(dirOfPath).push(path);
          if (!path.endsWith(".py")) continue;
          head.under.add("");
          for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) head.under.add(path.slice(0, i));
        }
      } catch (error) {
        if (error instanceof Unknown && !(error instanceof TooLarge)) throw error;
        head = false;
      }
    }
    if (head === false) return true;
    if (recursive) return head.under.has(dir);
    if (!answers.has(dir)) answers.set(dir, (head.files.get(dir) || EMPTY).some(accept || (() => true)));
    return answers.get(dir);
  };
  for (const entry of entries) {
    const gone = entry.status === "D" && testLike(entry);
    const out = renamedOut(entry);
    // Still a test by name, but moved where runners commonly do not look.
    if (!out && entry.status === "R" && testLike(entry) && inSkippedDir(entry.path) && !inSkippedDir(entry.oldPath)) {
      finding(warnings.deleted, entry.path, null, "test file moved into a directory test runners often skip, from " + entry.oldPath, "test-moved");
    }
    if (!gone && !out) continue;
    if (excusable(entry) && holdsNothing(entry)) continue;
    // A rename out of the pattern is judged as the deletion and addition it
    // is, whether or not git pairs the move (hunt R5): its own destination is
    // a home only when it can hold tests (canHold), so a move into a
    // .disabled, .bak, or .txt copy is never re-homed.
    if (rehomed(entry)) continue;
    const message = gone ? "test file deleted" : "test file renamed out of the test pattern to " + entry.path;
    const stem = testStem(baseName(entry.oldPath));
    const refs = summaries.get(entry) || EMPTY_SUMMARY;
    const source = firstOf(sources, [[sources.stem, stem]])
      || (gone ? referencedSource(entry.oldPath, refs.refs, sources)
        || pythonSource(entry.oldPath, refs.imports, sources, remaining)
        || goPackageSource(entry.oldPath, sources, remaining) : null);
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

  // Findings with a line, printed per file in line order: the engine's skip,
  // focus, todo, and condition-input findings; rule 8 on the diff's added
  // harness lines; rule 9 tautologies; a test shadowed by a later definition;
  // a build constraint added to an existing Go test file; and the desync
  // floor, where the line-local vocabulary sees a marker the tokenizer read as
  // a string or a comment.
  const perEntry = new Map();
  const add = (entry, line, item) => {
    if (!perEntry.has(entry)) perEntry.set(entry, []);
    perEntry.get(entry).push({ line, item });
  };
  for (const item of compared.findings) add(records[item.file].entry, item.line, item);
  for (const { entry, line } of netAdded(entries, hunks, summaries)) {
    add(entry, line.n, { level: "warning", rule: "harness-weakened", line: line.n, message: "harness change can hide failures: " + line.text.trim() });
  }
  for (const { entry, item } of tautologiesAdded(entries, summaries)) {
    add(entry, item.n, { level: "warning", rule: "todo-or-tautology", line: item.n, message: "tautological assertion added: " + item.text });
  }
  for (const entry of entries) {
    if (entry.status === "D" || !isTest(entry.path)) continue;
    const summary = summaries.get(entry) || EMPTY_SUMMARY;
    if (summary.defs && summary.defs.post) {
      for (const [key, def] of summary.defs.post) {
        const before = summary.defs.pre && summary.defs.pre.get(key) ? summary.defs.pre.get(key).count : 0;
        if (def.count < 2 || def.count <= before) continue;
        add(entry, def.line, { level: "error", rule: "test-shadowed", line: def.line, message: "test shadowed by a later definition: " + def.name });
      }
    }
    const models = summary.models;
    if (entry.path.endsWith("_test.go") && models && models.pre && models.post) {
      const before = new Map();
      for (const item of models.pre.constraints) count(before, normalize(item.text));
      const fresh = models.post.constraints.find((item) => {
        const key = normalize(item.text);
        if (!before.get(key)) return true;
        count(before, key, -1);
        return false;
      });
      if (fresh) {
        add(entry, fresh.line, { level: "warning", rule: "build-constraint", line: fresh.line,
          message: "build constraint added to a test file: " + fresh.text });
      }
    }
    // A Go test file renamed to a GOOS or GOARCH suffix builds only there.
    if (entry.status !== "A" && entry.status !== "C" && entry.path.endsWith("_test.go")) {
      const suffix = goFileConstraint(entry.path);
      if (suffix && suffix !== goFileConstraint(entry.oldPath)) {
        add(entry, 0, { level: "warning", rule: "build-constraint", line: null, message: "build constraint added to a test file: file name suffix _" + suffix });
      }
    }
  }
  for (const entry of entries) {
    if (entry.status === "D" || !isRust(entry.path)) continue;
    for (const gate of rustGatesAdded(summaries.get(entry) || EMPTY_SUMMARY)) {
      add(entry, gate.line, { level: gate.changed ? "warning" : "error", rule: "skip-marker", line: gate.line,
        message: (gate.changed ? "skip condition changed: " : "skip marker added: ") + gate.text });
    }
  }
  for (const { entry, block } of blocksAdded(entries, summaries)) {
    add(entry, block.line, { level: "error", rule: "assertion-swallowed", line: block.line,
      message: (block.kind === "dead" ? "assertion made unreachable: " : "assertion failure swallowed: ") + block.text });
  }
  for (const entry of entries) {
    for (const hidden of (summaries.get(entry) || EMPTY_SUMMARY).hidden) {
      add(entry, hidden.line, { level: "warning", rule: "marker-hidden", line: hidden.line,
        message: "marker text read as string or comment: " + hidden.text });
    }
    const found = perEntry.get(entry);
    if (!found) continue;
    found.sort((a, b) => a.line - b.line);
    for (const { item } of found) finding(item.level === "error" ? errors : warnings.other, entry.path, item.line, item.message, item.rule);
  }

  // Rule 6 names: tests gone from a file and matched nowhere, unless a test
  // of the same name is new in the range (one the matching could not pair).
  const freshNames = new Set(compared.fresh.map(({ file, test }) => records[file].post.decls[test].name));
  const goneNames = new Map();
  for (const { file, test } of compared.gone) {
    const name = records[file].pre.decls[test].name;
    if (freshNames.has(name)) continue;
    if (!goneNames.has(file)) goneNames.set(file, new Set());
    goneNames.get(file).add(name);
  }

  for (const entry of entries) {
    if (entry.status === "D") continue;
    const summary = summaries.get(entry) || EMPTY_SUMMARY;
    // Rule 8: a conftest.py that reaches into pytest, read whole, since a hook
    // body can change without touching the line that names the hook.
    if (summary.conftestHook) {
      finding(warnings.other, entry.path, summary.conftestHook.n,
        "conftest.py reaches into pytest internals: " + summary.conftestHook.text, "harness-weakened");
    }
    // Rules 4, 5, and 6 read test files, and a Rust file whose base or
    // post-image holds an inline test module.
    if (!summary.facts || !summary.facts.post) continue;
    if (!isTest(entry.path) && !(isRust(entry.path) && summary.rustTests)) continue;
    const { pre, post } = summary.facts;

    // Rule 4: assertions moved from live code into comments.
    for (const item of commentedOut(pre, post)) finding(errors, entry.path, item.n, item.message, "assertion-commented");

    const kept = entry.status === "M" || entry.status === "R" || entry.status === "T";
    if (!kept || !pre) continue;

    // Rule 5: fewer live assertions than before.
    const { removed, added } = assertionChange(pre, post);
    if (removed > added) {
      finding(warnings.other, entry.path, null, "assertions decreased -" + removed + "/+" + added, "assertions-decreased");
    }

    // Rule 6: a test gone from this file and matched nowhere in the range.
    for (const name of goneNames.get(recordOf.get(entry)) || []) {
      finding(warnings.other, entry.path, null, "test removed and not re-added: " + name, "test-removed");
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

  // Test and Rust files are read as whole images; only harness files are
  // diffed (rule 8). The working-tree-encoding check covers both.
  const read = entries.filter((e) => e.status !== "D" && (isTest(e.path) || isRust(e.path) || isHarness(e.path)));
  const targets = read.filter((e) => isHarness(e.path));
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
    for (const { entry, encoding } of reencoded(range, read)) {
      notes.unscanned.push({ entry, reason: "git reads it through working-tree-encoding=" + encoding });
    }
    hunks = fetchHunks(range, targets.filter((entry) => !probe.missing.has(entry)), notes);
    notes.unscanned.push(...probe.notes);
    const opened = [];
    notes.unscanned.push(...loading(() => readImages({ ...loader, probe }, (entry, images) => {
      const note = (reason) => opened.push({ entry, reason });
      summaries.set(entry, summarize(entry, images, { committed: range.committed, note }));
    })));
    notes.unscanned.push(...opened);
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
  if (range.sparseUnchecked && range.sparseUnchecked.length) {
    warnings.unshift({ path: "(sparse checkout)", line: null, rule: "sparse-unchecked",
      message: sparseCount(range.sparseUnchecked, "missing from disk") + ":"
        + " git could not evaluate the sparse-checkout rules (sparse-checkout check-rules needs git 2.42 or later)" });
  }
  if (range.sparseExcluded && range.sparseExcluded.length) {
    warnings.unshift({ path: "(sparse checkout)", line: null, rule: "sparse-excluded",
      message: sparseCount(range.sparseExcluded, "outside the sparse checkout") });
  }
  // On the base branch, or after the base ref moved to HEAD, committed work
  // is outside the range: only the uncommitted changes were read.
  if (!range.committed && range.mergeBase === range.headSha) {
    warnings.unshift({ path: "(range)", line: null, rule: "no-commits",
      message: "no commits in range: HEAD is at the merge base of " + range.baseRef + ", so only uncommitted changes were checked" });
  }
  if (opt.strict) errors.push(...warnings.splice(0));

  console.log(range.label);
  // A .rs file holding a test module in either copy counts as a test file.
  const modifiedTests = entries.filter((e) => (e.status === "M" || e.status === "R" || e.status === "T")
    && (isTest(e.path) || (isRust(e.path) && (summaries.get(e) || EMPTY_SUMMARY).rustTests)));
  console.log("info: " + modifiedTests.length + " test file(s) modified");
  if (range.sparseInfo && range.sparseInfo.length) {
    console.log("info: " + sparseCount(range.sparseInfo, "outside the sparse checkout"));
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
