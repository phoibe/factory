// Issue #708: each delivered request keeps a short end note (docs/notes/<n>.md) that the repeated-error hunt reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const rule = () => (read('agent/AGENT.md').split('\n- ').find((b) => b.startsWith('**Note de fin de demande**')) || '').replace(/\s+/g, ' ');

test('the rule names the note file and its lines', () => {
  const r = rule();
  assert.ok(r.includes("`docs/notes/<numéro de l'issue>.md`"));
  for (const s of ['Relecture :', 'Contrôle resté rouge :', 'Remarque du propriétaire', 'Rien à signaler.']) assert.ok(r.includes(s), s);
});
test('the note sets no rule and is never a message to the owner', () => {
  const r = rule();
  assert.ok(r.includes('ne pose aucune règle'));
  assert.ok(r.includes('aucun message au propriétaire'));
});
test('a later run on a request built before the note existed creates it (Review Focus 5)', () => {
  assert.ok(rule().includes("crée-le s'il manque"));
});
test('the note is never written for a review générale, a UI improvement, a stack sheet or a hunt', () => {
  assert.ok(rule().includes('jamais pour une review générale, une amélioration UI, une fiche stack ni une chasse'));
});
test('the five stages that push a request\'s code point to the rule', () => {
  for (const f of ['build', 'bugfix', 'fix-checks', 'visual-fix', 'acceptance-fix']) {
    assert.match(read(`agent/stages/${f}.md`), /« Note de fin de demande »/, f);
  }
});
