// Journey of the repeated-error hunt card (issue #708): the relay opens it alone, the board names it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

test('la carte « Chasse aux erreurs répétées » s\'affiche en travail, sans nouveau bouton', async () => {
  await withPanel({ issues: [issue(12, 'Chasse aux erreurs répétées', ['factory:hunt', 'factory:kept', 'factory:building', 'factory:running'])] }, async ({ page, url }) => {
    await page.goto(url);
    const card = page.locator('section.lane-working .ticket[data-number="12"]');
    await card.waitFor();
    assert.match(await card.textContent(), /Chasse aux erreurs répétées/);
    assert.equal(await card.locator('.kind').textContent(), 'Chasse aux erreurs répétées · demande #12');
    assert.equal(await page.getByRole('button', { name: /Chasse/ }).count(), 0, 'no button launches a hunt');
  });
});
