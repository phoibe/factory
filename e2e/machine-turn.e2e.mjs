// Issue #740: the board shows a checks pass waiting for the dev server (« En attente de la machine », who holds it),
// its time restarting when the pass starts, and a branch suite waiting above the lanes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';
import { repoKey } from '../panel/machine.mjs';

const R = await repoKey(1); // o/r
const W = await repoKey(2); // o/wheel
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const pull = (number, title, labels, body) => issue(number, title, labels, { body, pull_request: { url: 'x' }, html_url: `https://github.com/o/r/pull/${number}` });
const PR = pull(12, 'Exporter en PDF', ['factory:feature', 'factory:checks'], 'Ajoute l\'export.\n\nCloses #5');
const status = (projects) => ({ key: 'ok', checkedAt: ago(1), projects });
const onServer = { machine: 'dev-server', reason: 'online' };
// The relay's checks job: its turn step `Machine turn (PR #n)` waits (in progress) or is done (the pass holds the machine).
const step = (name, state, min) => (state === 'waiting'
  ? { name, status: 'in_progress', conclusion: null, started_at: ago(min), completed_at: null }
  : { name, status: 'completed', conclusion: 'success', started_at: ago(min + 1), completed_at: ago(min) });
const job = (turn) => ({ id: 1, status: 'in_progress', started_at: ago(200), steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, turn] });
const run = (id, branch, turn) => ({ runs: [{ id, status: 'in_progress', head_branch: branch }], jobs: { [id]: [job(turn)] } });
const repos = ['o/r', 'o/wheel'];
const names = { 'o/wheel': 'Pulsar Wheel' };
const statusOf = (page) => page.locator('.ticket[data-number="12"] .doing');
const textOf = (page, sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);
const waitText = (page, sel, test, timeout = 30_000) => page.waitForFunction(([s, src, flags]) => new RegExp(src, flags).test(document.querySelector(s)?.textContent ?? ''), [sel, test.source, test.flags], { timeout });
const minutes = (text) => {
  const m = /depuis (?:(\d+) h(?: (\d+))?|(\d+) min)/.exec(text);
  assert.ok(m, `a time in « ${text} »`);
  return m[3] ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2] || 0);
};
// Polls a condition on what GitHub received (no fixed sleep), with a generous limit.
async function until(page, ok, timeout = 30_000) {
  const end = Date.now() + timeout;
  while (!ok()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await page.waitForTimeout(100);
  }
}
// A day in Paris for the branch line, whatever the hour the test runs at.
const parisHour = () => Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Paris' }).format(new Date()));
const dayNight = () => ({ from: (parisHour() + 2) % 24, to: (parisHour() + 4) % 24 });

test('une carte dont le passage attend affiche « En attente de la machine » et qui la tient', async () => {
  const actions = { 'o/r': run(7, 'claude/pdf', step('Machine turn (PR #12)', 'waiting', 5)), 'o/wheel': run(9, 'claude/x', step('Machine turn (PR #629)', 'holding', 3)) };
  await withPanel({ repos, names, issues: [PR], actions, factoryFiles: { 'status.json': status({ [R]: onServer, [W]: onServer }) } }, async ({ page, url }) => {
    await page.goto(url);
    await statusOf(page).waitFor({ timeout: 30_000 });
    await waitText(page, '.ticket[data-number="12"] .doing', /En attente de la machine, tenue par la PR #629 de Pulsar Wheel/);
    assert.equal(await page.locator('.lane-working .ticket[data-number="12"]').count(), 1);
    assert.equal(await page.locator('.lane-yours .ticket[data-number="12"], .you-card .ticket[data-number="12"]').count(), 0);
    assert.equal(await page.locator('.ticket[data-number="12"].blocked, .ticket[data-number="12"] .blocked-tag').count(), 0);
    assert.doesNotMatch(await textOf(page, '.ticket[data-number="12"]'), /Bloqué/);
    // Waiting is not working: the dot is off.
    assert.equal(await page.locator('.ticket[data-number="12"] .doing .dot.on').count(), 0);
  });
});

test('quand le passage démarre, la carte affiche « Contrôles automatiques en cours » et son temps repart de zéro', async () => {
  const events = [{ id: 1, event: 'labeled', label: { name: 'factory:checks' }, issue: { number: 12 }, created_at: ago(50) }];
  const actions = { 'o/r': run(7, 'claude/pdf', step('Machine turn (PR #12)', 'holding', 2)) };
  await withPanel({ repos, names, issues: [PR], events, actions, factoryFiles: { 'status.json': status({ [R]: onServer }) } }, async ({ page, url }) => {
    await page.goto(url);
    await statusOf(page).waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => {
      const m = /depuis (\d+) min/.exec(document.querySelector('.ticket[data-number="12"] .since')?.textContent || '');
      return m && Number(m[1]) < 10;
    }, null, { timeout: 30_000 });
    assert.ok(minutes(await textOf(page, '.ticket[data-number="12"] .since')) < 10);
    assert.match(await statusOf(page).textContent(), /Contrôles automatiques en cours/);
  });
});

