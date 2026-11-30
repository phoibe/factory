// Journeys of issue #651: the two top gauges, « Tous moteurs » and « Fable », right of the « Factory » logo, with the
// weekly percentages a GitHub machine reads from Claude (gauges.json on factory-runners).
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;
const desk = { width: 1280, height: 800 };
const wide = { width: 1700, height: 900 };
const flat = (s) => s.replace(/\s+/g, ' ').trim();
// The next local `weekday` (0 = dimanche) at `hour`:`min`, after now.
function next(weekday, hour, min = 0) {
  const d = new Date();
  d.setHours(hour, min, 0, 0);
  while (d.getDay() !== weekday || d <= new Date()) d.setDate(d.getDate() + 1);
  return d.toISOString();
}
const MONDAY_9 = next(1, 9);
const THURSDAY_18 = next(4, 18);
const ago = (ms) => new Date(Date.now() - ms).toISOString();
function reading({ all = 0.43, fable = 0.12, readAgo = 2 * MIN, error = null, gaugeAgo = readAgo, allReset = MONDAY_9, fableReset = THURSDAY_18 } = {}) {
  const at = ago(readAgo);
  return { v: 1, at, error, all: all == null ? null : { used: all, reset: allReset, at: ago(gaugeAgo) }, fable: fable == null ? null : { used: fable, reset: fableReset, at: ago(gaugeAgo) } };
}
const gauge = (page, name) => page.locator('#gauges .gauge', { hasText: name });
const gaugeText = async (page, name) => flat(await gauge(page, name).innerText());
const setHidden = (page, hidden) => page.evaluate((h) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);
const shown = async (page) => page.locator('#gauges').isVisible();
const waitText = (page, name, text) => page.waitForFunction(([n, t]) => [...document.querySelectorAll('#gauges .gauge')]
  .some((g) => g.textContent.replace(/\s+/g, ' ').includes(n) && g.textContent.replace(/\s+/g, ' ').includes(t)), [name, text]);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('à droite du logo Factory, Tous moteurs puis Fable avec leur barre, leur pourcentage et leur remise à zéro', async () => {
  await withPanel({ viewport: wide, factoryFiles: { 'gauges.json': reading() } }, async ({ page, url }) => {
    await page.goto(url);
    await waitText(page, 'Tous moteurs', '43 %');
    assert.match(await gaugeText(page, 'Tous moteurs'), /^Tous moteurs 43 % · lun\. 9 h$/);
    assert.match(await gaugeText(page, 'Fable'), /^Fable 12 % · jeu\. 18 h$/);
    const logo = await page.locator('.brand').boundingBox();
    const all = await gauge(page, 'Tous moteurs').boundingBox();
    const fable = await gauge(page, 'Fable').boundingBox();
    assert.ok(all.x > logo.x + logo.width, 'Tous moteurs à droite du logo');
    assert.ok(fable.x > all.x + all.width - 1, 'Fable après Tous moteurs');
    assert.ok(all.height >= 44 && fable.height >= 44, 'assez grandes pour un doigt');
    for (const name of ['Tous moteurs', 'Fable']) assert.equal(await gauge(page, name).locator('.gauge-bar').isVisible(), true, `barre de ${name}`);
    // The right-hand buttons stay where they were: « Se déconnecter » ends at the bar's right padding, on the logo's row.
    const top = await page.locator('header.top').boundingBox();
    const logout = await page.getByRole('button', { name: 'Se déconnecter' }).boundingBox();
    assert.ok(Math.abs(logout.x + logout.width - (top.x + top.width - 16)) <= 1, `Se déconnecter finit à ${logout.x + logout.width}`);
    assert.ok(Math.abs(logout.y + logout.height / 2 - (logo.y + logo.height / 2)) <= 2, 'Se déconnecter sur la ligne du logo');
  });
});

test('si le dernier relevé a moins de 10 minutes, rien n\'est redemandé à Claude', async () => {
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading({ readAgo: 5 * MIN }) } }, async ({ page, url, gaugeAsks }) => {
    await page.goto(url);
    await waitText(page, 'Tous moteurs', '43 %');
    await pause(1500);
    assert.deepEqual(gaugeAsks, []);
  });
});

