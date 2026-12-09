// Issue #754: a checks stage the guard started again says « Relancée automatiquement à … (essai 2 sur 3) » on its card,
// in place of the time line, for the PR's current commit only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';
import { writeFrozen, frozenLine } from '../panel/frozen.mjs';

const HEAD = 'a'.repeat(40);
const AT = Date.parse('2026-12-09T20:43:00Z');
const NOTE = { kind: 'checks', sha: HEAD, tries: 2, at: AT, started: true };
const checksPr = (head) => issue(12, 'Partager une recette', ['factory:feature', 'factory:checks'], {
  body: writeFrozen('Corrige #3', NOTE), pull_request: { url: 'https://api.github.com/repos/o/r/pulls/12' },
  html_url: 'https://github.com/o/r/pull/12', head: { sha: head },
});

test('une carte de contrôles relancée dit « Relancée automatiquement à … (essai 2 sur 3) » au lieu de son délai', async () => {
  await withPanel({ issues: [checksPr(HEAD)] }, async ({ page, url }) => {
    await page.goto(url);
    const eta = page.locator('.ticket[data-number="12"] .eta', { hasText: 'Relancée automatiquement' });
    await eta.waitFor();
    const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    assert.equal(await eta.textContent(), frozenLine(NOTE, zone));
    assert.match(await eta.textContent(), /^Relancée automatiquement à \d{2}h\d{2} \(essai 2 sur 3\)$/);
    assert.doesNotMatch(await page.locator('.ticket[data-number="12"]').textContent(), /Plus long que prévu/);
    assert.equal(await page.locator('.ticket[data-number="12"] .doing').textContent(), 'Contrôles automatiques en cours');
  });
});

test('après un nouveau commit, l\'ancienne relance n\'est plus affichée', async () => {
  await withPanel({ issues: [checksPr('b'.repeat(40))] }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('.ticket[data-number="12"] .eta').waitFor();
    // The head was read: the card is drawn with what it says.
    await page.waitForFunction(() => performance.getEntriesByType('resource').some((r) => /\/pulls\/12$/.test(r.name)));
    await page.locator('.ticket[data-number="12"]').waitFor();
    assert.doesNotMatch(await page.locator('.ticket[data-number="12"]').textContent(), /Relancée automatiquement/);
  });
});
