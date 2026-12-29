// General review #990: defects of the panel found by reading, each seen failing here first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const ready = (page) => page.getByRole('tab', { name: 'Suivi', exact: true }).waitFor();
const AWAITING = [{ number: 11, title: 'Mode sombre', body: '', labels: [{ name: 'factory:awaiting-production' }], pull_request: { merged_at: new Date().toISOString() }, user: { login: 'o' }, author_association: 'OWNER', closed_at: new Date().toISOString() }];

test('sur un projet sensible, une modification livrée pendant la visite rejoint le bouton « Mise en production »', async () => {
  const awaiting = [];
  await withPanel({ config: { sensitive: true }, awaiting, issues: [issue(1, 'Exporter la liste', ['factory:feature', 'factory:building'])] }, async ({ page, url }) => {
    await page.goto(url);
    await ready(page);
    await page.locator('#release[aria-disabled="true"]').waitFor();
    await page.waitForTimeout(1500); // the count read when the project opened is over
    awaiting.push(...AWAITING);
    await page.locator('#release', { hasText: '(1)' }).waitFor({ timeout: 30_000 });
  });
});

test('une coupure pendant que la suite tourne ne fige pas sa ligne', async () => {
  const suite = { state: 'running', sha: 'abcdef1234567890', at: Date.now() };
  await withPanel({ suite }, async ({ page, url }) => {
    await page.clock.install();
    await page.goto(url);
    await page.locator('#suite-state', { hasText: 'en cours' }).waitFor();
    let cut = 0;
    await page.route('**/git/ref/factory/state-suite*', (route) => { cut += 1; return route.abort(); }, { times: 1 });
    Object.assign(suite, { state: 'pass' });
    for (let i = 0; i < 20 && !cut; i++) { await page.clock.runFor(10_000); await page.waitForTimeout(50); }
    assert.equal(cut, 1, 'the cut read');
    for (let i = 0; i < 20 && !/verte/.test(await page.locator('#suite-state').textContent()); i++) { await page.clock.runFor(10_000); await page.waitForTimeout(50); }
    assert.match(await page.locator('#suite-state').textContent(), /verte/);
  });
});

test('en ouvrant un autre projet, la ligne de la suite reste cachée jusqu\'à ce qu\'elle soit lue', async () => {
  await withPanel({ repos: ['o/r', 'o/lent'], suite: { state: 'pass', sha: 'abcdef1234567890', at: Date.now() }, slowReads: [[/repos\/o\/lent\/git\/ref\/factory\/state-suite/, 3000]] }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#suite-state', { hasText: 'verte' }).waitFor();
    await page.locator('#projects .project-item', { hasText: 'lent' }).click();
    await page.locator('#project-name', { hasText: 'lent' }).waitFor();
    assert.equal(await page.locator('#suite-line').isVisible(), false);
    await page.locator('#suite-line').waitFor({ timeout: 15_000 });
  });
});

test('un message aux lignes vides doublées, par le chemin lent, ne reste pas « envoi… »', async () => {
  const conv = issue(7, 'Le tri plante', ['factory:question'], { body: 'Le tri plante', comments: 0 });
  const comments = { 7: [] };
  await withPanel({ issues: [conv], comments }, async ({ page, url, writes }) => {
    await page.goto(url);
    await ready(page);
    await page.getByRole('tab', { name: /^Agent/ }).click();
    await page.locator('#chat-items').getByText('Le tri plante').click();
    const text = 'ligne 1\n\n\nligne 2';
    await page.locator('#chat-input').fill(text);
    await page.locator('#chat-send').click();
    for (let i = 0; i < 100 && !writes.some((w) => w.path.endsWith('/issues/7/comments')); i++) await page.waitForTimeout(50);
    comments[7].push({ id: 71, body: text, user: { login: 'o' }, author_association: 'OWNER', created_at: new Date().toISOString(), html_url: 'u71' });
    conv.comments = 1;
    await page.waitForFunction(() => document.getElementById('chat-messages').textContent.split('ligne 2').length === 2 && !/envoi…/.test(document.getElementById('chat-messages').textContent), null, { timeout: 20_000 });
  });
});

test('après « Se déconnecter », ni alerte, ni image jointe, ni message d\'échec ne restent dans la page', async () => {
  await withPanel({}, async ({ page, url }) => {
    await page.goto(url);
    await ready(page);
    await page.evaluate(() => { document.getElementById('runner-alert').append('projet-tres-prive'); document.getElementById('pile-said').append('projet-tres-prive passe en n° 2.'); });
    await page.getByRole('tab', { name: /^Agent/ }).click();
    await page.locator('#chat-file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
    const src = await page.locator('#chat-pending img').getAttribute('src');
    const readable = () => page.evaluate((u) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(true); i.onerror = () => ok(false); i.src = u; }), src);
    assert.equal(await readable(), true);
    await page.evaluate(() => document.getElementById('logout').click());
    await page.getByRole('heading', { name: 'Connectez le panneau à GitHub' }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.outerHTML.includes('projet-tres-prive')), false);
    assert.equal(await page.locator('#chat-pending img').count(), 0);
    assert.equal(await readable(), false, 'the image is still readable');
    // An action refused by GitHub once the owner has signed out says it here: never on the login page (#945).
    await page.evaluate(async () => (await import('./common.mjs')).toast('Échec'));
    assert.equal(await page.locator('#toast.show').count(), 0, 'a message without a session');
  });
});
