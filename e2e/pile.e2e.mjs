// Issue #834: « Contrôles » in the top menu opens the « Pile des contrôles », the dev server's line for all projects:
// the pass that holds the machine, then the waiting ones in order. A move writes the new order on the factory's branch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';
import { repoKey } from '../panel/machine.mjs';
import { passKeyOf } from '../panel/pile.mjs';

const R = await repoKey(1); // o/r
const W = await repoKey(2); // o/nord
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const onServer = { machine: 'dev-server', reason: 'online' };
const STATUS = { key: 'ok', checkedAt: ago(1), projects: { [R]: onServer, [W]: onServer } };
const waiting = (name, min) => ({ name, status: 'in_progress', conclusion: null, started_at: ago(min), completed_at: null });
const holding = (name, min) => ({ name, status: 'completed', conclusion: 'success', started_at: ago(min + 1), completed_at: ago(min) });
const job = (turn) => ({ id: 1, status: 'in_progress', started_at: ago(200), steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, turn] });
// o/nord holds the machine (PR #629); o/r waits with PR #12 (5 min), then its main suite (3 min); o/nord's PR #630 (1 min).
const ACTIONS = {
  'o/r': { runs: [{ id: 7, run_attempt: 1, status: 'in_progress', head_branch: 'claude/pdf' }, { id: 8, run_attempt: 1, status: 'in_progress', head_branch: 'main' }],
    jobs: { 7: [job(waiting('Machine turn (PR #12)', 5))], 8: [job(waiting('Machine turn', 3))] } },
  'o/nord': { runs: [{ id: 9, run_attempt: 1, status: 'in_progress', head_branch: 'claude/x' }, { id: 10, run_attempt: 1, status: 'in_progress', head_branch: 'claude/y' }],
    jobs: { 9: [job(holding('Machine turn (PR #629)', 3))], 10: [job(waiting('Machine turn (PR #630)', 1))] } },
};
const P12 = await passKeyOf('o/r', 7, 1);
const MAIN = await passKeyOf('o/r', 8, 1);
const P630 = await passKeyOf('o/nord', 10, 1);
const repos = ['o/r', 'o/nord'];
const names = { 'o/nord': 'Atlas Nord' };
const ORDER_PATH = '/repos/phoibe/factory/contents/turn-order.json';
const rows = (page) => page.locator('.pile-row').evaluateAll((els) => els.map((e) => e.dataset.pass));
const writtenOrder = (w) => JSON.parse(Buffer.from(w.body.content, 'base64').toString()).order;
async function until(page, ok, timeout = 30_000) {
  const end = Date.now() + timeout;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await page.waitForTimeout(100);
  }
}
async function openPile(page, url) {
  await page.goto(url);
  await page.getByRole('tab', { name: 'Suivi', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Contrôles', exact: true }).click();
  await page.locator('.pile-row').first().waitFor({ timeout: 30_000 });
}

test('« Contrôles » montre le contrôle en cours puis la pile de tous les projets, dans l\'ordre choisi', async () => {
  const factoryFiles = { 'status.json': STATUS, 'turn-order.json': { order: [MAIN], at: ago(2) } };
  await withPanel({ repos, names, actions: ACTIONS, factoryFiles }, async ({ page, url }) => {
    await openPile(page, url);
    assert.match(await page.locator('.pile-now').textContent(), /En cours.*Atlas Nord.*#629/);
    // The main suite was put first; then the others by arrival.
    assert.deepEqual(await rows(page), [MAIN, P12, P630]);
    assert.match(await page.locator('.pile-row').nth(0).textContent(), /Suite de la branche main.*suite de branche/);
    assert.match(await page.locator('.pile-row').nth(2).textContent(), /Demande #630.*Atlas Nord.*contrôles/);
    // The project's own screens are hidden; back to the project.
    assert.equal(await page.locator('#board').isVisible(), false);
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    await page.locator('#board').waitFor();
  });
});

test('« Passer en tête » remonte la demande en n° 1 et enregistre tout l\'ordre', async () => {
  await withPanel({ repos, names, actions: ACTIONS, factoryFiles: { 'status.json': STATUS } }, async ({ page, url, writes }) => {
    await openPile(page, url);
    assert.deepEqual(await rows(page), [P12, MAIN, P630]);
    await page.locator(`.pile-row[data-pass="${P630}"]`).getByRole('button', { name: 'Passer en tête' }).click();
    assert.deepEqual(await rows(page), [P630, P12, MAIN]);
    await until(page, () => writes.some((w) => w.path === ORDER_PATH));
    const w = writes.find((x) => x.path === ORDER_PATH);
    assert.equal(w.method, 'PUT');
    assert.equal(w.body.branch, 'factory-runners');
    assert.deepEqual(writtenOrder(w), [P630, P12, MAIN]);
    // Never a project's name on the public branch.
    assert.doesNotMatch(Buffer.from(w.body.content, 'base64').toString(), /o\/r|nord|Atlas/i);
  });
});

test('au clavier, la flèche vers le haut sur la poignée remonte la ligne d\'un cran', async () => {
  await withPanel({ repos, names, actions: ACTIONS, factoryFiles: { 'status.json': STATUS } }, async ({ page, url, writes }) => {
    await openPile(page, url);
    await page.locator(`.pile-row[data-pass="${MAIN}"] .pile-handle`).focus();
    await page.keyboard.press('ArrowUp');
    assert.deepEqual(await rows(page), [MAIN, P12, P630]);
    assert.equal(await page.evaluate(() => document.activeElement?.closest('.pile-row')?.dataset.pass), MAIN);
    await until(page, () => writes.some((w) => w.path === ORDER_PATH));
    assert.deepEqual(writtenOrder(writes.find((x) => x.path === ORDER_PATH)), [MAIN, P12, P630]);
  });
});

test('glisser une ligne par sa poignée la déplace', async () => {
  await withPanel({ repos, names, actions: ACTIONS, factoryFiles: { 'status.json': STATUS } }, async ({ page, url, writes }) => {
    await openPile(page, url);
    const handle = await page.locator(`.pile-row[data-pass="${P630}"] .pile-handle`).boundingBox();
    const top = await page.locator('.pile-row').first().boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, top.y + 4, { steps: 12 });
    await page.mouse.up();
    await until(page, () => writes.some((w) => w.path === ORDER_PATH));
    assert.deepEqual(writtenOrder(writes.find((x) => x.path === ORDER_PATH)), [P630, P12, MAIN]);
  });
});

test('un ordre qui ne peut pas être enregistré revient comme avant, avec un message', async () => {
  await withPanel({ repos, names, actions: ACTIONS, factoryFiles: { 'status.json': STATUS }, failing: new Set([ORDER_PATH]) }, async ({ page, url }) => {
    await openPile(page, url);
    await page.locator(`.pile-row[data-pass="${P630}"]`).getByRole('button', { name: 'Passer en tête' }).click();
    await page.getByText(/L'ordre n'a pas pu être enregistré/).waitFor({ timeout: 30_000 });
    assert.deepEqual(await rows(page), [P12, MAIN, P630]);
  });
});

test('serveur de dev en secours GitHub : la page le dit en une phrase', async () => {
  const status = { key: 'ok', checkedAt: ago(1), projects: { [R]: { machine: 'github', reason: 'offline' } } };
  await withPanel({ repos, names, actions: ACTIONS, factoryFiles: { 'status.json': status } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Contrôles', exact: true }).click();
    await page.getByText(/passent sur les machines GitHub/).waitFor({ timeout: 30_000 });
    assert.equal(await page.locator('.pile-row').count(), 0);
  });
});

// Final review of #834: a row held while the page refreshes itself (every 30 s) is still moved and written on drop.
test('une ligne tenue pendant que la page se met à jour est quand même déplacée au lâcher', async () => {
  await withPanel({ repos, names, actions: ACTIONS, factoryFiles: { 'status.json': STATUS } }, async ({ page, url, writes }) => {
    await openPile(page, url);
    const handle = await page.locator(`.pile-row[data-pass="${P630}"] .pile-handle`).boundingBox();
    const top = await page.locator('.pile-row').first().boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, top.y + 4, { steps: 12 });
    await page.waitForTimeout(32_000); // the owner holds the row across a refresh: the scenario itself, not a wait for a result
    await page.mouse.up();
    await until(page, () => writes.some((w) => w.path === ORDER_PATH));
    assert.deepEqual(writtenOrder(writes.find((x) => x.path === ORDER_PATH)), [P630, P12, MAIN]);
    assert.deepEqual(await rows(page), [P630, P12, MAIN]);
  });
});

// Issue #845: two PRs at the checks step on the board, and the pile said « Aucun contrôle en cours » and « À suivre 0 »:
// it only read the projects served by the dev server. A PR at the checks step that the pile does not hold is listed
// below it, with the reason.
test('une demande à l\'étape Contrôles hors de la pile est montrée avec la raison', async () => {
  const pr = (number, title, labels) => ({ number, title, state: 'open', labels: labels.map((name) => ({ name })), pull_request: {}, user: { login: 'o' }, author_association: 'OWNER', body: '' });
  const repoIssues = {
    'o/pub': [pr(844, 'Version publique', ['factory:checks']), pr(845, 'Pas aux contrôles', ['factory:building'])],
    'o/nord': [pr(629, 'Celle qui tient la machine', ['factory:checks']), pr(631, 'Pas encore arrivée', ['factory:checks']), pr(632, 'En correction', ['factory:fixing'])],
  };
  await withPanel({ repos: [...repos, 'o/pub'], publicRepos: ['o/pub'], names, actions: ACTIONS, repoIssues, factoryFiles: { 'status.json': STATUS } }, async ({ page, url }) => {
    await openPile(page, url);
    await page.getByRole('heading', { name: /Hors de la pile/ }).waitFor({ timeout: 30_000 });
    const off = await page.locator('.pile-off-row').allTextContents();
    assert.equal(off.length, 3);
    // Issue #852: Atlas Nord's #629 holds the machine, so its #631 waits for the project's one runner: said so.
    assert.match(off[0], /Pas encore arrivée.*Atlas Nord.*#631.*attend la fin des contrôles de #629/);
    assert.match(off[1], /En correction.*Atlas Nord.*#632.*l'agent la corrige/);
    assert.match(off[2], /Version publique.*pub.*#844.*machines GitHub/);
    // The pile itself is unchanged.
    assert.deepEqual(await rows(page), [P12, MAIN, P630]);
  });
});

// Final review of #845: a project whose requests cannot be read never takes the pile down; the page says so.
test('une demande illisible ne cache pas la pile : la page le dit en une ligne', async () => {
  await withPanel({ repos: [...repos, 'o/pub'], publicRepos: ['o/pub'], names, actions: ACTIONS, failing: new Set(['/repos/o/pub/issues']), factoryFiles: { 'status.json': STATUS } }, async ({ page, url }) => {
    await openPile(page, url);
    await page.getByText(/n'ont pas pu être lues/).waitFor({ timeout: 30_000 });
    assert.deepEqual(await rows(page), [P12, MAIN, P630]);
  });
});

// Issue #852: a pass that holds the machine for an hour is flagged, with the run on GitHub, and fits a phone's width.
test('un contrôle qui tient la machine depuis une heure est signalé, avec son lien, même sur un petit téléphone', async () => {
  const actions = { 'o/r': { runs: [], jobs: {} }, 'o/nord': { runs: [{ id: 9, run_attempt: 1, status: 'in_progress', head_branch: 'claude/x' }], jobs: { 9: [job(holding('Machine turn (PR #629)', 75))] } } };
  await withPanel({ repos, names, actions, factoryFiles: { 'status.json': STATUS }, viewport: { width: 320, height: 700 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi', exact: true }).waitFor();
    await page.evaluate(() => document.getElementById('pile-open').click()); // on a phone it sits in the « Plus » menu
    await page.locator('.pile-now.late').waitFor({ timeout: 30_000 });
    assert.match(await page.locator('.pile-now').textContent(), /Anormalement long.*Voir sur GitHub.*depuis 1 h 15/);
    assert.equal(await page.locator('.pile-late a').getAttribute('href'), 'https://github.com/o/nord/actions/runs/9');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  });
});
