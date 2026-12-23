// The project list on the right, alphabetical, with one status dot per project (issue #314).
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const repos = ['o/r', 'o/delta', 'o/Bravo', 'o/alpha', 'o/charlie'];
const repoIssues = {
  'o/alpha': [issue(1, 'Question', ['factory:feature', 'factory:building', 'factory:blocked'])],
  'o/Bravo': [issue(2, 'Spec', ['factory:feature', 'factory:spec-review'])],
  'o/charlie': [issue(3, 'Construit', ['factory:feature', 'factory:building', 'factory:running'])],
};
const openR = (page) => page.addInitScript(() => localStorage.setItem('factory.project', 'o/r'));
const names = (page, list) => page.locator(`${list} .project-item .pname`).allTextContents();

test('sur ordinateur, la liste « Projets » est à droite, triée par ordre alphabétique, sans menu déroulant en haut', async () => {
  await withPanel({ repos, repoIssues, viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await openR(page);
    await page.goto(url);
    const aside = page.locator('#projects');
    await aside.getByRole('heading', { name: 'Projets' }).waitFor();
    assert.deepEqual(await names(page, '#projects'), ['alpha', 'Bravo', 'charlie', 'delta', 'r']);
    assert.equal(await page.locator('select#project').count(), 0);
    const box = await aside.boundingBox();
    assert.ok(box.x + box.width >= 1279 && box.width >= 220 && box.width <= 260, `column on the right edge: ${JSON.stringify(box)}`);
  });
});

test('le projet ouvert a un fond plus clair et un nom en gras ; un clic sur un autre projet l\'ouvre', async () => {
  await withPanel({ repos, repoIssues, viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await openR(page);
    await page.goto(url);
    const current = page.locator('#projects .project-item[aria-current="true"]');
    await current.waitFor();
    assert.equal(await current.locator('.pname').textContent(), 'r');
    const style = await page.evaluate(() => { const n = document.querySelector('#projects .project-item[aria-current="true"]'); return { weight: getComputedStyle(n).fontWeight, bg: getComputedStyle(n).backgroundColor }; });
    assert.ok(Number(style.weight) >= 600, `bold: ${style.weight}`);
    assert.notEqual(style.bg, 'rgba(0, 0, 0, 0)', 'own background');
    await page.locator('#projects .project-item', { hasText: 'charlie' }).click();
    await page.waitForFunction(() => document.getElementById('project-name').textContent === 'charlie');
    assert.equal(await page.locator('#projects .project-item[aria-current="true"] .pname').textContent(), 'charlie');
  });
});

test('un projet bloqué a un point rouge, une spec à valider un point bleu, un agent au travail un point gris, sans rien aucun point', async () => {
  await withPanel({ repos, repoIssues, viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await openR(page);
    await page.goto(url);
    const dot = (name) => page.locator('#projects .project-item', { hasText: name }).locator('.pdot');
    await page.locator('#projects .pdot-blocked').waitFor();
    assert.match(await dot('alpha').getAttribute('class'), /pdot-blocked/);
    assert.match(await dot('Bravo').getAttribute('class'), /pdot-yours/);
    assert.match(await dot('charlie').getAttribute('class'), /pdot-working/);
    assert.doesNotMatch(await dot('delta').getAttribute('class'), /pdot-(blocked|yours|working)/);
  });
});

test('au survol d\'un point, sa légende apparaît', async () => {
  await withPanel({ repos, repoIssues, viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await openR(page);
    await page.goto(url);
    await page.locator('#projects .pdot-blocked').waitFor();
    assert.equal(await page.locator('#projects .pdot-blocked').getAttribute('title'), 'Bloqué');
    assert.equal(await page.locator('#projects .pdot-yours').getAttribute('title'), 'À vous de jouer');
    assert.equal(await page.locator('#projects .pdot-working').getAttribute('title'), 'En cours');
    assert.equal(await page.getByRole('img', { name: 'Bloqué' }).count(), 1);
  });
});

test('en faisant défiler le tableau, la liste reste visible', async () => {
  const many = Array.from({ length: 30 }, (_, i) => issue(100 + i, `Demande ${i}`, ['factory:feature', 'factory:queued']));
  await withPanel({ repos, repoIssues, issues: many, viewport: { width: 1280, height: 700 } }, async ({ page, url }) => {
    await openR(page);
    await page.goto(url);
    await page.locator('.ticket').first().waitFor();
    await page.mouse.wheel(0, 2000);
    await page.waitForFunction(() => window.scrollY > 500);
    const box = await page.locator('#projects').boundingBox();
    assert.ok(box.y <= 1 && box.y + box.height >= 699, `still in view: ${JSON.stringify(box)}`);
  });
});

