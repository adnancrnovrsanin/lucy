import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { gradeCase, openCodeArgs, parseCase, removeQuietly, runError, skillsFromAntigravity, skillsFromCodex, skillsFromOpenCode, userInvokedLoads } from "../scripts/lib/trigger.mjs";

// Streams `agy -p --output-format stream-json --sandbox` printed on 2026-12-07,
// cut to tool steps and the result (tests/fixtures/antigravity/).
const agyStream = (name) => readFileSync(new URL(`./fixtures/antigravity/stream-${name}.jsonl`, import.meta.url), "utf8");

const LUCY = ["diagnose", "tdd", "unslop", "verify"];

test("a trigger case yields its tags and its prompt", () => {
  const text = '---\ndescription: "A diagnose request."\ntags: [trigger, fires:diagnose, silent:tdd]\nruns: 3\n---\nOur tests fail on CI.\n';

  assert.deepEqual(parseCase(text), { tags: ["trigger", "fires:diagnose", "silent:tdd"], prompt: "Our tests fail on CI." });
});

test("OpenCode skill loads come from tool_use events whose tool is skill", () => {
  const events = [
    { type: "step_start", part: { type: "step-start" } },
    { type: "tool_use", part: { type: "tool", tool: "skill", state: { status: "completed", input: { id: "verify" } } } },
    { type: "tool_use", part: { type: "tool", tool: "read", state: { status: "completed", input: { filePath: "skills/tdd/SKILL.md" } } } },
    { type: "text", part: { type: "text", text: "Done." } },
  ];

  assert.deepEqual(skillsFromOpenCode(events.map((e) => JSON.stringify(e)).join("\n")), ["verify"]);
});

const skillFile = (name) => `---\r\nname: ${name}\r\ndescription: "Use when it applies."\r\n---\r\n\r\n# ${name}\r\n`;
const command = (text, output) => ({ type: "item.completed", item: { type: "command_execution", command: text, aggregated_output: output } });
const codex = (events) => events.map((e) => JSON.stringify(e)).join("\n");

test("Codex skill loads come from completed commands that return a SKILL.md", () => {
  const events = [
    { type: "thread.started" },
    { type: "item.started", item: { type: "command_execution", command: "Get-Content -Raw 'C:\\x\\skills\\tdd\\SKILL.md'" } },
    command("pwsh -Command \"Get-Content -Raw 'C:\\Users\\me\\.codex\\plugins\\cache\\lucy-codex\\lucy\\0.6.0\\skills\\verify\\SKILL.md'\"", skillFile("verify")),
    command("cat /home/me/.codex/plugins/cache/lucy-codex/lucy/0.6.0/skills/diagnose/SKILL.md", skillFile("diagnose").replaceAll("\r\n", "\n")),
    { type: "item.completed", item: { type: "agent_message", text: "skills/unslop/SKILL.md is not a read" } },
  ];

  assert.deepEqual(skillsFromCodex(codex(events)), ["verify", "diagnose"]);
});

test("a Codex read counts by what it returned, not by the path it typed", () => {
  const events = [
    // A guessed path that does not exist returns no skill.
    command("Get-Content 'C:\\Users\\me\\.agents\\skills\\lucy\\craft\\SKILL.md'", "Get-Content: Cannot find path 'C:\\Users\\me\\.agents\\skills\\lucy\\craft\\SKILL.md'"),
    // A path built from a variable still returns both skills it read.
    command("$p='C:\\Users\\me\\.codex\\plugins\\cache\\lucy-codex\\lucy\\0.6.0\\skills'; Get-Content (Join-Path $p 'craft\\SKILL.md'); Get-Content (Join-Path $p 'tdd\\SKILL.md')", `${skillFile("craft")}\n---TDD---\n${skillFile("tdd")}`),
    // Frontmatter from a file that is not a SKILL.md is not a skill load.
    command("Get-Content docs/adr/0001.md", skillFile("verify")),
  ];

  assert.deepEqual(skillsFromCodex(codex(events)), ["craft", "tdd"]);
});

test("a Codex peek at many SKILL.md headers loads none of them", () => {
  const peek = command("Get-Content -TotalCount 3 C:\\x\\skills\\*\\SKILL.md", `${skillFile("tdd")}${skillFile("verify")}`);
  const fromSkillDir = command("Set-Location C:\\x\\skills\\diagnose; Get-Content -Raw SKILL.md", skillFile("diagnose"));

  assert.deepEqual(skillsFromCodex(codex([peek])), []);
  assert.deepEqual(skillsFromCodex(codex([fromSkillDir])), ["diagnose"]);
});

test("a fires tag passes only when that skill loaded", () => {
  assert.deepEqual(gradeCase(["trigger", "fires:diagnose"], ["diagnose"], LUCY), { passed: true, failures: [] });
  assert.deepEqual(gradeCase(["trigger", "fires:diagnose"], ["tdd"], LUCY), { passed: false, failures: ["diagnose did not load"] });
});

test("a silent tag fails when that skill loaded", () => {
  assert.deepEqual(gradeCase(["trigger", "fires:diagnose", "silent:tdd"], ["diagnose", "tdd"], LUCY), {
    passed: false,
    failures: ["tdd loaded but must stay silent"],
  });
});

test("silent:all-but-unslop fails on any Lucy skill except unslop", () => {
  const tags = ["trigger", "silent:all-but-unslop"];

  assert.deepEqual(gradeCase(tags, ["unslop", "frontend-design"], LUCY), { passed: true, failures: [] });
  assert.deepEqual(gradeCase(tags, ["verify"], LUCY), { passed: false, failures: ["verify loaded but must stay silent"] });
});

