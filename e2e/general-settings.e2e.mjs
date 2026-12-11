// Journeys of issue #544: the « Réglages généraux » page (models of the agents, machine of the tasks). Issue #788: two
// roles, « Réfléchir » and « Exécuter », each with its engine and its effort.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';
import { MODEL_FAMILIES, familyLabel } from '../scripts/lib/models.mjs';

const decode = (w) => JSON.parse(Buffer.from(w.body.content, 'base64').toString('utf8'));
const openPage = async (page, url) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Réglages généraux' }).click();
  await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
  await page.locator('#general:not([aria-busy])').waitFor(); // opened at once, filled when the settings are read
};
const labelOf = (id) => familyLabel(MODEL_FAMILIES.find((f) => f.id === id));
const roles = ['Réfléchir', 'Exécuter'];
const ROLES = ['think', 'execute'];
const settingsPuts = (writes) => writes.filter((w) => w.method === 'PUT' && w.path === '/repos/phoibe/factory/contents/settings.json');
const save = async (page) => {
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await page.getByText('Réglages généraux enregistrés', { exact: false }).waitFor({ timeout: 5000 });
};
const chosen = (page) => Promise.all(roles.map((r) => page.getByRole('combobox', { name: r, exact: true }).evaluate((s) => s.selectedOptions[0].textContent)));

test('la barre du haut montre Réglages généraux avant Se déconnecter et le retour ramène au projet', async () => {
  await withPanel({}, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    const labels = (await page.locator('#nav [data-menu]').allTextContents()).map((t) => t.trim());
    assert.equal(labels.at(-1), 'Se déconnecter');
    assert.equal(labels.at(-2), 'Réglages généraux');
    await page.locator('#general-open').click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    assert.equal(await page.locator('.project-head').isVisible(), false);
    assert.equal(await page.locator('#general-open').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByRole('tab', { name: 'Paramètres' }).isVisible(), false);
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    assert.equal(await page.locator('.project-head').isVisible(), true);
    assert.equal(await page.getByRole('tab', { name: 'Paramètres' }).getAttribute('aria-selected'), 'true', 'the project is as it was');
    assert.equal(await page.getByRole('heading', { name: 'Réglages généraux' }).count(), 0);
  });
});

test('la page montre Réfléchir sur Fable et Exécuter sur Opus par défaut, avec leur version et la machine des tâches', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    const group = page.getByRole('group', { name: 'Modèles' });
    assert.deepEqual((await group.locator('.model-row label').allTextContents()).map((t) => t.trim()), roles);
    assert.deepEqual(await chosen(page), ['fable', 'opus'].map(labelOf));
    assert.deepEqual(await Promise.all(ROLES.map((r) => page.locator(`#effort-${r}`).inputValue())), ['high', 'medium']);
    for (const r of roles) assert.deepEqual(await page.getByRole('combobox', { name: r, exact: true }).locator('option').allTextContents(), MODEL_FAMILIES.map(familyLabel));
    for (const r of ROLES) assert.equal(await page.locator(`#model-${r}`).getAttribute('aria-describedby'), `model-${r}-help`);
    assert.ok((await page.locator('#model-think-help').textContent()).trim().length > 20);
    // Design critique of #788: no explanatory paragraph under the two roles (« Textes à l'écran »).
    assert.equal(await group.locator('p:not([id$="-help"])').count(), 0);
    const machine = page.getByRole('group', { name: 'Machine des tâches' });
    assert.equal(await machine.getByRole('radio', { name: 'Serveur de dev' }).isChecked(), true);
    await machine.getByRole('radio', { name: 'Machines GitHub' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Enregistrer' }).isDisabled(), true);
  });
});

test('le bloc Modèles n a plus ni liste Mode, ni Se passer de Fable, ni Revues allégées', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    assert.equal(await page.locator('#general select').count(), 4, 'the engine and effort of the two roles');
    for (const id of ['mode', 'without-fable', 'economy']) assert.equal(await page.locator(`#${id}`).count(), 0, id);
    assert.equal(await page.getByRole('checkbox').count(), 0);
  });
});

