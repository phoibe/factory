// Issue #792: the stuck-card detector's rules, pure. A card that does not wait for the owner and has not moved for 60
// minutes is stuck: the factory tries the repair that fits (once), and 15 minutes later, still unmoved, the card goes red
// with a one-sentence reason and the owner gets one ntfy alert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardPhase, stepSig, stuckStep, jobCause, STUCK_MS, RED_AFTER_MS, STUCK_STATE } from '../scripts/lib/stuck.mjs';
import { L } from '../scripts/lib/labels.mjs';

const MIN = 60_000;
const T0 = Date.parse('2026-12-11T10:00:00Z');

test('the timings: 60 minutes unmoved, then 15 minutes after the repair; the state has its own name', () => {
  assert.equal(STUCK_MS, 60 * MIN);
  assert.equal(RED_AFTER_MS, 15 * MIN);
  assert.equal(STUCK_STATE, 'stuck');
});

test('a card waiting for the owner is never stuck', () => {
  for (const wait of [L.blocked, L.visualReview, L.acceptance, L.specReview, L.grilling, L.awaitingProd]) {
    assert.equal(cardPhase({ issueLabels: [L.feature, wait] }), 'owner', wait);
  }
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building], prLabels: [L.acceptance] }), 'owner');
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building], prLabels: [L.visualReview] }), 'owner');
});

test('a spec published without validation (auto-go) does not wait for the owner', () => {
  assert.equal(cardPhase({ issueLabels: [L.feature, L.specReview, L.autoGo] }), 'agent');
});

test('the owner spoke last on a waiting card: the relay owes him an answer', () => {
  assert.equal(cardPhase({ issueLabels: [L.feature, L.grilling], ownerSpokeLast: true }), 'answer');
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building], prLabels: [L.acceptance], ownerSpokeLast: true }), 'answer');
});

test('closing asked by the agent whose run\'s end was lost: its end is replayed', () => {
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building, L.close, L.obsolete] }), 'answer');
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building, L.close, L.running] }), 'agent');
});

test('a queued card, a saved relaunch, an idea and an untouched request are not candidates', () => {
  assert.equal(cardPhase({ issueLabels: [L.feature, L.queued] }), 'wait');
  assert.equal(cardPhase({ issueLabels: [L.feature, L.resumeQueued] }), 'wait');
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building, L.relaunch] }), 'wait');
  assert.equal(cardPhase({ issueLabels: [L.feature] }), 'idle');
  assert.equal(cardPhase({ issueLabels: [] }), 'idle');
});

test('the phases that move without the owner', () => {
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building] }), 'agent');
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building, L.running] }), 'agent');
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building], prLabels: [L.fixing] }), 'agent');
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building], prLabels: [L.checks] }), 'checks');
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building], prLabels: [] }), 'agent', 'an open PR with no step: the agent left it');
  assert.equal(cardPhase({ issueLabels: [L.feature, L.building], merged: true }), 'merge', 'merged, its card still open');
  assert.equal(cardPhase({ issueLabels: [L.production] }), 'release');
  // A release the old engine blocked (its live check given up): it waits for the owner's « réessaie ».
  assert.equal(cardPhase({ issueLabels: [L.production, L.blocked] }), 'owner');
  // Left by the old engine: a started request with no step label at all.
  assert.equal(cardPhase({ issueLabels: [L.feature], started: true }), 'agent');
});

test('the step signature leaves out the lock and the waiting-message labels, keeps the PR head', () => {
  const a = stepSig({ issueLabels: [L.feature, L.building], prLabels: [L.checks], pr: 4, head: 'abc' });
  assert.equal(stepSig({ issueLabels: [L.building, L.running, L.feature, L.pending], prLabels: [L.checks], pr: 4, head: 'abc' }), a);
  assert.notEqual(stepSig({ issueLabels: [L.feature, L.building], prLabels: [L.checks], pr: 4, head: 'def' }), a);
  assert.notEqual(stepSig({ issueLabels: [L.feature, L.building], prLabels: [L.fixing], pr: 4, head: 'abc' }), a);
  assert.notEqual(stepSig({ issueLabels: [L.feature, L.building], prLabels: [L.checks], pr: 4, head: 'abc', comments: 3 }), a);
});

