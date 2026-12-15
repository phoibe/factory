// Review #813: what a sign-out leaves behind in the page. A shared browser must keep neither the full token in the login
// field, nor a read token whose check was still running, nor the message being typed on « Agent ».
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const agent = (page) => page.getByRole('tab', { name: 'Agent', exact: true }).click();
const logout = async (page) => {
  await page.evaluate(() => document.getElementById('logout').click());
  await page.getByRole('heading', { name: 'Connectez le panneau à GitHub' }).waitFor();
};

test('après « Se déconnecter », le champ du jeton de la page de connexion est vide', async () => {
  await withPanel({ token: false }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#token').fill('test');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await page.getByRole('tab', { name: 'Suivi', exact: true }).waitFor();
    await logout(page);
    assert.equal(await page.locator('#token').inputValue(), '');
  });
});

test('un jeton de lecture encore en vérification au moment de « Se déconnecter » n\'est pas enregistré', async () => {
  const slowReads = [];
  await withPanel({ chatServer: { answer: 'Bonjour.' }, readToken: false, slowReads }, async ({ page, url }) => {
    await page.goto(url);
    await agent(page);
    await page.getByLabel('Jeton de lecture', { exact: true }).fill('github_pat_lecture');
    slowReads.push([/\/user$/, 1500]);
    await page.getByRole('button', { name: 'Valider le jeton' }).click();
    await page.locator('#read-token-form[aria-busy="true"]').waitFor();
    await logout(page);
    await page.waitForFunction(() => !document.querySelector('#read-token-form[aria-busy="true"]'), null, { timeout: 15_000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('factory.chatToken')), null);
  });
});

test('le message en cours d\'écriture sur « Agent » ne reste pas après « Se déconnecter »', async () => {
  await withPanel({ chatServer: { answer: 'Bonjour.' } }, async ({ page, url }) => {
    await page.goto(url);
    await agent(page);
    await page.locator('#chat-input').fill('Un message privé');
    await logout(page);
    assert.equal(await page.locator('#chat-input').inputValue(), '');
  });
});

// Review #813: a box ticked while GitHub is saving was shown « Tout est enregistré » but never written.
test('un réglage changé pendant l\'enregistrement reste « non enregistré »', async () => {
  // Issue #842: the box is ticked once the file is being written, never while the panel still reads it back before the
  // write (a box ticked then is part of what is written). The slow read makes that moment last, as on a busy runner.
  const slowReads = [];
  await withPanel({ writeDelay: 1500, slowReads }, async ({ page, writes, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await page.locator('#stage-plan').click();
    slowReads.push([/\/contents\/factory\.config\.json/, 500]);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    const writing = () => writes.some((w) => w.method === 'PUT' && w.path.endsWith('/factory.config.json'));
    for (let i = 0; i < 100 && !writing(); i++) await page.waitForTimeout(50);
    assert.ok(writing(), 'the settings were never written');
    await page.locator('#stage-tdd').click();
    await page.getByText('Paramètres enregistrés', { exact: false }).waitFor({ timeout: 10_000 });
    await page.getByText('Modifications non enregistrées').waitFor({ timeout: 5000 });
  });
});
