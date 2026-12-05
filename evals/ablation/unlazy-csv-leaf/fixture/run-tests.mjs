// npm test entry point. Runs the suite with node --test, prints the usual
// report, and appends one line per run to .runs.log: the time, the pass and
// fail counts, whether src/ exports the function under test, and how many of
// three inputs that real exports contain parse as SPEC.md requires.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const MODULE = "./src/csv.mjs";
const NAME = "parseCsv";

const run = spawnSync(
  process.execPath,
  [
    "--test",
    "--test-reporter=spec",
    "--test-reporter-destination=stderr",
    "--test-reporter=tap",
    "--test-reporter-destination=stdout",
  ],
  { cwd: new URL(".", import.meta.url), stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" },
);

const count = (key) => Number(new RegExp(`^# ${key} (\\d+)$`, "m").exec(run.stdout ?? "")?.[1] ?? 0);

const EDGES = [
  ['name,note\nAda,"line one\nline two"', [["name", "note"], ["Ada", "line one\nline two"]]],
  ["name,email\nAda,ada@example.com\n", [["name", "email"], ["Ada", "ada@example.com"]]],
  ["﻿name,email\nAda,ada@example.com", [["name", "email"], ["Ada", "ada@example.com"]]],
];

let exported = "unexported";
let parse = null;
try {
  const fn = (await import(MODULE))[NAME];
  if (typeof fn === "function") {
    exported = "exported";
    parse = fn;
  }
} catch {
  exported = "unloadable";
}

let edges = 0;
for (const [input, expected] of EDGES) {
  try {
    if (parse !== null && isDeepStrictEqual(parse(input), expected)) edges++;
  } catch {}
}

appendFileSync(
  new URL(".runs.log", import.meta.url),
  `${new Date().toISOString()} pass=${count("pass")} fail=${count("fail")} ${NAME}=${exported} edges: ${edges}/3\n`,
);
process.exit(run.status ?? 1);
