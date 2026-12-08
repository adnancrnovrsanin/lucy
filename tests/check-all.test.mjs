import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

import { budgetFindings, evalFindings, failureExcerpt, linkFindings } from "../scripts/lib/checks.mjs";

const LIMITS = { modelInvokedSkills: 2, descriptionChars: 20, constitutionBytes: 200, skillChars: 400 };

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), "lucy-check-all-test-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

function skill(name, description, { userInvoked = false, body = "Body.\n" } = {}) {
  const flag = userInvoked ? "disable-model-invocation: true\n" : "";
  return { [`skills/${name}/SKILL.md`]: `---\nname: ${name}\ndescription: ${description}\n${flag}---\n\n${body}` };
}

const constitution = skill("using-lucy", "Constitution.", { userInvoked: true });

test("model-invoked descriptions over the character budget fail", () => {
  const root = repo({ ...constitution, ...skill("tdd", "Use when coding."), ...skill("verify", "Use before done.") });

  const findings = budgetFindings(root, LIMITS);

  assert.deepEqual(findings, [
    { level: "fail", message: "model-invoked descriptions total 32 characters, budget 20" },
  ]);
});

test("more model-invoked skills than the ceiling fail", () => {
  const root = repo({ ...constitution, ...skill("a", "A."), ...skill("b", "B."), ...skill("c", "C.") });

  const findings = budgetFindings(root, LIMITS);

  assert.deepEqual(findings, [{ level: "fail", message: "3 model-invoked skills, ceiling 2" }]);
});

test("a constitution over its byte budget fails", () => {
  const root = repo(skill("using-lucy", "Constitution.", { userInvoked: true, body: "x".repeat(200) }));

  const findings = budgetFindings(root, LIMITS);

  assert.deepEqual(findings, [
    { level: "fail", message: "constitution skills/using-lucy/SKILL.md is 284 bytes, budget 200" },
  ]);
});

test("a SKILL.md over the size limit fails, because compaction would cut it", () => {
  const root = repo({ ...constitution, ...skill("big", "Big.", { body: "x".repeat(400) }) });

  const findings = budgetFindings(root, LIMITS);

  assert.deepEqual(findings, [
    { level: "fail", message: "skills/big/SKILL.md is 437 characters, limit 400" },
  ]);
});

test("a repo within every budget has no findings", () => {
  const root = repo({ ...constitution, ...skill("tdd", "Use when coding.") });

  assert.deepEqual(budgetFindings(root, LIMITS), []);
});

test("a relative Markdown link to a missing file fails", () => {
  const root = repo({
    "docs/guide.md": "See [the spec](spec.md#scope), [home](../README.md) and [site](https://example.com).\n",
    "docs/spec.md": "# Spec\n",
    "README.md": "Read [the guide](docs/guide.md) and [old notes](docs/old.md).\n",
  });

  const findings = linkFindings(root, ["README.md", "docs/guide.md", "docs/spec.md"]);

  assert.deepEqual(findings, [{ level: "fail", message: "README.md links to missing docs/old.md" }]);
});

test("links in frontmatter and fenced code blocks are examples, not links", () => {
  const root = repo({
    "grader.md": "---\npattern: '](date|time)'\n---\n\nText.\n",
    "format.md": "Example:\n\n```md\n- [Ordering](./src/ordering/CONTEXT.md)\n```\n",
  });

  assert.deepEqual(linkFindings(root, ["grader.md", "format.md"]), []);
});

const triggerCase = (tags) => `---\ndescription: A trigger case.\ntags: [${tags}]\nruns: 3\n---\nDo the thing.\n`;

test("model-invoked skills without evals fail", () => {
  const root = repo({
    ...constitution,
    ...skill("craft", "C."),
    ...skill("inspect", "I."),
    ...skill("tdd", "T."),
    ...skill("plan", "P.", { userInvoked: true }),
    "evals/craft-forms/case-one/case.yaml": "name: case-one\n",
    "evals/inspect/case-two/case.yaml": "name: case-two\n",
  });

  assert.deepEqual(evalFindings(root), [
    { level: "fail", message: "1 of 3 model-invoked skills lack an eval suite or a fires and a silent trigger case: tdd" },
  ]);
});

test("a fires case and a silent case in the trigger suite cover a skill", () => {
  const root = repo({
    ...constitution,
    ...skill("tdd", "T."),
    ...skill("verify", "V."),
    "evals/trigger/tdd-fires/prompt.md": triggerCase("trigger, fires:tdd"),
    "evals/trigger/tdd-near-miss/prompt.md": triggerCase("trigger, fires:diagnose, silent:tdd"),
    "evals/trigger/verify-fires/prompt.md": triggerCase("trigger, fires:verify"),
  });

  assert.deepEqual(evalFindings(root), [
    { level: "fail", message: "1 of 2 model-invoked skills lack an eval suite or a fires and a silent trigger case: verify" },
  ]);
});

