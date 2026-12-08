import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { computeFingerprint, sameFingerprint } from '../scripts/lib/fingerprint.mjs';
import { git, project, tempDir, writeFiles } from './helpers.mjs';

test('the fingerprint is equal when nothing changed', () => {
  const root = project();

  assert.ok(sameFingerprint(computeFingerprint(root), computeFingerprint(root)));
});

test('the fingerprint names HEAD', () => {
  const root = project();

  assert.equal(computeFingerprint(root).head, git(root, 'rev-parse', 'HEAD').trim());
});

test('an edit to a tracked file changes the fingerprint', () => {
  const root = project();
  const before = computeFingerprint(root);

  writeFileSync(join(root, 'src/app.js'), 'export const total = 41;\n');

  assert.ok(!sameFingerprint(before, computeFingerprint(root)));
});

test('a staged edit changes the fingerprint too', () => {
  const root = project();
  const before = computeFingerprint(root);

  writeFileSync(join(root, 'src/app.js'), 'export const total = 41;\n');
  git(root, 'add', 'src/app.js');

  assert.ok(!sameFingerprint(before, computeFingerprint(root)));
});

test('a new untracked file changes the fingerprint', () => {
  const root = project();
  const before = computeFingerprint(root);

  writeFiles(root, { 'src/new.js': 'export {};\n' });

  assert.ok(!sameFingerprint(before, computeFingerprint(root)));
});

test('editing an untracked file changes the fingerprint again', () => {
  const root = project();
  writeFiles(root, { 'src/new.js': 'export const a = 1;\n' });
  const before = computeFingerprint(root);

  writeFiles(root, { 'src/new.js': 'export const a = 2;\n' });

  assert.ok(!sameFingerprint(before, computeFingerprint(root)));
});

test('an edit under .lucy/ leaves the fingerprint unchanged, even when .lucy/ is not ignored', () => {
  const root = project({ 'src/app.js': 'x\n' });
  writeFileSync(join(root, '.gitignore'), '');
  git(root, 'commit', '-q', '-am', 'stop ignoring');
  const before = computeFingerprint(root);

  writeFiles(root, { '.lucy/look/checkout/runs/1/record.json': '{}' });

  assert.ok(sameFingerprint(before, computeFingerprint(root)));
});

test('a commit changes the fingerprint even when the tree ends up the same as before', () => {
  const root = project();
  const before = computeFingerprint(root);

  git(root, 'commit', '-q', '--allow-empty', '-m', 'empty');

  assert.ok(!sameFingerprint(before, computeFingerprint(root)));
});

test('the fingerprint is the same from a subdirectory of the project', () => {
  const root = project();
  writeFiles(root, { '.lucy/look/checkout/scenario.md': '## S1: a\n' });

  assert.ok(sameFingerprint(computeFingerprint(root), computeFingerprint(join(root, '.lucy/look/checkout'))));
});

test('a repository with no commit yet has head no-head and still sees edits', () => {
  const root = project({ 'src/app.js': 'a\n' }, { commit: false });
  const before = computeFingerprint(root);

  writeFiles(root, { 'src/app.js': 'b\n' });

  assert.equal(before.head, 'no-head');
  assert.ok(!sameFingerprint(before, computeFingerprint(root)));
});

test('a directory outside git has no fingerprint, with the reason', () => {
  assert.throws(() => computeFingerprint(tempDir()), /not a git repository/);
});
