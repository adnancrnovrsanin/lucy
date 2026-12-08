import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Hosts reach look through a link to the skill directory (~/.claude/skills/look,
// ~/.gemini/config/plugins/lucy). Each entry point must still run as the main
// module when started through that link.
const SKILL = fileURLToPath(new URL('..', import.meta.url));

function linkedSkill(t) {
  const dir = mkdtempSync(join(tmpdir(), 'look-entry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const link = join(dir, 'look');
  symlinkSync(SKILL, link, process.platform === 'win32' ? 'junction' : 'dir');
  return link;
}

test('look.mjs prints its usage when started through a linked skill directory', (t) => {
  const result = spawnSync(process.execPath, [join(linkedSkill(t), 'scripts/look.mjs')], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: node look\.mjs/);
});

test('look-check.mjs prints its usage when started through a linked skill directory', (t) => {
  const result = spawnSync(process.execPath, [join(linkedSkill(t), 'scripts/look-check.mjs')], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: node look-check\.mjs/);
});

test('look-compare.mjs prints its usage and a failing response when started through a linked skill directory', (t) => {
  const result = spawnSync(process.execPath, [join(linkedSkill(t), 'scripts/look-compare.mjs')], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: node look-compare\.mjs/);
  assert.equal(JSON.parse(result.stdout).passed, false);
});

test('the fixture app listens when started through a linked skill directory', async (t) => {
  const child = spawn(process.execPath, [join(linkedSkill(t), 'tests/fixtures/app/server.mjs'), '0']);
  t.after(() => child.kill());
  const line = await new Promise((resolve) => {
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      if (out.includes('\n')) resolve(out.split('\n')[0]);
    });
    child.on('exit', () => resolve(out));
  });
  assert.match(line, /^fixture app listening on http:\/\/127\.0\.0\.1:\d+$/);
});
