import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';

import { launchFailure, probe, runScenario } from '../scripts/look.mjs';
import { electronLaunchOptions, parseAppProfile, resolveElectron, stopCommand, viewportsFor } from '../scripts/lib/app.mjs';
import { NPX_BIN_SCRIPT, npxCommand, resolvePlaywright } from '../scripts/lib/playwright.mjs';
import { attachSignals } from '../scripts/lib/signals.mjs';
import { project, tempDir, writeFiles } from './helpers.mjs';

const PROFILE = `# App profile

start: npm run dev
url: http://localhost:5173
ready: log /Local:\\s+http/
timeout: 45

## Test values

| Name | Value | Source |
|------|-------|--------|
| email | shopper@example.test | prisma/seed.ts |
| password | test-only-pass | .env.example |
`;

test('the app profile gives the start command, URL, ready signal, timeout, and test values', () => {
  const profile = parseAppProfile(PROFILE);

  assert.equal(profile.start, 'npm run dev');
  assert.equal(profile.url, 'http://localhost:5173');
  assert.equal(profile.ready.kind, 'log');
  assert.ok(profile.ready.pattern.test('  ➜  Local:   http://localhost:5173/'));
  assert.equal(profile.timeoutMs, 45000);
  assert.equal(profile.electron, null);
  assert.deepEqual(profile.values, { email: 'shopper@example.test', password: 'test-only-pass' });
  assert.deepEqual(profile.sources, { email: 'prisma/seed.ts', password: '.env.example' });
});

test('an app profile without ready or timeout waits for the URL for sixty seconds', () => {
  const profile = parseAppProfile('start: npm start\nurl: http://localhost:3000\n');

  assert.deepEqual(profile.ready, { kind: 'url' });
  assert.equal(profile.timeoutMs, 60000);
  assert.deepEqual(profile.values, {});
});

test('an app profile with neither a URL nor an Electron entry is an error', () => {
  assert.throws(() => parseAppProfile('start: npm start\n'), /needs url or electron/);
});

test('a ready line that is neither url nor log /regex/ is an error', () => {
  assert.throws(() => parseAppProfile('url: http://localhost:3000\nready: soon\n'), /ready must be/);
});

test('a web app is captured at desktop and mobile widths', () => {
  const viewports = viewportsFor(parseAppProfile('url: http://localhost:3000\n'));

  assert.deepEqual(viewports, [
    { name: 'desktop', width: 1280, height: 800, isMobile: false, hasTouch: false },
    { name: 'mobile', width: 375, height: 812, isMobile: true, hasTouch: true },
  ]);
});

test('an Electron app is captured once, in its own window, launched with the project electron on its entry from the project root', () => {
  const profile = parseAppProfile('electron: dist/main.js\n');

  assert.deepEqual(viewportsFor(profile), [{ name: 'window' }]);
  assert.deepEqual(electronLaunchOptions(profile, '/work/app', '/work/app/node_modules/electron/dist/Electron'), {
    executablePath: '/work/app/node_modules/electron/dist/Electron',
    args: [join('/work/app', 'dist/main.js')],
    cwd: '/work/app',
  });
});

test('the Electron binary is the one the project electron package exports, wherever Playwright came from', () => {
  const root = tempDir();
  writeFiles(root, {
    'package.json': '{"name":"desk","main":"dist/main.js"}\n',
    'node_modules/electron/package.json': '{"name":"electron","main":"index.js"}\n',
    'node_modules/electron/index.js': "module.exports = '/opt/electron-bin/Electron';\n",
  });

  assert.equal(resolveElectron(root), '/opt/electron-bin/Electron');
});

test('a project without the electron package has no Electron binary', () => {
  const root = tempDir();
  writeFiles(root, { 'package.json': '{"name":"desk"}\n' });

  assert.equal(resolveElectron(root), null);
});

