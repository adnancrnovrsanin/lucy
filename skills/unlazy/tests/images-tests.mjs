#!/usr/bin/env node
// images-tests.mjs : unit tests for scripts/lib/images.mjs, the image loader of
// test-integrity.mjs. Zero dependencies, no git.
//
//   node tests/images-tests.mjs            run all
//   node tests/images-tests.mjs batch      run tests whose name contains "batch"
//
// Prints "N/N passed" on success.

import assert from "node:assert/strict";
import {
  BATCH_OUTPUT_BYTES, MAX_IMAGE_BYTES, chunkFiles, decodeImage, lineCount, parseBatch, parseBatchCheck, parseRaw, probeImages,
  readImages, sources,
} from "../scripts/lib/images.mjs";

const filter = process.argv[2] || "";
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const ID_A = "a".repeat(40);
const ID_B = "b".repeat(40);
const ID_C = "c".repeat(40);
const ZERO = "0".repeat(40);
const raw = (...records) => records.map((record) => record.join("\0")).join("\0") + "\0";

// ------------------------------------------------------------- listing

test("raw: modes, ids, and paths come from each record", () => {
  const entries = parseRaw(raw(
    [":100644 100644 " + ID_A + " " + ID_B + " M", "tests/a b.test.js"],
    [":000000 100644 " + ZERO + " " + ID_C + " A", "tests/new.test.js"],
    [":100644 000000 " + ID_A + " " + ZERO + " D", "tests/gone.test.js"]));
  assert.deepEqual(entries.map((e) => [e.status, e.oldPath, e.path, e.oldMode, e.newMode, e.oldId, e.newId]), [
    ["M", "tests/a b.test.js", "tests/a b.test.js", "100644", "100644", ID_A, ID_B],
    ["A", "tests/new.test.js", "tests/new.test.js", "000000", "100644", ZERO, ID_C],
    ["D", "tests/gone.test.js", "tests/gone.test.js", "100644", "000000", ID_A, ZERO],
  ]);
});

test("raw: a rename carries a score and both paths, a path may hold a newline", () => {
  const [entry] = parseRaw(raw([":100644 100755 " + ID_A + " " + ID_B + " R087", "old/x.test.js", "new/line\nbreak.test.js"]));
  assert.equal(entry.status, "R");
  assert.equal(entry.oldPath, "old/x.test.js");
  assert.equal(entry.path, "new/line\nbreak.test.js");
  assert.equal(entry.newMode, "100755");
});

test("raw: a copy is an addition with no pre-image", () => {
  const [entry] = parseRaw(raw([":100644 100644 " + ID_A + " " + ID_A + " C100", "tests/a.test.js", "tests/b.test.js"]));
  assert.equal(entry.status, "A");
  assert.equal(entry.oldPath, "tests/b.test.js");
  assert.equal(entry.path, "tests/b.test.js");
  assert.equal(sources(entry, true).pre, null);
});

test("raw: a record git did not write is refused, not skipped", () => {
  assert.throws(() => parseRaw("M\0tests/a.test.js\0"), /raw/);
});

test("sources: modes and range modes pick the blob, the disk, or a reason", () => {
  const entry = (status, oldMode, newMode) => ({ status, oldPath: "t/a", path: "t/a", oldMode, newMode, oldId: ID_A, newId: ID_B });
  assert.deepEqual(sources(entry("M", "100644", "100644"), true), { pre: { blob: ID_A }, post: { blob: ID_B } });
  assert.deepEqual(sources(entry("M", "100644", "100644"), false), { pre: { blob: ID_A }, post: { disk: "t/a" } });
  assert.deepEqual(sources(entry("D", "100644", "000000"), false), { pre: { blob: ID_A }, post: null });
  assert.match(sources(entry("T", "100644", "120000"), true).post.skip, /symbolic link/);
  assert.match(sources(entry("T", "100644", "120000"), false).post.skip, /symbolic link/);
  assert.match(sources(entry("M", "160000", "160000"), true).pre.skip, /submodule/);
});

// ------------------------------------------------------------- cat-file

test("batch-check: sizes and missing replies, in the order asked", () => {
  const sizes = parseBatchCheck(ID_A + " blob 12\n" + ID_B + " missing\n" + ID_C + " tree 40\n", [ID_A, ID_B, ID_C]);
  assert.deepEqual(sizes.get(ID_A), { type: "blob", size: 12 });
  assert.equal(sizes.get(ID_B), null);
  assert.deepEqual(sizes.get(ID_C), { type: "tree", size: 40 });
  assert.throws(() => parseBatchCheck(ID_B + " blob 1\n", [ID_A]), /batch-check/);
});

test("batch: a non-ASCII blob before another is sliced by bytes, not characters", () => {
  const first = Buffer.from("it('\u00fc\u2713 caf\u00e9', () => {});\n", "utf8");
  const second = Buffer.from("expect(1).toBe(1);\n", "utf8");
  const out = Buffer.concat([
    Buffer.from(ID_A + " blob " + first.length + "\n"), first, Buffer.from("\n"),
    Buffer.from(ID_B + " blob " + second.length + "\n"), second, Buffer.from("\n"),
  ]);
  const blobs = parseBatch(out, [ID_A, ID_B]);
  assert.equal(blobs.get(ID_A).body.toString("utf8"), "it('\u00fc\u2713 caf\u00e9', () => {});\n");
  assert.equal(blobs.get(ID_B).body.toString("utf8"), "expect(1).toBe(1);\n");
});

