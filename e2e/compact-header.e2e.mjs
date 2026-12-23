// Journeys of issue #924: the project header shrinks to the name with « Plus », then one line of states.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const desktop = { viewport: { width: 1280, height: 800 }, homepages: { 'o/r': 'https://r.example' } };

test('sur ordinateur, l\'en-tête du projet tient en moins de 150 points de haut, sans « Nouvelle fonctionnalité » ni « Signaler un bug »', async () => {
  await withPanel(desktop, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.waitForSelector('#suite-state');
    const height = await page.locator('.project-head').evaluate((n) => n.getBoundingClientRect().height);
    assert.ok(height < 150, `en-tête de ${height} points`);
    assert.equal(await page.locator('#new-feature, #new-bug').count(), 0);
    assert.equal(await page.getByText('Nouvelle fonctionnalité').count(), 0);
    assert.equal(await page.getByText('Signaler un bug').count(), 0);
  });
});

test('sur ordinateur, « Plus » est fermé et contient Review générale, Amélioration UI et Stack technique', async () => {
  await withPanel(desktop, async ({ page, url }) => {
    await page.goto(url);
    const summary = page.locator('#more > summary');
    await summary.waitFor();
    assert.equal(await page.getByRole('button', { name: 'Review générale' }).isVisible(), false, 'menu fermé au départ');
    await summary.click();
    await page.getByRole('button', { name: 'Review générale' }).waitFor();
    const items = (await page.locator('#more-menu > button:not([hidden])').allTextContents()).map((t) => t.trim());
    assert.deepEqual(items, ['Review générale', 'Amélioration UI', 'Stack technique']);
    const box = await page.locator('#more-menu').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 1280, 'le menu reste dans l\'écran');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#more').open);
    await summary.click();
    await page.getByRole('tab', { name: 'Suivi' }).click();
    await page.waitForFunction(() => !document.querySelector('#more').open);
  });
});

test('sur ordinateur, le nom et « Plus » sont sur la même ligne, et les états avec les liens tiennent sur deux lignes au plus', async () => {
  await withPanel(desktop, async ({ page, url }) => {
    await page.goto(url);
    await page.waitForSelector('#suite-state');
    await page.locator('#site').waitFor();
    const mid = (s) => page.locator(s).evaluate((n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; });
    assert.ok(Math.abs(await mid('#project-name') - await mid('#more > summary')) < 12, 'le nom et « Plus » côte à côte');
    assert.ok(Math.abs(await mid('#project-sub') - await mid('#suite-state')) < 4, 'les états sur la même ligne');
    const meta = await page.locator('.head-meta').evaluate((n) => n.getBoundingClientRect().height);
    assert.ok(meta < 56, `états et liens sur ${meta} points de haut`);
    assert.ok(await page.locator('.head-meta #issues-link').isVisible(), 'les liens sont dans la ligne des états');
  });
});

test('sur téléphone, « Mise en production » et « Plus » ont leur ligne sous le nom, quel que soit le nombre en attente', async () => {
  await withPanel({ config: { production: 'approval' }, viewport: { width: 390, height: 844 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#release').waitFor();
    await page.evaluate(() => document.fonts.ready);
    const box = (s) => page.locator(s).evaluate((n) => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, mid: r.top + r.height / 2 }; });
    const name = await box('#project-switch');
    const release = await box('#release');
    assert.ok(release.top >= name.bottom - 1, 'Mise en production sous le nom');
    assert.ok(Math.abs(release.mid - (await box('#more > summary')).mid) < 2, 'Plus à côté de Mise en production');
  });
});

test('sur téléphone, sans « Mise en production », le nom et « Plus » sont sur la même ligne', async () => {
  await withPanel({ viewport: { width: 320, height: 700 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#more > summary').waitFor();
    const mid = (s) => page.locator(s).evaluate((n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; });
    assert.ok(Math.abs(await mid('#project-switch') - await mid('#more > summary')) < 12);
  });
});

test('au clavier, Échap dans « Plus » referme le menu et rend la main au bouton « Plus »', async () => {
  await withPanel(desktop, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#more > summary').waitFor();
    await page.locator('#more > summary').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#more').open);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#more').open);
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#more > summary')), true);
  });
});
