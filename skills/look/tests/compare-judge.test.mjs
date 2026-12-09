import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPrompt, resolveCli, runJudge, validateAnswer } from '../scripts/lib/judge.mjs';

const STUB = fileURLToPath(new URL('./fixtures/compare/judge-stub.mjs', import.meta.url));
const E = [{ id: 'E1', text: 'The form lists three labelled fields in order: Key type, Number of bits, Comment' }, { id: 'E2', text: 'The Generate button is blue with white text' }];
const good = (id, holds = true) => ({ id, holds, actual: 'x', region: 'y' });
const node = () => ({ command: process.execPath, args: [], path: 'node' });
const fake = (mode, extra = {}) => ({
  host: 'fake', executable: 'fake', flag: '--fake', defaultModel: null,
  buildCall: ({ prompt }) => ({ args: [STUB, mode, prompt], env: process.env, stdin: null, files: { 'baseline.png': Buffer.from('b') }, dirs: ['cfg'] }),
  extractAnswer: (stdout) => JSON.parse(stdout),
  ...extra,
});
const run = (adapter, more = {}) => runJudge({ adapter, cliPath: null, model: 'm', expectations: E, baseline: Buffer.from('b'), candidate: Buffer.from('c'), timeoutMs: 10000, judgeHome: null, resolve: node, ...more });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('the prompt labels the Baseline first, lists every expectation by id, and limits the Judge to the images', () => {
  const prompt = buildPrompt(E);
  assert.ok(prompt.indexOf('BASELINE (baseline.png)') < prompt.indexOf('CANDIDATE (candidate.png)'));
  assert.match(prompt, /^- E1: The form lists three labelled fields/m);
  assert.match(prompt, /^- E2: The Generate button is blue/m);
  assert.match(prompt, /Never guess at code, internal names, or how either app is implemented\. Use no tools\./);
});

test('a valid answer comes back with only its known fields', () => {
  assert.deepEqual(validateAnswer({ answers: [good('E2', false), { ...good('E1'), severity: 'high' }], summary: 's' }, E), { answers: [good('E1'), good('E2', false)], summary: 's' });
});

test('an answer that misses, repeats, or invents an id, or has a field of the wrong type, is rejected', () => {
  for (const [answer, pattern] of [
    ['pass', /^judge answer must be a JSON object$/],
    [{ verdict: 'pass' }, /^judge answer: answers must be a list$/],
    [{ answers: [good('E1')], summary: 's' }, /^judge answer: no answer for E2$/],
    [{ answers: [good('E1'), good('E2'), good('E2')], summary: 's' }, /^judge answer: E2 is answered twice$/],
    [{ answers: [good('E1'), good('E2'), good('E9')], summary: 's' }, /^judge answer: E9 is not an expectation$/],
    [{ answers: [good('E1'), { ...good('E2'), holds: 'no' }], summary: 's' }, /^judge answer: E2\.holds must be true or false$/],
    [{ answers: [good('E1'), { ...good('E2'), region: 3 }], summary: 's' }, /^judge answer: E2\.region must be a string$/],
    [{ answers: [good('E1'), good('E2')], summary: 7 }, /^judge answer: summary must be a string$/],
  ]) assert.throws(() => validateAnswer(answer, E), { message: pattern });
});

test('on Windows the PATH lookup takes the executable and skips a .cmd shim', () => {
  const files = new Set(['C:\\a\\claude.cmd', 'C:\\b\\claude.exe']);
  const found = resolveCli('claude', null, '--claude', { env: { Path: 'C:\\a;C:\\b' }, platform: 'win32', isFile: (p) => files.has(p) });
  assert.deepEqual(found, { command: 'C:\\b\\claude.exe', args: [], path: 'C:\\b\\claude.exe' });
});

test('a .cmd shim alone on PATH, or named by the flag, is refused with the hint', () => {
  const deps = { env: { PATH: 'C:\\a' }, platform: 'win32', isFile: (p) => p === 'C:\\a\\claude.cmd' };
  assert.throws(() => resolveCli('claude', null, '--claude', deps), { message: /^C:\/a\/claude\.cmd is a \.cmd or \.bat shim, which look-compare cannot start without a shell; pass the real executable or its script with --claude$/ });
  assert.throws(() => resolveCli('claude', 'C:\\a\\claude.cmd', '--claude', deps), { message: /is a \.cmd or \.bat shim/ });
});

