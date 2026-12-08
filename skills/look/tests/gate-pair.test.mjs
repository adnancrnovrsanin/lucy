import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { tempDir, writeFiles } from './helpers.mjs';

const skills = fileURLToPath(new URL('../../', import.meta.url));
const gateLint = join(skills, 'unlazy/scripts/gate-lint.mjs');
const unlazyDir = join(skills, 'unlazy').replaceAll('\\', '/');

// The pair unlazy's gates reference and plan hand to a task that changes what a user sees.
const LEDGER = `# Gates: checkout page

Scope: the checkout page shows the order total

- [ ] G1: the look run for checkout covers every step on the current code with no unexpected hard signal
  CHECK: node "${unlazyDir}/../look/scripts/look-check.mjs" --rerun --fresh .lucy/look/checkout
  EXPECT: LOOK-OK
  EVIDENCE: pending

- [ ] G2: The look verdict for checkout passes every expectation
  EVIDENCE: pending
`;

test('a ledger holding the look gate pair passes gate-lint with no error', () => {
  const dir = tempDir();
  writeFiles(dir, { 'GATES.md': LEDGER });

  const result = spawnSync(process.execPath, [gateLint, '--json', join(dir, 'GATES.md')], { encoding: 'utf8' });
  const { findings } = JSON.parse(result.stdout);

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(findings.filter((f) => f.level === 'error'), []);
  assert.deepEqual(findings.map((f) => f.rule), ['manual-gate']);
});
