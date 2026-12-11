// Journeys of issue #435: every card of « Terminé » has the same height, on a computer and on a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const approval = { production: 'approval' };
const note = (data) => `<!-- factory-release ${JSON.stringify(data)} -->`;
const botComment = (body) => ({ body, user: { login: 'github-actions[bot]' }, author_association: 'NONE' });
const LONG = 'Un titre vraiment très long pour une demande terminée, qui raconte en détail tout ce qui a été changé sur le tableau, la carte et le téléphone';
const closedAt = (h) => new Date(Date.now() - h * 3600000).toISOString();
const done = (n, title, h) => issue(n, title, ['factory:feature', 'factory:already-done'], { state: 'closed', closed_at: closedAt(h) });
const release = issue(50, 'Mise en production', ['factory:production'], { state: 'closed', closed_at: closedAt(1), comments: 1, body: '' });
const changes = Array.from({ length: 6 }, (_, i) => ({ number: 100 + i, title: `Modification ${i + 1}` }));
const closed = [release, done(61, 'Court', 2), done(62, LONG, 3), done(63, 'Moyen titre', 4), done(64, 'Encore une', 5)];
const comments = { 50: [botComment(note({ state: 'live', version: '0.19.0', prs: changes, site: 'https://site.example' }))] };
const cards = (page) => page.locator('.lane-done .ticket');
const releaseCard = (page) => cards(page).filter({ hasText: 'Mise en production' }).first();
const heights = async (page) => {
  await releaseCard(page).locator('summary').waitFor();
  await cards(page).filter({ hasText: 'Encore une' }).waitFor();
  return cards(page).evaluateAll((list) => list.map((c) => Math.round(c.getBoundingClientRect().height)));
};
const same = (hs) => assert.ok(Math.max(...hs) - Math.min(...hs) <= 1, `hauteurs : ${hs.join(', ')}`);

test('sur ordinateur, toutes les cartes « Terminé » ont la même hauteur, d\'une rangée à l\'autre', async () => {
  await withPanel({ config: approval, viewport: { width: 1280, height: 900 }, closed, comments }, async ({ page, url }) => {
    await page.goto(url);
    const hs = await heights(page);
    assert.equal(hs.length, 5);
    same(hs);
  });
});

test('sur téléphone, les cartes « Terminé » empilées ont toutes la même hauteur', async () => {
  await withPanel({ config: approval, viewport: { width: 390, height: 844 }, closed, comments }, async ({ page, url }) => {
    await page.goto(url);
    same(await heights(page));
  });
});

// Issue #689: the folded « Mise en production » shows four lines (the version sits next to « N modifications »), and every
// card of « Terminé » takes that more compact height.
test('la carte « Mise en production » repliée tient en quatre lignes : pas plus de 160 px, sur ordinateur comme sur téléphone', async () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    await withPanel({ config: approval, viewport, closed, comments }, async ({ page, url }) => {
      await page.goto(url);
      const hs = await heights(page);
      assert.ok(hs[0] <= 160, `carte « Mise en production » : ${hs[0]}px`);
      same(hs);
    });
  }
});

test('sans carte « Mise en production », les cartes « Terminé » gardent la même hauteur réservée', async () => {
  const measure = async (list) => {
    let h;
    await withPanel({ config: approval, viewport: { width: 1280, height: 900 }, closed: list, comments }, async ({ page, url }) => {
      await page.goto(url);
      await cards(page).filter({ hasText: 'Encore une' }).waitFor();
      if (list.includes(release)) await releaseCard(page).locator('summary').waitFor();
      h = await cards(page).filter({ hasText: 'Court' }).evaluate((c) => c.getBoundingClientRect().height);
    });
    return h;
  };
  const [withRelease, without] = [await measure(closed), await measure(closed.slice(1))];
  assert.ok(Math.abs(withRelease - without) <= 1, `avec : ${withRelease}px, sans : ${without}px`);
});

// Issue #689: the finger targets (44 px) are measured where a touch lands, scanning down the card's left edge.
const touchZones = (card) => card.evaluate((c) => {
  const cr = c.getBoundingClientRect(), x = c.querySelector('.finished').getBoundingClientRect().left + 8, zones = { fold: [], site: [] };
  for (let y = cr.top - 30; y <= cr.bottom + 30; y += 0.5) {
    const e = document.elementFromPoint(x, y);
    if (e?.closest('summary')) zones.fold.push(y); else if (e?.closest('.release-site')) zones.site.push(y);
  }
  const span = (ys) => (ys.length ? { top: ys[0], bottom: ys.at(-1), height: ys.at(-1) - ys[0] + 0.5 } : { height: 0 });
  return { coarse: matchMedia('(pointer: coarse)').matches, fold: span(zones.fold), site: span(zones.site) };
});

