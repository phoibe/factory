// Journeys of issue #734: a private project installed on the dev server before its key runners existed shows
// « À sécuriser » in « Machine des tâches », with its install command and a button to copy it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';
import { repoKey } from '../panel/machine.mjs';

const [H1, H2] = [await repoKey(1), await repoKey(2)];
const SECURE = "À sécuriser : relancez la commande d'installation sur le serveur";
// Without a reading of the free space (#745) the line ends with « place libre inconnue ».
const ONLINE = 'Serveur de dev : en ligne, place libre inconnue.';
const PUBLIC = 'Projet public : ses tâches tournent toujours sur les machines GitHub, gratuites pour lui.';
const status = (projects) => ({ 'status.json': { key: 'ok', projects } });
const toSecure = { machine: 'dev-server', reason: 'online', toSecure: true };
const section = (page) => page.getByRole('group', { name: 'Machine des tâches', exact: true });
const open = async (page, url) => {
  await page.goto(url);
  await page.getByRole('tab', { name: 'Paramètres' }).click();
  await page.getByText('Avancé', { exact: true }).click();
  await section(page).waitFor();
};

test("sur un projet privé installé sur le serveur, « Machine des tâches » affiche « À sécuriser : relancez la commande d'installation sur le serveur », avec la commande du projet et un bouton pour la copier", async () => {
  await withPanel({ factoryFiles: status({ [H1]: toSecure }) }, async ({ page, url, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await open(page, url);
    await section(page).getByText(SECURE, { exact: true }).waitFor({ timeout: 15000 });
    const command = (await section(page).locator('pre').textContent()).trim();
    assert.ok(command.includes('dev-server.sh) o/r'), 'the command names the project');
    await section(page).getByRole('button', { name: /Copier la commande/ }).click();
    await page.waitForFunction((want) => navigator.clipboard.readText().then((t) => t === want), command, { timeout: 15000 });
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), command);
    assert.equal(await page.getByText(ONLINE).count(), 0);
    assert.equal(await page.getByText(SECURE, { exact: true }).count(), 1);
  });
});

test('sur un projet public, la section affiche toujours « Projet public : ses tâches tournent toujours sur les machines GitHub, gratuites pour lui. », sans avertissement', async () => {
  await withPanel({ publicRepos: ['o/r'], factoryFiles: status({ [H1]: toSecure }) }, async ({ page, url }) => {
    await open(page, url);
    await section(page).getByText(PUBLIC).waitFor({ timeout: 15000 });
    assert.equal(await page.getByText(SECURE).count(), 0);
  });
});

test("l'avertissement a disparu pour le projet fait et la ligne affiche « Serveur de dev : en ligne. » ; les autres projets privés pas encore faits gardent leur avertissement", async () => {
  await withPanel({ repos: ['o/r', 'o/pulsar'], factoryFiles: status({ [H1]: { machine: 'dev-server', reason: 'online' }, [H2]: toSecure }) }, async ({ page, url }) => {
    await open(page, url);
    await section(page).getByText(ONLINE).waitFor({ timeout: 15000 });
    assert.equal(await page.getByText(SECURE).count(), 0);
    await page.locator('#projects .project-item', { hasText: 'pulsar' }).click();
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await page.getByRole('region', { name: 'Ce projet : pulsar' }).waitFor({ timeout: 15000 });
    if (!(await section(page).isVisible())) await page.getByText('Avancé', { exact: true }).click();
    await section(page).getByText(SECURE, { exact: true }).waitFor({ timeout: 15000 });
    assert.ok((await section(page).locator('pre').textContent()).includes('dev-server.sh) o/pulsar'));
  });
});

test("un projet privé réglé sur « machines GitHub » n'affiche pas l'avertissement", async () => {
  await withPanel({ config: { machine: 'github' }, factoryFiles: status({ [H1]: toSecure }) }, async ({ page, url }) => {
    await open(page, url);
    await section(page).getByRole('radio').first().waitFor({ timeout: 15000 });
    assert.equal(await page.locator('#machine-project-github').isChecked(), true);
    assert.equal(await page.getByText(SECURE).count(), 0);
  });
});
