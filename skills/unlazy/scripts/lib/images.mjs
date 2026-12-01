// images.mjs : the image loader of test-integrity.mjs. It reads the copy of a
// file at the start of the range (its pre-image) and at the end (its
// post-image). Zero dependencies. Node 16+.
//
// The range is listed with git diff --raw -z --no-abbrev, which gives both
// modes and both blob ids. Blobs are read by object id, never rev:path, so a
// path holding a newline or a backslash reads the same as any other. Which
// ids are local is asked first with rev-list --missing=print, which never
// fetches, so a partial clone does not fetch blobs one at a time. Sizes come
// from cat-file --batch-check, and the blobs from cat-file --batch in chunks of
// bounded output, read as bytes and sliced by each header's byte size. A
// working-tree post-image is read from disk, only when lstat shows a regular
// file. Blobs are read raw: no filter, textconv, or encoding runs on them.

import { lstatSync, readFileSync } from "node:fs";

// Past these an image is not scanned: the scan keeps per-line state, and a
// padded file must not exhaust the heap.
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGE_LINES = 400000;
// Blob bytes per cat-file --batch call. One chunk can pass this by one file
// (two blobs of at most MAX_IMAGE_BYTES), which stays well under the caller's
// 64 MiB buffer.
export const BATCH_OUTPUT_BYTES = 32 * 1024 * 1024;

const GITLINK = "160000";
const SYMLINK = "120000";
const NO_MODE = "000000";
const RAW_RECORD = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])(\d*)$/;

// --raw -z: ":<old mode> <new mode> <old id> <new id> <status>\0<path>\0", and
// for a rename or copy a second path. A copy is an addition with no
// pre-image: its source keeps its own entry if it changed, and its tests must
// not count twice. The diff flags pass -M, which overrides diff.renames=copies,
// so git rarely reports one.
export function parseRaw(text) {
  const fields = text.split("\0");
  const entries = [];
  for (let i = 0; i < fields.length;) {
    const meta = fields[i];
    if (!meta) { i++; continue; }
    const match = meta.match(RAW_RECORD);
    if (!match) throw new Error("unexpected git diff --raw record: " + meta.slice(0, 80));
    const [, oldMode, newMode, oldId, newId, status] = match;
    const paired = status === "R" || status === "C";
    const oldPath = fields[i + 1];
    const path = paired ? fields[i + 2] : oldPath;
    if (oldPath === undefined || path === undefined) throw new Error("git diff --raw output ended inside a record");
    i += paired ? 3 : 2;
    if (status === "C") {
      entries.push({ status: "A", oldPath: path, path, oldMode: NO_MODE, newMode, oldId: "0".repeat(oldId.length), newId });
    } else {
      entries.push({ status, oldPath, path, oldMode, newMode, oldId, newId });
    }
  }
  return entries;
}

// Where each image of an entry comes from: { blob: id }, { disk: path }, or
// { skip: reason } when it exists but cannot be read; null when there is none
// (the pre-image of an addition, the post-image of a deletion).
export function sources(entry, committed) {
  const pre = entry.status === "A" ? null : fromIndex(entry.oldMode, entry.oldId, "base version");
  let post = null;
  if (entry.status !== "D") {
    const label = committed ? "head version" : "working-tree file";
    post = committed || entry.newMode === GITLINK || entry.newMode === SYMLINK
      ? fromIndex(entry.newMode, entry.newId, label)
      : { disk: entry.path };
  }
  return { pre, post };
}

function fromIndex(mode, id, label) {
  if (mode === GITLINK) return { skip: "its " + label + " is a submodule" };
  if (mode === SYMLINK) return { skip: "its " + label + " is a symbolic link" };
  if (mode === NO_MODE || /^0+$/.test(id)) return { skip: "its " + label + " has no blob (unmerged?)" };
  return { blob: id };
}

