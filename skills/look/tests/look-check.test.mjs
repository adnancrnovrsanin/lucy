import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runChecks } from '../scripts/look-check.mjs';
import { computeFingerprint } from '../scripts/lib/fingerprint.mjs';
import { scenarioDigest } from '../scripts/lib/scenario.mjs';
import { project, writeFiles } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/look-check.mjs', import.meta.url));
const SCENARIO = `## S1: open the cart

- S1.E1: two items

## S2: open a missing product

Signal: 404 /api/products/999
- S2.E1: says it is gone
`;
const RUN = '2026-12-08T10-00-00-000Z';
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

// A project whose scenario has one run, recorded for the current code.
function lookProject({ judged = true, steps = ['S1', 'S2'], signals = [] } = {}) {
  const root = project();
  const dir = join(root, '.lucy/look/checkout');
  writeFiles(dir, { 'scenario.md': SCENARIO });
  const shots = Object.fromEntries(
    steps.map((s) => [s, { desktop: { status: 'captured', screenshot: `desktop/${s}.png` }, mobile: { status: 'captured', screenshot: `mobile/${s}.png` } }]),
  );
  const record = {
    version: 1,
    scenarioDigest: scenarioDigest(SCENARIO),
    driver: 'playwright',
    target: 'web',
    viewports: ['desktop', 'mobile'],
    steps: shots,
    signals,
    notCaptured: [],
    fingerprint: computeFingerprint(root),
    timestamp: '2026-12-08T10:00:00.000Z',
  };
  writeFiles(dir, { [`runs/${RUN}/record.json`]: JSON.stringify(record) });
  if (judged) writeFiles(dir, { [`runs/${RUN}/verdict.md`]: '# Verdict\n' });
  return { root, dir, runDir: join(dir, 'runs', RUN) };
}

async function check(args, deps) {
  const lines = [];
  const code = await runChecks(args, { print: (line) => lines.push(line), ...deps });
  return { code, out: lines.join('\n') };
}

test('coverage of a complete run prints LOOK-OK', async () => {
  const { dir } = lookProject();

  const { code, out } = await check(['--coverage', dir]);

  assert.equal(code, 0);
  assert.match(out, /^LOOK-OK/m);
});

test('coverage of a run missing a step fails and names the step', async () => {
  const { dir } = lookProject({ steps: ['S1'] });

  const { code, out } = await check(['--coverage', dir]);

  assert.equal(code, 1);
  assert.match(out, /^LOOK-FAIL coverage: S2 has no desktop capture$/m);
  assert.doesNotMatch(out, /LOOK-OK/);
});

test('coverage with no run at all fails', async () => {
  const { dir } = lookProject();
  rmSync(join(dir, 'runs'), { recursive: true });

  const { code, out } = await check(['--coverage', dir]);

  assert.equal(code, 1);
  assert.match(out, /^LOOK-FAIL coverage: no run yet/m);
});

test('a judged run of the current code and scenario is fresh', async () => {
  const { dir } = lookProject();

  const { code, out } = await check(['--fresh', dir]);

  assert.equal(code, 0, out);
  assert.match(out, /^LOOK-OK/m);
});

test('an edit to a tracked file makes the judged run stale', async () => {
  const { root, dir } = lookProject();
  writeFileSync(join(root, 'src/app.js'), 'export const total = 41;\n');

  const { code, out } = await check(['--fresh', dir]);

  assert.equal(code, 1);
  assert.match(out, /^LOOK-FAIL fresh: /m);
});

test('a new untracked file makes the judged run stale', async () => {
  const { root, dir } = lookProject();
  writeFiles(root, { 'src/extra.js': 'export {};\n' });

  const { code } = await check(['--fresh', dir]);

  assert.equal(code, 1);
});

test('an edit under .lucy/ keeps the judged run fresh', async () => {
  const { root, dir } = lookProject();
  writeFiles(root, { '.lucy/notes/n.md': 'note\n' });

  const { code, out } = await check(['--fresh', dir]);

  assert.equal(code, 0, out);
});