test('la liste Effort propose Faible, Moyen, Élevé, Très élevé et rien au-delà', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    for (const r of ROLES) {
      const options = page.locator(`#effort-${r} option`);
      assert.deepEqual((await options.allTextContents()).map((t) => t.trim()), ['Faible', 'Moyen', 'Élevé', 'Très élevé'], r);
      assert.deepEqual(await options.evaluateAll((os) => os.map((o) => o.value)), ['low', 'medium', 'high', 'xhigh'], r);
    }
    await page.getByRole('combobox', { name: 'Effort, Réfléchir', exact: true }).waitFor();
  });
});

// Issue #788: the five roles of before are carried over, Réfléchir from plan else review, Exécuter from code else simple.
test('des réglages d avant affichent Réfléchir et Exécuter repris des anciens rôles', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server', models: { review: 'opus', simple: 'haiku', audit: 'sonnet' }, efforts: { review: 'low', code: 'xhigh' }, economy: false } } }, async ({ page, url }) => {
    await openPage(page, url);
    assert.deepEqual(await chosen(page), ['opus', 'haiku'].map(labelOf));
    assert.deepEqual(await Promise.all(ROLES.map((r) => page.locator(`#effort-${r}`).inputValue())), ['low', 'xhigh']);
    await page.locator('#general').getByText('Tout est enregistré').waitFor();
  });
});

test('enregistrer des réglages d avant n écrit plus que Réfléchir et Exécuter, sans economy', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server', labels: ['self-hosted'], models: { plan: 'opus', code: 'sonnet', audit: 'haiku' }, efforts: { simple: 'low' }, economy: false } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    await page.locator('#effort-think').selectOption({ label: 'Très élevé' });
    await save(page);
    const puts = settingsPuts(writes);
    assert.equal(puts.length, 1);
    assert.deepEqual(decode(puts[0]), { machine: 'dev-server', labels: ['self-hosted'], models: { think: 'opus', execute: 'sonnet' }, efforts: { think: 'xhigh', execute: 'low' }, night: { from: 22, to: 7 } });
  });
});

test('un effort changé, enregistré puis rechargé est conservé ; remis à sa valeur de départ il disparaît', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server' } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    await page.locator('#effort-execute').selectOption({ label: 'Faible' });
    await save(page);
    assert.deepEqual(decode(settingsPuts(writes)[0]), { machine: 'dev-server', models: {}, efforts: { execute: 'low' }, night: { from: 22, to: 7 } });
  });
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server', efforts: { execute: 'low' } } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    assert.equal(await page.locator('#effort-execute').inputValue(), 'low');
    await page.locator('#effort-execute').selectOption({ label: 'Moyen' });
    await save(page);
    assert.deepEqual(decode(settingsPuts(writes)[0]).efforts, {});
  });
});

test('après avoir changé un moteur ou un effort, le focus reste dessus', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    await page.locator('#effort-execute').focus();
    await page.locator('#effort-execute').selectOption({ label: 'Élevé' });
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'effort-execute');
    await page.locator('#model-think').focus();
    await page.locator('#model-think').selectOption('opus');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'model-think');
  });
});

test('un modèle changé est enregistré avec la machine et les autres réglages gardés', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server', labels: ['self-hosted'] } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    await page.getByRole('combobox', { name: 'Exécuter', exact: true }).selectOption('sonnet');
    await page.getByRole('radio', { name: 'Machines GitHub' }).check();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Réglages généraux enregistrés : ils servent dès le prochain lancement.', { exact: false }).waitFor({ timeout: 5000 });
    const puts = writes.filter((w) => w.method === 'PUT' && w.path === '/repos/phoibe/factory/contents/settings.json');
    assert.equal(puts.length, 1);
    assert.equal(puts[0].body.branch, 'factory-runners');
    assert.deepEqual(decode(puts[0]), { machine: 'github', labels: ['self-hosted'], models: { execute: 'sonnet' }, efforts: {}, night: { from: 22, to: 7 } });
    assert.ok(writes.some((w) => w.method === 'POST' && w.path === '/repos/phoibe/factory/actions/workflows/runners.yml/dispatches'));
    assert.ok(!writes.some((w) => w.path === '/repos/o/r/contents/factory.config.json'), 'the project rules did not change');
  });
});