// cat-file --batch-check: "<id> <type> <size>" or "<id> missing", one line
// per id asked, in order. Map id -> { type, size } or null.
export function parseBatchCheck(text, ids) {
  const rows = text.split("\n");
  const out = new Map();
  ids.forEach((id, k) => {
    const parts = (rows[k] || "").split(" ");
    if (parts[0] !== id) throw new Error("cat-file --batch-check answered " + (parts[0] || "nothing").slice(0, 12) + " for " + id.slice(0, 12));
    if (parts.length === 2 && parts[1] === "missing") { out.set(id, null); return; }
    if (parts.length !== 3 || !/^\d+$/.test(parts[2])) throw new Error("unexpected cat-file --batch-check line for " + id.slice(0, 12));
    out.set(id, { type: parts[1], size: Number(parts[2]) });
  });
  return out;
}

// cat-file --batch output as bytes: "<id> <type> <size>\n<content>\n" or
// "<id> missing\n" per id, in order. The size counts bytes, so the output is
// never decoded before it is sliced. Map id -> { type, body } or null.
export function parseBatch(buffer, ids) {
  const out = new Map();
  let at = 0;
  for (const id of ids) {
    const end = buffer.indexOf(10, at);
    if (end < 0) throw new Error("cat-file --batch output ended before " + id.slice(0, 12));
    const parts = buffer.toString("latin1", at, end).split(" ");
    if (parts[0] !== id) throw new Error("cat-file --batch answered " + parts[0].slice(0, 12) + " for " + id.slice(0, 12));
    if (parts.length === 2 && parts[1] === "missing") { out.set(id, null); at = end + 1; continue; }
    if (parts.length !== 3 || !/^\d+$/.test(parts[2])) throw new Error("unexpected cat-file --batch header for " + id.slice(0, 12));
    const start = end + 1;
    const stop = start + Number(parts[2]);
    if (stop >= buffer.length || buffer[stop] !== 10) throw new Error("cat-file --batch output is truncated at " + id.slice(0, 12));
    out.set(id, { type: parts[1], body: buffer.subarray(start, stop) });
    at = stop + 1;
  }
  return out;
}

// Files in order, packed so a file's blobs share one chunk and a chunk's blob
// bytes stay within budget (a file larger than the budget gets one alone).
export function chunkFiles(files, sizes, budget) {
  const chunks = [];
  let current = [];
  let bytes = 0;
  for (const file of files) {
    const size = [...new Set(file.ids)].reduce((sum, id) => sum + (sizes.get(id) || 0), 0);
    if (current.length && bytes + size > budget) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(file);
    bytes += size;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

// UTF-8 unless a UTF-16 byte order mark says otherwise. A UTF-8 byte order
// mark stays, as a test runner reading the file would see it.
export function decodeImage(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.toString("utf16le", 2);
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const body = Buffer.from(buffer.subarray(2, 2 + ((buffer.length - 2) & ~1)));
    return body.swap16().toString("utf16le");
  }
  return buffer.toString("utf8");
}

export function lineCount(text) {
  if (!text) return 0;
  let count = 0;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) count++;
  return text.endsWith("\n") ? count : count + 1;
}

const MIB = 1024 * 1024;
const overBytes = (label) => "its " + label + " is over " + MAX_IMAGE_BYTES / MIB + " MiB";

