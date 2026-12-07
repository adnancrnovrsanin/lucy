#!/usr/bin/env node
// Points every Antigravity config home on this machine at this checkout
// (ADR-0023): ~/.gemini/config, shared by the agy CLI and the Antigravity app,
// and every T3 Code home under ~/.t3/userdata/providers/antigravity/<hash>/config.
// In each, plugins/lucy becomes a symlink to the checkout (a junction on
// Windows). A real directory there, such as a hand-made copy, moves to
// .lucy/backups/antigravity-<date>/ first; a wrong link is replaced, never
// followed. A correct link is left alone, so a second run changes nothing.
// Zero dependencies.
//
// Usage: node scripts/install-antigravity.mjs [--check]
// --check changes nothing: it prints linked, missing, or drifted per home and
// exits 1 unless every home is linked. Exit 2 is a usage error.

import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const HOME = process.env.HOME || process.env.USERPROFILE || homedir();

const args = process.argv.slice(2);
const check = args.includes("--check");
const unknown = args.filter((a) => a !== "--check");
if (unknown.length) {
  console.error(`install-antigravity: unknown option ${unknown.join(" ")}\nusage: node scripts/install-antigravity.mjs [--check]`);
  process.exit(2);
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// Each home with a label for its backup folder.
function configHomes() {
  const homes = [];
  const gemini = join(HOME, ".gemini", "config");
  if (isDirectory(gemini)) homes.push({ path: gemini, label: "gemini" });
  const t3 = join(HOME, ".t3", "userdata", "providers", "antigravity");
  let hashes = [];
  try {
    hashes = readdirSync(t3).sort();
  } catch {
    // No T3 Code on this machine.
  }
  for (const hash of hashes) {
    const path = join(t3, hash, "config");
    if (isDirectory(path)) homes.push({ path, label: `t3-${hash.slice(0, 12)}` });
  }
  return homes;
}

function state(target) {
  let stat;
  try {
    stat = lstatSync(target);
  } catch {
    return "missing";
  }
  if (!stat.isSymbolicLink()) return "drifted";
  try {
    return realpathSync(target) === REPO ? "linked" : "drifted";
  } catch {
    return "drifted"; // A dangling link.
  }
}

function removeLink(target) {
  try {
    unlinkSync(target);
  } catch {
    rmdirSync(target); // A Windows junction is removed as a directory.
  }
}

function today() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

// Moves a real directory aside. rename fails across volumes, so it falls back
// to a copy that keeps inner symlinks as links, then removes the original.
function backUp(target, label) {
  const dir = join(REPO, ".lucy", "backups", `antigravity-${today()}`, label);
  let destination = join(dir, basename(target));
  for (let n = 2; existsSync(destination); n++) destination = join(dir, `${basename(target)}-${n}`);
  mkdirSync(dir, { recursive: true });
  try {
    renameSync(target, destination);
  } catch (error) {
    if (error.code !== "EXDEV") throw error;
    cpSync(target, destination, { recursive: true, verbatimSymlinks: true });
    rmSync(target, { recursive: true, force: true });
  }
  return destination;
}

function install(home) {
  const target = join(home.path, "plugins", "lucy");
  const before = state(target);
  if (before === "linked") return `already linked ${home.path}`;
  let note = "";
  if (before === "drifted") {
    if (lstatSync(target).isSymbolicLink()) removeLink(target);
    else note = `moved ${target} to ${backUp(target, home.label)}\n`;
  }
  mkdirSync(join(home.path, "plugins"), { recursive: true });
  symlinkSync(REPO, target, "junction");
  if (state(target) !== "linked") throw new Error(`${target} does not resolve to ${REPO} after linking`);
  return `${note}linked ${home.path}`;
}

const homes = configHomes();
if (!homes.length) {
  console.error(`install-antigravity: no Antigravity config home found under ${HOME} (.gemini/config or .t3/userdata/providers/antigravity/*/config)`);
  process.exit(1);
}

let notLinked = 0;
for (const home of homes) {
  if (check) {
    const current = state(join(home.path, "plugins", "lucy"));
    if (current !== "linked") notLinked++;
    console.log(`${current} ${home.path}`);
    continue;
  }
  try {
    console.log(install(home));
  } catch (error) {
    notLinked++;
    console.log(`failed ${home.path}: ${error.message}`);
  }
}
const count = `${homes.length} home${homes.length === 1 ? "" : "s"}`;
console.log(notLinked ? `NOT LINKED: ${notLinked} of ${count}` : `ALL LINKED (${count})`);
process.exitCode = notLinked ? 1 : 0;