test('un modèle seul changé n\'attend pas le contrôle des machines', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server' } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    await page.getByRole('combobox', { name: 'Réfléchir', exact: true }).selectOption('opus');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Réglages généraux enregistrés', { exact: false }).waitFor({ timeout: 5000 });
    assert.ok(!writes.some((w) => w.path.endsWith('/runners.yml/dispatches')));
  });
});

test('les choix enregistrés s\'affichent au retour sur la page', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'github', models: { think: 'opus', execute: 'haiku' } } } }, async ({ page, url }) => {
    await openPage(page, url);
    const saved = ['opus', 'haiku'].map(labelOf);
    assert.deepEqual(await chosen(page), saved);
    assert.equal(await page.getByRole('radio', { name: 'Machines GitHub' }).isChecked(), true);
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    assert.deepEqual(await chosen(page), saved);
  });
});

test('l\'onglet Paramètres n\'a plus Tous les projets et son lien ouvre la page', async () => {
  await withPanel({}, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await page.getByText('Avancé', { exact: true }).click();
    await page.getByRole('group', { name: 'Machine des tâches', exact: true }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Tous les projets' }).count(), 0);
    assert.equal(await page.getByRole('group', { name: 'Machine des tâches par défaut' }).count(), 0);
    await page.getByRole('radio', { name: /Comme le réglage de tous les projets/ }).waitFor();
    await page.getByRole('button', { name: 'Changer le réglage de tous les projets' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
  });
});

test('sur téléphone la page tient sur une colonne', async () => {
  await withPanel({ viewport: { width: 390, height: 844 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.getByText('Plus', { exact: true }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('combobox', { name: 'Réfléchir', exact: true }).waitFor(); // the page opens at once, filled when read
    const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth,
      selects: [...document.querySelectorAll('#general-view select')].map((s) => Math.round(s.getBoundingClientRect().right)) }));
    assert.ok(m.scroll <= m.width, `horizontal scroll: ${m.scroll} > ${m.width}`);
    // 4 lists: the engine and effort of each of the two roles.
    assert.ok(m.selects.length === 4 && m.selects.every((r) => r <= m.width), JSON.stringify(m));
  });
});

// DESIGN.md « Body »: 65 characters a line at most (a help ran on one 135-character line on a computer, issue #605).
test('sur ordinateur les phrases d\'aide des rôles gardent 65 caractères par ligne au plus', async () => {
  await withPanel({ viewport: { width: 1280, height: 900 } }, async ({ page, url }) => {
    await openPage(page, url);
    const lines = await page.evaluate(() => [...document.querySelectorAll('.model-row p')].flatMap((p) => {
      const t = p.firstChild; const range = document.createRange(); const out = []; let top = null; let line = '';
      for (let i = 0; i < t.length; i++) {
        range.setStart(t, i); range.setEnd(t, i + 1);
        const r = range.getClientRects()[0];
        if (r && top !== null && Math.abs(r.top - top) > 4) { out.push(line.trim()); line = ''; }
        if (r) top = r.top;
        line += t.data[i];
      }
      return [...out, line.trim()];
    }));
    const long = lines.filter((l) => l.length > 65);
    assert.deepEqual(long, [], 'help lines over 65 characters');
  });
});

test('un choix non enregistré reste là quand je reviens sur la page', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    await page.getByRole('combobox', { name: 'Réfléchir', exact: true }).selectOption('haiku');
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    assert.equal(await page.getByRole('combobox', { name: 'Réfléchir', exact: true }).inputValue(), 'haiku');
    await page.getByText('Modifications non enregistrées').waitFor();
    // Clicking the top button while on the page keeps it too.
    await page.getByRole('button', { name: 'Réglages généraux', exact: true }).click();
    assert.equal(await page.getByRole('combobox', { name: 'Réfléchir', exact: true }).inputValue(), 'haiku');
  });
});

