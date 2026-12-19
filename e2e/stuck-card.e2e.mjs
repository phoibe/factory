// Issue #792: a card the stuck-card detector turned red shows « Bloquée depuis … » with its reason, in red, and the line
// goes once the card moves again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const MIN = 60_000;

test('une carte bloquée est rouge et dit depuis quand, pourquoi et quoi faire', async () => {
  const stuck = { 5: { sig: 's', since: Date.now() - 80 * MIN, red: true, reason: 'agent', told: true } };
  const issues = [issue(5, 'Exporter en PDF', ['factory:feature', 'factory:building']), issue(6, 'Mode sombre', ['factory:feature', 'factory:building'])];
  await withPanel({ issues, stuck }, async ({ page, url }) => {
    await page.goto(url);
    const line = page.locator('.ticket[data-number="5"] .eta.stuck');
    await line.waitFor({ timeout: 30_000 });
    assert.match((await line.textContent()).replace(/\u00a0/g, ' ').trim(), /^Bloquée depuis 1 h 2\d : l'agent s'est arrêté sans finir\. Écrivez « réessaie » sur la carte\.$/);
    assert.equal(await page.locator('.ticket[data-number="5"].blocked').count(), 1, 'the card is red');
    assert.equal(await page.locator('.ticket[data-number="6"] .eta.stuck').count(), 0, 'the other card is not');
    assert.equal(await page.locator('.ticket[data-number="6"].blocked').count(), 0);
  });
});
