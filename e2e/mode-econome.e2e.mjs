// Journeys of issue #630: the « Effort » list of each role and the « Mode économe » switch of « Réglages généraux ».
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const decode = (w) => JSON.parse(Buffer.from(w.body.content, 'base64').toString('utf8'));
const settingsPuts = (writes) => writes.filter((w) => w.method === 'PUT' && w.path === '/repos/phoibe/factory/contents/settings.json');
const openPage = async (page, url) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Réglages généraux' }).click();
  await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
  await page.locator('#general:not([aria-busy])').waitFor(); // opened at once, filled when the settings are read
};
const ROLES = ['plan', 'code', 'review', 'audit', 'simple'];
const efforts = (page) => Promise.all(ROLES.map((r) => page.locator(`#effort-${r}`).inputValue()));
const save = async (page) => {
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await page.getByText('Réglages généraux enregistrés', { exact: false }).waitFor({ timeout: 5000 });
};

test('chaque type de tâche a une liste Effort réglée comme aujourd hui', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    assert.deepEqual(await efforts(page), ['high', 'medium', 'high', 'high', 'low']);
    assert.deepEqual((await page.locator('#effort-code option').allTextContents()).map((t) => t.trim()), ['Faible', 'Moyen', 'Élevé']);
    await page.getByRole('combobox', { name: 'Effort, Revue', exact: true }).waitFor();
  });
});

test('un effort changé, enregistré puis rechargé est conservé', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server' } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    await page.locator('#effort-review').selectOption({ label: 'Faible' });
    await save(page);
    const puts = settingsPuts(writes);
    assert.equal(puts.length, 1);
    assert.deepEqual(decode(puts[0]), { machine: 'dev-server', models: {}, efforts: { review: 'low' }, economy: true });
  });
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server', models: {}, efforts: { review: 'low' }, economy: true } } }, async ({ page, url }) => {
    await openPage(page, url);
    assert.equal(await page.locator('#effort-review').inputValue(), 'low');
  });
});

test('un effort remis à sa valeur de départ disparaît des réglages enregistrés', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server', efforts: { review: 'low' } } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    await page.locator('#effort-review').selectOption({ label: 'Élevé' });
    await save(page);
    assert.deepEqual(decode(settingsPuts(writes)[0]).efforts, {});
  });
});

test('l interrupteur Mode économe est allumé ; coupé, enregistré puis rechargé il reste coupé', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server' } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    const box = page.getByRole('checkbox', { name: 'Mode économe' });
    assert.equal(await box.isChecked(), true);
    await box.uncheck();
    await page.getByText('Modifications non enregistrées').waitFor();
    await save(page);
    assert.equal(decode(settingsPuts(writes)[0]).economy, false);
  });
  await withPanel({ factoryFiles: { 'settings.json': { economy: false } } }, async ({ page, url }) => {
    await openPage(page, url);
    assert.equal(await page.getByRole('checkbox', { name: 'Mode économe' }).isChecked(), false);
  });
});

test('des réglages illisibles grisent les listes Effort et le Mode économe', async () => {
  for (const factoryFiles of [{ 'settings.json': 'pas du json {' }, null]) {
    await withPanel(factoryFiles ? { factoryFiles } : { failing: new Set(['/repos/phoibe/factory/contents/settings.json']) }, async ({ page, url }) => {
      await openPage(page, url);
      await page.getByText('Impossible de lire les réglages actuels. Réessayez dans un instant.').waitFor();
      for (const r of ROLES) assert.equal(await page.locator(`#effort-${r}`).isDisabled(), true, `${r} disabled`);
      assert.equal(await page.getByRole('checkbox', { name: 'Mode économe' }).isDisabled(), true);
    });
  }
});

test('sur téléphone la ligne d un type de tâche ne déborde pas avec sa liste Effort', async () => {
  await withPanel({ viewport: { width: 390, height: 844 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.getByText('Plus', { exact: true }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.locator('#effort-review').waitFor();
    const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth,
      selects: [...document.querySelectorAll('#general-view select')].map((s) => Math.round(s.getBoundingClientRect().right)) }));
    assert.ok(m.scroll <= 390, `horizontal scroll: ${m.scroll} > 390`);
    assert.ok(m.selects.length === 10 && m.selects.every((r) => r <= 390), JSON.stringify(m));
  });
});
