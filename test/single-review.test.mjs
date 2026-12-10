// Issue #788: one final review by a fresh sub-agent; what it confirmed is fixed without a new review. Only a sensitive
// change or one that touches stock-market orders keeps its review rounds, written in sensitive.md (issue #678 rule).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../agent/${f}`, import.meta.url), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const guide = flat(read('stages/code-review.md'));
const sensitive = flat(read('stages/sensitive.md'));
const rounds = sensitive.slice(sensitive.indexOf('**Tours de relecture**'));

test('one final review, fixes without a new review, rounds only in sensitive.md', () => {
  for (const f of ['stages/build.md', 'stages/bugfix.md']) {
    const t = flat(read(f));
    assert.match(t, /une seule relecture finale/i, f);
    assert.match(t, /\[role:think\] \[kind:final-review\]|\[kind:final-review\]/, f);
    assert.match(t, /sans nouvelle relecture/, f);
    assert.match(t, /sensitive\.md/, f);
    assert.doesNotMatch(t, /review-round/, f);
  }
  assert.match(guide, /sans nouvelle relecture/);
  assert.match(guide, /sensitive\.md/);
  for (const f of readdirSync(new URL('../agent/stages/', import.meta.url))) {
    if (f === 'sensitive.md' || f === 'audit.md') continue; // the general review keeps its own review of the fixes (task 5)
    assert.doesNotMatch(read(`stages/${f}`), /\[kind:review-round\]/, f);
  }
});

test('sensitive.md: the rule from before, a round restarts once a blocking problem was confirmed then fixed', () => {
  assert.match(rounds, /\*\*Changement sensible ou ordres de bourse\*\*/);
  assert.match(rounds, /connexion, codes, comptes, données personnelles, argent, partage, suppression de données/);
  assert.match(rounds, /les trois cas constatés à la lecture compris/);
  assert.match(rounds, /tout le diff/);
  assert.match(rounds, /\[role:think\] \[kind:review-round\] Tour <n>/);
  assert.match(rounds, /Au plus \{\{maxLoops\}\} tours/);
  assert.match(rounds, /Si la revue qui suit le tour \{\{maxLoops\}\}[^.]*problème bloquant confirmé/);
  assert.match(rounds, /comment le problème a été démontré/);
});

test('the guide keeps the reviewer\'s two lists and the PR section counts the rounds', () => {
  assert.match(guide, /il dit aussi son genre : prouvé par une commande, sécurité ou perte de données, écart avec la spec, écart avec une règle écrite/);
  assert.ok(read('stages/code-review.md').includes('`Rounds`'));
});
