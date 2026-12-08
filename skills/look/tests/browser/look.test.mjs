// The helper with a real Chromium. Runs in the look-browser step: CI on
// Ubuntu, --full, --only look-browser, or uncommitted changes under skills/look/.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runScenario } from '../../scripts/look.mjs';
import { readRecord, unexpectedSignals } from '../../scripts/lib/record.mjs';
import { parseScenario } from '../../scripts/lib/scenario.mjs';
import { startFixtureServer } from '../fixtures/app/server.mjs';
import { project, writeFiles } from '../helpers.mjs';

const LOOK = fileURLToPath(new URL('../../scripts/look.mjs', import.meta.url));
const CHECK = fileURLToPath(new URL('../../scripts/look-check.mjs', import.meta.url));

const SCENARIO = `# Scenario: fixture walk

## S1: open the shop
- S1.E1: the cart shows 2 items and a total of 40,00 KM

## S2: open the cart that logs an error
- S2.E1: the cart heading shows

## S3: open orders while the cart service fails
- S3.E1: the status line shows the response status

## S4: open the navigation
- S4.E1: desktop shows three links; mobile shows a Menu button

## S5: open a product that no longer exists
Signal: 404 /api/products/999
- S5.E1: the page says the product is gone

## S6: wait for results that never arrive
- S6.E1: the results list shows

## S7: return to the shop
- S7.E1: the cart shows
`;

const SCRIPT = `export default async ({ page, step, baseURL }) => {
  await step('S1', () => page.goto(baseURL + '/'));
  await step('S2', () => page.goto(baseURL + '/console'));
  await step('S3', async () => { await page.goto(baseURL + '/broken'); await page.waitForSelector('#loaded'); });
  await step('S4', () => page.goto(baseURL + '/narrow'));
  await step('S5', async () => { await page.goto(baseURL + '/missing'); await page.waitForSelector('#loaded'); });
  await step('S6', async () => { await page.goto(baseURL + '/slow'); await page.waitForSelector('#done'); });
  await step('S7', () => page.goto(baseURL + '/'));
};
`;

let server;
let root;
let dir;
let result;
let record;

const pngWidth = (path) => readFileSync(path).readUInt32BE(16);

before(async () => {
  server = await startFixtureServer();
  root = project();
  dir = join(root, '.lucy/look/fixture-walk');
  // The start command would fail if run: an answering URL must be reused.
  writeFiles(root, {
    '.lucy/look/app.md': `# App profile\n\nstart: node -e "process.exit(7)"\nurl: ${server.url}\nready: url\ntimeout: 10\n`,
    '.lucy/look/fixture-walk/scenario.md': SCENARIO,
    '.lucy/look/fixture-walk/script.mjs': SCRIPT,
  });
  result = await runScenario(dir, { stepTimeoutMs: 3000 });
  record = result.status === 'ran' ? readRecord(result.runDir) : null;
});

after(async () => {
  await server?.close();
});

test('the run completes and records the Playwright driver on the current code', () => {
  assert.equal(result.status, 'ran', result.reason);
  assert.equal(record.driver, 'playwright');
  assert.equal(record.target, 'web');
  assert.deepEqual(record.notCaptured, []);
});

test('every step before the timeout is captured at both widths, with the width it was taken at', () => {
  for (const step of ['S1', 'S2', 'S3', 'S4', 'S5']) {
    for (const viewport of ['desktop', 'mobile']) {
      assert.equal(record.steps[step][viewport].status, 'captured', `${step} ${viewport}`);
      assert.ok(existsSync(join(result.runDir, record.steps[step][viewport].screenshot)), `${step} ${viewport} file`);
    }
  }
  assert.equal(pngWidth(join(result.runDir, 'desktop/S4.png')), 1280);
  assert.equal(pngWidth(join(result.runDir, 'mobile/S4.png')), 375);
});

test('the step that times out has its screenshot and every later step is not run', () => {
  for (const viewport of ['desktop', 'mobile']) {
    assert.equal(record.steps.S6[viewport].status, 'timeout');
    assert.ok(existsSync(join(result.runDir, record.steps.S6[viewport].screenshot)));
    assert.deepEqual(record.steps.S7[viewport], { status: 'not-run', screenshot: null });
  }
});

test('each hard signal sits on the step that caused it', () => {
  const on = (step) => record.signals.filter((s) => s.step === step && s.viewport === 'desktop' && !s.aborted).map((s) => `${s.kind} ${s.status ?? ''} ${s.text ?? s.url}`.trim());

  assert.deepEqual(on('S1'), []);
  assert.deepEqual(on('S2'), ['console  Cart total is NaN']);
  assert.ok(on('S3').some((line) => /^request 500 http:\/\/127\.0\.0\.1:\d+\/api\/cart$/.test(line)), on('S3').join('\n'));
  assert.deepEqual(on('S4'), []);
});

test('the declared 404 and its console line do not fail the run; the console error and the 500 do', () => {
  const unexpected = unexpectedSignals(record, parseScenario(SCENARIO));

  assert.deepEqual([...new Set(unexpected.map((s) => s.step))].sort(), ['S2', 'S3']);
  assert.ok(record.signals.some((s) => s.step === 'S5' && s.status === 404 && s.expected === true));
});

test('a running server is reused and left running', async () => {
  const response = await fetch(server.url + '/');

  assert.equal(response.status, 200);
});

test('look-check --rerun runs the script again and passes a clean scenario', async () => {
  writeFiles(root, {
    '.lucy/look/clean/scenario.md': '## S1: open the shop\n- S1.E1: the cart shows\n\n## S2: open a missing product\nSignal: 404 /api/products/999\n- S2.E1: says it is gone\n',
    '.lucy/look/clean/script.mjs':
      "export default async ({ page, step, baseURL }) => {\n  await step('S1', () => page.goto(baseURL + '/'));\n  await step('S2', async () => { await page.goto(baseURL + '/missing'); await page.waitForSelector('#loaded'); });\n};\n",
  });

  // Async, so this process's fixture server keeps answering while the child runs.
  const run = await promisify(execFile)(process.execPath, [CHECK, '--rerun', join(root, '.lucy/look/clean')]).then(
    ({ stdout, stderr }) => ({ status: 0, stdout, stderr }),
    (error) => ({ status: error.code, stdout: error.stdout, stderr: error.stderr }),
  );

  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /^LOOK-OK rerun$/m);
});

test('--probe reports the pinned Playwright from npx', () => {
  const run = spawnSync(process.execPath, [LOOK, '--probe'], { encoding: 'utf8', cwd: root });

  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /^LOOK-READY playwright 1\.61\.1 npx$/m);
});

test('--probe says a browser download is needed when no browser is installed', () => {
  const empty = mkdtempSync(join(tmpdir(), 'look-no-browsers-'));

  const run = spawnSync(process.execPath, [LOOK, '--probe'], { encoding: 'utf8', cwd: root, env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: empty } });

  assert.equal(run.status, 3);
  assert.match(run.stdout, /^LOOK-NOT-VERIFIED browser download needed/m);
});
