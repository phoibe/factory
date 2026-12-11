// A card blocked while it waits for another request's merge (issue #298).
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const block = (waits, min = 0) => ({ id: 1, body: `<!-- factory-agent -->\nJe dois attendre la fusion.\n<!-- factory-waits-for ${waits.map((n) => `#${n}`).join(' ')} -->`, user: { login: 'o' }, created_at: ago(min), html_url: 'https://github.com/o/r/issues/5#issuecomment-1' });
const blocked = issue(5, 'Exporter en PDF', ['factory:feature', 'factory:building', 'factory:blocked'], { comments: 1 });
// Issue #722: a waited request whose title holds `<` and `&` (drawn as text, never as markup).
const waited = issue(12, 'Comptes <b> & rôles', []);
let id = 0;
const ev = (event, label, min, number = 5) => ({ id: ++id, event, label: { name: label }, issue: { number }, created_at: ago(min) });
// « depuis 2 h 18 » → 138, « depuis 5 min » → 5.
const minutes = (text) => {
  const m = /depuis (?:(\d+) h(?: (\d+))?|(\d+) min)/.exec(text);
  assert.ok(m, `a time in « ${text} »`);
  return m[3] ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2] || 0);
};

test('une carte qui attend une autre demande est dans « En file d\'attente » et affiche « En attente de la n° 12 · titre », « Construction à venir » et « Repart seule dès sa fusion »', async () => {
  const events = [ev('labeled', 'factory:building', 160), ev('labeled', 'factory:running', 160), ev('unlabeled', 'factory:running', 138), ev('labeled', 'factory:blocked', 138)];
  await withPanel({ issues: [blocked, waited], comments: { 5: [block([12], 139)] }, events }, async ({ page, url }) => {
    await page.goto(url);
    const c = page.locator('.ticket[data-number="5"]');
    await c.locator('.waits').waitFor();
    assert.equal(await c.locator('.waits').textContent(), 'En attente de la n° 12 · Comptes <b> & rôles');
    assert.match(await c.locator('.step-name').textContent(), /Construction à venir$/);
    assert.match(await c.locator('.eta').textContent(), /Repart seule dès sa fusion/);
    assert.equal(await c.getByText('Bloqué', { exact: true }).count(), 0, 'no « Bloqué » tag');
    assert.equal(await page.locator('section.lane-yours .ticket[data-number="5"]').count(), 0, 'nothing for the owner to do');
    assert.equal(await page.locator('section.lane-queued .ticket[data-number="5"]').count(), 1);
    // « depuis … » counts from the start of the wait, not from the start of the step (160 min ago).
    await page.waitForFunction(() => /^depuis 2 h/.test(document.querySelector('.ticket[data-number="5"] .since')?.textContent || ''), null, { timeout: 15_000 });
    const since = minutes(await c.locator('.since').textContent());
    assert.ok(since >= 137 && since < 150, `depuis ${since} min`);
  });
});

test('un clic sur le numéro ouvre la demande attendue dans un nouvel onglet', async () => {
  await withPanel({ issues: [blocked, waited], comments: { 5: [block([12])] } }, async ({ page, url }) => {
    await page.goto(url);
    const link = page.locator('.ticket[data-number="5"] .waits a.wait-link');
    await link.waitFor();
    assert.equal(await link.textContent(), 'n° 12');
    assert.match(await link.getAttribute('rel'), /noopener/);
    const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    await popup.waitForURL(/\/o\/r\/issues\/12$/, { waitUntil: 'commit' });
  });
});

test('une carte qui attend plusieurs demandes affiche « En attente des n° 12 et 15 », chaque numéro cliquable', async () => {
  await withPanel({ issues: [blocked], comments: { 5: [block([12, 15])] } }, async ({ page, url }) => {
    await page.goto(url);
    const c = page.locator('.ticket[data-number="5"]');
    await c.locator('.waits').waitFor();
    assert.equal(await c.locator('.waits').textContent(), 'En attente des n° 12 et 15');
    const hrefs = await c.locator('.waits a.wait-link').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    assert.equal(hrefs.length, 2);
    assert.match(hrefs[0], /\/issues\/12$/);
    assert.match(hrefs[1], /\/issues\/15$/);
    assert.match(await c.locator('.eta').textContent(), /dès leur fusion/);
    assert.equal(await page.locator('section.lane-yours .ticket[data-number="5"]').count(), 0, 'nothing for the owner to do');
  });
  await withPanel({ issues: [blocked], comments: { 5: [block([12, 15, 18])] } }, async ({ page, url }) => {
    await page.goto(url);
    const waits = page.locator('.ticket[data-number="5"] .waits');
    await waits.waitFor();
    assert.equal(await waits.textContent(), 'En attente des n° 12, 15 et 18');
    assert.equal(await waits.locator('a.wait-link').count(), 3);
  });
});

test('une carte bloquée sans lien de dépendance reste « Bloqué » et vous attend', async () => {
  const plain = { ...block([12]), body: '<!-- factory-agent -->\nJ\'ai une question.' };
  await withPanel({ issues: [blocked], comments: { 5: [plain] } }, async ({ page, url }) => {
    await page.goto(url);
    const c = page.locator('section.lane-yours .ticket[data-number="5"]');
    await c.waitFor();
    assert.equal(await c.locator('.blocked-tag').textContent(), 'Bloqué');
  });
});
