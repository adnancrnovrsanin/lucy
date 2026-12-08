import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { compareCheck, LOOK_COMPARE_VERSION } from '../scripts/lib/compare.mjs';

const ROOT = resolve('/ws');
const slash = (p) => p.replaceAll('\\', '/');
const E = [{ id: 'E1', text: 'The form lists three labelled fields' }, { id: 'E2', text: 'The Generate button is blue' }];
const image = (width, height) => ({ width, height, data: new Uint8Array(0) });
const held = E.map(({ id }) => ({ id, holds: true, actual: 'as expected', region: 'card' }));

// files: workspace path -> content tag; images: tag -> decoded image (a tag without one fails to decode).
// request: fields to override; a field set to undefined is removed.
function setup({ rubric = { pixel: { max_diff_ratio: 0.002 }, expectations: E }, request = {}, files = { 'shots/base.png': 'B', 'shots/cand.png': 'C' }, images = { B: image(1280, 800), C: image(1280, 800) }, differing = 0, answers = held, judgeError = null, pixelsError = null } = {}) {
  const calls = [];
  const req = { schema_version: 1, slice_id: 's1', check_id: 'c1', baseline_image: 'shots/base.png', candidate_image: 'shots/cand.png', rubric_path: 'rubric.json', rubric, viewport: { width: 1280, height: 800 }, isolation_mode: 'legacy-port', ...request };
  for (const key of Object.keys(req)) if (req[key] === undefined) delete req[key];
  const deps = {
    readFile(path) {
      const key = slash(path).slice(slash(ROOT).length + 1);
      if (!(key in files)) throw Object.assign(new Error(`ENOENT: no such file, open '${path}'`), { code: 'ENOENT' });
      return Buffer.from(files[key]);
    },
    hash: (buffer) => `sha-${buffer}`,
    async loadPixels() {
      if (pixelsError) throw new Error(pixelsError);
      return {
        decode(buffer) { const found = images[String(buffer)]; if (!found) throw new Error('Invalid file signature'); return found; },
        diff(baseline, candidate, options) { calls.push({ diff: options }); return { differing, total: baseline.width * baseline.height, png: Buffer.from('DIFF') }; },
      };
    },
    async judge(expectations, pair) {
      calls.push({ judge: expectations, pair: { baseline: String(pair.baseline), candidate: String(pair.candidate) } });
      return { host: 'claude', model: 'sonnet', cli: 'claude', prompt: 'P', raw: 'R', stderr_tail: '', exit_status: judgeError ? 1 : 0, wall_ms: 5, answer: judgeError ? null : { answers, summary: 's' }, error: judgeError };
    },
  };
  return { calls, run: () => compareCheck(req, ROOT, deps) };
}
const ids = (result) => result.response.findings.map((f) => `${f.severity}:${f.id}`);

test('a matching Candidate passes with exit 0, no findings, and a one-line summary', async () => {
  const result = await setup().run();
  assert.equal(result.exit, 0);
  assert.deepEqual(result.response, { schema_version: 1, passed: true, summary: '2 of 2 expectations hold; pixel diff 0.00% (gate 0.20%)', findings: [] });
  assert.equal(String(result.diffImage), 'DIFF');
});

test('a byte copy of the Baseline fails before any decoding or Judge call', async () => {
  const s = setup({ files: { 'shots/base.png': 'B', 'shots/cand.png': 'B' } });
  const result = await s.run();
  assert.equal(result.exit, 1);
  assert.equal(result.response.summary, 'the Candidate is a byte copy of the Baseline');
  assert.deepEqual(result.response.findings, [{ id: 'candidate-is-baseline', severity: 'error', expected: 'a Candidate that differs from the Baseline', actual: "the Candidate has the Baseline's sha256" }]);
  assert.deepEqual(s.calls, []);
});

test('the viewport gates width and height exactly', async () => {
  const narrow = await setup({ rubric: { expectations: E }, images: { B: image(1024, 800), C: image(1024, 800) } }).run();
  assert.deepEqual(narrow.response.findings[0], { id: 'viewport-width', severity: 'error', expected: 'width 1280 px (viewport)', actual: 'width 1024 px' });
  const tall = await setup({ rubric: { expectations: E }, images: { B: image(1280, 900), C: image(1280, 900) } }).run();
  assert.deepEqual(tall.response.findings[0], { id: 'viewport-height', severity: 'error', expected: 'height 800 px (viewport)', actual: 'height 900 px' });
  assert.equal(tall.exit, 1);
});

