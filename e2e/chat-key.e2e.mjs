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

test('environnement ouvert à toutes les branches : aucune adresse n\'est tirée, le message part par le chemin lent', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { value: null, open: true } }, async ({ page, url, writes, chatCalls }) => {
    const seen = [];
    page.on('request', (req) => { if (new URL(req.url()).pathname === ENV) seen.push(req.method()); });
    await page.goto(url);
    await agent(page);
    await send(page, 'Bonjour');
    await page.locator('#chat-messages .notice', { hasText: FALLBACK }).waitFor();
    await until(page, () => slowIssues(writes).length === 1, 'la conversation lente créée');
    assert.ok(seen.includes('GET'), "l'environnement est lu");
    assert.equal(created(writes).length, 0);
    assert.equal(secrets(writes).length, 0);
    assert.equal(dispatches(writes).length, 0);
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
    // The new account's own answer (it may not read the key), not the previous session's key: the card asks for a token.
    assert.equal(await page.locator('#chat-key-card').isVisible(), true);
    assert.equal(await page.locator('#chat-key-saved').isHidden(), true);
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

// ---- The card « Refaites votre jeton »: a token made before issue #737 cannot read the key --------------------------
const CARD_TITLE = 'Refaites votre jeton pour retrouver la discussion rapide';
const card = (page) => page.locator('#chat-key-card');
const paste = async (page, token) => {
  await page.locator('#chat-key-token').fill(token);
  await page.locator('#chat-key-save').click();
};

test('sans le nouveau droit, l\'onglet Agent affiche la carte « Refaites votre jeton » et un message reçoit sa réponse par le chemin lent, avec la ligne qui le dit', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { right: false } }, async ({ page, url, writes, chatCalls }) => {
    await page.goto(url);
    await agent(page);
    await card(page).getByRole('heading', { name: CARD_TITLE }).waitFor();
    assert.equal(await page.getByRole('region', { name: CARD_TITLE }).count(), 1, 'la carte porte son titre');
    assert.equal(await page.locator('#chat-input').isEnabled(), true);
    await send(page, 'Bonjour');
    await page.locator('#chat-messages .notice', { hasText: FALLBACK }).waitFor();
    await until(page, () => slowIssues(writes).length === 1, 'la conversation lente créée');
    assert.equal(chatCalls.length, 0);
    assert.equal(await page.locator('#chat-setup').isHidden(), true, 'pas de carte du jeton de lecture');
    // The card belongs to the Agent tab only.
    await page.getByRole('tab', { name: 'Suivi', exact: true }).click();
    await card(page).waitFor({ state: 'hidden' });
  });
});

test('le bouton de la carte ouvre GitHub avec un nom de jeton nouveau et le droit de plus déjà coché', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { right: false } }, async ({ page, url }) => {
    await page.goto(url);
    await agent(page);
    await card(page).waitFor();
    const link = page.locator('#chat-key-link');
    assert.equal(await link.getAttribute('target'), '_blank');
    assert.equal(await link.getAttribute('rel'), 'noopener');
    const href = new URL(await link.getAttribute('href'));
    assert.equal(href.origin + href.pathname, 'https://github.com/settings/personal-access-tokens/new');
    assert.notEqual(href.searchParams.get('name'), 'factory panneau');
    assert.equal(href.searchParams.get('environments'), 'write');
    assert.equal(href.searchParams.get('secrets'), 'write');
  });
});

// Issue #736: a phone has its own token, valid 90 days; the card's button makes it again the same way.
test('sur un téléphone, le bouton de la carte refait un jeton de téléphone valable 90 jours, avec le nouveau droit', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { right: false } }, async ({ page, url, context }) => {
    await context.addInitScript(() => localStorage.setItem('factory.phone', '1'));
    await page.goto(url);
    await agent(page);
    await card(page).waitFor();
    const href = new URL(await page.locator('#chat-key-link').getAttribute('href'));
    assert.equal(href.searchParams.get('expires_in'), '90');
    assert.match(href.searchParams.get('name'), /téléphone/);
    assert.equal(href.searchParams.get('environments'), 'write');
    assert.equal(href.searchParams.get('secrets'), 'write');
  });
});

