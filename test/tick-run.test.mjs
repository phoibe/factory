// Scope check of #754 (B2): a tick is sent either by GitHub's schedule or as a `workflow_dispatch` (the regular wake-up,
// scripts/wake.mjs, and the guard's own wake-up). A stopped tick is never re-run: the next one does the same work. A
// dispatched tick is told apart by its run name, which factory.yml sets from the payload.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isTickRun, TICK_PAYLOAD, TICK_RUN_NAME } from '../scripts/lib/tick.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('a scheduled run and a run named as a dispatched tick are ticks; other runs are not', () => {
  assert.equal(isTickRun({ event: 'schedule' }), true);
  assert.equal(isTickRun({ event: 'workflow_dispatch', display_title: TICK_RUN_NAME }), true);
  assert.equal(isTickRun({ event: 'workflow_dispatch', display_title: 'Factory' }), false);
  assert.equal(isTickRun({ event: 'issue_comment', display_title: TICK_RUN_NAME }), false, 'only a dispatch can carry the payload');
  assert.equal(isTickRun({ event: 'workflow_dispatch' }), false);
});

test('factory.yml names a dispatched tick, and leaves every other run its usual name', () => {
  const line = read('.github/workflows/factory.yml').split('\n').find((l) => l.startsWith('run-name:'));
  assert.ok(line, 'factory.yml has a run-name');
  assert.ok(line.includes(`inputs.payload == '${TICK_PAYLOAD}'`), line);
  assert.ok(line.includes(`'${TICK_RUN_NAME}'`), line);
  // Whitespace only: GitHub keeps the event's own run name (an issue's or a PR's title).
  assert.match(line, /\|\| ' ' \}\}$/);
});

test('every tick the factory dispatches sends exactly the payload factory.yml recognises', () => {
  assert.equal(JSON.stringify({ tick: true }), TICK_PAYLOAD);
  assert.match(read('scripts/wake.mjs'), /TICK_PAYLOAD/);
  const events = read('scripts/relay/events.mjs');
  assert.ok(events.match(/dispatch\(PROJECT_WORKFLOW, ref, \{ payload: TICK_PAYLOAD \}\)|dispatchLater\([^,]+, TICK_PAYLOAD,/g)?.length >= 1, 'the relay dispatches its ticks');
  assert.doesNotMatch(events, /tick: ?true/, 'no tick payload written by hand');
});
