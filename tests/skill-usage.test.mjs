import assert from "node:assert/strict";
import { test } from "node:test";

import { antigravityEvents, claudeEvents, codexEvents, openCodeEvents, tally } from "../scripts/lib/usage.mjs";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n) => new Date(NOW - n * DAY).toISOString();

const modelCall = (skill, when, sessionId = "s1") => JSON.stringify({
  type: "assistant",
  sessionId,
  timestamp: when,
  message: { role: "assistant", content: [{ type: "tool_use", name: "Skill", input: { skill } }] },
});
const typed = (skill, when, sessionId = "s1") => JSON.stringify({
  type: "user",
  sessionId,
  timestamp: when,
  message: { role: "user", content: `<command-message>${skill}</command-message>\n<command-name>/${skill}</command-name>` },
});
const loaded = (path, when, sessionId = "s1") => JSON.stringify({
  type: "user",
  isMeta: true,
  sessionId,
  timestamp: when,
  message: { role: "user", content: [{ type: "text", text: `Base directory for this skill: ${path}\n\n# Skill` }] },
});
const names = (events) => events.map((e) => e.name).sort();

test("tally counts distinct sessions per skill inside each window", () => {
  const events = [
    { session: "a", time: NOW - 2 * DAY, name: "tdd" },
    { session: "a", time: NOW - 3 * DAY, name: "tdd" },
    { session: "b", time: NOW - 40 * DAY, name: "tdd" },
    { session: "c", time: NOW - 100 * DAY, name: "tdd" },
    { session: "c", time: NOW + DAY, name: "verify" },
  ];

  assert.deepEqual(tally(events, { now: NOW, windows: [30, 90] }), { tdd: [1, 2] });
});

test("Claude Code: a Skill call, a typed command, and a load marker each mark the session", () => {
  const lines = [
    modelCall("lucy:tdd", daysAgo(2), "a"),
    typed("brainstorm", daysAgo(5), "b"),
    loaded("/Users/x/.claude/skills/diagnose", daysAgo(1), "c"),
    loaded("C:\\Users\\x\\.claude\\skills\\verify", daysAgo(1), "c"),
    "not json",
    JSON.stringify({ type: "assistant", sessionId: "d", timestamp: daysAgo(1), message: { content: [{ type: "tool_use", name: "Read", input: {} }] } }),
  ];

  assert.deepEqual(names(claudeEvents(lines)), ["brainstorm", "diagnose", "tdd", "verify"]);
  assert.deepEqual(claudeEvents([typed("brainstorm", daysAgo(5), "b")]), [{ session: "b", time: NOW - 5 * DAY, name: "brainstorm" }]);
});

test("Claude Code: only the lucy: prefix folds, and another plugin's skill directory is not Lucy's", () => {
  const lines = [
    modelCall("superpowers:tdd", daysAgo(1)),
    loaded("/Users/x/.claude/plugins/cache/official/superpowers/1.0/skills/tdd", daysAgo(1)),
    loaded("/Users/x/.claude/plugins/cache/lucy/lucy/0.6.0/skills/verify", daysAgo(1)),
  ];

  assert.deepEqual(names(claudeEvents(lines)), ["superpowers:tdd", "verify"]);
});

test("Claude Code: a command the harness injected is not typed, and a worktree copy counts once", () => {
  const injected = JSON.stringify({ ...JSON.parse(typed("tdd", daysAgo(1))), isMeta: true });
  const copy = JSON.stringify({ ...JSON.parse(modelCall("verify", daysAgo(2))), uuid: "u1" });

  assert.deepEqual(names(claudeEvents([injected, copy, copy])), ["verify"]);
});

test("OpenCode: skill tool calls and skills attached to a typed message", () => {
  const rows = [
    { session_id: "a", type: "assistant", time_created: NOW - DAY, data: JSON.stringify({ content: [
      { type: "tool", name: "skill", state: { input: { id: "review-changes" } } },
      { type: "tool", name: "bash", state: { input: { command: "ls" } } },
      { type: "reasoning", text: "then load skills/tdd/SKILL.md" },
    ] }) },
    { session_id: "b", type: "user", time_created: NOW - 2 * DAY, data: JSON.stringify({ text: "$execute plan.md", skills: [{ id: "execute", name: "execute" }] }) },
    { session_id: "c", type: "assistant", time_created: NOW - DAY, data: "{broken" },
  ];

  assert.deepEqual(openCodeEvents(rows), [
    { session: "a", time: NOW - DAY, name: "review-changes" },
    { session: "b", time: NOW - 2 * DAY, name: "execute" },
  ]);
});

test("Codex: a session that reads a Lucy SKILL.md uses the skill, another skill tree does not count", () => {
  const lines = [
    JSON.stringify({ timestamp: daysAgo(3), type: "session_meta", payload: { id: "cx1" } }),
    JSON.stringify({ type: "response_item", payload: { output: "cat /Users/x/.codex/plugins/cache/lucy-codex/lucy/0.6.0/skills/verify/SKILL.md" } }),
    JSON.stringify({ type: "response_item", payload: { output: "sed -n 1,80p C:\\\\Users\\\\x\\\\Projects\\\\lucy\\\\skills\\\\unslop\\\\SKILL.md" } }),
    JSON.stringify({ type: "response_item", payload: { output: "cat /Users/x/.agents/skills/tdd/SKILL.md" } }),
  ];

  const events = codexEvents(lines);
  assert.deepEqual(names(events), ["unslop", "verify"]);
  assert.ok(events.every((e) => e.session === "cx1" && e.time === NOW - 3 * DAY));
});

test("Antigravity: a step payload naming a Lucy SKILL.md path marks the conversation", () => {
  const blobs = [
    Buffer.from("\u0012\u0004view\u001a/Users/x/.gemini/config/plugins/lucy/skills/brainstorm/SKILL.md\u0000"),
    Buffer.from("/Users/x/.gemini/skills/tdd/SKILL.md"),
    null,
  ];

  assert.deepEqual(antigravityEvents("conv1", NOW - DAY, blobs), [{ session: "conv1", time: NOW - DAY, name: "brainstorm" }]);
});
