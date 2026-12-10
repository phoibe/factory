import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readWatch, writeWatch, watchStep } from '../scripts/lib/watch.mjs';
import { FROZEN_MS, FROZEN_MAX_TRIES } from '../scripts/lib/frozen.mjs';
import { readOutage, writeOutage } from '../scripts/lib/outage.mjs';

test('the note round-trips and leaves the rest of the description as it was', () => {
  const st = { kind: 'preview', sha: 'abc', at: 1, tries: 0 };
  const body = writeWatch('Closes #1', st);
  assert.deepEqual(readWatch(body), st);
  assert.equal(writeWatch(body, null), 'Closes #1');
  assert.deepEqual(readWatch(writeWatch(body, { ...st, tries: 1 })), { ...st, tries: 1 });
  assert.equal(readWatch('Closes #1'), null);
});

test('an address holding « --> » does not end the hidden note early', () => {
  const st = { kind: 'production', check: { url: 'https://x.example/--><b>' }, at: 1, tries: 0 };
  const body = writeWatch('x', st);
  assert.equal((body.match(/-->/g) || []).length, 1);
  assert.deepEqual(readWatch(body), st);
});

test('the watch and outage notes live side by side on one PR', () => {
  const both = writeOutage(writeWatch('Closes #1', { kind: 'preview', sha: 'a', at: 1, tries: 0 }), { sha: 'a', tries: 1 });
  assert.equal(readWatch(both).sha, 'a');
  assert.equal(readOutage(both).tries, 1);
  assert.equal(readOutage(writeWatch(both, null)).tries, 1);
  assert.equal(readWatch(writeOutage(both, null)).sha, 'a');
});

// Issue #754: a preview or live-site check follows the frozen rule: 10 minutes with nothing running nor moving, then
// 3 relaunches for the same commit, then the card is blocked.
const MIN = 60_000;
test('a check with nothing running waits 10 minutes, then starts again (note written before the dispatch)', () => {
  const st = { kind: 'preview', sha: 'abc', at: 0, tries: 0 };
  assert.equal(watchStep(st, { now: FROZEN_MS - 1, running: false, lastEventAt: 0 }).action, 'wait');
  const { action, state } = watchStep(st, { now: FROZEN_MS, running: false, lastEventAt: 0 });
  assert.equal(action, 'retry');
  assert.deepEqual(state, { kind: 'preview', sha: 'abc', at: FROZEN_MS, tries: 1, started: false });
});

test('a check still running, or a card that moved less than 10 minutes ago, waits', () => {
  const st = { kind: 'preview', sha: 'abc', at: 0, tries: 0 };
  assert.equal(watchStep(st, { now: 90 * MIN, running: true, lastEventAt: 0 }).action, 'wait');
  assert.equal(watchStep(st, { now: 90 * MIN, running: false, lastEventAt: 85 * MIN }).action, 'wait');
});

test('a live-site check counts on the sha of its delivery and keeps its check', () => {
  const check = { pr: 11, sha: 'a2', release: { issue: 50 } };
  const { action, state } = watchStep({ kind: 'production', check, at: 0, tries: 1 }, { now: FROZEN_MS, running: false, lastEventAt: 0 });
  assert.equal(action, 'retry');
  assert.deepEqual(state.check, check);
  assert.equal(state.tries, 2);
});

test('after 3 tries the check is blocked; a blocked note stays blocked', () => {
  const st = { kind: 'production', check: { sha: 'a2' }, at: 0, tries: FROZEN_MAX_TRIES };
  const step = watchStep(st, { now: FROZEN_MS, running: false, lastEventAt: 0 });
  assert.equal(step.action, 'block');
  assert.equal(step.state.blocked, true);
  assert.equal(watchStep(step.state, { now: 10 * FROZEN_MS, running: false, lastEventAt: 0 }).action, 'blocked');
});

test('a relaunch not confirmed is made again without a try more, and confirmed once it runs', () => {
  const st = { kind: 'preview', sha: 'abc', at: 0, tries: 2, started: false };
  assert.deepEqual(watchStep(st, { now: 1, running: false, lastEventAt: 0 }), { action: 'redo', state: st });
  assert.deepEqual(watchStep(st, { now: 1, running: true, lastEventAt: 0 }), { action: 'confirm', state: { ...st, started: true } });
});
