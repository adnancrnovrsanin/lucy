// scripts/install-dev-hooks.mjs against a temp HOME, never the real one.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const MARKER = "--lucy-hook-v1";

function withHome(fn) {
  const home = mkdtempSync(join(tmpdir(), "lucy-install-hooks-test-"));
  try {
    fn(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

function install(home, ...args) {
  const result = spawnSync(process.execPath, [join(root, "scripts", "install-dev-hooks.mjs"), ...args], {
    encoding: "utf8",
    env: { ...process.env, HOME: home },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8"));
}

const lucyGroups = (groups = []) => groups.filter((g) => g.hooks.some((h) => h.command.endsWith(` ${MARKER}`)));

test("a fresh install writes three groups, the guard among them", () => {
  withHome((home) => {
    const { hooks } = install(home);
    assert.deepEqual(Object.keys(hooks).sort(), ["PreToolUse", "SessionStart", "Stop"]);
    const [guard] = hooks.PreToolUse;
    assert.equal(guard.matcher, "Bash|PowerShell");
    assert.equal(guard.hooks.length, 1);
    const handler = guard.hooks[0];
    assert.equal(handler.type, "command");
    // Shell form like the other two entries: JSON-quoted paths, so Windows backslashes arrive doubled.
    assert.match(handler.command, /^"[^"]+" "[^"]+[\\/]+hooks[\\/]+guard\.mjs" --host=claude-code --lucy-hook-v1$/);
    assert.equal(handler.timeout, 10);
    assert.equal(handler.onFailure, "continue");
    assert.equal(handler.args, undefined);
  });
});

test("a second run leaves one Lucy group per event", () => {
  withHome((home) => {
    install(home);
    const { hooks } = install(home);
    for (const event of ["SessionStart", "Stop", "PreToolUse"]) assert.equal(lucyGroups(hooks[event]).length, 1, event);
  });
});

test("foreign groups survive install and uninstall; uninstall removes all three Lucy groups", () => {
  withHome((home) => {
    mkdirSync(join(home, ".claude"));
    const foreign = { matcher: "Bash", hooks: [{ type: "command", command: "node other-guard.mjs" }] };
    // An install from before the guard: two Lucy groups and a foreign PreToolUse group.
    const old = {
      hooks: {
        SessionStart: [{ matcher: "startup", hooks: [{ type: "command", command: `"node" "x/session-start.mjs" ${MARKER}` }] }],
        Stop: [{ hooks: [{ type: "command", command: `"node" "x/stop-hook.mjs" ${MARKER}` }] }],
        PreToolUse: [foreign],
      },
    };
    writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify(old));
    const installed = install(home);
    assert.deepEqual(installed.hooks.PreToolUse[0], foreign);
    assert.equal(lucyGroups(installed.hooks.PreToolUse).length, 1);
    const removed = install(home, "--uninstall");
    assert.deepEqual(removed.hooks, { PreToolUse: [foreign] });
  });
});
