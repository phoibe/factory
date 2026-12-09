// Journeys of issue #711: the « Qualité » block at the end of the « Consommation » page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const DAY = 24 * 3600e3;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const merged = (ref, days, extra = {}) => ({ number: Math.floor(Math.random() * 1e6), state: 'closed', merged_at: ago(days), updated_at: ago(days), head: { ref, repo: { full_name: extra.repo || 'o/r' } }, body: extra.body ?? '' });
const bug = (association, days = 0) => ({ number: Math.floor(Math.random() * 1e6), created_at: ago(days), author_association: association, labels: [{ name: 'factory:bug' }], body: 'x' });
const endNote = (n, rounds) => `# Note de fin de demande #${n}\n\n- Relecture : ${rounds} tour${rounds > 1 ? 's' : ''}.`;

// o/r: two requests delivered this week (3 and 1 rounds), a member's bug and an outsider's, a hunt that saw 2 rules
// come back. o/s: one request this week (1 round), no bug.
const R = () => ({
  pulls: [merged('claude/issue-12-export', 0), merged('claude/issue-13-fix', 0),
    merged('claude/issue-20-hunt', 0, { body: 'Résumé\n<!-- factory-rules-returned n=2 -->' })],
  bugs: [bug('OWNER'), bug('NONE')],
  notes: { 12: endNote(12, 3), 13: endNote(13, 1) },
});
const S = () => ({ pulls: [merged('claude/issue-4-x', 0, { repo: 'o/s' })], bugs: [], notes: { 4: endNote(4, 1) } });

// One run of the « Consommation » records, so that the page's own table shows.
const at = new Date(Date.now() - 2 * 3600e3);
const USAGE = { 'o/r': { [at.toISOString().slice(0, 7)]: { v: 1, runs: { s0: {
  at: at.toISOString(), issue: 1, stage: 'build', size: 'medium', tasks: [{ type: 'code', kind: 'build', model: 'claude-opus-5-5', effort: 'medium' }],
  use: [[at.toISOString().slice(0, 13), 0, 'claude-opus-5-5', 0, 0, 0, 0, 100_000]],
} } } } };

const openUsage = async (page, url) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Réglages généraux' }).click();
  await page.locator('#general:not([aria-busy])').waitFor();
  await page.getByRole('button', { name: 'Voir la consommation' }).click();
  await page.getByRole('heading', { name: 'Consommation', level: 1 }).waitFor();
  await page.locator('#usage:not([aria-busy])').waitFor();
  await page.locator('#quality:not([aria-busy])').waitFor();
};
// The three figures of a row (0: this week), as shown.
const figures = (page, row) => page.locator('#quality tbody tr').nth(row).locator('td').evaluateAll((c) => c.map((x) => x.innerText.trim()));
const noCodeWords = async (page) => assert.doesNotMatch(await page.locator('#usage-view').innerText(), /\b(null|undefined|NaN)\b/);

test('la page Consommation montre un bloc Qualité avec les trois chiffres, par semaine', async () => {
  await withPanel({ repos: ['o/r', 'o/s'], quality: { 'o/r': R(), 'o/s': S() } }, async ({ page, url }) => {
    await openUsage(page, url);
    const block = page.getByRole('group', { name: 'Qualité' });
    await block.waitFor();
    assert.equal(await page.locator('#quality h2').innerText(), 'Qualité');
    // Last on the page, after « Mon forfait ».
    assert.ok(await page.evaluate(() => {
      const plan = document.querySelector('#usage .usage-plan:not(.usage-quality)');
      const quality = document.getElementById('quality');
      return Boolean(plan.compareDocumentPosition(quality) & Node.DOCUMENT_POSITION_FOLLOWING) && !quality.nextElementSibling;
    }));
    assert.equal(await page.locator('#quality tbody tr').count(), 8);
    assert.equal(await page.locator('#quality thead th').count(), 4);
    assert.equal(await page.locator('#quality tbody th[scope=row]').count(), 8);
    assert.deepEqual(await figures(page, 0), ['1,7', '1', '2']); // mean of 3, 1 and 1; the member's bug; the hunt's 2
    // A week without a delivered request is empty, not zero.
    assert.deepEqual(await figures(page, 1), ['', '', '']);
    await noCodeWords(page);
  });
});

