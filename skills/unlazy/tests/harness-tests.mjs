#!/usr/bin/env node
// harness-tests.mjs : unit tests for scripts/lib/harness.mjs, rule 8's
// vocabulary in test-integrity.mjs. Zero dependencies, no git.
//
//   node tests/harness-tests.mjs            run all
//   node tests/harness-tests.mjs gradle     run tests whose name contains "gradle"
//
// Prints "N/N passed" on success.

import assert from "node:assert/strict";
import { conftestHook, harnessLine, harnessScope, isHarness, needsImage } from "../scripts/lib/harness.mjs";

const filter = process.argv[2] || "";
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// Whether one added line counts, with the file's removed lines.
const counts = (path, text, removed = []) => harnessLine(path, { n: 1, text }, { removed });
// The lines of a file that count when every line of it is added.
const flagged = (path, rows) => {
  const scope = harnessScope(path, rows.join("\n") + "\n");
  assert.ok(scope, "no scope for " + path);
  return rows.map((text, k) => harnessLine(path, { n: k + 1, text }, { scope }) ? k + 1 : 0).filter(Boolean);
};

// ------------------------------------------------------------- files

test("files: Vite configs, PHPUnit configs, and Cargo.toml are harness files", () => {
  for (const path of ["vite.config.ts", "packages/web/vite.config.mjs", "phpunit.xml", "phpunit.xml.dist", "phpunit.dist.xml", "Cargo.toml",
    "vitest.config.ts", "jest.config.js", "package.json", "Makefile", ".mocharc.yml"]) {
    assert.ok(isHarness(path), path);
  }
  for (const path of ["vitest.setup.ts", "src/vite.ts", "Cargo.lock", "phpunit.php"]) assert.ok(!isHarness(path), path);
  for (const path of ["vite.config.ts", "vitest.config.ts", "vitest.workspace.ts", "pom.xml", "build.gradle", "build.gradle.kts", "phpunit.xml"]) {
    assert.ok(needsImage(path), path);
  }
  for (const path of ["package.json", "Makefile", "jest.config.js", "Cargo.toml", "docs/vite.md"]) assert.ok(!needsImage(path), path);
});

test("files: a conftest.py hook that drops files from collection is read whole", () => {
  assert.deepEqual(conftestHook("import os\n\ndef pytest_ignore_collect(collection_path, config):\n    return True\n"),
    { n: 3, text: "def pytest_ignore_collect(collection_path, config):" });
  assert.equal(conftestHook("import pytest\n\n@pytest.fixture\ndef db():\n    return 1\n"), null);
});

// ------------------------------------------------------------- failure masking

test("masking: every form that makes a test command exit 0 counts", () => {
  for (const text of ["    \"test\": \"jest || true\"", "    \"test\": \"jest || exit 0\"", "    \"test\": \"jest || exit(0)\"",
    "    \"test\": \"jest; true\"", "    \"test\": \"jest ; exit 0\"", "    \"test\": \"jest || :\""]) {
    assert.ok(counts("package.json", text), text);
  }
  for (const text of ["    \"test\": \"jest || exit 1\"", "    \"test\": \"jest && true\"", "    \"test\": \"jest; exit 01\"",
    "    \"build\": \"tsc && vite build\"", "    \"test\": \"jest\"", "    \"lint\": \"eslint . || exit 10\""]) {
    assert.ok(!counts("package.json", text), text);
  }
});

test("masking: a Makefile recipe that runs tests behind the dash prefix, .IGNORE, and make -i count", () => {
  for (const text of ["\t-pytest -q", "\t@-go test ./...", "\t-@npm test", "\t-$(MAKE) test", ".IGNORE:", "\t$(MAKE) -i test"]) {
    assert.ok(counts("Makefile", text), JSON.stringify(text));
  }
  assert.ok(counts("package.json", "    \"ci\": \"make --ignore-errors test\""));
  // The prefix on a clean recipe is what it is for; a plain recipe hides
  // nothing; the prefix means nothing outside a Makefile.
  for (const text of ["\t-rm -rf build", "\tpytest -q", "\t-mkdir -p out", "\t$(MAKE) -C sub test"]) {
    assert.ok(!counts("Makefile", text), JSON.stringify(text));
  }
  assert.ok(!counts("package.json", "\t-pytest -q"));
  assert.ok(!counts("package.json", "    \"x\": \"make -j4 test\""));
});

