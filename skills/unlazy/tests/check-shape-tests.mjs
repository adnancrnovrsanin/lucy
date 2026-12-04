#!/usr/bin/env node
// check-shape-tests.mjs : unit tests for scripts/lib/check-shape.mjs, the
// CHECK reader behind gate-lint's blind-check, masked-status, and
// discarded-diagnostics rules (ADR-0019). Zero dependencies.
//
//   node tests/check-shape-tests.mjs           run all
//   node tests/check-shape-tests.mjs shell     run tests whose name contains "shell"
//
// Prints "N/N passed" on success.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { checkShapes } from "../scripts/lib/check-shape.mjs";
import { harnessLine } from "../scripts/lib/harness.mjs";

const filter = process.argv[2] || "";
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// An expectation built the way lib/gates.mjs builds it: slash-wrapped text is
// a regular expression, anything else a substring.
function expectation(expect) {
  const match = String(expect).match(/^\/([\s\S]*)\/([a-z]*)$/);
  if (!match) return { kind: "text", value: String(expect) };
  return { kind: "regex", source: match[1], flags: match[2], pathLike: /(^|[^\\])\//.test(match[1]) };
}

const RULE = { B1: "blind-check", B2: "blind-check", B3: "blind-check", M1: "masked-status", M5: "masked-status", D1: "discarded-diagnostics" };
const shapes = (check, expect = "GATE-OK") => checkShapes(check, expectation(expect));
const brief = (found) => found.map((f) => f.shape + ":" + f.level).sort().join(" ");

// The findings are exactly these shapes at these levels, each under its rule.
function only(check, expect, ...wanted) {
  const found = shapes(check, expect);
  assert.equal(brief(found), wanted.slice().sort().join(" "), JSON.stringify(check) + " gave " + JSON.stringify(found));
  for (const finding of found) {
    assert.equal(finding.rule, RULE[finding.shape], JSON.stringify(finding));
    assert.match(finding.message, /^[\x20-\x7e]+$/, "message is not printable ASCII: " + finding.message);
    assert.match(finding.message, /; /, "message has no fix clause: " + finding.message);
  }
  return found;
}
const none = (check, expect = "GATE-OK") => only(check, expect);
const one = (found, shape) => found.find((f) => f.shape === shape);

// ------------------------------------------------------------- blind shapes

test("blind: a failure branch that echoes EXPECT is an error", () => {
  const found = only("npm test || echo \"tests passed\"", "tests passed", "B1:error");
  assert.match(found[0].message, /grep -c/);
  assert.match(found[0].message, /Node script/);
  // The shell form of the absence check never passes under cmd.exe.
  assert.match(found[0].message, /POSIX shell/);
  assert.ok(found[0].message.indexOf("Node script") < found[0].message.indexOf("grep -c"), found[0].message);
});

test("blind: issue 13's absence idiom is an error whichever branch EXPECT names", () => {
  only("grep -q TODO src/a.js && echo FOUND || echo NOT_FOUND", "NOT_FOUND", "B1:error");
  only("grep -q TODO src/a.js && echo FOUND || echo NOT_FOUND", "FOUND", "B1:error");
});

test("blind: a literal regex EXPECT is tested, any other regex is not", () => {
  only("npm test || echo GATE-OK", "/GATE-OK/", "B1:error");
  none("npm test || echo GATE-OK", "/GATE-O+K/");
});

test("blind: printf and PowerShell cmdlets in the failure branch are warnings", () => {
  only("npm test || printf GATE-OK", "GATE-OK", "B1:warn");
  const found = only("npm test || Write-Output GATE-OK", "GATE-OK", "B1:warn");
  assert.match(found[0].message, /PowerShell/);
});

test("blind: a leading ! or exec before || is a warning, because sh reads it soundly", () => {
  for (const check of [
    "! node fail.mjs || echo GATE-OK",
    "exec node fail.mjs || echo GATE-OK",
    "! node a.mjs && node b.mjs || echo GATE-OK",
    "exec node a.mjs; node b.mjs || echo GATE-OK",
  ]) {
    const found = only(check, "GATE-OK", "B1:warn");
    assert.match(found[0].message, /cmd\.exe/);
    assert.doesNotMatch(found[0].message, /every shell/);
  }
  // A ! in an earlier ; item, and an exec with only redirects, change nothing.
  only("! node a.mjs; npm test || echo GATE-OK", "GATE-OK", "B1:error");
  only("exec 2>&1; npm test || echo GATE-OK", "GATE-OK", "B1:error");
});

test("blind: an echo that cmd.exe prints differently from sh is a warning", () => {
  for (const [check, expect] of [
    ["npm test || \\echo GATE-OK", "GATE-OK"],
    ["npm test || echo GATE\\-OK", "GATE-OK"],
    ["npm test || FOO=1 echo GATE-OK", "GATE-OK"],
    ["npm test || echo \"GATE\" \"OK\"", "GATE OK"],
    ["npm test || echo GATE  OK", "GATE OK"],
  ]) {
    const found = only(check, expect, "B1:warn");
    assert.match(found[0].message, /cmd\.exe/);
  }
  only("npm test & \\echo GATE-OK", "GATE-OK", "B2:warn");
  only("npm test || echo \"tests passed\"", "tests passed", "B1:error");
  only("npm test || echo GATE-OK >&2", "GATE-OK", "B1:error");
});

test("blind: a single & before the EXPECT echo is an error, ^& a warning naming cmd.exe", () => {
  const error = only("npm test & echo GATE-OK", "GATE-OK", "B2:error");
  assert.match(error[0].message, /PowerShell 7/);
  const warn = only("node a.mjs ^& echo GATE-OK", "GATE-OK", "B2:warn");
  assert.match(warn[0].message, /cmd\.exe/);
});

test("blind: a ; list ending in the EXPECT echo is a warning naming cmd.exe", () => {
  for (const check of [
    "npm test; echo GATE-OK",
    "npm test >/dev/null; echo GATE-OK",
    "set -e; npm test && npm run lint; echo GATE-OK",
    "npm test || exit 1; echo GATE-OK",
    "if ! node v.mjs; then exit 1; fi; echo GATE-OK",
  ]) {
    const found = only(check, "GATE-OK", "B3:warn");
    assert.match(found[0].message, /cmd\.exe/);
  }
});

test("blind: a ; list after a pipeline gets both the list and the pipeline warning", () => {
  only("set -e; npm test | tail -n 5; echo GATE-OK", "GATE-OK", "B3:warn", "M5:warn");
});

// ------------------------------------------------------------- status masks

test("masked: the shared failure-masking atoms are warned", () => {
  for (const check of ["npm test || true", "npm test || :", "npm test || exit 0", "npm test ||exit(0)", "npm test; true", "npm test; exit 0"]) {
    only(check, "GATE-OK", "M1:warn");
  }
});

test("masked: a pipeline into a judged last stage is warned", () => {
  const cut = only("npm test 2>&1 | tail -n 20", "GATE-OK", "M5:warn");
  assert.match(cut[0].message, /cut/);
  assert.match(cut[0].message, /pipefail/);
  // cmd.exe splits a single-quoted pipeline, so the fix names double quotes.
  assert.match(cut[0].message, /bash -o pipefail -c "\.\.\."/);
  assert.doesNotMatch(cut[0].message, /-c '/);
  for (const check of [
    "npm test | tee test.log",
    "npm test |& cat",
    "npm test | tail -5 && echo DONE",
    "npm test 2>&1 | tail -n 20 || exit 1",
    "npm test 2>&1 | tail -n 5; exit $?",
    "set -e; npm test | tail -n 5",
    "(npm test 2>&1; echo $? > rc) | tail -n 50; exit $(cat rc)",
    // The exemptions hold only when they keep the oracle's status.
    "npm test 2>&1 | tail -n 5 || exit ${PIPESTATUS[0]}",
    "npm test | tail -n 5; exit ${PIPESTATUS[1]}",
    "set +o pipefail; npm test 2>&1 | tail -n 5",
    "set -o pipefail; set +o pipefail; npm test | tail -n 5",
    "set -o errexit; npm test | tail -n 5",
  ]) {
    only(check, "GATE-OK", "M5:warn");
  }
  assert.doesNotMatch(one(shapes("npm test | tee test.log"), "M5").message, /cut/);
});

// ------------------------------------------------------------- diagnostics

test("diagnostics: stderr ending at a null device is warned, and nothing else", () => {
  for (const check of [
    "npm test >/dev/null 2>&1 && echo GATE-OK",
    "npm test 2>/dev/null",
    "npm test 1>/dev/null 2>&1",
    "npm test &>/dev/null && echo GATE-OK",
    "npm test >nul 2>&1 && echo GATE-OK",
    "npm test >NUL 2>&1",
    "npm test 2>$null",
    "npm test *>$null",
  ]) {
    only(check, "GATE-OK", "D1:warn");
  }
});

// ------------------------------------------------------------- controls

test("controls: guarded or re-raised commands give no finding", () => {
  for (const check of [
    "npm test && echo GATE-OK",
    "npm test >/dev/null && echo GATE-OK",
    "npm test 2>&1 >/dev/null && echo GATE-OK",
    "npm test -- --reporter=dot 2>&1",
    "npm test || exit 1",
    "npm test || echo GATE-OK && exit 1",
    "npm test > test.log 2>&1 || { cat test.log; exit 1; }",
  ]) none(check);
});

test("controls: pipelines whose last stage is not judged or whose status is kept give no finding", () => {
  for (const check of [
    "npm test 2>&1 | grep -q ok",
    "npm test | grep -q \"0 failing\"",
    "pnpm lint | grep -q Valid || { echo invalid; exit 1; }",
    "find docs -name '*.md' | sort | xargs -n 1 node gate-lint.mjs",
    "git diff --name-only | xargs pnpm exec prettier --check --ignore-unknown",
    "set -euo pipefail; npm run build; npm test 2>&1 | tail -n 50",
    "npm test 2>&1 | tail -n 50; exit ${PIPESTATUS[0]}",
    "bash -o pipefail -c 'npm test 2>&1 | tail -n 50'",
    "bash -o pipefail -c \"npm test 2>&1 | tail -n 50\"",
    "set -o pipefail; npm test | tail -n 5",
    "set -eo pipefail; npm test | tail -n 5",
    "set -e -o pipefail; npm test | tail -n 5",
    "set +o pipefail; set -o pipefail; npm test | tail -n 5",
    "npm test | tail -n 5 && exit ${PIPESTATUS[0]}",
  ]) none(check);
});

test("controls: the real for-loop CHECKs give no finding", () => {
  none("for id in a b; do pnpm forge work get $id | grep -q 'Valid' || { echo \"invalid: $id\"; exit 1; }; echo \"valid: $id\"; done && echo GATE-OK");
  none("n=0; for pair in a:b c:d; do if grep -qF \"$pair\" f; then n=$((n+1)); else echo MISSING; fi; done; echo \"NAMES ok=$n\"; [ \"$n\" = 89 ] && echo \"NAMES MET\"", "NAMES MET");
});

test("controls: opaque spans from real ledgers give no finding", () => {
  for (const check of [
    "node -e \"process.exit(a || b ? 0 : 1)\"",
    "TZ=UTC pnpm exec vitest run f.test.ts -t \"a|b|c\"",
    "n=$(grep -c X f; true) && [ \"$n\" = 0 ] && echo MET",
    "pnpm exec vitest run f.test.ts && p=$(grep -oE \"x\" f | sort -u | wc -l) && echo \"p=$p\"",
    "node v.mjs ${MODE:-fast|slow} && echo GATE-OK",
  ]) none(check);
});

test("controls: an escaped semicolon is a word", () => {
  none("find . -name x -exec rm {} \\;");
});

// ------------------------------------------------------------- not detected

test("not detected: groups are judged only by the operators around them", () => {
  for (const check of [
    "{ npm test; echo GATE-OK; }",
    "( npm test; echo GATE-OK )",
    "{ pnpm forge evidence show ID; true; } && echo \"V7 MET\"",
    "{ suite > log 2>&1; true; } && node analyze.mjs log",
  ]) none(check);
});

test("not detected: unbalanced or commented lines give no finding", () => {
  for (const check of [
    "node fail.mjs || echo GATE-OK '",
    "node fail.mjs || echo GATE-OK `",
    "node fail.mjs # || echo GATE-OK",
  ]) none(check);
});

test("not detected: the shapes the lean cut removed give no finding", () => {
  for (const check of [
    "npm run build; npm test",
    "cd app; npm test",
    "echo \"running checks\"; npm test",
    "out=$(npm test 2>&1); echo \"$out\"",
    "npm test || exit /b 0",
    "npm test || echo failed",
    "npm test || echo GATE-OK >fail.log",
    "npm run build & npm test",
    "! grep -q FIXME src/a.js && echo CLEAN",
  ]) none(check, check.includes("CLEAN") ? "CLEAN" : "GATE-OK");
});

// ------------------------------------------------------------- alignment

// The failure-masking atoms check-shape.mjs shares with harness.mjs (ADR-0018,
// ADR-0019). A form moved from LINT_ONLY into harness.mjs fails here, so the
// move is deliberate and gets an ADR-0018 note.
const SHARED = ["|| true", "|| :", "|| exit 0", "||exit(0)", "; true", "; exit 0"];
const LINT_ONLY = ["| tail -n 5", "| tee log"];
const NEITHER = ["|| exit 1", "|| truex", "|| trueish", "--ignore-unknown", "|| exit /b 0", "|| echo failed", "& npm run lint"];
const harnessFlags = (atom) => harnessLine("package.json", { n: 1, text: "\"test\": \"jest " + atom + "\"" });
const lintShapes = (atom) => shapes("npm test " + atom, "ALIGN-SENTINEL").map((f) => f.shape);

test("alignment: shared atoms are flagged by both lists", () => {
  for (const atom of SHARED) {
    assert.ok(lintShapes(atom).includes("M1"), "check-shape misses " + atom);
    assert.ok(harnessFlags(atom), "harness.mjs misses " + atom);
  }
});

test("alignment: pipeline forms are gate-lint only", () => {
  for (const atom of LINT_ONLY) {
    assert.ok(lintShapes(atom).includes("M5"), "check-shape misses " + atom);
    assert.ok(!harnessFlags(atom), "harness.mjs now flags " + atom + "; move it to SHARED with an ADR-0018 note");
  }
});

test("alignment: look-alikes and cut forms are flagged by neither list", () => {
  for (const atom of NEITHER) {
    assert.ok(!lintShapes(atom).includes("M1"), "check-shape flags " + atom);
    assert.ok(!harnessFlags(atom), "harness.mjs flags " + atom);
  }
});

// ------------------------------------------------------------- bounds

test("bounds: a 1 MiB pipeline and 1 MiB of open parentheses are read in linear time", () => {
  for (const [label, check, findings] of [
    ["pipeline", "a | ".repeat(256 * 1024) + "a", null],
    ["parens", "(".repeat(1024 * 1024), 0],
    ["bangs", "! ".repeat(512 * 1024) + "npm test", 0],
    ["pipelines", "a | cat; ".repeat(100 * 1024) + "a", null],
    // The M1 atoms run on text whose quoted spans are blanked to spaces.
    ["exit and spaces after ;", "npm test; exit" + " ".repeat(1024 * 1024), null],
    ["exit and spaces after ||", "npm test || exit" + " ".repeat(1024 * 1024), null],
    ["exit and a quoted MiB", "node verify.mjs; exit \"" + "a".repeat(1024 * 1024) + "\"", null],
    ["exit( and spaces", "npm test || exit (" + " ".repeat(1024 * 1024), null],
  ]) {
    const started = Date.now();
    const found = shapes(check);
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 10000, label + " took " + elapsed + "ms");
    if (findings !== null) assert.equal(found.length, findings, label + " gave " + JSON.stringify(found));
  }
});

test("bounds: an unbalanced double quote makes the rest opaque", () => {
  none("npm test || true \"");
  none("npm test \" || echo GATE-OK");
});

// ------------------------------------------------------------- shell run

// The two error shapes, run the way check-supervisor.mjs runs a CHECK, must be
// green under sh on PATH and, on Windows, cmd.exe, or the error level is wrong.
const ON_WINDOWS = process.platform === "win32";
const SYSTEM_ROOT = String(process.env.SystemRoot || "C:\\Windows").toLowerCase();

function findSh() {
  const names = ON_WINDOWS ? ["sh.exe"] : ["sh"];
  for (const directory of String(process.env.PATH || "").split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const candidate = resolve(directory, name);
      // C:\Windows\System32\bash.exe and friends are the WSL launcher.
      if (ON_WINDOWS && candidate.toLowerCase().startsWith(SYSTEM_ROOT)) continue;
      try { if (statSync(candidate).isFile()) return candidate; } catch { /* keep looking */ }
    }
  }
  return null;
}

