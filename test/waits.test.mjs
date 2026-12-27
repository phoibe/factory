import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitsMarker, waitedFor, requestState, WAITS_DONE_MARKER } from '../scripts/lib/waits.mjs';
import { AGENT_MARKER } from '../scripts/lib/labels.mjs';

const agent = (body) => ({ body: `${AGENT_MARKER}\n${body}`, user: { login: 'phoibe' } });
const owner = (body) => ({ body, user: { login: 'phoibe' } });

test('waitsMarker writes the invisible line the agent puts in its blocking message', () => {
  assert.equal(waitsMarker([12, 15]), '<!-- factory-waits-for #12 #15 -->');
});

test('waitedFor reads the requests named by the last blocking message', () => {
  assert.deepEqual(waitedFor([agent(`Je dois attendre.\n${waitsMarker([12])}`)]), [12]);
  assert.deepEqual(waitedFor([agent(waitsMarker([3])), agent(`encore\n<!-- factory-waits-for #12, #15 -->`)]), [12, 15]);
});

test('waitedFor is empty without a marker', () => {
  assert.deepEqual(waitedFor([agent('bloqué')]), []);
  assert.deepEqual(waitedFor([]), []);
  assert.deepEqual(waitedFor(null), []);
});

test("an owner message after the marker forgets the link", () => {
  assert.deepEqual(waitedFor([agent(waitsMarker([12])), owner("c'est bon, reprends")]), []);
});

test('a wake or abandon message consumes the marker', () => {
  assert.deepEqual(waitedFor([agent(waitsMarker([12])), agent(`${WAITS_DONE_MARKER}\n#12 est fusionnée : je reprends.`)]), []);
});

test('a later agent message without marker (session note) keeps the link', () => {
  assert.deepEqual(waitedFor([agent(waitsMarker([12])), agent('Dernier lancement…')]), [12]);
});

test('requestState tells merged, abandoned and open requests apart', () => {
  assert.equal(requestState({ state: 'open' }), 'open');
  assert.equal(requestState({ number: 3, state: 'closed', state_reason: 'completed' }, new Set([3])), 'merged');
  assert.equal(requestState({ state: 'closed', state_reason: 'not_planned' }), 'abandoned');
  assert.equal(requestState(null), 'abandoned');
  assert.equal(requestState({ state: 'closed', pull_request: { merged_at: '2026-11-08T10:00:00Z' } }), 'merged');
  assert.equal(requestState({ state: 'closed', pull_request: { merged_at: null } }), 'abandoned');
  assert.equal(requestState({ state: 'open', pull_request: { merged_at: null } }), 'open');
});

test('a request the agent closed by itself (already done, duplicate, obsolete) is not a merge', () => {
  assert.equal(requestState({ number: 3, state: 'closed', state_reason: 'completed', labels: [{ name: 'factory:already-done' }] }, new Set([3])), 'abandoned');
  assert.equal(requestState({ number: 3, state: 'closed', state_reason: 'completed', labels: ['factory:duplicate'] }, new Set([3])), 'abandoned');
});

test('mergedWaits reads the merged requests a queued card resumes with', async () => {
  const { mergedWaits, mergedMarker } = await import('../scripts/lib/waits.mjs');
  assert.deepEqual(mergedWaits([agent(`${WAITS_DONE_MARKER}\n${mergedMarker([12, 15])}\n…`)]), [12, 15]);
  assert.deepEqual(mergedWaits([agent('rien')]), []);
});

test('a marker outside an agent message is ignored', () => {
  assert.deepEqual(waitedFor([owner(waitsMarker([12]))]), []);
});

test('an owner message while queued does not drop the merged requests; the factory resuming the card does', async () => {
  const { mergedWaits, mergedMarker, RESUMED_MARKER } = await import('../scripts/lib/waits.mjs');
  assert.deepEqual(mergedWaits([agent(mergedMarker([12])), owner('au fait…')]), [12]);
  assert.deepEqual(mergedWaits([agent(mergedMarker([12])), agent(`${RESUMED_MARKER}\nje reprends`)]), []);
});

test('requestState counts a closed issue as merged only when a merged PR closes it', () => {
  const closed = { number: 12, state: 'closed', state_reason: 'completed', labels: [] };
  assert.equal(requestState(closed, new Set([12])), 'merged');
  assert.equal(requestState(closed, new Set()), 'abandoned');
});

// Issue #722: the agent's blocking message uses the board's words.
test("the agent announces a wait with the board's words", async () => {
  const { readFileSync } = await import('node:fs');
  const text = readFileSync(new URL('../agent/AGENT.md', import.meta.url), 'utf8');
  assert.ok(text.includes('En attente de la n° 12'));
  assert.ok(text.includes('En attente des n° 12 et 15'));
  assert.ok(text.includes('<!-- factory-waits-for #12 -->'));
  assert.ok(!text.includes('Attend #12'));
});

// Issue #941: a card blocked before the build, or blocked again after a message of the owner (which forgets the link),
// showed « Bloqué »: the instructions only spoke of the first block, and the agent left the line out.
test('the agent writes the wait line at every step, and again at each new block', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../agent/${f}`, import.meta.url), 'utf8');
  const rule = read('AGENT.md').split('\n\n').find((p) => p.includes('factory-waits-for'));
  assert.match(rule, /questions et spec comprises/);
  assert.match(rule, /à chaque blocage/);
  assert.match(read('stages/resume.md'), /factory-waits-for/);
});

test('an agent blocked again after an owner message gets the link back only by writing the line again', () => {
  const before = [agent(waitsMarker([12])), owner('débloque')];
  assert.deepEqual(waitedFor([...before, agent('En attente de la n° 12.')]), []);
  assert.deepEqual(waitedFor([...before, agent(waitsMarker([12]))]), [12]);
});
