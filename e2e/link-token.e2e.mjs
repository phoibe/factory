// Security pass #732: a link carrying another token than the one this browser holds never replaces it silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const dialog = (page) => page.getByRole('dialog', { name: 'Changer de compte GitHub ?' });
const stored = (page) => page.evaluate(() => [localStorage.getItem('factory.token'), localStorage.getItem('factory.chatToken')]);

test('un lien avec un autre jeton me demande avant de remplacer le mien, et « Garder mon jeton » le garde', async () => {
  await withPanel({ readToken: true }, async ({ page, url }) => {
    await page.goto(`${url}#jeton=autre&lecture=autrelecture`);
    await dialog(page).waitFor();
    assert.equal(new URL(page.url()).hash, '', 'the link is wiped from the address bar');
    assert.deepEqual(await stored(page), ['test', 'github_pat_lecture']);
    await page.getByRole('button', { name: 'Garder mon jeton' }).click();
    await page.locator('#project-view').waitFor();
    assert.equal(await dialog(page).isVisible(), false);
    assert.deepEqual(await stored(page), ['test', 'github_pat_lecture']);
  });
});

test('« Utiliser le jeton du lien » change de compte', async () => {
  await withPanel({ readToken: true }, async ({ page, url }) => {
    await page.goto(`${url}#jeton=autre&lecture=autrelecture`);
    await dialog(page).waitFor();
    await page.getByRole('button', { name: 'Utiliser le jeton du lien' }).click();
    await page.waitForFunction(() => localStorage.getItem('factory.token') === 'autre');
    assert.deepEqual(await stored(page), ['autre', 'autrelecture']);
  });
});

test('un lien avec mon propre jeton ne demande rien', async () => {
  await withPanel({ readToken: true }, async ({ page, url }) => {
    await page.goto(`${url}#jeton=test&lecture=github_pat_lecture`);
    await page.locator('#project-view').waitFor();
    assert.equal(await dialog(page).isVisible(), false);
  });
});
