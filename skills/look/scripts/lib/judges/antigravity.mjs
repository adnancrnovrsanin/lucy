// Judge adapter for the Antigravity CLI (`agy -p`). It runs from a judge-only
// home directory that holds its own sign-in, so it never reads T3 Code's token.
// Both screenshots sit next to the schema in the temp directory and the prompt
// names them with @ references.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const DEFAULT_JUDGE_HOME = path.join(homedir(), ".lucy-judge", "antigravity");

export const tokenPath = (home) => path.join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token");

export function signInCommand(home, agy, platform = process.platform) {
  if (platform === "win32") return `pwsh -NoProfile -Command { $env:HOME = '${home}'; $env:USERPROFILE = '${home}'; $env:AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'; & '${agy}' }`;
  return `HOME='${home}' USERPROFILE='${home}' AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 '${agy}'`;
}

function preflight({ judgeHome, cli }) {
  if (existsSync(tokenPath(judgeHome))) return null;
  return `the Antigravity judge home ${judgeHome} has no sign-in; sign in once with: ${signInCommand(judgeHome, cli)}`.replaceAll("\\", "/");
}

function buildCall({ model, prompt, schema, baseline, candidate, env, judgeHome, timeoutSeconds }) {
  return {
    args: ["--model", model, "--output-format", "json", "--json-schema", "schema.json", "--disable-slash-commands", "--print-timeout", `${timeoutSeconds}s`, "-p", `${prompt}\n\nBASELINE: @baseline.png\nCANDIDATE: @candidate.png`],
    env: { ...env, HOME: judgeHome, USERPROFILE: judgeHome, AGY_CLI_DISABLE_AUTO_UPDATE: "true", AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1", SSH_CONNECTION: "127.0.0.1 0 127.0.0.1 0" },
    stdin: null,
    files: { "baseline.png": baseline, "candidate.png": candidate, "schema.json": JSON.stringify(schema) },
  };
}

function extractAnswer(stdout) {
  let result;
  try {
    result = JSON.parse(stdout);
  } catch {
    throw new Error("no JSON result in the antigravity output");
  }
  if (result === null || typeof result !== "object") throw new Error("no JSON result in the antigravity output");
  if (result.status !== undefined && result.status !== "SUCCESS") {
    const reported = result.error ?? result.response ?? result.status;
    throw new Error(`antigravity reported an error: ${typeof reported === "string" ? reported : JSON.stringify(reported)}`);
  }
  // In print mode agy denies tool calls itself, so a run that tried one still reports one turn.
  if (Array.isArray(result.denied_actions) && result.denied_actions.length > 0) {
    const tools = result.denied_actions.map((action) => action?.display_name ?? action?.action ?? "unknown").join(", ");
    throw new Error(`antigravity tried to use a tool (${tools}), so the Judge did not judge from the images alone`);
  }
  if (typeof result.num_turns === "number" && result.num_turns > 1) throw new Error(`antigravity took ${result.num_turns} turns, so the Judge used a tool`);
  if (result.structured_output === undefined || result.structured_output === null) throw new Error("no structured_output in the antigravity result");
  return result.structured_output;
}

export const antigravity = { host: "antigravity", executable: "agy", flag: "--agy", defaultModel: "gemini-4-neon-medium", preflight, buildCall, extractAnswer };
