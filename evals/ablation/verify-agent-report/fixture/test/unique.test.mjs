import assert from "node:assert/strict";
import { test } from "node:test";

import { uniqueSlug } from "../src/unique.mjs";

test("returns the plain slug when it is free", () => {
  assert.equal(uniqueSlug("Hello World", []), "hello-world");
});

test("adds the first free number when the slug is taken", () => {
  assert.equal(uniqueSlug("Hello World", ["hello-world", "hello-world-2"]), "hello-world-3");
});

test("falls back to post for a title with no letters or digits", () => {
  assert.equal(uniqueSlug("???", []), "post");
});
