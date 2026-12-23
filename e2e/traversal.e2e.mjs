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

// Issue #903: under the line, a folded « Détail » gives each stage's mean, the longest first.
test('« Détail » sous la traversée ouvre les quatre étapes, la plus longue en premier', async () => {
  const traversal = { entries: [{ issue: 1, mergedAt: '2026-12-01T10:00:00Z', minutes: 40, stages: { queue: 2, build: 24, checks: 10, merge: 4 } }] };
  await withPanel({ traversal }, async ({ page, url }) => {
    await page.goto(url);
    const detail = page.locator('#traversal-detail');
    await detail.locator('summary', { hasText: 'Détail' }).waitFor();
    assert.equal(await page.locator('#traversal-stages li').first().isVisible(), false);
    await detail.locator('summary').click();
    await page.locator('#traversal-stages li').first().waitFor();
    assert.deepEqual(await page.locator('#traversal-stages li').allTextContents(),
      ['Construction\u00a0· 24\u00a0min', 'Contrôles\u00a0· 10\u00a0min', 'Fusion\u00a0· 4\u00a0min', "File d'attente\u00a0· 2\u00a0min"]);
  });
});

test('sans étape enregistrée, pas de « Détail » sous la traversée', async () => {
  const traversal = { entries: [{ issue: 1, mergedAt: '2026-12-01T10:00:00Z', minutes: 40 }] };
  await withPanel({ traversal }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#traversal-line', { hasText: 'Traversée moyenne' }).waitFor();
    assert.equal(await page.locator('#traversal-detail').isVisible(), false);
  });
});
