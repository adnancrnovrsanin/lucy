// Parses the free-form rubric object Recast sends into a typed Rubric.
// Strict: an unknown key or a value of the wrong type is an error, because a
// misspelled gate that silently falls back to a default would pass a check
// the author meant to be strict. Every message starts with "rubric" and is
// surfaced verbatim as the summary of an exit-2 response.

export const FIXED_FINDING_IDS = ["candidate-is-baseline", "viewport-width", "viewport-height", "baseline-size", "pixel-diff"];

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === "string" && value.length > 0;
const isRatio = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

function rejectUnknownKeys(object, allowed, path) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) throw new Error(`${path}: unknown key "${key}"`);
  }
}

function parseIgnore(raw, path) {
  if (!Array.isArray(raw)) throw new Error(`${path} must be a list`);
  return raw.map((item, index) => {
    const at = `${path}[${index}]`;
    if (!isObject(item)) throw new Error(`${at} must be an object`);
    rejectUnknownKeys(item, ["x", "y", "width", "height", "reason"], at);
    const rect = {};
    for (const [key, min] of [["x", 0], ["y", 0], ["width", 1], ["height", 1]]) {
      const value = item[key];
      if (!Number.isInteger(value) || value < min) throw new Error(`${at}.${key} must be an integer of at least ${min}`);
      rect[key] = value;
    }
    if (!isNonEmptyString(item.reason)) throw new Error(`${at}.reason must be a non-empty string`);
    rect.reason = item.reason;
    return rect;
  });
}

function parsePixel(raw) {
  const path = "rubric.pixel";
  if (!isObject(raw)) throw new Error(`${path} must be an object`);
  rejectUnknownKeys(raw, ["max_diff_ratio", "threshold", "ignore"], path);
  for (const key of ["max_diff_ratio", "threshold"]) {
    if (raw[key] !== undefined && !isRatio(raw[key])) throw new Error(`${path}.${key} must be a number from 0 to 1`);
  }
  return {
    max_diff_ratio: raw.max_diff_ratio ?? null,
    threshold: raw.threshold ?? 0.1,
    ignore: raw.ignore === undefined ? [] : parseIgnore(raw.ignore, `${path}.ignore`),
  };
}

function parseExpectations(raw) {
  const path = "rubric.expectations";
  if (!Array.isArray(raw)) throw new Error(`${path} must be a list`);
  const seen = new Set();
  return raw.map((item, index) => {
    const at = `${path}[${index}]`;
    if (!isObject(item)) throw new Error(`${at} must be an object`);
    rejectUnknownKeys(item, ["id", "text"], at);
    if (!isNonEmptyString(item.id)) throw new Error(`${at}.id must be a non-empty string`);
    if (!isNonEmptyString(item.text)) throw new Error(`${at}.text must be a non-empty string`);
    if (!/^[A-Za-z0-9._-]+$/.test(item.id)) throw new Error(`${at}.id must use only letters, digits, ".", "_", and "-"`);
    if (FIXED_FINDING_IDS.includes(item.id)) throw new Error(`${at}.id "${item.id}" is reserved for a look-compare finding`);
    if (seen.has(item.id)) throw new Error(`${at}.id "${item.id}" is used twice`);
    seen.add(item.id);
    return { id: item.id, text: item.text };
  });
}

export function parseRubric(raw) {
  if (!isObject(raw)) throw new Error("rubric must be a JSON object");
  rejectUnknownKeys(raw, ["full_page", "pixel", "expectations"], "rubric");
  if (raw.full_page !== undefined && typeof raw.full_page !== "boolean") throw new Error("rubric.full_page must be true or false");
  const rubric = {
    full_page: raw.full_page ?? false,
    pixel: parsePixel(raw.pixel ?? {}),
    expectations: raw.expectations === undefined ? [] : parseExpectations(raw.expectations),
  };
  if (rubric.pixel.max_diff_ratio === null && rubric.expectations.length === 0) {
    throw new Error("rubric has no gate: set pixel.max_diff_ratio or list expectations");
  }
  return rubric;
}

export function checkIgnoreBounds(rubric, size) {
  rubric.pixel.ignore.forEach((rect, index) => {
    if (rect.x + rect.width > size.width || rect.y + rect.height > size.height) {
      throw new Error(`rubric.pixel.ignore[${index}] (x ${rect.x}, y ${rect.y}, ${rect.width}x${rect.height}) is not inside the ${size.width}x${size.height} Baseline`);
    }
  });
}