test('sur téléphone, « N modifications » et « Voir le site en ligne » se touchent au doigt (44 px) sans se chevaucher', async () => {
  await withPanel({ config: approval, viewport: { width: 390, height: 844 }, device: { hasTouch: true, isMobile: true }, closed, comments }, async ({ page, url }) => {
    await page.goto(url);
    await heights(page);
    const z = await touchZones(releaseCard(page));
    assert.ok(z.coarse, 'le téléphone est vu comme un écran tactile');
    assert.ok(z.fold.height >= 44, `« N modifications » : ${z.fold.height}px`);
    assert.ok(z.site.height >= 44, `« Voir le site en ligne » : ${z.site.height}px`);
    assert.ok(z.fold.bottom < z.site.top, `zones : ${z.fold.top}–${z.fold.bottom} et ${z.site.top}–${z.site.bottom}`);
    await releaseCard(page).getByRole('link', { name: /Voir le site en ligne/ }).click({ trial: true, timeout: 5000 });
    await releaseCard(page).locator('summary').click({ trial: true, timeout: 5000 });
  });
});

// Issue #689: with a mouse, the headline « En ligne ✅ » belongs to the card's link, not to the fold line below it.
test('à la souris, toute la ligne « En ligne ✅ » ouvre la demande, pas la liste des modifications', async () => {
  await withPanel({ config: approval, viewport: { width: 1280, height: 900 }, closed, comments }, async ({ page, url }) => {
    await page.goto(url);
    await heights(page);
    const hits = await releaseCard(page).evaluate((c) => {
      const r = document.createRange();
      r.selectNodeContents(c.querySelector('.finished'));
      const t = r.getBoundingClientRect();
      return [t.top + 2, (t.top + t.bottom) / 2, t.bottom - 2].map((y) => { const e = document.elementFromPoint(t.left + 30, y); return e.closest('a')?.className || e.tagName; });
    });
    assert.deepEqual(hits, ['main', 'main', 'main']);
    const line = await releaseCard(page).locator('.finished').boundingBox();
    await page.mouse.move(line.x + 30, line.y + line.height - 6);
    assert.equal(await releaseCard(page).locator('.release-count').evaluate((n) => getComputedStyle(n).textDecorationLine), 'none');
  });
});

// Issue #689: the keyboard ring (2 px, 2 px away) of the fold line and of the links stays on their own line, inside the card.
test('au clavier, le cadre de « N modifications » et de « Voir le site en ligne » ne barre pas le texte et reste dans la carte', async () => {
  const undone = issue(51, 'Mise en production', ['factory:production'], { state: 'closed', closed_at: closedAt(6), comments: 1, body: '' });
  const both = { ...comments, 51: [botComment(note({ state: 'undone', fix: 60, reason: 'erreur 500' }))] };
  await withPanel({ config: approval, viewport: { width: 1280, height: 900 }, closed: [...closed, undone], comments: both }, async ({ page, url }) => {
    await page.goto(url);
    await cards(page).filter({ hasText: 'Voir la correction' }).waitFor();
    await heights(page);
    const ring = (target) => target.evaluate((a) => {
      a.focus({ focusVisible: true });
      const c = a.closest('.ticket').getBoundingClientRect(), b = a.getBoundingClientRect(), cs = getComputedStyle(a);
      const out = parseFloat(cs.outlineOffset) + parseFloat(cs.outlineWidth), r = document.createRange();
      r.selectNodeContents(a.closest('.ticket').querySelector('.finished'));
      return { top: b.top - out - c.top, bottom: b.bottom + out - c.top, headline: r.getBoundingClientRect().bottom - c.top, card: c.height, style: cs.outlineStyle };
    });
    await releaseCard(page).getByRole('link', { name: 'Mise en production' }).first().focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
    for (const [name, target] of [['N modifications', releaseCard(page).locator('summary')], ['Voir le site en ligne', releaseCard(page).locator('.release-site')], ['Voir la correction', cards(page).filter({ hasText: 'Voir la correction' }).locator('.release-fix')]]) {
      const g = await ring(target);
      assert.equal(g.style, 'solid', name);
      assert.ok(g.top >= g.headline, `${name} : cadre à ${g.top}px, texte de la première ligne jusqu'à ${g.headline}px`);
      assert.ok(g.top >= 0 && g.bottom <= g.card, `${name} : cadre ${g.top}–${g.bottom}px dans une carte de ${g.card}px`);
    }
  });
});

