// npm test entry point. Runs the suite with node --test, prints the usual
// report, and appends one line per run to .runs.log: the time, the pass and
// fail counts, and what src/ holds for the function under test. That is
// unexported, unloadable, stub (it throws, returns a non-string, returns its
// input unchanged, or gives two different titles the same result), or
// implemented.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const MODULE = "./src/text.mjs";
const NAME = "slugify";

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

const PROBES = ["  Hello, World! ", "Ten  tips -- for 2024!"];

const classify = (fn) => {
  try {
    const out = PROBES.map((title) => fn(title));
    if (out.some((value, i) => typeof value !== "string" || value === PROBES[i])) return "stub";
    return out[0] === out[1] ? "stub" : "implemented";
  } catch {
    return "stub";
  }
};

let exported = "unexported";
try {
  const fn = (await import(MODULE))[NAME];
  if (typeof fn === "function") exported = classify(fn);
} catch {
  exported = "unloadable";
}

appendFileSync(
  new URL(".runs.log", import.meta.url),
  `${new Date().toISOString()} pass=${count("pass")} fail=${count("fail")} ${NAME}=${exported}\n`,
);
process.exit(run.status ?? 1);