test('une fois le nouveau jeton collé, la carte disparaît, la ligne propose de supprimer l\'ancien jeton et les réponses reviennent en quelques secondes', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { right: false } }, async ({ page, url, writes, chatCalls }) => {
    await page.goto(url);
    await agent(page);
    await card(page).waitFor();
    await send(page, 'Bonjour');
    await until(page, () => slowIssues(writes).length === 1, 'la conversation lente créée');
    await page.locator('#chat-items li').first().waitFor();
    const conversations = await page.locator('#chat-items li').count();
    const readToken = await page.evaluate(() => localStorage.getItem('factory.chatToken'));
    await page.locator('#chat-new').click();
    await page.locator('#chat-input').fill('Un brouillon pas encore envoyé');
    await paste(page, 'github_pat_neuf');
    await card(page).waitFor({ state: 'hidden' });
    const saved = page.locator('#chat-key-saved');
    await saved.waitFor();
    assert.equal(await saved.getAttribute('role'), 'status');
    assert.equal((await saved.textContent()).trim(), 'Nouveau jeton enregistré. Vous pouvez supprimer l\'ancien sur GitHub.');
    const old = saved.getByRole('link', { name: 'sur GitHub' });
    assert.equal(await old.getAttribute('href'), 'https://github.com/settings/personal-access-tokens');
    assert.equal(await old.getAttribute('target'), '_blank');
    assert.equal(await old.getAttribute('rel'), 'noopener');
    assert.equal(await page.evaluate(() => localStorage.getItem('factory.token')), 'github_pat_neuf');
    assert.equal(await page.evaluate(() => localStorage.getItem('factory.chatToken')), readToken);
    assert.equal(await page.locator('#chat-input').inputValue(), 'Un brouillon pas encore envoyé');
    assert.equal(await page.locator('#chat-items li').count(), conversations);
    assert.equal(await page.locator('#login').isHidden(), true, 'pas de déconnexion');
    await send(page, 'Et maintenant ?');
    await until(page, () => chatCalls.length === 1, 'le message envoyé au serveur de discussion');
    assert.ok(chatCalls[0].url.includes(`/${AB}/chat`), chatCalls[0].url);
    await page.locator('#chat-messages .msg.agent', { hasText: 'Bien reçu.' }).waitFor();
  });
});

// On a touch screen the keyboard is not reopened: the focus goes to the line that confirms the save, not to the page.
test('sur un écran tactile, une fois le nouveau jeton enregistré, la ligne qui le confirme reçoit le focus', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { right: false }, device: { hasTouch: true, isMobile: true, viewport: { width: 375, height: 740 } } }, async ({ page, url }) => {
    await page.goto(url);
    await agent(page);
    await card(page).waitFor();
    await paste(page, 'github_pat_neuf');
    const saved = page.locator('#chat-key-saved');
    await saved.waitFor();
    assert.equal(await saved.getAttribute('tabindex'), '-1');
    await page.waitForFunction(() => document.activeElement?.id === 'chat-key-saved');
  });
});

test('un jeton d\'un autre compte collé dans la carte est refusé avec le message prévu', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { right: false } }, async ({ page, url }) => {
    await page.goto(url);
    await agent(page);
    await card(page).waitFor();
    await paste(page, 'github_pat_autre');
    await page.locator('#chat-key-error', { hasText: 'autre compte' }).waitFor();
    assert.equal((await page.locator('#chat-key-error').textContent()).trim(), 'Ce jeton est celui d\'un autre compte GitHub : pour changer de compte, utilisez « Se déconnecter ».');
    assert.equal(await page.locator('#chat-key-token').getAttribute('aria-invalid'), 'true');
    assert.equal(await page.evaluate(() => localStorage.getItem('factory.token')), 'test');
    assert.equal(await card(page).isVisible(), true);
  });
});

test('un jeton collé sans le nouveau droit est refusé avec le message prévu', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { right: false } }, async ({ page, url }) => {
    await page.goto(url);
    await agent(page);
    await card(page).waitFor();
    await paste(page, 'github_pat_sansdroit');
    await page.locator('#chat-key-error', { hasText: 'droit' }).waitFor();
    assert.equal((await page.locator('#chat-key-error').textContent()).trim(), 'Ce jeton n\'a pas le droit de lire l\'adresse du serveur : recréez-le avec le bouton ci-dessus.');
    assert.equal(await page.evaluate(() => localStorage.getItem('factory.token')), 'test');
  });
});

test('une seule carte à la fois : la carte du jeton de lecture n\'apparaît qu\'une fois le nouveau jeton enregistré', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { right: false }, readToken: false }, async ({ page, url }) => {
    await page.goto(url);
    await agent(page);
    await card(page).waitFor();
    assert.equal(await page.locator('#chat-setup').isHidden(), true);
    await paste(page, 'github_pat_neuf');
    await page.locator('#chat-setup').waitFor();
    assert.equal(await card(page).isHidden(), true);
  });
});

test('l\'écran de connexion propose le bouton de création du jeton avec le nouveau droit', async () => {
  await withPanel({ token: false }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#login').waitFor();
    const href = new URL(await page.locator('#login a.button').getAttribute('href'));
    assert.equal(href.searchParams.get('environments'), 'write');
    assert.equal(href.searchParams.get('secrets'), 'write');
    assert.equal(href.searchParams.get('workflows'), 'write');
  });
});

