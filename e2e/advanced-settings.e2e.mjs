// Journeys of issue #342: the technical settings are folded under « Avancé ».
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withPanel } from './fixture.mjs';
import { repoKey } from '../panel/machine.mjs';
import { ADVANCED_KEY } from '../panel/settings.mjs';

const openSettings = async (page, url) => {
  await page.goto(url);
  await page.getByRole('tab', { name: 'Paramètres' }).click();
  await page.getByRole('group', { name: 'Étapes' }).waitFor();
};
const advanced = (page) => page.locator('details.advanced');
const savedRules = (writes) => {
  const put = writes.filter((w) => w.method === 'PUT' && w.path.endsWith('/contents/factory.config.json')).pop();
  return put && JSON.parse(Buffer.from(put.body.content, 'base64').toString('utf8'));
};

// The number of checks a project has, from its rules (written by hand here, it broke twice in a day, hunt #990).
const CHECKS = Object.keys(JSON.parse(readFileSync(new URL('../defaults/factory.config.json', import.meta.url), 'utf8')).checks).length;

test('en ouvrant « Paramètres », je vois les cinq choix et un bloc « Avancé » replié avec sa ligne de résumé', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openSettings(page, url);
    const legends = (await page.locator('#rules > .rules-section > fieldset > legend').allTextContents()).map((t) => t.trim());
    assert.deepEqual(legends, ['Mise en production', 'Site en ligne', 'Étapes', 'Demandes en parallèle', 'Contrat de la factory']);
    assert.equal(await page.getByRole('checkbox', { name: 'Prendre une demande ouverte quand une place se libère' }).isVisible(), true);
    assert.equal(await page.getByLabel('Fonctionnalités construites en même temps').isVisible(), true);
    assert.equal(await advanced(page).evaluate((d) => d.open), false);
    assert.match(await advanced(page).locator(':scope > summary').innerText(), new RegExp(`Avancé[\\s\\S]*Serveur de dev · \\d+ contrôles? sur ${CHECKS} · `));
    assert.equal(await page.getByRole('group', { name: 'Moteur des agents' }).isVisible(), false);
  });
});

test('la case « En attente de vos réponses, au plus » a gardé son nom et sa place', async () => {
  await withPanel({ config: { autoPick: true } }, async ({ page, url }) => {
    await openSettings(page, url);
    const field = page.getByLabel('En attente de vos réponses, au plus');
    assert.equal(await field.isVisible(), true);
    assert.equal(await page.locator('.sub-setting #maxQuestions').count(), 1);
    assert.equal(await page.locator('#autoPick ~ div .sub-setting #maxQuestions').count(), 1);
  });
});

test('en ouvrant « Avancé », je retrouve la machine des tâches, le moteur des agents, les contrôles et les savoir-faire', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openSettings(page, url);
    await page.getByText('Avancé', { exact: true }).click();
    for (const name of ['Machine des tâches', 'Moteur des agents', 'Contrôles automatiques', 'Contrôles supplémentaires']) {
      assert.equal(await page.getByRole('group', { name, exact: true }).isVisible(), true, name);
    }
    assert.equal(await advanced(page).getByRole('group', { name: 'Savoir-faire', exact: true }).count(), 1);
    // Issue #544: the general machine moved to the « Réglages généraux » page, reached from here.
    assert.equal(await page.getByRole('group', { name: 'Machine des tâches par défaut' }).count(), 0);
    await page.getByRole('button', { name: 'Changer le réglage de tous les projets' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    await page.getByRole('group', { name: 'Machine des tâches', exact: true }).waitFor(); // filled once read
  });
});

test('je change un réglage dans « Avancé », je le replie, j\'enregistre : le changement est bien enregistré', async () => {
  await withPanel({}, async ({ page, url, writes }) => {
    await openSettings(page, url);
    await page.getByText('Avancé', { exact: true }).click();
    await page.locator('#check-lint').click();
    assert.equal(await advanced(page).evaluate((d) => d.open), true, 'a change does not fold it back');
    await page.getByText('Avancé', { exact: true }).click();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Paramètres enregistrés.', { exact: false }).waitFor({ timeout: 5000 });
    assert.equal(savedRules(writes).checks.lint, false);
  });
});

test('je laisse « Avancé » ouvert, je recharge la page : il est toujours ouvert', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openSettings(page, url);
    await page.getByText('Avancé', { exact: true }).click();
    // The browser fires « toggle » (which saves the state) in a later task: wait for it, as a person would.
    await page.waitForFunction((key) => localStorage.getItem(key) === 'open', ADVANCED_KEY);
    await page.reload();
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await page.getByRole('group', { name: 'Moteur des agents' }).waitFor();
    assert.equal(await advanced(page).evaluate((d) => d.open), true);
  });
});

test('une alerte de machine s\'affiche au-dessus de « Avancé », même replié', async () => {
  const H = await repoKey(1);
  await withPanel({ factoryFiles: { 'status.json': { key: 'ok', projects: { [H]: { reason: 'offline' } } } } }, async ({ page, url }) => {
    await openSettings(page, url);
    const alert = page.getByText('Serveur de dev : hors ligne, GitHub en secours.');
    await alert.waitFor();
    assert.equal(await alert.count(), 1, 'shown once');
    assert.equal(await page.locator('.machine-alert + details.advanced').count(), 1);
  });
});

test('quand tout va bien, aucune alerte de machine au-dessus de « Avancé »', async () => {
  const H = await repoKey(1);
  await withPanel({ factoryFiles: { 'status.json': { key: 'ok', projects: { [H]: { reason: 'online' } } } } }, async ({ page, url }) => {
    await openSettings(page, url);
    await page.getByText('Serveur de dev : en ligne, place libre inconnue.').waitFor({ state: 'attached' }); // the status is really loaded
    assert.equal(await page.locator('.machine-alert').count(), 0);
  });
});

test('la ligne « Avancé » porte une flèche qui montre qu\'elle s\'ouvre, et qui tourne une fois ouverte', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openSettings(page, url);
    const arrow = () => advanced(page).locator(':scope > summary').evaluate((s) => {
      const b = getComputedStyle(s, '::before');
      return { content: b.content, transform: b.transform };
    });
    const closed = await arrow();
    assert.notEqual(closed.content, 'none');
    assert.notEqual(closed.content, 'normal');
    await page.getByText('Avancé', { exact: true }).click();
    assert.notEqual((await arrow()).transform, closed.transform);
  });
});

test('même si le navigateur ne garde rien en mémoire, « Avancé » reste ouvert pendant que je change un réglage', async () => {
  await withPanel({}, async ({ page, url }) => {
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) { if (k === 'factory.advanced') throw new Error('blocked'); return set.call(this, k, v); };
    });
    await openSettings(page, url);
    await page.getByText('Avancé', { exact: true }).click();
    await page.locator('#check-lint').click();
    assert.equal(await advanced(page).evaluate((d) => d.open), true);
  });
});
