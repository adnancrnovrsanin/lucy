import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { npxCommandFor, packageName, resolvePinned } from '../scripts/lib/npx.mjs';

function cacheWith(...packages) {
  const nm = join(mkdtempSync(join(tmpdir(), 'look-npx-')), 'node_modules');
  mkdirSync(join(nm, '.bin'), { recursive: true });
  for (const [name, version] of packages) {
    mkdirSync(join(nm, name), { recursive: true });
    writeFileSync(join(nm, name, 'package.json'), JSON.stringify({ name, version }));
  }
  return { nm, bin: join(nm, '.bin') };
}

test('several pinned packages each get their own --package flag', () => {
  const { command, args, shell } = npxCommandFor(['pngjs@7.0.0', 'pixelmatch@8.0.0'], 'linux', '/home/ada/lucy/skills/look/scripts/lib/npx-bin.cjs');
  assert.equal(command, 'npm');
  assert.equal(shell, false);
  assert.deepEqual(args, ['exec', '--yes', '--package=pngjs@7.0.0', '--package=pixelmatch@8.0.0', '--', 'node', '/home/ada/lucy/skills/look/scripts/lib/npx-bin.cjs']);
});

test('on Windows only the quoted script path may hold characters cmd.exe reinterprets', () => {
  const { args, shell } = npxCommandFor(['pngjs@7.0.0', 'pixelmatch@8.0.0'], 'win32', 'C:\\Users\\Ada Lovelace\\lucy\\npx-bin.cjs');
  assert.equal(shell, true);
  assert.equal(args.at(-1), '"C:\\Users\\Ada Lovelace\\lucy\\npx-bin.cjs"');
  for (const arg of args.slice(0, -1)) assert.doesNotMatch(arg, /[\s"&|<>^()%!]/, arg);
});

test('a package name keeps its scope and drops its version', () => {
  assert.equal(packageName('pngjs@7.0.0'), 'pngjs');
  assert.equal(packageName('@playwright/test@1.61.1'), '@playwright/test');
});

test('each pinned package resolves to its directory beside the .bin entry npm exec printed', () => {
  const { nm, bin } = cacheWith(['pngjs', '7.0.0'], ['pixelmatch', '8.0.0']);
  const found = resolvePinned(['pngjs@7.0.0', 'pixelmatch@8.0.0'], () => ({ status: 0, stdout: `npm notice\n${bin}\n` }));
  assert.deepEqual(found, { pngjs: { dir: join(nm, 'pngjs'), version: '7.0.0' }, pixelmatch: { dir: join(nm, 'pixelmatch'), version: '8.0.0' } });
});

test('no result when npm fails, prints no .bin entry, or a package is missing from the cache', () => {
  const { bin } = cacheWith(['pngjs', '7.0.0']);
  assert.equal(resolvePinned(['pngjs@7.0.0'], () => ({ status: 1, stdout: '' })), null);
  assert.equal(resolvePinned(['pngjs@7.0.0'], () => ({ status: 0, stdout: '/usr/bin\n' })), null);
  assert.equal(resolvePinned(['pngjs@7.0.0', 'pixelmatch@8.0.0'], () => ({ status: 0, stdout: `${bin}\n` })), null);
});
