// Journeys of issue #944: a finished conversation says why it ended and is reopened with one click, on both paths;
// « Annuler » follows « Terminer »; nothing but « Terminer » and a request created ends a conversation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const AGENT = '<!-- factory-agent -->';
const first = { kind: 'feature', title: 'Exporter mes données', body: 'Il veut exporter.' };
const second = { kind: 'bug', title: 'Le bouton plante', body: 'Il plante.' };
const INDEX = '/repos/o/r/contents/index.json';
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const until = async (page, ok, what) => {
  for (let i = 0; i < 80 && !ok(); i++) await page.waitForTimeout(200);
  assert.ok(ok(), what);
};

const agent = async (page, url) => { await page.goto(url); await page.getByRole('tab', { name: 'Agent', exact: true }).click(); };
const send = async (page, text) => { await page.locator('#chat-input').fill(text); await page.locator('#chat-send').click(); };
const answered = (page) => page.waitForFunction(() => !document.getElementById('chat-send').disabled && document.querySelector('#chat-messages .msg.agent') && !document.getElementById('live-bubble'));
const said = (page, text) => page.locator('#chat-messages .notice').getByText(text, { exact: true }).waitFor();
const button = (page, name) => page.locator('#chat-tools').getByRole('button', { name, exact: true });
const undo = (page) => page.locator('#toast.show').getByRole('button', { name: 'Annuler', exact: true });
// The live conversations' states, as last saved.
const saved = (writes) => writes.filter((w) => w.path === INDEX).map((w) => JSON.parse(Buffer.from(w.body.content, 'base64').toString())).at(-1) || [];
const stateOf = (writes, id = 'c1') => saved(writes).find((c) => c.id === id);
// Finished conversations come after « Terminées » in the list.
const finished = (page, title) => page.locator('#chat-items .chat-sep ~ li .conv', { hasText: title });
const listed = (page, title) => page.locator('#chat-items .conv', { hasText: title });

const live = (over = {}, messages = []) => ({
  index: [{ id: 'old', title: 'Une ancienne question', updated: ago(86400_000), state: 'closed', ...over }],
  chat: { id: 'old', title: 'Une ancienne question', state: 'open', created: ago(86400_000), updated: ago(86400_000), messages: [{ who: 'me', text: 'Une ancienne question', at: ago(86400_000) }, { who: 'agent', text: 'Ma réponse.', at: ago(86400_000) }, ...messages] },
});
// A stored live conversation, already there when the tab opens.
const withStored = (stored, options, journey) => withPanel({ chatServer: { answer: 'Voici.' }, ...options }, async (ctx) => {
  ctx.chatBranch.index = stored.index;
  ctx.chatBranch.chats.old = stored.chat;
  await agent(ctx.page, ctx.url);
  // On a phone, the last open conversation is already on screen.
  if (!options.viewport) await listed(ctx.page, 'Une ancienne question').click();
  await journey(ctx);
});

// GitHub's side of a slow conversation: the fixture records the writes, this applies them.
function github(conv, comments, writes) {
  const mine = writes.filter((w) => w.path.startsWith(`/repos/o/r/issues/${conv.number}`));
  for (const w of mine.splice(github.done.get(conv) || 0)) {
    github.done.set(conv, (github.done.get(conv) || 0) + 1);
    if (w.method === 'POST') { comments.push({ id: 900 + comments.length, body: w.body.body, user: { login: 'o' }, author_association: 'OWNER', created_at: new Date().toISOString(), html_url: 'u' }); conv.comments = comments.length; }
    else { conv.state = w.body.state; conv.closed_at = w.body.state === 'closed' ? new Date().toISOString() : null; }
  }
}
github.done = new Map();
const slowConv = (extra = {}) => issue(7, 'Le tri plante', ['factory:question'], { body: 'Le tri plante', comments: 1, updated_at: ago(3600_000), ...extra });
const slowThread = (block = '') => [{ id: 71, body: `${AGENT}\nVoici.${block}`, user: { login: 'o' }, author_association: 'OWNER', created_at: ago(3600_000), html_url: 'u71' }];
const CARD = '\n\n<creer-issue type="bug" titre="Tri à corriger">\nLe tri plante.\n</creer-issue>';

test('« Terminer » propose « Annuler », qui rouvre la conversation', async () => {
  await withPanel({ chatServer: { answer: 'Voici.' } }, async ({ page, url, writes }) => {
    await agent(page, url);
    await send(page, 'Une question');
    await answered(page);
    await button(page, 'Terminer').click();
    await finished(page, 'Une question').waitFor();
    assert.equal(stateOf(writes).ended, 'owner');
    await undo(page).click();
    await finished(page, 'Une question').waitFor({ state: 'detached' });
    assert.equal(stateOf(writes).state, 'open');
    assert.equal(stateOf(writes).ended, undefined);
  });
});