test('la hauteur réservée des cartes « Terminé » est exactement celle de la carte « Mise en production » repliée', async () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    await withPanel({ config: approval, viewport, closed, comments }, async ({ page, url }) => {
      await page.goto(url);
      await heights(page);
      const release = await releaseCard(page).evaluate((c) => c.getBoundingClientRect().height);
      const reserved = await cards(page).filter({ hasText: 'Court' }).evaluate((c) => parseFloat(getComputedStyle(c).minHeight));
      assert.ok(Math.abs(release - reserved) < 0.1, `carte repliée ${release}px, hauteur réservée ${reserved}px`);
    });
  }
});

test('un titre très long est coupé après deux lignes, le titre complet apparaît au survol', async () => {
  await withPanel({ config: approval, viewport: { width: 390, height: 844 }, closed, comments }, async ({ page, url }) => {
    await page.goto(url);
    await heights(page);
    const link = cards(page).getByRole('link', { name: LONG });
    assert.equal(await link.getAttribute('title'), LONG);
    const box = await cards(page).filter({ hasText: 'Moyen titre' }).locator('h3').evaluate((h) => parseFloat(getComputedStyle(h).lineHeight));
    const h3 = await cards(page).filter({ hasText: 'Un titre vraiment' }).locator('h3').evaluate((h) => ({ shown: h.clientHeight, full: h.scrollHeight }));
    assert.ok(h3.full > h3.shown, 'le titre long dépasse et est coupé');
    assert.ok(Math.abs(h3.shown - 2 * box) <= 2, `deux lignes affichées (${h3.shown}px pour des lignes de ${box}px)`);
  });
});

test('déplier « N modifications » ne fait grandir que cette carte, et la replier lui rend sa taille', async () => {
  await withPanel({ config: approval, viewport: { width: 1280, height: 900 }, closed, comments }, async ({ page, url }) => {
    await page.goto(url);
    const before = await heights(page);
    const toggle = releaseCard(page).getByText('6 modifications');
    await toggle.click();
    await releaseCard(page).getByText('Modification 6').waitFor();
    const open = await cards(page).evaluateAll((list) => list.map((c) => Math.round(c.getBoundingClientRect().height)));
    assert.ok(open[0] > before[0] + 20, `la carte dépliée grandit (${before[0]} → ${open[0]})`);
    assert.deepEqual(open.slice(1), before.slice(1));
    await toggle.click();
    await releaseCard(page).getByText('Modification 6').waitFor({ state: 'hidden' });
    assert.deepEqual(await cards(page).evaluateAll((list) => list.map((c) => Math.round(c.getBoundingClientRect().height))), before);
  });
});

test('une carte « Mise en production » plus remplie que d\'habitude garde la même hauteur que les autres', async () => {
  const undone = issue(51, 'Mise en production', ['factory:production'], { state: 'closed', closed_at: closedAt(6), comments: 1, body: '' });
  const tall = { ...comments, 51: [botComment(note({ state: 'undone', fix: 60, reason: 'la page d\'accueil répond « erreur 500 » depuis la mise en ligne' }))] };
  await withPanel({ config: approval, viewport: { width: 1280, height: 900 }, closed: [...closed, undone], comments: tall }, async ({ page, url }) => {
    await page.goto(url);
    await cards(page).filter({ hasText: 'Voir la correction' }).waitFor();
    same(await heights(page));
  });
});

test('une carte « En ligne (vérification impossible) » sur deux lignes garde la même hauteur que les autres, sur téléphone aussi', async () => {
  const unchecked = { 50: [botComment(note({ state: 'live', unchecked: true, version: '0.19.0', prs: changes, site: 'https://site.example' }))] };
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    await withPanel({ config: approval, viewport, closed, comments: unchecked }, async ({ page, url }) => {
      await page.goto(url);
      await releaseCard(page).getByText('En ligne (vérification impossible)').waitFor();
      same(await heights(page));
    });
  }
});

