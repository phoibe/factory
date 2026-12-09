// Journeys of issue #745: the dev server's free space in the panel (settings line, banner, card mention).
// The panel only reads the check's status.json (`disk` = { free, low, full }, `reason: 'full'` per project).
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';
import { repoKey } from '../panel/machine.mjs';

const H = await repoKey(1);
// Same widths as e2e/phone-widths.e2e.mjs (WIDTHS), not imported: importing that file would run its journeys here.
const WIDTHS = [320, 360, 375, 390];
const recent = () => new Date(Date.now() - 5 * 60_000).toISOString();
// The check's file, a few minutes old; `reason` is this project's state in it.
const status = (disk, reason = 'online') => ({ key: 'ok', checkedAt: recent(), ...(disk ? { disk } : {}), projects: { [H]: { machine: reason === 'online' ? 'dev-server' : 'github', reason } } });
const LOW = (free) => ({ free, low: true, full: false });
const FULL = (free) => ({ free, low: true, full: true });
const BANNER_LOW = (n) => `Serveur de dev : ${n} % de place libre.`;
const BANNER_FULL = (n) => `Serveur de dev presque plein : ${n} % de place libre. Les tâches passent sur les machines GitHub.`;
const CARD = 'serveur de dev presque plein : contrôles sur les machines GitHub';
// One card at the checks, one being built.
const ISSUES = [
  issue(5, 'Exporter la liste en PDF', ['factory:feature', 'factory:checks']),
  issue(6, 'Trier les commandes par date', ['factory:feature', 'factory:building', 'factory:running']),
];
const banner = (page) => page.locator('#disk-alert');
const cardOf = (page, n) => page.locator(`#board .ticket[data-number="${n}"]`);

const openSettings = async (page, url) => {
  await page.goto(url);
  await page.getByRole('tab', { name: 'Paramètres' }).click();
  await page.getByText('Avancé', { exact: true }).click();
  await page.getByRole('group', { name: 'Machine des tâches', exact: true }).waitFor();
};
// The 15-minute read of the check, run on demand (as in e2e/machine.e2e.mjs).
const roundOnDemand = () => { const real = window.setTimeout; window.setTimeout = (fn, ms, ...rest) => { if (ms === 15 * 60_000) window.runnerRound = fn; return real(fn, ms, ...rest); }; };
const statusReads = (reads) => reads.filter((r) => r.endsWith('/contents/status.json')).length;
const roundOf = (page, reads) => async () => {
  const before = statusReads(reads);
  await page.waitForFunction(() => typeof window.runnerRound === 'function');
  await page.evaluate(() => window.runnerRound());
  for (let i = 0; i < 100 && statusReads(reads) === before; i++) await page.waitForTimeout(50);
};
// The check was read and its answer used: a banner absent then is really absent.
const settled = async (page, reads) => {
  for (let i = 0; i < 100 && statusReads(reads) < 1; i++) await page.waitForTimeout(50);
  assert.ok(statusReads(reads) >= 1, 'the check was read');
  await cardOf(page, 5).waitFor();
  await page.waitForTimeout(300);
};

test('le panneau affiche la place libre du serveur de dev', async () => {
  await withPanel({ factoryFiles: { 'status.json': status({ free: 42, low: false, full: false }) } }, async ({ page, url }) => {
    await openSettings(page, url);
    await page.getByText('Serveur de dev : en ligne, 42 % de place libre.').waitFor();
  });
});

test('sans relevé, le panneau affiche place libre inconnue et aucun bandeau', async () => {
  await withPanel({ issues: ISSUES, factoryFiles: { 'status.json': status(null) } }, async ({ page, url, reads }) => {
    await openSettings(page, url);
    await page.getByText('Serveur de dev : en ligne, place libre inconnue.').waitFor();
    await page.getByRole('tab', { name: 'Suivi' }).click();
    await settled(page, reads);
    assert.equal(await banner(page).isHidden(), true);
    assert.equal(await page.getByText(CARD).count(), 0);
  });
});