test('sinon le relevé précédent s\'affiche avec son âge en gris, puis les chiffres frais arrivent et l\'âge disparaît', async () => {
  const factoryFiles = { 'gauges.json': reading({ readAgo: 20 * MIN }) };
  await withPanel({ viewport: desk, factoryFiles }, async ({ page, url, gaugeAsks }) => {
    await page.clock.install();
    await page.goto(url);
    await waitText(page, 'Tous moteurs', 'il y a 20 min');
    const age = gauge(page, 'Tous moteurs').locator('.gauge-age');
    assert.equal(await age.evaluate((n) => getComputedStyle(n).color), await page.evaluate(() => {
      const p = document.createElement('p'); p.style.color = 'var(--muted)'; document.body.append(p);
      const c = getComputedStyle(p).color; p.remove(); return c;
    }), 'l\'âge est en gris');
    for (let i = 0; i < 20 && gaugeAsks.length === 0; i++) await pause(100);
    assert.deepEqual(gaugeAsks, [{ ref: 'main' }]);
    factoryFiles['gauges.json'] = reading({ all: 0.47, readAgo: 0 });
    await page.clock.fastForward(61_000);
    await waitText(page, 'Tous moteurs', '47 %');
    assert.doesNotMatch(await gaugeText(page, 'Tous moteurs'), /il y a/);
    assert.equal(gaugeAsks.length, 1);
  });
});

test('la toute première fois, les deux jauges sont vides et disent relevé en cours…', async () => {
  await withPanel({ viewport: desk }, async ({ page, url, gaugeAsks }) => {
    await page.goto(url);
    await waitText(page, 'Fable', 'relevé en cours…');
    assert.equal(await gaugeText(page, 'Tous moteurs'), 'Tous moteurs relevé en cours…');
    assert.equal(await gaugeText(page, 'Fable'), 'Fable relevé en cours…');
    for (const name of ['Tous moteurs', 'Fable']) assert.equal(await gauge(page, name).getAttribute('data-level'), 'empty');
    for (let i = 0; i < 20 && gaugeAsks.length === 0; i++) await pause(100);
    assert.deepEqual(gaugeAsks, [{ ref: 'main' }]);
  });
});

test('toutes les 10 minutes et au retour sur l\'onglet, les chiffres sont redemandés si le dernier relevé a plus de 10 minutes', async () => {
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading({ readAgo: MIN }) } }, async ({ page, url, gaugeAsks }) => {
    await page.clock.install();
    await page.goto(url);
    await waitText(page, 'Tous moteurs', '43 %');
    await pause(500);
    assert.equal(gaugeAsks.length, 0, 'relevé frais : rien demandé');
    await page.clock.fastForward(10 * MIN);
    for (let i = 0; i < 30 && gaugeAsks.length === 0; i++) await pause(100);
    assert.equal(gaugeAsks.length, 1, '10 minutes plus tard : un relevé demandé');
    await setHidden(page, true);
    await page.clock.fastForward(11 * MIN);
    await pause(1000);
    assert.equal(gaugeAsks.length, 1, 'onglet caché : rien demandé');
    await setHidden(page, false);
    for (let i = 0; i < 30 && gaugeAsks.length === 1; i++) await pause(100);
    assert.equal(gaugeAsks.length, 2, 'retour sur l\'onglet : un relevé demandé');
  });
});

test('sur téléphone, les deux jauges tiennent dans la barre du haut à côté du logo', async () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 780 }]) {
    await withPanel({ viewport, device: { hasTouch: true, isMobile: true }, factoryFiles: { 'gauges.json': reading({ all: 1.04, fable: 0.85, readAgo: 3 * HOUR }) } }, async ({ page, url }) => {
      await page.goto(url);
      await waitText(page, 'Fable', 'il y a 3 h');
      const logo = await page.locator('.brand').boundingBox();
      for (const name of ['Tous moteurs', 'Fable']) {
        const g = await gauge(page, name).boundingBox();
        assert.ok(g.y < logo.y + logo.height && g.y + g.height > logo.y, `${name} sur la ligne du logo (${viewport.width} px)`);
        assert.ok(g.x > logo.x + logo.width, `${name} à droite du logo`);
        assert.ok(g.x + g.width <= viewport.width - 15, `${name} dans l'écran (${g.x + g.width})`);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `la page déborde (${viewport.width} px)`);
      assert.equal(await page.getByRole('link', { name: 'Nouvelle fonctionnalité' }).isVisible(), true);
      assert.equal(await page.locator('#more > summary').isVisible(), true, 'Plus visible');
    });
  }
});

