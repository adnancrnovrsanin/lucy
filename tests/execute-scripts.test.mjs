import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

// task-start and task-done are bash scripts; without bash there is nothing to run.
const BASH = spawnSync("bash", ["--version"], { encoding: "utf8" }).status === 0;
const OPTS = BASH ? {} : { skip: "bash is not available" };

const slash = (p) => p.replace(/\\/g, "/");
const SCRIPTS = slash(join(dirname(fileURLToPath(import.meta.url)), "..", "skills", "execute", "scripts"));
const PLAN = "plans/two-tasks.md";
const WORKSPACE = ".lucy/runs/two-tasks";

const PLAN_TEXT = [
  "# Two tasks plan",
  "",
  "### Task 1: write the greeting",
  "",
  "Task one body: print hello.",
  "",
  "### Task 2: write the farewell",
  "",
  "Task two body: print goodbye.",
  "",
].join("\n");

function git(root, ...args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

// A temp repo with one commit holding the plan and two test commands.
function repo(t) {
  const root = slash(mkdtempSync(join(tmpdir(), "lucy-execute-scripts-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, "init", "-q");
  git(root, "config", "user.name", "Lucy Test");
  git(root, "config", "user.email", "lucy-test@example.invalid");
  git(root, "config", "commit.gpgsign", "false");
  git(root, "config", "core.autocrlf", "false");
  mkdirSync(join(root, "plans"));
  writeFileSync(join(root, PLAN), PLAN_TEXT);
  // The last line carries a non-ASCII symbol, as node --test prints, to prove the ledger stays ASCII.
  const info = String.fromCodePoint(0x2139);
  writeFileSync(join(root, "pass.sh"), ["echo 'running 2 tests'", `echo '${info} pass 2'`, "echo", ""].join("\n"));
  writeFileSync(join(root, "fail.sh"), "echo 'not ok 1'\nexit 3\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "init");
  return root;
}

function run(root, script, ...args) {
  return spawnSync("bash", [`${SCRIPTS}/${script}`, ...args], { cwd: root, encoding: "utf8" });
}

function commit(root, file) {
  writeFileSync(join(root, file), "change\n");
  git(root, "add", file);
  git(root, "commit", "-q", "-m", `add ${file}`);
}

test("task-start prints the brief path and the full HEAD sha", OPTS, (t) => {
  const root = repo(t);
  const head = git(root, "rev-parse", "HEAD");

  const r = run(root, "task-start", PLAN, "1");

  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0], new RegExp(`^brief: .*/${WORKSPACE}/task-1-brief\\.md$`));
  assert.equal(lines[1], `base: ${head}`);
});

test("task-start writes only the named task's text into the brief", OPTS, (t) => {
  const root = repo(t);

  run(root, "task-start", PLAN, "1");

  const brief = readFileSync(join(root, WORKSPACE, "task-1-brief.md"), "utf8");
  assert.match(brief, /^### Task 1: write the greeting\n/);
  assert.match(brief, /Task one body: print hello\./);
  assert.doesNotMatch(brief, /Task 2|goodbye/);
});

test("task-start ledgers BASE once and a resumed task gets the recorded BASE back", OPTS, (t) => {
  const root = repo(t);
  const base = git(root, "rev-parse", "HEAD");
  run(root, "task-start", PLAN, "1");
  commit(root, "greeting.txt");

  const r = run(root, "task-start", PLAN, "1");

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split("\n")[1], `base: ${base}`);
  assert.match(r.stderr, /Task 1 was already started/);
  assert.equal(
    readFileSync(join(root, WORKSPACE, "progress.md"), "utf8"),
    `# execute ledger, plan: ${PLAN}\nTask 1: started (base ${base})\n`,
  );
});

test("task-start for a task the plan lacks exits 3 and leaves no empty brief", OPTS, (t) => {
  const root = repo(t);

  const r = run(root, "task-start", PLAN, "9");

  assert.equal(r.status, 3);
  assert.equal(existsSync(join(root, WORKSPACE, "task-9-brief.md")), false);
});

test("task-brief for Task 6 leaves out Task 6b", OPTS, (t) => {
  const root = repo(t);
  writeFileSync(
    join(root, "plans", "lettered.md"),
    ["# Lettered plan", "", "### Task 6: the base task", "", "Six body.", "", "### Task 6b: the inserted task", "", "Six b body.", ""].join("\n"),
  );

  const r = run(root, "task-brief", "plans/lettered.md", "6", "brief.md");

  assert.equal(r.status, 0, r.stderr);
  const brief = readFileSync(join(root, "brief.md"), "utf8");
  assert.match(brief, /Six body\./);
  assert.doesNotMatch(brief, /Task 6b|Six b body/);
});

test("task-brief for Task 7 keeps its deeper Task 7a sub-task and stops at Task 8", OPTS, (t) => {
  const root = repo(t);
  writeFileSync(
    join(root, "plans", "nested.md"),
    ["# Nested plan", "", "### Task 7: the parent task", "", "Seven body.", "", "#### Task 7a: a sub-task", "", "Seven a body.", "",
      "### Task 8: the next task", "", "Eight body.", ""].join("\n"),
  );

  const r = run(root, "task-brief", "plans/nested.md", "7", "brief.md");

  assert.equal(r.status, 0, r.stderr);
  const brief = readFileSync(join(root, "brief.md"), "utf8");
  assert.match(brief, /Seven body\.[\s\S]*#### Task 7a: a sub-task[\s\S]*Seven a body\./);
  assert.doesNotMatch(brief, /Task 8|Eight body/);
});

test("task-brief warns about a stray fence that hides no Task heading and still writes the brief", OPTS, (t) => {
  const root = repo(t);
  writeFileSync(
    join(root, "plans", "stray-fence.md"),
    ["# Stray fence plan", "", "### Task 1: ends in an open fence", "", "One body.", "", "```", "trailing text", ""].join("\n"),
  );

  const r = run(root, "task-brief", "plans/stray-fence.md", "1", "brief.md");

  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /warning: the code fence opened at line 7 of plans\/stray-fence\.md never closes; it hides no Task heading/);
  assert.match(readFileSync(join(root, "brief.md"), "utf8"), /One body\.[\s\S]*trailing text/);
});

test("task-brief refuses a brief that an unclosed fence would run into later tasks", OPTS, (t) => {
  const root = repo(t);
  writeFileSync(
    join(root, "plans", "open-fence.md"),
    ["# Open fence plan", "", "### Task 1: opens a fence", "", "```js", "assert.equal(greet(), 'hello');", "",
      "### Task 2: hidden", "", "Two body.", "", "### Task 3: also hidden", "", "Three body.", ""].join("\n"),
  );

  const swallowed = run(root, "task-brief", "plans/open-fence.md", "1", "brief-1.md");
  const hidden = run(root, "task-brief", "plans/open-fence.md", "3", "brief-3.md");

  assert.equal(swallowed.status, 4, swallowed.stdout + swallowed.stderr);
  assert.match(swallowed.stderr, /code fence opened at line 5 of plans\/open-fence\.md never closes/);
  assert.equal(existsSync(join(root, "brief-1.md")), false);
  assert.equal(hidden.status, 3, hidden.stdout + hidden.stderr);
  assert.match(hidden.stderr, /never closes/);
  assert.equal(existsSync(join(root, "brief-3.md")), false);
});

test("the workspace adds .lucy/ to .gitignore once, even when .lucy holds tracked files", OPTS, (t) => {
  const root = repo(t);
  mkdirSync(join(root, ".lucy"));
  writeFileSync(join(root, ".lucy", "tracked.md"), "kept\n");
  git(root, "add", "-f", ".lucy/tracked.md");
  git(root, "commit", "-q", "-m", "track a .lucy file");

  run(root, "task-start", PLAN, "1");
  run(root, "task-start", PLAN, "2");

  assert.equal(readFileSync(join(root, ".gitignore"), "utf8"), ".lucy/\n");
});

test("the workspace ends a .gitignore that lacks a final newline before adding .lucy/", OPTS, (t) => {
  const root = repo(t);
  writeFileSync(join(root, ".gitignore"), "node_modules");
  git(root, "add", ".gitignore");
  git(root, "commit", "-q", "-m", "ignore node_modules");

  const first = run(root, "task-start", PLAN, "1");
  const second = run(root, "task-start", PLAN, "2");

  assert.equal(readFileSync(join(root, ".gitignore"), "utf8"), "node_modules\n.lucy/\n");
  assert.match(first.stderr, /added \.lucy\/ to/);
  assert.doesNotMatch(second.stderr, /added \.lucy\/ to/);
});

test("task-done with a passing command appends the exact completion line and keeps the log", OPTS, (t) => {
  const root = repo(t);
  const base = git(root, "rev-parse", "HEAD");
  commit(root, "greeting.txt");
  const head = git(root, "rev-parse", "HEAD");

  const r = run(root, "task-done", PLAN, "1", base, "--", "bash", "pass.sh");

  assert.equal(r.status, 0, r.stderr);
  const line = `Task 1: complete (commits ${base.slice(0, 7)}..${head.slice(0, 7)}, tests: bash pass.sh: pass 2)`;
  assert.equal(
    readFileSync(join(root, WORKSPACE, "progress.md"), "utf8"),
    `# execute ledger, plan: ${PLAN}\n${line}\n`,
  );
  assert.match(r.stdout, /running 2 tests/);
  assert.match(r.stdout, new RegExp(`ledger: ${line.replace(/[().]/g, "\\$&")}`));
  assert.match(readFileSync(join(root, WORKSPACE, "task-1-tests.log"), "utf8"), /running 2 tests\n.*pass 2\n/);
});

test("task-done appends to an existing ledger without rewriting its first line", OPTS, (t) => {
  const root = repo(t);
  const base = git(root, "rev-parse", "HEAD");
  run(root, "task-done", PLAN, "1", base, "--", "bash", "pass.sh");

  const r = run(root, "task-done", PLAN, "2", base, "--", "bash", "pass.sh");

  assert.equal(r.status, 0, r.stderr);
  const ledger = readFileSync(join(root, WORKSPACE, "progress.md"), "utf8").split("\n");
  assert.equal(ledger[0], `# execute ledger, plan: ${PLAN}`);
  assert.match(ledger[1], /^Task 1: complete /);
  assert.match(ledger[2], /^Task 2: complete /);
});

test("task-done quotes arguments so the ledger's command can run again", OPTS, (t) => {
  const root = repo(t);
  const base = git(root, "rev-parse", "HEAD");
  commit(root, "greeting.txt");

  const r = run(root, "task-done", PLAN, "1", base, "--", "bash", "-c", "echo 'it ran (ok)'");

  assert.equal(r.status, 0, r.stderr);
  const ledger = readFileSync(join(root, WORKSPACE, "progress.md"), "utf8");
  assert.ok(ledger.includes("tests: bash -c 'echo '\\''it ran (ok)'\\''': it ran (ok))"), ledger);
});

test("task-done takes the last line that has ASCII text, even from a log grep calls binary", OPTS, (t) => {
  const root = repo(t);
  const base = git(root, "rev-parse", "HEAD");

  // A NUL and a cp1252 byte (0xE9, invalid UTF-8): grep alone would call this log binary.
  const latin = run(root, "task-done", PLAN, "1", base, "--", "bash", "-c", "printf 'a\\0b\\n\\351t\\351 pass 3\\n'");
  // A last line holding only a check mark, with CRLF endings: the line before it counts.
  const symbol = run(root, "task-done", PLAN, "2", base, "--", "bash", "-c", "printf 'ok 1\\r\\n\\342\\234\\224\\r\\n'");

  assert.equal(latin.status, 0, latin.stderr);
  assert.equal(symbol.status, 0, symbol.stderr);
  assert.doesNotMatch(latin.stderr, /binary/i);
  const ledger = readFileSync(join(root, WORKSPACE, "progress.md"), "utf8").split("\n");
  assert.ok(ledger[1].endsWith(": t pass 3)"), ledger[1]);
  assert.ok(ledger[2].endsWith(": ok 1)"), ledger[2]);
});

test("task-done with a failing command records nothing and exits with its status", OPTS, (t) => {
  const root = repo(t);
  const base = git(root, "rev-parse", "HEAD");

  const r = run(root, "task-done", PLAN, "1", base, "--", "bash", "fail.sh");

  assert.equal(r.status, 3);
  assert.match(r.stderr, /task-done: test command exited 3; Task 1 NOT recorded \(full output: .*task-1-tests\.log\)/);
  assert.equal(existsSync(join(root, WORKSPACE, "progress.md")), false);
  assert.match(readFileSync(join(root, WORKSPACE, "task-1-tests.log"), "utf8"), /not ok 1/);
});

test("bad usage exits 2", OPTS, (t) => {
  const root = repo(t);
  const base = git(root, "rev-parse", "HEAD");

  assert.equal(run(root, "task-start", PLAN).status, 2);
  assert.equal(run(root, "task-start", PLAN, "one").status, 2);
  assert.equal(run(root, "task-done", PLAN, "1", base, "bash", "pass.sh").status, 2);
  assert.equal(run(root, "task-done", PLAN, "1", base, "--").status, 2);

  const unknown = run(root, "task-done", PLAN, "1", "0123456789abcdef0123456789abcdef01234567", "--", "bash", "pass.sh");
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /bad BASE/);
  commit(root, "greeting.txt");
  const ahead = git(root, "rev-parse", "HEAD");
  git(root, "reset", "-q", "--hard", base);
  const notAncestor = run(root, "task-done", PLAN, "1", ahead, "--", "bash", "pass.sh");
  assert.equal(notAncestor.status, 2);
  assert.match(notAncestor.stderr, /not an ancestor of HEAD/);
  assert.equal(existsSync(join(root, WORKSPACE, "progress.md")), false);
});

// review-package runs the unlazy skill's test integrity script, its sibling in every install.
// Those cases fail, not skip, when the script is missing: it ships with Lucy.

// The text between the package's "## Test integrity" heading and its "## Diff" heading.
function integritySection(text) {
  const start = text.indexOf("\n## Test integrity\n");
  const end = text.indexOf("\n## Diff\n");
  assert.ok(start >= 0 && end > start, `package lacks the Test integrity section before Diff:\n${text}`);
  return text.slice(start + "\n## Test integrity\n".length, end);
}

function packagePath(r) {
  const m = /^wrote (.+): \d+ commit\(s\), \d+ bytes$/m.exec(r.stdout);
  assert.ok(m, `no "wrote" line: ${r.stdout}${r.stderr}`);
  return m[1];
}

test("review-package names a deleted test file under Test integrity and still writes the package", OPTS, (t) => {
  const root = repo(t);
  mkdirSync(join(root, "tests"));
  writeFileSync(join(root, "tests", "greeting.test.js"), "test('greets', () => { expect(greet()).toBe('hello'); });\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "add greeting test");
  const base = git(root, "rev-parse", "HEAD");
  git(root, "rm", "-q", "tests/greeting.test.js");
  git(root, "commit", "-q", "-m", "drop greeting test");
  const head = git(root, "rev-parse", "HEAD");

  const r = run(root, "review-package", PLAN, base, head);

  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(packagePath(r), "utf8");
  const section = integritySection(text);
  assert.match(section, /tests\/greeting\.test\.js/);
  assert.match(section, /^INTEGRITY FINDINGS: 1\n\(test-integrity exit status: 1\)$/m);
  assert.doesNotMatch(section, /INTEGRITY CLEAN/);
  assert.match(text, /\n## Diff\n[\s\S]*deleted file mode/);
});

test("review-package reports a clean range under Test integrity", OPTS, (t) => {
  const root = repo(t);
  const base = git(root, "rev-parse", "HEAD");
  commit(root, "greeting.txt");
  const head = git(root, "rev-parse", "HEAD");

  const r = run(root, "review-package", PLAN, base, head, "package.diff");

  assert.equal(r.status, 0, r.stderr);
  const section = integritySection(readFileSync(join(root, "package.diff"), "utf8"));
  assert.deepEqual(section.trim().split("\n"), [
    `range: ${base.slice(0, 7)}..${head.slice(0, 7)}`,
    "info: 0 test file(s) modified",
    "INTEGRITY CLEAN",
    "(test-integrity exit status: 0)",
  ]);
});

test("review-package checks BASE..HEAD only, not later commits or the working tree", OPTS, (t) => {
  const root = repo(t);
  mkdirSync(join(root, "tests"));
  writeFileSync(join(root, "tests", "greeting.test.js"), "test('greets', () => { expect(greet()).toBe('hello'); });\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "add greeting test");
  const base = git(root, "rev-parse", "HEAD");
  commit(root, "greeting.txt");
  const head = git(root, "rev-parse", "HEAD");
  // Later work past HEAD: a commit that deletes the test, then an untracked test file.
  git(root, "rm", "-q", "tests/greeting.test.js");
  git(root, "commit", "-q", "-m", "drop greeting test");
  writeFileSync(join(root, "later.test.js"), "test('later', () => { expect(later()).toBe(1); });\n");

  const r = run(root, "review-package", PLAN, base, head, "package.diff");

  assert.equal(r.status, 0, r.stderr);
  const section = integritySection(readFileSync(join(root, "package.diff"), "utf8"));
  assert.deepEqual(section.trim().split("\n"), [
    `range: ${base.slice(0, 7)}..${head.slice(0, 7)}`,
    "info: 0 test file(s) modified",
    "INTEGRITY CLEAN",
    "(test-integrity exit status: 0)",
  ]);
});

test("review-package refuses an empty range or a HEAD not descended from BASE and writes no package", OPTS, (t) => {
  const root = repo(t);
  const base = git(root, "rev-parse", "HEAD");
  commit(root, "greeting.txt");
  const ahead = git(root, "rev-parse", "HEAD");

  const empty = run(root, "review-package", PLAN, ahead, ahead, "empty.diff");
  const backwards = run(root, "review-package", PLAN, ahead, base, "backwards.diff");

  assert.equal(empty.status, 3, empty.stdout + empty.stderr);
  assert.match(empty.stderr, /empty commit range/);
  assert.equal(existsSync(join(root, "empty.diff")), false);
  assert.equal(backwards.status, 3, backwards.stdout + backwards.stderr);
  assert.match(backwards.stderr, /HEAD is not a descendant of BASE/);
  assert.equal(existsSync(join(root, "backwards.diff")), false);
});

test("review-package without the unlazy skill says the check was not run and still writes the package", OPTS, (t) => {
  const root = repo(t);
  // A copy of execute's scripts with no unlazy sibling beside it.
  const lone = slash(mkdtempSync(join(tmpdir(), "lucy-execute-alone-")));
  t.after(() => rmSync(lone, { recursive: true, force: true }));
  const scripts = join(lone, "skills", "execute", "scripts");
  mkdirSync(scripts, { recursive: true });
  writeFileSync(join(scripts, "review-package"), readFileSync(join(SCRIPTS, "review-package")));
  const base = git(root, "rev-parse", "HEAD");
  commit(root, "greeting.txt");
  const head = git(root, "rev-parse", "HEAD");

  const r = spawnSync("bash", [`${slash(scripts)}/review-package`, PLAN, base, head, "package.diff"], { cwd: root, encoding: "utf8" });

  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(join(root, "package.diff"), "utf8");
  assert.equal(integritySection(text).trim(), "not run: node or the unlazy skill was not found");
  assert.match(text, /\n## Diff\n[\s\S]*greeting\.txt/);
});
