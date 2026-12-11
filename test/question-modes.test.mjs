// Issue #788: two question modes. « Préciser » (default): at most 3 questions, only when the request is ambiguous, then a
// short spec and the build starts alone. « Explorer » (the form's box or « explorons » from the owner): numbered rounds,
// then a summary that waits for « go ». A bug never asks a question.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const flat = (f) => readFileSync(new URL(`../agent/${f}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const grilling = flat('stages/grilling.md');
const spec = flat('stages/spec.md');
const part = (text, title) => { const i = text.indexOf(title); return i < 0 ? '' : text.slice(i, text.indexOf('**Mode ', i + title.length) >>> 0); };
const preciser = part(grilling, '**Mode Préciser**');
const explorer = part(grilling, '**Mode Explorer**');

test('Préciser is the default: at most 3 questions, only when ambiguous, then the build starts alone (auto-go)', () => {
  assert.ok(preciser, 'grilling.md has a « Mode Préciser » part');
  assert.match(preciser, /par défaut/);
  assert.match(preciser, /3 questions au plus/);
  assert.match(preciser, /seulement si la demande est ambiguë/);
  assert.match(preciser, /recommandation/);
  assert.match(spec, /`factory:auto-go`/);
  assert.match(spec, /spec courte/);
});

test('the « validation de chaque spec » setting makes the short spec wait for go', () => {
  assert.match(spec, /« validation de chaque spec »[^.]*(active|allumée)[^.]*« go »|« go »[^.]*« validation de chaque spec »/);
});

test('a sensitive request in Préciser also starts alone; its questions bear on what makes it sensitive, exploring proposed', () => {
  assert.match(preciser, /sensible.{0,60}(part|démarre) (aussi )?sans validation/);
  assert.match(preciser, /ce qui la rend sensible/);
  assert.match(preciser, /propose[^.]*explorer[^.]*une ligne|une ligne[^.]*explorer/);
});

test('Explorer: checkbox or « explorons », numbered rounds of 8 at most, a summary that waits for go', () => {
  assert.ok(explorer, 'grilling.md has a « Mode Explorer » part');
  assert.ok(grilling.includes('- [x] Je veux explorer'));
  assert.match(grilling, /thread\.mjs/);
  assert.match(grilling, /« explorons »/);
  assert.match(explorer, /numérotées/);
  assert.match(explorer, /8 questions/);
  assert.match(explorer, /➡️/);
  assert.match(explorer, /autant de (tours|séries) qu'il faut/);
  assert.match(explorer, /résumé.{0,60}« go »/);
});

test('the agent never switches to Explorer by itself', () => {
  assert.match(grilling, /jamais (seul|de toi-même)|ne bascule jamais/);
  const feedback = flat('stages/feedback.md');
  assert.match(feedback, /« explorons »/);
  assert.match(feedback, /construction[^.]*en cours/);
  assert.match(feedback, /abandonner[^.]*recréer|recréer[^.]*case/);
});

test('a bug never asks a question', () => {
  const bug = flat('stages/bugfix.md');
  assert.match(bug, /jamais de question|ne pose jamais de question/i);
  assert.match(bug, /lecture la plus probable/);
  assert.match(bug, /vraiment bloqué[^.]*(accès|clé)/);
  assert.doesNotMatch(bug, /pose-la \(\*\*une\*\* question simple\)/);
});

test('every round ends with factory-round', () => {
  assert.match(grilling, /<!-- factory-round -->/);
  assert.match(spec, /<!-- factory-round -->/);
});
