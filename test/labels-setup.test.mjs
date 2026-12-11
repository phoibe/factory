import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ensureLabels } from '../scripts/labels-setup.mjs';
import { LABEL_DEFS } from '../scripts/lib/labels.mjs';

test('a label missed by the first page (POST 422) is updated instead of failing the sync', async () => {
  const calls = [];
  const gh = { request: async (method, path, body) => {
    calls.push(`${method} ${path}`);
    if (method === 'GET') return []; // the label exists but is not in the page read
    if (method === 'POST') throw new Error(`POST ${path} -> 422 already_exists`);
    return null;
  } };
  await ensureLabels(gh);
  const name = encodeURIComponent(LABEL_DEFS[0][0]);
  assert.ok(calls.includes(`PATCH /repos/{repo}/labels/${name}`));
  assert.equal(calls.filter((c) => c.startsWith('PATCH')).length, LABEL_DEFS.length);
});

test('other create errors still fail', async () => {
  const gh = { request: async (m) => { if (m === 'GET') return []; throw new Error('POST x -> 500 boom'); } };
  await assert.rejects(ensureLabels(gh), /500/);
});

test('the « Amélioration UI » label exists and leads to its own stage (issue #462)', async () => {
  const { L, LABEL_DEFS, buildStage } = await import('../scripts/lib/labels.mjs');
  assert.equal(L.uiPolish, 'factory:ui-polish');
  assert.ok(LABEL_DEFS.some(([name]) => name === 'factory:ui-polish'));
  assert.equal(buildStage([L.uiPolish, L.queued]), 'ui-polish');
});

test('the « chasse aux erreurs répétées » label exists and leads to its own stage (issue #708)', async () => {
  const { L, LABEL_DEFS, buildStage } = await import('../scripts/lib/labels.mjs');
  assert.equal(L.hunt, 'factory:hunt');
  assert.deepEqual(LABEL_DEFS.find(([name]) => name === 'factory:hunt'),
    ['factory:hunt', '1d76db', 'Chasse aux erreurs répétées : proposée toutes les 50 demandes livrées, lancée par « Garder »']);
  assert.equal(buildStage([L.hunt, L.queued]), 'hunt');
});

test('every label description fits GitHub\'s 100-character limit, or the sync fails in every project', () => {
  for (const [name, , description] of LABEL_DEFS) assert.ok(description.length <= 100, `${name}: ${description.length} characters`);
});

// Issue #792: factory:release-checking is gone too (the release's second step lives in its watch note).
test('the obsolete labels (factory:skills-alert, factory:release-checking) are deleted, a 404 is ignored', async () => {
  const { OBSOLETE_LABELS } = await import('../scripts/lib/labels.mjs');
  assert.deepEqual(OBSOLETE_LABELS, ['factory:skills-alert', 'factory:release-checking']);
  for (const old of OBSOLETE_LABELS) assert.ok(!LABEL_DEFS.some(([name]) => name === old), old);
  assert.equal(LABEL_DEFS.length, 32, 'the factory keeps 32 labels (33 before issue #792)');
  for (const answer of ['ok', '404']) {
    const calls = [];
    const gh = { request: async (method, path) => {
      calls.push(`${method} ${path}`);
      if (method === 'GET') return [];
      if (method === 'DELETE' && answer === '404') throw new Error(`DELETE ${path} -> 404 Not Found`);
      return null;
    } };
    await ensureLabels(gh);
    for (const old of OBSOLETE_LABELS) assert.ok(calls.includes(`DELETE /repos/{repo}/labels/${encodeURIComponent(old)}`), `${old} ${answer}`);
  }
  const failing = { request: async (method) => { if (method === 'GET') return []; if (method === 'DELETE') throw new Error('DELETE x -> 500 boom'); return null; } };
  await assert.rejects(ensureLabels(failing), /500/);
});