test('an expectation edited after the run makes it stale until a new run is judged', async () => {
  const { dir } = lookProject();
  writeFileSync(join(dir, 'scenario.md'), SCENARIO.replace('two items', 'three items'));

  const { code, out } = await check(['--fresh', dir]);

  assert.equal(code, 1);
  assert.match(out, /^LOOK-FAIL fresh: scenario\.md changed after the judged run/m);
});

test('freshness reads the newest judged run, not a newer unjudged one', async () => {
  const { dir } = lookProject({ judged: false });

  const { code, out } = await check(['--fresh', dir]);

  assert.equal(code, 1);
  assert.match(out, /^LOOK-FAIL fresh: no judged run/m);
});

test('freshness outside a git repository fails with the reason', async () => {
  const { root, dir } = lookProject();
  rmSync(join(root, '.git'), { recursive: true, force: true });

  const { code, out } = await check(['--fresh', dir]);

  assert.equal(code, 1);
  assert.match(out, /^LOOK-FAIL fresh: not a git repository/m);
});

test('combined checks print one failure line each and no LOOK-OK when one fails', async () => {
  const { root, dir } = lookProject({ steps: ['S1'] });
  writeFileSync(join(root, 'src/app.js'), 'changed\n');

  const { code, out } = await check(['--coverage', '--fresh', dir]);

  assert.equal(code, 1);
  assert.equal(out.match(/^LOOK-FAIL coverage:/gm).length, 2);
  assert.equal(out.match(/^LOOK-FAIL fresh:/gm).length, 1);
  assert.doesNotMatch(out, /LOOK-OK/);
});

test('a failure line never carries the LOOK-OK token, even from a path', async () => {
  const { root } = lookProject();
  const dir = join(root, '.lucy/look/LOOK-OK');
  writeFiles(dir, { 'scenario.md': SCENARIO });

  const { code, out } = await check(['--coverage', dir]);

  assert.equal(code, 1);
  assert.doesNotMatch(out, /LOOK-OK/);
});

test('rerun without a script fails: a host browser run yields only the manual gate', async () => {
  const { dir } = lookProject();

  const { code, out } = await check(['--rerun', dir], { runScenario: () => assert.fail('must not run') });

  assert.equal(code, 1);
  assert.match(out, /^LOOK-FAIL rerun: no script\.mjs; a host browser run yields only the manual gate/m);
});

test('rerun runs the helper, then checks coverage and hard signals on the new run', async () => {
  const { dir } = lookProject();
  writeFiles(dir, { 'script.mjs': 'export default async () => {};\n' });
  const newRun = '2026-12-08T11-00-00-000Z';
  const record = JSON.parse(readFileSync(join(dir, 'runs', RUN, 'record.json'), 'utf8'));
  record.signals = [{ kind: 'request', step: 'S1', viewport: 'desktop', url: 'http://localhost/api/cart', status: 500 }];
  let called = null;
  const runScenario = async (scenarioDir) => {
    called = scenarioDir;
    writeFiles(scenarioDir, { [`runs/${newRun}/record.json`]: JSON.stringify(record) });
    return { status: 'ran', runDir: join(scenarioDir, 'runs', newRun) };
  };

  const { code, out } = await check(['--rerun', dir], { runScenario });

  assert.equal(called, dir);
  assert.equal(code, 1);
  assert.match(out, /^LOOK-FAIL signals: S1 desktop: request 500 http:\/\/localhost\/api\/cart$/m);
});

test('rerun reports a helper that could not observe as Not verified', async () => {
  const { dir } = lookProject();
  writeFiles(dir, { 'script.mjs': 'export default async () => {};\n' });
  const runScenario = async () => ({ status: 'not-verified', reason: 'browser download needed' });

  const { code, out } = await check(['--rerun', dir], { runScenario });

  assert.equal(code, 1);
  assert.match(out, /^LOOK-FAIL rerun: Not verified: browser download needed$/m);
});

