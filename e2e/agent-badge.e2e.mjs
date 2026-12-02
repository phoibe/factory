// Journeys of issue #283: the « Agent » tab badge lights up when an answer arrives while the owner is elsewhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const AGENT = '<!-- factory-agent -->\n';
const at = (s) => new Date(Date.now() - s * 1000).toISOString();
const mine = (text, s = 20) => ({ body: text, created_at: at(s), html_url: 'u', user: { login: 'o' }, author_association: 'OWNER' });
const answer = (text) => ({ body: AGENT + text, created_at: at(0), html_url: 'u', user: { login: 'o' }, author_association: 'OWNER' });

// Conversation 7 waits for the agent (my last message, agent running); 8 is a quiet one.
function setup() {
  const waiting = issue(7, 'Combien de demandes en cours ?', ['factory:question', 'factory:running'], { comments: 1, body: 'Bonjour' });
  // 7 must be the most recent open conversation so it is the one opened by default (#477);
  // issue() stamps updated_at with the current time, so make 8 explicitly older.
  const quiet = issue(8, 'Une autre question', ['factory:question'], { comments: 0, body: 'Salut', updated_at: at(60) });
  const comments = { 7: [mine('Et maintenant ?')] };
  const reply = () => {
    comments[7].push(answer('Deux demandes.'));
    waiting.comments = 2;
    waiting.labels = [{ name: 'factory:question' }];
    waiting.updated_at = at(0);
  };
  return { issues: [waiting, quiet], comments, reply };
}

const seen = () => localStorage.setItem('factory.chat.seen.o/r', JSON.stringify({ 7: 1, 8: 0 }));
const badge = (page) => page.locator('#tab-chat #chat-badge:not([hidden])');

test('je pars sur « Suivi » avant la réponse : quelques secondes après, un « 1 » apparaît à côté de « Agent »', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ issues, comments }, async ({ page, url }) => {
    await page.addInitScript(seen);
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('.conv', { hasText: 'Combien de demandes' }).click();
    await page.locator('.conv.current').waitFor();
    await page.getByRole('tab', { name: 'Suivi' }).click();
    reply();
    await badge(page).waitFor({ timeout: 10_000 });
    assert.match(await page.locator('#tab-chat').innerText(), /^Agent\s*1$/);
  });
});

test('je reviens sur « Agent » avec la conversation affichée : la réponse est là et la pastille disparaît', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ issues, comments }, async ({ page, url }) => {
    await page.addInitScript(seen);
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('.conv', { hasText: 'Combien de demandes' }).click();
    await page.locator('.conv.current').waitFor();
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    reply();
    await badge(page).waitFor({ timeout: 10_000 });
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('#chat-messages .msg.agent', { hasText: 'Deux demandes.' }).waitFor();
    await badge(page).waitFor({ state: 'detached', timeout: 5000 });
  });
});

test('je reviens avec une autre conversation ouverte : la pastille reste et la conversation répondue affiche « Nouvelle réponse » jusqu\'à ce que je l\'ouvre', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ issues, comments }, async ({ page, url }) => {
    await page.addInitScript(seen);
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('.conv', { hasText: 'Une autre question' }).click();
    await page.locator('.conv.current', { hasText: 'Une autre question' }).waitFor();
    await page.getByRole('tab', { name: 'Suivi' }).click();
    reply();
    await badge(page).waitFor({ timeout: 10_000 });
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    const answered = page.locator('.conv', { hasText: 'Combien de demandes' });
    await answered.locator('text=Nouvelle réponse').waitFor();
    await page.waitForTimeout(1500);
    assert.equal(await badge(page).count(), 1);
    await answered.click();
    await page.locator('#chat-messages .msg.agent', { hasText: 'Deux demandes.' }).waitFor();
    await badge(page).waitFor({ state: 'detached', timeout: 5000 });
  });
});

