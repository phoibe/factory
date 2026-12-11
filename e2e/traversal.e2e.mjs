// Issue #801: under the project's name, the mean traversal of its latest delivered requests and the goal; nothing
// before a first delivery.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

test('la traversée moyenne des dernières demandes livrées s\'affiche avec l\'objectif', async () => {
  const traversal = { entries: [{ issue: 1, mergedAt: '2026-12-01T10:00:00Z', minutes: 40 }, { issue: 2, mergedAt: '2026-12-02T10:00:00Z', minutes: 44 }] };
  await withPanel({ traversal }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#traversal-line', { hasText: 'Traversée moyenne : 42 min · objectif < 30 min' }).waitFor();
  });
});

test('sans demande livrée, aucune ligne de traversée', async () => {
  await withPanel({}, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#suite-state', { hasText: 'Suite complète' }).waitFor();
    assert.equal(await page.locator('#traversal-line').isVisible(), false);
  });
});
