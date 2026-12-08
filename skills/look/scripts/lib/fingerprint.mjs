// The code fingerprint a look run is judged against: the project's HEAD plus a
// hash of every change to it (tracked edits, staged or not, and untracked
// files), outside .lucy/. A run is fresh when its fingerprint equals the current one.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

const OUTSIDE_LUCY = ["--", ".", ":(exclude).lucy"];

function git(cwd, args, { binary = false } = {}) {
  const result = spawnSync("git", args, { cwd, encoding: binary ? "buffer" : "utf8", maxBuffer: 1 << 30 });
  if (result.error) throw new Error(`git could not run: ${result.error.message}`);
  return result;
}

export function projectRoot(dir) {
  const result = git(dir, ["rev-parse", "--show-toplevel"]);
  if (result.status !== 0) throw new Error(`not a git repository: ${dir.replaceAll("\\", "/")}`);
  return result.stdout.trim();
}

export function computeFingerprint(dir) {
  const root = projectRoot(dir);
  const headResult = git(root, ["rev-parse", "--verify", "-q", "HEAD"]);
  const head = headResult.status === 0 ? headResult.stdout.trim() : "no-head";

  const hash = createHash("sha256");
  const diffArgs = head === "no-head" ? ["diff", "--cached"] : ["diff", "HEAD"];
  const diff = git(root, [...diffArgs, "--binary", "--no-ext-diff", "--no-color", ...OUTSIDE_LUCY], { binary: true });
  if (diff.status !== 0) throw new Error(`git diff failed: ${diff.stderr.toString().trim()}`);
  hash.update("diff\0").update(diff.stdout);

  const listed = git(root, ["ls-files", "--others", "--exclude-standard", "-z", ...OUTSIDE_LUCY]);
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr.trim()}`);
  for (const path of listed.stdout.split("\0").filter(Boolean).sort()) {
    hash.update(`untracked\0${path}\0`).update(fileContent(join(root, path))).update("\0");
  }
  return { head, changes: hash.digest("hex") };
}

function fileContent(path) {
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return `symlink:${readlinkSync(path)}`;
    return readFileSync(path);
  } catch (error) {
    return `unreadable:${error.code ?? error.message}`;
  }
}

export function sameFingerprint(a, b) {
  return Boolean(a && b && a.head === b.head && a.changes === b.changes);
}
