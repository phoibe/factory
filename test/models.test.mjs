import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_FAMILIES, MODEL_ROLES, resolveModels, familyLabel, roleModel, parseModelIds, EFFORT_LEVELS, roleEffort, economyOn, MODES, modeOf, hasFable, withoutFable } from '../scripts/lib/models.mjs';

const defaults = { plan: { model: 'fable', effort: 'high' }, code: { model: 'opus', effort: 'medium' }, review: { model: 'fable', effort: 'high' }, audit: { model: 'opus', effort: 'high' }, simple: { model: 'sonnet', effort: 'low' } };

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

test('five roles in order: plans, code, review, general-review reviews, simple tasks', () => {
  assert.deepEqual(MODEL_ROLES.map((r) => r.id), ['plan', 'code', 'review', 'audit', 'simple']);
  assert.deepEqual(MODEL_ROLES.map((r) => r.name), ['Plans et organisation', 'Écriture du code', 'Revue', 'Relectures d’une review générale', 'Tâches simples']);
});

test('the general-review role: Opus and high effort by default, its own saved engine, Opus when it is gone (issue #570)', () => {
  const role = MODEL_ROLES.find((r) => r.id === 'audit');
  assert.equal(role.help, 'Relit le code de chaque partie de l’appli et l’historique du projet pendant une review générale. La synthèse reste faite par « Revue ».');
  assert.deepEqual(resolveModels({ models: { code: 'sonnet' } }).audit, { model: 'opus', effort: 'high' }, 'does not follow the code role');
  assert.deepEqual(resolveModels({ models: { review: 'haiku' } }).audit, { model: 'opus', effort: 'high' }, 'does not follow the review role');
  const r = resolveModels({ models: { audit: 'fable' } });
  assert.deepEqual(r.audit, { model: 'fable', effort: 'high' });
  assert.deepEqual({ ...r, audit: defaults.audit }, defaults, 'the other roles keep their default');
  assert.equal(resolveModels({ models: { audit: 'gpt' } }).audit.model, 'opus');
  assert.equal(roleModel({ models: { audit: 'fable' } }, 'audit', MODEL_FAMILIES.filter((f) => f.id !== 'fable')), 'opus');
});

test('nothing saved yet: the defaults, Fable / Opus / Fable / Opus / Sonnet', () => {
  for (const raw of [null, undefined, {}, { models: 'x' }, { machine: 'github' }, 'garbage']) assert.deepEqual(resolveModels(raw), defaults);
});

test('a saved family is used for its role, the others keep their default', () => {
  const r = resolveModels({ machine: 'github', models: { code: 'sonnet', simple: 'haiku' } });
  assert.deepEqual(r, { ...defaults, code: { model: 'sonnet', effort: 'medium' }, simple: { model: 'haiku', effort: 'low' } });
});

test('a family no longer in the list falls back to the role default', () => {
  assert.equal(resolveModels({ models: { review: 'gpt' } }).review.model, 'fable');
  const families = MODEL_FAMILIES.filter((f) => f.id !== 'opus');
  assert.equal(resolveModels({ models: { code: 'opus' } }, families).code.model, 'opus', 'a default is always kept, even missing from a list');
  assert.equal(roleModel({ models: { review: 'opus' } }, 'review', families), 'fable');
});

test('the help of the plan role names the questions and the sheet of each request (issue #550)', () => {
  assert.match(MODEL_ROLES.find((r) => r.id === 'plan').help, /questions et la fiche de chaque demande/);
});

test('the help of the review role names the scope check (issue #606)', () => {
  assert.equal(MODEL_ROLES.find((r) => r.id === 'review').help, 'Relecture finale du code avant chaque PR, vérification de portée, revue de sécurité, synthèse d’une review générale.');
});

test('a saved effort is used for its role, the others keep theirs', () => {
  assert.deepEqual(resolveModels({ efforts: { review: 'medium', simple: 'high' } }), { ...defaults, review: { model: 'fable', effort: 'medium' }, simple: { model: 'sonnet', effort: 'high' } });
});

test('an effort that is not one of the four levels falls back to the role default', () => {
  for (const v of ['max', 3, null, 'Moyen', 'Très élevé']) assert.equal(roleEffort({ efforts: { plan: v } }, 'plan'), 'high', String(v));
  assert.equal(roleEffort({ efforts: 'x' }, 'code'), 'medium');
});

test('xhigh is a saved effort like the others', () => {
  assert.equal(roleEffort({ efforts: { code: 'xhigh' } }, 'code'), 'xhigh');
});

