// Counts skill use in Claude Code transcript lines (~/.claude/projects/**/*.jsonl):
// Skill tool calls the model made, and skill commands the user typed. The lucy:
// plugin prefix counts as the bare name; another plugin's prefix stays, so its
// same-named skill is not counted as Lucy's. Each count is per window of days.

const DAY = 24 * 60 * 60 * 1000;

function bare(name) {
  return String(name).replace(/^\//, "").replace(/^lucy:/, "");
}

function namesIn(entry) {
  const content = entry.message?.content;
  if (entry.type === "assistant" && Array.isArray(content)) {
    return content
      .filter((block) => block.type === "tool_use" && block.name === "Skill" && block.input?.skill)
      .map((block) => ["model", bare(block.input.skill)]);
  }
  // isMeta marks text the harness injected, such as a skill another skill loaded.
  if (entry.type === "user" && !entry.isMeta && typeof content === "string") {
    return [...content.matchAll(/<command-name>([^<]+)<\/command-name>/g)].map((m) => ["typed", bare(m[1].trim())]);
  }
  return [];
}

export function countUsage(lines, { now = Date.now(), windows = [30, 90] } = {}) {
  const counts = {};
  // A worktree's transcript repeats the entries it was forked from; uuid tells them apart.
  const seen = new Set();
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.uuid) {
      if (seen.has(entry.uuid)) continue;
      seen.add(entry.uuid);
    }
    const age = now - Date.parse(entry.timestamp);
    if (!(age >= 0) || age > Math.max(...windows) * DAY) continue;
    for (const [kind, name] of namesIn(entry)) {
      counts[name] ??= { model: windows.map(() => 0), typed: windows.map(() => 0) };
      windows.forEach((days, i) => {
        if (age <= days * DAY) counts[name][kind][i] += 1;
      });
    }
  }
  return counts;
}
