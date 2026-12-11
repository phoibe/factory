// Issue #740: the reservation of the dev server during the checks (a project setting). Issue #792: the « Nuit des
// suites de branche » is gone (the machine serves in arrival order at any hour).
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

test('les réglages généraux n\'ont plus de nuit : un ancien réglage part au prochain enregistrement', async () => {
  const factoryFiles = { 'settings.json': { machine: 'dev-server', labels: ['self-hosted'], night: { from: 21, to: 6 } } };
  await withPanel({ factoryFiles }, async ({ page, url, writes }) => {
    await openGeneral(page, url);
    assert.equal(await page.getByRole('group', { name: 'Nuit des suites de branche' }).count(), 0);
    assert.equal(await page.locator('#night-from, #night-to').count(), 0);
    await page.getByRole('radio', { name: 'Machines GitHub' }).check();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.waitForFunction(() => document.querySelector('#general .savebar .muted')?.textContent === 'Tout est enregistré', null, { timeout: 30000 });
    const puts = settingsPuts(writes);
    assert.equal(puts.length, 1);
    const saved = decode(puts[0]);
    assert.equal(saved.night, undefined);
    assert.equal(saved.machine, 'github');
    assert.deepEqual(saved.labels, ['self-hosted']);
  });
});
