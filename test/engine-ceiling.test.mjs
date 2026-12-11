// Issue #801: the engine has a ceiling recorded in the repository (engine-ceiling.json). The factory may not grow above
// it: raising it is a PR that waits for the owner's « ok » (the relay sees engine-ceiling.json among its files).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { measure, overCeiling, engineSection, CEILING_FILE } from '../scripts/lib/engine-size.mjs';
import { measureTree } from '../scripts/engine-size.mjs';

const ROOT = new URL('../', import.meta.url);

test('the factory stays under its ceiling', () => {
  const ceiling = JSON.parse(readFileSync(new URL(CEILING_FILE, ROOT), 'utf8'));
  const now = measureTree();
  assert.deepEqual(overCeiling(now, ceiling), [], `above the ceiling: raise it only in a PR the owner approves (${CEILING_FILE})`);
});

const files = {
  'scripts/a.mjs': 'a\nb\n',
  'scripts/lib/labels.mjs': 'export const LABEL_DEFS = [\n  [L.feature, "x", "y"],\n  [L.bug, "x", "y"],\n];\n',
  'scripts/lib/models.mjs': "export const MODEL_ROLES = [\n  { id: 'think' },\n  { id: 'execute' },\n];\n",
  'scripts/lib/stuck.mjs': "export const REPAIRS = ['R1', 'R2'];\n",
  'agent/stages/build.md': 'x\n',
  'agent/stages/spec.md': 'x\n',
  'panel/app.mjs': 'x\n',
  'panel/vendor/big.js': 'x\n'.repeat(500),
  'panel/fonts/f.woff2': 'x',
  '.github/workflows/a.yml': 'x\ny\nz\n',
  'schema/factory.config.schema.json': JSON.stringify({ properties: { a: {}, b: { properties: { c: {}, d: {} } } } }),
  'docs/notes.md': 'x\n'.repeat(100),
};
const read = (p) => files[p] ?? null;

test('the measure counts the engine only: its code, labels, settings, stages and repairs', () => {
  const m = measure(Object.keys(files), read);
  assert.equal(m.lines, 2 + 4 + 4 + 1 + 1 + 1 + 1 + 3); // neither the vendored code, nor the fonts, nor the docs
  assert.equal(m.labels, 2);
  assert.equal(m.settings, 3 + 1 + 2 * 2);
  assert.equal(m.stages, 2);
  assert.equal(m.repairs, 2);
});

test('a measure above the ceiling is named, one at or under it is not', () => {
  const ceiling = { lines: 10, labels: 2, settings: 8, stages: 3, repairs: 2 };
  assert.deepEqual(overCeiling({ lines: 11, labels: 2, settings: 9, stages: 1, repairs: 2 }, ceiling), ['lines', 'settings']);
  assert.deepEqual(overCeiling({ lines: 10, labels: 2, settings: 8, stages: 3, repairs: 2 }, ceiling), []);
});

test('the PR section says what is added and taken out, against the ceiling, and asks for the effect on the duration', () => {
  const text = engineSection({ lines: 12, labels: 2, settings: 8, stages: 3, repairs: 2 }, { lines: 10, labels: 2, settings: 8, stages: 3, repairs: 2 }, { lines: 15, labels: 3, settings: 8, stages: 3, repairs: 2 });
  assert.match(text, /Ajouts \/ retraits/);
  assert.match(text, /-3/);
  assert.match(text, /-1/);
  assert.match(text, /\+2/);
  assert.match(text, /plafond/i);
  assert.match(text, /durée/i);
});