test('au-delà d\'une heure la carte le dit', async () => {
  const actions = { 'o/r': run(7, 'claude/pdf', step('Machine turn (PR #12)', 'waiting', 69.6)) };
  await withPanel({ repos, names, issues: [PR], actions, factoryFiles: { 'status.json': status({ [R]: onServer }) } }, async ({ page, url }) => {
    await page.goto(url);
    await statusOf(page).waitFor({ timeout: 30_000 });
    await waitText(page, '.ticket[data-number="12"] .doing', /Attend la machine/);
    assert.match((await statusOf(page).textContent()).trim(), /^Attend la machine depuis 1 h 10/);
  });
});

// The wait's time moves in place, like every time on the board: the card and the branch line keep their node (hover and
// focus kept, nothing redrawn) while the minutes go by.
test('le temps d\'attente avance sans redessiner la carte ni la ligne de la suite', async () => {
  const actions = { 'o/r': { runs: [{ id: 7, status: 'in_progress', head_branch: 'claude/pdf' }, { id: 8, status: 'in_progress', head_branch: 'main' }], jobs: { 7: [job(step('Machine turn (PR #12)', 'waiting', 69.6))], 8: [job(step('Machine turn', 'waiting', 129.6))] } } };
  const factoryFiles = { 'status.json': status({ [R]: onServer }), 'settings.json': { machine: 'dev-server', night: dayNight() } };
  await withPanel({ repos, names, issues: [PR], actions, factoryFiles }, async ({ page, url }) => {
    await page.clock.install();
    await page.goto(url);
    await waitText(page, '.ticket[data-number="12"] .doing', /Attend la machine depuis 1 h 10/);
    await page.locator('.machine-wait').waitFor({ timeout: 30_000 });
    await page.evaluate(() => { document.querySelector('.ticket[data-number="12"]').__kept = true; document.querySelector('.machine-wait').__kept = true; });
    await page.clock.runFor(3 * 60_000);
    await waitText(page, '.ticket[data-number="12"] .doing', /Attend la machine depuis 1 h 1[1-9]/);
    await waitText(page, '.machine-wait', /depuis 2 h 1[1-9]/);
    assert.equal(await page.evaluate(() => document.querySelector('.ticket[data-number="12"]').__kept === true), true, 'the card kept its node');
    assert.equal(await page.evaluate(() => document.querySelector('.machine-wait').__kept === true), true, 'the line kept its node');
  });
});

test('sans qui la tient connu, la carte dit seulement « En attente de la machine »', async () => {
  const actions = { 'o/r': run(7, 'claude/pdf', step('Machine turn (PR #12)', 'waiting', 5)) };
  await withPanel({ repos, names, issues: [PR], actions, factoryFiles: { 'status.json': status({ [R]: onServer, [W]: onServer }) } }, async ({ page, url }) => {
    await page.goto(url);
    await statusOf(page).waitFor({ timeout: 30_000 });
    await waitText(page, '.ticket[data-number="12"] .doing', /En attente de la machine/);
    assert.equal((await statusOf(page).textContent()).trim(), 'En attente de la machine');
  });
});

