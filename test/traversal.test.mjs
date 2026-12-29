// Issue #801: the traversal of a delivered request (from its first « building » to the merge of its PR, without the
// time its card waited for the owner) and the mean the board shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { traversalMinutes, traversalStages, stageLines, addTraversal, meanTraversal, traversalLine, TRAVERSAL_KEEP } from '../panel/traversal.mjs';

const ev = (event, name, at) => ({ event, label: { name }, created_at: at });
const T = (min) => new Date(Date.UTC(2026, 0, 1, 10, 0) + min * 60_000).toISOString();

test('the traversal runs from the first « building » label to the merge', () => {
  const events = [ev('labeled', 'factory:grilling', T(-50)), ev('labeled', 'factory:building', T(0)), ev('unlabeled', 'factory:building', T(5)), ev('labeled', 'factory:building', T(10))];
  assert.equal(traversalMinutes({ events, mergedAt: T(40) }), 40);
});

test('the time the card waited for the owner is taken out, even when both waits overlap', () => {
  const events = [ev('labeled', 'factory:building', T(0)),
    ev('labeled', 'factory:visual-review', T(10)), ev('labeled', 'factory:acceptance', T(15)), ev('unlabeled', 'factory:visual-review', T(20)),
    ev('unlabeled', 'factory:acceptance', T(30))];
  assert.equal(traversalMinutes({ events, mergedAt: T(50) }), 30);
});

// Issue #1009: « Bloqué » is a wait for the owner too.
test('a night spent blocked counts neither in the traversal nor in any stage, even when it overlaps the captures', () => {
  const events = [ev('labeled', 'factory:queued', T(0)), ev('unlabeled', 'factory:queued', T(5)), ev('labeled', 'factory:building', T(5)),
    ev('labeled', 'factory:blocked', T(25)), ev('unlabeled', 'factory:blocked', T(625)), ev('labeled', 'factory:queued', T(625)),
    ev('unlabeled', 'factory:queued', T(628)), ev('labeled', 'factory:checks', T(640)), ev('unlabeled', 'factory:checks', T(650)),
    ev('labeled', 'factory:visual-review', T(650)), ev('labeled', 'factory:blocked', T(660)), ev('unlabeled', 'factory:visual-review', T(670)),
    ev('unlabeled', 'factory:blocked', T(680))];
  const request = { events, mergedAt: T(684) };
  assert.deepEqual(traversalStages(request), { queue: 8, build: 32, checks: 10, merge: 4 });
  assert.equal(traversalMinutes(request), 54);
});

test('a wait still open at the merge ends at the merge; the machine queue counts', () => {
  const events = [ev('labeled', 'factory:building', T(0)), ev('labeled', 'factory:checks', T(5)), ev('labeled', 'factory:acceptance', T(20))];
  assert.equal(traversalMinutes({ events, mergedAt: T(60) }), 20);
});

test('a request never built has no traversal', () => {
  assert.equal(traversalMinutes({ events: [ev('labeled', 'factory:feature', T(0))], mergedAt: T(10) }), null);
  assert.equal(traversalMinutes({ events: [ev('labeled', 'factory:building', T(0))], mergedAt: null }), null);
});

test('only the latest delivered requests are kept, each once', () => {
  let state = null;
  for (let i = 1; i <= TRAVERSAL_KEEP + 5; i++) state = addTraversal(state, { issue: i, mergedAt: T(i), minutes: i });
  state = addTraversal(state, { issue: TRAVERSAL_KEEP + 5, mergedAt: T(TRAVERSAL_KEEP + 5), minutes: 99 });
  assert.equal(state.entries.length, TRAVERSAL_KEEP);
  assert.equal(state.entries.at(-1).minutes, 99);
  assert.equal(state.entries[0].issue, 6);
});

test('the board line gives the mean and the goal, and nothing without a delivered request', () => {
  const state = { entries: [{ issue: 1, minutes: 40 }, { issue: 2, minutes: 44 }] };
  assert.equal(meanTraversal(state), 42);
  const line = traversalLine(state);
  assert.match(line.text, /42 min/);
  assert.match(line.text, /30\u00a0min/); // never cut between the number and its unit (review #813)
  assert.equal(line.tone, 'warn');
  assert.equal(traversalLine({ entries: [{ issue: 1, minutes: 12 }] }).tone, 'ok');
  assert.equal(traversalLine(null), null);
  assert.equal(traversalLine({ entries: [] }), null);
});

// Issue #903: the traversal split in four stages, whose sum is the traversal.
test('the queue, the build, the checks and the merge each get their own time', () => {
  const events = [ev('labeled', 'factory:queued', T(0)), ev('unlabeled', 'factory:queued', T(7)), ev('labeled', 'factory:building', T(7)),
    ev('labeled', 'factory:checks', T(30)), ev('unlabeled', 'factory:checks', T(38)), ev('labeled', 'factory:fixing', T(38)),
    ev('unlabeled', 'factory:fixing', T(45)), ev('labeled', 'factory:checks', T(45)), ev('labeled', 'factory:acceptance', T(55)),
    ev('unlabeled', 'factory:checks', T(55)), ev('unlabeled', 'factory:acceptance', T(80))];
  const stages = traversalStages({ events, mergedAt: T(84) });
  assert.deepEqual(stages, { queue: 7, build: 30, checks: 18, merge: 4 });
  assert.equal(traversalMinutes({ events, mergedAt: T(84) }), 59); // the queue now counts in the traversal
});

test('a merge made while the checks label is still on leaves no merge time', () => {
  const events = [ev('labeled', 'factory:building', T(0)), ev('labeled', 'factory:checks', T(20)), ev('unlabeled', 'factory:checks', T(31))];
  assert.deepEqual(traversalStages({ events, mergedAt: T(30) }), { queue: 0, build: 20, checks: 10, merge: 0 });
  assert.equal(traversalStages({ events, mergedAt: null }), null);
});

test('the board detail gives each stage\'s mean, longest first, over the entries that have stages', () => {
  const state = { entries: [{ issue: 1, minutes: 50 },
    { issue: 2, minutes: 40, stages: { queue: 2, build: 20, checks: 14, merge: 4 } },
    { issue: 3, minutes: 50, stages: { queue: 0, build: 30, checks: 18, merge: 2 } }] };
  const lines = stageLines(state);
  assert.deepEqual(lines.map((l) => l.name), ['Construction', 'Contrôles', 'Fusion', "File d'attente"]);
  assert.match(lines[0].text, /^Construction\u00a0· 25\u00a0min$/);
  assert.equal(stageLines({ entries: [{ issue: 1, minutes: 50 }] }), null);
  assert.equal(stageLines(null), null);
});