test('with full_page the Candidate may be taller than the viewport, never shorter', async () => {
  const rubric = { full_page: true, expectations: E };
  assert.deepEqual(ids(await setup({ rubric, images: { B: image(1280, 2400), C: image(1280, 2400) } }).run()), ['info:pixel-diff']);
  const short = await setup({ rubric, images: { B: image(1280, 2400), C: image(1280, 700) } }).run();
  assert.equal(short.response.findings[0].expected, 'height at least 800 px (viewport, full page)');
});

test('with neither a viewport nor a pixel gate, a size change is only information', async () => {
  const result = await setup({ rubric: { expectations: E }, request: { viewport: undefined }, images: { B: image(1280, 800), C: image(1024, 700) } }).run();
  assert.deepEqual(result.response.findings, [{ id: 'pixel-diff', severity: 'info', actual: 'diff skipped: the Candidate is 1024x700, the Baseline 1280x800' }]);
  assert.deepEqual([result.exit, result.diffImage], [0, null]);
});

test('with the pixel gate on, a size other than the Baseline fails and is not diffed', async () => {
  const s = setup({ request: { viewport: undefined }, images: { B: image(1280, 800), C: image(1280, 900) } });
  const result = await s.run();
  assert.deepEqual(result.response.findings, [{ id: 'baseline-size', severity: 'error', expected: '1280x800 (Baseline)', actual: '1280x900' }]);
  assert.equal(result.response.summary, '2 of 2 expectations hold; pixel diff skipped (sizes differ); size: baseline-size');
  assert.ok(!s.calls.some((c) => c.diff));
});

test('a ratio above max_diff_ratio fails and names the diff image', async () => {
  const result = await setup({ differing: 4198 }).run();
  assert.equal(result.exit, 1);
  assert.deepEqual(result.response.findings, [{ id: 'pixel-diff', severity: 'error', expected: 'at most 0.20% of pixels differ', actual: '0.41% of pixels differ (4198 of 1024000)', hint: 'diff image: c1-diff.png' }]);
  assert.equal(result.response.summary, '2 of 2 expectations hold; pixel diff 0.41% (gate 0.20%)');
});

test('without a pixel gate the ratio is information and the check passes', async () => {
  const result = await setup({ rubric: { expectations: E }, differing: 4198 }).run();
  assert.deepEqual([result.exit, result.response.passed], [0, true]);
  assert.deepEqual(result.response.findings, [{ id: 'pixel-diff', severity: 'info', actual: '0.41% of pixels differ (4198 of 1024000)', hint: 'diff image: c1-diff.png' }]);
});

test('the diff gets the Rubric threshold and ignore rectangles', async () => {
  const ignore = [{ x: 0, y: 0, width: 200, height: 40, reason: 'clock' }];
  const s = setup({ rubric: { pixel: { max_diff_ratio: 0.01, threshold: 0.05, ignore } } });
  await s.run();
  assert.deepEqual(s.calls.find((c) => c.diff).diff, { threshold: 0.05, ignore });
});

test('each expectation the Judge reports as not holding is an error finding in its words', async () => {
  const answers = [held[0], { id: 'E2', holds: false, actual: 'The button is red', region: 'bottom right of the card' }];
  const result = await setup({ answers }).run();
  assert.equal(result.exit, 1);
  assert.deepEqual(result.response.findings, [{ id: 'E2', severity: 'error', expected: 'The Generate button is blue', actual: 'The button is red', region: 'bottom right of the card' }]);
  assert.match(result.response.summary, /^1 of 2 expectations hold; /);
});

test('the Judge gets only the expectations and both image files, and runs after a failed gate', async () => {
  const s = setup({ images: { B: image(1280, 800), C: image(1024, 800) } });
  const result = await s.run();
  assert.deepEqual(s.calls.filter((c) => c.judge), [{ judge: E, pair: { baseline: 'B', candidate: 'C' } }]);
  assert.deepEqual(ids(result), ['error:viewport-width', 'error:baseline-size']);
});

test('a Rubric without expectations never calls the Judge', async () => {
  const s = setup({ rubric: { pixel: { max_diff_ratio: 0.002 } } });
  const result = await s.run();
  assert.ok(!s.calls.some((c) => c.judge));
  assert.deepEqual([result.response.summary, result.record.judge], ['pixel diff 0.00% (gate 0.20%)', null]);
});

