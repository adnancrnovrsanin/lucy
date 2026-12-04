// The guard's environment readers (ADR-0020): the .lucy probe, the only code
// in the guard that spawns, and the helpers that read temp variables and the
// file system for the adapters. hooks/lib/guard.mjs stays pure; tests pass a fake
// probe. Zero dependencies, Node 16+.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const defaultProbe = {
  // "ignored" | "not-ignored" | "absent" | "unknown". --no-index makes a
  // tracked-but-ignored .lucy/ answer "ignored"; a spawn error or timeout is "unknown".
  lucyState(lucyDir) {
    try {
      if (!existsSync(lucyDir)) return "absent";
      const result = spawnSync("git", ["check-ignore", "-q", "--no-index", "--", `${lucyDir}/`], {
        cwd: path.dirname(lucyDir),
        stdio: "ignore",
        timeout: 3000,
        windowsHide: true,
      });
      if (result.error) return "unknown";
      return result.status === 0 ? "ignored" : result.status === 1 ? "not-ignored" : "unknown";
    } catch {
      return "unknown";
    }
  },
};

// Absolute temp directories from os.tmpdir(), TMPDIR, TEMP, and TMP (a Git Bash
// /c/... value normalized), plus /tmp and /var/tmp on posix. The first is the one
// Git Bash maps /tmp to.
export function tempRoots(env = process.env, platform = process.platform, tmp = tmpdir()) {
  const roots = [];
  for (let value of [tmp, env.TMPDIR, env.TEMP, env.TMP]) {
    if (typeof value !== "string" || !value) continue;
    if (platform === "win32") {
      value = value.replace(/^\/([a-z])(\/|$)/i, "$1:/");
      if (!/^[a-z]:[\\/]/i.test(value)) continue;
    } else if (!value.startsWith("/")) continue;
    if (!roots.includes(value)) roots.push(value);
  }
  if (platform !== "win32") for (const fixed of ["/tmp", "/var/tmp"]) if (!roots.includes(fixed)) roots.push(fixed);
  return roots;
}

// The nearest ancestor of cwd that holds a .git entry, or null.
export function findProjectRoot(cwd) {
  for (let dir = cwd; dir; ) {
    if (existsSync(path.join(dir, ".git"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}