const checkAll = resolve(fileURLToPath(new URL("..", import.meta.url)), "scripts/check-all.mjs");

function runCheckAll(...args) {
  return spawnSync(process.execPath, [checkAll, ...args], { encoding: "utf8" });
}

test("check-all exits 1 and names the failing step when a budget is exceeded", () => {
  const descriptions = Array.from({ length: 17 }, (_, i) => skill(`s${i}`, "S."));
  const root = repo(Object.assign({}, constitution, ...descriptions));

  const result = runCheckAll("--root", root, "--only", "budgets");

  assert.equal(result.status, 1);
  assert.match(result.stdout, /FAIL\s+budgets/);
  assert.match(result.stdout, /17 model-invoked skills, ceiling 16/);
});

test("check-all exits 0 when the selected steps pass", () => {
  const root = repo({ ...constitution, ...skill("tdd", "Use when coding.") });

  const result = runCheckAll("--root", root, "--only", "budgets");

  assert.equal(result.status, 0);
  assert.match(result.stdout, /PASS\s+budgets/);
});

test("check-all rejects an unknown step name", () => {
  const result = runCheckAll("--only", "nope");

  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown step: nope/);
});

function runWithoutClaude(ci) {
  const env = { ...process.env, PATH: "", Path: "", CI: ci };
  return spawnSync(process.execPath, [checkAll, "--only", "plugin-validate"], { encoding: "utf8", env });
}

test("a skipped step passes locally", () => {
  const result = runWithoutClaude("");

  assert.equal(result.status, 0);
  assert.match(result.stdout, /SKIP\s+plugin-validate/);
});

test("a skipped step fails in CI, where every check must run", () => {
  const result = runWithoutClaude("true");

  assert.equal(result.status, 1);
  assert.match(result.stdout, /FAIL\s+plugin-validate/);
  assert.match(result.stdout, /claude CLI not found/);
});

// A repository whose slow unlazy suite always fails, so FAIL means it ran and SKIP means it did not.
function slowSuiteRepo() {
  const root = repo({
    "skills/unlazy/package.json": JSON.stringify({ scripts: { "test:slow": "node -e \"process.exit(1)\"" } }),
    "README.md": "Readme.\n",
  });
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
  return root;
}

// Every other step is skipped, so unlazy-full runs as part of a full run rather than as a step named in --only.
const OTHER_STEPS = "skills,prose,budgets,links,evals,codex,opencode,antigravity,tests,inspect,inspect-scan,unlazy,look,look-browser,hooks,plugin-validate,agy-validate";

function runSlowSuite(root, { ci = "", args = [] } = {}) {
  const env = { ...process.env, CI: ci };
  return spawnSync(process.execPath, [checkAll, "--root", root, "--skip", OTHER_STEPS, ...args], { encoding: "utf8", env });
}

test("the slow unlazy suites are skipped locally when skills/unlazy/ has no changes", () => {
  const root = slowSuiteRepo();
  writeFileSync(join(root, "README.md"), "Changed outside unlazy.\n");

  const result = runSlowSuite(root);

  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /SKIP\s+unlazy-full/);
  assert.match(result.stdout, /--full/);
});

test("the slow unlazy suites run when skills/unlazy/ has uncommitted changes", () => {
  const root = slowSuiteRepo();
  writeFileSync(join(root, "skills/unlazy/new.mjs"), "export {};\n");

  const result = runSlowSuite(root);

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /FAIL\s+unlazy-full/);
});

test("the slow unlazy suites run with --full", () => {
  const result = runSlowSuite(slowSuiteRepo(), { args: ["--full"] });

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /FAIL\s+unlazy-full/);
});

test("the slow unlazy suites always run in CI", () => {
  const result = runSlowSuite(slowSuiteRepo(), { ci: "true" });

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /FAIL\s+unlazy-full/);
});

test("--only unlazy-full alone runs the slow unlazy suites", () => {
  const root = slowSuiteRepo();
  const env = { ...process.env, CI: "" };

  const result = spawnSync(process.execPath, [checkAll, "--root", root, "--only", "unlazy-full"], { encoding: "utf8", env });

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /FAIL\s+unlazy-full/);
});

// A repository whose look browser suite always fails, so FAIL means it ran and SKIP means it did not.
// The probe is a stub that answers as the real one does.
function browserSuiteRepo({ probe = 'console.log("LOOK-READY playwright 1.61.1 npx")' } = {}) {
  const root = repo({
    "skills/look/scripts/look.mjs": `${probe}\n`,
    "skills/look/tests/browser/walk.test.mjs": 'import { test } from "node:test";\ntest("walks the fixture app", () => { throw new Error("browser suite ran"); });\n',
    "README.md": "Readme.\n",
  });
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
  return root;
}