test('un réglage qui ne se lit pas n\'est pas remplacé par les valeurs par défaut', async () => {
  for (const factoryFiles of [{ 'settings.json': 'pas du json {' }, null]) {
    await withPanel(factoryFiles ? { factoryFiles } : { failing: new Set(['/repos/phoibe/factory/contents/settings.json']) }, async ({ page, url }) => {
      await openPage(page, url);
      await page.getByText('Impossible de lire les réglages actuels. Réessayez dans un instant.').waitFor();
      assert.equal(await page.getByRole('button', { name: 'Enregistrer' }).isDisabled(), true);
      for (const r of roles) assert.equal(await page.getByRole('combobox', { name: r, exact: true }).isDisabled(), true, `${r} disabled`);
      for (const r of ROLES) assert.equal(await page.locator(`#effort-${r}`).isDisabled(), true, `effort ${r} disabled`);
      // DESIGN.md « Boutons et champs inactifs : opacité 55 % » holds for the lists and the radios too.
      const looks = await page.evaluate(() => [...document.querySelectorAll('#general :is(button, select, input):disabled')]
        .map((e) => ({ id: e.id || e.value, opacity: getComputedStyle(e).opacity, cursor: getComputedStyle(e).cursor })));
      assert.deepEqual(looks.filter((l) => l.opacity !== '0.55' || l.cursor !== 'default'), [], 'not at 55 %');
      for (const radio of await page.locator('#general input[type=radio]').all()) assert.equal(await radio.isDisabled(), true);
      assert.equal(await page.locator('#general').getByText('Tout est enregistré').count(), 0, 'nothing claims to be saved');
    });
  }
});

test('un réglage jamais créé (404) montre les valeurs par défaut sans erreur', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    assert.equal(await page.getByText('Impossible de lire les réglages actuels').count(), 0);
  });
});

// Review #556, round 2, finding 6: pressed, the button changes colour only; the top bar never moves.
test('le bouton Réglages généraux enfoncé garde sa largeur', async () => {
  await withPanel({ viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    const width = () => page.locator('#general-open').evaluate((b) => b.getBoundingClientRect().width);
    const before = await width();
    await page.locator('#general-open').click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    assert.equal(await page.locator('#general-open').getAttribute('aria-pressed'), 'true');
    assert.equal(await width(), before);
  });
});

test('le focus va sur le titre à l\'ouverture et revient au bouton du haut à la fermeture', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'general-title');
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'general-open');
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await page.getByText('Avancé', { exact: true }).click();
    await page.getByRole('button', { name: 'Changer le réglage de tous les projets' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Changer le réglage de tous les projets');
  });
});

test('sur téléphone le focus revient sur « Plus » quand le bouton du haut est caché', async () => {
  await withPanel({ viewport: { width: 390, height: 844 } }, async ({ page, url }) => {
    await page.goto(url);
    assert.equal(await page.locator('#general-open').getAttribute('aria-pressed'), 'false', 'in the markup');
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.getByText('Plus', { exact: true }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    assert.equal(await page.evaluate(() => document.activeElement?.tagName + ':' + document.activeElement?.parentElement?.id), 'SUMMARY:more');
  });
});

// settings.json on the factory-runners branch, kept between reads and saves (with the sha GitHub would check).
async function statefulSettings(page, initial) {
  const file = { text: JSON.stringify(initial), n: 1 };
  const puts = [];
  await page.route('https://api.github.com/repos/phoibe/factory/contents/settings.json**', async (route) => {
    const req = route.request();
    const headers = { 'cache-control': 'private, max-age=60, s-maxage=60' };
    if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify({ content: Buffer.from(file.text).toString('base64'), encoding: 'base64', sha: `v${file.n}` }) });
    const body = req.postDataJSON();
    puts.push(body.sha);
    if (body.sha !== `v${file.n}`) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ message: 'sha mismatch' }) });
    file.text = Buffer.from(body.content, 'base64').toString('utf8');
    file.n += 1;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ content: { sha: `v${file.n}` } }) });
  });
  return { file, puts };
}

test('Fable choisi pour Exécuter est enregistré seul, gardé après rechargement, et Réfléchir ne bouge pas', async () => {
  await withPanel({}, async ({ page, url, writes }) => {
    const { file } = await statefulSettings(page, { machine: 'dev-server', models: { think: 'sonnet' } });
    await openPage(page, url);
    await page.getByRole('combobox', { name: 'Exécuter', exact: true }).selectOption('fable');
    await save(page);
    assert.deepEqual(JSON.parse(file.text), { machine: 'dev-server', models: { think: 'sonnet', execute: 'fable' }, efforts: {}, night: { from: 22, to: 7 } });
    assert.ok(!writes.some((w) => w.path.endsWith('/runners.yml/dispatches')));
    await openPage(page, url);
    assert.deepEqual(await chosen(page), ['sonnet', 'fable'].map(labelOf));
    await page.getByRole('combobox', { name: 'Exécuter', exact: true }).selectOption('opus');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.waitForFunction(() => document.querySelector('#general')?.textContent.includes('Tout est enregistré'), null, { timeout: 5000 });
    assert.deepEqual(JSON.parse(file.text).models, { think: 'sonnet' });
  });
});

