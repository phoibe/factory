import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fromTranscript, findTranscript } from '../agent/scripts/transcript.mjs';

const prompt = { type: 'user', timestamp: '1', message: { role: 'user', content: 'Tu es l\'agent.\n```routine-fire-payload\n{"repo":"phoibe/factory","issue":62,"pr":null,"stage":"build","factory":"phoibe/factory"}\n```' } };
const use = (id, name, input) => ({ type: 'assistant', timestamp: '2', message: { content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, content, is_error = false) => ({ type: 'user', timestamp: '3', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });
const lines = [prompt, use('a', 'Skill', { skill: 'factory:writing-plans' }), use('b', 'Bash', { command: 'npm test 2>&1 | tail' }), result('b', 'not ok 1 - x\n# fail 1'),
  use('c', 'Bash', { command: 'npm test' }), result('c', '# pass 3\n# fail 0'), use('d', 'Bash', { command: 'ls' }), result('d', 'x')].map((o) => JSON.stringify(o));

test('the transcript gives the run, the skills and the test runs with their outcome', () => {
  const e = fromTranscript(lines);
  assert.deepEqual(e.map((x) => x.kind), ['run', 'skill', 'test', 'test']);
  assert.equal(e[0].stage, 'build');
  assert.equal(e[1].name, 'factory:writing-plans');
  assert.deepEqual(e.slice(2).map((x) => x.ok), [false, true]);
});

test('the newest transcript of a run on the project is found', () => {
  const projects = mkdtempSync(join(tmpdir(), 'projects-'));
  mkdirSync(join(projects, '-home-user'));
  writeFileSync(join(projects, '-home-user', 'abc-123.jsonl'), lines.join('\n'));
  writeFileSync(join(projects, '-home-user', 'other.jsonl'), JSON.stringify({ type: 'user', message: { content: '{"repo":"phoibe/habitudes","stage":"build"}' } }));
  assert.match(findTranscript('phoibe/factory', { projectsDir: projects }), /abc-123/);
});

test('a secret put before a test command in the session never reaches the journal', () => {
  const out = fromTranscript([prompt, use('s', 'Bash', { command: 'API_KEY=sk-123 npm test' })].map((o) => JSON.stringify(o)));
  assert.equal(out.find((e) => e.kind === 'test').cmd, 'API_KEY=… npm test');
});

test('the classification command read from the transcript gives the same design entry (issue #679)', () => {
  const out = fromTranscript([prompt, use('d', 'Bash', { command: 'node .factory/scripts/design-scope.mjs retouche' })].map((o) => JSON.stringify(o)));
  assert.deepEqual(out.filter((e) => e.kind === 'design').map((e) => [e.scope, e.id]), [['retouche', 'd']]);
});

test('a classification command that failed in the transcript records nothing (issue #679)', () => {
  const failed = { type: 'user', timestamp: '3', message: { content: [{ type: 'tool_result', tool_use_id: 'd', is_error: true, content: 'usage' }] } };
  const out = fromTranscript([prompt, use('d', 'Bash', { command: 'node .factory/scripts/design-scope.mjs retouche' }), failed].map((o) => JSON.stringify(o)));
  assert.deepEqual(out.filter((e) => e.kind === 'design'), []);
});

test('a classification chained with a red test run keeps the declaration and the red test (issue #679)', () => {
  const failed = { type: 'user', timestamp: '3', message: { content: [{ type: 'tool_result', tool_use_id: 'd', is_error: true, content: '# fail 1' }] } };
  const out = fromTranscript([prompt, use('d', 'Bash', { command: 'node .factory/scripts/design-scope.mjs retouche; npm test' }), failed].map((o) => JSON.stringify(o)));
  assert.deepEqual(out.filter((e) => e.kind !== 'run').map((e) => [e.kind, e.scope ?? e.ok]), [['design', 'retouche'], ['test', false]]);
});

test('a classification chained with a green test run gives both entries (issue #679)', () => {
  const out = fromTranscript([prompt, use('d', 'Bash', { command: 'node .factory/scripts/design-scope.mjs retouche && npm test' }), result('d', '# pass 3\n# fail 0')].map((o) => JSON.stringify(o)));
  assert.deepEqual(out.filter((e) => e.kind !== 'run').map((e) => [e.kind, e.scope ?? e.ok]), [['design', 'retouche'], ['test', true]]);
});
