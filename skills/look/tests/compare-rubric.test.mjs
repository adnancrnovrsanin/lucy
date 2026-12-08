import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkIgnoreBounds, FIXED_FINDING_IDS, parseRubric } from '../scripts/lib/rubric.mjs';

const E1 = { id: 'E1', text: 'The Save button is blue' };
const withE1 = (extra) => ({ expectations: [E1], ...extra });
const rect = (extra) => ({ x: 0, y: 0, width: 1, height: 1, reason: 'r', ...extra });

test('an expectations-only rubric gets every default', () => {
  assert.deepEqual(parseRubric(withE1()), { full_page: false, pixel: { max_diff_ratio: null, threshold: 0.1, ignore: [] }, expectations: [E1] });
});

test('a pixel-only rubric keeps its values', () => {
  const ignore = [{ x: 0, y: 0, width: 200, height: 40, reason: 'clock' }];
  assert.deepEqual(parseRubric({ full_page: true, pixel: { max_diff_ratio: 0.002, threshold: 0.05, ignore } }), { full_page: true, pixel: { max_diff_ratio: 0.002, threshold: 0.05, ignore }, expectations: [] });
});

test('an unknown key at any level is rejected by name', () => {
  for (const [raw, pattern] of [
    [withE1({ fullpage: true }), /^rubric: unknown key "fullpage"$/],
    [withE1({ pixel: { max_ratio: 0.1 } }), /^rubric\.pixel: unknown key "max_ratio"$/],
    [withE1({ pixel: { ignore: [rect({ colour: 1 })] } }), /^rubric\.pixel\.ignore\[0\]: unknown key "colour"$/],
    [{ expectations: [{ ...E1, note: 'n' }] }, /^rubric\.expectations\[0\]: unknown key "note"$/],
  ]) assert.throws(() => parseRubric(raw), { message: pattern });
});

test('a value of the wrong type or out of range is rejected', () => {
  for (const [raw, pattern] of [
    ['nope', /^rubric must be a JSON object$/],
    [[], /^rubric must be a JSON object$/],
    [withE1({ full_page: 'yes' }), /^rubric\.full_page must be true or false$/],
    [withE1({ pixel: { max_diff_ratio: 1.5 } }), /^rubric\.pixel\.max_diff_ratio must be a number from 0 to 1$/],
    [withE1({ pixel: { threshold: -0.1 } }), /^rubric\.pixel\.threshold must be a number from 0 to 1$/],
    [withE1({ pixel: { ignore: {} } }), /^rubric\.pixel\.ignore must be a list$/],
    [withE1({ pixel: { ignore: [rect({ x: 0.5 })] } }), /^rubric\.pixel\.ignore\[0\]\.x must be an integer of at least 0$/],
    [withE1({ pixel: { ignore: [rect({ width: 0 })] } }), /^rubric\.pixel\.ignore\[0\]\.width must be an integer of at least 1$/],
    [withE1({ pixel: { ignore: [rect({ reason: '' })] } }), /^rubric\.pixel\.ignore\[0\]\.reason must be a non-empty string$/],
    [{ expectations: [{ id: 'E1', text: '' }] }, /^rubric\.expectations\[0\]\.text must be a non-empty string$/],
  ]) assert.throws(() => parseRubric(raw), { message: pattern });
});

test('expectation ids are unique, plain, and never a fixed finding id', () => {
  assert.throws(() => parseRubric({ expectations: [E1, { id: 'E1', text: 'b' }] }), { message: /^rubric\.expectations\[1\]\.id "E1" is used twice$/ });
  assert.throws(() => parseRubric({ expectations: [{ id: 'E 1', text: 'a' }] }), { message: /^rubric\.expectations\[0\]\.id must use only letters, digits, "\.", "_", and "-"$/ });
  for (const id of FIXED_FINDING_IDS) assert.throws(() => parseRubric({ expectations: [{ id, text: 'a' }] }), { message: /is reserved for a look-compare finding$/ });
});

test('a rubric with no gate is rejected', () => {
  for (const raw of [{}, { expectations: [] }, { pixel: { threshold: 0.1, ignore: [] } }, { full_page: true }]) {
    assert.throws(() => parseRubric(raw), { message: /^rubric has no gate: set pixel\.max_diff_ratio or list expectations$/ });
  }
});

test('an ignore rectangle must lie wholly inside the Baseline', () => {
  const rubric = parseRubric({ pixel: { max_diff_ratio: 0, ignore: [{ x: 0, y: 0, width: 200, height: 40, reason: 'clock' }, { x: 1200, y: 0, width: 100, height: 40, reason: 'badge' }] } });
  assert.throws(() => checkIgnoreBounds(rubric, { width: 1280, height: 800 }), { message: /^rubric\.pixel\.ignore\[1\] \(x 1200, y 0, 100x40\) is not inside the 1280x800 Baseline$/ });
  assert.doesNotThrow(() => checkIgnoreBounds(rubric, { width: 1300, height: 800 }));
});
