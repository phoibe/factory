// Issue #770: the board keeps the remaining time itself. Past the expected end, a card says how much longer it should
// take (never « nouvelle estimation en cours »), and its step line names the agent's phase from the factory's comment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
let id = 0;
const ev = (number, event, label, min) => ({ id: ++id, event, label: { name: label }, issue: { number }, created_at: ago(min) });
const BUILDING = ['factory:feature', 'factory:building', 'factory:running'];
const session = (login, association) => ({
  id: ++id, user: { login }, author_association: association, created_at: ago(300), updated_at: ago(2), html_url: 'u',
  body: `<!-- factory-session -->\n<!-- factory-agent -->\nDernier lancement de l'agent : **Construction**.\n<!-- factory-alive ${ago(1)} -->\n<!-- factory-phase relecture ${ago(2)} -->`,
});

test('une construction plus longue que prévu dit combien de temps il reste encore, et sa phase', async () => {
  const late = issue(5, 'Exporter en PDF', BUILDING, { comments: 1 });
  const other = issue(6, 'Ajouter un compte', BUILDING, { comments: 1 });
  const events = [ev(5, 'labeled', 'factory:building', 300), ev(5, 'labeled', 'factory:running', 300),
    ev(6, 'labeled', 'factory:building', 5), ev(6, 'labeled', 'factory:running', 5)];
  const comments = { 5: [session('github-actions[bot]', 'NONE')], 6: [session('intrus', 'NONE')] };
  await withPanel({ issues: [late, other], events, comments }, async ({ page, url }) => {
    await page.goto(url);
    const card = page.locator('.ticket[data-number="5"]');
    await card.locator('.eta', { hasText: 'Plus long que prévu' }).waitFor({ timeout: 15_000 });
    const eta = await card.locator('.eta').innerText();
    assert.match(eta, /Plus long que prévu · encore environ \d/);
    assert.doesNotMatch(eta, /nouvelle estimation/);
    await card.locator('.step-name', { hasText: 'Construction · relecture' }).waitFor({ timeout: 15_000 });
    // A stranger's comment carrying the same note: no phase on that card.
    const step = page.locator('.ticket[data-number="6"] .step-name');
    await step.waitFor();
    assert.doesNotMatch(await step.innerText(), /Construction ·/);
    assert.doesNotMatch(await page.locator('.ticket[data-number="6"] .eta').innerText(), /Plus long que prévu/);
  });
});

// Review of #770: the size of a finished request is read on every page of its comments, until an empty one, whatever
// count the list announced (it can be behind).
test('la taille d\'une demande terminée se lit sur toutes les pages de ses messages', async () => {
  const done = issue(20, 'Ancienne demande', ['factory:feature'], { state: 'closed', comments: 100 });
  const filler = Array.from({ length: 101 }, (_, i) => ({ id: 1000 + i, user: { login: 'o' }, author_association: 'OWNER', created_at: ago(400 - i), updated_at: ago(400 - i), html_url: 'u', body: 'message' }));
  filler[100] = { ...filler[100], user: { login: 'github-actions[bot]' }, author_association: 'NONE', body: '<!-- factory-agent -->\n<!-- factory-estimate size=large min=40 max=60 -->' };
  await withPanel({ issues: [issue(5, 'Exporter en PDF', BUILDING)], closed: [done], comments: { 20: filler }, events: [] }, async ({ page, url, reads }) => {
    await page.goto(url);
    const path = '/repos/o/r/issues/20/comments';
    for (let i = 0; i < 150 && reads.filter((p) => p === path).length < 2; i++) await page.waitForTimeout(100);
    assert.ok(reads.filter((p) => p === path).length >= 2, `pages read: ${reads.filter((p) => p === path).length}`);
  });
});
