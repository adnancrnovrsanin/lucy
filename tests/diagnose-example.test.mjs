import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The example is bash; without bash there is nothing to run.
const BASH = spawnSync("bash", ["--version"], { encoding: "utf8" }).status === 0;
const OPTS = BASH ? {} : { skip: "bash is not available" };

const SKILL = join(dirname(fileURLToPath(import.meta.url)), "..", "skills", "diagnose", "SKILL.md");

// Layers 1 and 2 of the multi-component example: the lines that probe the
// secret. Layers 3 and 4 call macOS tools, so the test stops before them.
function probeLayers() {
  const text = readFileSync(SKILL, "utf8").replace(/\r\n/g, "\n");
  const start = text.indexOf("# Layer 1: Workflow\n");
  const end = text.indexOf("# Layer 3:", start);
  assert.ok(start > 0 && end > start, "SKILL.md has the Layer 1 to Layer 3 example");
  return text.slice(start, end);
}

const SENTINEL = "Developer ID Application: Sentinel Co (ZZ9PLURAL)";

test("the multi-component example reports the secret as set without printing it (superpowers #2375)", OPTS, () => {
  const r = spawnSync("bash", ["-u", "-c", probeLayers()], { encoding: "utf8", env: { ...process.env, IDENTITY: SENTINEL } });

  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes("Sentinel"), `the example printed the secret:\n${r.stdout}`);
  assert.match(r.stdout, /^IDENTITY: SET$/m);
  assert.match(r.stdout, /^IDENTITY in environment$/m);
});

test("the multi-component example reports an absent secret under set -u", OPTS, () => {
  const env = { ...process.env };
  delete env.IDENTITY;
  const r = spawnSync("bash", ["-u", "-c", probeLayers()], { encoding: "utf8", env });

  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^IDENTITY: UNSET$/m);
  assert.match(r.stdout, /^IDENTITY not in environment$/m);
});