function electronProject() {
  return project({
    'package.json': '{"name":"desk","main":"dist/main.js"}\n',
    'dist/main.js': '// main process\n',
    '.lucy/look/app.md': 'electron: dist/main.js\n',
    '.lucy/look/desk/scenario.md': '# Scenario: desk\n\n## S1: open\n\n- S1.E1: the window shows "Desk"\n',
    '.lucy/look/desk/script.mjs': "export default async ({ step }) => { await step('S1', async () => {}); };\n",
  });
}

test('the probe reports Not verified when an Electron profile names a project without electron', async () => {
  const root = electronProject();

  const result = await probe(root, { scenarioDir: join(root, '.lucy/look/desk') });

  assert.deepEqual(result, { status: 'not-verified', reason: 'electron is not installed in the project; install it as a dev dependency' });
});

test('a run reports Not verified, and creates no run directory, when an Electron profile names a project without electron', async () => {
  const root = electronProject();
  const scenarioDir = join(root, '.lucy/look/desk');

  const result = await runScenario(scenarioDir);

  assert.deepEqual(result, { status: 'not-verified', reason: 'electron is not installed in the project; install it as a dev dependency' });
  assert.equal(existsSync(join(scenarioDir, 'runs')), false);
});

test('stopping what look started kills the process group on POSIX and the tree on Windows', () => {
  assert.deepEqual(stopCommand(4321, 'darwin'), { signal: 'SIGTERM', pid: -4321 });
  assert.deepEqual(stopCommand(4321, 'linux'), { signal: 'SIGTERM', pid: -4321 });
  assert.deepEqual(stopCommand(4321, 'win32'), { command: 'taskkill', args: ['/pid', '4321', '/T', '/F'] });
});

test('Playwright comes from the project first, in the order playwright, @playwright/test, playwright-core', async () => {
  const asked = [];
  const found = await resolvePlaywright('/work/app', {
    resolveFromProject: (name) => {
      asked.push(name);
      return name === '@playwright/test' ? { dir: '/work/app/node_modules/@playwright/test', version: '1.50.0' } : null;
    },
    resolveFromNpx: () => assert.fail('npx must not be asked when the project has Playwright'),
  });

  assert.deepEqual(asked, ['playwright', '@playwright/test']);
  assert.deepEqual(found, { dir: '/work/app/node_modules/@playwright/test', version: '1.50.0', source: 'project' });
});

test('without a project Playwright the pinned npx package is used', async () => {
  const found = await resolvePlaywright('/work/app', {
    resolveFromProject: () => null,
    resolveFromNpx: (version) => ({ dir: `/cache/_npx/abc/node_modules/playwright`, version }),
  });

  assert.deepEqual(found, { dir: '/cache/_npx/abc/node_modules/playwright', version: '1.61.1', source: 'npx' });
});

test('the npx probe script prints the node_modules/.bin entry npm exec put on PATH', () => {
  const bin = join('/cache/_npx/abc/node_modules', '.bin');
  const result = spawnSync(process.execPath, [NPX_BIN_SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, PATH: ['/usr/bin', bin, '/bin'].join(delimiter) },
  });

  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), bin);
});

