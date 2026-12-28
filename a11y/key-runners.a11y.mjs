// Accessibility of the « À sécuriser » warning (issue #734): « Paramètres » with « Avancé » open and the warning shown,
// in the light and the dark theme, at the desktop width and at phone width. A violation fails the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { withPanel } from '../e2e/fixture.mjs';
import { repoKey } from '../panel/machine.mjs';

const require = createRequire(import.meta.url);
const axeSource = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
const H = await repoKey(1);
const SECURE = "À sécuriser : relancez la commande d'installation sur le serveur";
const factoryFiles = { 'status.json': { key: 'ok', projects: { [H]: { machine: 'dev-server', reason: 'online', toSecure: true } } } };

const showWarning = async (page, url) => {
  await page.goto(url);
  await page.getByRole('tab', { name: 'Paramètres' }).click();
  await page.getByText('Avancé', { exact: true }).click();
  const section = page.getByRole('group', { name: 'Machine des tâches', exact: true });
  await section.getByText(SECURE, { exact: true }).waitFor({ timeout: 15000 });
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  return section;
};

for (const colorScheme of ['light', 'dark']) {
  for (const [width, height, where] of [[1280, 800, 'ordinateur'], [360, 740, 'téléphone']]) {
    test(`l'avertissement « À sécuriser » est accessible (thème ${colorScheme === 'light' ? 'clair' : 'sombre'}, ${where}) et ne fait pas défiler la page de côté`, async () => {
      await withPanel({ factoryFiles, device: { colorScheme }, viewport: { width, height } }, async ({ page, url }) => {
        const section = await showWarning(page, url);
        await page.evaluate(axeSource);
        const { violations } = await page.evaluate(() => axe.run());
        assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.length} node(s) — ${v.nodes[0].target.join(' ')}`), []);
        const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
        assert.ok(scroll <= client, `the page scrolls sideways: ${scroll} > ${client}`);
        // The page clips what sticks out (overflow-x: clip): the box and all it holds must also fit on the screen.
        const outside = await section.locator('.runner-alert').evaluate((box) => [box, ...box.querySelectorAll('*')]
          .filter((n) => n.getBoundingClientRect().right > document.documentElement.clientWidth || (n.tagName === 'PRE' && n.scrollWidth > n.clientWidth))
          .map((n) => n.className || n.tagName));
        assert.deepEqual(outside, [], 'the warning box fits on the screen');
        // The copy button has a name and is reached with the keyboard, tabbing on from the « Avancé » summary.
        const button = section.getByRole('button', { name: /Copier la commande/ });
        assert.equal(await button.count(), 1);
        await page.locator('summary', { hasText: 'Avancé' }).focus();
        let reached = false;
        for (let i = 0; i < 60 && !reached; i++) {
          await page.keyboard.press('Tab');
          reached = await button.evaluate((b) => document.activeElement === b);
        }
        assert.ok(reached, 'the copy button is reached with Tab');
      });
    });
  }
}

// Issue #958: the deploy runner's banner, above the project.
for (const colorScheme of ['light', 'dark']) {
  test(`l'avertissement du runner de mise en ligne est accessible (thème ${colorScheme === 'light' ? 'clair' : 'sombre'})`, async () => {
    const files = { 'status.json': { key: 'ok', checkedAt: new Date().toISOString(), projects: { [H]: { machine: 'dev-server', reason: 'online', deploy: 'missing' } } } };
    await withPanel({ config: { commands: { deploy: './deploy.sh' } }, factoryFiles: files, device: { colorScheme }, viewport: { width: 360, height: 740 } }, async ({ page, url }) => {
      await page.goto(url);
      await page.locator('#deploy-alert pre').waitFor({ timeout: 15000 });
      await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
      await page.evaluate(axeSource);
      const { violations } = await page.evaluate(() => axe.run());
      assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes[0].target.join(' ')}`), []);
    });
  });
}
