import assert from "node:assert/strict";
import { test } from "node:test";

import { parseDate } from "../src/date.mjs";

const iso = (date) => date.toISOString();

test("parses YYYY-MM-DD as midnight UTC", () => {
  assert.equal(iso(parseDate("2024-03-05")), "2024-03-05T00:00:00.000Z");
});

test("parses DD/MM/YYYY day first", () => {
  assert.equal(iso(parseDate("31/01/2024")), "2024-01-31T00:00:00.000Z");
});

test("parses single-digit day and month", () => {
  assert.equal(iso(parseDate("5/3/2024")), "2024-03-05T00:00:00.000Z");
});

test("keeps the time of a full ISO timestamp", () => {
  assert.equal(iso(parseDate("2024-03-05T14:30:00+01:00")), "2024-03-05T13:30:00.000Z");
});

test("rejects text that is not a date", () => {
  assert.throws(() => parseDate("next Tuesday"), RangeError);
  assert.throws(() => parseDate("2024/03/05"), RangeError);
});

test("rejects an impossible calendar date", () => {
  assert.throws(() => parseDate("2023-02-29"), RangeError);
  assert.throws(() => parseDate("31/04/2024"), RangeError);
});
