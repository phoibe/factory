// Issue #740: the reservation of the dev server during the checks (a project setting) and the « Nuit des suites de
// branche » (a general setting, hours of Paris).
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const RESERVE = 'Réserver le serveur de dev pendant les contrôles';
const decode = (w) => JSON.parse(Buffer.from(w.body.content, 'base64').toString('utf8'));
const savedRules = (writes) => {
  const put = writes.filter((w) => w.method === 'PUT' && w.path.endsWith('/contents/factory.config.json')).pop();
  return put && decode(put);
};
const settingsPuts = (writes) => writes.filter((w) => w.method === 'PUT' && w.path === '/repos/phoibe/factory/contents/settings.json');

const openAdvanced = async (page, url) => {
  await page.goto(url);
  await page.getByRole('tab', { name: 'Paramètres' }).click();
  await page.getByText('Avancé', { exact: true }).click();
  await page.getByLabel('Durée maximale des contrôles (minutes)').waitFor({ timeout: 30000 });
};
const openGeneral = async (page, url) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Réglages généraux' }).click();
  await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
  await page.locator('#general:not([aria-busy])').waitFor({ timeout: 30000 });
};
const night = (page) => page.getByRole('group', { name: 'Nuit des suites de branche' });

test('un projet privé sur le serveur de dev a la case, cochée ; l\'enregistrer décochée écrit reserveMachine: false', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server' } } }, async ({ page, url, writes }) => {
    await openAdvanced(page, url);
    const box = page.getByRole('checkbox', { name: RESERVE, exact: true });
    await box.waitFor({ timeout: 30000 });
    assert.equal(await box.isChecked(), true);
    // Right after « Durée maximale des contrôles ».
    const order = await page.evaluate(() => [...document.querySelectorAll('#checksMinutes, #reserveMachine')].map((e) => e.id));
    assert.deepEqual(order, ['checksMinutes', 'reserveMachine']);
    await box.uncheck();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.waitForFunction(() => document.querySelector('.savebar .muted')?.textContent === 'Tout est enregistré', null, { timeout: 30000 });
    assert.equal(savedRules(writes).reserveMachine, false);
  });
});

test('un projet public n\'a pas la case', async () => {
  await withPanel({ publicRepos: ['o/r'], factoryFiles: { 'settings.json': { machine: 'dev-server' } } }, async ({ page, url }) => {
    await openAdvanced(page, url);
    assert.equal(await page.getByRole('checkbox', { name: RESERVE }).count(), 0);
  });
});

test('un projet réglé sur les machines GitHub non plus', async () => {
  await withPanel({ config: { machine: 'github' }, factoryFiles: { 'settings.json': { machine: 'dev-server' } } }, async ({ page, url }) => {
    await openAdvanced(page, url);
    assert.equal(await page.getByRole('checkbox', { name: RESERVE }).count(), 0);
  });
});

test('les réglages généraux affichent la nuit de 22 h à 7 h, modifiable et enregistrée', async () => {
  const factoryFiles = { 'settings.json': { machine: 'dev-server', labels: ['self-hosted'] } };
  await withPanel({ factoryFiles }, async ({ page, url, writes }) => {
    await openGeneral(page, url);
    await night(page).getByText('heure de Paris').waitFor();
    const from = night(page).getByLabel('De', { exact: true });
    const to = night(page).getByLabel('à', { exact: true });
    assert.equal(await from.inputValue(), '22');
    assert.equal(await to.inputValue(), '7');
    await from.fill('23');
    await from.press('Tab');
    await to.fill('6');
    await to.press('Tab');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.waitForFunction(() => document.querySelector('#general .savebar .muted')?.textContent === 'Tout est enregistré', null, { timeout: 30000 });
    const puts = settingsPuts(writes);
    assert.equal(puts.length, 1);
    const saved = decode(puts[0]);
    assert.deepEqual(saved.night, { from: 23, to: 6 });
    assert.equal(saved.machine, 'dev-server');
    assert.deepEqual(saved.labels, ['self-hosted']);
    factoryFiles['settings.json'] = saved; // what the factory's branch now holds
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.locator('#general:not([aria-busy])').waitFor({ timeout: 30000 });
    assert.equal(await night(page).getByLabel('De', { exact: true }).inputValue(), '23');
    assert.equal(await night(page).getByLabel('à', { exact: true }).inputValue(), '6');
  });
});

test('une heure hors de 0–23 est refusée', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server', night: { from: 21, to: 6 } } } }, async ({ page, url, writes }) => {
    await openGeneral(page, url);
    const from = night(page).getByLabel('De', { exact: true });
    assert.equal(await from.inputValue(), '21');
    await from.fill('24');
    await from.press('Tab');
    await page.locator('#toast.show').waitFor({ timeout: 30000 });
    await page.waitForFunction(() => document.getElementById('night-from')?.value === '21', null, { timeout: 30000 });
    // The same hour at both ends is refused too.
    const to = night(page).getByLabel('à', { exact: true });
    await to.fill('21');
    await to.press('Tab');
    await page.waitForFunction(() => document.getElementById('night-to')?.value === '6', null, { timeout: 30000 });
    assert.equal(await page.getByRole('button', { name: 'Enregistrer' }).isDisabled(), true);
    assert.equal(settingsPuts(writes).length, 0);
  });
});
