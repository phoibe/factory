// Issue #992: the chat server is down and the owner opens another project before the panel notices. The message still
// leaves by the slow path, once, in the project it was written in; a failure there is said; a sign-out stops it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const DESK = { width: 1280, height: 800 };
const repos = ['o/r', 'o/alpha'];
const agent = (page) => page.getByRole('tab', { name: 'Agent', exact: true }).click();
const pick = async (page, name) => {
  await page.locator('#projects .project-item', { hasText: name }).click();
  await page.waitForFunction((n) => document.getElementById('project-name').textContent === n, name);
};
const send = async (page, text) => {
  await page.locator('#chat-input').fill(text);
  await page.locator('#chat-send').click();
};
const created = (writes) => writes.filter((w) => w.method === 'POST' && /^\/repos\/[^/]+\/[^/]+\/issues$/.test(w.path));
const until = async (what, ok) => {
  for (const end = Date.now() + 15000; !ok();) {
    assert.ok(Date.now() < end, `never happened: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};
const open = async (page, url) => {
  await page.addInitScript(() => { if (!localStorage.getItem('factory.project')) localStorage.setItem('factory.project', 'o/r'); });
  await page.goto(url);
  await agent(page);
  await page.locator('#chat-input').waitFor();
};
// The chat server stays silent until `fail()`, then the connection drops.
const silence = async (page) => {
  let fail, asked = 0;
  const failed = new Promise((r) => { fail = r; });
  await page.route('http://localhost:7777/**/chat', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    asked++;
    await failed;
    return route.abort('connectionrefused');
  });
  return { fail, asked: () => asked };
};
// GitHub was asked whether it answers (the panel's last question before the slow path), and time was left to write.
const settled = async (page, act) => {
  const asked = page.waitForResponse((r) => r.url().endsWith('/rate_limit'));
  await act();
  await asked;
  await page.waitForTimeout(500);
};

test('serveur de discussion en panne et changement de projet : mon message part une seule fois, dans son projet, avec son image et l\'échange qui précède ; l\'autre projet reste intact', async () => {
  await withPanel({ repos, chatServer: { answer: 'Première réponse en direct.' }, viewport: DESK }, async ({ page, url, writes }) => {
    await open(page, url);
    await send(page, 'Comment exporter mes données ?');
    await page.locator('#chat-messages .msg.agent', { hasText: 'Première réponse en direct.' }).waitFor();
    await page.locator('.thinking-meta').waitFor({ state: 'detached' });
    const title = await page.locator('#chat-title').textContent();
    const server = await silence(page);
    await page.locator('#chat-file').setInputFiles([{ name: 'capture.png', mimeType: 'image/png', buffer: PNG }]);
    await send(page, 'Et en PDF ?');
    await until('the chat server is asked', () => server.asked() === 1);
    await pick(page, 'alpha');
    await agent(page);
    await page.locator('#chat-input').fill('Un brouillon pour alpha');
    const before = await page.locator('#chat-messages').innerHTML();
    server.fail();
    await until('the message leaves', () => created(writes).length > 0);
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#chat-input').inputValue(), 'Un brouillon pour alpha');
    assert.equal(await page.locator('#chat-messages').innerHTML(), before);
    assert.equal(await page.locator('#chat-send').isDisabled(), false);
    await pick(page, 'r');
    await agent(page);
    await page.locator('.conv', { hasText: title }).nth(1).waitFor(); // the live one, and the slow one
    assert.equal(created(writes).length, 1);
    const { path, body } = created(writes)[0];
    assert.equal(path, '/repos/o/r/issues');
    assert.equal(body.title, title);
    assert.ok(body.body.startsWith('Et en PDF ?'), body.body);
    const image = writes.find((w) => w.method === 'PUT' && w.body?.branch === 'factory-attachments');
    assert.ok(image.path.startsWith('/repos/o/r/contents/'));
    assert.ok(body.body.includes(image.path.replace('/repos/o/r/contents/', '')), body.body);
    assert.ok(body.body.includes('Première réponse en direct.'), body.body);
  });
});

test('revenu sur le projet avant que la panne soit constatée, mon message ne part qu\'une fois et sa conversation apparaît dans la liste', async () => {
  await withPanel({ repos, chatServer: { answer: 'Bonjour.' }, viewport: DESK }, async ({ page, url, writes }) => {
    await open(page, url);
    const server = await silence(page);
    await send(page, 'Quels onglets a le tableau de bord ?');
    await until('the chat server is asked', () => server.asked() === 1);
    await pick(page, 'alpha');
    await pick(page, 'r');
    await agent(page);
    await settled(page, () => server.fail());
    await page.locator('.conv', { hasText: 'Quels onglets a le tableau de bord ?' }).waitFor();
    assert.deepEqual(created(writes).map((w) => w.path), ['/repos/o/r/issues']);
  });
});

test('si le chemin lent échoue aussi pendant que je suis sur un autre projet, un petit message dit dans quel projet mon message n\'est pas parti', async () => {
  await withPanel({ repos, chatServer: { answer: 'Bonjour.' }, offline: new Set(['/repos/o/r/issues']), viewport: DESK }, async ({ page, url }) => {
    await open(page, url);
    const server = await silence(page);
    await send(page, 'Mon message');
    await until('the chat server is asked', () => server.asked() === 1);
    await pick(page, 'alpha');
    server.fail();
    await page.locator('#toast.show', { hasText: '« r »' }).waitFor();
  });
});

test('parti du projet alors que le chemin lent était déjà en route, son échec est annoncé aussi', async () => {
  await withPanel({ repos, chatServer: { answer: 'Bonjour.', down: true }, offline: new Set(['/repos/o/r/issues']), writeDelay: 2000, viewport: DESK }, async ({ page, url, writes }) => {
    await open(page, url);
    await send(page, 'Mon message');
    await until('the slow path is tried', () => created(writes).length === 1);
    await pick(page, 'alpha');
    await page.locator('#toast.show', { hasText: '« r »' }).waitFor();
  });
});

for (const [which, token] of [['un autre', 'github_pat_neuf'], ['le même', 'test']]) test(`déconnecté entre-temps puis reconnecté avec ${which} jeton, rien ne part et rien n'est annoncé`, async () => {
  await withPanel({ repos, chatServer: { answer: 'Bonjour.' }, viewport: DESK }, async ({ page, url, writes }) => {
    await open(page, url);
    const server = await silence(page);
    await send(page, 'Mon message');
    await until('the chat server is asked', () => server.asked() === 1);
    await pick(page, 'alpha');
    await page.evaluate(() => document.getElementById('logout').click());
    await page.getByRole('heading', { name: 'Connectez le panneau à GitHub' }).waitFor();
    await page.locator('#token').fill(token);
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await page.getByRole('tab', { name: 'Suivi', exact: true }).waitFor();
    await settled(page, () => server.fail());
    assert.deepEqual(created(writes), []);
    assert.equal(await page.locator('#toast.show').count(), 0);
  });
});
