// Journeys of issue #959: the board says when the factory's regular wake-up has stopped, and starts it again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const RUNS = '/repos/phoibe/factory/actions/workflows/wake.yml/runs';
const DISPATCH = '/repos/phoibe/factory/actions/workflows/wake.yml/dispatches';
const banner = (page) => page.locator('#wake-alert');
const button = (page) => banner(page).getByRole('button', { name: 'Relancer' });
// Coming back to the tab reads the wake-up again.
const comeBack = async (page) => {
  const read = page.waitForResponse((r) => r.url().includes(RUNS));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await (await read).finished();
};
const opened = async (page, url) => {
  const read = page.waitForResponse((r) => r.url().includes(RUNS));
  await page.goto(url);
  await (await read).finished();
  await page.waitForTimeout(100); // one drawing after the answer, for the « nothing shows » checks
};

test('réveil arrêté depuis plus de 30 minutes : le bandeau le dit sur tout écran, et « Relancer » le fait repartir', async () => {
  const wake = { minutes: 31 };
  await withPanel({ wake }, async ({ page, url, writes }) => {
    await opened(page, url);
    await banner(page).getByText(/Le réveil régulier de la factory est arrêté/).waitFor();
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    assert.equal(await banner(page).isVisible(), true);
    await button(page).dblclick();
    await banner(page).getByText(/relancé/).waitFor();
    assert.deepEqual(writes.filter((w) => w.path === DISPATCH).map((w) => w.body), [{ ref: 'main' }]);
    assert.equal(await button(page).count(), 0);
    assert.equal(await banner(page).evaluate((b) => b.contains(document.activeElement)), true, 'the focus stays in the banner');
    wake.minutes = 1;
    await comeBack(page);
    await banner(page).waitFor({ state: 'hidden' });
  });
});

test('pas de bandeau avant 30 minutes, ni quand GitHub ne répond pas', async () => {
  for (const wake of [{ minutes: 29 }, { fail: true }]) {
    await withPanel({ wake }, async ({ page, url }) => {
      await opened(page, url);
      assert.equal(await banner(page).isHidden(), true, JSON.stringify(wake));
    });
  }
});

test('une réponse manquée de GitHub laisse le bandeau tel quel', async () => {
  const wake = { minutes: 60 };
  await withPanel({ wake }, async ({ page, url }) => {
    await opened(page, url);
    await button(page).waitFor();
    wake.fail = true;
    await comeBack(page);
    await page.waitForTimeout(100);
    assert.equal(await button(page).isVisible(), true);
  });
});

test('un « Relancer » refusé le dit et reste possible', async () => {
  await withPanel({ wake: { minutes: 60 }, forbidden: new Set([DISPATCH]) }, async ({ page, url }) => {
    await opened(page, url);
    await button(page).click();
    await page.locator('#toast.show').waitFor();
    await page.waitForFunction(() => !document.querySelector('#wake-alert button').disabled);
    assert.equal(await button(page).isVisible(), true);
  });
});

test('se déconnecter efface le bandeau', async () => {
  await withPanel({ wake: { minutes: 60 } }, async ({ page, url }) => {
    await opened(page, url);
    await button(page).waitFor();
    await page.evaluate(() => document.getElementById('logout').click());
    await page.locator('#login').waitFor();
    assert.equal(await banner(page).evaluate((b) => b.hidden && !b.textContent), true);
  });
});
