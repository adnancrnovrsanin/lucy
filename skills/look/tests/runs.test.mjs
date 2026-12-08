import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { createRunDir, listRuns, newestJudgedRun, newestRun, pruneRuns, runName } from '../scripts/lib/runs.mjs';
import { tempDir, writeFiles } from './helpers.mjs';

function scenarioWithRuns(names, judged = []) {
  const dir = tempDir();
  writeFiles(dir, { 'scenario.md': '## S1: a\n' });
  for (const name of names) writeFiles(dir, { [`runs/${name}/record.json`]: '{}' });
  for (const name of judged) writeFiles(dir, { [`runs/${name}/verdict.md`]: '# Verdict\n' });
  return dir;
}

const NAMES = ['2026-12-01T10-00-00-000Z', '2026-12-02T10-00-00-000Z', '2026-12-03T10-00-00-000Z'];

test('a run name is the UTC time with characters every file system accepts', () => {
  assert.equal(runName(new Date('2026-12-08T09:05:03.042Z')), '2026-12-08T09-05-03-042Z');
});

test('runs are listed oldest first and the newest is the last', () => {
  const dir = scenarioWithRuns([NAMES[2], NAMES[0], NAMES[1]]);

  assert.deepEqual(listRuns(dir).map((r) => r.name), NAMES);
  assert.equal(newestRun(dir).name, NAMES[2]);
  assert.equal(newestRun(dir).dir, join(dir, 'runs', NAMES[2]));
});

test('the newest judged run is the newest one holding verdict.md', () => {
  const dir = scenarioWithRuns(NAMES, [NAMES[0], NAMES[1]]);

  assert.equal(newestJudgedRun(dir).name, NAMES[1]);
});

test('no runs means no newest run and no judged run', () => {
  const dir = scenarioWithRuns([]);

  assert.equal(newestRun(dir), null);
  assert.equal(newestJudgedRun(dir), null);
});

test('a directory that is not a run name is ignored', () => {
  const dir = scenarioWithRuns(NAMES);
  writeFiles(dir, { 'runs/notes/readme.md': 'x' });

  assert.deepEqual(listRuns(dir).map((r) => r.name), NAMES);
});

test('pruning keeps the last five runs', () => {
  const names = Array.from({ length: 7 }, (_, i) => `2026-12-0${i + 1}T10-00-00-000Z`);
  const dir = scenarioWithRuns(names);

  pruneRuns(dir);

  assert.deepEqual(readdirSync(join(dir, 'runs')).sort(), names.slice(2));
});

test('pruning never removes the newest judged run, however old', () => {
  const names = Array.from({ length: 8 }, (_, i) => `2026-12-0${i + 1}T10-00-00-000Z`);
  const dir = scenarioWithRuns(names, [names[0], names[1]]);

  pruneRuns(dir);

  assert.deepEqual(readdirSync(join(dir, 'runs')).sort(), [names[1], ...names.slice(3)]);
  assert.ok(!existsSync(join(dir, 'runs', names[0])));
});

test('a new run directory sorts after every existing run', () => {
  const dir = scenarioWithRuns(['2099-01-01T00-00-00-000Z']);

  const run = createRunDir(dir, new Date('2026-12-08T00:00:00.000Z'));

  assert.ok(existsSync(run.dir));
  assert.equal(newestRun(dir).name, run.name);
});
