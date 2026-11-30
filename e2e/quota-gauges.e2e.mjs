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
// What the eye reads in a gauge's age (hidden parts left out), and the gauge's texts that leave it or overlap.
const shownAge = async (page, name) => {
  const age = gauge(page, name).locator('.gauge-age');
  return (await age.isVisible()) ? flat(await age.innerText()) : '(cachée)';
};
const overflowing = (page, name) => gauge(page, name).evaluate((g) => {
  const b = g.getBoundingClientRect();
  const text = (c) => { const range = document.createRange(); range.selectNodeContents(c); return range.getBoundingClientRect(); };
  const shown = [...g.children].filter((c) => c.getBoundingClientRect().width > 0);
  const boxes = shown.map((c) => [c.className, text(c)]);
  return boxes.filter(([, t], i) => t.right > b.right - 1 || t.left < b.left || boxes.some(([, o], j) => j !== i && t.top < o.bottom && o.top < t.bottom && t.left < o.right && o.left < t.right && o.width && t.width)).map(([n]) => n);
});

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
    assert.equal(await color('Tous moteurs', '.gauge-fill'), await token('--warn'), 'orange');
    assert.equal(await color('Fable', '.gauge-fill'), await token('--danger'), 'rouge');
    for (const name of ['Tous moteurs', 'Fable']) assert.equal(await gauge(page, name).locator('.gauge-fill').evaluate((n) => getComputedStyle(n).backgroundImage), 'none', `barre de ${name} pleine, sans hachures`);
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
    // Grey but not the normal grey bar: a stale bar is hatched.
    const image = await gauge(page, 'Tous moteurs').locator('.gauge-fill').evaluate((n) => getComputedStyle(n).backgroundImage);
    assert.match(image, /repeating-linear-gradient/, 'barre périmée hachurée');
  });
});