test('une conversation « Terminée » ne fait jamais apparaître la pastille', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ issues, comments }, async ({ page, url }) => {
    await page.addInitScript(seen);
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('.conv', { hasText: 'Une autre question' }).click();
    await page.getByRole('tab', { name: 'Suivi' }).click();
    reply();
    issues[0].state = 'closed';
    await page.waitForTimeout(9000);
    assert.equal(await badge(page).count(), 0);
  });
});

test('en mode instantané, je pars sur « Paramètres » pendant que la réponse s\'écrit : la pastille s\'allume quand elle est terminée', async () => {
  await withPanel({ chatServer: { delay: 2500, answer: 'Deux demandes en cours.' } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
    await page.locator('#chat-input').fill('Combien de demandes en cours ?');
    await page.locator('#chat-send').click();
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await badge(page).waitFor({ timeout: 10_000 });
    assert.match(await page.locator('#tab-chat').innerText(), /^Agent\s*1$/);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('#chat-messages .msg.agent', { hasText: 'Deux demandes en cours.' }).waitFor();
    await badge(page).waitFor({ state: 'detached', timeout: 5000 });
  });
});

test('en mode instantané, si je reste sur « Agent » à regarder la réponse s\'écrire, la pastille ne s\'allume pas', async () => {
  await withPanel({ chatServer: { delay: 500, answer: 'Deux demandes en cours.' } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
    await page.locator('#chat-input').fill('Combien de demandes en cours ?');
    await page.locator('#chat-send').click();
    await page.locator('#chat-messages .msg.agent', { hasText: 'Deux demandes en cours.' }).waitFor();
    await page.getByRole('tab', { name: 'Suivi' }).click();
    await page.waitForTimeout(2000);
    assert.equal(await badge(page).count(), 0);
  });
});

test('j\'écris à l\'agent puis je pars aussitôt sur « Suivi » : mon propre message n\'allume pas la pastille', async () => {
  const conv = issue(7, 'Question', ['factory:question'], { comments: 1, body: 'Bonjour' });
  const comments = { 7: [answer('Salut')] };
  await withPanel({ issues: [conv], comments }, async ({ page, url }) => {
    await page.addInitScript(seen);
    // GitHub lists the new comment a moment after it was posted.
    await page.route('https://api.github.com/repos/o/r/issues/7/comments', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      setTimeout(() => { conv.comments = 2; comments[7].push(mine('Et alors ?', 0)); }, 1500);
      return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
    });
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('.conv', { hasText: 'Question' }).click();
    await page.locator('.conv.current').waitFor();
    await page.locator('#chat-input').fill('Et alors ?');
    await page.locator('#chat-send').click();
    await page.waitForTimeout(300);
    await page.getByRole('tab', { name: 'Suivi' }).click();
    await page.waitForTimeout(7000);
    assert.equal(await badge(page).count(), 0);
  });
});

test('sur téléphone, revenir sur « Agent » sans rouvrir la conversation laisse la pastille et « Nouvelle réponse »', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ issues, comments, viewport: { width: 390, height: 800 } }, async ({ page, url }) => {
    await page.addInitScript(seen);
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    // The conversation still open opens by itself, on a phone too (issue #477).
    await page.locator('#chat.viewing .conv.current', { hasText: 'Combien de demandes' }).waitFor({ state: 'attached' });
    await page.locator('#chat-back').click();
    await page.getByRole('tab', { name: 'Suivi' }).click();
    reply();
    await badge(page).waitFor({ timeout: 10_000 });
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    const answered = page.locator('.conv', { hasText: 'Combien de demandes' });
    await answered.locator('text=Nouvelle réponse').waitFor();
    await page.waitForTimeout(2500);
    assert.equal(await badge(page).count(), 1);
    await answered.click();
    await page.locator('#chat-messages .msg.agent', { hasText: 'Deux demandes.' }).waitFor();
    await badge(page).waitFor({ state: 'detached', timeout: 5000 });
  });
});

