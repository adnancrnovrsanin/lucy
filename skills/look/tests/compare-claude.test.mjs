import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ANSWER_SCHEMA, validateAnswer } from '../scripts/lib/judge.mjs';
import { claude } from '../scripts/lib/judges/claude.mjs';
import { SPIKE_EXPECTATIONS } from './fixtures/compare/spike-expectations.mjs';

const recorded = () => readFileSync(fileURLToPath(new URL('./fixtures/compare/judge-output/claude.jsonl', import.meta.url)), 'utf8');
const call = () => claude.buildCall({ model: 'sonnet', prompt: 'P', schema: ANSWER_SCHEMA, baseline: Buffer.from('B'), candidate: Buffer.from('C'), dir: '/tmp/x', env: { HOME: '/h' }, judgeHome: null, timeoutSeconds: 90 });

test('the claude call loads no settings, tools, slash commands, MCP servers, or session', () => {
  assert.deepEqual(call().args, ['-p', '--model', 'sonnet', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--json-schema', JSON.stringify(ANSWER_SCHEMA), '--tools', '', '--disable-slash-commands', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence']);
  assert.deepEqual(call().files, {});
  assert.equal(call().env.HOME, '/h');
  assert.equal(claude.defaultModel, 'sonnet');
});

test('both images go in one stdin message, the Baseline first, each labelled, then the prompt', () => {
  const { stdin } = call();
  assert.ok(stdin.endsWith('\n'));
  const message = JSON.parse(stdin);
  assert.deepEqual([message.type, message.message.role], ['user', 'user']);
  const blocks = message.message.content.map((b) => (b.type === 'text' ? b.text : `${b.source.media_type}:${Buffer.from(b.source.data, 'base64')}`));
  assert.deepEqual(blocks, ['BASELINE (baseline.png):', 'image/png:B', 'CANDIDATE (candidate.png):', 'image/png:C', 'P']);
});

test('the answer is structured_output on the final result line of a recorded run', () => {
  const answer = validateAnswer(claude.extractAnswer(recorded()), SPIKE_EXPECTATIONS);
  assert.deepEqual(answer.answers.map((a) => a.id), ['E1', 'E2', 'E3']);
});

test('an error result, no result line, or no structured_output cannot be read', () => {
  assert.throws(() => claude.extractAnswer('{"type":"result","is_error":true,"result":"Credit balance too low"}\n'), /^Error: claude reported an error: Credit balance too low$/);
  assert.throws(() => claude.extractAnswer('{"type":"system","subtype":"init"}\n'), /no result line in the claude output/);
  assert.throws(() => claude.extractAnswer('{"type":"result","is_error":false,"result":"hi"}\n'), /no structured_output on the claude result line/);
});