test("batch: a missing reply keeps the blobs after it in step", () => {
  const body = Buffer.from("x\n");
  const out = Buffer.concat([
    Buffer.from(ID_A + " missing\n"),
    Buffer.from(ID_B + " blob 2\n"), body, Buffer.from("\n"),
  ]);
  const blobs = parseBatch(out, [ID_A, ID_B]);
  assert.equal(blobs.get(ID_A), null);
  assert.equal(blobs.get(ID_B).body.toString(), "x\n");
});

test("batch: truncated output or an answer for another object is refused", () => {
  const short = Buffer.from(ID_A + " blob 10\nabc");
  assert.throws(() => parseBatch(short, [ID_A]), /truncated|ended/);
  const other = Buffer.from(ID_B + " blob 1\nx\n");
  assert.throws(() => parseBatch(other, [ID_A]), /answered/);
  const noSeparator = Buffer.from(ID_A + " blob 1\nxy");
  assert.throws(() => parseBatch(noSeparator, [ID_A]), /truncated/);
});

test("chunks: a file's blobs stay together and each chunk stays under the output budget", () => {
  const sizes = new Map([[ID_A, 20], [ID_B, 20], [ID_C, 30]]);
  const files = [{ ids: [ID_A, ID_B] }, { ids: [ID_C] }, { ids: [ID_A] }];
  const chunks = chunkFiles(files, sizes, 50);
  assert.deepEqual(chunks.map((chunk) => chunk.map((file) => file.ids.join("+"))), [[ID_A + "+" + ID_B], [ID_C, ID_A]]);
  assert.ok(BATCH_OUTPUT_BYTES >= 4 * MAX_IMAGE_BYTES);
});

// A fake git holding blobs by id, recording each call.
function fakeGit(blobs) {
  const calls = [];
  const run = (args, { input = "", buffer = false } = {}) => {
    calls.push(args.join(" "));
    const ids = input.split("\n").filter(Boolean);
    if (args[0] === "rev-list") return ids.map((id) => (blobs.has(id) ? id + " " : "?" + id)).join("\n") + "\n";
    if (args[1] === "--batch-check") return ids.map((id) => id + " blob " + blobs.get(id).length).join("\n") + "\n";
    assert.ok(buffer, "cat-file --batch must be read as bytes");
    return Buffer.concat(ids.map((id) => Buffer.concat([Buffer.from(id + " blob " + blobs.get(id).length + "\n"), blobs.get(id), Buffer.from("\n")])));
  };
  return { run, calls };
}
const modified = (path, oldId, newId) => ({ status: "M", oldPath: path, path, oldMode: "100644", newMode: "100644", oldId, newId });

test("load: batches split by blob bytes, keep each file's blobs together, and report a missing blob", () => {
  const ID_D = "d".repeat(40);
  const ID_E = "e".repeat(40);
  const blobs = new Map([[ID_A, Buffer.from("aaaaaa")], [ID_B, Buffer.from("bbbbbb")], [ID_C, Buffer.from("cccccc")], [ID_D, Buffer.from("dd")]]);
  const { run, calls } = fakeGit(blobs);
  const files = [
    { entry: modified("t/one", ID_A, ID_B), pre: true, post: true },
    { entry: modified("t/two", ID_C, ID_D), pre: true, post: true },
    { entry: modified("t/gone", ID_E, ID_D), pre: true, post: true },
  ];
  const probe = probeImages({ files, committed: true, top: ".", run });
  assert.deepEqual([...probe.missing].map((entry) => entry.path), ["t/gone"]);
  assert.deepEqual(probe.notes.map((note) => note.entry.path + ": " + note.reason),
    ["t/gone: its base version (blob eeeeeee) is not in the local object store"]);
  const seen = [];
  const notes = readImages({ probe, committed: true, top: ".", run, budget: 10 }, (entry, images) => seen.push([entry.path, images.pre, images.post]));
  assert.deepEqual(notes, []);
  assert.deepEqual(seen, [["t/one", "aaaaaa", "bbbbbb"], ["t/two", "cccccc", "dd"], ["t/gone", null, "dd"]]);
  assert.deepEqual(calls.filter((call) => call === "cat-file --batch").length, 2);
});

// ------------------------------------------------------------- decoding

test("decode: UTF-8 by default, UTF-16 by its byte order mark", () => {
  assert.equal(decodeImage(Buffer.from("caf\u00e9\n", "utf8")), "caf\u00e9\n");
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("it.skip('x')\n", "utf16le")]);
  assert.equal(decodeImage(le), "it.skip('x')\n");
  const be = Buffer.from(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from("ab", "utf16le").swap16()]));
  assert.equal(decodeImage(be), "ab");
});

test("lines: a trailing line without a newline counts", () => {
  assert.equal(lineCount(""), 0);
  assert.equal(lineCount("a\n"), 1);
  assert.equal(lineCount("a\nb"), 2);
  assert.equal(lineCount("\n\n\n"), 3);
});

// ------------------------------------------------------------- runner

const selected = tests.filter((t) => t.name.includes(filter));
const failures = [];
for (const t of selected) {
  try { t.fn(); } catch (error) { failures.push(t.name + "\n    " + String(error && error.stack || error).split("\n").slice(0, 6).join("\n    ")); }
}
for (const failure of failures) console.log("FAIL " + failure);
console.log((selected.length - failures.length) + "/" + selected.length + " passed");
process.exitCode = failures.length ? 1 : 0;
