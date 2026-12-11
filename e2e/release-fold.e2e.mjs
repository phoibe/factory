// Journeys of issue #430: a finished « Mise en production » folds its list of changes behind « N modifications ».
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const approval = { production: 'approval' };
const note = (data) => `<!-- factory-release ${JSON.stringify(data)} -->`;
const botComment = (body) => ({ body, user: { login: 'github-actions[bot]' }, author_association: 'NONE' });
const titles = ['Capital max alloué', 'Réserve automatique', 'Review générale', 'Historique en clair', 'Sauvegarde hors site', 'Tableaux au téléphone', 'Quota d\'ordres', 'Sommaire à portée', 'Rafraîchir sans relancer'];
const prs = titles.map((title, i) => ({ number: 100 + i, title }));
const closedRelease = issue(50, 'Mise en production', ['factory:production'], { state: 'closed', closed_at: '2026-11-09T12:00:00Z', comments: 1, body: '' });
const liveNote = (list) => ({ 50: [botComment(note({ state: 'live', version: '0.19.0', prs: list, site: 'https://site.example' }))] });
const doneCard = (page) => page.locator('.lane-done .ticket', { hasText: 'Mise en production' }).first();

test('la carte « Mise en production » terminée affiche « 9 modifications » sans la liste', async () => {
  await withPanel({ config: approval, closed: [closedRelease], comments: liveNote(prs) }, async ({ page, url }) => {
    await page.goto(url);
    const done = doneCard(page);
    await done.getByText('En ligne ✅').waitFor();
    await done.getByText('9 modifications').waitFor();
    assert.equal(await done.getByText('Capital max alloué').isVisible(), false);
    await done.getByText('Version 0.19.0').waitFor();
    await done.getByRole('link', { name: /Voir le site en ligne/ }).waitFor();
  });
});

test('cliquer sur « 9 modifications » déplie la liste, un second clic la replie', async () => {
  await withPanel({ config: approval, closed: [closedRelease], comments: liveNote(prs) }, async ({ page, url }) => {
    await page.goto(url);
    const done = doneCard(page);
    const toggle = done.getByText('9 modifications');
    await toggle.click();
    for (const t of titles) await done.getByText(t).waitFor();
    await toggle.click();
    await done.getByText('Capital max alloué').waitFor({ state: 'hidden' });
  });
});

test('une seule modification : le lien dit « 1 modification » et la liste est repliée', async () => {
  await withPanel({ config: approval, closed: [closedRelease], comments: liveNote(prs.slice(0, 1)) }, async ({ page, url }) => {
    await page.goto(url);
    const done = doneCard(page);
    await done.getByText('1 modification', { exact: true }).waitFor();
    assert.equal(await done.getByText('Capital max alloué').isVisible(), false);
  });
});

test('au clavier, Tab puis Entrée déplie la liste', async () => {
  await withPanel({ config: approval, closed: [closedRelease], comments: liveNote(prs) }, async ({ page, url }) => {
    await page.goto(url);
    const done = doneCard(page);
    await done.getByText('9 modifications').waitFor();
    await done.getByRole('link', { name: 'Mise en production' }).focus();
    await page.keyboard.press('Tab');
    assert.match(await page.evaluate(() => document.activeElement?.textContent), /^9 modifications\b/);
    await page.keyboard.press('Enter');
    await done.getByText('Capital max alloué').waitFor();
  });
});

test('la carte repliée garde la même hauteur avec 1 ou 9 modifications', async () => {
  const height = async (list) => {
    let h;
    await withPanel({ config: approval, viewport: { width: 390, height: 844 }, closed: [closedRelease], comments: liveNote(list) }, async ({ page, url }) => {
      await page.goto(url);
      await doneCard(page).locator('summary').waitFor();
      h = (await doneCard(page).boundingBox()).height;
    });
    return h;
  };
  const [one, nine] = [await height(prs.slice(0, 1)), await height(prs)];
  assert.ok(Math.abs(nine - one) <= 1, `1 modification: ${one}px, 9 modifications: ${nine}px`);
});

