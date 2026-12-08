// The app profile (.lucy/look/app.md) and the app's lifecycle: reuse a server
// that already answers, otherwise start it, wait for its ready signal, and
// stop only what look started.

import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";

const KEY = /^\s*(?:[-*]\s+)?(start|url|ready|timeout|electron):\s*(.*?)\s*$/i;
const DEFAULT_TIMEOUT_S = 60;
const LOG_TAIL = 40;

export function parseAppProfile(text) {
  const profile = { start: null, url: null, ready: { kind: "url" }, timeoutMs: DEFAULT_TIMEOUT_S * 1000, electron: null, values: {}, sources: {} };
  let inValues = false;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^#+\s/.test(line)) {
      inValues = /^#+\s+test values\b/i.test(line);
      continue;
    }
    if (inValues) {
      readValueRow(line, profile);
      continue;
    }
    const match = line.match(KEY);
    if (!match || !match[2]) continue;
    const [, key, value] = match;
    const name = key.toLowerCase();
    if (name === "ready") profile.ready = parseReady(value);
    else if (name === "timeout") profile.timeoutMs = parseTimeout(value);
    else profile[name] = value;
  }
  if (!profile.url && !profile.electron) throw new Error("app profile needs url or electron");
  return profile;
}

function parseReady(value) {
  if (value === "url") return { kind: "url" };
  const log = value.match(/^log\s+\/(.+)\/([a-z]*)$/);
  if (log) return { kind: "log", pattern: new RegExp(log[1], log[2]) };
  throw new Error(`app profile: ready must be "url" or "log /<regex>/", not "${value}"`);
}

function parseTimeout(value) {
  const seconds = Number(value.replace(/\s*s(econds?)?$/i, ""));
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error(`app profile: timeout must be seconds, not "${value}"`);
  return seconds * 1000;
}

function readValueRow(line, profile) {
  const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
  if (cells.length < 2 || !cells[0] || /^-+$/.test(cells[0]) || cells[0].toLowerCase() === "name") return;
  profile.values[cells[0]] = cells[1];
  profile.sources[cells[0]] = cells[2] ?? "";
}

export function viewportsFor(profile) {
  if (profile.electron) return [{ name: "window" }];
  return [
    { name: "desktop", width: 1280, height: 800, isMobile: false, hasTouch: false },
    { name: "mobile", width: 375, height: 812, isMobile: true, hasTouch: true },
  ];
}

// The project's electron package exports the path of its binary. Without it
// Playwright looks for electron next to its own copy, which for the
// npx-cached Playwright is never the project.
export function resolveElectron(root) {
  try {
    const binary = createRequire(join(root, "package.json"))("electron");
    return typeof binary === "string" && binary ? binary : null;
  } catch {
    return null;
  }
}

export const ELECTRON_MISSING = "electron is not installed in the project; install it as a dev dependency";

export function electronLaunchOptions(profile, root, executablePath) {
  return { executablePath, args: [join(root, profile.electron)], cwd: root };
}

export function stopCommand(pid, platform = process.platform) {
  if (platform === "win32") return { command: "taskkill", args: ["/pid", String(pid), "/T", "/F"] };
  return { signal: "SIGTERM", pid: -pid };
}

export async function urlAnswers(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(2000), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Returns { status: "reused" | "none" }, { status: "started", stop }, or
// { status: "not-verified", reason } with the log tail.
export async function startApp(profile, root) {
  if (!profile.url) return { status: "none" };
  if (await urlAnswers(profile.url)) return { status: "reused" };
  if (!profile.start) return { status: "not-verified", reason: `${profile.url} does not answer and the app profile has no start command` };

  const posix = process.platform !== "win32";
  const child = spawn(profile.start, { cwd: root, shell: true, detached: posix, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const log = [];
  let exited = null;
  let ready = false;
  const onData = (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (!line) continue;
      log.push(line);
      if (log.length > LOG_TAIL) log.shift();
      if (profile.ready.kind === "log" && profile.ready.pattern.test(line)) ready = true;
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("exit", (code, signal) => (exited = { code, signal }));
  child.on("error", (error) => (exited = { code: null, signal: error.message }));
  const stop = () => stopApp(child, () => exited !== null);

  const deadline = Date.now() + profile.timeoutMs;
  while (Date.now() < deadline) {
    if (exited) break;
    if (profile.ready.kind === "log" ? ready : await urlAnswers(profile.url)) {
      if (profile.ready.kind === "log" && !(await waitForUrl(profile.url, deadline))) break;
      return { status: "started", stop };
    }
    await sleep(250);
  }
  // Named before stopping, or the kill itself would read as the cause.
  const why = exited ? `the start command exited (${exited.code ?? exited.signal})` : `not ready within ${profile.timeoutMs / 1000} s`;
  await stop();
  return { status: "not-verified", reason: `the app did not start: ${why}\n${log.join("\n")}` };
}

async function waitForUrl(url, deadline) {
  while (Date.now() < deadline) {
    if (await urlAnswers(url)) return true;
    await sleep(250);
  }
  return false;
}

async function stopApp(child, hasExited) {
  if (hasExited()) return;
  const how = stopCommand(child.pid);
  try {
    if (how.command) spawnSync(how.command, how.args, { windowsHide: true });
    else process.kill(how.pid, how.signal);
  } catch {
    // Already gone.
  }
  for (let i = 0; i < 20 && !hasExited(); i++) await sleep(250);
  if (!hasExited() && !how.command) {
    try {
      process.kill(how.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}
