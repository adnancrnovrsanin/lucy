// Finds Playwright: the project's own first (playwright, @playwright/test,
// playwright-core), else the pinned version from the npx cache. It never
// touches the project's package.json.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const PROJECT_PACKAGES = ["playwright", "@playwright/test", "playwright-core"];

function packageDir(resolvedFile, name) {
  let dir = dirname(resolvedFile);
  while (dir !== dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest) && JSON.parse(readFileSync(manifest, "utf8")).name === name) return dir;
    dir = dirname(dir);
  }
  return null;
}

export function resolveFromProject(root, name) {
  try {
    const require = createRequire(join(root, "package.json"));
    const dir = packageDir(require.resolve(name), name);
    if (!dir) return null;
    return { dir, version: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version };
  } catch {
    return null;
  }
}

export const NPX_BIN_SCRIPT = fileURLToPath(new URL("./npx-bin.cjs", import.meta.url));

// npm is npm.cmd on Windows, which Node spawns only through cmd.exe, and Node
// joins the arguments for cmd.exe unquoted. So every argument stays free of
// characters cmd.exe splits on or reinterprets, and the one path is quoted.
export function npxCommand(version, platform = process.platform, script = NPX_BIN_SCRIPT) {
  const windows = platform === "win32";
  const args = ["exec", "--yes", `--package=playwright@${version}`, "--", "node", windows ? `"${script}"` : script];
  return { command: "npm", args, shell: windows };
}

// npm exec installs the pinned package into the npx cache (or reuses it) and
// runs node with its .bin on PATH; that entry names the cache's node_modules.
// It runs from the temp dir so the project's own config plays no part.
export function resolveFromNpx(version) {
  const { command, args, shell } = npxCommand(version);
  const result = spawnSync(command, args, {
    cwd: tmpdir(),
    encoding: "utf8",
    shell,
    windowsHide: true,
    timeout: 300000,
  });
  if (result.status !== 0) return null;
  const bin = result.stdout.trim().split(/\r?\n/).pop();
  if (!bin || !bin.endsWith(`node_modules${sep}.bin`) && !bin.endsWith("node_modules/.bin")) return null;
  const dir = join(dirname(bin), "playwright");
  if (!existsSync(join(dir, "package.json"))) return null;
  return { dir, version: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version };
}

export async function resolvePlaywright(root, deps = {}) {
  const fromProject = deps.resolveFromProject ?? ((name) => resolveFromProject(root, name));
  const fromNpx = deps.resolveFromNpx ?? resolveFromNpx;
  for (const name of PROJECT_PACKAGES) {
    const found = fromProject(name);
    if (found) return { ...found, source: "project" };
  }
  const pinned = fromNpx(deps.version ?? (await import("../look.mjs")).PLAYWRIGHT_VERSION);
  return pinned ? { ...pinned, source: "npx" } : null;
}

// Loads the module and returns { chromium, _electron } whichever entry the package offers.
export async function loadPlaywright(found) {
  const manifest = JSON.parse(readFileSync(join(found.dir, "package.json"), "utf8"));
  const exported = manifest.exports?.["."];
  const entry = (typeof exported === "object" && (exported.import ?? exported.default)) || manifest.main || "index.js";
  const mod = await import(pathToFileURL(join(found.dir, entry)).href);
  const api = mod.chromium ? mod : mod.default ?? mod;
  return { chromium: api.chromium, _electron: api._electron };
}

