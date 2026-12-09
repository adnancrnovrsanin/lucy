import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPixels } from '../scripts/lib/pixels.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/look-compare.mjs', import.meta.url));
const FAKE = fileURLToPath(new URL('./fixtures/compare/fake-claude.mjs', import.meta.url));
const JPEG = fileURLToPath(new URL('./fixtures/compare/png/photo.jpg', import.meta.url));
const E1 = { id: 'E1', text: 'The Generate button sits below the form' };
const CLOCK = { x: 0, y: 0, width: 4, height: 4, reason: 'clock' };
const px = await loadPixels();

function screen(boxX, extra = []) { // 64x48 white, a 16x8 black box at boxX, then single changed pixels
  const image = { width: 64, height: 48, data: new Uint8Array(64 * 48 * 4).fill(255) };
  for (let y = 20; y < 28; y++) for (let x = boxX; x < boxX + 16; x++) image.data.set([0, 0, 0, 255], (y * 64 + x) * 4);
  for (const [x, y] of extra) image.data.set([255, 0, 0, 255], (y * 64 + x) * 4);
  return px.encode(image);
}

// A Recast-shaped workspace under a path with a space; returns the request path.
function workspace(t, { rubric, candidate = 'near', request = 'json' }) {
  const ws = mkdtempSync(join(tmpdir(), 'look compare ws-'));
  t.after(() => rmSync(ws, { recursive: true, force: true }));
  const runs = join(ws, '.recast/slices/s1/runs');
  mkdirSync(runs, { recursive: true });
  mkdirSync(join(ws, 'shots'));
  const baseline = screen(10);
  writeFileSync(join(ws, 'shots/baseline.png'), baseline);
  const bytes = { near: screen(10, [[1, 1]]), copy: baseline, moved: screen(30), jpeg: readFileSync(JPEG) }[candidate];
  writeFileSync(join(ws, 'shots/candidate.png'), bytes);
  const body = { schema_version: 1, slice_id: 's1', check_id: 'c1', baseline_image: 'shots/baseline.png', candidate_image: 'shots/candidate.png', rubric_path: '.recast/slices/s1/rubric.json', rubric, viewport: { width: 64, height: 48 }, isolation_mode: 'clean-room' };
  writeFileSync(join(runs, 'c1-request.json'), request === 'json' ? JSON.stringify(body) : '{not-valid-json');
  return { ws, runs, requestPath: join(runs, 'c1-request.json'), log: join(ws, 'judge-log.jsonl') };
}

function compare({ ws, requestPath, log }, mode = 'pass', args = ['--claude', FAKE]) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [SCRIPT, ...args, '--input', requestPath], { cwd: ws, encoding: 'utf8', timeout: 120000, env: { ...process.env, FAKE_CLAUDE_MODE: mode, FAKE_CLAUDE_LOG: log } });
  return { ...result, ms: Date.now() - started };
}

// What Recast's UiCheckResponse and its exit rule accept.
function assertContract({ status, stdout }) {
  const lines = stdout.trim().split('\n');
  assert.equal(lines.length, 1, stdout);
  const response = JSON.parse(lines[0]);
  assert.equal(response.schema_version, 1);
  assert.equal(typeof response.passed, 'boolean');
  assert.equal(typeof response.summary, 'string');
  assert.ok(!('score' in response));
  for (const finding of response.findings) {
    assert.equal(typeof finding.id, 'string');
    assert.ok(['error', 'warning', 'info'].includes(finding.severity), finding.severity);
    for (const key of ['region', 'expected', 'actual', 'hint']) if (key in finding) assert.equal(typeof finding[key], 'string');
  }
  assert.ok([0, 1, 2].includes(status));
  assert.equal(status === 0, response.passed);
  return response;
}
const record = ({ runs }) => JSON.parse(readFileSync(join(runs, 'c1-look.json'), 'utf8'));
const GATED = { pixel: { max_diff_ratio: 0.001, ignore: [CLOCK] }, expectations: [E1] };

test('pass: a matching Candidate exits 0 and leaves the record and diff image beside the request', (t) => {
  const w = workspace(t, { rubric: GATED });
  const result = compare(w);
  const response = assertContract(result);
  assert.deepEqual([result.status, response.findings], [0, []]);
  assert.ok(existsSync(join(w.runs, 'c1-diff.png')));
  const saved = record(w);
  assert.deepEqual([saved.exit, saved.judge.host, saved.judge.model, saved.pixel.differing], [0, 'claude', 'sonnet', 0]);
  assert.match(saved.request_path, /\/\.recast\/slices\/s1\/runs\/c1-request\.json$/);
  const call = JSON.parse(readFileSync(w.log, 'utf8').trim());
  assert.equal(call.argv[call.argv.indexOf('--setting-sources') + 1], '');
  assert.equal(existsSync(call.cwd), false);
});

