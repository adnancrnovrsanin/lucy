import { test } from 'node:test';
import assert from 'node:assert/strict';

import { coverageFailures, readRecord, unexpectedSignals } from '../scripts/lib/record.mjs';
import { parseScenario } from '../scripts/lib/scenario.mjs';
import { tempDir, writeFiles } from './helpers.mjs';

const scenario = parseScenario(`## S1: open the cart

- S1.E1: two items

## S2: open a missing product

Signal: 404 /api/products/999
- S2.E1: says it is gone
`);

const shot = (viewport, step, status = 'captured') => ({ status, screenshot: `${viewport}/${step}.png` });

function webRecord(overrides = {}) {
  return {
    version: 1,
    scenarioDigest: 'a'.repeat(64),
    driver: 'playwright',
    target: 'web',
    viewports: ['desktop', 'mobile'],
    steps: {
      S1: { desktop: shot('desktop', 'S1'), mobile: shot('mobile', 'S1') },
      S2: { desktop: shot('desktop', 'S2'), mobile: shot('mobile', 'S2') },
    },
    signals: [],
    notCaptured: [],
    fingerprint: { head: 'b'.repeat(40), changes: 'c'.repeat(64) },
    timestamp: '2026-12-08T10:00:00.000Z',
    ...overrides,
  };
}

test('a record with every step captured at both widths has full coverage', () => {
  assert.deepEqual(coverageFailures(webRecord(), scenario), []);
});

test('a scenario step missing from the record fails coverage', () => {
  const record = webRecord({ steps: { S1: webRecord().steps.S1 } });

  assert.deepEqual(coverageFailures(record, scenario), ['S2 has no desktop capture', 'S2 has no mobile capture']);
});

test('a step missing at one viewport fails coverage for that viewport', () => {
  const record = webRecord();
  delete record.steps.S2.mobile;

  assert.deepEqual(coverageFailures(record, scenario), ['S2 has no mobile capture']);
});

test('a web record that left out the mobile viewport entirely still fails coverage', () => {
  const record = webRecord({ viewports: ['desktop'] });
  delete record.steps.S1.mobile;
  delete record.steps.S2.mobile;

  assert.deepEqual(coverageFailures(record, scenario), ['S1 has no mobile capture', 'S2 has no mobile capture']);
});

test('a step that timed out, threw, or never ran fails coverage with its status', () => {
  const record = webRecord();
  record.steps.S1.desktop = shot('desktop', 'S1', 'timeout');
  record.steps.S2.desktop = shot('desktop', 'S2', 'not-run');
  record.steps.S2.mobile = shot('mobile', 'S2', 'error');

  assert.deepEqual(coverageFailures(record, scenario), [
    'S1 desktop is timeout',
    'S2 desktop is not-run',
    'S2 mobile is error',
  ]);
});

test('an Electron record needs only its window viewport', () => {
  const record = webRecord({
    target: 'electron',
    viewports: ['window'],
    steps: { S1: { window: shot('window', 'S1') }, S2: { window: shot('window', 'S2') } },
  });

  assert.deepEqual(coverageFailures(record, scenario), []);
});

test('a console error, a page error, and a failed request are unexpected by default', () => {
  const signals = [
    { kind: 'console', step: 'S1', viewport: 'desktop', text: 'TypeError: x is undefined', url: 'http://localhost/app.js' },
    { kind: 'pageerror', step: 'S1', viewport: 'mobile', text: 'boom' },
    { kind: 'request', step: 'S1', viewport: 'desktop', url: 'http://localhost/api/cart', status: 500 },
    { kind: 'request', step: 'S1', viewport: 'desktop', url: 'http://localhost/api/x', status: null, failure: 'net::ERR_CONNECTION_REFUSED' },
  ];

  assert.equal(unexpectedSignals(webRecord({ signals }), scenario).length, 4);
});

test('an aborted request is never unexpected', () => {
  const signals = [{ kind: 'request', step: 'S1', viewport: 'desktop', url: 'http://localhost/a.png', status: null, failure: 'net::ERR_ABORTED', aborted: true }];

  assert.deepEqual(unexpectedSignals(webRecord({ signals }), scenario), []);
});

test('a declared 404 and the console line Chromium prints for it are expected on their step', () => {
  const signals = [
    { kind: 'request', step: 'S2', viewport: 'mobile', url: 'http://localhost/api/products/999', status: 404 },
    {
      kind: 'console',
      step: 'S2',
      viewport: 'mobile',
      text: 'Failed to load resource: the server responded with a status of 404 (Not Found)',
      url: 'http://localhost/api/products/999',
    },
  ];

  assert.deepEqual(unexpectedSignals(webRecord({ signals }), scenario), []);
});

test('a declared signal covers only its own step', () => {
  const signals = [{ kind: 'request', step: 'S1', viewport: 'desktop', url: 'http://localhost/api/products/999', status: 404 }];

  assert.equal(unexpectedSignals(webRecord({ signals }), scenario).length, 1);
});

test('a declared 404 does not cover a 500 on the same URL', () => {
  const signals = [{ kind: 'request', step: 'S2', viewport: 'desktop', url: 'http://localhost/api/products/999', status: 500 }];

  assert.equal(unexpectedSignals(webRecord({ signals }), scenario).length, 1);
});

test('a signal outside every step is unexpected', () => {
  const signals = [{ kind: 'pageerror', step: null, viewport: 'desktop', text: 'boom' }];

  assert.equal(unexpectedSignals(webRecord({ signals }), scenario).length, 1);
});

test('reading a record rejects one without the fields the checker relies on', () => {
  const dir = tempDir();
  const record = webRecord();
  delete record.steps;
  writeFiles(dir, { 'record.json': JSON.stringify(record) });

  assert.throws(() => readRecord(dir), /record\.json is missing steps/);
});

test('reading a record rejects one that is not JSON', () => {
  const dir = tempDir();
  writeFiles(dir, { 'record.json': '{' });

  assert.throws(() => readRecord(dir), /record\.json is not valid JSON/);
});
