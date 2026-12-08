import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANSWER_SCHEMA, validateAnswer } from '../scripts/lib/judge.mjs';
import { opencode } from '../scripts/lib/judges/opencode.mjs';
import { SPIKE_EXPECTATIONS } from './fixtures/compare/spike-expectations.mjs';

const recorded = () => readFileSync(fileURLToPath(new URL('./fixtures/compare/judge-output/opencode.jsonl', import.meta.url)), 'utf8');

// Returns the recorded event lines with the final text event's text replaced.
function withFinalText(raw, text) {
  const events = raw.split(/\r?\n/).filter((l) => l.trim() !== '').map((l) => JSON.parse(l));
  events.findLast((e) => e.type === 'text').part.text = text;
  return events.map((e) => JSON.stringify(e)).join('\n') + '\n';
}

const ANSWER = { answers: SPIKE_EXPECTATIONS.map(({ id }) => ({ id, holds: true, actual: 'a', region: 'r' })), summary: 's' };

test('the opencode call runs standalone with an empty config home, no Claude Code files, and both images as files', () => {
  const call = opencode.buildCall({ model: 'opencode/m', prompt: 'P', schema: ANSWER_SCHEMA, baseline: Buffer.from('B'), candidate: Buffer.from('C'), dir: '/tmp/x', env: { HOME: '/h' }, judgeHome: null, timeoutSeconds: 90 });
  assert.deepEqual(call.args, ['run', '--standalone', '--archived', '-m', 'opencode/m', '--format', 'json', '-f', 'baseline.png', '-f', 'candidate.png', '--', 'P']);
  assert.deepEqual(call.env, { HOME: '/h', XDG_CONFIG_HOME: join('/tmp/x', 'xdg-config'), OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_DISABLE_AUTOUPDATE: '1' });
  assert.deepEqual(Object.keys(call.files), ['baseline.png', 'candidate.png']);
  assert.deepEqual([call.stdin, call.dirs, opencode.defaultModel], [null, ['xdg-config'], null]);
});

test('the answer is the JSON object in the final text of a recorded run', () => {
  const answer = validateAnswer(opencode.extractAnswer(recorded()), SPIKE_EXPECTATIONS);
  assert.deepEqual(answer.answers.map((a) => a.id), ['E1', 'E2', 'E3']);
});

test('an answer wrapped in a code fence or a sentence is still read', () => {
  assert.deepEqual(opencode.extractAnswer(withFinalText(recorded(), '```json\n' + JSON.stringify(ANSWER) + '\n```')), ANSWER);
  assert.deepEqual(opencode.extractAnswer(withFinalText(recorded(), 'Here is my verdict: ' + JSON.stringify(ANSWER))), ANSWER);
});

test('a final text without a JSON object, or no text at all, cannot be read', () => {
  assert.throws(() => opencode.extractAnswer(withFinalText(recorded(), 'All three hold.')), /no JSON object in the opencode answer/);
  assert.throws(() => opencode.extractAnswer(''), /no text in the opencode output/);
});
