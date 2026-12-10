// Issue #466: every project's README (« présentation ») is written in French, follows GitHub's recommended
// content. Issue #788: the guide readme.md is folded into foundation.md, where a new project's README is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const guide = () => {
  const f = read('agent/stages/foundation.md');
  return f.slice(f.indexOf('**Présentation `README.md`**'));
};

test('the README rules live in foundation.md, the old guide is gone', () => {
  assert.ok(!existsSync(new URL('../agent/stages/readme.md', import.meta.url)));
  assert.ok(read('agent/stages/foundation.md').includes('**Présentation `README.md`**'));
});

test('the README rules ask for a short French README with the recommended parts, in order', () => {
  const g = guide();
  assert.match(g, /en français/);
  assert.match(g, /courte/i);
  const parts = ['## À quoi sert', '## Adresse', '## Ce que vous pouvez faire', '## Lancer', '## Licence'];
  let last = -1;
  for (const p of parts) {
    const i = g.indexOf(p);
    assert.ok(i > last, `${p} missing or out of order`);
    last = i;
  }
  assert.match(g, /capture[^\n]*page d'accueil/i);
});

test('the README rules never let the agent add a licence, and leave the factory itself alone', () => {
  const g = guide();
  assert.match(g, /n'ajoutes? jamais de licence/);
  assert.match(g, /`repo`[^\n]*`factory`/);
});

test('a new project gets the French README from the start', () => {
  const f = read('agent/stages/foundation.md');
  assert.doesNotMatch(f, /README\.md` technique court \(en anglais\)/);
  assert.match(f, /`README\.md` \(ci-dessous\)/);
});

test('the no-licence decision is recorded', () => {
  assert.match(read('docs/adr/0010-pas-de-licence-sans-accord.md'), /licence/);
});

test('the home-page screenshot sits between the address and the list of features, as the spec orders', () => {
  const g = guide();
  const img = g.indexOf('![');
  assert.ok(img > g.indexOf('## Adresse') && img < g.indexOf('## Ce que vous pouvez faire'));
});
