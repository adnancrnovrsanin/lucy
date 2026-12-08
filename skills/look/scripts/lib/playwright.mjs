// Finds Playwright: the project's own first (playwright, @playwright/test,
// playwright-core), else the pinned version from the npx cache. It never
// touches the project's package.json.

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { NPX_BIN_SCRIPT, npxCommandFor, resolvePinned } from "./npx.mjs";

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

export { NPX_BIN_SCRIPT };

export function npxCommand(version, platform = process.platform, script = NPX_BIN_SCRIPT) {
  return npxCommandFor([`playwright@${version}`], platform, script);
}

export function resolveFromNpx(version) {
  return resolvePinned([`playwright@${version}`])?.playwright ?? null;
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

