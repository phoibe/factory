// Issue #869: « Se déconnecter » in one tab signs every other tab of the panel out too, and no tab keeps the session's
// content hidden in its page (the private project's name, its cards, its links).
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const NAME = 'projet-tres-prive';
const login = (page) => page.getByRole('heading', { name: 'Connectez le panneau à GitHub' }).waitFor({ timeout: 15_000 });
const holdsName = (page) => page.evaluate((name) => document.documentElement.outerHTML.includes(name)
  || Object.keys(localStorage).some((k) => (localStorage.getItem(k) || '').includes(name)), NAME);

test('« Se déconnecter » dans un onglet ramène les autres onglets à la connexion, sans rien garder du projet', async () => {
  await withPanel({ repos: [`o/${NAME}`] }, async ({ page, context, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi', exact: true }).waitFor();
    const other = await context.newPage();
    await other.goto(url);
    await other.getByRole('tab', { name: 'Suivi', exact: true }).waitFor();
    await other.locator('#project-name').getByText(NAME).waitFor();
    assert.ok(await holdsName(other), 'the second tab never showed the project');
    await page.evaluate(() => document.getElementById('logout').click());
    await login(page);
    await login(other);
    assert.equal(await other.evaluate(() => document.getElementById('project-view').hidden), true);
    // Nothing of the session is left in either page, nor written back to the browser by a read still on its way.
    await other.waitForTimeout(1500);
    assert.equal(await holdsName(page), false, 'the tab that signed out keeps the project in its page');
    assert.equal(await holdsName(other), false, 'the other tab keeps the project in its page');
  });
});

test('les données du site effacées dans un autre onglet : cet onglet revient à la connexion, sans message, et ne lit plus GitHub', async () => {
  await withPanel({ repos: [`o/${NAME}`] }, async ({ page, context, url, reads }) => {
    await page.goto(url);
    await page.locator('#project-name').getByText(NAME).waitFor();
    const other = await context.newPage();
    await other.goto(url);
    await other.locator('#project-name').getByText(NAME).waitFor();
    await other.evaluate(() => localStorage.clear());
    await login(page);
    assert.equal(await page.locator('#login-error').textContent(), '');
    const before = reads.length;
    await other.close();
    await page.waitForTimeout(3000);
    assert.deepEqual(reads.slice(before), [], 'the signed-out tab still reads GitHub');
    assert.equal(await holdsName(page), false);
  });
});

// Issue #893: the tab whose data was cleared does not hear it (no `storage` event in the tab that clears), keeps its token in
// memory and may finish a read under way: it never writes the session back into the browser (here the list of projects).
test('l\'onglet dont les données sont effacées ne réécrit rien de la session dans le navigateur', async () => {
  await withPanel({ repos: [`o/${NAME}`] }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#project-name').getByText(NAME).waitFor();
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(async () => (await import('./screen-projects.mjs')).checkProjects());
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), []);
  });
});

test('un message éphémère qui nomme une carte ne reste pas dans la page après « Se déconnecter »', async () => {
  await withPanel({ repos: [`o/${NAME}`] }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#project-name').getByText(NAME).waitFor();
    await page.evaluate(async (name) => (await import('./common.mjs')).toast(`« Carte de ${name} » : Terminé`), NAME);
    await page.evaluate(() => document.getElementById('logout').click());
    await login(page);
    assert.equal(await holdsName(page), false);
  });
});
