import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

import { parseAppProfile, startApp, urlAnswers } from '../scripts/lib/app.mjs';
import { tempDir } from './helpers.mjs';

const SERVER = fileURLToPath(new URL('./fixtures/app/server.mjs', import.meta.url)).replaceAll('\\', '/');

function freePort() {
  return new Promise((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
}

test('an app that is not running is started, waited for, and stopped again', async () => {
  const port = await freePort();
  const profile = parseAppProfile(`start: node "${SERVER}" ${port}\nurl: http://127.0.0.1:${port}\nready: log /listening on/\ntimeout: 120\n`);

  const app = await startApp(profile, tempDir());

  assert.equal(app.status, 'started', app.reason);
  assert.ok(await urlAnswers(profile.url));
  await app.stop();
  assert.equal(await urlAnswers(profile.url), false);
});

// Child start-up can take seconds on a loaded machine, so these cases never
// depend on how fast the child starts, only on what it does once it runs.
test('an app that never becomes ready within its timeout is Not verified', async () => {
  const port = await freePort();
  const profile = parseAppProfile(
    `start: node -e "console.log('compiling'); setInterval(() => {}, 1000)"\nurl: http://127.0.0.1:${port}\nready: url\ntimeout: 2\n`,
  );

  const app = await startApp(profile, tempDir());

  assert.equal(app.status, 'not-verified');
  assert.match(app.reason, /^the app did not start: not ready within 2 s/);
});

test('a start command that exits is Not verified without waiting out the timeout, with its exit code and log tail', async () => {
  const port = await freePort();
  const profile = parseAppProfile(`start: node -e "console.error('port in use'); process.exit(4)"\nurl: http://127.0.0.1:${port}\ntimeout: 120\n`);
  const started = Date.now();

  const app = await startApp(profile, tempDir());

  assert.equal(app.status, 'not-verified');
  assert.match(app.reason, /the start command exited \(4\)\nport in use/);
  assert.ok(Date.now() - started < 60000);
});
