// Fetches pinned npm packages through the npx cache. Lucy keeps no
// package.json, so every package look needs beyond a project's own comes
// from here. Nothing touches the project's package.json.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const NPX_BIN_SCRIPT = fileURLToPath(new URL("./npx-bin.cjs", import.meta.url));

// "pngjs@7.0.0" -> "pngjs", "@playwright/test@1.61.1" -> "@playwright/test".
export function packageName(spec) {
  return spec.slice(0, spec.lastIndexOf("@"));
}

// npm is npm.cmd on Windows, which Node spawns only through cmd.exe, and Node
// joins the arguments for cmd.exe unquoted. So every argument stays free of
// characters cmd.exe splits on or reinterprets, and the one path is quoted.
export function npxCommandFor(specs, platform = process.platform, script = NPX_BIN_SCRIPT) {
  const windows = platform === "win32";
  const args = ["exec", "--yes", ...specs.map((spec) => `--package=${spec}`), "--", "node", windows ? `"${script}"` : script];
  return { command: "npm", args, shell: windows };
}

function defaultRun(command, args, shell) {
  return spawnSync(command, args, {
    cwd: tmpdir(),
    encoding: "utf8",
    shell,
    windowsHide: true,
    timeout: 300000,
  });
}

// npm exec installs the pinned packages into the npx cache (or reuses them)
// and runs node with their .bin on PATH; that entry names the cache's
// node_modules. It runs from the temp dir so the project's own config plays
// no part.
export function resolvePinned(specs, run = defaultRun) {
  const { command, args, shell } = npxCommandFor(specs);
  const result = run(command, args, shell);
  if (result.status !== 0) return null;
  const bin = result.stdout.trim().split(/\r?\n/).pop();
  if (!bin || (!bin.endsWith(`node_modules${sep}.bin`) && !bin.endsWith("node_modules/.bin") && !bin.endsWith("node_modules\\.bin"))) return null;
  const found = {};
  for (const spec of specs) {
    const name = packageName(spec);
    const dir = join(dirname(bin), name);
    const manifest = join(dir, "package.json");
    if (!existsSync(manifest)) return null;
    found[name] = { dir, version: JSON.parse(readFileSync(manifest, "utf8")).version };
  }
  return found;
}