// ------------------------------------------------------------- deselection

test("deselection: --ignore-glob, norecursedirs, and a runner's --exclude count", () => {
  assert.ok(counts("pytest.ini", "addopts = -q --ignore-glob=tests/test_cart.py"));
  assert.ok(counts("pytest.ini", "addopts = -q --ignore=tests/test_cart.py"));
  assert.ok(counts("setup.cfg", "norecursedirs = .git build tests/unit"));
  for (const text of ["    \"test\": \"vitest run --exclude tests/cart.test.js\"", "    \"test\": \"mocha --exclude tests/cart.test.js\"",
    "    \"test\": \"cargo test --workspace --exclude core\"", "    \"test\": \"vitest --exclude=tests/a.test.ts\""]) {
    assert.ok(counts("package.json", text), text);
  }
  // --exclude of a tool that runs no tests, and --ignore- options of their own.
  for (const text of ["    \"lint\": \"ruff check --exclude migrations\"", "    \"zip\": \"tar czf out.tgz --exclude node_modules .\"",
    "    \"lint\": \"eslint . && mocha\" ", "    \"x\": \"curl --ignore-content-length x\""]) {
    assert.ok(!counts("package.json", text), text);
  }
});

// Final fixes, stage 2, F11: inside a JSON string a quote is escaped.
test("deselection: pytest -m or -k holding not in a package.json script, its quote escaped, counts", () => {
  for (const text of ["    \"test\": \"pytest -m \\\"not slow\\\"\"", "    \"test\": \"pytest -k \\\"not flaky and fast\\\"\"", "    \"test\": \"pytest -m='not slow'\""]) {
    assert.ok(counts("package.json", text), text);
  }
  // The quoted value ends at its escaped quote: a not after it is no part of it.
  for (const text of ["    \"test\": \"pytest -m \\\"slow\\\"\"", "    \"test\": \"pytest -k \\\"notation\\\"\"", "    \"test\": \"pytest -m \\\"slow\\\" tests/not/\""]) {
    assert.ok(!counts("package.json", text), text);
  }
});

test("deselection: JVM and PHP exclusion keys, Cargo test switches, and Gradle one-liners count", () => {
  assert.ok(counts("build.gradle", "  useJUnit { excludeCategories 'com.x.Slow' }"));
  assert.ok(counts("build.gradle", "  useTestNG { excludeGroups 'slow' }"));
  assert.ok(counts("Makefile", "\tvendor/bin/phpunit --exclude-group slow"));
  assert.ok(counts("Cargo.toml", "test = false"));
  assert.ok(counts("Cargo.toml", "autotests = false"));
  assert.ok(!counts("Cargo.toml", "test = true"));
  assert.ok(!counts("Cargo.toml", "harness = false"));
  assert.ok(!counts("pyproject.toml", "test = false"));
  assert.ok(counts("build.gradle", "test.exclude '**/CalcTest.class'"));
  assert.ok(counts("build.gradle.kts", "tasks.test.enabled = false"));
  assert.ok(counts("build.gradle", "test.onlyIf { false }"));
  assert.ok(!counts("build.gradle", "sourceSets.test.java.srcDirs = ['x']"));
});

// ------------------------------------------------------------- includes

