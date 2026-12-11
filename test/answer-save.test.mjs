// Review of #735: at the « Répondre » level the agent holds no write right on GitHub at all. It writes its answer in a
// file of its job's artifact; the factory's key job (answer-save) posts it on the issue of the payload, never anywhere
// the artifact says, with the factory's notes taken out, under the agent's marker and cut to a comment's size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRelay } from '../scripts/relay.mjs';
import { AGENT_MARKER } from '../scripts/lib/labels.mjs';
import { ANSWER_MAX } from '../scripts/relay/answer-save.mjs';

function fakeGh() {
  const calls = [];
  return {
    calls,
    comment: async (n, body) => calls.push(['comment', n, body]),
    addLabels: async (n, ls) => calls.push(['add', n, ...ls]),
    removeLabel: async (n, l) => calls.push(['remove', n, l]),
  };
}
const config = { runner: 'github-actions', maxParallel: 2, stages: {}, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
const relayOf = (gh) => createRelay({ gh, repo: 'phoibe/app', config, env: {}, log: () => {}, sleep: async () => {} });
// The downloaded artifact: a folder with what the agent put in it.
function artifact(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'answer-save-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
const posted = (gh) => gh.calls.filter((c) => c[0] === 'comment');

test('the answer is posted on the issue of the payload, under the agent marker, and nothing else is written', async () => {
  const gh = fakeGh();
  const r = await relayOf(gh).answerSave({ dir: artifact({ 'answer.md': `${AGENT_MARKER}\nOui, c'est prévu.\n\n---\n_Généré_` }), issue: 12 });
  assert.equal(r.posted, true);
  assert.deepEqual(gh.calls, [['comment', 12, `${AGENT_MARKER}\nOui, c'est prévu.\n\n---\n_Généré_`]]);
});

test('an answer without the marker gets it; the factory notes the agent wrote are taken out', async () => {
  const gh = fakeGh();
  await relayOf(gh).answerSave({ dir: artifact({ 'answer.md': 'Réponse\n<!-- factory-spec -->\nsuite <!-- factory-blocked' }), issue: 12 });
  const body = posted(gh)[0][2];
  assert.ok(body.startsWith(`${AGENT_MARKER}\n`));
  assert.equal(body.split('<!--').length - 1, 1, body);
  assert.match(body, /Réponse/);
  assert.match(body, /suite/);
  assert.doesNotMatch(body, /factory-spec|factory-blocked/);
});

test('a note cut in two around another one does not come back once that one is taken out', async () => {
  const gh = fakeGh();
  await relayOf(gh).answerSave({ dir: artifact({ 'answer.md': 'a <!-- fact<!-- factory-x -->ory-blocked --> b' }), issue: 12 });
  assert.doesNotMatch(posted(gh)[0][2].slice(AGENT_MARKER.length), /factory-/);
});

test('a too long answer is cut to the size of a comment', async () => {
  const gh = fakeGh();
  await relayOf(gh).answerSave({ dir: artifact({ 'answer.md': 'x'.repeat(ANSWER_MAX * 2) }), issue: 12 });
  const body = posted(gh)[0][2];
  assert.ok(body.length <= ANSWER_MAX, String(body.length));
  assert.ok(ANSWER_MAX <= 65536);
});

test('no answer, an empty one, a symlink or a folder: nothing is posted', async () => {
  const outside = artifact({ 'secret.md': 'secret' });
  const cases = {
    none: artifact(),
    empty: artifact({ 'answer.md': '  \n' }),
    'notes only': artifact({ 'answer.md': `${AGENT_MARKER}\n<!-- factory-spec -->` }),
    symlink: (() => { const d = artifact(); symlinkSync(join(outside, 'secret.md'), join(d, 'answer.md')); return d; })(),
    folder: (() => { const d = artifact(); mkdirSync(join(d, 'answer.md')); return d; })(),
    'no folder': join(outside, 'missing'),
  };
  for (const [what, dir] of Object.entries(cases)) {
    const gh = fakeGh();
    const r = await relayOf(gh).answerSave({ dir, issue: 12 });
    assert.equal(r.posted, false, what);
    assert.deepEqual(gh.calls, [], what);
  }
});

test('without an issue number in the payload, nothing is posted', async () => {
  for (const issue of [0, -1, NaN, 1.5, '12', null]) {
    const gh = fakeGh();
    const r = await relayOf(gh).answerSave({ dir: artifact({ 'answer.md': 'Réponse' }), issue });
    assert.equal(r.posted, false, String(issue));
    assert.deepEqual(gh.calls, []);
  }
});
