// Journeys of issue #993: on a phone, only the first orange warning shows above the project; the others fold behind a line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';
import { repoKey } from '../panel/machine.mjs';

const H1 = await repoKey(1);
// Same widths as e2e/phone-widths.e2e.mjs (WIDTHS), not imported: importing that file would run its journeys here.
const WIDTHS = [320, 360, 375, 390];
const phone = { width: 390, height: 844 };
// Three warnings: « atlas » not seen by the dev server, the wake-up stopped, the deploy runner of « r » missing.
const three = () => ({
  repos: ['o/r', 'o/atlas'], config: { commands: { deploy: './deploy.sh' } }, wake: { minutes: 60 },
  issues: [issue(2, 'Le bouton Envoyer reste grisé après une erreur', ['factory:bug', 'factory:blocked'])],
  factoryFiles: { 'status.json': { key: 'ok', general: 'dev-server', checkedAt: new Date(Date.now() - 5 * 60_000).toISOString(), projects: { [H1]: { machine: 'dev-server', reason: 'online', deploy: 'missing' } } } },
});
const IDS = ['runner-alert', 'disk-alert', 'wake-alert', 'deploy-alert'];
const THREE = IDS.filter((id) => id !== 'disk-alert'); // the warnings of three()
const more = (page) => page.locator('#more-alerts');
const visible = (page) => page.evaluate((ids) => ids.filter((id) => document.getElementById(id).getClientRects().length > 0), IDS);
// The warnings the panel wants shown, folded or not.
const present = (page, ids) => page.waitForFunction(([all, want]) => all.filter((id) => !document.getElementById(id).hidden).join() === want.join(), [IDS, ids], { timeout: 15000 });
const label = (page, text) => page.waitForFunction((want) => document.getElementById('more-alerts').textContent.replace(/\u00a0/g, ' ').trim() === want, text, { timeout: 15000 });
const open = async (page, url, ids = THREE) => { await page.goto(url); await present(page, ids); };
const wakeAgain = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('sur téléphone, trois avertissements : le premier seul, puis « 2 autres avertissements », et « À vous de jouer » reste visible', async () => {
  await withPanel({ ...three(), viewport: phone }, async ({ page, url }) => {
    await open(page, url);
    await label(page, '2 autres avertissements');
    assert.deepEqual(await visible(page), ['runner-alert']);
    const title = page.locator('.lane-yours h2');
    await title.waitFor();
    const box = await title.boundingBox();
    assert.ok(box.y + box.height <= phone.height, `« À vous de jouer » ends at ${box.y + box.height}px`);
    const [first, line] = [await page.locator('#runner-alert').boundingBox(), await more(page).boundingBox()];
    assert.ok(line.y >= first.y + first.height, 'the line stands under the first warning');
    assert.ok(line.height >= 44, 'the line is easy to touch');
  });
});

test('un appui montre les autres avertissements, avec leurs boutons ; un second les replie', async () => {
  await withPanel({ ...three(), viewport: phone }, async ({ page, url, writes }) => {
    await open(page, url);
    await more(page).click();
    assert.deepEqual(await visible(page), THREE);
    assert.equal(await more(page).getAttribute('aria-expanded'), 'true');
    await page.locator('#wake-alert').getByRole('button', { name: 'Relancer' }).click();
    await page.locator('#wake-alert').getByText(/relancé/).waitFor();
    assert.equal(writes.filter((w) => w.path.endsWith('/wake.yml/dispatches')).length, 1);
    await more(page).click();
    assert.deepEqual(await visible(page), ['runner-alert']);
    assert.equal(await more(page).getAttribute('aria-expanded'), 'false');
  });
});

test('dépliée, la ligne le reste quand un avertissement disparaît puis revient, et le nombre suit', async () => {
  const options = { ...three(), viewport: phone };
  await withPanel(options, async ({ page, url }) => {
    await open(page, url);
    await more(page).click();
    options.wake.minutes = 1;
    await wakeAgain(page);
    await label(page, '1 autre avertissement');
    assert.deepEqual(await visible(page), ['runner-alert', 'deploy-alert']);
    options.wake.minutes = 60;
    await wakeAgain(page);
    await label(page, '2 autres avertissements');
    assert.deepEqual(await visible(page), THREE);
  });
});

test('quand le premier avertissement disparaît, le suivant prend sa place, et seul il n’a pas de ligne', async () => {
  const options = { ...three(), repos: ['o/r'], viewport: phone };
  await withPanel(options, async ({ page, url }) => {
    await open(page, url, ['wake-alert', 'deploy-alert']);
    await label(page, '1 autre avertissement');
    assert.deepEqual(await visible(page), ['wake-alert']);
    await more(page).focus();
    options.wake.minutes = 1;
    await wakeAgain(page);
    await present(page, ['deploy-alert']);
    await more(page).waitFor({ state: 'hidden' });
    assert.deepEqual(await visible(page), ['deploy-alert']);
  });
});

test('un avertissement qui arrive au-dessus déplace la ligne sans lui faire perdre le focus', async () => {
  const options = { ...three(), wake: { minutes: 1 }, viewport: phone };
  options.factoryFiles['status.json'].disk = { free: 12, low: true, full: false };
  options.repos = ['o/r'];
  await withPanel(options, async ({ page, url }) => {
    await open(page, url, ['disk-alert', 'deploy-alert']);
    await label(page, '1 autre avertissement');
    await more(page).focus();
    // The warning of a project the dev server does not see comes first in the page: the line moves under it.
    await page.evaluate(() => { const box = document.getElementById('runner-alert'); box.textContent = 'avertissement'; box.hidden = false; });
    await label(page, '2 autres avertissements');
    assert.deepEqual(await visible(page), ['runner-alert']);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'more-alerts');
  });
});

test("dans l'onglet « Agent », ni avertissement ni ligne", async () => {
  await withPanel({ ...three(), viewport: phone }, async ({ page, url }) => {
    await open(page, url);
    await page.getByRole('tab', { name: 'Agent' }).click();
    await more(page).waitFor({ state: 'hidden' });
    await page.getByRole('tab', { name: 'Suivi' }).click();
    await more(page).waitFor();
  });
});

test('se déconnecter replie la ligne', async () => {
  await withPanel({ ...three(), viewport: phone }, async ({ page, url }) => {
    await open(page, url);
    await more(page).click();
    await page.evaluate(() => document.getElementById('logout').click());
    await page.locator('#login').waitFor();
    assert.equal(await more(page).getAttribute('aria-expanded'), 'false');
  });
});

test('de 320 à 390 px, repliée ou dépliée, la ligne tient et rien ne défile de côté', async () => {
  await withPanel({ ...three(), viewport: phone }, async ({ page, url }) => {
    await open(page, url);
    await label(page, '2 autres avertissements');
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      for (const state of ['folded', 'unfolded']) {
        const wide = await page.evaluate(() => [document.documentElement, document.getElementById('more-alerts')].filter((n) => n.scrollWidth > n.clientWidth).length);
        assert.equal(wide, 0, `${width}px, ${state}`);
        await more(page).click();
      }
    }
  });
});

test('sur ordinateur, tous les avertissements restent affichés, sans ligne', async () => {
  await withPanel({ ...three(), viewport: { width: 1280, height: 900 } }, async ({ page, url }) => {
    await open(page, url);
    assert.deepEqual(await visible(page), THREE);
    assert.equal(await more(page).isVisible(), false);
  });
});
