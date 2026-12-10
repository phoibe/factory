// Issue #783: in « Paramètres » › « Ce projet », an orange warning names each suite of the project that takes the dev
// server without waiting its turn, with « Demander la correction » (the relay opens the card) or the card's link.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';
import { repoKey } from '../panel/machine.mjs';
import { ALIGN_MARKER, ALIGN_TITLE } from '../scripts/lib/machine-suites.mjs';

// As e2e/phone-widths.e2e.mjs (not imported: its own tests would run here too).
const WIDTHS = [320, 360, 375, 390];
const R = await repoKey(1); // o/r
const B = await repoKey(2); // o/b
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const onServer = { machine: 'dev-server', reason: 'online' };
const status = (projects) => ({ key: 'ok', checkedAt: ago(1), projects });
const SETTINGS = { machine: 'dev-server' };
// A finished run of a branch suite and its one job on the dev server, with or without its turn.
const suiteRun = (id, name, file, branch = 'main') => ({ id, name, path: `.github/workflows/${file}`, event: 'push', head_branch: branch, status: 'completed', conclusion: 'success' });
const serverJob = (turn) => ({ id: 1, labels: ['self-hosted', 'linux'], runner_name: 'dev-1', status: 'completed', conclusion: 'success',
  steps: [{ name: 'Set up job', conclusion: 'success' }, ...(turn ? [{ name: 'Machine turn', conclusion: 'success' }] : []), { name: 'Run tests', conclusion: 'success' }] });
const suites = (id, name, file, turn = false) => ({ runs: [suiteRun(id, name, file)], jobs: { [id]: [serverJob(turn)] } });
const LINE = (name) => `Les tests « ${name} » de main de ce projet prennent le serveur sans attendre leur tour`;
const ASK = 'Demander la correction';
const WAITING = 'La demande va s\'ouvrir dans ce projet d\'ici une minute.';

const card = (n, extra) => issue(n, ALIGN_TITLE, ['factory:feature', 'factory:queued'], { body: `${ALIGN_MARKER}\n<!-- factory-decided -->\nLes suites attendent leur tour.`, ...extra });
const box = (page) => page.locator('#suites-alert');
// The board reads the open requests again (it keeps doing so while « Paramètres » is shown): a later point every
// decision taken before it has gone through.
async function nextBoardRead(page, reads) {
  const from = reads.length;
  await until(page, () => reads.slice(from).includes('/repos/o/r/issues'));
}
// Every request the panel sent, with its query (the fixture's `reads` keeps the path only).
const recorder = (page) => {
  const urls = [];
  page.on('request', (r) => urls.push(r.url()));
  return urls;
};
const suiteReads = (urls, full) => urls.filter((u) => u.includes(`/repos/${full}/actions/workflows?`) || (u.includes(`/repos/${full}/actions/workflows/`) && u.includes('/runs?')));
async function openRules(page, url) {
  await page.goto(url);
  await page.getByRole('tab', { name: 'Paramètres' }).click();
  await page.locator('#stage-plan').waitFor({ timeout: 30_000 });
}
// Polls a condition on what GitHub received (no fixed sleep), with a generous limit.
async function until(page, ok, timeout = 30_000) {
  const end = Date.now() + timeout;
  while (!ok()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await page.waitForTimeout(100);
  }
}