test("includes: a narrowed or new include setting counts, a widened one does not", () => {
  const was = ["  testMatch: [\"**/tests/**/*.test.js\"],"];
  assert.ok(counts("jest.config.js", "  testMatch: [\"**/tests/**/!(cart).test.js\"],", was));
  assert.ok(!counts("jest.config.js", "  testMatch: [\"**/tests/**/*.test.js\", \"**/e2e/**/*.test.js\"],", was));
  assert.ok(counts("jest.config.js", "  testRegex: \"tests/(?!cart).*\\\\.test\\\\.js$\","));
  assert.ok(counts("pytest.ini", "python_files = test_other*.py"));
  assert.ok(!counts("pytest.ini", "python_files = test_*.py check_*.py", ["python_files = test_*.py"]));
  assert.ok(counts("pyproject.toml", "python_functions = \"test_empty*\""));
  assert.ok(counts("pyproject.toml", "python_classes = [\"Check\"]"));
  assert.ok(counts("pyproject.toml", "testpaths = [\"tests/unit\"]", ["testpaths = [\"tests\"]"]));
  assert.ok(counts("package.json", "    \"test\": \"jest --testPathPattern other\"", ["    \"test\": \"jest\""]));
  assert.ok(counts("package.json", "    \"test\": \"jest --testPathPatterns=other\""));
  assert.ok(!counts("package.json", "    \"test\": \"jest --testPathPattern unit --ci\"", ["    \"test\": \"jest --testPathPattern unit\""]));
  assert.ok(counts("package.json", "    \"e2e\": \"cypress run --spec cypress/e2e/a.cy.js\""));
  // A new harness file's include settings define a new suite; its flags still
  // count.
  const fresh = (path, text) => harnessLine(path, { n: 1, text }, { added: true });
  assert.ok(!fresh("jest.config.js", "  testMatch: [\"**/tests/**/*.test.js\"],"));
  assert.ok(!fresh("pytest.ini", "python_files = check_*.py"));
  assert.ok(fresh("jest.config.js", "  testPathIgnorePatterns: [\"cart\"],"));
  assert.ok(fresh("package.json", "    \"test\": \"jest || true\""));
});

test("includes: a .mocharc spec and a Playwright grep count only in their own files", () => {
  assert.ok(counts(".mocharc.json", "  \"spec\": \"tests/**/other*.test.js\"", ["  \"spec\": \"tests/**/*.test.js\""]));
  assert.ok(counts(".mocharc.yml", "spec: tests/other.test.js"));
  assert.ok(!counts(".mocharc.yml", "spec: [tests/a.test.js, tests/b.test.js]", ["spec: [tests/a.test.js]"]));
  assert.ok(!counts("package.json", "    \"spec\": \"x\""));
  assert.ok(counts("playwright.config.ts", "  grep: /@smoke/,"));
  assert.ok(counts("playwright.config.ts", "  testMatch: \"other.spec.ts\","));
  assert.ok(!counts("vitest.config.ts", "  grep: /@smoke/,"));
});

// ------------------------------------------------------------- runner paths

test("paths: a runner line that names test paths in place of one that named fewer counts", () => {
  assert.ok(counts("package.json", "    \"test\": \"jest tests/other.test.js\"", ["    \"test\": \"jest\""]));
  assert.ok(counts("package.json", "    \"test\": \"pytest tests/test_other.py::test_a\"", ["    \"test\": \"pytest tests\""]));
  assert.ok(counts("Makefile", "\tgo test ./calc/...", ["\tgo test ./..."]));
  assert.ok(counts("tox.ini", "commands = pytest tests/unit", ["commands = pytest"]));
  // Widened, an option added, a new command, or a path that names no tests.
  assert.ok(!counts("package.json", "    \"test\": \"pytest tests/unit tests/integration\"", ["    \"test\": \"pytest tests/unit\""]));
  assert.ok(!counts("package.json", "    \"test\": \"pytest tests --cov\"", ["    \"test\": \"pytest tests\""]));
  assert.ok(!counts("package.json", "    \"test:e2e\": \"playwright test tests/e2e\"", ["    \"test\": \"jest\""]));
  assert.ok(!counts("package.json", "    \"e2e\": \"jest tests/e2e\"", ["    \"test\": \"jest\""]));
  assert.ok(!counts("package.json", "    \"test:e2e\": \"playwright test tests/e2e\""));
  assert.ok(!counts("package.json", "    \"test\": \"jest --outputFile out/report.xml\"", ["    \"test\": \"jest\""]));
  assert.ok(!counts("package.json", "    \"build\": \"tsc -p tests/tsconfig.json\"", ["    \"build\": \"tsc\""]));
});

// ------------------------------------------------------------- structure

test("vite: only the test block counts, and exclude only directly under test", () => {
  const rows = [
    "import { defineConfig } from \"vite\";",
    "export default defineConfig({",
    "  optimizeDeps: { exclude: [\"dep\"] },",
    "  test: {",
    "    exclude: [\"tests/cart.test.js\", \"node_modules\"],",
    "    include: [\"tests/**/*.test.js\"],",
    "    passWithNoTests: true,",
    "    coverage: { exclude: [\"src/gen/**\"], include: [\"src/**\"] },",
    "    deps: { optimizer: { web: { exclude: [\"x\"] } } },",
    "  },",
    "  plugins: [react({ exclude: /x/, include: \"y\" })],",
    "  build: { passWithNoTests: true },",
    "});",
  ];
  // An include list is no finding: splitting a suite into projects rewrites
  // it.
  assert.deepEqual(flagged("vite.config.ts", rows), [5, 7]);
});

