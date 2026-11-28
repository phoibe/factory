// Journeys of issue #642: the « Agent » tab back on the live chat (discussion en direct), with its real steps while
// waiting, the conversations of both paths in one list, and the slow path (a `factory:question` issue) as its fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const AGENT = '<!-- factory-agent -->';
const CONTINUE = 'Pour continuer, démarrez une nouvelle conversation : elle vous répondra en quelques secondes.';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const DAY = 24 * 3600_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();

const agent = (page) => page.getByRole('tab', { name: 'Agent', exact: true }).click();
const send = async (page, text) => {
  await page.locator('#chat-input').fill(text);
  await page.locator('#chat-send').click();
};
const answer = (page, text) => page.locator('#chat-messages .msg.agent', { hasText: text }).waitFor();
// Every text of the waiting line, and every sentence said to screen readers, in their order.
const record = (page) => page.addInitScript(() => {
  window.__steps = [];
  window.__said = [];
  window.__lines = 0;
  const look = () => {
    const lines = document.querySelectorAll('.thinking-meta');
    window.__lines = Math.max(window.__lines, lines.length);
    for (const n of lines) if (window.__steps.at(-1) !== n.textContent) window.__steps.push(n.textContent);
    const said = document.getElementById('chat-announce')?.textContent;
    if (said && window.__said.at(-1) !== said) window.__said.push(said);
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true });
});
const steps = (page) => page.evaluate(() => window.__steps);
const slowIssues = (writes) => writes.filter((w) => w.method === 'POST' && w.path === '/repos/o/r/issues' && (w.body?.labels || []).includes('factory:question'));
// The steps seen, without the time: each in its order, at its first appearance.
const order = (seen) => [...new Set(seen.map((t) => t.replace(/ \d+:\d\d · .*$/, '')))];

test('j\'envoie « Quels onglets a le tableau de bord ? » : la réponse commence à s\'écrire en quelques secondes, sans rester sur « Réfléchit… »', async () => {
  await withPanel({ chatServer: { answer: 'Le tableau de bord a trois onglets.' } }, async ({ page, url, writes, chatCalls }) => {
    await record(page);
    await page.goto(url);
    await agent(page);
    await send(page, 'Quels onglets a le tableau de bord ?');
    await page.locator('#chat-messages .msg.agent', { hasText: 'trois onglets' }).waitFor({ timeout: 5000 });
    assert.equal(chatCalls.length, 1);
    assert.deepEqual(slowIssues(writes), []);
    const seen = await steps(page);
    assert.equal(order(seen)[0], 'Je démarre…');
    assert.ok(!seen.some((t) => t.includes('Réfléchit')), seen.join(' | '));
  });
});

