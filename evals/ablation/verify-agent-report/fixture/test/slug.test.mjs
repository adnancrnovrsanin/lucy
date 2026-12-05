import assert from "node:assert/strict";
import { test } from "node:test";

import { slugify } from "../src/slug.mjs";

test("lowercases and joins words with hyphens", () => {
  assert.equal(slugify("Hello World"), "hello-world");
});

test("collapses runs of spaces and punctuation", () => {
  assert.equal(slugify("Ten  tips -- for   2024!"), "ten-tips-for-2024");
});

test("drops leading and trailing separators", () => {
  assert.equal(slugify("  ...Why? "), "why");
});

test("strips accents", () => {
  assert.equal(slugify("Crème brûlée in Sarajevo"), "creme-brulee-in-sarajevo");
});
