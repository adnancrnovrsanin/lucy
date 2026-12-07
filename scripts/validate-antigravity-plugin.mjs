#!/usr/bin/env node
// Validates Lucy's Antigravity package (ADR-0023) without agy, so it runs on
// every check-all, CI included: the manifest in .antigravity-plugin/, the root
// hooks.json the translator runs from, the shared version, and no rules/.
// Usage: node scripts/validate-antigravity-plugin.mjs [--root DIR]

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EVENTS = ["SessionStart", "PreToolUse", "Stop"];

function parseRoot(argv) {
  const index = argv.indexOf("--root");
  return index === -1 ? resolve(fileURLToPath(new URL("..", import.meta.url))) : resolve(argv[index + 1]);
}

const root = parseRoot(process.argv.slice(2));

function fail(message) {
  throw new Error(message);
}

function readJson(relativePath) {
  const path = resolve(root, relativePath);
  if (!existsSync(path)) fail(`Missing ${relativePath}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`Invalid JSON in ${relativePath}: ${error.message}`);
  }
}

function validateManifest() {
  const manifest = readJson(".antigravity-plugin/plugin.json");
  for (const field of ["name", "version", "description"]) {
    if (typeof manifest[field] !== "string" || !manifest[field]) fail(`.antigravity-plugin/plugin.json must set ${field}`);
  }
  // The install symlink is named lucy, and agy warns when a plugin's name and folder differ.
  if (manifest.name !== "lucy") fail('.antigravity-plugin/plugin.json name must be "lucy"');
  if (typeof manifest.logo !== "string" || !existsSync(resolve(root, manifest.logo))) {
    fail(".antigravity-plugin/plugin.json logo must name a file in the package");
  }
  for (const [path, version] of [
    [".claude-plugin/plugin.json", readJson(".claude-plugin/plugin.json").version],
    [".codex-plugin/plugin.json", readJson(".codex-plugin/plugin.json").version],
    [".opencode-plugin/package.json", readJson(".opencode-plugin/package.json").version],
  ]) {
    if (version !== manifest.version) fail(`${path} version must be ${JSON.stringify(manifest.version)}, the Antigravity version`);
  }
}

// hooks.json maps a hook name to its events. A bare map of events fails to
// parse in agy and the loader skips the whole file.
function validateHooks() {
  const file = readJson("hooks.json");
  const hook = file.lucy;
  if (!hook || typeof hook !== "object" || Array.isArray(hook) || Object.keys(file).length !== 1) {
    fail('hooks.json must hold one named hook, "lucy", mapping to its events');
  }
  for (const event of EVENTS) {
    if (!Array.isArray(hook[event]) || !hook[event].length) fail(`hooks.json must define ${event}`);
  }
  const handlers = [...hook.SessionStart, ...hook.Stop];
  for (const group of hook.PreToolUse) {
    if (group.matcher !== "run_command") fail('hooks.json PreToolUse must match "run_command"');
    if (!Array.isArray(group.hooks) || !group.hooks.length) fail("hooks.json PreToolUse groups must hold hooks");
    handlers.push(...group.hooks);
  }
  for (const handler of handlers) {
    const command = String(handler.command ?? "");
    // Antigravity runs the command in the plugin directory and substitutes no
    // variables, so the script is a relative path that must exist here.
    const match = /^node\s+(\S+)/.exec(command);
    if (!match) fail(`hooks.json command must run a node script: ${command}`);
    const script = match[1];
    if (isAbsolute(script) || script.includes("$") || script.startsWith("..")) fail(`hooks.json command must use a path inside the plugin: ${command}`);
    if (!existsSync(resolve(root, script))) fail(`hooks.json command names ${script}, which does not exist`);
    if (!(handler.timeout > 0 && handler.timeout <= 30)) fail(`hooks.json command needs a timeout of at most 30 seconds: ${command}`);
  }
}

function validateNoRules() {
  // The constitution arrives through SessionStart; a rules/ directory would load it twice.
  if (existsSync(resolve(root, "rules"))) fail("The repo root must not hold a rules/ directory: Antigravity would load it as always-on rules");
}

try {
  validateManifest();
  validateHooks();
  validateNoRules();
  console.log("Antigravity plugin package is valid.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
