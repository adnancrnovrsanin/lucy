import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { PLAYWRIGHT_VERSION } from '../scripts/look.mjs';

const workflow = fileURLToPath(new URL('../../../.github/workflows/check.yml', import.meta.url));

// CI installs the browser for the version the helper loads; a bump to one without the other
// leaves CI's look-browser step with no browser to launch.
test('CI installs Chromium for the Playwright version the helper pins', () => {
  const pins = [...readFileSync(workflow, 'utf8').matchAll(/playwright@(\d+\.\d+\.\d+)/g)].map((m) => m[1]);

  assert.deepEqual(pins, [PLAYWRIGHT_VERSION]);
});