test("shell run: the error shapes pass a failing oracle under sh and cmd.exe", () => {
  const dir = mkdtempSync(join(tmpdir(), "unlazy-shape-test-"));
  try {
    const slash = (path) => path.split("\\").join("/");
    const pass = slash(join(dir, "pass.mjs"));
    const fail = slash(join(dir, "fail.mjs"));
    writeFileSync(pass, "console.log(\"GATE-OK\");\n");
    writeFileSync(fail, "console.error(\"oracle: 1 of 3 checks ok\");\nconsole.error(\"FAIL: check 2\");\nprocess.exit(1);\n");
    const shells = [];
    const sh = findSh();
    if (sh) shells.push(sh);
    if (ON_WINDOWS) shells.push(resolve(process.env.ComSpec || "C:\\Windows\\System32\\cmd.exe"));
    const run = (command, shell) => {
      const result = spawnSync(command, { shell, cwd: dir, encoding: "utf8", windowsHide: true, timeout: 30000 });
      return { code: result.status, out: (result.stdout || "") + (result.stderr || "") };
    };
    const used = [];
    for (const shell of shells) {
      const baseline = run("node \"" + pass + "\"", shell);
      if (baseline.code !== 0 || !baseline.out.includes("GATE-OK")) {
        console.log("     skipped " + shell + ": baseline gave exit " + baseline.code);
        continue;
      }
      used.push(shell);
      for (const [shape, command] of [
        ["B1", "node \"" + fail + "\" || echo GATE-OK"],
        ["B2", "node \"" + fail + "\" & echo GATE-OK"],
      ]) {
        const result = run(command, shell);
        assert.ok(result.code === 0 && result.out.includes("GATE-OK"),
          shape + " was red under " + shell + " (exit " + result.code + "): " + result.out);
        assert.equal(shapes(command)[0].level, "error", shape);
      }
    }
    console.log("     shells used: " + (used.length ? used.join(", ") : "none, skipped"));
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* windows lag */ }
  }
});

// ------------------------------------------------------------- runner

const selected = tests.filter((t) => t.name.includes(filter));
let passed = 0;
const failures = [];

for (const t of selected) {
  try {
    t.fn();
    passed++;
    console.log("ok   " + t.name);
  } catch (e) {
    failures.push(t.name);
    console.log("FAIL " + t.name + "\n     " + String(e.message).split("\n").join("\n     "));
  }
}

console.log("");
console.log(passed + "/" + selected.length + " passed");
process.exit(failures.length ? 1 : 0);
