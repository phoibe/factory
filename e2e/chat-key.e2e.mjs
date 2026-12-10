// Journeys of issue #737: the chat server's address is secret. The panel builds it from the template published in
// chat-server.json and the key it reads (or draws and stores) in the `github-pages` environment of the factory, with
// the owner's token. Until an address answers, messages leave by the slow path with the usual line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const FALLBACK = 'La discussion en direct ne répond pas : réponse plus lente, environ 1 à 2 min';
const AB = 'ab'.repeat(16);
const ENV = '/repos/phoibe/factory/environments/github-pages';
const DISPATCH = '/repos/phoibe/factory/actions/workflows/pages.yml/dispatches';

const agent = (page) => page.getByRole('tab', { name: 'Agent', exact: true }).click();
const send = async (page, text) => {
  await page.locator('#chat-input').fill(text);
  await page.locator('#chat-send').click();
};
const slowIssues = (writes) => writes.filter((w) => w.method === 'POST' && w.path === '/repos/o/r/issues' && (w.body?.labels || []).includes('factory:question'));
const created = (writes) => writes.filter((w) => w.method === 'POST' && w.path === `${ENV}/variables`);
const secrets = (writes) => writes.filter((w) => w.method === 'PUT' && w.path === `${ENV}/secrets/FACTORY_CHAT_KEY`);
const dispatches = (writes) => writes.filter((w) => w.method === 'POST' && w.path === DISPATCH);
// Waits for a condition on what the fakes recorded, failing with `what` after a generous limit.
async function until(page, check, what, limit = 30_000) {
  const end = Date.now() + limit;
  while (!check()) {
    if (Date.now() > end) assert.fail(`toujours pas : ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('l\'onglet Agent parle au serveur de discussion par son adresse secrète', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' } }, async ({ page, url, chatCalls }) => {
    const files = [];
    page.on('response', async (res) => { if (res.url().endsWith('chat-server.json')) files.push(await res.json().catch(() => null)); });
    await page.goto(url);
    await agent(page);
    await send(page, 'Bonjour');
    await page.locator('#chat-messages .msg.agent', { hasText: 'Bien reçu.' }).waitFor();
    assert.ok(chatCalls[0].url.includes(`/${AB}/chat`), chatCalls[0].url);
    assert.ok(files.length > 0);
    for (const f of files) assert.ok(f && !('url' in f), JSON.stringify(f));
  });
});

test('premier appareil : l\'adresse est tirée au hasard, rangée chez GitHub et la mise en ligne relancée', async () => {
  const chatKey = { value: null, deployed: null };
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey }, async ({ page, url, writes, chatCalls }) => {
    await page.clock.install();
    await page.goto(url);
    await agent(page);
    await until(page, () => dispatches(writes).length === 1, 'la mise en ligne relancée');
    const drawn = created(writes)[0]?.body?.value;
    assert.match(drawn, /^[0-9a-f]{32}$/);
    assert.equal(secrets(writes).length, 1);
    assert.equal(Buffer.from(secrets(writes)[0].body.encrypted_value, 'base64').length, 80);
    assert.deepEqual(dispatches(writes)[0].body, { ref: 'main' });
    // The deploy is still running: the message leaves by the slow path.
    await send(page, 'Première question');
    await page.locator('#chat-messages .notice', { hasText: FALLBACK }).waitFor();
    await until(page, () => slowIssues(writes).length === 1, 'la conversation lente créée');
    assert.equal(chatCalls.length, 0);
    // The deploy is done: chat-server.json gives the template, read again within a minute.
    chatKey.deployed = drawn;
    await page.clock.runFor(61_000);
    await page.locator('#chat-new').click();
    await send(page, 'Deuxième question');
    await until(page, () => chatCalls.length === 1, 'le message envoyé au serveur de discussion');
    assert.ok(chatCalls[0].url.includes(`/${drawn}/chat`), chatCalls[0].url);
    await page.locator('#chat-messages .msg.agent', { hasText: 'Bien reçu.' }).waitFor();
  });
});

test('deux appareils en même temps : une seule adresse est gardée', async () => {
  const CD = 'cd'.repeat(16);
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { value: null, deployed: CD, conflict: CD } }, async ({ page, url, writes, chatCalls }) => {
    await page.goto(url);
    await agent(page);
    await send(page, 'Bonjour');
    await page.locator('#chat-messages .msg.agent', { hasText: 'Bien reçu.' }).waitFor();
    assert.equal(created(writes).length, 1);
    assert.equal(secrets(writes).length, 0);
    assert.equal(dispatches(writes).length, 0);
    assert.ok(chatCalls.every((c) => c.url.includes(`/${CD}/`)), JSON.stringify(chatCalls.map((c) => c.url)));
  });
});

test('l\'adresse effacée à la main : un nouveau tirage et une nouvelle mise en ligne', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { value: null, deployed: 'ef'.repeat(16) } }, async ({ page, url, writes }) => {
    await page.goto(url);
    await agent(page);
    await until(page, () => dispatches(writes).length === 1, 'la mise en ligne relancée');
    assert.equal(created(writes).length, 1);
    assert.match(created(writes)[0].body.value, /^[0-9a-f]{32}$/);
    assert.notEqual(created(writes)[0].body.value, 'ef'.repeat(16));
    assert.equal(secrets(writes).length, 1);
  });
});

test('GitHub indisponible : pas de carte, le message part par le chemin lent', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { down: true } }, async ({ page, url, writes, chatCalls }) => {
    await page.goto(url);
    await agent(page);
    await send(page, 'Bonjour');
    await page.locator('#chat-messages .notice', { hasText: FALLBACK }).waitFor();
    await until(page, () => slowIssues(writes).length === 1, 'la conversation lente créée');
    assert.equal(await page.locator('#chat-key-card').isHidden(), true);
    assert.equal(chatCalls.length, 0);
  });
});

test('adresse pas encore en ligne : le message part par le chemin lent avec la ligne habituelle', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { deployed: 'ef'.repeat(16) } }, async ({ page, url, writes }) => {
    await page.goto(url);
    await agent(page);
    await send(page, 'Bonjour');
    await page.locator('#chat-messages .notice', { hasText: FALLBACK }).waitFor();
    await until(page, () => slowIssues(writes).length === 1, 'la conversation lente créée');
    assert.equal(await page.locator('#chat-messages .msg.unsent').count(), 0, 'jamais « Non envoyé »');
  });
});

test('se déconnecter oublie l\'adresse secrète', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' } }, async ({ page, url, writes, chatCalls }) => {
    await page.goto(url);
    await agent(page);
    await send(page, 'Bonjour');
    await page.locator('#chat-messages .msg.agent', { hasText: 'Bien reçu.' }).waitFor();
    assert.equal(chatCalls.length, 1);
    await page.getByRole('button', { name: 'Se déconnecter' }).click();
    await page.locator('#login').waitFor();
    await page.locator('#token').fill('github_pat_autre');
    await page.locator('#login-form button[type="submit"]').click();
    await agent(page);
    await send(page, 'Encore là ?');
    await page.locator('#chat-messages .notice', { hasText: FALLBACK }).waitFor();
    await until(page, () => slowIssues(writes).length === 1, 'la conversation lente créée');
    assert.equal(chatCalls.length, 1, 'aucun appel à l\'ancienne adresse');
    assert.equal(await page.locator('#chat-key-card').isHidden(), true);
  });
});

test('se déconnecter pendant la première lecture de l\'adresse n\'envoie pas le message de la session fermée', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, slowReads: [[/environments\/github-pages\/variables\/FACTORY_CHAT_KEY/, 4000]] }, async ({ page, url, chatCalls }) => {
    const posted = [];
    page.on('request', (req) => { if (req.method() === 'POST' && new URL(req.url()).pathname === '/repos/o/r/issues') posted.push(req.postDataJSON()); });
    await page.goto(url);
    const keyRead = page.waitForResponse((res) => res.url().includes('/environments/github-pages/variables/FACTORY_CHAT_KEY'), { timeout: 60_000 });
    await agent(page);
    await send(page, 'Message de la session fermée');
    await page.getByRole('button', { name: 'Se déconnecter' }).click();
    await page.locator('#login').waitFor();
    await keyRead;
    // Whatever the send would do next happens right after the read: a POST of the issue, never awaited for long.
    await page.waitForRequest((req) => req.method() === 'POST' && new URL(req.url()).pathname === '/repos/o/r/issues', { timeout: 3000 }).catch(() => null);
    assert.deepEqual(posted, [], 'aucune conversation lente créée après la déconnexion');
    assert.equal(chatCalls.length, 0);
  });
});
