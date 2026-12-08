import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { parseScenario, scenarioDigest } from '../scripts/lib/scenario.mjs';

const fixture = fileURLToPath(new URL('./fixtures/checkout/scenario.md', import.meta.url));

test('reads steps in order with their titles', () => {
  const scenario = parseScenario(readFileSync(fixture, 'utf8'));

  assert.deepEqual(scenario.steps.map((s) => [s.id, s.title]), [
    ['S1', 'open the cart'],
    ['S2', 'open a product that no longer exists'],
    ['S3', 'submit the order'],
  ]);
});

test('reads expectations under their step, with inspect id and fix-by pointer when given', () => {
  const [s1] = parseScenario(readFileSync(fixture, 'utf8')).steps;

  assert.deepEqual(s1.expectations, [
    { id: 'S1.E1', text: 'the cart lists 2 items and a total of 40,00 KM', inspect: null, fixBy: null },
    {
      id: 'S1.E2',
      text: 'the error summary takes focus after an empty submit',
      inspect: 'F7',
      fixBy: 'craft forms/playbook.md#errors',
    },
  ]);
});

test('reads declared signals per step', () => {
  const steps = parseScenario(readFileSync(fixture, 'utf8')).steps;

  assert.deepEqual(steps[0].signals, []);
  assert.deepEqual(steps[1].signals, [
    { kind: 'request', status: 404, match: '/api/products/999' },
    { kind: 'console', match: 'Product not found' },
  ]);
  assert.deepEqual(steps[2].signals, [{ kind: 'pageerror', match: 'ResizeObserver loop' }]);
});

test('an expectation whose id names another step is an error', () => {
  const text = '## S1: open\n\n- S2.E1: wrong step\n';

  assert.throws(() => parseScenario(text), /S2\.E1 is under S1/);
});

test('a duplicate step id is an error', () => {
  const text = '## S1: open\n\n- S1.E1: one\n\n## S1: again\n\n- S1.E1: two\n';

  assert.throws(() => parseScenario(text), /duplicate step S1/);
});

test('a scenario with no steps is an error', () => {
  assert.throws(() => parseScenario('# Scenario: empty\n'), /no steps/);
});

test('the digest changes when one expectation changes', () => {
  const text = readFileSync(fixture, 'utf8');
  const edited = text.replace('2 items', '3 items');

  assert.match(scenarioDigest(text), /^[0-9a-f]{64}$/);
  assert.notEqual(scenarioDigest(text), scenarioDigest(edited));
  assert.equal(scenarioDigest(text), scenarioDigest(text.replace(/\n/g, '\r\n')));
});