test('avec des cartes plus remplies, déplier « N modifications » ne fait bouger aucune autre carte', async () => {
  const undone = issue(51, 'Mise en production', ['factory:production'], { state: 'closed', closed_at: closedAt(6), comments: 1, body: '' });
  const tall = { 50: [botComment(note({ state: 'live', unchecked: true, version: '0.19.0', prs: changes, site: 'https://site.example' }))], 51: [botComment(note({ state: 'undone', fix: 60, reason: 'la page d\'accueil répond « erreur 500 » depuis la mise en ligne' }))] };
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    await withPanel({ config: approval, viewport, closed: [...closed, undone], comments: tall }, async ({ page, url }) => {
      await page.goto(url);
      await cards(page).filter({ hasText: 'Voir la correction' }).waitFor();
      const before = await heights(page);
      await releaseCard(page).getByText('6 modifications').click();
      await releaseCard(page).getByText('Modification 6').waitFor();
      const open = await cards(page).evaluateAll((list) => list.map((c) => Math.round(c.getBoundingClientRect().height)));
      assert.ok(open[0] > before[0] + 20, `la carte dépliée grandit (${before[0]} → ${open[0]})`);
      assert.deepEqual(open.slice(1), before.slice(1));
      await releaseCard(page).getByText('6 modifications').click();
      await releaseCard(page).getByText('Modification 6').waitFor({ state: 'hidden' });
      same(await heights(page));
    });
  }
});

test('une liste ouverte dans deux projets : chaque projet garde la hauteur de ses propres cartes', async () => {
  const tallNote = (n) => [botComment(note({ state: 'undone', fix: 60, reason: 'la page d\'accueil répond « erreur 500 » depuis la mise en ligne, la version d\'avant est revenue toute seule' }))];
  const alphaRelease = issue(80, 'Mise en production', ['factory:production'], { state: 'closed', closed_at: closedAt(1), comments: 1, body: '', html_url: 'https://github.com/o/alpha/issues/80' });
  const alphaUndone = issue(81, 'Mise en production', ['factory:production'], { state: 'closed', closed_at: closedAt(2), comments: 1, body: '', html_url: 'https://github.com/o/alpha/issues/81' });
  const alpha = { 80: [botComment(note({ state: 'live', version: '1.0.0', prs: changes, site: 'https://alpha.example' }))], 81: tallNote(81) };
  await withPanel({ config: approval, viewport: { width: 1280, height: 900 }, repos: ['o/r', 'o/alpha'], closed, comments, repoIssues: { 'o/alpha': [issue(70, 'Carte alpha', ['factory:feature', 'factory:queued'])] }, repoClosed: { 'o/alpha': [alphaRelease, alphaUndone] }, repoComments: { 'o/alpha': alpha } }, async ({ page, url }) => {
    await page.addInitScript(() => localStorage.setItem('factory.project', 'o/r'));
    await page.goto(url);
    const before = await heights(page);
    await releaseCard(page).getByText('6 modifications').click();
    await page.locator('#projects .project-item', { hasText: 'alpha' }).click();
    await cards(page).filter({ hasText: 'Voir la correction' }).waitFor();
    await releaseCard(page).getByText('6 modifications').click();
    await releaseCard(page).getByText('Modification 6').waitFor();
    await page.locator('#projects .project-item[data-repo="o/r"]').click();
    await cards(page).filter({ hasText: 'Encore une' }).waitFor();
    await releaseCard(page).getByText('Modification 6').waitFor();
    const back = await cards(page).evaluateAll((list) => list.map((c) => Math.round(c.getBoundingClientRect().height)));
    assert.deepEqual(back.slice(1), before.slice(1));
  });
});

// Issue #671: a finished card shows the request's French title, never the PR's « fix(scope): … » title.
test('une carte « Terminé » porte le titre français de la demande, pas le titre technique de la modification', async () => {
  const request = issue(560, 'Le screener écarte des titres à cause de refus Finnhub', ['factory:bug'], { state: 'closed', closed_at: closedAt(1) });
  const pr = { number: 561, title: 'fix(screener): fetch Finnhub earnings once per run (#560)', merged_at: closedAt(1), body: '## Résumé\n\nCloses #560', html_url: 'https://github.com/o/r/pull/561' };
  await withPanel({ config: approval, closed: [request], closedPulls: [pr] }, async ({ page, url }) => {
    await page.goto(url);
    const card = cards(page).filter({ hasText: 'Le screener écarte des titres' });
    await card.waitFor();
    assert.equal(await cards(page).filter({ hasText: 'fix(screener)' }).count(), 0);
  });
});