const step = (entry, o) => stuckStep(entry, { sig: 's', now: T0, lastMove: 0, busy: false, canRepair: true, ...o });

test('a new step starts its clock; under 60 minutes nothing happens', () => {
  assert.deepEqual(step(null, {}), { entry: { sig: 's', since: T0 }, action: 'none' });
  assert.deepEqual(step({ sig: 'old', since: T0 - 5 * 60 * MIN, repaired: 1, red: true }, {}), { entry: { sig: 's', since: T0 }, action: 'none' });
  assert.equal(step({ sig: 's', since: T0 - 59 * MIN }, {}).action, 'none');
});

test('60 minutes unmoved: the repair, once; 15 minutes later still unmoved: red', () => {
  const first = step({ sig: 's', since: T0 - 60 * MIN }, {});
  assert.equal(first.action, 'repair');
  assert.equal(first.entry.repaired, T0);
  assert.equal(step(first.entry, { now: T0 + 14 * MIN }).action, 'none');
  const red = step(first.entry, { now: T0 + 15 * MIN });
  assert.equal(red.action, 'red');
  assert.equal(red.entry.red, true);
  // Red stays red, and nothing is repaired again.
  assert.equal(step(red.entry, { now: T0 + 60 * MIN }).action, 'none');
  assert.equal(step(red.entry, { now: T0 + 60 * MIN }).entry.red, true);
});

test('no repair fits: red 15 minutes after the card was seen stuck', () => {
  const seen = step({ sig: 's', since: T0 - 60 * MIN }, { canRepair: false });
  assert.equal(seen.action, 'none');
  assert.equal(step(seen.entry, { now: T0 + 15 * MIN, canRepair: false }).action, 'red');
});

test('a move (a trusted comment, a sign of life, a new commit) restarts the clock, a repaired card goes red without a second repair', () => {
  const repaired = step({ sig: 's', since: T0 - 60 * MIN }, {}).entry;
  const moved = step(repaired, { now: T0 + 15 * MIN, lastMove: T0 + 10 * MIN });
  assert.equal(moved.action, 'none');
  assert.equal(moved.entry.since, T0 + 10 * MIN);
  assert.equal(step(moved.entry, { now: T0 + 69 * MIN }).action, 'none');
  assert.equal(step(moved.entry, { now: T0 + 70 * MIN }).action, 'red', 'stuck again on the same step: red, never a relaunch loop');
});

test('busy is never stuck, and takes a red card back', () => {
  assert.equal(step({ sig: 's', since: T0 - 5 * 60 * MIN }, { busy: true }).action, 'none');
  const back = step({ sig: 's', since: T0 - 5 * 60 * MIN, repaired: T0 - 60 * MIN, red: true, reason: 'agent', told: true }, { busy: true });
  assert.equal(back.entry.red, undefined);
  assert.equal(back.entry.told, true, 'one alert per card and step, even if it goes red again');
});

test('why checks stopped, from their jobs', () => {
  assert.equal(jobCause({ jobs: [] }), 'not-started');
  assert.equal(jobCause({ jobs: [{ conclusion: 'failure', steps: [{ name: 'Disk space (dev server)', conclusion: 'failure' }] }] }), 'disk');
  assert.equal(jobCause({ jobs: [{ conclusion: 'failure', labels: ['self-hosted'], steps: [] }] }), 'server');
  assert.equal(jobCause({ jobs: [{ conclusion: 'failure', steps: [{ name: 'x', conclusion: 'success' }] }], annotations: [{ message: 'Resource not accessible by integration' }] }), 'denied');
  assert.equal(jobCause({ jobs: [{ conclusion: 'cancelled', steps: [{ name: 'x', conclusion: 'success' }] }] }), 'no-result');
});