test("a run directory that Windows keeps locked is reported, not thrown", () => {
  const locked = () => {
    throw Object.assign(new Error("EPERM, Permission denied"), { code: "EPERM" });
  };

  assert.equal(removeQuietly("C:/Temp/lucy-trigger-x", locked), false);
  assert.equal(removeQuietly("C:/Temp/lucy-trigger-y", () => {}), true);
});

test("a run that measured nothing is an error, not a model that loaded nothing", () => {
  const lines = codex;
  const answered = lines([{ type: "step_start" }, { type: "text", part: { type: "text", text: "The workspace is empty." } }, { type: "step_finish" }]);
  const dropped = lines([{ type: "step_start" }, { type: "error", error: { type: "unknown", message: "Transport: ECONNRESET: The socket connection was closed unexpectedly." } }]);
  const failedTurn = lines([{ type: "thread.started" }, { type: "turn.failed", error: { message: "stream disconnected before completion" } }]);
  const recovered = lines([{ type: "thread.started" }, { type: "error", message: "Reconnecting... 1/5" }, { type: "item.completed", item: { type: "agent_message", text: "Done." } }, { type: "turn.completed" }]);

  assert.equal(runError({ code: 0, stdout: answered, stderr: "" }, []), null);
  assert.equal(runError({ code: 0, stdout: recovered, stderr: "" }, []), null);
  assert.equal(runError({ code: 1, stdout: dropped, stderr: "" }, []), "Transport: ECONNRESET: The socket connection was closed unexpectedly.");
  assert.equal(runError({ code: 1, stdout: failedTurn, stderr: "" }, []), "stream disconnected before completion");
  assert.equal(runError({ code: 1, stdout: "", stderr: "'codex' is not recognized as an internal or external command,\r\n" }, []), "exit 1: 'codex' is not recognized as an internal or external command,");
  assert.equal(runError({ code: "spawn error: spawn opencode ENOENT", stdout: "", stderr: "" }, []), "exit spawn error: spawn opencode ENOENT: no stderr");
  assert.equal(runError({ code: null, stdout: "", stderr: "" }, []), "exit null: no stderr");
  assert.equal(runError({ code: 0, stdout: "", stderr: "" }, []), "no output");
  // Once a skill loaded, the run measured what it had to, whatever happened after.
  assert.equal(runError({ code: 1, stdout: dropped, stderr: "" }, ["grilling"]), null);
});

test("Antigravity skill loads are read_file steps on a SKILL.md that finished", () => {
  assert.deepEqual(skillsFromAntigravity(agyStream("model-invoked")), ["diagnose"]);
  assert.deepEqual(skillsFromAntigravity(agyStream("user-invoked")), ["idea", "grilling"]);
  // --mode plan denies the read: the step ends in ERROR, so nothing loaded.
  assert.deepEqual(skillsFromAntigravity(agyStream("denied-read")), []);
});

test("an Antigravity read counts once per finished step, with either path separator", () => {
  const step = (state, path, name = "read_file") => JSON.stringify({ event: "step_update", step_update: { state, step_type: "tool", tool_name: name, tool_info: { name, parameters: { Path: path } } } });
  const stream = [
    step("ACTIVE", "/p/lucy/skills/tdd/SKILL.md"),
    step("DONE", "/p/lucy/skills/tdd/SKILL.md"),
    step("DONE", "C:\\Users\\x\\.gemini\\config\\plugins\\lucy\\skills\\verify\\SKILL.md"),
    step("DONE", "/p/lucy/skills/tdd/references/notes.md"),
    step("DONE", "/p/lucy/skills/diagnose/SKILL.md", "view_file"),
  ].join("\n");
  assert.deepEqual(skillsFromAntigravity(stream), ["tdd", "verify", "diagnose"]);
});

test("an Antigravity run whose result is not SUCCESS is a harness error", () => {
  const failed = JSON.stringify({ event: "result", result: { status: "ERROR", error: "quota exhausted" } });
  assert.equal(runError({ code: 1, stdout: failed, stderr: "" }, []), "quota exhausted");
  assert.equal(runError({ code: 0, stdout: agyStream("denied-read"), stderr: "" }, []), null);
});

test("user-invoked loads are the loaded skills a model must not invoke", () => {
  const skills = [{ name: "idea", modelInvoked: false }, { name: "grilling", modelInvoked: true }, { name: "plan", modelInvoked: false }];
  assert.deepEqual(userInvokedLoads(["idea", "grilling", "idea"], skills), ["idea", "idea"]);
  assert.deepEqual(userInvokedLoads(["grilling"], skills), []);
});

// OpenCode 2.2.5 rejects an unknown flag before it runs anything, so one stale
// flag turns every run into a usage error.
test("OpenCode runs use only flags opencode run accepts in 2.2.5", () => {
  const args = openCodeArgs("opencode-go/m", "Our tests fail on CI.");
  const accepted = new Set(["run", "--standalone", "--format", "-m"]);
  assert.deepEqual(args.filter((a) => a.startsWith("-") || a === "run").filter((a) => !accepted.has(a)), []);
  assert.deepEqual(args.slice(-1), ["Our tests fail on CI."]);
  assert.equal(args[args.indexOf("-m") + 1], "opencode-go/m");
  assert.equal(args[args.indexOf("--format") + 1], "json");
});
