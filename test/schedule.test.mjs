import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Issue #792: one heartbeat, the factory's wake.yml dispatched every 5 minutes from outside GitHub. No workflow of the
// factory keeps a cron of its own for the queue: GitHub's schedule skips ticks, sometimes for an hour.
test('the factory trigger has no schedule of its own: the heartbeat is wake.yml, dispatched only', () => {
  const yml = readFileSync('.github/workflows/factory.yml', 'utf8');
  assert.deepEqual([...yml.matchAll(/^\s*-\s*cron:/gm)], []);
  assert.doesNotMatch(yml, /^\s*schedule:/m);
  assert.match(readFileSync('.github/workflows/wake.yml', 'utf8'), /^on:\n {2}workflow_dispatch:\n/m);
});
