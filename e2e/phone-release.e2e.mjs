// Journeys of issue #343: on a phone, « Mise en production » takes the top line next to « Plus » (« Nouvelle fonctionnalité » left with issue #924).
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const approval = { production: 'approval' };
const phone = { width: 390, height: 844 };
const pending = [
  issue(11, 'Ajout du mode sombre', ['factory:awaiting-production'], { state: 'closed', pull_request: { merged_at: '2026-11-08T10:00:00Z' } }),
  issue(12, 'Correction du menu', ['factory:awaiting-production'], { state: 'closed', pull_request: { merged_at: '2026-11-08T11:00:00Z' } }),
];
const top = (page, sel) => page.locator(sel).evaluate((n) => Math.round(n.getBoundingClientRect().top));

test('sur téléphone, « Mise en production » et « Plus » tiennent sur une seule ligne en haut', async () => {
  await withPanel({ config: approval, viewport: phone }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#release').waitFor();
    assert.equal(await top(page, '#release'), await top(page, '#more > summary'));
  });
});

test('avec ou sans modifications en attente, le premier « go » reste à la même place', async () => {
  const heights = [];
  for (const awaiting of [[], pending]) {
    await withPanel({ config: approval, awaiting, viewport: phone }, async ({ page, url }) => {
      await page.goto(url);
      await page.locator('#release').waitFor();
      if (awaiting.length) await page.getByRole('button', { name: 'Mise en production (2)' }).waitFor();
      // One line of buttons: the release button and « Plus » share the top line.
      assert.equal(await top(page, '#release'), await top(page, '#more > summary'));
      heights.push(await page.locator('.actions').evaluate((n) => Math.round(n.getBoundingClientRect().bottom)));
    });
  }
  assert.equal(heights[0], heights[1]);
  assert.equal(heights.length, 2);
});

test('sur téléphone, un projet sans mise en production a son nom et « Plus » sur la même ligne', async () => {
  await withPanel({ viewport: phone }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#more > summary').waitFor();
    assert.equal(await page.locator('#release').isVisible(), false);
    const mid = (sel) => page.locator(sel).evaluate((n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; });
    assert.ok(Math.abs(await mid('#project-switch') - await mid('#more > summary')) < 12);
  });
});

test('sur ordinateur, « Mise en production » est juste avant « Plus », sur la même ligne', async () => {
  await withPanel({ config: approval, viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#release').waitFor();
    assert.equal(await page.evaluate(() => document.getElementById('release').nextElementSibling?.id), 'more');
    assert.equal(await top(page, '#release'), await top(page, '#more > summary'));
  });
});

// Review #865: on a short phone screen, « Plus » opens whole inside the screen (it scrolls inside), « Se déconnecter »
// never half under the bottom edge.
test('sur un téléphone peu haut, le menu « Plus » tient dans l\'écran', async () => {
  await withPanel({ config: approval, awaiting: pending, viewport: { width: 360, height: 560 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#more > summary').click();
    await page.locator('#more-menu #logout').waitFor();
    // The menu is fitted on its « toggle » event, which comes a moment after the click: wait for it instead of measuring once.
    const fits = () => document.getElementById('more-menu').getBoundingClientRect().bottom <= innerHeight;
    const fitted = await page.waitForFunction(fits, null, { timeout: 5000 }).then(() => true, () => false);
    const { bottom, height } = await page.evaluate(() => ({ bottom: document.getElementById('more-menu').getBoundingClientRect().bottom, height: innerHeight }));
    assert.ok(fitted, `le menu finit à ${bottom} px sur ${height}`);
  });
});