test('gris, orange puis rouge : chaque remplissage se détache du rail d\'au moins 3:1, de jour comme de nuit', async () => {
  for (const colorScheme of ['light', 'dark']) {
    const factoryFiles = { 'gauges.json': reading({ all: 0.43, fable: 0.85 }) };
    await withPanel({ viewport: desk, device: { colorScheme }, factoryFiles }, async ({ page, url }) => {
      await page.goto(url);
      await waitText(page, 'Fable', '85 %');
      const fills = {};
      for (const [level, all, fable] of [['normal', 0.43, 0.85], ['full', 1.04, 0.85]]) {
        factoryFiles['gauges.json'] = reading({ all, fable });
        if (level === 'full') { await page.reload(); await waitText(page, 'Tous moteurs', '104 %'); }
        fills[level] = await gauge(page, 'Tous moteurs').locator('.gauge-fill').evaluate((n) => getComputedStyle(n).backgroundColor);
        fills.high = await gauge(page, 'Fable').locator('.gauge-fill').evaluate((n) => getComputedStyle(n).backgroundColor);
      }
      const track = await gauge(page, 'Fable').locator('.gauge-bar').evaluate((n) => getComputedStyle(n).backgroundColor);
      const lum = (c) => { const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
      for (const level of ['normal', 'high', 'full']) assert.ok(ratio(fills[level], track) >= 3, `${level} ${fills[level]} sur ${track} (${colorScheme}) : ${ratio(fills[level], track).toFixed(2)}:1`);
      assert.equal(new Set(Object.values(fills)).size, 3, `trois couleurs distinctes (${colorScheme})`);
    });
  }
});

test('un petit pourcentage reste une barre, pas un point', async () => {
  await withPanel({ viewport: { width: 390, height: 844 }, device: { hasTouch: true, isMobile: true }, factoryFiles: { 'gauges.json': reading({ fable: 0.03 }) } }, async ({ page, url }) => {
    await page.goto(url);
    await waitText(page, 'Fable', '3 %');
    const fill = await gauge(page, 'Fable').locator('.gauge-fill').boundingBox();
    assert.ok(fill.width >= 6, `largeur ${fill.width}`);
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
    assert.equal(flat(await statusLine(page).innerText()), 'Claude a refusé la clé d\'abonnement de la factory (dernier relevé il y a 3 h). Renouveler la clé');
    assert.equal(await page.locator('#usage-title + #usage-gauges-status').count(), 1, 'juste sous le titre');
    const link = statusLine(page).getByRole('link', { name: 'Renouveler la clé' });
    assert.match(await link.getAttribute('href'), /^https:\/\/github\.com\/phoibe\/factory#/);
    assert.equal(await statusLine(page).evaluate((n) => getComputedStyle(n).fontWeight), '400', 'pas en gras');
    const line = await statusLine(page).boundingBox();
    const below = await page.locator('#usage > *:not([hidden])').first().boundingBox();
    assert.ok(below.y - (line.y + line.height) >= 16, `espace sous la phrase : ${below.y - (line.y + line.height)} px`);
    await page.getByText('Mon forfait').first().waitFor();
  });
});

test('quand Claude n\'a pas donné les pourcentages, la page dit que la factory réessaie toute seule', async () => {
  await withPanel({ viewport: desk, factoryFiles: { 'gauges.json': reading({ error: 'missing', readAgo: MIN, gaugeAgo: 3 * HOUR }) } }, async ({ page, url }) => {
    await openUsage(page, url);
    await statusLine(page).waitFor();
    assert.equal(flat(await statusLine(page).innerText()), 'Claude n\'a pas donné les pourcentages au dernier relevé (il y a 3 h) : rien à faire, la factory réessaie toute seule.');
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

// ---- The top bar keeps its place (final review of #651) ----
// Where the bar's parts are, with the gauges shown and then hidden as before the gauges existed.
async function topWithAndWithout(page) {
  const measure = () => page.evaluate(async () => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const box = (n) => { if (!n) return null; const b = n.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
    const visible = (n) => n && n.getBoundingClientRect().width > 0;
    const logout = document.getElementById('logout');
    return {
      top: box(document.querySelector('header.top')), brand: box(document.querySelector('.brand')), gauges: box(document.getElementById('gauges')),
      logout: visible(logout) ? box(logout) : null, more: box(document.querySelector('#more > summary')), feature: box(document.getElementById('new-feature')),
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  await page.waitForLoadState('networkidle');
  const withGauges = await measure();
  await page.evaluate(() => { document.getElementById('gauges').hidden = true; });
  const without = await measure();
  await page.evaluate(() => { document.getElementById('gauges').hidden = false; });
  const bar = ({ top, brand, gauges, logout }) => ({ top, brand, gauges, logout });
  let back = await measure();
  for (let i = 0; i < 10 && JSON.stringify(bar(back)) !== JSON.stringify(bar(withGauges)); i++) back = await measure();
  assert.deepEqual(bar(back), bar(withGauges), 'the bar is back as it was');
  return { withGauges, without };
}

test('sur ordinateur à 1200 px avec la liste des projets, les jauges tiennent sur la ligne du logo et la barre ne grandit pas', async () => {
  for (const readAgo of [2 * MIN, 10 * MIN]) {
    await withPanel({ viewport: { width: 1200, height: 800 }, factoryFiles: { 'gauges.json': reading({ readAgo }) } }, async ({ page, url }) => {
      await page.goto(url);
      await waitText(page, 'Fable', '12 %');
      const { withGauges: w, without: b } = await topWithAndWithout(page);
      assert.equal(w.top.h, b.top.h, `hauteur de la barre (${w.top.h} au lieu de ${b.top.h})`);
      assert.deepEqual(w.logout, b.logout, 'Se déconnecter ne bouge pas');
      assert.ok(w.gauges.y < w.brand.y + w.brand.h && w.gauges.x >= w.brand.x + w.brand.w, 'jauges à droite du logo, sur sa ligne');
      assert.ok(w.gauges.x + w.gauges.w <= w.logout.x - 400, 'jauges avant les boutons');
      for (const name of ['Tous moteurs', 'Fable']) {
        const clipped = await gauge(page, name).locator('.gauge-name').evaluate((n) => n.scrollWidth > n.getBoundingClientRect().width + 0.5);
        assert.equal(clipped, false, `nom ${name} entier`);
      }
    });
  }
});

test('sur ordinateur à 1024 px avec la liste des projets, les boutons de droite restent à leur place', async () => {
  await withPanel({ viewport: { width: 1024, height: 800 }, factoryFiles: { 'gauges.json': reading({ readAgo: 20 * MIN }) } }, async ({ page, url }) => {
    await page.goto(url);
    await waitText(page, 'Fable', '12 %');
    const { withGauges: w, without: b } = await topWithAndWithout(page);
    assert.deepEqual(w.logout, b.logout, 'Se déconnecter ne bouge pas');
    assert.equal(w.logout.y, w.brand.y, 'Se déconnecter sur la ligne du logo');
    assert.equal(w.overflow, false, 'pas de défilement de côté');
    for (const name of ['Tous moteurs', 'Fable']) {
      const g = await gauge(page, name).boundingBox();
      assert.ok(g.x + g.width <= w.top.x + w.top.w - 16, `${name} dans la barre`);
      const clipped = await gauge(page, name).locator('.gauge-name').evaluate((n) => n.scrollWidth > n.getBoundingClientRect().width + 0.5);
      assert.equal(clipped, false, `nom ${name} entier`);
    }
    assert.match(await gaugeText(page, 'Tous moteurs'), /lun\. 9 h/, 'la remise à zéro reste visible');
  });
});

test('sur téléphone, la barre garde sa hauteur et Nouvelle fonctionnalité et Plus restent à leur place', async () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 780 }]) {
    await withPanel({ viewport, device: { hasTouch: true, isMobile: true }, factoryFiles: { 'gauges.json': reading({ readAgo: 20 * MIN }) } }, async ({ page, url }) => {
      await page.goto(url);
      await waitText(page, 'Fable', 'il y a');
      const { withGauges: w, without: b } = await topWithAndWithout(page);
      assert.equal(w.top.h, b.top.h, `hauteur de la barre (${viewport.width} px)`);
      assert.deepEqual(w.feature, b.feature, `Nouvelle fonctionnalité ne bouge pas (${viewport.width} px)`);
      assert.deepEqual(w.more, b.more, `Plus ne bouge pas (${viewport.width} px)`);
    });
  }
});

test('sur téléphone avec l\'âge affiché, les deux jauges sont séparées, leurs barres ont la même longueur et les noms sont entiers', async () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 780 }]) {
    await withPanel({ viewport, device: { hasTouch: true, isMobile: true }, factoryFiles: { 'gauges.json': reading({ readAgo: 20 * MIN }) } }, async ({ page, url }) => {
      await page.goto(url);
      await waitText(page, 'Fable', '20');
      const all = await gauge(page, 'Tous moteurs').boundingBox();
      const fable = await gauge(page, 'Fable').boundingBox();
      assert.ok(fable.x - (all.x + all.width) >= 12, `écart entre les jauges : ${fable.x - (all.x + all.width)} px`);
      const bars = await page.locator('#gauges .gauge-bar').evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect().width));
      assert.equal(bars[0], bars[1], `barres de même longueur (${bars})`);
      for (const name of ['Tous moteurs', 'Fable']) {
        const clipped = await gauge(page, name).locator('.gauge-name').evaluate((n) => n.scrollWidth > n.getBoundingClientRect().width + 0.5);
        assert.equal(clipped, false, `nom ${name} entier (${viewport.width} px)`);
        assert.ok(await gauge(page, name).locator('.gauge-age').isVisible(), `âge de ${name} visible`);
      }
    });
  }
});

