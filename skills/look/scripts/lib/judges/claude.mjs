// Judge adapter for headless Claude Code (`claude -p`). It loads no settings,
// tools, slash commands, MCP servers, or session, and sends both screenshots
// in one stream-json user message.

const image = (buffer) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: buffer.toString("base64") } });

function buildCall({ model, prompt, schema, baseline, candidate, env }) {
  const message = {
    type: "user",
    message: {
      role: "user",
      content: [
        { type: "text", text: "BASELINE (baseline.png):" },
        image(baseline),
        { type: "text", text: "CANDIDATE (candidate.png):" },
        image(candidate),
        { type: "text", text: prompt },
      ],
    },
  };
  return {
    args: ["-p", "--model", model, "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--json-schema", JSON.stringify(schema), "--tools", "", "--disable-slash-commands", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence"],
    env,
    stdin: `${JSON.stringify(message)}\n`,
    files: {},
  };
}

function extractAnswer(stdout) {
  let result = null;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (parsed !== null && typeof parsed === "object" && parsed.type === "result") result = parsed;
  }
  if (result === null) throw new Error("no result line in the claude output");
  if (result.is_error === true) throw new Error(`claude reported an error: ${result.result}`);
  if (result.structured_output === undefined || result.structured_output === null) throw new Error("no structured_output on the claude result line");
  return result.structured_output;
}

export const claude = { host: "claude", executable: "claude", flag: "--claude", defaultModel: "sonnet", buildCall, extractAnswer };
