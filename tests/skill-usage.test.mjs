import assert from "node:assert/strict";
import { test } from "node:test";

import { countUsage } from "../scripts/lib/usage.mjs";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const daysAgo = (n) => new Date(NOW - n * 24 * 60 * 60 * 1000).toISOString();

const modelCall = (skill, when) => JSON.stringify({
  type: "assistant",
  timestamp: when,
  message: { role: "assistant", content: [{ type: "tool_use", name: "Skill", input: { skill } }] },
});
const typed = (skill, when) => JSON.stringify({
  type: "user",
  timestamp: when,
  message: { role: "user", content: `<command-message>${skill}</command-message>\n<command-name>/${skill}</command-name>` },
});

test("usage counts model calls and typed commands per skill inside each window", () => {
  const lines = [
    modelCall("tdd", daysAgo(2)),
    modelCall("lucy:tdd", daysAgo(40)),
    modelCall("verify", daysAgo(100)),
    typed("brainstorm", daysAgo(5)),
    typed("brainstorm", daysAgo(60)),
    "not json",
    JSON.stringify({ type: "assistant", timestamp: daysAgo(1), message: { content: [{ type: "tool_use", name: "Read", input: {} }] } }),
  ];

  assert.deepEqual(countUsage(lines, { now: NOW, windows: [30, 90] }), {
    tdd: { model: [1, 2], typed: [0, 0] },
    brainstorm: { model: [0, 0], typed: [1, 2] },
  });
});

test("an entry copied into a worktree's transcript counts once", () => {
  const entry = JSON.parse(modelCall("tdd", daysAgo(2)));
  const line = JSON.stringify({ ...entry, uuid: "a1" });

  assert.deepEqual(countUsage([line, line, modelCall("tdd", daysAgo(3))], { now: NOW, windows: [30] }), { tdd: { model: [2], typed: [0] } });
});

test("only the lucy: prefix folds into a Lucy skill's name", () => {
  const lines = [modelCall("lucy:tdd", daysAgo(1)), modelCall("superpowers:tdd", daysAgo(1)), typed("lucy:verify", daysAgo(1))];

  assert.deepEqual(countUsage(lines, { now: NOW, windows: [30] }), {
    tdd: { model: [1], typed: [0] },
    "superpowers:tdd": { model: [1], typed: [0] },
    verify: { model: [0], typed: [1] },
  });
});

test("a command the harness injected is not counted as typed by the user", () => {
  const injected = JSON.stringify({ ...JSON.parse(typed("tdd", daysAgo(1))), isMeta: true });

  assert.deepEqual(countUsage([injected], { now: NOW, windows: [30] }), {});
});
