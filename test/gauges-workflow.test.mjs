// The workflow of the top gauges' reading (issue #651): started by the panel only, never on a schedule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const yml = readFileSync(new URL('../.github/workflows/gauges.yml', import.meta.url), 'utf8');

test('the gauges workflow is started by the panel only, one at a time, with the subscription key', () => {
  assert.match(yml, /^\s*workflow_dispatch:/m);
  assert.doesNotMatch(yml, /^\s*schedule:/m);
  assert.match(yml, /group: plan-gauges/);
  assert.match(yml, /cancel-in-progress: false/);
  assert.match(yml, /contents: write/);
  assert.match(yml, /timeout-minutes: 3/);
  assert.ok(yml.includes('CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}'));
  assert.match(yml, /run: node scripts\/gauges\.mjs/);
});