test('sous 15 %, le bandeau s\'affiche avec le chiffre', async () => {
  await withPanel({ issues: ISSUES, factoryFiles: { 'status.json': status(LOW(12)) } }, async ({ page, url }) => {
    await page.goto(url);
    await banner(page).getByText(BANNER_LOW(12), { exact: true }).waitFor();
    assert.equal(await banner(page).getAttribute('role'), 'status');
    // Only the sentence: no button, no help line.
    assert.equal(await banner(page).locator('a, button').count(), 0);
    assert.equal(await page.getByText(CARD).count(), 0);
  });
});

test('sous 5 %, le bandeau dit presque plein et la carte en contrôles l\'indique', async () => {
  await withPanel({ issues: ISSUES, factoryFiles: { 'status.json': status(FULL(4), 'full') } }, async ({ page, url }) => {
    await page.goto(url);
    await banner(page).getByText(BANNER_FULL(4), { exact: true }).waitFor();
    await cardOf(page, 5).getByText(CARD, { exact: true }).waitFor();
    assert.equal(await cardOf(page, 6).getByText(CARD).count(), 0);
  });
});

test('à 7 % la mention reste, au-dessus de 10 % elle disparaît et le bandeau garde le chiffre', async () => {
  const factoryFiles = { 'status.json': status(FULL(4), 'full') };
  await withPanel({ issues: ISSUES, factoryFiles }, async ({ page, url, reads }) => {
    await page.addInitScript(roundOnDemand);
    await page.goto(url);
    await cardOf(page, 5).getByText(CARD, { exact: true }).waitFor();
    const round = roundOf(page, reads);
    factoryFiles['status.json'] = status(FULL(7), 'full');
    await round();
    await banner(page).getByText(BANNER_FULL(7), { exact: true }).waitFor();
    assert.equal(await cardOf(page, 5).getByText(CARD, { exact: true }).count(), 1);
    factoryFiles['status.json'] = status(LOW(11));
    await round();
    await banner(page).getByText(BANNER_LOW(11), { exact: true }).waitFor();
    await cardOf(page, 5).getByText(CARD).waitFor({ state: 'detached' });
    await cardOf(page, 5).waitFor();
  });
});

test('au-dessus de 15 %, le bandeau disparaît', async () => {
  const factoryFiles = { 'status.json': status(LOW(12)) };
  await withPanel({ issues: ISSUES, factoryFiles }, async ({ page, url, reads }) => {
    await page.addInitScript(roundOnDemand);
    await page.goto(url);
    await banner(page).getByText(BANNER_LOW(12), { exact: true }).waitFor();
    factoryFiles['status.json'] = status({ free: 22, low: false, full: false });
    await roundOf(page, reads)();
    await banner(page).waitFor({ state: 'hidden' });
    assert.equal((await banner(page).textContent()).trim(), '');
  });
});

test('le bandeau tient sur téléphone de 320 à 390 px', async () => {
  // The longest banner: « presque plein » without a figure.
  await withPanel({ issues: ISSUES, factoryFiles: { 'status.json': status(FULL(null), 'full') } }, async ({ page, url }) => {
    await page.setViewportSize({ width: WIDTHS[0], height: 800 });
    await page.goto(url);
    await banner(page).getByText('Serveur de dev presque plein : place libre inconnue. Les tâches passent sur les machines GitHub.', { exact: true }).waitFor();
    const note = cardOf(page, 5).getByText(CARD, { exact: true });
    await note.waitFor();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      assert.ok(fits, `no sideways scroll at ${width} px`);
      for (const [name, loc] of [['banner', banner(page)], ['card note', note]]) {
        const [scroll, client] = await loc.evaluate((e) => [e.scrollWidth, e.clientWidth]);
        assert.ok(scroll <= client, `the ${name} is not cut at ${width} px (${scroll} > ${client})`);
      }
    }
  });
});

test('se déconnecter retire le bandeau', async () => {
  await withPanel({ issues: ISSUES, factoryFiles: { 'status.json': status(LOW(12)) } }, async ({ page, url }) => {
    await page.goto(url);
    await banner(page).getByText(BANNER_LOW(12), { exact: true }).waitFor();
    await page.evaluate(() => document.getElementById('logout').click());
    await page.locator('#login').waitFor({ state: 'visible' });
    assert.equal(await banner(page).evaluate((e) => e.hidden), true);
    // The next session reads the check again and shows its own banner (nothing kept from the previous one).
    await page.locator('#token').fill('test');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await banner(page).getByText(BANNER_LOW(12), { exact: true }).waitFor();
  });
});
