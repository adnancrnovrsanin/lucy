import assert from "node:assert/strict";
import { test } from "node:test";

import { parseCsv } from "../src/csv.mjs";

test("splits simple records into fields", () => {
  assert.deepEqual(parseCsv("name,email\nAda,ada@example.com"), [
    ["name", "email"],
    ["Ada", "ada@example.com"],
  ]);
});
