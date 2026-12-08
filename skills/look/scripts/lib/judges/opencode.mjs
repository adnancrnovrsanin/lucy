// Judge adapter for `opencode run --standalone`. It runs with an empty config
// home, no Claude Code files, and no project config, and attaches both
// screenshots as files. OpenCode enforces no schema, so the answer is the JSON
// object in the model's final text.

import { join } from "node:path";

function buildCall({ model, prompt, baseline, candidate, dir, env }) {
  return {
    args: ["run", "--standalone", "--archived", "-m", model, "--format", "json", "-f", "baseline.png", "-f", "candidate.png", "--", prompt],
    env: {
      ...env,
      XDG_CONFIG_HOME: join(dir, "xdg-config"),
      OPENCODE_DISABLE_CLAUDE_CODE: "1",
      OPENCODE_DISABLE_PROJECT_CONFIG: "1",
      OPENCODE_DISABLE_AUTOUPDATE: "1",
    },
    stdin: null,
    files: { "baseline.png": baseline, "candidate.png": candidate },
    dirs: ["xdg-config"],
  };
}

function extractAnswer(stdout) {
  let text = null;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event !== null && typeof event === "object" && event.type === "text" && typeof event.part?.text === "string") text = event.part.text;
  }
  if (text === null) throw new Error("no text in the opencode output");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end < start) throw new Error("no JSON object in the opencode answer");
  return JSON.parse(text.slice(start, end + 1));
}

export const opencode = { host: "opencode", executable: "opencode", flag: "--opencode", defaultModel: null, buildCall, extractAnswer };