test('changer de projet change les chiffres du bloc, et le reste de la page ne bouge pas', async () => {
  await withPanel({ repos: ['o/r', 'o/s'], usage: USAGE, quality: { 'o/r': R(), 'o/s': S() } }, async ({ page, url }) => {
    await openUsage(page, url);
    await page.locator('#usage .usage-table-wrap .usage-table').waitFor();
    const rest = () => page.evaluate(() => [document.querySelector('#usage .usage-table-wrap .usage-table').innerText, document.querySelector('#usage .usage-plan:not(.usage-quality)').innerText]);
    const before = await rest();
    assert.equal(await page.locator('#quality-project').inputValue(), 'all');
    await page.locator('#quality-project').focus(); // as a person choosing in the list
    await page.locator('#quality-project').selectOption('o/s');
    await page.waitForFunction(() => document.querySelector('#quality tbody tr td')?.innerText.trim() === '1');
    assert.deepEqual(await figures(page, 0), ['1', '0', '']);
    assert.deepEqual(await rest(), before);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'quality-project');
    await page.locator('#quality-project').selectOption('o/r');
    await page.waitForFunction(() => document.querySelector('#quality tbody tr td')?.innerText.trim() === '2');
    assert.deepEqual(await figures(page, 0), ['2', '1', '2']);
  });
});

test('un bug ouvert par une personne extérieure au projet ne compte pas', async () => {
  const r = { ...R(), bugs: [bug('NONE'), bug('CONTRIBUTOR')] };
  await withPanel({ repos: ['o/r'], quality: { 'o/r': r } }, async ({ page, url }) => {
    await openUsage(page, url);
    assert.equal((await figures(page, 0))[1], '0');
  });
});

test('un projet sans demande livrée récente affiche un message clair au lieu d un bloc vide', async () => {
  const old = { pulls: [merged('claude/issue-4-x', 70, { repo: 'o/s' })], bugs: [], notes: { 4: endNote(4, 1) } };
  await withPanel({ repos: ['o/r', 'o/s'], quality: { 'o/r': R(), 'o/s': old } }, async ({ page, url }) => {
    await openUsage(page, url);
    await page.locator('#quality table').waitFor();
    await page.locator('#quality-project').selectOption('o/s');
    await page.locator('#quality .usage-empty').waitFor();
    assert.equal(await page.locator('#quality table').count(), 0);
    assert.ok((await page.locator('#quality .usage-empty').innerText()).trim().length > 0);
    assert.ok(await page.locator('#quality-project').isVisible());
  });
});

test('le bloc dit que les demandes livrées avant les notes ne sont pas comptées tant qu il n a pas assez de semaines', async () => {
  await withPanel({ repos: ['o/r', 'o/s'], quality: { 'o/r': R(), 'o/s': S() } }, async ({ page, url }) => {
    await openUsage(page, url);
    assert.ok(await page.locator('#quality .usage-note').isVisible());
  });
  const four = { pulls: [0, 7, 14, 21].map((d, i) => merged(`claude/issue-${30 + i}-x`, d)), bugs: [], notes: Object.fromEntries([30, 31, 32, 33].map((n) => [n, endNote(n, 1)])) };
  await withPanel({ repos: ['o/r'], quality: { 'o/r': four } }, async ({ page, url }) => {
    await openUsage(page, url);
    await page.locator('#quality table').waitFor();
    assert.equal(await page.locator('#quality .usage-note').count(), 0);
  });
});