// Plans the reads for files [{ entry, pre, post }] (pre and post say which
// images are wanted) and says which cannot be read. run(args, { input,
// buffer }) runs git and returns its stdout, a Buffer when buffer is set.
// Returns { plan, notes, missing, sizes }: notes lists { entry, reason } per
// image that is not scanned, missing holds the entries one of whose blobs is
// not in the local object store, so the caller can keep git from reading it,
// and sizes maps each readable blob id to its byte size.
export function probeImages({ files, committed, top, run }) {
  const plan = [];
  const notes = [];
  const missing = new Set();
  const ids = new Set();
  for (const { entry, pre, post } of files) {
    const from = sources(entry, committed);
    const item = { entry, pre: pre ? from.pre : null, post: post ? from.post : null, ids: [] };
    for (const side of [item.pre, item.post]) if (side && side.blob) ids.add(side.blob);
    plan.push(item);
  }
  const asked = [...ids];
  const absent = new Set();
  if (asked.length) {
    // ?<id> for an object the store does not hold, without fetching it.
    const listed = String(run(["rev-list", "--objects", "--missing=print", "--no-walk", "--stdin"], { input: asked.join("\n") + "\n" }));
    for (const row of listed.split("\n")) if (row.startsWith("?")) absent.add(row.slice(1).trim());
  }
  const present = asked.filter((id) => !absent.has(id));
  const sizes = present.length
    ? parseBatchCheck(String(run(["cat-file", "--batch-check"], { input: present.join("\n") + "\n" })), present)
    : new Map();
  for (const item of plan) {
    for (const key of ["pre", "post"]) {
      const side = item[key];
      if (!side) continue;
      const label = key === "pre" ? "base version" : committed ? "head version" : "working-tree file";
      let reason = side.skip || null;
      if (side.blob) {
        const info = absent.has(side.blob) ? null : sizes.get(side.blob);
        if (!info) {
          reason = "its " + label + " (blob " + side.blob.slice(0, 7) + ") is not in the local object store";
          missing.add(item.entry);
        } else if (info.type !== "blob") reason = "its " + label + " is a " + info.type + ", not a blob";
        else if (info.size > MAX_IMAGE_BYTES) reason = overBytes(label);
        else item.ids.push(side.blob);
      } else if (side.disk) {
        let stats = null;
        try { stats = lstatSync(top + "/" + side.disk); } catch { stats = null; }
        if (!stats || !stats.isFile()) reason = "its " + label + " is not a regular file";
        else if (stats.size > MAX_IMAGE_BYTES) reason = overBytes(label);
      }
      if (reason) {
        notes.push({ entry: item.entry, reason });
        item[key] = null;
        item[key + "Failed"] = true;
      }
    }
  }
  // Blob bytes by id, for packing the reads.
  const bytes = new Map();
  for (const [id, info] of sizes) if (info) bytes.set(id, info.size);
  return { plan, notes, missing, sizes: bytes };
}

// Reads the planned images chunk by chunk and calls visit(entry, { pre, post,
// preFailed, postFailed }) once per file, in order, with each image decoded
// to a string or null. Only one chunk of blobs is held at a time; visit keeps
// whatever summary it needs. Returns the notes for images past the line cap
// or gone between the probe and the read.
export function readImages({ probe, committed, top, run, budget = BATCH_OUTPUT_BYTES }, visit) {
  const notes = [];
  for (const chunk of chunkFiles(probe.plan, probe.sizes, budget)) {
    const ids = [...new Set([].concat(...chunk.map((item) => item.ids)))];
    const blobs = ids.length ? parseBatch(run(["cat-file", "--batch"], { input: ids.join("\n") + "\n", buffer: true }), ids) : new Map();
    for (const item of chunk) {
      const images = { pre: null, post: null, preFailed: Boolean(item.preFailed), postFailed: Boolean(item.postFailed) };
      for (const key of ["pre", "post"]) {
        const side = item[key];
        if (!side) continue;
        const label = key === "pre" ? "base version" : committed ? "head version" : "working-tree file";
        let buffer = null;
        let reason = null;
        if (side.blob) {
          const blob = blobs.get(side.blob);
          if (!blob) reason = "its " + label + " (blob " + side.blob.slice(0, 7) + ") is not in the local object store";
          else buffer = blob.body;
        } else {
          try {
            if (lstatSync(top + "/" + side.disk).isFile()) buffer = readFileSync(top + "/" + side.disk);
          } catch { buffer = null; }
          if (buffer === null) reason = "its " + label + " is not a regular file";
          else if (buffer.length > MAX_IMAGE_BYTES) { reason = overBytes(label); buffer = null; }
        }
        let text = buffer === null ? null : decodeImage(buffer);
        if (text !== null && lineCount(text) > MAX_IMAGE_LINES) {
          reason = "its " + label + " is over " + MAX_IMAGE_LINES + " lines";
          text = null;
        }
        if (reason) {
          notes.push({ entry: item.entry, reason });
          images[key + "Failed"] = true;
        }
        images[key] = text;
      }
      visit(item.entry, images);
    }
  }
  return notes;
}
