// Issue #679: the design pass and the captures follow what the request changes on screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../agent/stages/${f}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('design-pass.md says what a petite retouche is, how to declare it and what the closing message says', () => {
  const md = read('design-pass.md');
  const section = md.split('## Petite retouche ou critique design')[1]?.split(' ## ')[0];
  assert.ok(section, 'missing section');
  for (const term of ["bugs d'affichage", 'un texte, une couleur, un espacement', 'nouvel écran', 'refonte', 'nouveau bloc important',
    'une fenêtre, un panneau, un formulaire', 'ne porte que sur cet écran', 'fais quand même la critique design', "c'est une simple retouche",
    'design-scope.mjs retouche', 'design-scope.mjs critique', 'Petite retouche : pas de critique design', "Critique design faite sur l'écran",
    'ni score', 'ni section « Design »', 'review générale', 'Amélioration UI']) assert.ok(section.includes(term), term);
});

test('build and bugfix classify at first read and state it in their closing message', () => {
  for (const f of ['build.md', 'bugfix.md']) {
    assert.match(read(f), /design-scope\.mjs/, f);
    assert.match(read(f), /Petite retouche ou critique design/, f);
    assert.match(read(f), /message de fin[^.]*classement|classement[^.]*message de fin/i, f);
  }
});

test('captures: only the touched screens, 3 at most for a shared element, 2 sizes', async () => {
  const { NO_CHANGE_SENTENCE } = await import('../agent/scripts/shots.mjs');
  const s = read('screenshots.md');
  assert.doesNotMatch(s, /tous les écrans/);
  assert.match(s, /seulement les écrans touchés par la demande/i);
  assert.match(s, /au plus 3 écrans/);
  assert.match(s, /--also/);
  assert.match(s, /Même élément aussi présent sur : …/);
  assert.match(s, /PRODUCT\.md[^.]*surtout sur tablette[^.]*--second tablet/);
  assert.match(s, /toujours deux tailles, jamais trois/i);
  assert.ok(s.includes(NO_CHANGE_SENTENCE));
  assert.match(s, /seulement les écrans touchés par cette retouche/);
});

test('retouches after the captures or in acceptance retake only what the retouch touched', () => {
  for (const f of ['visual-fix.md', 'acceptance-fix.md']) assert.match(read(f), /seulement les écrans touchés par cette retouche/, f);
});

test('general review and « Amélioration UI » are untouched', () => {
  for (const f of ['audit.md', 'ui-polish.md']) {
    assert.match(read(f), /tous les écrans/, f);
    assert.doesNotMatch(read(f), /design-scope\.mjs|petite retouche/i, f);
  }
});

test('AGENT.md no longer says the design pass and captures are the same for every request', () => {
  const md = readFileSync(new URL('../agent/AGENT.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.doesNotMatch(md, /passe design et captures sont les mêmes pour toutes/);
  assert.match(md, /Petite retouche ou critique design/);
});