// Review #556, finding 1: GitHub lets the browser keep the settings 60 s; the second save must send the sha the first
// one left, and the reopened page must show what was saved. (Playwright's routing bypasses the HTTP cache: the unit
// test in test/panel-machine.test.mjs pins the no-store read; this one guards the journey.)
test('deux enregistrements de suite passent et la page rouverte montre le dernier', async () => {
  await withPanel({}, async ({ page, url }) => {
    const { puts } = await statefulSettings(page, { machine: 'dev-server' });
    await openPage(page, url);
    await page.getByRole('combobox', { name: 'Réfléchir', exact: true }).selectOption('opus');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Réglages généraux enregistrés', { exact: false }).waitFor({ timeout: 5000 });
    await page.getByRole('combobox', { name: 'Réfléchir', exact: true }).selectOption('haiku');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.waitForFunction(() => document.querySelector('#general')?.textContent.includes('Tout est enregistré'), null, { timeout: 5000 });
    assert.deepEqual(puts, ['v1', 'v2']);
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    assert.equal(await page.getByRole('combobox', { name: 'Réfléchir', exact: true }).inputValue(), 'haiku');
  });
});

// Review #556, finding 4: the project list stays on screen beside the general page; a click on it must show the project.
test('choisir un autre projet dans la liste ferme la page et montre son Suivi', async () => {
  await withPanel({ repos: ['o/r', 'o/autre'], viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    await page.locator('#projects .project-item', { hasText: 'autre' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#general-view').isVisible(), false);
    const board = page.getByRole('tab', { name: 'Suivi' });
    assert.equal(await board.isVisible(), true);
    assert.equal(await board.getAttribute('aria-selected'), 'true');
    assert.equal(await page.getByRole('heading', { level: 1, name: 'autre' }).count(), 1);
  });
});

// Review #556, finding 5: the read can take seconds on a phone; nothing showed it, and it applied after a logout.
const slowSettings = { slowReads: [[/\/repos\/phoibe\/factory\/contents\/settings\.json/, 2500]], viewport: { width: 1280, height: 800 } };
// Round 2, finding 3: the page opens at once with « Chargement… » inside it; the top button keeps its label, its
// width and the focus moves to the page's title (on a phone the button is in « Plus », which closes on the tap).
const opensAtOnce = async (page, open) => {
  const button = page.locator('#general-open');
  const width = await button.evaluate((b) => b.getBoundingClientRect().width);
  await open();
  const heading = page.getByRole('heading', { name: 'Réglages généraux', level: 1 });
  await heading.waitFor({ timeout: 1000 });
  const form = page.locator('#general');
  assert.equal(await form.getAttribute('aria-busy'), 'true');
  assert.equal((await form.innerText()).trim(), 'Chargement…');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'general-title');
  assert.equal(await button.textContent(), 'Réglages généraux');
  assert.equal(await button.isDisabled(), false);
  // On a phone « Plus » closed on the tap: the button is out of sight there.
  if (await button.isVisible()) assert.equal(await button.evaluate((b) => b.getBoundingClientRect().width), width);
  await page.getByRole('combobox', { name: 'Réfléchir', exact: true }).waitFor({ timeout: 5000 });
  assert.equal(await form.getAttribute('aria-busy'), null);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'general-title');
};
test('la page Réglages généraux s\'ouvre tout de suite et montre qu\'elle charge', async () => {
  await withPanel(slowSettings, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await opensAtOnce(page, () => page.locator('#general-open').click());
  });
});

