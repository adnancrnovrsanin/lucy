// Test helpers: temp git projects with a look scenario directory inside .lucy/.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function git(root, ...args) {
  const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
}

export function writeFiles(root, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

// A committed project: app files tracked, .lucy/ ignored as every Lucy project has it.
export function project(files = { 'src/app.js': 'export const total = 40;\n' }, { commit = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'look-project-'));
  writeFiles(root, { '.gitignore': '.lucy/\n', ...files });
  git(root, 'init', '-q');
  if (commit) {
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'init');
  }
  return root;
}

export function tempDir() {
  return mkdtempSync(join(tmpdir(), 'look-plain-'));
}