test('sur téléphone, toucher le nom du projet ouvre la liste en plein écran ; toucher un projet l\'ouvre et referme la liste ; un point rouge apparaît près du nom', async () => {
  await withPanel({ repos, repoIssues, viewport: { width: 390, height: 800 } }, async ({ page, url }) => {
    await openR(page);
    await page.goto(url);
    assert.equal(await page.locator('#projects').isVisible(), false);
    const button = page.locator('#project-switch');
    await button.locator('.pdot-blocked').waitFor();
    assert.equal(await button.locator('.pdot-blocked').getAttribute('title'), 'Un autre projet est bloqué');
    await button.click();
    const dialog = page.locator('#projects-dialog');
    await dialog.waitFor();
    const box = await dialog.boundingBox();
    assert.ok(box.width >= 389 && box.height >= 799, `full screen: ${JSON.stringify(box)}`);
    assert.deepEqual(await names(page, '#projects-dialog'), ['alpha', 'Bravo', 'charlie', 'delta', 'r']);
    await dialog.locator('.project-item', { hasText: 'Bravo' }).click();
    await page.waitForFunction(() => document.getElementById('project-name').textContent === 'Bravo');
    assert.equal(await dialog.isVisible(), false);
    assert.equal(await button.locator('.pdot-blocked').count(), 1, 'alpha still blocked');
  });
});

// Issue #692: on a phone, the project's name in the switch button was always cut by 8 px (« Atlasnor… »),
// and a very long name pushed the page sideways instead of ending with « … ».
test('sur téléphone, le nom du projet s\'affiche en entier ; un nom trop long finit par « … » au bord de l\'écran sans faire déborder la page', async () => {
  const long = 'o/' + 'un-nom-de-projet-vraiment-tres-long-pour-un-telephone-xyz';
  await withPanel({ repos: [...repos, 'o/Atlasnord', long], viewport: { width: 390, height: 800 } }, async ({ page, url }) => {
    const open = async (name) => {
      await page.evaluate((n) => localStorage.setItem('factory.project', n), name);
      await page.goto(url);
      await page.waitForFunction((n) => document.getElementById('project-switch-name')?.textContent === n, name.slice(2));
      await page.evaluate(() => document.fonts.ready);
      return page.evaluate(() => {
        const name = document.getElementById('project-switch-name');
        const button = document.getElementById('project-switch').getBoundingClientRect();
        const head = document.querySelector('.head-title').getBoundingClientRect();
        return { scroll: name.scrollWidth, client: name.clientWidth, page: document.documentElement.scrollWidth, buttonRight: button.right, headRight: head.right };
      });
    };
    await page.goto(url);
    const short = await open('o/Atlasnord');
    assert.ok(short.scroll <= short.client, `short name not cut: ${JSON.stringify(short)}`);
    const cut = await open(long);
    assert.ok(cut.page <= 390, `page does not overflow: ${JSON.stringify(cut)}`);
    assert.ok(cut.scroll > cut.client, `long name ends with « … »: ${JSON.stringify(cut)}`);
    assert.ok(Math.abs(cut.headRight - cut.buttonRight) <= 2, `button reaches « Plus », the end of its room on the line: ${JSON.stringify(cut)}`);
  });
});

test('sans projet mémorisé, le panneau ouvre le projet le plus récemment modifié, pas le premier de la liste', async () => {
  await withPanel({ repos, repoIssues, viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#projects .project-item[aria-current="true"]').waitFor();
    assert.equal(await page.locator('#project-name').textContent(), 'r');
  });
});

test('quand une demande d\'un autre projet change d\'état, son point se met à jour en moins d\'une minute, sans perdre le focus', async () => {
  const live = { ...repoIssues };
  await withPanel({ repos, repoIssues: live, viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await page.clock.install();
    await openR(page);
    await page.goto(url);
    const delta = page.locator('#projects .project-item', { hasText: 'delta' });
    await page.locator('#projects .pdot-blocked').waitFor();
    assert.doesNotMatch(await delta.locator('.pdot').getAttribute('class'), /pdot-blocked/);
    await delta.focus();
    live['o/delta'] = [issue(9, 'Bloquée', ['factory:feature', 'factory:building', 'factory:blocked'])];
    await page.clock.runFor(31_000);
    await page.waitForFunction(() => [...document.querySelectorAll('#projects .project-item')].find((b) => b.textContent === 'delta')?.querySelector('.pdot-blocked'));
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'delta');
  });
});

test('un autre projet dont la demande attend seulement la fusion d\'une autre (« En attente de la n° … ») a un point gris', async () => {
  const waiting = { 'o/delta': [issue(4, 'Attend', ['factory:feature', 'factory:building', 'factory:blocked'], { comments: 1 })] };
  const repoComments = { 'o/delta': { 4: [{ id: 1, body: '<!-- factory-agent -->\nJ\'attends.\n<!-- factory-waits-for #12 -->', user: { login: 'o' }, created_at: new Date().toISOString(), html_url: 'https://github.com/o/delta/issues/4#issuecomment-1' }] } };
  await withPanel({ repos, repoIssues: { ...repoIssues, ...waiting }, repoComments, viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await openR(page);
    await page.goto(url);
    await page.locator('#projects .pdot-blocked').waitFor();
    assert.match(await page.locator('#projects .project-item', { hasText: 'delta' }).locator('.pdot').getAttribute('class'), /pdot-working/);
  });
});

test('si GitHub ne répond pas pour un projet, son dernier point reste affiché', async () => {
  const failing = new Set();
  await withPanel({ repos, repoIssues, failing, viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await page.clock.install();
    await openR(page);
    await page.goto(url);
    await page.locator('#projects .pdot-blocked').waitFor();
    failing.add('/repos/o/alpha/issues');
    await page.clock.runFor(65_000);
    assert.match(await page.locator('#projects .project-item', { hasText: 'alpha' }).locator('.pdot').getAttribute('class'), /pdot-blocked/);
  });
});