test('aucun nouvel onglet n est apparu', async () => {
  await withPanel({ repos: ['o/r', 'o/s'], quality: { 'o/r': R(), 'o/s': S() } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    assert.deepEqual((await page.getByRole('tab').allInnerTexts()).map((t) => t.trim()), ['Suivi', 'Agent', 'Paramètres']);
    await openUsage(page, url);
    assert.equal(await page.locator('#usage-view [role=tab]').count(), 0);
  });
});

test('sur téléphone le bloc Qualité se lit sans faire déborder la page', async () => {
  await withPanel({ repos: ['o/r', 'o/s'], usage: USAGE, viewport: { width: 360, height: 780 }, quality: { 'o/r': R(), 'o/s': S() } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.getByText('Plus', { exact: true }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('button', { name: 'Voir la consommation' }).click();
    await page.locator('#quality table').waitFor();
    const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth,
      table: Math.round(document.querySelector('#quality table').getBoundingClientRect().right),
      picker: Math.round(document.getElementById('quality-project').getBoundingClientRect().right),
      pickerHeight: document.getElementById('quality-project').getBoundingClientRect().height }));
    assert.ok(m.scroll <= m.width, JSON.stringify(m));
    assert.ok(m.table <= m.width && m.picker <= m.width, JSON.stringify(m));
    assert.ok(m.pickerHeight >= 44, JSON.stringify(m));
  });
});

test('un projet illisible n empêche pas les autres', async () => {
  await withPanel({ repos: ['o/r', 'o/s'], quality: { 'o/r': R(), 'o/s': { fail: true } } }, async ({ page, url }) => {
    await openUsage(page, url);
    await page.locator('#quality table').waitFor();
    assert.deepEqual(await figures(page, 0), ['2', '1', '2']);
    assert.ok(await page.locator('#quality .warn').isVisible());
    await noCodeWords(page);
  });
});

test('un projet choisi illisible ne dit pas « aucune demande livrée », seulement qu il n a pas pu être lu', async () => {
  await withPanel({ repos: ['o/r', 'o/s'], quality: { 'o/r': R(), 'o/s': { fail: true } } }, async ({ page, url }) => {
    await openUsage(page, url);
    await page.locator('#quality table').waitFor();
    await page.locator('#quality-project').selectOption('o/s');
    await page.locator('#quality table').waitFor({ state: 'detached' });
    assert.equal(await page.locator('#quality .warn').count(), 1);
    assert.ok(await page.locator('#quality .warn').isVisible());
    assert.equal(await page.locator('#quality .usage-empty').count(), 0);
    assert.ok(await page.locator('#quality-project').isVisible());
  });
  // Every project unreadable (the factory's own repository is one of the page's projects): « Tous les projets » makes no
  // claim either.
  const fail = { fail: true };
  await withPanel({ repos: ['o/r', 'o/s'], quality: { 'o/r': fail, 'o/s': fail, 'phoibe/factory': fail } }, async ({ page, url }) => {
    await openUsage(page, url);
    assert.equal(await page.locator('#quality-project').inputValue(), 'all');
    assert.equal(await page.locator('#quality .warn').count(), await page.locator('#quality-project option:not([value=all])').count());
    assert.equal(await page.locator('#quality .usage-empty').count(), 0);
    assert.equal(await page.locator('#quality table').count(), 0);
  });
});

test('une note déjà lue n est pas relue', async () => {
  await withPanel({ repos: ['o/r'], quality: { 'o/r': R() } }, async ({ page, url, reads }) => {
    await openUsage(page, url);
    await page.locator('#quality table').waitFor();
    await page.locator('#usage-back').click();
    await page.getByRole('button', { name: 'Voir la consommation' }).click();
    await page.locator('#usage:not([aria-busy])').waitFor();
    await page.locator('#quality:not([aria-busy]) table').waitFor();
    assert.equal(reads.filter((p) => p === '/repos/o/r/contents/docs/notes/12.md').length, 1);
    assert.ok(reads.filter((p) => p === '/repos/o/r/contents/docs/notes').length >= 2, 'the folder is read at each opening');
  });
});