test('une suite de main qui prend le serveur sans son tour est signalée dans « Ce projet », avec le bouton', async () => {
  const actions = { 'o/r': suites(21, 'Tests', 'tests.yml') };
  const issues = [];
  await withPanel({ actions, issues, factoryFiles: { 'settings.json': SETTINGS, 'status.json': status({ [R]: onServer }) } }, async ({ page, url, writes }) => {
    await openRules(page, url);
    await box(page).waitFor({ timeout: 30_000 });
    assert.equal(await box(page).getAttribute('role'), 'status');
    assert.deepEqual(await box(page).locator('p.runner-alert-text').allTextContents(), [LINE('Tests')]);
    // Inside « Ce projet », after « Demandes en parallèle » and before « Avancé ».
    const order = await page.evaluate(() => [...document.querySelectorAll('#rules-project ~ *')].map((e) => e.id || e.className || e.tagName));
    assert.ok(order.indexOf('suites-alert') > -1 && order.indexOf('suites-alert') < order.indexOf('advanced'), order.join(', '));
    assert.ok(await page.evaluate(() => {
      const legends = [...document.querySelectorAll('section[aria-labelledby="rules-project"] > fieldset > legend')].map((l) => l.closest('fieldset'));
      const parallel = legends.find((f) => f.querySelector('legend').textContent === 'Demandes en parallèle');
      return Boolean(parallel && (parallel.compareDocumentPosition(document.getElementById('suites-alert')) & Node.DOCUMENT_POSITION_FOLLOWING));
    }));
    const button = box(page).getByRole('button', { name: ASK, exact: true });
    await button.click();
    await box(page).getByText(WAITING, { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await box(page).getByRole('button', { name: ASK }).count(), 0);
    const asks = writes.filter((w) => w.method === 'POST' && w.path === '/repos/o/r/actions/workflows/factory.yml/dispatches');
    assert.equal(asks.length, 1);
    assert.deepEqual(asks[0].body, { ref: 'main', inputs: { payload: '{"alignSuites":true}' } });
    // The relay opens the card: its link replaces the sentence, « Paramètres » still on screen.
    issues.push(card(30));
    await box(page).getByRole('link', { name: 'Correction demandée : #30', exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await box(page).getByText(WAITING).count(), 0);
    assert.equal(await page.getByRole('tab', { name: 'Paramètres' }).getAttribute('aria-selected'), 'true');
  });
});

test('sans carte ouverte dix minutes après la demande, le bouton revient', async () => {
  const actions = { 'o/r': suites(21, 'Tests', 'tests.yml') };
  await withPanel({ actions, factoryFiles: { 'settings.json': SETTINGS, 'status.json': status({ [R]: onServer }) } }, async ({ page, url }) => {
    await page.clock.install();
    await openRules(page, url);
    await box(page).getByRole('button', { name: ASK, exact: true }).click();
    await box(page).getByText(WAITING, { exact: true }).waitFor({ timeout: 30_000 });
    await page.clock.fastForward('09:00');
    await page.clock.runFor(31_000); // the board's next reads
    assert.equal(await box(page).getByText(WAITING).count(), 1, 'still waiting before ten minutes');
    await page.clock.fastForward('01:30');
    await page.clock.runFor(31_000);
    await box(page).getByRole('button', { name: ASK, exact: true }).waitFor({ timeout: 30_000 });
  });
});

test('l\'avertissement disparaît quand la suite, à son lancement suivant, a attendu son tour', async () => {
  const actions = { 'o/r': suites(21, 'Tests', 'tests.yml') };
  await withPanel({ actions, factoryFiles: { 'settings.json': SETTINGS, 'status.json': status({ [R]: onServer }) } }, async ({ page, url }) => {
    await page.clock.install();
    await openRules(page, url);
    await box(page).waitFor({ timeout: 30_000 });
    actions['o/r'] = { runs: [suiteRun(22, 'Tests', 'tests.yml'), suiteRun(21, 'Tests', 'tests.yml')], jobs: { 22: [serverJob(true)], 21: [serverJob(false)] } };
    await page.clock.fastForward('05:30');
    await page.clock.runFor(31_000);
    await box(page).waitFor({ state: 'detached', timeout: 30_000 });
  });
});

test('une correction déjà demandée remplace le bouton par son lien ; celle d\'un inconnu non', async () => {
  const actions = { 'o/r': suites(21, 'Tests', 'tests.yml') };
  const factoryFiles = { 'settings.json': SETTINGS, 'status.json': status({ [R]: onServer }) };
  await withPanel({ actions, factoryFiles, issues: [card(30)] }, async ({ page, url }) => {
    await openRules(page, url);
    const link = box(page).getByRole('link', { name: 'Correction demandée : #30', exact: true });
    await link.waitFor({ timeout: 30_000 });
    assert.equal(await link.getAttribute('href'), 'https://github.com/o/r/issues/30');
    assert.equal(await box(page).getByRole('button', { name: ASK }).count(), 0);
  });
  await withPanel({ actions, factoryFiles, issues: [card(31, { user: { login: 'z' }, author_association: 'NONE' })] }, async ({ page, url }) => {
    await openRules(page, url);
    await box(page).getByRole('button', { name: ASK, exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await box(page).getByRole('link', { name: /Correction demandée/ }).count(), 0);
  });
});

test('aucun avertissement pour un projet public, case décochée, sur les machines GitHub, ou dont la suite a attendu son tour', async () => {
  const flagged = { 'o/r': suites(21, 'Tests', 'tests.yml') };
  const factoryFiles = { 'settings.json': SETTINGS, 'status.json': status({ [R]: onServer }) };
  const cases = [
    ['public', { publicRepos: ['o/r'] }],
    ['case décochée', { config: { reserveMachine: false } }],
    ['machines GitHub', { config: { machine: 'github' } }],
  ];
  for (const [what, options] of cases) {
    await withPanel({ actions: flagged, factoryFiles, ...options }, async ({ page, url, reads }) => {
      const urls = recorder(page);
      const statusRead = page.waitForResponse((r) => r.url().includes('/repos/phoibe/factory/contents/status.json'), { timeout: 30_000 });
      await openRules(page, url);
      await statusRead;
      await nextBoardRead(page, reads);
      assert.equal(await box(page).count(), 0, what);
      assert.deepEqual(suiteReads(urls, 'o/r'), [], what);
    });
  }
  // A suite that waited its turn: read, nothing to say.
  await withPanel({ actions: { 'o/r': suites(21, 'Tests', 'tests.yml', true) }, factoryFiles }, async ({ page, url, reads }) => {
    const jobs = page.waitForResponse((r) => r.url().includes('/repos/o/r/actions/runs/21/jobs'), { timeout: 30_000 });
    await openRules(page, url);
    await jobs;
    await nextBoardRead(page, reads);
    assert.equal(await box(page).count(), 0);
  });
});

test('changer de projet pendant la lecture n\'affiche rien sur l\'autre projet', async () => {
  const actions = { 'o/r': suites(21, 'Tests r', 'tests.yml'), 'o/b': suites(41, 'Tests b', 'ci.yml') };
  const factoryFiles = { 'settings.json': SETTINGS, 'status.json': status({ [R]: onServer, [B]: onServer }) };
  const slowReads = [[/\/repos\/o\/r\/actions\/workflows\/\d+\/runs\?/, 3000]];
  await withPanel({ repos: ['o/r', 'o/b'], actions, factoryFiles, slowReads }, async ({ page, url }) => {
    const urls = recorder(page);
    await page.addInitScript(() => localStorage.setItem('factory.project', 'o/r'));
    await openRules(page, url);
    await until(page, () => suiteReads(urls, 'o/r').length > 0);
    const done = page.waitForResponse((r) => r.url().includes('/repos/o/r/actions/runs/21/jobs'), { timeout: 30_000 });
    await page.locator('#projects .project-item[data-repo="o/b"]').click();
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    // Watches « Paramètres » while o/r's read ends: its warning is never drawn here.
    await page.evaluate(() => {
      window.suitesSeen = [];
      new MutationObserver(() => { const t = document.getElementById('suites-alert')?.textContent; if (t) window.suitesSeen.push(t); })
        .observe(document.getElementById('rules'), { childList: true, subtree: true, characterData: true });
    });
    await box(page).getByText(LINE('Tests b'), { exact: true }).waitFor({ timeout: 30_000 });
    await done;
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const seen = await page.evaluate(() => window.suitesSeen);
    assert.ok(seen.every((t) => !t.includes('Tests r')), seen.join('\n'));
    assert.deepEqual(await box(page).locator('p.runner-alert-text').allTextContents(), [LINE('Tests b')]);
  });
});

test('sur téléphone, de 320 à 390 px, l\'avertissement et son bouton se lisent en entier', async () => {
  const name = 'Tests-de-bout-en-bout-sur-le-serveur-de-dev-avec-un-nom-tres-long';
  const actions = { 'o/r': suites(21, name, 'tests.yml') };
  await withPanel({ actions, factoryFiles: { 'settings.json': SETTINGS, 'status.json': status({ [R]: onServer }) }, viewport: { width: WIDTHS[0], height: 800 }, device: { hasTouch: true, isMobile: true } }, async ({ page, url }) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await openRules(page, url);
      await box(page).getByRole('button', { name: ASK }).waitFor({ timeout: 30_000 });
      const m = await page.evaluate(() => {
        const b = document.getElementById('suites-alert');
        const r = b.getBoundingClientRect();
        const inside = [...b.querySelectorAll('*')].every((e) => { const x = e.getBoundingClientRect(); return x.left >= r.left - 0.5 && x.right <= r.right + 0.5; });
        const cut = [...b.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible').length;
        return { scroll: document.documentElement.scrollWidth, inside, cut, right: r.right };
      });
      assert.ok(m.scroll <= width, `sideways scroll at ${width} px: ${m.scroll}`);
      assert.ok(m.right <= width, `box past the screen at ${width} px`);
      assert.ok(m.inside, `text out of the box at ${width} px`);
      assert.equal(m.cut, 0, `text cut at ${width} px`);
    }
  });
});
