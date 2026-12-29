// Journeys of issue #958: a project that deploys itself on the dev server, whose deploy runner is not connected, says so
// above the project before any « Mise en production », with the command to run on the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';
import { repoKey } from '../panel/machine.mjs';

const [H1, H2] = [await repoKey(1), await repoKey(2)];
const checked = (projects, over = {}) => ({ 'status.json': { key: 'ok', general: 'dev-server', checkedAt: new Date(Date.now() - 5 * 60_000).toISOString(), projects, ...over } });
const entry = (deploy) => ({ machine: 'dev-server', reason: 'online', ...(deploy ? { deploy } : {}) });
const config = { commands: { deploy: './deploy.sh' } };
const alert = (page) => page.locator('#deploy-alert');
const ABSENT = "La mise en ligne de ce projet n'est pas prête sur le serveur : une mise en production attendrait.";
// The dev server's state has reached the page: its line in « Paramètres » shows it.
const settled = async (page) => {
  await page.getByRole('tab', { name: 'Paramètres' }).click();
  await page.locator('#rules').getByText(/Serveur de dev|machines GitHub/).first().waitFor({ state: 'attached', timeout: 15000 });
  await page.waitForTimeout(300);
};

test("un runner de mise en ligne absent se voit en haut du projet, avec la commande à copier, sans ouvrir « Avancé »", async () => {
  await withPanel({ config, factoryFiles: checked({ [H1]: entry('missing') }) }, async ({ page, url, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(url);
    await alert(page).getByText(ABSENT).waitFor({ timeout: 15000 });
    const command = (await alert(page).locator('pre').textContent()).trim();
    assert.ok(command.endsWith('dev-server.sh) o/r'));
    await alert(page).getByRole('button', { name: /Copier la commande/ }).click();
    await page.waitForFunction((want) => navigator.clipboard.readText().then((t) => t === want), command, { timeout: 15000 });
  });
});

test("un runner éteint se distingue d'un runner jamais installé", async () => {
  const said = [];
  for (const state of ['missing', 'offline']) {
    await withPanel({ config, factoryFiles: checked({ [H1]: entry(state) }) }, async ({ page, url }) => {
      await page.goto(url);
      await alert(page).getByText(ABSENT).waitFor({ timeout: 15000 });
      said.push(await alert(page).innerText());
    });
  }
  assert.notEqual(said[0], said[1]);
});

test("aucun avertissement : runner connecté, état inconnu ou ancien, projet public, sur GitHub, ou sans commande « Déployer »", async () => {
  const missing = checked({ [H1]: entry('missing') });
  const cases = {
    connected: { config, factoryFiles: checked({ [H1]: entry('online') }) },
    unknown: { config, factoryFiles: checked({ [H1]: entry() }) },
    old: { config, factoryFiles: checked({ [H1]: entry('missing') }, { checkedAt: new Date(Date.now() - 5 * 3600_000).toISOString() }) },
    public: { config, publicRepos: ['o/r'], factoryFiles: missing },
    github: { config: { ...config, machine: 'github' }, factoryFiles: missing },
    noCommand: { factoryFiles: missing },
  };
  for (const [name, options] of Object.entries(cases)) {
    await withPanel(options, async ({ page, url }) => {
      await page.goto(url);
      await settled(page);
      assert.equal(await alert(page).isHidden(), true, name);
    });
  }
});

test("l'avertissement suit le projet ouvert et disparaît à la déconnexion", async () => {
  await withPanel({ repos: ['o/r', 'o/atlas'], config, factoryFiles: checked({ [H1]: entry('missing'), [H2]: entry('online') }) }, async ({ page, url }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(url);
    await alert(page).getByText(ABSENT).waitFor({ timeout: 15000 });
    await page.locator('#projects .project-item', { hasText: 'atlas' }).click();
    await alert(page).waitFor({ state: 'hidden', timeout: 15000 });
    await settled(page);
    assert.equal(await alert(page).isHidden(), true);
    await page.locator('#projects .project-item', { hasText: /^r\b/ }).first().click();
    await alert(page).getByText(ABSENT).waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: 'Se déconnecter' }).first().click();
    await page.locator('#login').waitFor({ timeout: 15000 });
    assert.equal((await alert(page).textContent()).trim(), '');
  });
});

test("l'avertissement disparaît dès que le projet est réglé sur les machines GitHub", async () => {
  await withPanel({ config, factoryFiles: checked({ [H1]: entry('missing') }) }, async ({ page, url }) => {
    await page.goto(url);
    await alert(page).getByText(ABSENT).waitFor({ timeout: 15000 });
    await settled(page);
    await page.getByText('Avancé', { exact: true }).click();
    await page.locator('#machine-project-github').check();
    assert.equal(await alert(page).isVisible(), true, 'not saved yet');
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await alert(page).waitFor({ state: 'hidden', timeout: 15000 });
  });
});