test('sur téléphone, la page Réglages généraux s\'ouvre tout de suite depuis « Plus » et montre qu\'elle charge', async () => {
  await withPanel({ ...slowSettings, viewport: { width: 390, height: 844 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.getByText('Plus', { exact: true }).click();
    await opensAtOnce(page, () => page.getByRole('button', { name: 'Réglages généraux' }).click());
  });
});

test('choisir un autre projet pendant la lecture ferme la page, et la réponse tardive ne la rouvre pas', async () => {
  await withPanel({ ...slowSettings, repos: ['o/r', 'o/autre'] }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.locator('#general-open').click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor({ timeout: 1000 });
    await page.locator('#projects .project-item', { hasText: 'autre' }).click();
    await page.getByRole('heading', { level: 1, name: 'autre' }).waitFor();
    await page.waitForTimeout(3000); // the late answer arrives
    assert.equal(await page.locator('#general-view').isVisible(), false);
    assert.equal(await page.getByRole('tab', { name: 'Suivi' }).isVisible(), true);
  });
});

test('se déconnecter pendant la lecture garde la connexion, et la connexion suivante ouvre le Suivi', async () => {
  await withPanel(slowSettings, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.locator('#general-open').click();
    await page.getByRole('button', { name: 'Se déconnecter' }).click();
    const login = page.getByRole('heading', { name: 'Connectez le panneau à GitHub' });
    await login.waitFor();
    await page.waitForTimeout(3000); // the late answer arrives
    assert.equal(await login.isVisible(), true);
    await page.locator('#token').fill('test');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).isVisible(), false);
    assert.equal(await page.getByRole('tab', { name: 'Suivi' }).getAttribute('aria-selected'), 'true');
  });
});

// Re-critique of #643: on a phone every effort list has the same width and every row the same layout, whatever the
// efforts chosen; and no list cuts any of its names, chosen or not.
const MIXED = { machine: 'dev-server', efforts: { think: 'xhigh', execute: 'low' } };
async function phoneRows(page, url, width) {
  await page.goto(url);
  await page.getByRole('tab', { name: 'Suivi' }).waitFor();
  await page.getByText('Plus', { exact: true }).click();
  await page.getByRole('button', { name: 'Réglages généraux' }).click();
  await page.locator('#general:not([aria-busy])').waitFor();
  return page.evaluate(({ roles, width }) => {
    const ctx = document.createElement('canvas').getContext('2d');
    const widest = (s) => { const cs = getComputedStyle(s); ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      return Math.ceil(Math.max(...[...s.options].map((o) => ctx.measureText(o.text).width)) + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 20); };
    return roles.map((r) => {
      const m = document.getElementById(`model-${r}`); const e = document.getElementById(`effort-${r}`);
      const a = m.getBoundingClientRect(); const b = e.getBoundingClientRect();
      return { r, layout: Math.abs(a.bottom - b.bottom) <= 1 ? 'side' : b.top >= a.bottom ? 'stacked' : 'other',
        effortWidth: Math.round(b.width), effortLeft: Math.round(b.left), right: Math.round(Math.max(a.right, b.right)),
        clipped: [[m, a], [e, b]].filter(([s, box]) => widest(s) > Math.floor(box.width)).map(([s]) => s.id), width };
    });
  }, { roles: ROLES, width });
}
test('sur téléphone, à toute largeur, les deux lignes ont la même disposition et aucun nom n est coupé', async () => {
  for (const width of [320, 360, 375, 390, 420, 600]) {
    await withPanel({ viewport: { width, height: 900 }, factoryFiles: { 'settings.json': MIXED } }, async ({ page, url }) => {
      const rows = await phoneRows(page, url, width);
      assert.equal(new Set(rows.map((x) => x.layout)).size, 1, `rows differ at ${width} px: ${JSON.stringify(rows)}`);
      assert.notEqual(rows[0].layout, 'other', JSON.stringify(rows));
      assert.equal(new Set(rows.map((x) => x.effortWidth)).size, 1, `effort widths differ at ${width} px: ${JSON.stringify(rows)}`);
      assert.equal(new Set(rows.map((x) => x.effortLeft)).size, 1, `effort lists not lined up at ${width} px: ${JSON.stringify(rows)}`);
      assert.deepEqual(rows.flatMap((x) => x.clipped), [], `names clipped at ${width} px`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, `horizontal scroll at ${width} px`);
    });
  }
});
