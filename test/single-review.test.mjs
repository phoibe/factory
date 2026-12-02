// Issue #678: after the single full review, a new round starts only on a problem proven by a command (or a precisely
// explained security / data-loss risk), and every round only re-reads the fixes. Sensitive and stock-order changes
// keep the rule from before; « Revues allégées » only caps the effort.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../agent/${f}`, import.meta.url), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const between = (file, from, to) => { const t = flat(read(`stages/${file}`)); const i = t.indexOf(from); return i < 0 ? '' : t.slice(i, t.indexOf(to, i)); };
// The review step of each of the four stages (same map as test/proven-review.test.mjs).
const STEPS = {
  'build.md': () => between('build.md', ' 5. **Revue de code**', ' 5 bis.'),
  'bugfix.md': () => between('bugfix.md', ' 3. Revue par', ' 3 bis.'),
  'skills-fix.md': () => between('skills-fix.md', ' 1. **`requesting-code-review`**', ' 2. '),
  'audit.md': () => between('audit.md', 'Puis une revue neuve des corrections', ' 3 bis.'),
};
const guide = flat(read('stages/code-review.md'));
const rounds = guide.slice(guide.indexOf('## Les tours'), guide.indexOf('## Dans la PR'));
const sensitive = (() => {
  const i = rounds.indexOf('**Changement sensible ou ordres de bourse**');
  if (i < 0) return '';
  const j = rounds.indexOf(' - ', i);
  return rounds.slice(i, j < 0 ? undefined : j);
})();
const agent = flat(read('AGENT.md'));
const economy = agent.slice(agent.indexOf('**Revues allégées.**'), agent.indexOf('**Revues allégées.**') + 1200);

test('guide: a new round starts only on a problem proven by a command, or a security / data-loss risk', () => {
  assert.match(rounds, /ne repart que si au moins un problème bloquant confirmé puis corrigé était \*\*prouvé par une commande\*\*/);
  assert.match(rounds, /ou un problème de \*\*sécurité ou de perte de données\*\*/);
  assert.match(rounds, /Au plus \{\{maxLoops\}\} tours/);
});

test('guide: a spec gap or a broken written rule seen on reading is fixed and tested, without a new round', () => {
  assert.match(rounds, /écart avec la spec ou avec une règle écrite[^.]*reste bloquant[^.]*corrigé[^.]*tests[^.]*ne lance aucun tour/);
});

test('guide: plusieurs problèmes dont un seul prouvé : tout est corrigé, une seule revue courte relit toutes les corrections', () => {
  assert.match(rounds, /dont un seul lance un tour[^.]*tous sont corrigés[^.]*une seule revue neuve relit toutes les corrections/);
});

test('guide: every round is short, Revues allégées on or off; the box only caps the effort', () => {
  assert.match(rounds, /ne relit que les corrections du tour et le code qu'elles touchent[^.]*que les revues allégées soient allumées ou non/);
  const i = rounds.indexOf('**Revues allégées**');
  const eco = rounds.slice(i, rounds.indexOf('**Changement sensible', i));
  assert.match(eco, /`medium` au plus/);
  assert.doesNotMatch(eco, /tout le diff|ne relit que/);
});

test('guide: sensible ou ordres de bourse gardent la règle d avant', () => {
  assert.match(sensitive, /critères de l'étape 4 ter de `build\.md`/);
  assert.match(sensitive, /connexion, codes, comptes, données personnelles, argent, partage, suppression de données/);
  assert.match(sensitive, /ordres de bourse/);
  assert.match(sensitive, /les trois cas constatés à la lecture compris/);
  assert.match(sensitive, /revues allégées allumées[^.]*ne relit que les corrections/i);
  assert.match(sensitive, /tout le diff, à `models\.review\.effort`/);
});

test('guide: the reviewer names the kind of each blocking problem; the PR says how many rounds ran', () => {
  assert.match(guide, /il dit aussi son genre : prouvé par une commande, sécurité ou perte de données, écart avec la spec, écart avec une règle écrite/);
  assert.ok(read('stages/code-review.md').includes('`Rounds`'));
});

for (const [file, step] of Object.entries(STEPS)) {
  test(`${file}: a fresh review after the fixes only when the guide asks for one`, () => {
    assert.match(step(), /seulement (si|dans les cas où) le guide (le demande|la demande)/);
    assert.doesNotMatch(step(), /puis (relance )?une revue neuve[.(]/);
  });
}

test('AGENT.md: Revues allégées only caps the effort; the guide says what a round re-reads', () => {
  assert.match(economy, /ne change que l'effort/);
  assert.match(economy, /toujours courte[^.]*sauf[^.]*sensible[^.]*ordres de bourse/);
});

test('guide: after the last round, only a problem that would launch a round escalates; a spec gap or rule is fixed', () => {
  const i = rounds.indexOf('Si la revue qui suit le tour {{maxLoops}}');
  assert.ok(i >= 0);
  const last = rounds.slice(i);
  assert.match(last, /problème bloquant confirmé qui lancerait un tour/);
  assert.match(last, /écart avec la spec ou avec une règle écrite[^.]*corrigé[^.]*tests[^.]*sans escalade/);
});

test('build.md: escalates after the last round only on a problem that would launch a round; a round is not always short', () => {
  const s = STEPS['build.md']();
  assert.match(s, /S'il reste après le dernier tour un problème bloquant confirmé qui lancerait un tour/);
  assert.doesNotMatch(s, /revue neuve, courte/);
});