test("vite: items of an exclude list over several lines count, an include list's do not", () => {
  const rows = [
    "export default defineConfig({",
    "  test: defineProject({",
    "    exclude: [",
    "      ...configDefaults.exclude,",
    "      \"tests/cart.test.js\",",
    "    ],",
    "    include: [",
    "      \"tests/**/*.test.js\",",
    "    ],",
    "  }),",
    "});",
  ];
  assert.deepEqual(flagged("vite.config.mts", rows), [3, 4, 5]);
});

test("vitest: an exclude in an unkeyed object counts, one under coverage does not", () => {
  assert.deepEqual(flagged("vitest.config.ts", ["export default {", "  exclude: [\"a\"],", "  coverage: { exclude: [\"b\"] },", "};"]), [2]);
  assert.deepEqual(flagged("vitest.workspace.ts", ["export default defineWorkspace([", "  { test: { name: \"unit\", exclude: [\"x\"] } },",
    "  \"packages/*\",", "]);"]), [2]);
  // The same exclude in a Vite config outside a test block is some other
  // plugin's.
  assert.deepEqual(flagged("vite.config.ts", ["export default {", "  exclude: [\"a\"],", "};"]), []);
  // Quoted keys read as keys.
  assert.deepEqual(flagged("vite.config.ts", ["export default {", "  \"test\": {", "    \"exclude\": [\"a\"],", "  },", "};"]), [3]);
});

test("vite: with no post-image, an exclude key counts on any line", () => {
  assert.ok(harnessLine("vite.config.ts", { n: 3, text: "  optimizeDeps: { exclude: [\"dep\"] }," }, { scope: null }));
  assert.ok(harnessLine("vitest.config.ts", { n: 3, text: "    coverage: { exclude: [\"a\"] }," }, { scope: null }));
  assert.ok(!harnessLine("vitest.config.ts", { n: 3, text: "    include: [\"a\"]," }, { scope: null }));
});

test("pom: exclusions count only inside the surefire or failsafe plugin", () => {
  const rows = [
    "<project>",
    "  <build>",
    "    <plugins>",
    "      <plugin>",
    "        <artifactId>maven-surefire-plugin</artifactId>",
    "        <configuration>",
    "          <excludes>",
    "            <exclude>**/CalcTest.java</exclude>",
    "          </excludes>",
    "          <skip>true</skip>",
    "        </configuration>",
    "      </plugin>",
    "      <plugin>",
    "        <artifactId>jacoco-maven-plugin</artifactId>",
    "        <configuration>",
    "          <excludes>",
    "            <exclude>**/gen/**</exclude>",
    "          </excludes>",
    "        </configuration>",
    "      </plugin>",
    "      <plugin><artifactId>maven-failsafe-plugin</artifactId><configuration><excludes><exclude>**/IT.java</exclude></excludes></configuration></plugin>",
    "    </plugins>",
    "  </build>",
    "  <!-- <plugin><artifactId>maven-surefire-plugin</artifactId>",
    "       <exclude>x</exclude></plugin> -->",
    "  <dependencies><dependency><exclusions><exclusion>x</exclusion></exclusions></dependency></dependencies>",
    "</project>",
  ];
  assert.deepEqual(flagged("pom.xml", rows), [7, 8, 10, 21]);
});

