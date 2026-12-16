// Issue #848: a real screen change (new screen, redesign, new important block) always shows its mockup during the
// questions, and the build waits for the owner's answer; a small touch-up or a bug never has one. The rule replaces the
// old one (a mockup only when the agent hesitated between layouts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const grilling = read('agent/stages/grilling.md');
const step = grilling.slice(grilling.indexOf('3 bis.'), grilling.indexOf('3 ter.'));

test('a real screen change always has its mockup, even when the request is otherwise clear', () => {
  assert.match(step, /Avec critique design/);
  assert.match(step, /toujours/);
  assert.match(step, /jamais une retouche ni un bug/);
  assert.match(grilling, /sauf un vrai changement d'écran : sa maquette seule \(3 bis\) est une série, qui attend sa réponse/);
  assert.doesNotMatch(grilling, /Écran nouveau ou très visuel/);
});

test('the answer to the mockup is the agreement, and the build follows the chosen one', () => {
  assert.match(step, /vaut accord/);
  assert.match(step, /une seule sinon/);
  assert.match(read('agent/stages/build.md'), /maquette choisie/);
});
