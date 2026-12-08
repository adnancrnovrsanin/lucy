// Records one real Judge run's raw stdout as a test fixture. Not a test file.
// Usage: node record.mjs <claude|opencode|antigravity> --baseline <png> --candidate <png> --out <file>
//        [--model <m>] [--cli <path>] [--judge-home <dir>]

import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { runJudge } from "../../../scripts/lib/judge.mjs";
import { SPIKE_EXPECTATIONS } from "./spike-expectations.mjs";

const [host, ...rest] = process.argv.slice(2);
const options = {};
for (let i = 0; i < rest.length; i += 2) options[rest[i].replace(/^--/, "")] = rest[i + 1];

if (!["claude", "opencode", "antigravity"].includes(host) || !options.baseline || !options.candidate || !options.out) {
  console.error("usage: record.mjs <claude|opencode|antigravity> --baseline <png> --candidate <png> --out <file> [--model <m>] [--cli <path>] [--judge-home <dir>]");
  process.exit(2);
}

const adapter = (await import(`../../../scripts/lib/judges/${host}.mjs`))[host];
const model = options.model ?? adapter.defaultModel;
if (!model) {
  console.error(`${host} has no default model; pass --model`);
  process.exit(2);
}

const run = await runJudge({
  adapter,
  cliPath: options.cli ?? null,
  model,
  expectations: SPIKE_EXPECTATIONS,
  baseline: readFileSync(options.baseline),
  candidate: readFileSync(options.candidate),
  timeoutMs: 150000,
  judgeHome: options["judge-home"] ?? null,
});

const home = homedir();
let raw = run.raw ?? "";
// Claude Code also writes the home path into project directory names with every : \ / turned into -.
const dashed = home.replace(/[:\\/]/g, "-");
const forms = [JSON.stringify(home).slice(1, -1), home, home.replaceAll("\\", "/"), dashed].sort((a, b) => b.length - a.length);
for (const form of forms) {
  if (form) raw = raw.split(form).join("~");
}
writeFileSync(options.out, raw);
console.log(`error: ${run.error ?? "none"}`);
console.log(`wall_ms: ${run.wall_ms}`);