test('« Annuler » rouvre la conversation terminée même si j\'en regarde une autre', async () => {
  await withStored(live({ state: 'open' }), {}, async ({ page, writes }) => {
    await button(page, 'Terminer').click();
    await undo(page).waitFor();
    await page.locator('#chat-new').click();
    await undo(page).click();
    await until(page, () => stateOf(writes, 'old')?.state === 'open' , 'pas rouverte');
    assert.equal(await page.locator('#chat-title').textContent(), 'Nouvelle conversation');
  });
});

test('« Annuler » rouvre la conversation du projet où je l\'ai terminée, même passé à un autre projet', async () => {
  await withStored(live({ state: 'open' }), { repos: ['o/r', 'o/s'] }, async ({ page, writes }) => {
    await button(page, 'Terminer').click();
    await undo(page).waitFor();
    await page.locator('#projects .project-item[data-repo="o/s"]').click();
    await undo(page).click();
    await until(page, () => stateOf(writes, 'old')?.state === 'open', 'pas rouverte');
    assert.ok(writes.filter((w) => /index\.json$/.test(w.path)).every((w) => w.path === INDEX));
  });
});

test('une conversation que je termine dit « Terminée par vous », et « Rouvrir » la rouvre pour de bon', async () => {
  await withPanel({ chatServer: { answer: 'Voici.' } }, async ({ page, url, writes }) => {
    await agent(page, url);
    await send(page, 'Une question');
    await answered(page);
    await button(page, 'Terminer').click();
    await said(page, 'Terminée par vous');
    await page.reload();
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await finished(page, 'Une question').click();
    await said(page, 'Terminée par vous');
    const calls = writes.length;
    await button(page, 'Rouvrir').click();
    await button(page, 'Terminer').waitFor();
    assert.equal(await page.locator('#chat-messages .notice').count(), 0);
    assert.deepEqual(writes.slice(calls).map((w) => w.path), [INDEX]); // no message, no agent
    await page.reload();
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await listed(page, 'Une question').waitFor();
    assert.equal(await finished(page, 'Une question').count(), 0);
  });
});

test('une demande créée termine la conversation ; rouverte, elle ne se referme que sur une nouvelle demande', async () => {
  await withPanel({ chatServer: { answer: 'Voici.', issues: [first, second] } }, async ({ page, url, writes }) => {
    await agent(page, url);
    await send(page, 'Une question');
    const card = (p) => page.locator('.proposal', { hasText: p.title });
    await card(first).getByRole('button', { name: 'Créer cette demande' }).click();
    await said(page, 'Terminée : demande créée');
    assert.equal(await undo(page).count(), 0);
    await button(page, 'Rouvrir').click();
    await button(page, 'Terminer').waitFor();
    await page.reload();
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await listed(page, 'Une question').click();
    await card(first).getByRole('link', { name: /Voir la demande/ }).waitFor();
    await page.waitForTimeout(1500);
    assert.equal(stateOf(writes).state, 'open');
    await card(second).getByRole('button', { name: 'Créer cette demande' }).click();
    await said(page, 'Terminée : demande créée');
    assert.equal(stateOf(writes).ended, 'created');
  });
});

test('une demande dont le choix n\'était pas encore enregistré ne referme pas la conversation rouverte', async () => {
  const failing = new Set();
  await withPanel({ chatServer: { answer: 'Voici.', issues: [first] }, failing }, async ({ page, url, writes }) => {
    await agent(page, url);
    await send(page, 'Une question');
    await answered(page);
    const chatPath = '/repos/o/r/contents/chats/c1.json';
    failing.add(chatPath);
    const card = page.locator('.proposal', { hasText: first.title });
    await card.getByRole('button', { name: 'Créer cette demande' }).click();
    await card.getByRole('link', { name: /Voir la demande/ }).waitFor();
    await button(page, 'Terminer').click();
    await button(page, 'Rouvrir').click();
    await button(page, 'Terminer').waitFor();
    failing.delete(chatPath);
    const before = writes.filter((w) => w.path === chatPath).length;
    await page.reload();
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await until(page, () => writes.filter((w) => w.path === chatPath).length > before, 'choix jamais enregistré');
    await page.waitForTimeout(2000);
    assert.equal(stateOf(writes).state, 'open');
  });
});

test('une ancienne conversation terminée dit seulement ce que l\'on sait', async () => {
  await withStored(live(), {}, async ({ page }) => {
    await said(page, 'Conversation terminée');
    await button(page, 'Rouvrir').waitFor();
  });
  const made = { who: 'agent', text: 'Voici.', at: ago(86400_000), proposals: [{ id: 'a-0', ...first, state: 'created', url: 'https://github.com/o/r/issues/9' }] };
  await withStored(live({}, [made]), {}, async ({ page }) => said(page, 'Terminée : demande créée'));
});