test('une suite de branche qui attend se voit au-dessus des colonnes', async () => {
  const actions = { 'o/r': run(8, 'main', step('Machine turn', 'waiting', 129.6)) };
  const factoryFiles = { 'status.json': status({ [R]: onServer }), 'settings.json': { machine: 'dev-server', night: dayNight() } };
  await withPanel({ repos, names, issues: [PR], actions, factoryFiles }, async ({ page, url }) => {
    await page.goto(url);
    const line = page.locator('.machine-wait');
    await line.waitFor({ timeout: 30_000 });
    assert.equal((await line.textContent()).trim(), 'La suite de main attend la machine depuis 2 h 10 : les PR passent d\'abord');
    // Its time moves every minute: not a live region, or a screen reader would read it out again every minute.
    assert.equal(await line.getAttribute('role'), null);
    assert.equal(await line.getAttribute('aria-live'), null);
    // Above the lanes.
    assert.equal(await page.evaluate(() => {
      const lane = document.querySelector('.lane-working');
      return Boolean(document.querySelector('.machine-wait').compareDocumentPosition(lane) & Node.DOCUMENT_POSITION_FOLLOWING);
    }), true);
    actions['o/r'] = run(8, 'main', step('Machine turn', 'holding', 1));
    await line.waitFor({ state: 'detached', timeout: 30_000 });
  });
});

// Issue #745: a pass queued on the server before it got almost full goes to its end there (only new tasks go to GitHub),
// and may still wait for its turn: the card keeps saying so, not that its checks run on GitHub's machines.
test('serveur presque plein : un passage déjà en file sur le serveur affiche toujours son attente et qui tient la machine', async () => {
  const full = { machine: 'github', reason: 'full' };
  const actions = { 'o/r': run(7, 'claude/pdf', step('Machine turn (PR #12)', 'waiting', 5)), 'o/wheel': run(9, 'claude/x', step('Machine turn (PR #629)', 'holding', 3)) };
  const st = { ...status({ [R]: full, [W]: full }), disk: { free: 4, low: true, full: true } };
  await withPanel({ repos, names, issues: [PR], actions, factoryFiles: { 'status.json': st } }, async ({ page, url }) => {
    await page.goto(url);
    await statusOf(page).waitFor({ timeout: 30_000 });
    await waitText(page, '.ticket[data-number="12"] .doing', /En attente de la machine, tenue par la PR #629 de Pulsar Wheel/);
    assert.doesNotMatch(await textOf(page, '.ticket[data-number="12"]'), /machines GitHub/);
    // The banner still says the server is almost full.
    await page.locator('#disk-alert').getByText(/presque plein/).waitFor();
  });
});

test('un projet sur les machines GitHub ne lit pas les tâches', async () => {
  const actions = { 'o/r': run(7, 'claude/pdf', step('Machine turn (PR #12)', 'waiting', 5)) };
  await withPanel({ repos, names, issues: [PR], actions, factoryFiles: { 'status.json': status({ [R]: { machine: 'github', reason: 'offline' } }) } }, async ({ page, url, reads }) => {
    await page.goto(url);
    await statusOf(page).waitFor({ timeout: 30_000 });
    // Two board refreshes after the dev server check was read.
    await until(page, () => reads.some((r) => r.endsWith('/contents/status.json')));
    const from = reads.length;
    await until(page, () => reads.slice(from).filter((r) => r === '/repos/o/r/issues/events').length >= 2);
    assert.ok(!reads.some((r) => r.includes('/actions/runs')), 'no read of the runs');
    assert.match(await statusOf(page).textContent(), /Contrôles automatiques en cours/);
  });
  // The runs cannot be read (rate limit, key without Actions right): the card says what it says today, no toast.
  await withPanel({ repos, names, issues: [PR], actions, failing: new Set(['/repos/o/r/actions/runs']), factoryFiles: { 'status.json': status({ [R]: onServer }) } }, async ({ page, url, reads }) => {
    await page.goto(url);
    await statusOf(page).waitFor({ timeout: 30_000 });
    await until(page, () => reads.includes('/repos/o/r/actions/runs'));
    const from = reads.length;
    await until(page, () => reads.slice(from).filter((r) => r === '/repos/o/r/issues/events').length >= 1);
    assert.match(await statusOf(page).textContent(), /Contrôles automatiques en cours/);
    assert.equal((await textOf(page, '#toast')) || '', '');
    assert.equal(await page.locator('.board-error').count(), 0);
  });
});