test('un toucher sur une jauge ouvre la page Consommation', async () => {
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading() } }, async ({ page, url }) => {
    await page.goto(url);
    await waitText(page, 'Fable', '12 %');
    await gauge(page, 'Fable').click();
    await page.getByRole('heading', { name: 'Consommation', level: 1 }).waitFor();
    await page.getByRole('button', { name: '← Retour aux réglages généraux' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    assert.equal(await shown(page), true);
  });
});

test('les jauges restent sur les Réglages généraux, la page Consommation et l\'onglet Agent en plein écran, jamais sur la page de connexion', async () => {
  const question = issue(7, 'Comment publier ?', ['factory:question'], { comments: 1, body: 'Comment publier ?' });
  const comments = { 7: [{ id: 1, body: '<!-- factory-agent -->\nVoici la réponse.', user: { login: 'o' }, author_association: 'OWNER', created_at: new Date().toISOString(), html_url: 'https://github.com/o/r/issues/7#c1' }] };
  await withPanel({ viewport: { width: 1600, height: 900 }, issues: [question], comments, factoryFiles: { 'gauges.json': reading() } }, async ({ page, url }) => {
    await page.goto(url);
    await waitText(page, 'Tous moteurs', '43 %');
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    assert.equal(await shown(page), true, 'Réglages généraux');
    await page.getByRole('button', { name: 'Voir la consommation' }).click();
    await page.getByRole('heading', { name: 'Consommation', level: 1 }).waitFor();
    assert.equal(await shown(page), true, 'Consommation');
    await page.getByRole('button', { name: '← Retour aux réglages généraux' }).click();
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('#chat-messages .msg.agent').first().waitFor();
    await page.getByRole('button', { name: 'Plein écran' }).click();
    await page.getByRole('button', { name: 'Largeur normale' }).waitFor();
    assert.equal(await shown(page), true, 'Agent en plein écran');
    await page.getByRole('button', { name: 'Se déconnecter' }).click();
    await page.locator('#login').waitFor();
    assert.equal(await shown(page), false, 'page de connexion');
  });
  await withPanel({ token: false, viewport: desk, factoryFiles: { 'gauges.json': reading() } }, async ({ page, url, gaugeAsks }) => {
    await page.goto(url);
    await page.locator('#login').waitFor();
    await pause(500);
    assert.equal(await shown(page), false);
    assert.deepEqual(gaugeAsks, []);
  });
});

test('une jauge à 85 % est orange, à 104 % rouge et pleine avec le chiffre réel, une jauge périmée grise avec son âge', async () => {
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading({ all: 0.85, fable: 1.04 }) } }, async ({ page, url }) => {
    await page.goto(url);
    await waitText(page, 'Fable', '104 %');
    assert.equal(await gauge(page, 'Tous moteurs').getAttribute('data-level'), 'high');
    assert.equal(await gauge(page, 'Fable').getAttribute('data-level'), 'full');
    const bar = await gauge(page, 'Fable').locator('.gauge-bar').boundingBox();
    const fill = await gauge(page, 'Fable').locator('.gauge-fill').boundingBox();
    assert.ok(Math.abs(bar.width - fill.width) <= 0.5, `barre pleine (${fill.width} / ${bar.width})`);
    const color = (name, part) => gauge(page, name).locator(part).evaluate((n) => getComputedStyle(n).backgroundColor);
    const token = (name) => page.evaluate((t) => { const p = document.createElement('p'); p.style.backgroundColor = `var(${t})`; document.body.append(p); const c = getComputedStyle(p).backgroundColor; p.remove(); return c; }, name);
    assert.equal(await color('Tous moteurs', '.gauge-fill'), await token('--warn-line'), 'orange');
    assert.equal(await color('Fable', '.gauge-fill'), await token('--danger'), 'rouge');
  });
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading({ all: 0.95, error: 'refused', readAgo: MIN, gaugeAgo: 3 * HOUR }) } }, async ({ page, url }) => {
    await page.goto(url);
    await waitText(page, 'Tous moteurs', 'il y a 3 h');
    assert.equal(await gauge(page, 'Tous moteurs').getAttribute('data-level'), 'stale');
    assert.match(await gaugeText(page, 'Tous moteurs'), /95 %/);
    const fill = await gauge(page, 'Tous moteurs').locator('.gauge-fill').evaluate((n) => getComputedStyle(n).backgroundColor);
    const num = await gauge(page, 'Tous moteurs').locator('.gauge-num').evaluate((n) => getComputedStyle(n).color);
    const muted = await page.evaluate(() => { const p = document.createElement('p'); p.style.color = 'var(--muted)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
    assert.equal(fill, muted, 'barre grise');
    assert.equal(num, muted, 'chiffre gris');
  });
});

