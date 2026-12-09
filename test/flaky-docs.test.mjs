// Issue #706: the agent sent to fix red checks knows they were re-run once and ran on the mix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { render } from '../scripts/sync.mjs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the fix-checks stage says the check was red twice and ran on the mix', () => {
  const text = read('agent/stages/fix-checks.md');
  assert.match(text, /relanc/);
  assert.match(text, /deux fois/);
  assert.match(text, /mélange/);
  assert.match(text, /git merge origin\/\{\{base\}\}/);
  assert.ok(render(text, { base: 'preprod' }).includes('origin/preprod'));
});

test('the README explains unstable checks and checks on the mix', () => {
  const text = read('README.md');
  assert.match(text, /contrôle instable/);
  assert.match(text, /0042/);
  assert.match(text, /mélange/);
  assert.match(text, /0043/);
});
