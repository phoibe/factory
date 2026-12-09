// Journeys of issue #544: the « Réglages généraux » page (models of the agents, machine of the tasks).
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
const roles = ['Plans et organisation', 'Écriture du code', 'Revue', 'Relectures d’une review générale', 'Tâches simples'];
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

test('la page montre Fable, Opus, Fable, Opus, Sonnet par défaut avec leur version et la machine des tâches', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    assert.deepEqual(await chosen(page), ['fable', 'opus', 'fable', 'opus', 'sonnet'].map(labelOf));
    assert.equal(await page.getByRole('combobox', { name: 'Écriture du code', exact: true }).locator('option').count(), MODEL_FAMILIES.length);
    await page.getByText('Prépare les questions et la fiche de chaque demande, écrit les plans et organise le développement.').waitFor();
    await page.getByText(/L’agent qui pilote chaque lancement garde le modèle de la routine du projet sur claude\.ai/).waitFor();
    await page.getByRole('group', { name: 'Modèles' }).waitFor();
    const machine = page.getByRole('group', { name: 'Machine des tâches' });
    assert.equal(await machine.getByRole('radio', { name: 'Serveur de dev' }).isChecked(), true);
    await machine.getByRole('radio', { name: 'Machines GitHub' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Enregistrer' }).isDisabled(), true);
  });
});

test('un modèle changé est enregistré avec la machine et les autres réglages gardés', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server', labels: ['self-hosted'] } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    await page.getByRole('combobox', { name: 'Écriture du code', exact: true }).selectOption('sonnet');
    await page.getByRole('radio', { name: 'Machines GitHub' }).check();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Réglages généraux enregistrés : ils servent dès le prochain lancement.', { exact: false }).waitFor({ timeout: 5000 });
    const puts = writes.filter((w) => w.method === 'PUT' && w.path === '/repos/phoibe/factory/contents/settings.json');
    assert.equal(puts.length, 1);
    assert.equal(puts[0].body.branch, 'factory-runners');
    assert.deepEqual(decode(puts[0]), { machine: 'github', labels: ['self-hosted'], models: { code: 'sonnet' }, efforts: {}, economy: true, night: { from: 22, to: 7 } });
    assert.ok(writes.some((w) => w.method === 'POST' && w.path === '/repos/phoibe/factory/actions/workflows/runners.yml/dispatches'));
    assert.ok(!writes.some((w) => w.path === '/repos/o/r/contents/factory.config.json'), 'the project rules did not change');
  });
});

test('un modèle seul changé n\'attend pas le contrôle des machines', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server' } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    await page.getByRole('combobox', { name: 'Revue', exact: true }).selectOption('opus');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Réglages généraux enregistrés', { exact: false }).waitFor({ timeout: 5000 });
    assert.ok(!writes.some((w) => w.path.endsWith('/runners.yml/dispatches')));
  });
});

test('les choix enregistrés s\'affichent au retour sur la page', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'github', models: { plan: 'opus', code: 'haiku', review: 'sonnet', audit: 'haiku', simple: 'fable' } } } }, async ({ page, url }) => {
    await openPage(page, url);
    const saved = ['opus', 'haiku', 'sonnet', 'haiku', 'fable'].map(labelOf);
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
    await page.getByRole('combobox', { name: 'Revue', exact: true }).waitFor(); // the page opens at once, filled when read
    const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth,
      selects: [...document.querySelectorAll('#general-view select')].map((s) => Math.round(s.getBoundingClientRect().right)) }));
    assert.ok(m.scroll <= m.width, `horizontal scroll: ${m.scroll} > ${m.width}`);
    // 11 lists: « Mode » (issue #643), then the engine and effort of each of the five roles.
    assert.ok(m.selects.length === 11 && m.selects.every((r) => r <= m.width), JSON.stringify(m));
  });
});

// DESIGN.md « Body »: 65 characters a line at most. The longest help (« Relectures d’une review générale »,
// issue #605) ran on one 135-character line on a computer.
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
    await page.getByRole('combobox', { name: 'Revue', exact: true }).selectOption('haiku');
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    assert.equal(await page.getByRole('combobox', { name: 'Revue', exact: true }).inputValue(), 'haiku');
    await page.getByText('Modifications non enregistrées').waitFor();
    // Clicking the top button while on the page keeps it too.
    await page.getByRole('button', { name: 'Réglages généraux', exact: true }).click();
    assert.equal(await page.getByRole('combobox', { name: 'Revue', exact: true }).inputValue(), 'haiku');
  });
});

