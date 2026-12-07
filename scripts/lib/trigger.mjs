// Helpers for scripts/trigger-eval.mjs: read a trigger case, find the skills a
// harness loaded in its JSON output, grade the case's fires: and silent: tags,
// and clean up after a run.

import { rmSync } from "node:fs";

function jsonLines(text) {
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // Harnesses interleave the odd non-JSON line; it carries no skill load.
    }
  }
  return events;
}

// The arguments for one `opencode run`. OpenCode 2.2.5 dropped --archived and
// rejects any flag it does not know, so each run's session stays in the
// temporary project the run creates.
export function openCodeArgs(model, prompt) {
  return ["run", "--standalone", "--format", "json", "-m", model, prompt];
}

export function parseCase(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  const front = match ? match[1] : "";
  const tags = /^tags:\s*\[([^\]]*)\]/m.exec(front);
  return {
    tags: tags ? tags[1].split(",").map((tag) => tag.trim()).filter(Boolean) : [],
    prompt: (match ? match[2] : text).trim(),
  };
}

// OpenCode `run --format json`: a skill load is a tool_use event whose part.tool is "skill".
export function skillsFromOpenCode(jsonl) {
  return jsonLines(jsonl)
    .filter((event) => event.type === "tool_use" && event.part?.tool === "skill")
    .map((event) => event.part.state?.input?.id)
    .filter(Boolean);
}

// Codex `exec --json` has no skill event: a skill load is a completed shell command
// that names a SKILL.md and returns that file's frontmatter. The output decides,
// because the model may build the path from a variable or guess a wrong one first.
// A skill counts when the command names its own <name>/SKILL.md, or when the
// command returned exactly one SKILL.md (read from inside the skill's directory);
// a peek at many headers through a wildcard loads none of them.
export function skillsFromCodex(jsonl) {
  const names = [];
  for (const event of jsonLines(jsonl)) {
    const item = event.item;
    if (event.type !== "item.completed" || item?.type !== "command_execution") continue;
    const command = String(item.command);
    if (!/SKILL\.md/.test(command)) continue;
    const returned = [...String(item.aggregated_output ?? "").matchAll(/(?:^|\n)---\r?\nname:\s*["']?([\w-]+)/g)].map((m) => m[1]);
    const named = (name) => new RegExp(`${name}[\\\\/]+SKILL\\.md`).test(command);
    names.push(...(returned.length === 1 && !/\*/.test(command) ? returned : returned.filter(named)));
  }
  return names;
}

// Antigravity `agy -p --output-format stream-json` has no skill tool: a skill
// load is a read_file step on <plugin>/skills/<name>/SKILL.md that reached DONE.
// A read the harness denied ends in ERROR and loaded nothing.
export function skillsFromAntigravity(jsonl) {
  return jsonLines(jsonl)
    .map((event) => event.event === "step_update" ? event.step_update : null)
    .filter((step) => step?.step_type === "tool" && step.state === "DONE" && ["read_file", "view_file"].includes(step.tool_name))
    .map((step) => /[\\/]skills[\\/]+([\w-]+)[\\/]+SKILL\.md$/.exec(String(step.tool_info?.parameters?.Path ?? step.tool_info?.parameters?.AbsolutePath ?? ""))?.[1])
    .filter(Boolean);
}

// The loads of skills a model must not invoke on its own (disable-model-invocation).
// A trigger prompt never asks for one, so every such load is unasked.
export function userInvokedLoads(loaded, skills) {
  const userInvoked = new Set(skills.filter((skill) => !skill.modelInvoked).map((skill) => skill.name));
  return loaded.filter((name) => userInvoked.has(name));
}

// A harness error that the run did not recover from: an OpenCode "error" event, a
// Codex "error" or "turn.failed" event with no completed step or turn after it, or
// an Antigravity result whose status is not SUCCESS.
function harnessError(jsonl) {
  let error = null;
  for (const event of jsonLines(jsonl)) {
    if (event.type === "error" || event.type === "turn.failed") error = String(event.error?.message ?? event.message ?? "unknown harness error");
    else if (event.type === "turn.completed" || event.type === "step_finish") error = null;
    else if (event.event === "result") error = event.result?.status === "SUCCESS" ? null : String(event.result?.error ?? event.result?.response ?? `result ${event.result?.status}`);
  }
  return error;
}

// A run that loaded nothing measured nothing when the harness failed: an error
// event it did not recover from, a non-zero or non-numeric exit (missing CLI, spawn
// error, timeout kill), or no output at all. A silent-only case would pass on any
// of these, so the runner retries them and leaves them out of the pass count.
export function runError({ code, stdout, stderr }, loaded) {
  if (loaded.length) return null;
  const event = harnessError(stdout);
  if (event) return event;
  if (code !== 0) return `exit ${code}: ${String(stderr).trim().split(/\r?\n/).pop() || "no stderr"}`;
  return stdout.trim() ? null : "no output";
}

export function gradeCase(tags, loaded, lucySkills) {
  const failures = [];
  for (const tag of tags) {
    const [kind, name] = tag.split(":");
    if (kind === "fires" && !loaded.includes(name)) failures.push(`${name} did not load`);
    if (kind !== "silent") continue;
    const silenced = name === "all-but-unslop" ? lucySkills.filter((skill) => skill !== "unslop") : [name];
    for (const skill of silenced) {
      if (loaded.includes(skill)) failures.push(`${skill} loaded but must stay silent`);
    }
  }
  return { passed: failures.length === 0, failures };
}

// Removes a run's working directory. Windows refuses (EPERM) while a process the
// run started still holds it, and that must not end the whole suite: report it.
export function removeQuietly(dir, rm = rmSync) {
  try {
    rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    return true;
  } catch {
    return false;
  }
}
