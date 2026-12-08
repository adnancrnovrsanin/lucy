// Look runs live in <scenario dir>/runs/<UTC time>/. Names sort as times, so
// the newest run is the last name. A judged run holds verdict.md.

import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;
export const KEEP_RUNS = 5;

export function runName(date) {
  return date.toISOString().replace(/[:.]/g, "-");
}

function nameToDate(name) {
  const [day, time] = name.split("T");
  const [h, m, s, ms] = time.slice(0, -1).split("-");
  return new Date(`${day}T${h}:${m}:${s}.${ms}Z`);
}

export function listRuns(scenarioDir) {
  const runs = join(scenarioDir, "runs");
  if (!existsSync(runs)) return [];
  return readdirSync(runs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && NAME.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .map((name) => ({ name, dir: join(runs, name), judged: existsSync(join(runs, name, "verdict.md")) }));
}

export function newestRun(scenarioDir) {
  return listRuns(scenarioDir).at(-1) ?? null;
}

export function newestJudgedRun(scenarioDir) {
  return listRuns(scenarioDir).filter((run) => run.judged).at(-1) ?? null;
}

// A clock behind the newest run still yields a name that sorts after it.
export function createRunDir(scenarioDir, now = new Date()) {
  const newest = newestRun(scenarioDir);
  let date = now;
  if (newest && runName(date) <= newest.name) date = new Date(nameToDate(newest.name).getTime() + 1);
  const name = runName(date);
  const dir = join(scenarioDir, "runs", name);
  mkdirSync(dir, { recursive: true });
  return { name, dir };
}

export function pruneRuns(scenarioDir, keep = KEEP_RUNS) {
  const runs = listRuns(scenarioDir);
  const judged = runs.filter((run) => run.judged).at(-1);
  const kept = new Set(runs.slice(-keep).map((run) => run.name));
  if (judged) kept.add(judged.name);
  for (const run of runs) if (!kept.has(run.name)) rmSync(run.dir, { recursive: true, force: true });
}