test('record from a host browser marks console, page errors, and requests as not captured', async () => {
  const { dir } = lookProject();
  const runDir = join(dir, 'runs', '2026-12-08T12-00-00-000Z');
  writeFiles(runDir, { 'desktop/S1.png': PNG, 'desktop/S2.png': PNG, 'mobile/S1.png': PNG, 'mobile/S2.png': PNG });

  const { code, out } = await check(['--record', runDir, '--driver', 'claude-in-chrome', '--coverage']);
  const record = JSON.parse(readFileSync(join(runDir, 'record.json'), 'utf8'));

  assert.equal(code, 0, out);
  assert.equal(record.driver, 'claude-in-chrome');
  assert.deepEqual(record.notCaptured, ['console', 'pageerror', 'requests']);
  assert.deepEqual(record.steps.S2.mobile, { status: 'captured', screenshot: 'mobile/S2.png' });
  assert.equal(record.scenarioDigest, scenarioDigest(SCENARIO));
});

test('record with captured console signals keeps them and their expected flag', async () => {
  const { dir } = lookProject();
  const runDir = join(dir, 'runs', '2026-12-08T12-00-00-000Z');
  writeFiles(runDir, { 'desktop/S1.png': PNG, 'mobile/S1.png': PNG });
  const signalsFile = join(dir, 'signals.json');
  writeFiles(dir, {
    'signals.json': JSON.stringify({
      console: [
        { step: 'S1', viewport: 'desktop', text: 'TypeError: cart is undefined' },
        { step: 'S2', viewport: 'desktop', text: 'Failed to load resource: the server responded with a status of 404 (Not Found)', url: 'http://localhost/api/products/999' },
      ],
    }),
  });

  const { code, out } = await check(['--record', runDir, '--driver', 'claude-in-chrome', '--signals', signalsFile]);
  const record = JSON.parse(readFileSync(join(runDir, 'record.json'), 'utf8'));

  assert.equal(code, 0, out);
  assert.deepEqual(record.notCaptured, ['pageerror', 'requests']);
  assert.deepEqual(record.signals.map((s) => [s.kind, s.step, s.expected]), [
    ['console', 'S1', false],
    ['console', 'S2', true],
  ]);
});

test('record from a host browser that saves JPEG counts .jpg screenshots as captured', async () => {
  const { dir } = lookProject();
  const runDir = join(dir, 'runs', '2026-12-08T12-00-00-000Z');
  const JPEG = Buffer.from('ffd8ffe0', 'hex');
  writeFiles(runDir, { 'desktop/S1.jpg': JPEG, 'desktop/S2.jpg': JPEG, 'mobile/S1.jpg': JPEG, 'mobile/S2.jpeg': JPEG });

  const { code, out } = await check(['--record', runDir, '--driver', 'claude-in-chrome', '--coverage']);
  const record = JSON.parse(readFileSync(join(runDir, 'record.json'), 'utf8'));

  assert.equal(code, 0, out);
  assert.deepEqual(record.steps.S1.desktop, { status: 'captured', screenshot: 'desktop/S1.jpg' });
  assert.deepEqual(record.steps.S2.mobile, { status: 'captured', screenshot: 'mobile/S2.jpeg' });
});

test('record of a run with a missing screenshot leaves coverage failing', async () => {
  const { dir } = lookProject();
  const runDir = join(dir, 'runs', '2026-12-08T12-00-00-000Z');
  writeFiles(runDir, { 'desktop/S1.png': PNG, 'desktop/S2.png': PNG, 'mobile/S1.png': PNG });

  const { code, out } = await check(['--record', runDir, '--driver', 'claude-in-chrome', '--coverage']);

  assert.equal(code, 1);
  assert.match(out, /^LOOK-FAIL coverage: S2 has no mobile capture$/m);
});

test('the command line exits 2 on a usage error and 1 on a failed check', () => {
  const { dir } = lookProject({ steps: ['S1'] });

  const usage = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  const failed = spawnSync(process.execPath, [CLI, '--coverage', dir], { encoding: 'utf8' });
  const unknown = spawnSync(process.execPath, [CLI, '--bogus', dir], { encoding: 'utf8' });

  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /usage: /);
  assert.equal(unknown.status, 2);
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /^LOOK-FAIL coverage:/m);
});

test('the command line prints paths with forward slashes', () => {
  const { root } = lookProject();
  const missing = join(root, '.lucy', 'look', 'nothing-here');

  const result = spawnSync(process.execPath, [CLI, '--coverage', missing], { encoding: 'utf8' });

  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout, /\\/);
});