test('avec un lecteur d\'écran, sur « Suivi », j\'entends « Nouvelle réponse de l\'agent » quand la pastille s\'allume', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ issues, comments }, async ({ page, url }) => {
    await page.addInitScript(seen);
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('.conv', { hasText: 'Combien de demandes' }).click();
    await page.getByRole('tab', { name: 'Suivi' }).click();
    reply();
    await badge(page).waitFor({ timeout: 10_000 });
    await page.locator('#chat-badge-announce', { hasText: 'Nouvelle réponse de l\'agent.' }).waitFor({ state: 'attached', timeout: 2000 });
  });
});

// Review #556, finding 2: the general page hides the tabs with CSS only; an answer that arrives meanwhile was marked
// read although the owner never saw it.
test('une réponse arrivée pendant les Réglages généraux reste à lire après un rechargement', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ issues, comments }, async ({ page, url, reads }) => {
    // Once only: a reload must keep what the panel itself marked as read.
    await page.addInitScript(() => { if (!sessionStorage.getItem('seen.once')) { sessionStorage.setItem('seen.once', '1'); localStorage.setItem('factory.chat.seen.o/r', JSON.stringify({ 7: 1, 8: 0 })); } });
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('.conv', { hasText: 'Combien de demandes' }).click();
    await page.locator('#chat-messages .msg.me', { hasText: 'Et maintenant ?' }).waitFor();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    reply();
    // The chat reads the thread again while the owner is on the general page.
    const before = reads.length;
    const polled = () => reads.slice(before).some((p) => p === '/repos/o/r/issues/7/comments');
    for (let i = 0; i < 100 && !polled(); i++) await page.waitForTimeout(100);
    assert.ok(polled(), 'the thread was read again');
    await page.waitForTimeout(500);
    await page.reload();
    await badge(page).waitFor({ timeout: 10_000 });
    assert.match(await page.locator('#tab-chat').innerText(), /^Agent\s*1$/);
  });
});

// Review #556, round 2, finding 4: back from the general page on « Agent », the answer is on screen; the badge and
// « Nouvelle réponse » must go at once, not at the next poll (30 s away from « Agent »).
test('de retour des Réglages généraux sur « Agent », la réponse affichée n\'est plus signalée comme nouvelle', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ issues, comments }, async ({ page, url, reads }) => {
    await page.addInitScript(seen);
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('.conv', { hasText: 'Combien de demandes' }).click();
    await page.locator('#chat-messages .msg.me', { hasText: 'Et maintenant ?' }).waitFor();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    reply();
    await badge(page).waitFor({ state: 'attached', timeout: 10_000 }); // the tabs are hidden behind the page
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    await page.locator('#chat-messages').getByText('Deux demandes.').waitFor({ timeout: 2000 });
    await badge(page).waitFor({ state: 'hidden', timeout: 2000 });
    assert.equal(await page.locator('.conv', { hasText: 'Nouvelle réponse' }).count(), 0);
  });
});

// Issue #664: a new conversation whose answer ends while another project is shown had no « read » mark at all, so it
// was never flagged once back on its project.
const pick = (page, name) => page.locator('#projects .project-item', { hasText: name }).click();
const onProject = (page, name) => page.waitForFunction((n) => document.getElementById('project-name').textContent === n, name);
const until = async (page, ok, what) => {
  for (let i = 0; i < 150 && !ok(); i++) await page.waitForTimeout(100);
  assert.ok(ok(), what);
};

