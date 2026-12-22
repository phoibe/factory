import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_FAMILIES, MODEL_ROLES, LEGACY_ROLES, resolveModels, familyLabel, roleModel, parseModelIds, EFFORT_LEVELS, roleEffort } from '../scripts/lib/models.mjs';
import * as models from '../scripts/lib/models.mjs';

const defaults = { think: { model: 'fable', effort: 'high' }, execute: { model: 'opus', effort: 'medium' } };

test('the catalog lists every family with its current version, labelled <Name> (<version> aujourd’hui)', () => {
  assert.ok(MODEL_FAMILIES.length >= 4);
  for (const id of ['fable', 'opus', 'sonnet', 'haiku']) assert.ok(MODEL_FAMILIES.some((f) => f.id === id), id);
  for (const f of MODEL_FAMILIES) assert.equal(familyLabel(f), `${f.name} (${f.version} aujourd’hui)`);
  assert.match(familyLabel(MODEL_FAMILIES[0]), /^\S+ \(\d+(\.\d+)? aujourd’hui\)$/);
});

test('model ids that are not model families are ignored', () => {
  const text = 'claude-code-2 claude-instant-1 claude-agent-3 claude-sdk-1 claude-api-2 claude-app-1 claude-desktop-2 claude-ai-1 claude-cli-2 claude-docs-1 claude-opus-5-5';
  assert.deepEqual(parseModelIds(text), [{ id: 'opus', version: '5.5' }]);
});

// Issue #900: a family offered only to verified organisations cannot run the factory's agents: it is never added.
test('a family whose documentation says « Verification required » is not read', () => {
  const text = '<a>Claude Mythos 5.1 (Verification required)</a> claude-mythos-5-2 claude-opus-5-6 claude-sonnet-5-6';
  assert.deepEqual(parseModelIds(text), [{ id: 'opus', version: '5.6' }, { id: 'sonnet', version: '5.6' }]);
});

// Issue #788: two roles replace the five of #544/#570.
test('two roles, Réfléchir then Exécuter, with their defaults', () => {
  assert.deepEqual(MODEL_ROLES.map((r) => r.id), ['think', 'execute']);
  assert.deepEqual(MODEL_ROLES.map((r) => r.name), ['Réfléchir', 'Exécuter']);
  assert.deepEqual(MODEL_ROLES.map((r) => [r.default, r.effort]), [['fable', 'high'], ['opus', 'medium']]);
  // Design critique of #788: one short line each, that a phone shows on one or two lines.
  for (const r of MODEL_ROLES) assert.ok(r.help.length > 20 && r.help.length <= 50, `${r.id}: ${r.help}`);
  for (const r of MODEL_ROLES) assert.doesNotMatch(r.help, /\b(review|chasse)\b/i, r.id);
});

test('the modes, « Se passer de Fable » and economy mode are gone', () => {
  for (const name of ['economyOn', 'MODES', 'modeOf', 'hasFable', 'withoutFable']) assert.equal(name in models, false, name);
});

test('nothing saved yet: the defaults, Fable high / Opus medium', () => {
  for (const raw of [null, undefined, {}, { models: 'x' }, { machine: 'github' }, 'garbage']) assert.deepEqual(resolveModels(raw), defaults);
});

test('resolveModels has exactly think and execute', () => {
  const r = resolveModels({ models: { plan: 'opus', code: 'haiku', review: 'sonnet', audit: 'haiku', simple: 'haiku', other: 'opus' } });
  assert.deepEqual(Object.keys(r), ['think', 'execute']);
});

test('Réfléchir takes the saved plan, else review; Exécuter the saved code, else simple', () => {
  assert.deepEqual(LEGACY_ROLES, { think: ['plan', 'review'], execute: ['code', 'simple'] });
  assert.equal(resolveModels({ models: { review: 'opus' } }).think.model, 'opus', 'review alone, plan at its default');
  assert.equal(resolveModels({ models: { plan: 'sonnet', review: 'opus' } }).think.model, 'sonnet', 'plan first');
  assert.equal(resolveModels({ models: { simple: 'haiku' } }).execute.model, 'haiku');
  assert.equal(resolveModels({ models: { code: 'sonnet', simple: 'haiku' } }).execute.model, 'sonnet');
  assert.equal(resolveModels({ efforts: { simple: 'high' } }).execute.effort, 'high');
  assert.equal(resolveModels({ efforts: { review: 'low' } }).think.effort, 'low');
  assert.equal(resolveModels({ models: { audit: 'haiku' } }).think.model, 'fable', 'the general-review role is not carried over');
});

test('a legacy value that is not valid is skipped for the next one', () => {
  assert.equal(roleModel({ models: { plan: 'gpt', review: 'opus' } }, 'think'), 'opus');
  assert.equal(roleEffort({ efforts: { code: 'max', simple: 'xhigh' } }, 'execute'), 'xhigh');
});

test('a new key wins over the legacy ones', () => {
  const r = resolveModels({ models: { think: 'opus', plan: 'sonnet', execute: 'haiku', code: 'sonnet' }, efforts: { think: 'medium', plan: 'low', execute: 'xhigh', simple: 'low' } });
  assert.deepEqual(r, { think: { model: 'opus', effort: 'medium' }, execute: { model: 'haiku', effort: 'xhigh' } });
});

test('a family no longer in the list falls back to the role default', () => {
  assert.equal(resolveModels({ models: { think: 'gpt' } }).think.model, 'fable');
  const families = MODEL_FAMILIES.filter((f) => f.id !== 'opus');
  assert.equal(resolveModels({ models: { execute: 'opus' } }, families).execute.model, 'opus', 'a default is always kept, even missing from a list');
  assert.equal(roleModel({ models: { think: 'opus' } }, 'think', families), 'fable');
});

test('an effort that is not one of the four levels falls back to the role default', () => {
  for (const v of ['max', 3, null, 'Moyen', 'Très élevé']) assert.equal(roleEffort({ efforts: { think: v } }, 'think'), 'high', String(v));
  assert.equal(roleEffort({ efforts: 'x' }, 'execute'), 'medium');
  assert.equal(roleEffort({ efforts: { execute: 'xhigh' } }, 'execute'), 'xhigh');
});

test('four effort levels: Faible, Moyen, Élevé, Très élevé', () => {
  assert.deepEqual(EFFORT_LEVELS, [{ id: 'low', name: 'Faible' }, { id: 'medium', name: 'Moyen' }, { id: 'high', name: 'Élevé' }, { id: 'xhigh', name: 'Très élevé' }]);
});