test('sur deux lignes avec de la place, la remise à zéro reste visible à côté de l\'âge', async () => {
  // 1500 px with the project list: the gauges have about 470 px, too few for one line each.
  await withPanel({ viewport: { width: 1500, height: 800 }, factoryFiles: { 'gauges.json': reading({ readAgo: 20 * MIN }) } }, async ({ page, url }) => {
    await page.goto(url);
    await waitText(page, 'Fable', 'il y a 20 min');
    for (const name of ['Tous moteurs', 'Fable']) {
      assert.ok(await gauge(page, name).locator('.gauge-reset').isVisible(), `remise à zéro de ${name}`);
      assert.ok(await gauge(page, name).locator('.gauge-age').isVisible(), `âge de ${name}`);
    }
  });
});

test('sur téléphone, une remise à zéro avec les minutes tient dans sa jauge', async () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 780 }]) {
    const late = next(4, 18, 30);
    await withPanel({ viewport, device: { hasTouch: true, isMobile: true }, factoryFiles: { 'gauges.json': reading({ allReset: late, fableReset: late }) } }, async ({ page, url }) => {
      await page.goto(url);
      await waitText(page, 'Fable', '18 h 30');
      for (const name of ['Tous moteurs', 'Fable']) {
        const out = await gauge(page, name).evaluate((g) => {
          const b = g.getBoundingClientRect();
          const text = (c) => { const range = document.createRange(); range.selectNodeContents(c); return range.getBoundingClientRect(); };
          const shown = [...g.children].filter((c) => c.getBoundingClientRect().width > 0);
          // Each text inside the button, and no two texts on top of each other.
          const boxes = shown.map((c) => [c.className, text(c)]);
          return boxes.filter(([, t], i) => t.right > b.right - 1 || t.left < b.left || boxes.some(([, o], j) => j !== i && t.top < o.bottom && o.top < t.bottom && t.left < o.right && o.left < t.right && o.width && t.width)).map(([n]) => n);
        });
        assert.deepEqual(out, [], `${name} déborde (${viewport.width} px)`);
        const clipped = await gauge(page, name).locator('.gauge-name').evaluate((n) => n.scrollWidth > n.getBoundingClientRect().width + 0.5);
        assert.equal(clipped, false, `nom ${name} entier (${viewport.width} px)`);
      }
    });
  }
});

