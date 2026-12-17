// Issue #858: a first message still being answered while the owner went to another project and came back stays in the
// conversation list, « L'agent réfléchit », until its answer arrives there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const repos = ['o/r', 'o/alpha'];
const repoIssues = { 'o/alpha': [issue(2, 'Carte du projet alpha', ['factory:feature', 'factory:queued'])] };
const pick = (page, name) => page.locator('#projects .project-item', { hasText: name }).click();
const items = (page) => page.locator('#chat-items');

test('je lance une conversation, je vais sur un autre projet et je reviens : elle est dans la liste, l\'agent réfléchit, puis sa réponse arrive', async () => {
  await withPanel({ repos, repoIssues, issues: [issue(1, 'Carte du projet r', ['factory:feature', 'factory:queued'])], chatServer: { delay: 4000, answer: 'Bien reçu.' }, viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await page.addInitScript(() => localStorage.setItem('factory.project', 'o/r'));
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('#chat-input').fill('Bonjour agent');
    await page.locator('#chat-send').click();
    await page.locator('#chat-messages').getByText('Bonjour agent').waitFor();
    await pick(page, 'alpha');
    await page.waitForFunction(() => document.getElementById('project-name').textContent === 'alpha');
    await pick(page, 'r');
    await page.waitForFunction(() => document.getElementById('project-name').textContent === 'r');
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    const row = items(page).locator('li', { hasText: 'Bonjour agent' });
    await row.waitFor({ timeout: 3000 });
    assert.match(await row.textContent(), /L'agent réfléchit/);
    // The answer arrives: the row stays, no longer thinking.
    await page.waitForFunction(() => {
      const li = [...document.querySelectorAll('#chat-items li')].find((n) => n.textContent.includes('Bonjour agent'));
      return li && !li.textContent.includes('L\'agent réfléchit');
    }, null, { timeout: 15000 });
    assert.equal(await items(page).locator('li', { hasText: 'Bonjour agent' }).count(), 1);
    assert.deepEqual(errors, []);
  });
});
