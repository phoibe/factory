// Issue #870: on a public project the conversations of the Agent tab and the images sent with them live on the
// project's own branches, readable by anyone. A line above the composer says it; a private project shows none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const SERVER = { answer: 'Bien reçu.' };

const openAgent = async (page, url) => {
  await page.goto(url);
  await page.getByRole('tab', { name: 'Agent', exact: true }).click();
  await page.locator('#chat-input').waitFor();
};

test('sur un projet public, l\'onglet « Agent » prévient au-dessus de la zone où l\'on écrit que tout est visible', async () => {
  await withPanel({ publicRepos: ['o/r'], chatServer: SERVER }, async ({ page, url }) => {
    await openAgent(page, url);
    const line = page.locator('#chat-public');
    await line.waitFor({ state: 'visible' });
    assert.match(await line.textContent(), /public/i);
    const [lineBox, formBox] = [await line.boundingBox(), await page.locator('#chat-form').boundingBox()];
    assert.ok(lineBox.y + lineBox.height <= formBox.y + 1, 'the line sits above the composer');
  });
});

test('sur un projet privé, l\'onglet « Agent » n\'affiche aucune ligne d\'avertissement', async () => {
  await withPanel({ chatServer: SERVER }, async ({ page, url }) => {
    await openAgent(page, url);
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#chat-public').isVisible(), false);
  });
});

test('en passant d\'un projet public à un projet privé, la ligne disparaît', async () => {
  await withPanel({ repos: ['o/r', 'o/alpha'], publicRepos: ['o/r'], chatServer: SERVER, viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await page.addInitScript(() => localStorage.setItem('factory.project', 'o/r'));
    await openAgent(page, url);
    await page.locator('#chat-public').waitFor({ state: 'visible' });
    await page.locator('#projects .project-item', { hasText: 'alpha' }).click();
    await page.waitForFunction(() => document.getElementById('project-name').textContent === 'alpha');
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('#chat-input').waitFor();
    await page.locator('#chat-public').waitFor({ state: 'hidden' });
  });
});

for (const width of [320, 390]) {
  test(`à ${width} px de large, la ligne d'un projet public reste entière, sans défilement de côté`, async () => {
    await withPanel({ publicRepos: ['o/r'], chatServer: SERVER, viewport: { width, height: 740 } }, async ({ page, url }) => {
      await page.goto(url);
      await page.getByRole('tab', { name: 'Agent', exact: true }).click();
      // On a phone the tab may open on the list: a new conversation shows the composer.
      if (!(await page.locator('#chat-input').isVisible())) await page.locator('#chat-new').click();
      const line = page.locator('#chat-public');
      await line.waitFor({ state: 'visible' });
      const cut = await line.evaluate((n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1);
      assert.equal(cut, false);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    });
  });
}