test('avec la discussion en direct, une conversation du chemin lent se termine, dit pourquoi, se rouvre et se continue', async () => {
  const conv = slowConv(), comments = { 7: slowThread() };
  await withPanel({ chatServer: { answer: 'Voici.' }, issues: [conv], comments, writeDelay: 200 }, async ({ page, url, writes }) => {
    const sync = setInterval(() => github(conv, comments[7], writes), 20);
    try {
      await agent(page, url);
      await listed(page, 'Le tri plante').click();
      await button(page, 'Terminer').click();
      await said(page, 'Terminée par vous');
      await page.reload();
      await page.getByRole('tab', { name: 'Agent', exact: true }).click();
      await finished(page, 'Le tri plante').click();
      await said(page, 'Terminée par vous');
      const calls = writes.length;
      await button(page, 'Rouvrir').click();
      await button(page, 'Terminer').waitFor();
      assert.deepEqual(writes.slice(calls).map((w) => [w.method, w.path, w.body.state]), [['PATCH', '/repos/o/r/issues/7', 'open']]);
      assert.equal(await finished(page, 'Le tri plante').count(), 0);
      await send(page, 'Et sur mon téléphone ?'); // issue #949: carried on in the same conversation
      await until(page, () => writes.some((w) => w.path === '/repos/o/r/issues/7/comments' && w.body.body === 'Et sur mon téléphone ?'), 'message jamais envoyé');
      assert.equal(conv.state, 'open');
    } finally { clearInterval(sync); }
  });
});

test('sans la discussion en direct, une demande créée le dit, et la conversation rouverte le reste', async () => {
  const conv = slowConv(), comments = { 7: slowThread(CARD) };
  await withPanel({ issues: [conv], comments, writeDelay: 200 }, async ({ page, url, writes }) => {
    const sync = setInterval(() => github(conv, comments[7], writes), 20);
    try {
      await agent(page, url);
      await listed(page, 'Le tri plante').click();
      await page.getByRole('button', { name: 'Créer cette demande' }).click();
      await said(page, 'Terminée : demande créée');
      await button(page, 'Rouvrir').click();
      await button(page, 'Terminer').waitFor();
      await page.reload();
      await page.getByRole('tab', { name: 'Agent', exact: true }).click();
      await listed(page, 'Le tri plante').click();
      await page.getByRole('link', { name: /Voir la demande/ }).waitFor();
      await page.waitForTimeout(1500);
      assert.equal(conv.state, 'open');
    } finally { clearInterval(sync); }
  });
});

test('si l\'enregistrement échoue, l\'écran le dit et la conversation garde son état', async () => {
  const failing = new Set([INDEX]);
  await withStored(live({ ended: 'owner' }), { failing }, async ({ page, chatBranch }) => {
    await button(page, 'Rouvrir').click();
    await page.locator('#toast.show', { hasText: 'Impossible de rouvrir la conversation' }).waitFor();
    await said(page, 'Terminée par vous');
    await button(page, 'Rouvrir').waitFor();
    assert.equal(chatBranch.index[0].state, 'closed');
  });
});

test('si je me déconnecte pendant que « Terminer » s\'enregistre, la page de connexion ne montre aucun petit message', async () => {
  const chatServer = { answer: 'Voici.', saveDelay: 1500 };
  await withStored(live({ state: 'open' }), { chatServer }, async ({ page, chatBranch }) => {
    await button(page, 'Terminer').click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Se déconnecter' }).click();
    await page.locator('#login:not([hidden])').waitFor();
    await until(page, () => chatBranch.index[0].state === 'closed', 'pas enregistrée');
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#toast.show').count(), 0);
  });
});

test('ni une réponse, ni une carte ignorée, ni un changement de projet ne termine une conversation', async () => {
  await withPanel({ chatServer: { answer: 'Voici.', issues: [first] }, repos: ['o/r', 'o/s'] }, async ({ page, url, writes }) => {
    await agent(page, url);
    await send(page, 'Une question');
    await answered(page);
    await page.locator('.proposal').getByRole('button', { name: 'Ignorer' }).click();
    await page.locator('.proposal').getByText('Ignorée').waitFor();
    await send(page, 'Encore une');
    await answered(page);
    await page.locator('#projects .project-item[data-repo="o/s"]').click();
    await page.waitForTimeout(1000);
    await page.locator('#projects .project-item[data-repo="o/r"]').click();
    await page.waitForTimeout(2500);
    assert.ok(writes.filter((w) => w.path === INDEX).length >= 2);
    assert.equal(stateOf(writes).state, 'open');
    assert.equal(writes.filter((w) => w.method === 'PATCH').length, 0);
  });
});

test('sur téléphone, de 320 à 390 px, « Annuler » et « Rouvrir » restent entiers à l\'écran', async () => {
  for (const width of [320, 390]) {
    await withStored(live({ state: 'open' }), { viewport: { width, height: 700 } }, async ({ page }) => {
      await button(page, 'Terminer').click();
      const a = await undo(page).boundingBox();
      assert.ok(a.x >= 0 && a.x + a.width <= width && a.height >= 24, JSON.stringify(a));
      await finished(page, 'Une ancienne question').click();
      const b = await button(page, 'Rouvrir').boundingBox();
      assert.ok(b.x >= 0 && b.x + b.width <= width, JSON.stringify(b));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    });
  }
});
