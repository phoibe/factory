// Issues #754 and #959: the board says when the regular wake-up (workflow « Réveil régulier ») has stopped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WAKE_STALE_MS, WAKE_RUNS, lastWake, wakeStopped, wakeText } from '../panel/wake.mjs';

const now = Date.parse('2026-12-28T08:00:00Z');
const at = (minutes) => ({ at: now - minutes * 60_000 });

test('stopped after 30 minutes, not before; never seen is stopped too', () => {
  assert.equal(WAKE_STALE_MS, 30 * 60_000);
  assert.equal(wakeStopped(at(30), now), false);
  assert.equal(wakeStopped(at(31), now), true);
  assert.equal(wakeStopped({ at: null }, now), true);
});

test('only wake-ups that worked are read, and an answer that is no list is unknown, never « stopped »', () => {
  assert.match(WAKE_RUNS, /status=success/);
  assert.deepEqual(lastWake({ workflow_runs: [{ created_at: '2026-12-28T08:00:00Z' }] }), { at: now });
  assert.deepEqual(lastWake({ workflow_runs: [] }), { at: null });
  for (const odd of [null, [], {}, { message: 'x' }]) assert.equal(lastWake(odd), null);
});

test('the text gives the hour, and the day when it was another one; no line starts with a colon', () => {
  const today = wakeText(at(60), now, 'Europe/Paris');
  assert.match(today, /à\u00a08:00\.$/);
  assert.doesNotMatch(today, /décembre/);
  assert.match(wakeText({ at: Date.parse('2026-12-24T10:26:57Z') }, now, 'Europe/Paris'), /le 24\u00a0décembre à\u00a011:26\.$/);
  for (const t of [today, wakeText({ at: null }, now)]) assert.doesNotMatch(t, / [:;!?»]/);
});
