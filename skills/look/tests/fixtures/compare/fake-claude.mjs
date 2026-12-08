// A stand-in for `claude -p` for compare-cli.test.mjs. It reads the one
// stream-json user line on stdin, takes the expectation ids from the prompt's
// "- <id>: " lines, and replays the recorded judge-output/claude.jsonl with its
// result line's structured_output replaced.
// FAKE_CLAUDE_MODE: pass | fail | invalid | hang | crash
// FAKE_CLAUDE_LOG: when set, the file that gets one JSON line { argv, cwd } per call

import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const mode = process.env.FAKE_CLAUDE_MODE ?? "pass";

if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() })}\n`);

if (mode === "crash") {
  process.stderr.write("fake crash\n");
  process.exit(1);
}
if (mode === "hang") setInterval(() => {}, 1000);

const lines = createInterface({ input: process.stdin });
lines.once("line", (line) => {
  if (mode === "hang") return;
  const content = JSON.parse(line).message.content;
  const prompt = content.map((part) => part.text ?? "").join("\n");
  const ids = [...prompt.matchAll(/^- (.+?): /gm)].map((match) => match[1]);
  const answer = (id, index) => (mode === "fail" && index === 0
    ? { id, holds: false, actual: "The Generate button is missing", region: "bottom of the card" }
    : { id, holds: true, actual: "as expected", region: "whole screen" });
  const structured = mode === "invalid" ? { answers: [], summary: "none" } : { answers: ids.map(answer), summary: "recorded" };
  const recorded = readFileSync(new URL("./judge-output/claude.jsonl", import.meta.url), "utf8").split(/\r?\n/).filter(Boolean);
  const out = recorded.map((text) => {
    const parsed = JSON.parse(text);
    if (parsed.type === "result") parsed.structured_output = structured;
    return JSON.stringify(parsed);
  });
  process.stdout.write(`${out.join("\n")}\n`);
  process.exit(0);
});
