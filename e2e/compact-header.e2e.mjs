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

// Issue #985: with « Déclarer stable » shown, the buttons no longer fitted between 601 and 1200 px: « Se déconnecter » was cut.
test('de 601 à 1280 px, tous les boutons de la barre du haut restent entiers et cliquables, « Déclarer stable » compris', async () => {
  const stable = { ahead_by: 2, commits: [{ commit: { message: 'Un (#1)' } }, { commit: { message: 'Deux (#2)' } }] };
  await withPanel({ ...desktop, stable, repos: ['o/r', 'o/s'] }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#stable').waitFor();
    for (const width of [601, 700, 768, 1024, 1100, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForFunction(() => [...document.querySelectorAll('.top nav > :not([hidden])')].every((b) => {
        const r = b.getBoundingClientRect(), top = document.querySelector('.top').getBoundingClientRect();
        return r.left >= top.left && r.right <= top.right && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }), null, { timeout: 5000 }).catch(() => assert.fail(`un bouton de la barre est coupé à ${width} px`));
    }
  });
});

test('« 1 modification d\'écart » garde ses espaces autour du chiffre', async () => {
  const deploy = { deployments: [{ id: 1, sha: 'a', environment: 'Production' }], statuses: { 1: [{ state: 'success' }] }, compare: { commits: [{ sha: 's1' }] },
    pulls: [{ number: 11, title: 'Mode sombre', merge_commit_sha: 's1', merged_at: '2026-11-08T10:00:00Z', head: { ref: 'claude/issue-11-x' }, body: 'Closes #11' }] };
  await withPanel({ ...desktop, deploy }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#prod-gap .num').waitFor();
    const gaps = await page.locator('#prod-gap .num').evaluate((n) => {
      const edge = (node, side) => { const r = document.createRange(); const t = node.data; const i = side === 'end' ? t.trimEnd().length - 1 : t.length - t.trimStart().length; r.setStart(node, i); r.setEnd(node, i + 1); return r.getBoundingClientRect(); };
      const box = n.getBoundingClientRect();
      return [box.left - edge(n.previousSibling, 'end').right, edge(n.nextSibling, 'start').left - box.right];
    });
    for (const gap of gaps) assert.ok(gap >= 2, `espaces de ${gaps.join(' et ')} points`);
  });
});

test('« Détail » reste sous le doigt quand il ouvre les étapes de la traversée', async () => {
  const traversal = { entries: [{ issue: 1, mergedAt: '2026-12-01T10:00:00Z', minutes: 40, stages: { queue: 2, build: 24, checks: 10, merge: 4 } }] };
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await withPanel({ viewport, traversal }, async ({ page, url }) => {
      await page.goto(url);
      const detail = page.getByText('Détail', { exact: true });
      await detail.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const before = await detail.boundingBox();
      await detail.click();
      await page.locator('#traversal-stages li').first().waitFor();
      const after = await detail.boundingBox();
      assert.ok(Math.abs(after.x - before.x) < 2 && Math.abs(after.y - before.y) < 2, `« Détail » a bougé à ${viewport.width} px`);
      await detail.click();
      await page.locator('#traversal-stages li').first().waitFor({ state: 'hidden' });
    });
  }
});
