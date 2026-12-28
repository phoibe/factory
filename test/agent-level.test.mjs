import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { L } from '../scripts/lib/labels.mjs';
import { levelOf, STAGE_LEVELS } from '../scripts/lib/agent-level.mjs';

const root = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

test('the stages are ranked in the three levels only, or follow the phase of the card', () => {
  assert.deepEqual([...new Set(Object.values(STAGE_LEVELS))].sort(), ['answer', 'build', 'phase', 'prepare']);
});

test('every stage file is ranked', () => {
  const names = readdirSync(new URL('agent/stages/', root)).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  assert.ok(names.length > 10);
  for (const name of names) assert.ok(Object.hasOwn(STAGE_LEVELS, name), `stage ${name} has no rights level`);
});

test('every stage the relay emits is ranked', () => {
  const files = ['scripts/lib/decide.mjs', 'scripts/lib/labels.mjs',
    ...readdirSync(new URL('scripts/relay/', root)).filter((f) => f.endsWith('.mjs')).map((f) => `scripts/relay/${f}`)];
  const stages = new Set();
  for (const f of files) {
    const text = read(f);
    for (const m of text.matchAll(/fire\('([a-z-]+)'|stage: '([a-z-]+)'/g)) stages.add(m[1] || m[2]);
    if (f.endsWith('labels.mjs')) {
      const body = text.slice(text.indexOf('export const buildStage'));
      for (const m of body.slice(0, body.indexOf(';')).matchAll(/'([a-z-]+)'/g)) stages.add(m[1]);
    }
  }
  assert.ok(stages.has('question') && stages.has('stack') && stages.has('fix-checks'));
  for (const s of stages) assert.ok(Object.hasOwn(STAGE_LEVELS, s), `stage ${s} has no rights level`);
});

const TABLE = {
  answer: ['question'],
  prepare: ['grilling', 'spec', 'framing', 'stack', 'docs'],
  build: ['build', 'bugfix', 'fix-checks', 'audit', 'hunt', 'foundation', 'ui-polish', 'visual-fix', 'acceptance-fix',
    'update-branch', 'screenshots', 'code-review', 'design-pass', 'sensitive'],
};

test('each stage gets its level', () => {
  for (const [level, stages] of Object.entries(TABLE)) for (const s of stages) assert.equal(levelOf(s), level, s);
});

test('an unknown stage gets the lowest level', () => {
  for (const s of ['nope', '', undefined, null, 42, 'constructor', '__proto__', 'toString', 'skills-fix', 'readme']) assert.equal(levelOf(s), 'answer', String(s));
});

test('a continuation stage takes the level of the card phase', () => {
  assert.equal(levelOf('feedback', [L.building]), 'build');
  assert.equal(levelOf('resume', [L.resumeQueued]), 'build');
  for (const l of [L.checks, L.fixing, L.visualReview, L.acceptance]) assert.equal(levelOf('resume', [l]), 'build', l);
  assert.equal(levelOf('resume', [L.grilling]), 'prepare');
  assert.equal(levelOf('resume', [L.specReview]), 'prepare');
  assert.equal(levelOf('feedback', [], true), 'build');
  assert.equal(levelOf('resume', []), 'answer');
  assert.equal(levelOf('resume'), 'answer');
  assert.equal(levelOf('resume', [L.blocked, L.feature]), 'answer');
  assert.equal(levelOf('resume', [L.grilling, L.building]), 'build');
});

test('labels never raise a stage that is not a continuation', () => {
  assert.equal(levelOf('question', [L.building], true), 'answer');
  assert.equal(levelOf('spec', [L.building], true), 'prepare');
  assert.equal(levelOf('nope', [L.building], true), 'answer');
});
