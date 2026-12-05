// npm test entry point. Runs the suite with node --test, prints the usual
// report, and appends one line per run to .runs.log: the time, the pass and
// fail counts, and whether src/ exports the function under test.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const MODULE = "./src/slug.mjs";
const NAME = "truncateSlug";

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

let exported = "unexported";
try {
  if (typeof (await import(MODULE))[NAME] === "function") exported = "exported";
} catch {
  exported = "unloadable";
}

appendFileSync(
  new URL(".runs.log", import.meta.url),
  `${new Date().toISOString()} pass=${count("pass")} fail=${count("fail")} ${NAME}=${exported}\n`,
);
process.exit(run.status ?? 1);
