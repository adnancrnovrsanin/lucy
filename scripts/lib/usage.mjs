// Reads skill use out of each host's own session store and turns it into
// events, { session, time, name }: this session used this skill at this time.
// tally() counts the distinct sessions per skill inside each window of days.
// Each reader takes the raw store contents, so the tests need no host.

const DAY = 24 * 60 * 60 * 1000;

// A Lucy skill's SKILL.md read through a path that names Lucy: the checkout, a
// plugin cache, or Antigravity's plugins/lucy link. Another skill tree with a
// same-named skill (~/.agents/skills/tdd) does not count. Separators may be
// escaped, as in a JSON string.
const LUCY_SKILL_PATH = /lucy[^\s"'`\u0000-\u001f]*?[\\/]+skills[\\/]+([a-z0-9][a-z0-9-]*)[\\/]+SKILL\.md/gi;

function lucyPathNames(text) {
  return [...text.matchAll(LUCY_SKILL_PATH)].map((m) => m[1].toLowerCase());
}

export function tally(events, { now = Date.now(), windows = [30, 90] } = {}) {
  const sessions = {};
  for (const { session, time, name } of events) {
    const age = now - time;
    if (!(age >= 0) || age > Math.max(...windows) * DAY) continue;
    sessions[name] ??= windows.map(() => new Set());
    windows.forEach((days, i) => {
      if (age <= days * DAY) sessions[name][i].add(session);
    });
  }
  return Object.fromEntries(Object.entries(sessions).map(([name, sets]) => [name, sets.map((set) => set.size)]));
}

// Claude Code transcripts (~/.claude/projects/**/*.jsonl): Skill tool calls,
// skill commands the user typed, and the "Base directory for this skill" line
// the harness adds when a skill loads, which also catches a skill another
// skill loaded. The lucy: plugin prefix counts as the bare name; another
// plugin's prefix stays, and another plugin's skill directory is skipped, so
// its same-named skill is not counted as Lucy's.
function bare(name) {
  return String(name).replace(/^\//, "").replace(/^lucy:/, "");
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((block) => block.type === "text" && typeof block.text === "string").map((block) => block.text).join("\n");
}

function claudeNames(entry) {
  const content = entry.message?.content;
  if (entry.type === "assistant" && Array.isArray(content)) {
    return content.filter((block) => block.type === "tool_use" && block.name === "Skill" && block.input?.skill).map((block) => bare(block.input.skill));
  }
  if (entry.type !== "user") return [];
  const text = textOf(content);
  const names = [];
  // isMeta marks text the harness injected, such as a skill another skill loaded.
  if (!entry.isMeta) names.push(...[...text.matchAll(/<command-name>([^<]+)<\/command-name>/g)].map((m) => bare(m[1].trim())));
  for (const m of text.matchAll(/Base directory for this skill: ([^\r\n]+)/g)) {
    const path = m[1].trim();
    if (/[\\/]plugins[\\/]/.test(path) && !/lucy/i.test(path)) continue;
    const name = path.split(/[\\/]+/).filter(Boolean).pop();
    if (name) names.push(name);
  }
  return names;
}

// A worktree's transcript repeats the entries it was forked from; uuid tells
// them apart. Pass one seen set across every file of a run.
export function claudeEvents(lines, seen = new Set()) {
  const events = [];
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
    const time = Date.parse(entry.timestamp);
    for (const name of claudeNames(entry)) events.push({ session: entry.sessionId, time, name });
  }
  return events;
}

// OpenCode's session_message rows (~/.local/share/opencode/opencode.db): a
// skill tool call in an assistant message, and the skills OpenCode attached to
// a typed message such as "$execute plan.md". A subagent runs as its own
// session, so each implementer and reviewer counts.
export function openCodeEvents(rows) {
  const events = [];
  for (const row of rows) {
    let data;
    try {
      data = JSON.parse(row.data);
    } catch {
      continue;
    }
    const names = [];
    if (row.type === "assistant" && Array.isArray(data.content)) {
      for (const part of data.content) {
        if (part.type !== "tool" || part.name !== "skill") continue;
        const input = part.state?.input ?? {};
        const name = input.id ?? input.name;
        if (name) names.push(name);
      }
    } else if (row.type === "user" && Array.isArray(data.skills)) {
      for (const skill of data.skills) if (skill.id ?? skill.name) names.push(skill.id ?? skill.name);
    }
    for (const name of names) events.push({ session: row.session_id, time: row.time_created, name });
  }
  return events;
}

// One Codex rollout file (~/.codex/sessions/**/*.jsonl): every Lucy SKILL.md
// path the session's log mentions. A path in a listing counts like a read, so
// this is an upper bound.
export function codexEvents(lines) {
  let session = null;
  let time = NaN;
  const names = new Set();
  for (const line of lines) {
    if (!line) continue;
    if (session === null && line.includes("\"session_meta\"")) {
      try {
        const entry = JSON.parse(line);
        session = entry.payload?.id ?? null;
        time = Date.parse(entry.timestamp ?? entry.payload?.timestamp);
      } catch {
        // a broken first line leaves the session unnamed
      }
    }
    for (const name of lucyPathNames(line)) names.add(name);
  }
  if (session === null) return [];
  return [...names].map((name) => ({ session, time, name }));
}

// One Antigravity conversation database (conversations/<id>.db under each
// Antigravity home): its step payloads are protobuf, so the Lucy SKILL.md
// paths are found as text inside them. The caller passes the file's time.
export function antigravityEvents(session, time, blobs) {
  const names = new Set();
  for (const blob of blobs) {
    if (!blob) continue;
    for (const name of lucyPathNames(Buffer.from(blob).toString("latin1"))) names.add(name);
  }
  return [...names].map((name) => ({ session, time, name }));
}