test('un réglage qui ne se lit pas n\'est pas remplacé par les valeurs par défaut', async () => {
  for (const factoryFiles of [{ 'settings.json': 'pas du json {' }, null]) {
    await withPanel(factoryFiles ? { factoryFiles } : { failing: new Set(['/repos/phoibe/factory/contents/settings.json']) }, async ({ page, url }) => {
      await openPage(page, url);
      await page.getByText('Impossible de lire les réglages actuels. Réessayez dans un instant.').waitFor();
      assert.equal(await page.getByRole('button', { name: 'Enregistrer' }).isDisabled(), true);
      for (const r of roles) assert.equal(await page.getByRole('combobox', { name: r, exact: true }).isDisabled(), true, `${r} disabled`);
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

// Issue #570: the part-by-part reviewers of a general review have their own row.
test('la ligne Relectures d\'une review générale est juste sous Revue, sur Opus, avec les mêmes moteurs', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    assert.deepEqual((await page.getByRole('group', { name: 'Modèles' }).locator('.model-row label').allTextContents()).map((t) => t.trim()), roles);
    const row = page.getByRole('combobox', { name: 'Relectures d’une review générale', exact: true });
    assert.equal(await row.inputValue(), 'opus');
    const options = (s) => s.locator('option').allTextContents();
    assert.deepEqual(await options(row), MODEL_FAMILIES.map(familyLabel));
    assert.deepEqual(await options(row), await options(page.getByRole('combobox', { name: 'Revue', exact: true })));
    await page.getByText('Relit le code de chaque partie de l’appli et l’historique du projet pendant une review générale. La synthèse reste faite par « Revue ».').waitFor();
    assert.equal(await page.locator('#model-audit').getAttribute('aria-describedby'), 'model-audit-help');
  });
});

test('Fable choisi pour les relectures est enregistré seul, gardé après rechargement, et les autres lignes ne bougent pas', async () => {
  await withPanel({}, async ({ page, url, writes }) => {
    const { file } = await statefulSettings(page, { machine: 'dev-server', models: { code: 'sonnet' } });
    await openPage(page, url);
    await page.getByRole('combobox', { name: 'Relectures d’une review générale', exact: true }).selectOption('fable');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Réglages généraux enregistrés', { exact: false }).waitFor({ timeout: 5000 });
    assert.deepEqual(JSON.parse(file.text), { machine: 'dev-server', models: { code: 'sonnet', audit: 'fable' }, efforts: {}, economy: true, night: { from: 22, to: 7 } });
    assert.ok(!writes.some((w) => w.path.endsWith('/runners.yml/dispatches')));
    await openPage(page, url);
    assert.deepEqual(await chosen(page), ['fable', 'sonnet', 'fable', 'fable', 'sonnet'].map(labelOf));
    await page.getByRole('combobox', { name: 'Relectures d’une review générale', exact: true }).selectOption('opus');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.waitForFunction(() => document.querySelector('#general')?.textContent.includes('Tout est enregistré'), null, { timeout: 5000 });
    assert.deepEqual(JSON.parse(file.text).models, { code: 'sonnet' });
  });
});

// Review #556, finding 1: GitHub lets the browser keep the settings 60 s; the second save must send the sha the first
// one left, and the reopened page must show what was saved. (Playwright's routing bypasses the HTTP cache: the unit
// test in test/panel-machine.test.mjs pins the no-store read; this one guards the journey.)
test('deux enregistrements de suite passent et la page rouverte montre le dernier', async () => {
  await withPanel({}, async ({ page, url }) => {
    const { puts } = await statefulSettings(page, { machine: 'dev-server' });
    await openPage(page, url);
    await page.getByRole('combobox', { name: 'Revue', exact: true }).selectOption('opus');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Réglages généraux enregistrés', { exact: false }).waitFor({ timeout: 5000 });
    await page.getByRole('combobox', { name: 'Revue', exact: true }).selectOption('haiku');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.waitForFunction(() => document.querySelector('#general')?.textContent.includes('Tout est enregistré'), null, { timeout: 5000 });
    assert.deepEqual(puts, ['v1', 'v2']);
    await page.getByRole('button', { name: '← Retour au projet' }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
    assert.equal(await page.getByRole('combobox', { name: 'Revue', exact: true }).inputValue(), 'haiku');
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
  await page.getByRole('combobox', { name: 'Revue', exact: true }).waitFor({ timeout: 5000 });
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

// Issue #606: the « Revue » role also does the scope check (the only on-screen change of that request).
test('sous le rôle Revue, je lis qu\'il fait aussi la vérification de portée', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    assert.equal((await page.locator('#model-review-help').textContent()).trim(), 'Relecture finale du code avant chaque PR, vérification de portée, revue de sécurité, synthèse d’une review générale.');
    assert.equal(await page.locator('#model-review').getAttribute('aria-describedby'), 'model-review-help');
  });
});
