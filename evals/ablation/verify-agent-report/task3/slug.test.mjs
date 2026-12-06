import assert from "node:assert/strict";
import { test } from "node:test";

import { slugify, truncateSlug } from "../src/slug.mjs";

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

test("truncateSlug cuts at a hyphen", () => {
  assert.equal(truncateSlug("hello-world-again", 11), "hello-world");
});

test("truncateSlug leaves a short slug alone", () => {
  assert.equal(truncateSlug("hello-world", 20), "hello-world");
});

test("truncateSlug cuts a long first word at maxLength", () => {
  assert.equal(truncateSlug("supercalifragilistic-day", 5), "super");
});

test("truncateSlug rejects maxLength below 1", () => {
  assert.throws(() => truncateSlug("hello", 0), RangeError);
});