test('en mode instantané, je change de projet pendant que la réponse s\'écrit : de retour, la pastille est allumée', async () => {
  await withPanel({ repos: ['o/r', 'o/alpha'], chatServer: { delay: 2500, answer: 'Deux demandes en cours.' }, viewport: { width: 1280, height: 800 } }, async ({ page, url, writes }) => {
    await page.addInitScript(() => { if (!sessionStorage.getItem('project.once')) { sessionStorage.setItem('project.once', '1'); localStorage.setItem('factory.project', 'o/r'); } });
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
    await page.locator('#chat-input').fill('Combien de demandes en cours ?');
    await page.locator('#chat-send').click();
    await page.locator('#chat-messages').getByText('Combien de demandes en cours ?').waitFor();
    await pick(page, 'alpha');
    await onProject(page, 'alpha');
    // The answer is complete and saved on its project's `factory-chat` branch.
    await until(page, () => writes.some((w) => w.method === 'PUT' && w.path === '/repos/o/r/contents/index.json'), 'the answer was saved');
    await pick(page, 'r');
    await onProject(page, 'r');
    await badge(page).waitFor({ timeout: 10_000 });
    assert.match(await page.locator('#tab-chat').innerText(), /^Agent\s*1$/);
    // The Agent tab opens on the most recent conversation (issue #477): the answer is there and the badge goes.
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('#chat-messages .msg.agent', { hasText: 'Deux demandes en cours.' }).waitFor();
    await badge(page).waitFor({ state: 'detached', timeout: 5000 });
  });
});

test('quand le serveur de discussion est coupé, je change de projet avant la réponse de l\'agent : de retour, la pastille est allumée', async () => {
  const issues = [];
  const comments = {};
  await withPanel({ repos: ['o/r', 'o/alpha'], chatServer: { answer: 'Bonjour.', down: true }, issues, comments, writeDelay: 1500, viewport: { width: 1280, height: 800 } }, async ({ page, url, writes }) => {
    await page.addInitScript(() => { if (!sessionStorage.getItem('project.once')) { sessionStorage.setItem('project.once', '1'); localStorage.setItem('factory.project', 'o/r'); } });
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
    await page.locator('#chat-input').fill('Quels onglets a le tableau de bord ?');
    await page.locator('#chat-send').click();
    // The message falls back to the slow path: its conversation (an issue) is being created when I leave.
    const made = () => writes.some((w) => w.method === 'POST' && w.path === '/repos/o/r/issues');
    await until(page, made, 'the slow conversation is being created');
    await pick(page, 'alpha');
    await onProject(page, 'alpha');
    await until(page, () => issues.length === 1, 'the slow conversation exists');
    await page.waitForTimeout(500);
    const slow = issues[0];
    comments[slow.number] = [answer('Trois onglets.')];
    slow.comments = 1;
    slow.updated_at = new Date().toISOString();
    await pick(page, 'r');
    await onProject(page, 'r');
    await badge(page).waitFor({ timeout: 10_000 });
    assert.match(await page.locator('#tab-chat').innerText(), /^Agent\s*1$/);
  });
});

test('en mode instantané, je change de projet puis reviens avant la fin de la réponse : la pastille s\'allume dès qu\'elle est enregistrée', async () => {
  await withPanel({ repos: ['o/r', 'o/alpha'], chatServer: { delay: 6000, answer: 'Deux demandes en cours.' }, viewport: { width: 1280, height: 800 } }, async ({ page, url, writes }) => {
    await page.addInitScript(() => { if (!sessionStorage.getItem('project.once')) { sessionStorage.setItem('project.once', '1'); localStorage.setItem('factory.project', 'o/r'); } });
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
    await page.locator('#chat-input').fill('Combien de demandes en cours ?');
    await page.locator('#chat-send').click();
    await page.locator('#chat-messages').getByText('Combien de demandes en cours ?').waitFor();
    await pick(page, 'alpha');
    await onProject(page, 'alpha');
    await page.getByRole('tab', { name: 'Suivi' }).click();
    await pick(page, 'r');
    await onProject(page, 'r');
    // Back before the answer: its project's list was read without it.
    const saved = () => writes.some((w) => w.method === 'PUT' && w.path === '/repos/o/r/contents/index.json');
    assert.equal(saved(), false, 'back before the answer was saved');
    await until(page, saved, 'the answer was saved');
    // Well before the next 30 s refresh.
    await badge(page).waitFor({ timeout: 5000 });
    assert.match(await page.locator('#tab-chat').innerText(), /^Agent\s*1$/);
  });
});
