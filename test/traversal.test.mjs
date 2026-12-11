// Issue #801: the traversal of a delivered request (from its first « building » to the merge of its PR, without the
// time its card waited for the owner) and the mean the board shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { traversalMinutes, addTraversal, meanTraversal, traversalLine, TRAVERSAL_KEEP } from '../panel/traversal.mjs';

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
