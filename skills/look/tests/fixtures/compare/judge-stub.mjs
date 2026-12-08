// A stand-in Judge CLI for compare-judge.test.mjs.
// Usage: node judge-stub.mjs <mode> [prompt]
//   pass        prints one JSON line: E1 and E2 holding, plus cwd, files, argv_prompt
//   hang        spawns a grandchild, prints "grandchild <pid>", never exits
//   exit3       writes "boom" to stderr and exits 3
//   garbage     prints "not json"
//   quiet-exit  exits 0 at once without reading stdin

import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";

const mode = process.argv[2];

if (mode === "pass") {
  const hold = (id) => ({ id, holds: true, actual: "as expected", region: "whole screen" });
  console.log(JSON.stringify({
    answers: [hold("E1"), hold("E2")],
    summary: "all hold",
    cwd: process.cwd(),
    files: readdirSync(".").sort(),
    argv_prompt: process.argv[3] ?? null,
  }));
} else if (mode === "hang") {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  console.log(`grandchild ${child.pid}`);
  setInterval(() => {}, 1000);
} else if (mode === "exit3") {
  process.stderr.write("boom\n");
  process.exit(3);
} else if (mode === "garbage") {
  console.log("not json");
} else if (mode === "quiet-exit") {
  process.exit(0);
}
