// Issue #705: tests written or fixed by the agents depend neither on the exact wording of a message nor on the machine's speed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const build = () => read('agent/stages/build.md');
const rule = () => (build().match(/\*\*« Tests robustes »\*\*.*?(?=\d+ bis\. \*\*)/) || [''])[0];

test('build.md states the « Tests robustes » rule in step 4', () => {
  assert.match(build(), /4\. \*\*Code en TDD\*\*.*\*\*« Tests robustes »\*\*.*4 bis\./);
});
test('no dependency on the exact text, except when the text itself is what the request sets', () => {
  const r = rule();
  assert.match(r, /mot pour mot/);
  assert.match(r, /refusée/);
  assert.match(r, /Exception[^.]*texte lui-même/);
});
test('no dependency on speed: wait for the expected thing with a wide limit, never a fixed delay', () => {
  const r = rule();
  assert.match(r, /durée fixe/);
  assert.match(r, /attend que/);
  assert.match(r, /limite large/);
});
test('the rule goes into every code sub-agent brief and covers the e2e journeys of step 4 bis', () => {
  const r = rule();
  assert.match(r, /consigne de chaque sous-agent `code`/);
  assert.match(r, /parcours[^.]*4 bis/);
});
test('existing tests are fixed only when they cause a problem', () => {
  assert.match(rule(), /tests existants[^.]*quand ils posent problème/);
});
test('bugfix.md and fix-checks.md point to the rule', () => {
  for (const f of ['agent/stages/bugfix.md', 'agent/stages/fix-checks.md']) assert.match(read(f), /« Tests robustes »/, f);
});
test('fix-checks rewrites the fragile test instead of copying the new phrase or lengthening the delay', () => {
  const f = read('agent/stages/fix-checks.md');
  assert.match(f, /réécris ce test.*?au lieu de recopier la nouvelle phrase ou d'allonger (un peu )?le délai/);
  assert.match(f, /jamais en désactivant un test/);
});