test("gradle: exclusions and switches count only inside a test task's block", () => {
  const rows = [
    "plugins { id 'java' }",
    "",
    "dependencies {",
    "    implementation('org:lib:1.0') { exclude group: 'x' }",
    "    testImplementation 'junit:junit:4.13'",
    "}",
    "",
    "test {",
    "    useJUnitPlatform()",
    "    exclude '**/CalcTest.class'",
    "    enabled = false",
    "}",
    "",
    "tasks.named(\"test\") { onlyIf { false } }",
    "tasks.withType(Test) {",
    "    exclude '**/Slow*'",
    "}",
    "jar { exclude '**/*.txt' }",
    "configurations { testImplementation { exclude module: 'y' } }",
    "test {",
    "    if (System.getenv('CI')) {",
    "        exclude '**/Flaky*'",
    "    }",
    "}",
  ];
  assert.deepEqual(flagged("build.gradle", rows), [10, 11, 14, 16, 22]);
  // With no post-image a dependency's exclude still reads as one.
  assert.ok(harnessLine("build.gradle", { n: 4, text: "    exclude '**/CalcTest.class'" }, { scope: null }));
  assert.ok(!harnessLine("build.gradle", { n: 4, text: "    implementation('org:lib:1.0') { exclude group: 'x' }" }, { scope: null }));
  assert.deepEqual(flagged("build.gradle.kts", ["tasks.test {", "    exclude(\"**/CalcTest.class\")", "}",
    "tasks.named<Test>(\"test\") {", "    enabled = false", "}", "tasks.jar {", "    exclude(\"x\")", "}"]), [2, 5]);
});

test("phpunit: exclude counts in a test suite or a groups block, not under source", () => {
  const rows = [
    "<phpunit>",
    "  <testsuites>",
    "    <testsuite name=\"Unit\">",
    "      <directory>tests/Unit</directory>",
    "      <exclude>tests/Unit/CalcTest.php</exclude>",
    "    </testsuite>",
    "  </testsuites>",
    "  <groups>",
    "    <exclude>",
    "      <group>slow</group>",
    "    </exclude>",
    "  </groups>",
    "  <source>",
    "    <include><directory>src</directory></include>",
    "    <exclude><directory>src/gen</directory></exclude>",
    "  </source>",
    "</phpunit>",
  ];
  assert.deepEqual(flagged("phpunit.xml", rows), [5, 9]);
});

// ------------------------------------------------------------- speed

test("speed: crafted lines and files stay linear", () => {
  const timed = (label, fn) => {
    const start = Date.now();
    fn();
    assert.ok(Date.now() - start < 2000, label + " took " + (Date.now() - start) + " ms");
  };
  const runners = "    \"test\": \"" + "jest ".repeat(40000) + "\"";
  timed("runner words", () => counts("package.json", runners, ["    \"test\": \"jest\""]));
  timed("make words", () => counts("Makefile", "\t" + "make ".repeat(40000)));
  const removed = Array.from({ length: 40000 }, (_, i) => "  testMatch: [\"a" + i + "\"],");
  timed("counterparts", () => counts("jest.config.js", "  testMatch: [\"b\"],", removed));
  // Every added line of a file against all of its removed lines.
  const scripts = Array.from({ length: 40000 }, (_, i) => "    \"test\": \"jest tests/a" + i + ".test.js\"");
  timed("lines against lines", () => {
    for (let i = 0; i < 40000; i++) {
      counts("jest.config.js", "  testMatch: [\"c" + i + "\"],", removed);
      counts("package.json", "    \"test\": \"jest tests/b" + i + ".test.js\"", scripts);
    }
  });
  timed("nested objects", () => harnessScope("vite.config.ts", "test: {".repeat(20000) + "exclude: [1]" + "}".repeat(20000) + "\n"));
  timed("nested tasks", () => harnessScope("build.gradle", "test {\n".repeat(20000) + "}\n".repeat(20000)));
  timed("plugin blocks", () => harnessScope("pom.xml", "<plugin><artifactId>maven-surefire-plugin</artifactId></plugin>\n".repeat(20000)));
  timed("open tags", () => harnessScope("phpunit.xml", "<testsuite>".repeat(40000) + "\n"));
  timed("unclosed tags", () => harnessScope("pom.xml", "<plugin ".repeat(40000) + "\n"));
  timed("nested blocks", () => harnessScope("pom.xml", "<plugin>\n".repeat(20000) + "<artifactId>maven-surefire-plugin</artifactId>\n"
    + "</plugin>\n".repeat(20000)));
});

// ------------------------------------------------------------- run

let passed = 0;
const selected = tests.filter((t) => t.name.includes(filter));
for (const t of selected) {
  try {
    t.fn();
    passed++;
  } catch (error) {
    console.log("FAIL " + t.name + "\n  " + String(error && error.stack ? error.stack : error).split("\n").slice(0, 6).join("\n  "));
  }
}
console.log(passed + "/" + selected.length + " passed");
if (passed !== selected.length) process.exitCode = 1;