test('une carte ouverte reste ouverte quand le tableau se redessine (changement de projet aller-retour)', async () => {
  await withPanel({ config: approval, repos: ['o/r', 'o/alpha'], closed: [closedRelease], comments: liveNote(prs), repoIssues: { 'o/alpha': [issue(70, 'Carte alpha', ['factory:feature', 'factory:queued'])] } }, async ({ page, url }) => {
    await page.addInitScript(() => localStorage.setItem('factory.project', 'o/r'));
    await page.goto(url);
    await doneCard(page).getByText('9 modifications').click();
    await doneCard(page).getByText('Capital max alloué').waitFor();
    await page.locator('#projects .project-item', { hasText: 'alpha' }).click();
    await page.locator('.ticket', { hasText: 'Carte alpha' }).waitFor();
    await page.locator('#projects .project-item[data-repo="o/r"]').click();
    await doneCard(page).getByText('9 modifications').waitFor();
    await doneCard(page).getByText('Capital max alloué').waitFor({ timeout: 3000 });
  });
});

test('« Voir le site en ligne » se clique sans ouvrir la carte GitHub à la place', async () => {
  await withPanel({ config: approval, closed: [closedRelease], comments: liveNote(prs) }, async ({ page, url }) => {
    await page.goto(url);
    // trial: Playwright checks that nothing else (the card's own link) would catch the click.
    await doneCard(page).getByRole('link', { name: /Voir le site en ligne/ }).click({ trial: true, timeout: 5000 });
  });
});

// Issue #689: « Version X » sits on the line of « N modifications », in grey after a dot; only the count is underlined.
const sameLine = async (card) => {
  const count = await card.getByText('9 modifications').boundingBox();
  const version = await card.getByText('Version 0.19.0').boundingBox();
  assert.ok(Math.abs((count.y + count.height / 2) - (version.y + version.height / 2)) <= 2, `« 9 modifications » à ${count.y}px, « Version » à ${version.y}px`);
  assert.ok(version.x > count.x + count.width, '« Version » à droite de « 9 modifications »');
};

test('« Version 0.19.0 » est sur la même ligne que « 9 modifications », repliée comme dépliée', async () => {
  await withPanel({ config: approval, closed: [closedRelease], comments: liveNote(prs) }, async ({ page, url }) => {
    await page.goto(url);
    const done = doneCard(page);
    await done.getByText('Version 0.19.0').waitFor();
    await sameLine(done);
    assert.match(await done.locator('summary').textContent(), /^9 modifications\s*·\s*Version 0\.19\.0$/);
    await done.getByText('9 modifications').click();
    await done.getByText('Capital max alloué').waitFor();
    await sameLine(done);
  });
});

test('au survol de la ligne, seul « 9 modifications » se souligne, la version reste en gris ; la ligne entière déplie la liste', async () => {
  await withPanel({ config: approval, closed: [closedRelease], comments: liveNote(prs) }, async ({ page, url }) => {
    await page.goto(url);
    const done = doneCard(page);
    await done.locator('summary').hover();
    const line = (t) => done.getByText(t).evaluate((n) => ({ deco: getComputedStyle(n).textDecorationLine, color: getComputedStyle(n).color }));
    const [count, version, meta] = [await line('9 modifications'), await line('Version 0.19.0'), await done.getByText('En ligne ✅').locator('..').locator('.when').evaluate((n) => getComputedStyle(n).color)];
    assert.equal(count.deco, 'underline');
    assert.equal(version.deco, 'none');
    assert.equal(version.color, meta, 'la version a le gris des textes secondaires');
    await done.getByText('Version 0.19.0').click({ timeout: 5000 });
    await done.getByText('Capital max alloué').waitFor({ timeout: 3000 });
  });
});

test('une mise en production sans numéro de version affiche seulement « 9 modifications »', async () => {
  const noVersion = { 50: [botComment(note({ state: 'live', prs, site: 'https://site.example' }))] };
  await withPanel({ config: approval, closed: [closedRelease], comments: noVersion }, async ({ page, url }) => {
    await page.goto(url);
    const done = doneCard(page);
    await done.getByText('9 modifications').waitFor();
    assert.equal(await done.locator('summary').textContent(), '9 modifications');
    assert.equal(await done.getByText(/Version/).count(), 0);
  });
});

test('une mise en production sans liste de modifications garde « Version 0.19.0 » seule sur sa ligne', async () => {
  await withPanel({ config: approval, closed: [closedRelease], comments: liveNote([]) }, async ({ page, url }) => {
    await page.goto(url);
    const done = doneCard(page);
    await done.getByText('Version 0.19.0').waitFor();
    assert.equal(await done.locator('summary').count(), 0);
    assert.equal(await done.getByText('Version 0.19.0').evaluate((n) => n.textContent), 'Version 0.19.0');
  });
});