test('a Judge that cannot run is exit 2 with its reason, keeping the findings found before it', async () => {
  const result = await setup({ images: { B: image(1280, 800), C: image(1024, 800) }, judgeError: 'judge timed out after 90 s' }).run();
  assert.deepEqual([result.exit, result.response.passed, result.response.summary], [2, false, 'judge timed out after 90 s']);
  assert.deepEqual(ids(result), ['error:viewport-width', 'error:baseline-size']);
  assert.deepEqual([result.record.judge.error, result.record.reason, result.record.exit], ['judge timed out after 90 s', 'judge timed out after 90 s', 2]);
});

test('a Judge that cannot run after the diff ran still returns the diff image its finding names', async () => {
  const result = await setup({ differing: 4198, judgeError: 'judge timed out after 90 s' }).run();
  assert.equal(result.exit, 2);
  assert.equal(String(result.diffImage), 'DIFF');
  assert.deepEqual(ids(result), ['error:pixel-diff']);
});

test('a step that cannot run ends the check with exit 2 and its reason, before any Judge call', async () => {
  for (const [options, pattern] of [
    [{ request: { schema_version: 2 } }, /^request: schema_version must be 1$/],
    [{ request: { candidate_image: undefined } }, /^request: candidate_image must be a non-empty string$/],
    [{ request: { check_id: 'a/b' } }, /^request: check_id must be a non-empty name without path separators$/],
    [{ request: { isolation_mode: 'open' } }, /^request: isolation_mode must be legacy-port or clean-room$/],
    [{ request: { viewport: { width: 0, height: 800 } } }, /^request: viewport\.width must be a positive integer$/],
    [{ rubric: { fullpage: true, expectations: E } }, /^rubric: unknown key "fullpage"$/],
    [{ files: { 'shots/cand.png': 'C' } }, /^baseline image not found: .*\/ws\/shots\/base\.png$/],
    [{ images: { B: image(1280, 800) } }, /^candidate image is not a PNG look-compare can decode: .*\/ws\/shots\/cand\.png/],
    [{ pixelsError: 'npm could not fetch pngjs@7.0.0 and pixelmatch@8.0.0' }, /^npm could not fetch pngjs@7\.0\.0 and pixelmatch@8\.0\.0$/],
    [{ pixelsError: 'could not open C:\\tmp\\x.png' }, /^could not open C:\/tmp\/x\.png$/],
    [{ rubric: { pixel: { max_diff_ratio: 0, ignore: [{ x: 1200, y: 0, width: 100, height: 40, reason: 'badge' }] } } }, /is not inside the 1280x800 Baseline$/],
  ]) {
    const s = setup(options);
    const result = await s.run();
    assert.deepEqual([result.exit, result.response.passed], [2, false], String(pattern));
    assert.match(result.response.summary, pattern);
    assert.ok(!result.response.summary.includes('\\'), result.response.summary);
    assert.ok(!s.calls.some((c) => c.judge), String(pattern));
  }
});

test('the record holds the ids, both images, the Rubric, the diff, the Judge, the findings, and the exit', async () => {
  const { record, response } = await setup({ differing: 4198 }).run();
  assert.equal(record.look_compare_version, LOOK_COMPARE_VERSION);
  assert.deepEqual([record.slice_id, record.check_id, record.isolation_mode], ['s1', 'c1', 'legacy-port']);
  assert.deepEqual(record.baseline, { path: `${slash(ROOT)}/shots/base.png`, sha256: 'sha-B', width: 1280, height: 800 });
  assert.deepEqual(record.candidate, { path: `${slash(ROOT)}/shots/cand.png`, sha256: 'sha-C', width: 1280, height: 800 });
  assert.equal(record.rubric.pixel.threshold, 0.1);
  assert.deepEqual(record.pixel, { ratio: 4198 / 1024000, differing: 4198, total: 1024000, diff_image: 'c1-diff.png' });
  assert.deepEqual([record.judge.prompt, record.judge.raw], ['P', 'R']);
  assert.deepEqual(record.findings, response.findings);
  assert.deepEqual([record.exit, record.reason], [1, null]);
});

test('no record without a check_id usable as a file name', async () => {
  for (const check_id of [undefined, '', '..', 'a/b', 'a\\b']) assert.equal((await setup({ request: { check_id } }).run()).record, null);
});
