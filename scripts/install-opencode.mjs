#!/usr/bin/env node
// Points OpenCode's global config at this checkout (ADR-0012): the `skills`
// array gains this checkout's skills/ and the `plugins` array gains its
// .opencode-plugin, so every OpenCode session, T3 Code's included, gets the
// constitution, the state block, and the guard. Every other key and entry
// stays as it is, and a second run changes nothing. The config is
// $XDG_CONFIG_HOME/opencode (default ~/.config/opencode), opencode.jsonc or
// else opencode.json. A file that is not plain JSON, comments included, is
// never rewritten: the script prints the entries to add by hand and exits 1.
// After a write it runs `opencode reload` so the background service, the one
// T3 Code talks to, rereads the config. Zero dependencies.
//
// Usage: node scripts/install-opencode.mjs [--check] [--no-reload]
// --check changes nothing: it prints present or missing per entry and exits 1
// unless both are present. Exit 2 is a usage error.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const HOME = process.env.HOME || process.env.USERPROFILE || homedir();
const ENTRIES = [
  { key: "skills", path: join(REPO, "skills") },
  { key: "plugins", path: join(REPO, ".opencode-plugin") },
];

const args = process.argv.slice(2);
const check = args.includes("--check");
const reload = !args.includes("--no-reload");
const unknown = args.filter((a) => a !== "--check" && a !== "--no-reload");
if (unknown.length) {
  console.error(`install-opencode: unknown option ${unknown.join(" ")}\nusage: node scripts/install-opencode.mjs [--check] [--no-reload]`);
  process.exit(2);
}

function configFile() {
  const dir = join(process.env.XDG_CONFIG_HOME || join(HOME, ".config"), "opencode");
  const jsonc = join(dir, "opencode.jsonc");
  const json = join(dir, "opencode.json");
  return existsSync(jsonc) || !existsSync(json) ? jsonc : json;
}

const samePath = (a, b) => {
  const [x, y] = [resolve(a), resolve(b)];
  return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
};

const present = (config, entry) => Array.isArray(config[entry.key]) && config[entry.key].some((p) => typeof p === "string" && samePath(p, entry.path));

function byHand(file, reason) {
  console.log(`${reason}; ${file} was not changed. Add these entries by hand:`);
  for (const entry of ENTRIES) console.log(`  "${entry.key}": [${JSON.stringify(entry.path)}]`);
  process.exit(1);
}

const file = configFile();
let config = {};
if (existsSync(file)) {
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    if (check) {
      console.log(`unreadable ${file}: not plain JSON, so --check cannot read it`);
      process.exit(1);
    }
    byHand(file, "the config is not plain JSON (comments or trailing commas)");
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) byHand(file, "the config is not a JSON object");
}

const missing = ENTRIES.filter((entry) => !present(config, entry));

if (check) {
  for (const entry of ENTRIES) console.log(`${missing.includes(entry) ? "missing" : "present"} ${entry.key} ${entry.path}`);
  console.log(missing.length ? `NOT INSTALLED: ${missing.length} of ${ENTRIES.length} entries missing in ${file}` : `INSTALLED (${file})`);
  process.exit(missing.length ? 1 : 0);
}

if (!missing.length) {
  console.log(`already present in ${file}`);
  process.exit(0);
}

for (const entry of missing) {
  if (config[entry.key] !== undefined && !Array.isArray(config[entry.key])) byHand(file, `"${entry.key}" is not an array`);
  config[entry.key] = [...(config[entry.key] ?? []), entry.path];
  console.log(`added ${entry.key} ${entry.path}`);
}
mkdirSync(join(file, ".."), { recursive: true });
writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
console.log(`wrote ${file}`);

if (reload) {
  const result = spawnSync("opencode", ["reload"], { encoding: "utf8", shell: process.platform === "win32" });
  console.log(result.status === 0 ? "reloaded the OpenCode service" : "could not run `opencode reload`; restart OpenCode (and T3 Code) to pick up the config");
}
