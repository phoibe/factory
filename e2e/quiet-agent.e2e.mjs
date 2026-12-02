// Issue #674: a card waiting for the owner whose agent stopped without taking off its lock. Past 30 minutes without a
// sign of life, the board shows the owner's turn (« Ok ») instead of « Un agent travaille ».
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const recette = { ...issue(570, 'Imprimer la liste', ['factory:feature', 'factory:acceptance', 'factory:running'], { pull_request: { url: 'https://api.github.com/repos/o/r/pulls/570' }, html_url: 'https://github.com/o/r/pull/570', body: 'Closes #562' }), comments: 1 };
const session = (min) => [{ id: 1, user: { login: 'github-actions[bot]' }, author_association: 'NONE', created_at: ago(60), updated_at: ago(min),
  body: `<!-- factory-session -->\n<!-- factory-agent -->\nDernier lancement de l'agent : **mise à jour de la branche**. [Voir ce qu'il fait](https://claude.ai/code/session_x)\n<!-- factory-alive ${ago(min)} -->` }];
const lane = (page, n) => page.locator(`.ticket[data-number="${n}"]`).evaluate((t) => t.closest('section')?.getAttribute('aria-label') || '');

test('une recette dont l\'agent ne donne plus signe de vie depuis 40 min est à vous : « Ok », pas « Un agent travaille »', async () => {
  await withPanel({ issues: [recette], comments: { 570: session(40) } }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('.ticket.yours[data-number="570"] button.go').waitFor();
    assert.deepEqual((await page.locator('.ticket.yours[data-number="570"]').locator('a.button, button').allTextContents()).map((t) => t.trim()).slice(0, 1), ['Ok']);
    assert.doesNotMatch(await page.locator('.ticket[data-number="570"]').textContent(), /Un agent travaille/);
    assert.match(await lane(page, 570), /vous/i);
  });
});

test('une recette dont l\'agent a donné signe de vie il y a 5 min reste « Un agent travaille »', async () => {
  await withPanel({ issues: [recette], comments: { 570: session(5) } }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('.ticket[data-number="570"] a.session').waitFor();
    assert.match(await page.locator('.ticket[data-number="570"]').textContent(), /Un agent travaille/);
    assert.equal(await page.locator('.ticket.yours[data-number="570"]').count(), 0);
  });
});