test('four effort levels: Faible, Moyen, Élevé, Très élevé', () => {
  assert.deepEqual(EFFORT_LEVELS, [{ id: 'low', name: 'Faible' }, { id: 'medium', name: 'Moyen' }, { id: 'high', name: 'Élevé' }, { id: 'xhigh', name: 'Très élevé' }]);
});

test('economy mode is on unless saved off', () => {
  for (const raw of [null, {}, { economy: true }, { economy: 'no' }, 'garbage']) assert.equal(economyOn(raw), true, JSON.stringify(raw));
  assert.equal(economyOn({ economy: false }), false);
});

// Issue #643: the modes, their detection and « Se passer de Fable ».
const split = (grid) => ({
  models: Object.fromEntries(Object.entries(grid).map(([r, v]) => [r, v.model])),
  efforts: Object.fromEntries(Object.entries(grid).map(([r, v]) => [r, v.effort])),
});
const cell = (model, effort) => ({ model, effort });

test('the three modes fill the five roles with the grid of the spec', () => {
  assert.deepEqual(MODES.map((m) => m.name), ['Économe', 'Compromis', 'Poussé']);
  assert.deepEqual(MODES.map((m) => m.id), ['econome', 'compromis', 'pousse']);
  assert.deepEqual(MODES[0].grid, { plan: cell('opus', 'high'), code: cell('sonnet', 'high'), review: cell('opus', 'medium'), audit: cell('sonnet', 'high'), simple: cell('haiku', 'low') });
  assert.deepEqual(MODES[1].grid, { plan: cell('fable', 'medium'), code: cell('opus', 'medium'), review: cell('fable', 'medium'), audit: cell('opus', 'medium'), simple: cell('sonnet', 'low') });
  assert.deepEqual(MODES[2].grid, { plan: cell('fable', 'high'), code: cell('opus', 'high'), review: cell('fable', 'high'), audit: cell('opus', 'high'), simple: cell('sonnet', 'low') });
});

test('a mode is recognised only when all five roles match its grid', () => {
  for (const m of MODES) {
    const { models, efforts } = split(m.grid);
    assert.equal(modeOf(models, efforts), m.id);
  }
  const d = split(resolveModels(null));
  assert.equal(modeOf(d.models, d.efforts), null, 'the defaults match no mode');
  const e = split(MODES[0].grid);
  assert.equal(modeOf(e.models, { ...e.efforts, code: 'medium' }), null, 'an effort changed');
  assert.equal(modeOf({ ...e.models, review: 'fable' }, e.efforts), null, 'an engine changed');
});

test('without Fable: each Fable role goes to Opus one effort step higher, never max', () => {
  for (const [from, to] of [['low', 'medium'], ['medium', 'high'], ['high', 'xhigh'], ['xhigh', 'xhigh']]) {
    const r = withoutFable({ plan: 'fable' }, { plan: from });
    assert.deepEqual(r, { models: { plan: 'opus' }, efforts: { plan: to } }, from);
  }
  const p = split(MODES[2].grid);
  const before = structuredClone(p);
  const r = withoutFable(p.models, p.efforts);
  assert.deepEqual(p, before, 'the inputs are not mutated');
  assert.deepEqual(r.models, { plan: 'opus', code: 'opus', review: 'opus', audit: 'opus', simple: 'sonnet' });
  assert.deepEqual(r.efforts, { plan: 'xhigh', code: 'high', review: 'xhigh', audit: 'high', simple: 'low' });
  assert.equal(modeOf(r.models, r.efforts), null);
  assert.equal(hasFable(r.models), false);
  assert.equal(hasFable(p.models), true);
  const c = split(MODES[1].grid);
  const rc = withoutFable(c.models, c.efforts);
  assert.deepEqual([rc.models.plan, rc.efforts.plan, rc.models.review, rc.efforts.review], ['opus', 'high', 'opus', 'high']);
});

test('without Fable: an unknown effort steps up from the role default effort, else medium', () => {
  // code defaults to medium -> high; simple defaults to low -> medium; review defaults to high -> xhigh; an unknown role -> medium.
  const r = withoutFable({ code: 'fable', simple: 'fable', review: 'fable', other: 'fable' }, { code: 'max', simple: 'turbo', review: undefined, other: 'turbo' });
  assert.deepEqual(r.efforts, { code: 'high', simple: 'medium', review: 'xhigh', other: 'medium' });
});

test('without Fable changes nothing when no role is on Fable', () => {
  const e = split(MODES[0].grid);
  assert.deepEqual(withoutFable(e.models, e.efforts), e);
  assert.equal(hasFable(e.models), false);
});