test('a script path runs with node, a missing path or CLI is named', () => {
  const deps = { env: { PATH: '/usr/bin' }, platform: 'linux', isFile: (p) => p === '/x/cli.mjs' };
  assert.deepEqual(resolveCli('claude', '/x/cli.mjs', '--claude', deps), { command: process.execPath, args: ['/x/cli.mjs'], path: '/x/cli.mjs' });
  assert.throws(() => resolveCli('claude', '/nope/claude', '--claude', deps), { message: /^--claude: no file at \/nope\/claude$/ });
  assert.throws(() => resolveCli('claude', null, '--claude', deps), { message: /^claude CLI not found on PATH; pass --claude <path>$/ });
});

test('a call runs in a fresh temp directory holding its files, deleted afterwards', async () => {
  const result = await run(fake('pass'));
  assert.equal(result.error, null);
  const seen = JSON.parse(result.raw);
  assert.match(basename(seen.cwd), /^look-judge-/);
  assert.deepEqual(seen.files, ['baseline.png', 'cfg']);
  assert.equal(existsSync(seen.cwd), false);
  assert.deepEqual(result.answer.answers.map((a) => a.id), ['E1', 'E2']);
  assert.deepEqual([result.host, result.model, result.cli, result.exit_status], ['fake', 'm', 'node', 0]);
  assert.equal(result.prompt, buildPrompt(E));
});

test('the prompt reaches the Judge intact through argv: quotes, newlines, %, &, non-ASCII', async () => {
  const expectations = [{ id: 'E1', text: 'The title reads "Ključ", 50% & <b>\nsecond line' }, E[1]];
  const result = await run(fake('pass'), { expectations });
  assert.equal(JSON.parse(result.raw).argv_prompt, buildPrompt(expectations));
});

test('a Judge that outlives the timeout is killed with its process tree', async () => {
  const result = await run(fake('hang'), { timeoutMs: 1000 });
  assert.deepEqual([result.error, result.answer], ['judge timed out after 1 s', null]);
  const pid = Number(/grandchild (\d+)/.exec(result.raw)[1]);
  for (let i = 0; i < 30 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(alive(pid), false);
});

test('a non-zero exit is an error that keeps the stderr tail', async () => {
  const result = await run(fake('exit3'));
  assert.deepEqual([result.error, result.exit_status], ['judge exited with status 3', 3]);
  assert.match(result.stderr_tail, /boom/);
});

test('an answer the adapter cannot read, or that fails validation, is an error', async () => {
  assert.match((await run(fake('garbage'))).error, /^could not read the judge's answer: /);
  const oneShort = fake('pass', { extractAnswer: () => ({ answers: [good('E1')], summary: 's' }) });
  assert.equal((await run(oneShort)).error, 'judge answer: no answer for E2');
});

test('a Judge that exits without reading a large stdin is reported, not a crash', async () => {
  const adapter = fake('quiet-exit', { buildCall: () => ({ args: [STUB, 'quiet-exit'], env: process.env, stdin: 'x'.repeat(5_000_000), files: {} }) });
  const result = await run(adapter);
  assert.equal(result.exit_status, 0);
  assert.match(result.error, /^could not read the judge's answer: /);
});

test('a preflight reason or an unresolvable CLI ends the call before anything runs', async () => {
  const blocked = await run(fake('pass', { preflight: () => 'no sign-in' }));
  assert.deepEqual([blocked.error, blocked.raw, blocked.exit_status], ['no sign-in', null, null]);
  const missing = await run(fake('pass'), { resolve: () => { throw new Error('fake CLI not found on PATH; pass --fake <path>'); } });
  assert.equal(missing.error, 'fake CLI not found on PATH; pass --fake <path>');
});

test('the recorded CLI path uses / even when the resolved path has backslashes', async () => {
  const result = await run(fake('pass'), { resolve: () => ({ command: process.execPath, args: [], path: 'C:\\x\\node.exe' }) });
  assert.equal(result.cli, 'C:/x/node.exe');
});

test('a Judge that cannot start is an error whose text uses / for paths', async () => {
  const missing = 'C:\\no\\such\\judge.exe';
  const result = await run(fake('pass'), { resolve: () => ({ command: missing, args: [], path: missing }) });
  assert.match(result.error, /^could not start C:\/no\/such\/judge\.exe: /);
  assert.ok(!result.error.includes('\\'), result.error);
});

test('a temp directory that cannot be deleted does not change the result', async () => {
  const result = await run(fake('pass'), { removeDir: () => { throw new Error('EBUSY'); } });
  assert.equal(result.error, null);
});