test('the npx lookup on Windows goes through cmd.exe with no argument cmd.exe would split or reinterpret', () => {
  const { command, args, shell } = npxCommand('1.61.1', 'win32', 'C:\\Users\\Ada Lovelace\\lucy\\skills\\look\\scripts\\lib\\npx-bin.cjs');

  assert.equal(command, 'npm');
  assert.equal(shell, true);
  assert.deepEqual(args, ['exec', '--yes', '--package=playwright@1.61.1', '--', 'node', '"C:\\Users\\Ada Lovelace\\lucy\\skills\\look\\scripts\\lib\\npx-bin.cjs"']);
  for (const arg of args.slice(0, -1)) assert.doesNotMatch(arg, /[\s"&|<>^()%!]/, arg);
});

test('the npx lookup elsewhere runs npm without a shell and passes the script path as is', () => {
  const { command, args, shell } = npxCommand('1.61.1', 'linux', '/home/ada/lucy/skills/look/scripts/lib/npx-bin.cjs');

  assert.equal(command, 'npm');
  assert.equal(shell, false);
  assert.deepEqual(args, ['exec', '--yes', '--package=playwright@1.61.1', '--', 'node', '/home/ada/lucy/skills/look/scripts/lib/npx-bin.cjs']);
});

const MISSING_BROWSER = new Error("browserType.launch: Executable doesn't exist at /cache/ms-playwright/chromium-1200/chrome\nLooks like Playwright was just installed or updated.");

test('a missing browser for the pinned npx Playwright asks to install Chromium for that pin', () => {
  assert.equal(
    launchFailure(MISSING_BROWSER, { version: '1.61.1', source: 'npx' }),
    'browser download needed: Chromium for Playwright 1.61.1 is not installed; ask before running npx -y playwright@1.61.1 install chromium',
  );
});

test("a missing browser for the project's own Playwright asks to install Chromium for the project's version, from the project root", () => {
  assert.equal(
    launchFailure(MISSING_BROWSER, { version: '1.50.0', source: 'project' }),
    "browser download needed: Chromium for the project's Playwright 1.50.0 is not installed; ask before running npx playwright install chromium from the project root",
  );
});

test('any other launch failure is reported by its first line', () => {
  assert.equal(launchFailure(new Error('spawn EACCES\nmore'), { version: '1.61.1', source: 'npx' }), 'the browser did not launch: spawn EACCES');
});

test('with no Playwright anywhere the resolver says so', async () => {
  const found = await resolvePlaywright('/work/app', { resolveFromProject: () => null, resolveFromNpx: () => null });

  assert.equal(found, null);
});

// A page stand-in that emits what Playwright's Page emits, with the same accessor methods.
function fakePage() {
  const page = new EventEmitter();
  page.emitConsole = (type, text, url) => page.emit('console', { type: () => type, text: () => text, location: () => ({ url }) });
  page.emitRequestFailed = (url, errorText) => page.emit('requestfailed', { url: () => url, failure: () => ({ errorText }) });
  page.emitResponse = (url, status) => page.emit('response', { url: () => url, status: () => status });
  return page;
}

test('every hard signal is tagged with the step and viewport current when it arrived', () => {
  const page = fakePage();
  const signals = [];
  const current = { step: 'S1', viewport: 'mobile' };
  attachSignals(page, signals, () => current);

  page.emitConsole('error', 'TypeError: x', 'http://localhost/app.js');
  page.emitConsole('warning', 'deprecated', 'http://localhost/app.js');
  current.step = 'S2';
  page.emit('pageerror', new Error('boom'));
  page.emitResponse('http://localhost/api/cart', 500);
  page.emitResponse('http://localhost/api/ok', 200);
  page.emitRequestFailed('http://localhost/img.png', 'net::ERR_ABORTED');
  page.emitRequestFailed('http://localhost/api/x', 'net::ERR_CONNECTION_REFUSED');

  assert.deepEqual(signals, [
    { kind: 'console', step: 'S1', viewport: 'mobile', text: 'TypeError: x', url: 'http://localhost/app.js' },
    { kind: 'pageerror', step: 'S2', viewport: 'mobile', text: 'boom' },
    { kind: 'request', step: 'S2', viewport: 'mobile', url: 'http://localhost/api/cart', status: 500 },
    { kind: 'request', step: 'S2', viewport: 'mobile', url: 'http://localhost/img.png', status: null, failure: 'net::ERR_ABORTED', aborted: true },
    { kind: 'request', step: 'S2', viewport: 'mobile', url: 'http://localhost/api/x', status: null, failure: 'net::ERR_CONNECTION_REFUSED', aborted: false },
  ]);
});