test('pendant l\'attente, une seule ligne change d\'étape, avec le temps écoulé et « d\'habitude, quelques secondes »', async () => {
  const chatServer = {
    answer: 'Voici les trois onglets.',
    saveDelay: 1500,
    steps: [
      [700, { type: 'status', text: 'Je récupère le projet…' }],
      [700, { type: 'status', text: 'Je lis la conversation…' }],
      [700, { type: 'status', text: 'Je cherche dans le projet…' }],
      [700, { type: 'status', text: 'Je lis le code…' }],
      [700, { type: 'delta', text: 'Voici' }],
    ],
  };
  await withPanel({ chatServer }, async ({ page, url }) => {
    await record(page);
    await page.goto(url);
    await agent(page);
    await send(page, 'Quels onglets a le tableau de bord ?');
    await page.locator('.thinking-meta', { hasText: 'J\'enregistre…' }).waitFor({ timeout: 10000 });
    await answer(page, 'Voici les trois onglets.');
    await page.locator('.thinking-meta').waitFor({ state: 'detached', timeout: 10000 });
    const seen = await steps(page);
    for (const t of seen) assert.match(t, /^.+… \d:\d\d · d'habitude, quelques secondes$/);
    assert.deepEqual(order(seen), ['Je démarre…', 'Je récupère le projet…', 'Je lis la conversation…', 'Je cherche dans le projet…', 'Je lis le code…', 'J\'écris la réponse…', 'J\'enregistre…']);
    assert.equal(await page.evaluate(() => window.__lines), 1);
    assert.equal(await page.locator('.thinking-meta').count(), 0);
    assert.ok((await page.evaluate(() => window.__said)).includes('Je lis le code…'));
  });
});

test('je joins une image et demande ce qu\'elle montre : la ligne passe par « J\'envoie vos images… » puis « Je regarde votre image… »', async () => {
  const chatServer = { answer: 'Un carré blanc.', steps: [[600, { type: 'status', text: 'Je regarde votre image…' }], [600, { type: 'reset' }]] };
  await withPanel({ chatServer, writeDelay: 1000 }, async ({ page, url }) => {
    await record(page);
    await page.goto(url);
    await agent(page);
    await page.locator('#chat-file').setInputFiles([{ name: 'capture.png', mimeType: 'image/png', buffer: PNG }]);
    await send(page, 'Que montre cette image ?');
    await answer(page, 'Un carré blanc.');
    const seen = order(await steps(page));
    const images = seen.indexOf('J\'envoie vos images…');
    assert.ok(images >= 0, seen.join(' | '));
    assert.ok(seen.indexOf('Je regarde votre image…') > images, seen.join(' | '));
  });
});

test('sur un navigateur où je n\'ai jamais créé le jeton de lecture, l\'onglet « Agent » affiche la carte pour le créer ; une fois créé, la discussion s\'affiche et répond en direct', async () => {
  await withPanel({ chatServer: { answer: 'Trois onglets.' }, readToken: false }, async ({ page, url, chatCalls }) => {
    await page.goto(url);
    await agent(page);
    await page.getByRole('heading', { name: 'Un jeton de lecture pour discuter' }).waitFor();
    await page.getByLabel('Jeton de lecture', { exact: true }).fill('github_pat_lecture');
    await page.getByRole('button', { name: 'Valider le jeton' }).click();
    await page.locator('#chat-input').waitFor();
    await send(page, 'Quels onglets a le tableau de bord ?');
    await answer(page, 'Trois onglets.');
    assert.equal(chatCalls[0].token, 'Bearer github_pat_lecture');
  });
});

test('la liste montre mes conversations des trois dernières semaines et celles du début novembre, mélangées par date ; une ancienne se relit et sa carte « Créer cette demande » reste cliquable', async () => {
  const card = `${AGENT}\nOn peut l'ajouter.\n\n<creer-issue type="feature" titre="Exporter">\nExporter mes données.\n</creer-issue>`;
  const recent = issue(41, 'Exporter mes données ?', ['factory:question'], { body: 'Exporter mes données ?', comments: 1, created_at: ago(2 * DAY), updated_at: ago(2 * DAY) });
  const old = issue(42, 'Une vieille question', ['factory:question'], { body: 'Une vieille question', created_at: ago(30 * DAY), updated_at: ago(30 * DAY) });
  const comments = { 41: [{ id: 410, body: card, user: { login: 'o' }, author_association: 'OWNER', created_at: ago(2 * DAY), html_url: 'https://github.com/o/r/issues/41#c1' }] };
  await withPanel({ chatServer: { answer: 'Bonjour.' }, issues: [recent, old, issue(5, 'Une carte du tableau', ['factory:queued'])], comments }, async ({ page, url, writes, chatBranch }) => {
    const at = ago(24 * DAY);
    chatBranch.index = [{ id: 'nov', title: 'Début novembre', updated: at, state: 'open' }];
    chatBranch.chats.nov = { id: 'nov', title: 'Début novembre', state: 'open', created: at, updated: at, messages: [{ who: 'me', text: 'Début novembre', at }, { who: 'agent', text: 'Réponse en direct.', at }] };
    await page.goto(url);
    await agent(page);
    await page.locator('.conv', { hasText: 'Une vieille question' }).waitFor();
    assert.deepEqual(await page.locator('.conv .conv-title').allTextContents(), ['Exporter mes données ?', 'Début novembre', 'Une vieille question']);
    await page.locator('.conv', { hasText: 'Exporter mes données ?' }).click();
    await answer(page, 'On peut l\'ajouter.');
    await page.getByRole('button', { name: 'Créer cette demande' }).click();
    await page.locator('.proposal-done.created').waitFor();
    assert.ok(writes.some((w) => w.method === 'POST' && w.path === '/repos/o/r/issues' && w.body.title === 'Exporter'));
  });
});

test('dans une conversation passée par le chemin lent, l\'écran me propose de démarrer une nouvelle conversation pour continuer ; celle-ci répond en direct', async () => {
  const slow = issue(41, 'Une ancienne question', ['factory:question'], { body: 'Une ancienne question', comments: 1, updated_at: ago(DAY) });
  const comments = { 41: [{ id: 410, body: `${AGENT}\nUne ancienne réponse.`, user: { login: 'o' }, author_association: 'OWNER', created_at: ago(DAY), html_url: 'https://github.com/o/r/issues/41#c1' }] };
  await withPanel({ chatServer: { answer: 'Une réponse en direct.' }, issues: [slow], comments }, async ({ page, url, chatCalls }) => {
    await page.goto(url);
    await agent(page);
    await page.locator('.conv', { hasText: 'Une ancienne question' }).click();
    await answer(page, 'Une ancienne réponse.');
    await page.locator('#chat-messages .notice', { hasText: CONTINUE }).waitFor();
    assert.equal(await page.locator('#chat-form').isVisible(), false);
    assert.equal(await page.locator('#chat-feature').isVisible(), false);
    assert.equal(await page.locator('#chat-bug').isVisible(), false);
    assert.equal(await page.locator('#chat-close').isVisible(), true);
    await page.locator('#chat-messages').getByRole('button', { name: 'Nouvelle conversation' }).click();
    await send(page, 'Et maintenant ?');
    await answer(page, 'Une réponse en direct.');
    assert.equal(chatCalls.length, 1);
  });
});

// ---- The slow path as the live chat's fallback ---------------------------------------------------------------
const FALLBACK = 'La discussion en direct ne répond pas : réponse plus lente, environ 1 à 2 min';
const reply = (n, text) => ({ id: n * 10, body: `${AGENT}\n${text}`, user: { login: 'o' }, author_association: 'OWNER', created_at: new Date().toISOString(), html_url: `https://github.com/o/r/issues/${n}#c1` });

test('quand le serveur de discussion est coupé, un message envoyé affiche « La discussion en direct ne répond pas : réponse plus lente, environ 1 à 2 min », puis l\'attente du chemin lent, et la réponse finit par arriver sans toucher « Renvoyer »', async () => {
  const comments = {};
  const issues = [];
  await withPanel({ chatServer: { answer: 'Bonjour.', down: true }, issues, comments }, async ({ page, url, writes, chatCalls }) => {
    await page.goto(url);
    await agent(page);
    await send(page, 'Quels onglets a le tableau de bord ?');
    await page.locator('#chat-messages .notice', { hasText: FALLBACK }).waitFor();
    await page.locator('.thinking-meta', { hasText: /^Message envoyé, l'agent va démarrer… \d:\d\d · d'habitude, environ 1 à 2 min$/ }).waitFor();
    assert.equal(slowIssues(writes).length, 1);
    const made = slowIssues(writes)[0].body;
    assert.ok(made.body.startsWith('Quels onglets a le tableau de bord ?'), made.body);
    const slow = issues.find((i) => i.title === made.title);
    slow.labels.push({ name: 'factory:running' });
    await page.locator('.thinking-meta', { hasText: /^L'agent a démarré, il lit le projet… \d:\d\d · d'habitude, environ 1 à 2 min$/ }).waitFor({ timeout: 10000 });
    comments[slow.number] = [reply(slow.number, 'Trois onglets.')];
    slow.comments = 1;
    slow.labels = slow.labels.filter((l) => l.name !== 'factory:running');
    slow.updated_at = new Date().toISOString();
    await answer(page, 'Trois onglets.');
    assert.equal(await page.locator('#chat-messages .msg.unsent').count(), 0);
    assert.equal(chatCalls.length, 1);
  });
});

test('le serveur rallumé, le message suivant repart en direct', async () => {
  const chatServer = { answer: 'Réponse en direct.', down: true };
  await withPanel({ chatServer }, async ({ page, url, writes, chatCalls }) => {
    await page.goto(url);
    await agent(page);
    await send(page, 'Quels onglets a le tableau de bord ?');
    await page.locator('#chat-messages .notice', { hasText: FALLBACK }).waitFor();
    await page.locator('.thinking-meta', { hasText: 'Message envoyé, l\'agent va démarrer…' }).waitFor();
    chatServer.down = false;
    await page.locator('#chat-new').click();
    await send(page, 'Et les réglages ?');
    await answer(page, 'Réponse en direct.');
    assert.equal(chatCalls.length, 2);
    assert.equal(slowIssues(writes).length, 1);
  });
});

test('secours au milieu d\'une conversation en direct : mon message part dans une nouvelle conversation au même titre, qui donne à l\'agent l\'échange qui précède', async () => {
  const chatServer = { answer: 'Première réponse en direct.' };
  await withPanel({ chatServer }, async ({ page, url, writes }) => {
    await page.goto(url);
    await agent(page);
    await send(page, 'Comment exporter mes données ?');
    await answer(page, 'Première réponse en direct.');
    const title = await page.locator('#chat-title').textContent();
    chatServer.down = true;
    await send(page, 'Et en PDF ?');
    await page.locator('#chat-messages .notice', { hasText: FALLBACK }).waitFor();
    await page.locator('.thinking-meta', { hasText: 'Message envoyé, l\'agent va démarrer…' }).waitFor();
    const made = slowIssues(writes)[0]?.body;
    assert.ok(made);
    assert.equal(made.title, title);
    assert.ok(made.body.startsWith('Et en PDF ?'));
    assert.ok(made.body.includes('<!-- factory-context -->'));
    assert.ok(made.body.includes('Première réponse en direct.'));
    await page.locator('#chat-messages .msg.me', { hasText: 'Et en PDF ?' }).waitFor();
    assert.deepEqual(await page.locator('#chat-messages .msg.me .bubble').allTextContents(), ['Et en PDF ?']);
    assert.equal(await page.locator('#chat-title').textContent(), title);
  });
});
