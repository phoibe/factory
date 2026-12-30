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

// Issue #1013: the PR checks replay every test on the PR mixed with the base branch, so the agent no longer does it first.
test('an update without conflict runs no test again, a resolved conflict only those of its files', () => {
  for (const [name, text] of [['AGENT.md', rule()], ['update-branch.md', stage()]]) {
    assert.doesNotMatch(text, /tests relancés|vérifications locales/i, name);
    assert.match(text, /sans conflit, ne relance aucun test/i, name);
    assert.ok(text.includes('les contrôles de la PR rejouent tout sur le mélange'), name);
    assert.match(text, /conflit résolu, (lance )?seulement les tests des fichiers touchés par la résolution/i, name);
    assert.match(text, /contrôles automatiques ❌[^.]*relance les tests/i, `${name}: without PR checks nothing else tests the mix`);
    assert.ok(text.includes('git merge origin/{{base}}'), `${name}: the update itself stays`);
  }
});