test('un jeton que GitHub refuse est refusé avec le message prévu, après « Vérification… »', async () => {
  const slowReads = [];
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { right: false }, slowReads }, async ({ page, url }) => {
    await page.goto(url);
    await agent(page);
    await card(page).waitFor();
    slowReads.push([/\/user$/, 1500]);
    await paste(page, 'github_pat_inconnu');
    await page.locator('#chat-key-save', { hasText: 'Vérification…' }).waitFor();
    assert.equal(await page.locator('#chat-key-save').isDisabled(), true);
    // The check is shown as such: the button greyed, the field not editable until the answer.
    assert.equal(await page.locator('#chat-key-save').evaluate((b) => getComputedStyle(b).opacity), '0.6');
    assert.equal(await page.locator('#chat-key-token').evaluate((f) => f.readOnly), true);
    await page.locator('#chat-key-error', { hasText: 'refuse' }).waitFor();
    assert.equal(await page.locator('#chat-key-token').evaluate((f) => f.readOnly), false);
    assert.equal((await page.locator('#chat-key-error').textContent()).trim(), 'GitHub refuse ce jeton : copiez-le de nouveau depuis GitHub.');
    assert.equal((await page.locator('#chat-key-save').textContent()).trim(), 'Enregistrer');
    assert.equal(await page.evaluate(() => localStorage.getItem('factory.token')), 'test');
  });
});

test('GitHub indisponible pendant le contrôle du jeton collé : le message prévu, rien n\'est gardé', async () => {
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { right: false } }, async ({ page, url, chatKey }) => {
    await page.goto(url);
    await agent(page);
    await card(page).waitFor();
    chatKey.down = true;
    await paste(page, 'github_pat_neuf');
    await page.locator('#chat-key-error', { hasText: 'répond' }).waitFor();
    assert.equal((await page.locator('#chat-key-error').textContent()).trim(), 'GitHub ne répond pas, réessayez dans un instant.');
    assert.equal(await page.evaluate(() => localStorage.getItem('factory.token')), 'test');
  });
});

// Two tabs of the panel share the browser's storage: the new token saved in one must never be erased by the other,
// which still holds the old one, once the owner deletes the old token on GitHub (as the saved line invites).
const trigger = async (page) => { // a few GitHub reads at once: back to Suivi, then Agent
  await page.getByRole('tab', { name: 'Suivi', exact: true }).click();
  await agent(page);
};

test('un autre onglet ouvert reprend le nouveau jeton, et l\'ancien supprimé sur GitHub n\'efface rien', async () => {
  const revoked = [];
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, chatKey: { right: false }, revoked }, async ({ page, url, context }) => {
    await page.goto(url);
    const other = await context.newPage();
    await other.goto(url);
    await agent(other);
    await card(other).waitFor();
    await agent(page);
    await card(page).waitFor();
    const readToken = await page.evaluate(() => localStorage.getItem('factory.chatToken'));
    await paste(page, 'github_pat_neuf');
    await page.locator('#chat-key-saved').waitFor();
    // The other tab takes the new token: its card goes too.
    await card(other).waitFor({ state: 'hidden', timeout: 30_000 });
    revoked.push('test');
    await trigger(other);
    await trigger(page);
    await other.locator('#chat-new').waitFor();
    assert.equal(await other.locator('#login').isHidden(), true, 'l\'autre onglet reste connecté');
    assert.equal(await page.evaluate(() => localStorage.getItem('factory.token')), 'github_pat_neuf');
    assert.equal(await page.evaluate(() => localStorage.getItem('factory.chatToken')), readToken);
  });
});

test('un onglet dont le jeton expire n\'efface pas le jeton d\'un autre compte gardé depuis', async () => {
  const revoked = [];
  await withPanel({ chatServer: { answer: 'Bien reçu.' }, revoked }, async ({ page, url, context }) => {
    await page.goto(url);
    await agent(page);
    await page.locator('#chat-new').waitFor();
    const other = await context.newPage();
    await other.goto(url);
    await other.locator('#project-view').waitFor();
    // Another account signs in elsewhere: this tab never takes its token.
    await other.evaluate(() => localStorage.setItem('factory.token', 'github_pat_autre'));
    const readToken = await page.evaluate(() => localStorage.getItem('factory.chatToken'));
    revoked.push('test');
    await other.close();
    // Its next read of GitHub (the chat is read again every 30 s at most) gets the 401.
    await page.locator('#login').waitFor({ timeout: 60_000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('factory.token')), 'github_pat_autre');
    assert.equal(await page.evaluate(() => localStorage.getItem('factory.chatToken')), readToken);
  });
});
