import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANSWER_SCHEMA, validateAnswer } from '../scripts/lib/judge.mjs';
import { antigravity, signInCommand, tokenPath } from '../scripts/lib/judges/antigravity.mjs';
import { SPIKE_EXPECTATIONS } from './fixtures/compare/spike-expectations.mjs';

const recorded = () => readFileSync(fileURLToPath(new URL('./fixtures/compare/judge-output/antigravity.json', import.meta.url)), 'utf8');
const call = () => antigravity.buildCall({ model: 'gemini-4-neon-medium', prompt: 'P', schema: ANSWER_SCHEMA, baseline: Buffer.from('B'), candidate: Buffer.from('C'), dir: '/tmp/x', env: { PATH: '/bin' }, judgeHome: '/judge', timeoutSeconds: 90 });

test('the agy call runs in the judge home with no update, no browser, a schema file, and -p last', () => {
  const { args, env, files, stdin } = call();
  assert.deepEqual(args, ['--model', 'gemini-4-neon-medium', '--output-format', 'json', '--json-schema', 'schema.json', '--disable-slash-commands', '--print-timeout', '90s', '-p', 'P\n\nBASELINE: @baseline.png\nCANDIDATE: @candidate.png']);
  assert.deepEqual(env, { PATH: '/bin', HOME: '/judge', USERPROFILE: '/judge', AGY_CLI_DISABLE_AUTO_UPDATE: 'true', AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', SSH_CONNECTION: '127.0.0.1 0 127.0.0.1 0' });
  assert.deepEqual(Object.keys(files).sort(), ['baseline.png', 'candidate.png', 'schema.json']);
  assert.deepEqual(JSON.parse(files['schema.json']), ANSWER_SCHEMA);
  assert.deepEqual([stdin, antigravity.defaultModel], [null, 'gemini-4-neon-medium']);
});

test('a judge home without a sign-in is refused with the command that signs in', () => {
  const home = mkdtempSync(join(tmpdir(), 'look-agy-home-'));
  const reason = antigravity.preflight({ judgeHome: home, cli: 'C:/t3/agy.exe' });
  assert.match(reason, /has no sign-in; sign in once with: /);
  assert.ok(reason.endsWith(signInCommand(home, 'C:/t3/agy.exe').replaceAll('\\', '/')));
  mkdirSync(dirname(tokenPath(home)), { recursive: true });
  writeFileSync(tokenPath(home), 'token');
  assert.equal(antigravity.preflight({ judgeHome: home, cli: 'C:/t3/agy.exe' }), null);
});

test('the answer is structured_output in a recorded one-turn result', () => {
  const answer = validateAnswer(antigravity.extractAnswer(recorded()), SPIKE_EXPECTATIONS);
  assert.deepEqual(answer.answers.map((a) => a.id), ['E1', 'E2', 'E3']);
});

test('a run that took more than one turn used a tool and is refused', () => {
  const twoTurns = JSON.stringify({ ...JSON.parse(recorded()), num_turns: 2 });
  assert.throws(() => antigravity.extractAnswer(twoTurns), /^Error: antigravity took 2 turns, so the Judge used a tool$/);
});

test('a denied tool attempt in a one-turn run is refused and names the tool', () => {
  const denied = JSON.stringify({ ...JSON.parse(recorded()), denied_actions: [{ action: 'command', display_name: 'Bash' }] });
  assert.throws(() => antigravity.extractAnswer(denied), /^Error: antigravity tried to use a tool \(Bash\), so the Judge did not judge from the images alone$/);
  const none = JSON.stringify({ ...JSON.parse(recorded()), denied_actions: [] });
  assert.ok(antigravity.extractAnswer(none));
});

test('an error value that is not a string is shown as JSON', () => {
  const failed = JSON.stringify({ status: 'ERROR', error: { code: 7, message: 'quota' } });
  assert.throws(() => antigravity.extractAnswer(failed), /^Error: antigravity reported an error: \{"code":7,"message":"quota"\}$/);
});

test('a result without structured_output cannot be read', () => {
  const { structured_output, ...rest } = JSON.parse(recorded());
  assert.throws(() => antigravity.extractAnswer(JSON.stringify(rest)), /no structured_output in the antigravity result/);
});

test('the sign-in command sets both home variables for one agy run', () => {
  assert.equal(signInCommand('C:\\Users\\a\\.lucy-judge\\antigravity', 'C:\\t3\\agy.exe', 'win32'), "pwsh -NoProfile -Command { $env:HOME = 'C:\\Users\\a\\.lucy-judge\\antigravity'; $env:USERPROFILE = 'C:\\Users\\a\\.lucy-judge\\antigravity'; $env:AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'; & 'C:\\t3\\agy.exe' }");
  assert.equal(signInCommand('/home/a/.lucy-judge/antigravity', '/opt/agy', 'linux'), "HOME='/home/a/.lucy-judge/antigravity' USERPROFILE='/home/a/.lucy-judge/antigravity' AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 '/opt/agy'");
});