test('après la remise à zéro annoncée, la jauge affiche 0 %', async () => {
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading({ all: 0.9, allReset: ago(MIN) }) } }, async ({ page, url }) => {
    await page.goto(url);
    await waitText(page, 'Fable', '12 %');
    assert.equal(await gaugeText(page, 'Tous moteurs'), 'Tous moteurs 0 %');
  });
});

test('pour un lecteur d\'écran, chaque jauge se lit en entier', async () => {
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading() } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Tous moteurs : 43 %, remise à zéro lundi à 9 h', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Fable : 12 %, remise à zéro jeudi à 18 h', exact: true }).waitFor();
  });
});

test('deux écrans ouverts montrent les mêmes chiffres', async () => {
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading({ all: 0.61, fable: 0.33 }) } }, async ({ page, url, context }) => {
    await page.goto(url);
    const other = await context.newPage();
    await other.goto(url);
    for (const p of [page, other]) await waitText(p, 'Fable', '33 %');
    for (const name of ['Tous moteurs', 'Fable']) assert.equal(await gaugeText(other, name), await gaugeText(page, name));
  });
});

// ---- « Consommation »: one sentence under the title when the gauges no longer update ----
const openUsage = async (page, url) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Réglages généraux' }).click();
  await page.getByRole('button', { name: 'Voir la consommation' }).click();
  await page.getByRole('heading', { name: 'Consommation', level: 1 }).waitFor();
  await page.locator('#usage:not([aria-busy])').waitFor();
};
const statusLine = (page) => page.locator('#usage-gauges-status');

test('quand Claude a refusé la clé, la page Consommation le dit en une phrase sous son titre', async () => {
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading({ error: 'refused', readAgo: MIN, gaugeAgo: 3 * HOUR }) } }, async ({ page, url }) => {
    await openUsage(page, url);
    await statusLine(page).waitFor();
    assert.equal(flat(await statusLine(page).innerText()), 'Les jauges du haut ne se mettent plus à jour : Claude a refusé la clé d\'abonnement de la factory (dernier relevé il y a 3 h). Renouvelez-la : la marche à suivre est dans la page de présentation de la factory.');
    assert.equal(await page.locator('#usage-title + #usage-gauges-status').count(), 1, 'juste sous le titre');
    await page.getByText('Mon forfait').first().waitFor();
  });
});

test('quand Claude n\'a pas donné les pourcentages, la page dit que la factory réessaie toute seule', async () => {
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading({ error: 'missing', readAgo: MIN, gaugeAgo: 3 * HOUR }) } }, async ({ page, url }) => {
    await openUsage(page, url);
    await statusLine(page).waitFor();
    assert.equal(flat(await statusLine(page).innerText()), 'Les jauges du haut ne se mettent plus à jour : Claude n\'a pas donné les pourcentages au dernier relevé (il y a 3 h). Rien à faire de votre côté : la factory réessaie toute seule.');
  });
});

test('quand les jauges se mettent à jour, aucune phrase sous le titre', async () => {
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading() } }, async ({ page, url }) => {
    await openUsage(page, url);
    await waitText(page, 'Tous moteurs', '43 %');
    assert.equal(await statusLine(page).count(), 1, 'la place de la phrase existe');
    assert.equal(await statusLine(page).isVisible(), false);
  });
});
