// Issue #794: « Paramètres › Ce projet » offers « Mettre ce projet au contrat » (the relay opens the request, once);
// once the request exists, open or closed, its link replaces the button.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';
import { CONTRACT_MARKER, CONTRACT_TITLE } from '../scripts/lib/contract.mjs';

const ASK = 'Mettre ce projet au contrat';
const box = (page) => page.locator('#contract-box');
async function openRules(page, url) {
  await page.goto(url);
  await page.getByRole('tab', { name: 'Paramètres' }).click();
  await page.locator('#stage-plan').waitFor({ timeout: 30_000 });
}

test('sans demande, le bouton la fait ouvrir par la factory', async () => {
  await withPanel({}, async ({ page, url, writes }) => {
    await openRules(page, url);
    await box(page).getByRole('button', { name: ASK }).click();
    await box(page).getByRole('button', { name: ASK }).waitFor({ state: 'detached' });
    const sent = writes.find((w) => w.path === '/repos/o/r/actions/workflows/factory.yml/dispatches');
    assert.deepEqual(sent?.body.inputs, { payload: '{"contractCard":true}' });
  });
});

test('une demande ouverte remplace le bouton par son lien', async () => {
  const card = issue(7, CONTRACT_TITLE, ['factory:feature', 'factory:building'], { body: `${CONTRACT_MARKER}\nx`, user: { login: 'github-actions[bot]' }, author_association: 'NONE' });
  await withPanel({ issues: [card] }, async ({ page, url }) => {
    await openRules(page, url);
    const link = box(page).getByRole('link', { name: 'Mise au contrat : #7' });
    await link.waitFor({ timeout: 30_000 });
    assert.equal(await link.getAttribute('href'), 'https://github.com/o/r/issues/7');
    assert.equal(await box(page).getByRole('button', { name: ASK }).count(), 0);
  });
});

test("une demande déjà fermée garde son lien : elle ne s'ouvre jamais deux fois", async () => {
  await withPanel({ contract: { card: 12, started: true } }, async ({ page, url }) => {
    await openRules(page, url);
    await box(page).getByRole('link', { name: 'Mise au contrat : #12' }).waitFor({ timeout: 30_000 });
    assert.equal(await box(page).getByRole('button', { name: ASK }).count(), 0);
  });
});

test("la demande d'un inconnu portant le repère ne compte pas", async () => {
  const card = issue(8, CONTRACT_TITLE, ['factory:feature'], { body: `${CONTRACT_MARKER}\nx`, user: { login: 'stranger' }, author_association: 'NONE' });
  await withPanel({ issues: [card] }, async ({ page, url }) => {
    await openRules(page, url);
    await box(page).getByRole('button', { name: ASK }).waitFor({ timeout: 30_000 });
    assert.equal(await box(page).getByRole('link').count(), 0);
  });
});