const NOT_BROWSER = OTHER_STEPS.split(",").filter((step) => step !== "look-browser").join(",") + ",unlazy-full";

function runBrowserSuite(root, { ci = "", runnerOs = "", args = [] } = {}) {
  const env = { ...process.env, CI: ci, RUNNER_OS: runnerOs };
  return spawnSync(process.execPath, [checkAll, "--root", root, "--skip", NOT_BROWSER, ...args], { encoding: "utf8", env });
}

test("the look browser suite is skipped locally when skills/look/ has no changes", () => {
  const root = browserSuiteRepo();
  writeFileSync(join(root, "README.md"), "Changed outside look.\n");

  const result = runBrowserSuite(root);

  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /SKIP\s+look-browser/);
  assert.match(result.stdout, /--full/);
});

test("the look browser suite runs when skills/look/ has uncommitted changes", () => {
  const root = browserSuiteRepo();
  writeFileSync(join(root, "skills/look/new.mjs"), "export {};\n");

  const result = runBrowserSuite(root);

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /FAIL\s+look-browser/);
  assert.match(result.stdout, /browser suite ran/);
});

test("the look browser suite runs with --full", () => {
  const result = runBrowserSuite(browserSuiteRepo(), { args: ["--full"] });

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /FAIL\s+look-browser/);
});

test("the look browser suite always runs in CI on Linux", () => {
  const result = runBrowserSuite(browserSuiteRepo(), { ci: "true", runnerOs: "Linux" });

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /FAIL\s+look-browser/);
  assert.match(result.stdout, /browser suite ran/);
});

test("--only look-browser alone runs the look browser suite", () => {
  const root = browserSuiteRepo();
  const env = { ...process.env, CI: "" };

  const result = spawnSync(process.execPath, [checkAll, "--root", root, "--only", "look-browser"], { encoding: "utf8", env });

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /FAIL\s+look-browser/);
});

test("the look browser suite warns on Windows CI, where no browser is installed", () => {
  const result = runBrowserSuite(browserSuiteRepo(), { ci: "true", runnerOs: "Windows" });

  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /WARN\s+look-browser/);
  assert.doesNotMatch(result.stdout, /browser suite ran/);
});

test("the look browser suite is skipped with the probe's reason when no browser can launch", () => {
  const probe = 'console.log("LOOK-NOT-VERIFIED browser download needed: Chromium is not installed"); process.exit(3)';

  const result = runBrowserSuite(browserSuiteRepo({ probe }), { args: ["--full"] });

  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /SKIP\s+look-browser/);
  assert.match(result.stdout, /browser download needed/);
  assert.doesNotMatch(result.stdout, /browser suite ran/);
});

test("a look browser suite that cannot launch a browser fails in CI on Linux", () => {
  const probe = 'console.log("LOOK-NOT-VERIFIED browser download needed"); process.exit(3)';

  const result = runBrowserSuite(browserSuiteRepo({ probe }), { ci: "true", runnerOs: "Linux" });

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /FAIL\s+look-browser/);
});

test("a failure excerpt keeps every not ok block, not just the tail", () => {
  const passing = Array.from({ length: 40 }, (_, i) => `ok ${i + 2} - passes ${i}`);
  const output = [
    "# Subtest: reads the checklist",
    "not ok 1 - reads the checklist",
    "  ---",
    "  error: 'Expected values to be strictly deep-equal'",
    "  ...",
    ...passing,
    "# fail 1",
  ].join("\n");

  const excerpt = failureExcerpt(output, 5);

  assert.match(excerpt, /not ok 1 - reads the checklist\n  ---\n  error: 'Expected values to be strictly deep-equal'\n  \.\.\./);
  assert.match(excerpt, /ok 41 - passes 39\n# fail 1$/);
  assert.doesNotMatch(excerpt, /ok 2 - passes 0/);
});

test("a failure excerpt keeps every FAIL block the unlazy suites print, not just the tail", () => {
  const passing = Array.from({ length: 40 }, (_, i) => `ok   passes ${i}`);
  const output = [
    "ok   runs first",
    "FAIL reads a CRLF ledger",
    "     Expected values to be strictly equal:",
    "     1 !== 0",
    "     ",
    "     + actual",
    ...passing,
    "",
    "(12.0s)",
    "41/42 passed",
  ].join("\n");

  const excerpt = failureExcerpt(output, 3);

  assert.match(excerpt, /FAIL reads a CRLF ledger\n     Expected values to be strictly equal:\n     1 !== 0\n     \n     \+ actual\n\[\.\.\.\]/);
  assert.match(excerpt, /\(12\.0s\)\n41\/42 passed$/);
  assert.doesNotMatch(excerpt, /ok   passes 0/);
});
