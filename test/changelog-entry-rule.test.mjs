// Issue #701: on a project released on approval with a versioned CHANGELOG, a request writes its own entry file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { render } from '../scripts/sync.mjs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const rule = () => read('agent/AGENT.md').split('\n- ').find((b) => b.startsWith('**Entrée du CHANGELOG**')) || '';

test('the agent writes the request\'s entry in its own file and leaves the CHANGELOG alone (criterion 8)', () => {
  const r = rule().replace(/\s+/g, ' ');
  assert.match(r, /`changelog\.d\/<numéro de l'issue>\.md`/);
  assert.match(r, /à côté du CHANGELOG/);
  assert.match(r, /ne touche pas au CHANGELOG/);
  assert.match(r, /complète ce même fichier/);
  assert.match(r, /recrée-le/);
});
test('the entry file holds only subheadings and entries, never a « ## [ » line', () => {
  assert.match(rule().replace(/\s+/g, ' '), /seulement des sous-titres \(`###`\) et des lignes, jamais de ligne `## \[`/);
});
test('the rule only applies on approval with a « Non publié » / Unreleased section, and project rules come first', () => {
  const r = rule().replace(/\s+/g, ' ');
  assert.match(r, /`## \[Non publié\]` ou `## \[Unreleased\]`/);
  // Issue #790: no preprod any more; the rendered rule says the project's own mode.
  assert.match(render(r, { production: 'sur mon accord' }), /« sur mon accord » \(ici : sur mon accord\)/);
  assert.doesNotMatch(r, /preprod/);
  // Issue #788: every request adds its entry where the project keeps a CHANGELOG; a project without one gets none.
  assert.match(r, /Dans tout autre projet qui en tient un, écris dans le CHANGELOG lui-même/);
  assert.match(r, /un projet sans CHANGELOG n'en reçoit pas/);
  assert.match(r, /règles du projet.{0,40}passent toujours avant/);
});
test('the build and bugfix stages point to the rule', () => {
  for (const f of ['agent/stages/build.md', 'agent/stages/bugfix.md']) assert.match(read(f), /« Entrée du CHANGELOG »/, f);
});
