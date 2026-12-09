// Issue #731: the agent re-reads its branch update before pushing, and the merge guard is announced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const rule = () => (read('agent/AGENT.md').split('\n- ').find((b) => b.startsWith('**Toujours à jour avec `{{base}}`')) || '').replace(/\s+/g, ' ');
const stage = () => read('agent/stages/update-branch.md').replace(/\s+/g, ' ');

test('the rule and the update stage ask to re-read the update and announce the lock', () => {
  for (const [name, text] of [['AGENT.md', rule()], ['update-branch.md', stage()]]) {
    assert.ok(text.includes('git diff origin/{{base}}...HEAD'), name);
    assert.match(text, /verrou/i, name);
  }
});

test('the rule asks to check that the merge commit has two parents', () => {
  assert.ok(rule().includes('deux parents'));
});

test('neither text hard-codes the base branch', () => {
  assert.doesNotMatch(rule(), /origin\/(main|preprod)\b/);
  assert.doesNotMatch(stage(), /origin\/(main|preprod)\b/);
});
