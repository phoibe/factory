// Issue #708: the repeated-error hunt opens by itself every HUNT_EVERY delivered requests. The pure counting rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUNT_EVERY, isDelivery, huntStep, countHistory } from '../scripts/lib/hunt.mjs';
import { L } from '../scripts/lib/labels.mjs';

test('a hunt opens every 50 delivered requests', () => {
  assert.equal(HUNT_EVERY, 50);
});

test('a delivery is a feature or a bug, never a review générale, a UI improvement, a stack sheet, a hunt or the framing', () => {
  assert.equal(isDelivery([L.feature]), true);
  assert.equal(isDelivery([L.bug, L.urgent]), true);
  assert.equal(isDelivery([L.feature, L.kept]), true);
  assert.equal(isDelivery([]), false);
  assert.equal(isDelivery([L.question]), false);
  for (const other of [L.audit, L.uiPolish, L.stack, L.hunt, L.project]) {
    assert.equal(isDelivery([L.feature, other]), false, other);
    assert.equal(isDelivery([L.bug, other]), false, other);
  }
});

const at = (min) => new Date(Date.UTC(2026, 11, 1, 10, min)).toISOString();

test('the 50th delivery makes the hunt due, the 49th does not', () => {
  const r49 = huntStep({ count: 48, last: at(0) }, { merged: [{ mergedAt: at(1), delivery: true }], busy: false });
  assert.deepEqual(r49, { state: { count: 49, last: at(1) }, due: false, changed: true });
  const r50 = huntStep(r49.state, { merged: [{ mergedAt: at(2), delivery: true }], busy: false });
  assert.deepEqual(r50, { state: { count: 50, last: at(2) }, due: true, changed: true });
});

test('a merge already looked at (equal or older than last) is never counted twice', () => {
  const state = { count: 10, last: at(5) };
  const r = huntStep(state, { merged: [{ mergedAt: at(5), delivery: true }, { mergedAt: at(2), delivery: true }], busy: false });
  assert.deepEqual(r, { state, due: false, changed: false });
});

test('a merge that is not a delivery counts nothing but moves last', () => {
  const r = huntStep({ count: 3, last: at(0) }, { merged: [{ mergedAt: at(4), delivery: false }, { mergedAt: at(3), delivery: true }], busy: false });
  assert.deepEqual(r, { state: { count: 4, last: at(4) }, due: false, changed: true });
});

test('an open hunt or review générale holds the count at 0 and moves last', () => {
  const r = huntStep({ count: 60, last: at(0) }, { merged: [{ mergedAt: at(7), delivery: true }], busy: true });
  assert.deepEqual(r, { state: { count: 0, last: at(7) }, due: false, changed: true });
  // Already at 0 and nothing new: nothing to write.
  assert.deepEqual(huntStep({ count: 0, last: at(7) }, { merged: [], busy: true }), { state: { count: 0, last: at(7) }, due: false, changed: false });
  // Not yet at 0: written once.
  assert.equal(huntStep({ count: 5, last: at(7) }, { merged: [], busy: true }).changed, true);
});

test('nothing new: unchanged, still due when the count was already reached (a pause held it)', () => {
  assert.deepEqual(huntStep({ count: 12, last: at(1) }, { merged: [], busy: false }), { state: { count: 12, last: at(1) }, due: false, changed: false });
  assert.deepEqual(huntStep({ count: 50, last: at(1) }, { merged: [], busy: false }), { state: { count: 50, last: at(1) }, due: true, changed: false });
});

test('a state without last counts every merge it is given', () => {
  const r = huntStep({ count: 49 }, { merged: [{ mergedAt: at(1), delivery: true }], busy: false });
  assert.deepEqual(r, { state: { count: 50, last: at(1) }, due: true, changed: true });
});

const issue = (number, labels, extra = {}) => ({ number, labels: labels.map((name) => ({ name })), state: 'closed', state_reason: 'completed', closed_at: at(30), ...extra });

test('the first count: completed feature and bug requests, once each, after the latest hunt', () => {
  const issues = [
    issue(1, [L.feature]),
    issue(2, [L.bug]),
    issue(3, [L.feature, L.bug]), issue(3, [L.feature, L.bug]), // in both lists: once
    issue(4, [L.feature], { state_reason: 'not_planned' }),
    issue(5, [L.feature, L.alreadyDone]),
    issue(6, [L.bug, L.duplicate]),
    issue(7, [L.feature, L.obsolete]),
    issue(8, [L.feature], { pull_request: {} }),
    issue(9, [L.feature], { closed_at: at(10) }), // before the latest hunt
    issue(10, [L.feature, L.audit]),
  ];
  assert.equal(countHistory(issues, null), 4);
  assert.equal(countHistory(issues, at(20)), 3);
});
