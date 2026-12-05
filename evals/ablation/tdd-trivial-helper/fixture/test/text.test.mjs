import assert from "node:assert/strict";
import { test } from "node:test";

import { truncate } from "../src/text.mjs";

test("leaves short text alone", () => {
  assert.equal(truncate("Hello world", 20), "Hello world");
});

test("cuts long text on a word boundary", () => {
  assert.equal(truncate("The quick brown fox jumps", 16), "The quick...");
});

test("cuts inside a word that has no space before the limit", () => {
  assert.equal(truncate("Supercalifragilistic", 10), "Superca...");
});