test('sur ordinateur à 1200 px avec la liste des projets, un relevé de 20 minutes et un relevé périmé de 3 h montrent leur âge', async () => {
  for (const [r, age] of [[reading({ readAgo: 20 * MIN }), 'il y a 20 min'], [reading({ error: 'missing', readAgo: MIN, gaugeAgo: 3 * HOUR }), 'il y a 3 h']]) {
    await withPanel({ viewport: { width: 1200, height: 800 }, factoryFiles: { 'gauges.json': r } }, async ({ page, url }) => {
      await page.goto(url);
      await waitText(page, 'Fable', '12 %');
      for (const name of ['Tous moteurs', 'Fable']) {
        assert.equal(await shownAge(page, name), age, `âge de ${name}`);
        assert.deepEqual(await overflowing(page, name), [], `${name} déborde`);
        const clipped = await gauge(page, name).locator('.gauge-name').evaluate((n) => n.scrollWidth > n.getBoundingClientRect().width + 0.5);
        assert.equal(clipped, false, `nom ${name} entier`);
      }
      const logo = await page.locator('.brand').boundingBox();
      const logout = await page.getByRole('button', { name: 'Se déconnecter' }).boundingBox();
      assert.ok(Math.abs(logout.y + logout.height / 2 - (logo.y + logo.height / 2)) <= 2, 'Se déconnecter sur la ligne du logo');
    });
  }
});

test('sur téléphone et sur ordinateur vers 1300 px, l\'âge se lit « il y a 20 min », pas comme une heure', async () => {
  const screens = [[{ width: 390, height: 844 }, true], [{ width: 360, height: 780 }, true], [{ width: 1300, height: 800 }, false]];
  for (const [viewport, phone] of screens) {
    for (const [r, age] of [[reading({ readAgo: 20 * MIN }), 'il y a 20 min'], [reading({ error: 'missing', readAgo: MIN, gaugeAgo: 3 * HOUR }), 'il y a 3 h']]) {
      await withPanel({ viewport, ...(phone ? { device: { hasTouch: true, isMobile: true } } : {}), factoryFiles: { 'gauges.json': r } }, async ({ page, url }) => {
        await page.goto(url);
        await waitText(page, 'Fable', '12 %');
        for (const name of ['Tous moteurs', 'Fable']) {
          assert.equal(await shownAge(page, name), age, `âge de ${name} (${viewport.width} px)`);
          assert.deepEqual(await overflowing(page, name), [], `${name} déborde (${viewport.width} px)`);
          const clipped = await gauge(page, name).locator('.gauge-name').evaluate((n) => n.scrollWidth > n.getBoundingClientRect().width + 0.5);
          assert.equal(clipped, false, `nom ${name} entier (${viewport.width} px)`);
        }
      });
    }
  }
});
