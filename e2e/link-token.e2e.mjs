// Issue #736, ADR 0055: the phone link (QR code, « Copier le lien ») carries no token, only the phone mark; the phone
// creates its own 90-day token. An old link carrying a token is wiped from the address bar and refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const OLD_LINK = 'Ce lien n\'est plus accepté : connectez-vous avec un jeton.';
const QR_SENTENCE = 'Ce code ne contient aucun jeton. Sur votre téléphone, vous créerez un jeton réservé au téléphone.';
// Issue #737: plus the rights to read the chat server's key and write its secret (`github-pages` environment).
const RIGHTS = { contents: 'write', issues: 'write', pull_requests: 'write', actions: 'write', workflows: 'write', environments: 'write', secrets: 'write' };
const stored = (page) => page.evaluate(() => [localStorage.getItem('factory.token'), localStorage.getItem('factory.chatToken')]);
const createLink = async (page) => new URL(await page.getByRole('link', { name: /Créer le jeton sur GitHub/ }).getAttribute('href'));
const rights = (u) => Object.fromEntries([...u.searchParams].filter(([k]) => k !== 'name' && k !== 'expires_in'));
// Every request the page sends: its address and its authorization header, to show a link's token never leaves.
function apiCalls(page) {
  const calls = [];
  page.on('request', (r) => calls.push(`${r.url()} ${r.headers().authorization || ''}`));
  return calls;
}
const wiped = (page) => page.waitForFunction(() => location.hash === '');

test('« Copier le lien » donne l\'adresse du tableau de bord avec la marque du téléphone, sans aucun jeton', async () => {
  await withPanel({ readToken: true }, async ({ page, url, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url });
    await page.goto(url);
    await page.getByRole('button', { name: 'Sur mon téléphone' }).click();
    await page.getByText(QR_SENTENCE, { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Copier le lien' }).click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    const u = new URL(link);
    const home = new URL(url);
    assert.equal(u.hash, '#telephone');
    assert.equal(u.origin + u.pathname + u.search, home.origin + home.pathname + home.search);
    const fragment = link.slice(link.indexOf('#'));
    assert.ok(!fragment.includes('test'), link);
    for (const word of ['jeton', 'lecture', 'github_pat']) assert.ok(!link.includes(word), link);
  });
});

test('en ouvrant ce lien, mon téléphone me demande son propre jeton, valable 90 jours', async () => {
  await withPanel({ token: false }, async ({ page, url }) => {
    await page.goto('about:blank');
    await page.goto(`${url}#telephone`);
    await page.locator('#login').waitFor();
    await page.locator('#login-phone').waitFor();
    assert.match(await page.locator('#login-phone').textContent(), /téléphone/);
    await wiped(page);
    const u = await createLink(page);
    assert.equal(u.searchParams.get('expires_in'), '90');
    assert.match(u.searchParams.get('name'), /téléphone/);
    assert.deepEqual(rights(u), RIGHTS);
    await page.reload();
    await page.locator('#login-phone').waitFor();
    assert.equal((await createLink(page)).searchParams.get('expires_in'), '90', 'the phone is remembered');
  });
});

test('sans ce lien, l\'ordinateur garde sa connexion d\'un an', async () => {
  await withPanel({ token: false }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#login').waitFor();
    const u = await createLink(page);
    assert.equal(u.searchParams.get('expires_in'), '365');
    assert.equal(u.searchParams.get('name'), 'factory panneau');
    assert.deepEqual(rights(u), RIGHTS);
    assert.equal(await page.locator('#login-phone').isVisible(), false);
  });
});

test('un ancien lien ne connecte plus : le jeton disparaît de la barre d\'adresse et je dois me connecter', async () => {
  await withPanel({ token: false }, async ({ page, url }) => {
    const calls = apiCalls(page);
    await page.goto(`${url}#jeton=autre&lecture=autrelecture`);
    await page.locator('#login-error').getByText(OLD_LINK, { exact: true }).waitFor();
    await wiped(page);
    assert.deepEqual(await stored(page), [null, null]);
    assert.deepEqual(calls.filter((c) => c.includes('autre')), []);
  });
});

test('déjà connecté, un ancien lien me laisse connecté avec mon jeton et me le dit', async () => {
  await withPanel({ readToken: true }, async ({ page, url }) => {
    const calls = apiCalls(page);
    await page.goto(`${url}#jeton=autre&lecture=autrelecture`);
    await page.locator('#project-view').waitFor();
    await page.locator('#toast').getByText(OLD_LINK, { exact: true }).waitFor();
    await wiped(page);
    assert.deepEqual(await stored(page), ['test', 'github_pat_lecture']);
    assert.equal(await page.getByRole('dialog', { name: 'Changer de compte GitHub ?' }).count(), 0);
    assert.deepEqual(calls.filter((c) => c.includes('autre')), []);
  });
});

test('après « Se déconnecter », mon téléphone propose toujours un jeton de 90 jours', async () => {
  await withPanel({ viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await page.goto('about:blank');
    await page.goto(`${url}#telephone`);
    await page.locator('#project-view').waitFor();
    await page.getByRole('button', { name: 'Se déconnecter' }).click();
    await page.locator('#login').waitFor();
    assert.equal((await createLink(page)).searchParams.get('expires_in'), '90');
    await page.locator('#login-phone').waitFor();
  });
});

test('un ancien lien ouvert dans l\'onglet où le panneau est déjà ouvert est effacé et refusé aussi', async () => {
  await withPanel({ readToken: true }, async ({ page, url }) => {
    const calls = apiCalls(page);
    await page.goto(url);
    await page.locator('#project-view').waitFor();
    await page.goto(`${url}#jeton=autre`);
    await page.locator('#toast').getByText(OLD_LINK, { exact: true }).waitFor();
    await wiped(page);
    assert.ok(!page.url().includes('autre'), page.url());
    assert.deepEqual(await stored(page), ['test', 'github_pat_lecture']);
    assert.deepEqual(calls.filter((c) => c.includes('autre')), []);
  });
});

test('le lien du téléphone ouvert dans un onglet déjà sur la page de connexion propose le jeton de 90 jours', async () => {
  await withPanel({ token: false }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#login').waitFor();
    await page.goto(`${url}#telephone`);
    await page.locator('#login-phone').waitFor();
    await wiped(page);
    assert.equal((await createLink(page)).searchParams.get('expires_in'), '90');
  });
});

test('un jeton dans la requête de l\'adresse est effacé et refusé, les autres réglages de l\'adresse restent', async () => {
  await withPanel({ token: false }, async ({ page, url }) => {
    const calls = apiCalls(page);
    const address = `${url}?largeur&Jeton=autre`;
    await page.goto(address);
    await page.locator('#login-error').getByText(OLD_LINK, { exact: true }).waitFor();
    await page.waitForFunction(() => !location.href.includes('autre'));
    assert.match(new URL(page.url()).search, /largeur/);
    assert.deepEqual(await stored(page), [null, null]);
    assert.deepEqual(calls.filter((c) => c.includes('autre') && !c.startsWith(`${address} `)), [], 'only the page itself was asked with that address');
  });
});

test('même si le panneau ne se charge pas, un ancien lien quitte la barre d\'adresse', async () => {
  await withPanel({ token: false }, async ({ page, url }) => {
    await page.route('**/app.mjs*', (route) => route.abort());
    await page.goto(`${url}?largeur&jeton=autre#lecture=autrelecture`);
    await page.waitForFunction(() => !location.href.includes('autre'));
    assert.match(new URL(page.url()).search, /largeur/);
  });
});
