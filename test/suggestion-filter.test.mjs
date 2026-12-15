// Issue #831: the general review scores each suggestion before it becomes a request, and discards the ones not worth it,
// listing them in its summary so the owner can check what was thrown away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const flat = readFileSync(new URL('../agent/stages/audit.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
const at = (a) => flat.indexOf(a);
const filter = flat.slice(at('## Filtre des suggestions'), at('## Chasse aux erreurs répétées'));

test('the review has a suggestion filter before the hunt (issue #831)', () => {
  assert.ok(at('## Filtre des suggestions') > 0, 'section missing');
  assert.ok(at('## Filtre des suggestions') < at('## Chasse aux erreurs répétées'));
});

test('a suggestion gets a score, a cost and a written benefit (issue #831)', () => {
  for (const s of ['probabilité × gravité', 'fréquence × effet', 'temps perdu', 'de 1 à 5', 'coût', 'apport', 'chiffré'])
    assert.ok(filter.includes(s), `missing: ${s}`);
});

test('the threshold is fixed: score at least 6 and 3 times the cost, a benefit, a serious flaw never discarded (issue #831)', () => {
  for (const s of ['note ≥ 6', 'note ≥ 3 × coût', 'sans apport', "l'argent, aux secrets ou aux données d'une autre personne"])
    assert.ok(filter.includes(s), `missing: ${s}`);
  assert.ok(filter.includes('pas une correction faite dans la modification'), 'fixes made in the PR are not filtered');
});

test('a discarded suggestion opens no request and stays visible in the summary (issue #831)', () => {
  assert.ok(filter.includes('écartée'));
  assert.ok(filter.includes("pas d'issue"));
  assert.ok(flat.slice(at('6. **PR**'), at('7. **Captures**')).includes('une section « Suggestions »'));
  for (const s of ['gardées', 'écartées', 'raison']) assert.ok(filter.includes(s), `missing: ${s}`);
});

test('every path that opens an idea goes through the filter (issue #831)', () => {
  const out = flat.slice(at('4. **Hors périmètre**'), at('4 bis.'));
  assert.ok(out.includes('« Filtre des suggestions »'), 'step 4');
  assert.ok(filter.includes('3 bis, 4, points 4 et 8 de la chasse, point 5 de la passe de sécurité'), 'the filter names every path');
  const pass = flat.slice(at('## Passe de sécurité'));
  assert.ok(pass.slice(pass.indexOf('5. **Idée à trier**'), pass.indexOf('6. **Résumé')).includes('« Filtre des suggestions »'), 'security point 5');
});

test('a standalone hunt keeps every finding, and a discarded one stays in the « Sécurité » summary (issue #831)', () => {
  assert.ok(filter.includes('Review générale seulement (pas une chasse seule)'));
  const pass = flat.slice(at('## Passe de sécurité'));
  assert.ok(pass.slice(pass.indexOf('6. **Résumé « Sécurité »'), pass.indexOf('Puis termine')).includes('« non corrigée, écartée (note N) »'));
});