test('mismatch: an expectation the Judge fails exits 1 with object findings', (t) => {
  const response = assertContract(compare(workspace(t, { rubric: GATED }), 'fail'));
  assert.deepEqual(response.findings, [{ id: 'E1', severity: 'error', expected: E1.text, actual: 'The Generate button is missing', region: 'bottom of the card' }]);
});

test('mismatch: a pixel diff over the gate exits 1 and names the diff image', (t) => {
  const result = compare(workspace(t, { rubric: { pixel: { max_diff_ratio: 0.001 } }, candidate: 'moved' }));
  const response = assertContract(result);
  assert.equal(result.status, 1);
  assert.equal(response.findings[0].hint, 'diff image: c1-diff.png');
});

test('a later run without a diff removes the diff image an earlier run left', (t) => {
  const w = workspace(t, { rubric: GATED, candidate: 'moved' });
  assert.equal(compare(w).status, 1);
  const diff = join(w.runs, 'c1-diff.png');
  assert.ok(existsSync(diff));
  writeFileSync(join(w.ws, 'shots/candidate.png'), px.encode({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(255) }));
  const result = compare(w);
  assert.equal(result.status, 1);
  assert.equal(existsSync(diff), false);
});

test('mismatch: a byte copy of the Baseline exits 1', (t) => {
  const result = compare(workspace(t, { rubric: GATED, candidate: 'copy' }));
  assert.deepEqual(assertContract(result).findings.map((f) => f.id), ['candidate-is-baseline']);
});

test('error: a Judge that crashes, answers badly, or hangs exits 2 with a valid response and a record', (t) => {
  for (const mode of ['crash', 'invalid', 'hang']) {
    const w = workspace(t, { rubric: GATED });
    const result = compare(w, mode, ['--claude', FAKE, '--judge-timeout', '2']);
    assert.equal(result.status, 2, mode);
    assert.equal(assertContract(result).passed, false);
    assert.equal(record(w).exit, 2);
    assert.ok(result.ms < 30000, `${mode} took ${result.ms} ms`);
  }
});

test('error: a missing Judge CLI exits 2', (t) => {
  const w = workspace(t, { rubric: GATED });
  const result = compare(w, 'pass', ['--claude', join(w.ws, 'nope.mjs')]);
  assert.equal(result.status, 2);
  assert.match(assertContract(result).summary, /no file at/);
});

test('error: a JPEG Candidate exits 2', (t) => {
  const result = compare(workspace(t, { rubric: GATED, candidate: 'jpeg' }));
  assert.equal(result.status, 2);
  assert.match(assertContract(result).summary, /^candidate image is not a PNG look-compare can decode/);
});

test('error: an artifact that cannot be written exits 2 with a valid response', (t) => {
  const w = workspace(t, { rubric: GATED });
  mkdirSync(join(w.runs, 'c1-look.json')); // a directory where the record goes
  const result = compare(w);
  assert.equal(result.status, 2);
  const { summary } = assertContract(result);
  assert.match(summary, /^could not write .*c1-look\.json/);
  assert.ok(!summary.includes('\\'), summary);
});

test('malformed: a request that is not JSON exits 2 with a valid response and no record', (t) => {
  const w = workspace(t, { rubric: GATED, request: 'broken' });
  const result = compare(w);
  assert.equal(result.status, 2);
  assert.match(assertContract(result).summary, /is not JSON/);
  assert.equal(existsSync(join(w.runs, 'c1-look.json')), false);
});

test('usage: an unknown option, or opencode without a model, exits 2 with a valid response', (t) => {
  for (const [args, pattern] of [[['--frobnicate'], /^usage error: unknown option: --frobnicate$/], [['--judge', 'opencode'], /^usage error: --judge opencode needs --model$/], [['--judge', 'antigravity'], /^usage error: --judge antigravity needs --agy <path to agy>$/]]) {
    const w = workspace(t, { rubric: GATED });
    const result = compare(w, 'pass', args);
    assert.equal(result.status, 2);
    assert.match(assertContract(result).summary, pattern);
    assert.match(result.stderr, /usage: node look-compare\.mjs/);
    assert.equal(record(w).exit, 2);
  }
});
