// Journeys of issue #294: production on the owner's approval, with the « Mise en production » button.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const approval = { production: 'approval' };
const pending = [
  issue(11, 'Ajout du mode sombre', ['factory:awaiting-production'], { state: 'closed', pull_request: { merged_at: '2026-11-08T10:00:00Z' } }),
  issue(12, 'Correction du menu', ['factory:awaiting-production'], { state: 'closed', pull_request: { merged_at: '2026-11-08T11:00:00Z' } }),
];
const button = (page) => page.locator('#release');

test('dans les paramètres d\'un projet, le choix « Mise en production » existe et vaut « automatique » par défaut', async () => {
  await withPanel({}, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await page.getByRole('group', { name: 'Mise en production' }).waitFor();
    assert.equal(await page.locator('#production-auto').isChecked(), true);
    assert.equal(await page.locator('#production-approval').isChecked(), false);
  });
});

test('sur un projet « automatique », le haut de la page est inchangé : pas de bouton « Mise en production »', async () => {
  await withPanel({}, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#more > summary').waitFor();
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    assert.equal(await button(page).isVisible(), false);
  });
});

test('sur un projet « sur mon accord » sans rien en attente, le bouton est à côté de « Plus », grisé, avec « Rien en attente »', async () => {
  await withPanel({ config: approval }, async ({ page, url, writes }) => {
    await page.goto(url);
    await button(page).waitFor();
    assert.equal((await button(page).textContent()).trim(), 'Mise en production');
    assert.equal(await button(page).getAttribute('aria-disabled'), 'true');
    assert.equal(await button(page).getAttribute('title'), 'Rien en attente');
    const next = await page.evaluate(() => document.getElementById('release').nextElementSibling?.id);
    assert.equal(next, 'more');
    // Playwright waits forever on an aria-disabled button; a finger or a mouse still taps it.
    await button(page).click({ force: true });
    await page.locator('#toast', { hasText: 'Rien en attente' }).waitFor();
    assert.equal(await page.locator('#release-dialog').isVisible(), false);
    assert.equal(writes.length, 0);
  });
});

test('sur téléphone, le bouton reste visible en haut à côté de « Plus », pas dans le menu', async () => {
  await withPanel({ config: approval, awaiting: pending, viewport: { width: 390, height: 844 } }, async ({ page, url }) => {
    await page.goto(url);
    await button(page).waitFor();
    assert.equal(await button(page).isVisible(), true);
    assert.equal(await page.evaluate(() => document.getElementById('more-menu').contains(document.getElementById('release'))), false);
  });
});

test('avec deux modifications validées en attente, le bouton affiche « Mise en production (2) »', async () => {
  await withPanel({ config: approval, awaiting: pending }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (2)' }).waitFor();
  });
});

test('le clic ouvre la confirmation avec les deux titres ; « Annuler » ne change rien', async () => {
  await withPanel({ config: approval, awaiting: pending }, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (2)' }).click();
    const dialog = page.getByRole('dialog', { name: 'Mettre en production ces 2 modifications ?' });
    await dialog.waitFor();
    await dialog.getByText('Ajout du mode sombre').waitFor();
    await dialog.getByText('Correction du menu').waitFor();
    await dialog.getByRole('button', { name: 'Annuler' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(writes.length, 0);
    await page.getByRole('button', { name: 'Mise en production (2)' }).waitFor();
  });
});

test('« Confirmer » demande la mise en production des deux modifications, puis le bouton redevient grisé', async () => {
  await withPanel({ config: approval, awaiting: pending }, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (2)' }).click();
    await page.getByRole('dialog').getByRole('textbox', { name: 'Numéro de version' }).fill('1.0.0');
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmer' }).click();
    await page.getByText(/Mise en production lancée/).waitFor();
    const sent = writes.find((w) => w.method === 'POST' && w.path === '/repos/o/r/issues');
    assert.deepEqual(sent.body.labels, ['factory:production']);
    // Issue #661: the marker the relay reads comes first (the label goes once the stable relays read it).
    assert.ok(sent.body.body.startsWith('<!-- factory-production -->'), sent.body.body);
    assert.match(sent.body.body, /Ajout du mode sombre/);
    assert.equal(await button(page).getAttribute('aria-disabled'), 'true');
  });
});

test('passer un projet « sur mon accord » ne crée aucune branche : tout reste sur main (issue #790)', async () => {
  await withPanel({ branches: { main: 'm1' } }, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await page.locator('#production-approval').check();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Paramètres enregistrés. Ils s\'appliquent dans une minute environ.').waitFor({ timeout: 5000 });
    assert.equal(writes.filter((w) => w.path === '/repos/o/r/git/refs').length, 0);
    await button(page).waitFor();
  });
});

test('repasser le projet en « automatique » avec une modification en attente l\'envoie en ligne aussitôt', async () => {
  await withPanel({ config: approval, awaiting: pending.slice(0, 1) }, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (1)' }).waitFor();
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await page.locator('#production-auto').check();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Paramètres enregistrés. 1 modification mise en ligne.').waitFor({ timeout: 5000 });
    const sent = writes.find((w) => w.method === 'POST' && w.path === '/repos/o/r/issues');
    assert.deepEqual(sent?.body.labels, ['factory:production']);
    assert.equal(await button(page).isVisible(), false);
  });
});

test('si l\'envoi échoue, la fenêtre reste ouverte et dit « L\'envoi a échoué » avec quoi faire', async () => {
  await withPanel({ config: approval, awaiting: pending, forbidden: new Set(['/repos/o/r/issues']) }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (2)' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Numéro de version' }).fill('1.0.0');
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
    await dialog.getByRole('alert').filter({ hasText: 'L\'envoi a échoué. Le jeton n\'a pas accès à ce projet\u00a0: créez-en un qui y a accès.' }).waitFor();
    assert.equal(await dialog.isVisible(), true);
  });
});

// The stack sheet says how the project goes to production: « Manuelle » (a merge deploys nothing) is shown by itself.
const manualSheet = { files: { 'STACK.md': '# Stack technique\n\n## Mise en production\n- **Manuelle** — `git push prod main vX.Y.Z` depuis votre poste, après la publication d\'une version\n' } };

test('sans mode choisi, une fiche stack « Manuelle » : « Sur mon accord » est coché, proposé par la fiche, avec le bouton', async () => {
  await withPanel({ ...manualSheet, awaiting: pending }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (2)' }).waitFor();
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    const group = page.getByRole('group', { name: 'Mise en production' });
    await group.getByText('Proposé par la fiche stack.').waitFor();
    assert.equal(await page.locator('#production-approval').isChecked(), true);
    assert.equal(await page.locator('#production-external').count(), 0);
  });
});

test('l\'ancien choix « Externe » s\'affiche « Sur mon accord », et un projet sensible ne peut pas passer en automatique', async () => {
  await withPanel({ config: { production: 'external' } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    assert.equal(await page.locator('#production-approval').isChecked(), true);
    await page.locator('#sensitive').check();
    assert.equal(await page.locator('#production-auto').isDisabled(), true);
    assert.equal(await page.locator('#production-approval').isChecked(), true);
  });
});

// alignment of the followed projects: a project whose CHANGELOG has a « Non publié » section gives its version number at the click.
const changelog = { 'docs/CHANGELOG.md': '# Changelog\n\n## [Non publié]\n\n- Ajout du mode sombre\n\n## [0.17.0] - 2026-11-01\n\n- Avant\n' };

test('un projet versionné : la fenêtre demande le numéro de version, et la demande le porte', async () => {
  await withPanel({ config: approval, awaiting: pending, files: changelog }, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (2)' }).click();
    const dialog = page.getByRole('dialog');
    const field = dialog.getByRole('textbox', { name: 'Numéro de version' });
    await field.waitFor();
    await dialog.getByText('Dernière version : 0.17.0', { exact: true }).waitFor();
    await field.fill('0.18.0');
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
    await page.getByText(/Mise en production lancée/).waitFor();
    const sent = writes.find((w) => w.method === 'POST' && w.path === '/repos/o/r/issues');
    assert.equal(sent.body.title, 'Mise en production : version 0.18.0');
    assert.match(sent.body.body, /^Version : 0\.18\.0$/m);
  });
});

test('sur téléphone, le champ ouvre le clavier ordinaire, et des virgules tapées valent des points', async () => {
  await withPanel({ config: approval, awaiting: pending, files: changelog }, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (2)' }).click();
    const dialog = page.getByRole('dialog');
    const field = dialog.getByRole('textbox', { name: 'Numéro de version' });
    await field.waitFor();
    assert.equal(await field.getAttribute('inputmode'), null, 'pas de pavé numérique : il n\'a que la virgule');
    await field.fill('0,18,0');
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
    await page.getByText(/Mise en production lancée/).waitFor();
    const sent = writes.find((w) => w.method === 'POST' && w.path === '/repos/o/r/issues');
    assert.equal(sent.body.title, 'Mise en production : version 0.18.0');
  });
});

test('un numéro absent ou inférieur à la dernière version n\'envoie rien, et la fenêtre dit pourquoi', async () => {
  await withPanel({ config: approval, awaiting: pending, files: changelog }, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (2)' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Numéro de version' }).waitFor();
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
    await dialog.getByRole('alert').filter({ hasText: 'Indiquez le numéro de version.' }).waitFor();
    await dialog.getByRole('textbox', { name: 'Numéro de version' }).fill('0.16.0');
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
    await dialog.getByRole('alert').filter({ hasText: 'pas supérieur à la dernière version (0.17.0)' }).waitFor();
    assert.equal(writes.filter((w) => w.method === 'POST').length, 0);
  });
});

// Issue #701: each request writes its entry in docs/changelog.d/<n>.md; the window counts those files.
const emptyLog = { 'docs/CHANGELOG.md': '# Changelog\n\n## [Non publié]\n\n## [0.17.0] - 2026-11-01\n\n- Avant\n' };

test('« Non publié » vide et un fichier d\'entrée : la fenêtre accepte le numéro et la demande part', async () => {
  await withPanel({ config: approval, awaiting: pending, files: { ...emptyLog, 'docs/changelog.d': ['12.md', 'README.md'] } }, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (2)' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Numéro de version' }).fill('0.18.0');
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
    await page.getByText(/Mise en production lancée/).waitFor();
    const sent = writes.filter((w) => w.method === 'POST' && w.path === '/repos/o/r/issues');
    assert.equal(sent.length, 1);
    assert.match(sent[0].body.body, /^Version : 0\.18\.0$/m);
  });
});

test('« Non publié » vide et aucun fichier d\'entrée : la fenêtre refuse, rien à publier', async () => {
  for (const files of [{ ...emptyLog, 'docs/changelog.d': ['README.md'] }, emptyLog]) {
    await withPanel({ config: approval, awaiting: pending, files, branches: { main: 'c1' } }, async ({ page, url, writes }) => {
      await page.goto(url);
      await page.getByRole('button', { name: 'Mise en production (2)' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox', { name: 'Numéro de version' }).fill('0.18.0');
      await dialog.getByRole('button', { name: 'Confirmer' }).click();
      await dialog.getByRole('alert').filter({ hasText: 'rien à publier' }).waitFor();
      assert.equal(writes.length, 0);
    });
  }
});

test('un numéro inférieur à la dernière version est refusé même avec des fichiers d\'entrée', async () => {
  await withPanel({ config: approval, awaiting: pending, files: { ...changelog, 'docs/changelog.d': ['12.md'] } }, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (2)' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Numéro de version' }).fill('0.16.0');
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
    await dialog.getByRole('alert').filter({ hasText: 'pas supérieur à la dernière version (0.17.0)' }).waitFor();
    assert.equal(writes.length, 0);
  });
});

test('un projet sans CHANGELOG versionné : le numéro est demandé aussi, et doit s\'écrire comme 1.4.0', async () => {
  await withPanel({ config: approval, awaiting: pending }, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (2)' }).click();
    const dialog = page.getByRole('dialog');
    const field = dialog.getByRole('textbox', { name: 'Numéro de version' });
    await field.fill('v2');
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
    await dialog.getByRole('alert').filter({ hasText: 'de la forme 1.2.3' }).waitFor();
    await field.fill('2.0.0');
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
    await page.getByText(/Mise en production lancée/).waitFor();
    assert.match(writes.find((w) => w.method === 'POST' && w.path === '/repos/o/r/issues').body.body, /^Version : 2\.0\.0$/m);
  });
});

// Issue #671: a change waiting for production is listed by the request it delivers, never by its commit-style title.
test('la confirmation et la demande de mise en production nomment la modification par le titre français de sa demande', async () => {
  const merged = '2026-11-08T10:00:00Z';
  const body = '## Résumé\n\nCloses #560';
  const waiting = [issue(561, 'fix(screener): fetch Finnhub earnings once per run (#560)', ['factory:awaiting-production'], { state: 'closed', body, pull_request: { merged_at: merged } })];
  const request = issue(560, 'Le screener écarte des titres à cause de refus Finnhub', ['factory:bug'], { state: 'closed', closed_at: merged });
  const pr = { number: 561, title: waiting[0].title, merged_at: merged, body, html_url: 'https://github.com/o/r/pull/561' };
  await withPanel({ config: approval, awaiting: waiting, closed: [request], closedPulls: [pr] }, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.locator('.ticket', { hasText: 'Le screener écarte des titres' }).first().waitFor();
    await page.getByRole('button', { name: 'Mise en production (1)' }).click();
    const dialog = page.getByRole('dialog', { name: 'Mettre en production cette modification ?' });
    await dialog.getByText('Le screener écarte des titres à cause de refus Finnhub').waitFor();
    assert.equal(await dialog.getByText('fix(screener)').count(), 0);
    await dialog.getByRole('textbox', { name: 'Numéro de version' }).fill('1.0.0');
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
    await page.getByText(/Mise en production lancée/).waitFor();
    const sent = writes.find((w) => w.method === 'POST' && w.path === '/repos/o/r/issues');
    assert.match(sent.body.body, /^- Le screener écarte des titres à cause de refus Finnhub \(#561\)$/m);
  });
});

test('sans demande connue, une modification au titre de commit est listée « Modification n° … »', async () => {
  const waiting = [issue(562, 'fix(menu): close it on scroll', ['factory:awaiting-production'], { state: 'closed', body: 'Closes #9', pull_request: { merged_at: '2026-11-08T10:00:00Z' } })];
  await withPanel({ config: approval, awaiting: waiting }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Mise en production (1)' }).click();
    await page.getByRole('dialog').getByText('Modification n° 562').waitFor();
  });
});

// ---- Issue #968: a version prepared (cut, tagged) but never online ----
const PREPARED = { files: { 'docs/CHANGELOG.md': ['# Journal', '', '## [Non publié]', '', '## [1.3.0] - 2026-12-28', '', '- Mode sombre', '', '## [1.2.0] - 2026-12-01', '', '- Avant', ''].join('\n') } };
const asked = (state) => ({
  releases: [{ ...issue(40, 'Mise en production : version 1.3.0', ['factory:production'], { state: 'closed' }), body: '<!-- factory-production -->\nVersion : 1.3.0\n' }],
  comments: { 40: [{ id: 1, user: { login: 'github-actions[bot]' }, author_association: 'NONE', created_at: '2026-12-28T10:00:00Z', body: `x\n\n<!-- factory-release {"state":"${state}"} -->` }] },
});
const release = (state, tag, more = {}) => ({ config: approval, awaiting: pending, branches: { main: 'c2' }, tags: { 'v1.3.0': tag }, ...PREPARED, ...asked(state), ...more });
const requests = (writes) => writes.filter((w) => w.method === 'POST' && w.path === '/repos/o/r/issues');
async function openDialog(page, url) {
  await page.goto(url);
  await page.getByRole('button', { name: 'Mise en production (2)' }).click();
  return page.getByRole('dialog');
}
async function confirm(dialog, version) {
  await dialog.getByRole('textbox', { name: 'Numéro de version' }).fill(version);
  await dialog.getByRole('button', { name: 'Confirmer' }).click();
}

test('une version préparée mais jamais mise en ligne est proposée, et part avec son numéro', async () => {
  await withPanel(release('failed', 'c2'), async ({ page, url, writes }) => {
    const dialog = await openDialog(page, url);
    await dialog.getByText(/1\.3\.0.*jamais mise en ligne/).waitFor();
    assert.equal(await page.locator('#release-version-input').getAttribute('placeholder'), 'ex. 1.3.0');
    await confirm(dialog, '1.3.0');
    await page.getByText(/Mise en production lancée/).waitFor();
    assert.match(requests(writes)[0].body.body, /^Version : 1\.3\.0$/m);
  });
});

test('le projet a changé depuis : l\'ancien numéro est refusé dans la fenêtre, le suivant part même sans rien de neuf', async () => {
  await withPanel(release('failed', 'c1', { viewport: { width: 320, height: 700 } }), async ({ page, url, writes }) => {
    const dialog = await openDialog(page, url);
    await page.locator('#release-version-input[placeholder="ex. 1.4.0"]').waitFor();
    await confirm(dialog, '1.3.0');
    await dialog.getByRole('alert').filter({ hasText: '1.4.0' }).waitFor();
    assert.equal(await page.evaluate(() => { const d = document.getElementById('release-dialog'); return d.scrollWidth > d.clientWidth; }), false);
    assert.equal(requests(writes).length, 0);
    await confirm(dialog, '1.4.0');
    await page.getByText(/Mise en production lancée/).waitFor();
    assert.equal(requests(writes).length, 1);
  });
});

test('une version déjà en ligne est refusée dans la fenêtre : rien n\'est envoyé', async () => {
  await withPanel(release('live', 'c2'), async ({ page, url, writes }) => {
    const dialog = await openDialog(page, url);
    await confirm(dialog, '1.3.0');
    await dialog.getByRole('alert').filter({ hasText: /déjà.*1\.4\.0/ }).waitFor();
    assert.equal(requests(writes).length, 0);
  });
});

test('le projet change pendant que la fenêtre est ouverte : le numéro est jugé sur le code du moment', async () => {
  const world = release('failed', 'c2');
  await withPanel(world, async ({ page, url, writes }) => {
    const dialog = await openDialog(page, url);
    world.branches.main = 'c3';
    await confirm(dialog, '1.3.0');
    await dialog.getByRole('alert').filter({ hasText: '1.4.0' }).waitFor();
    assert.equal(requests(writes).length, 0);
  });
});

test('GitHub ne dit pas si le tag existe : la fenêtre laisse envoyer, la factory vérifiera', async () => {
  await withPanel(release('failed', 'c1', { failing: new Set(['/repos/o/r/git/ref/tags/v1.3.0']) }), async ({ page, url, writes }) => {
    const dialog = await openDialog(page, url);
    await confirm(dialog, '1.4.0');
    await page.getByText(/Mise en production lancée/).waitFor();
    assert.equal(requests(writes).length, 1);
  });
});

test('fenêtre fermée puis rouverte pendant la vérification : l\'ancien numéro ne part pas', async () => {
  await withPanel(release('failed', 'c2'), async ({ page, url, writes }) => {
    let answer;
    const held = new Promise((ok) => { answer = ok; });
    const dialog = await openDialog(page, url);
    await dialog.getByText(/jamais mise en ligne/).waitFor();
    await page.route('**/git/ref/tags/v1.3.0', async (route) => { await held; await route.fallback(); });
    await confirm(dialog, '1.3.0');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Mise en production (2)' }).click();
    answer();
    await dialog.getByRole('button', { name: 'Confirmer' }).waitFor();
    assert.equal(requests(writes).length, 0);
    assert.equal(await dialog.isVisible(), true);
  });
});

// ---- Issue #994: the window's help (CHANGELOG, former releases) is read only when it is useful ----
// `lists`: the reads of the waiting changes (one per board update); `helps`: the reads of the CHANGELOG. The page's clock
// is the journey's, so that a board update never waits for its 8 seconds.
async function watchReads(page) {
  await page.clock.install();
  const seen = { lists: 0, helps: 0 };
  page.on('request', (r) => {
    if (r.url().includes('awaiting-production')) seen.lists++;
    if (r.url().includes('/contents/docs/CHANGELOG.md')) seen.helps++;
  });
  return seen;
}
async function until(check, what) {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((ok) => setTimeout(ok, 50))) if (await check()) return;
  assert.fail(`never happened: ${what}`);
}
// `n` more board updates. The last one read the list, so the ones before it are over.
async function boardUpdates(page, seen, n) {
  for (let i = 0; i < n; i++) {
    const before = seen.lists;
    await until(async () => { await page.clock.fastForward(9000); return seen.lists > before; }, 'a board update');
  }
}
const readyButton = (page, n) => page.getByRole('button', { name: `Mise en production (${n})` });

test('modifications en attente inchangées : le tableau se met à jour sans relire le journal des changements ; une de plus : une seule lecture', async () => {
  const awaiting = pending.slice(0, 1);
  await withPanel({ config: approval, awaiting, files: { ...changelog }, branches: { main: 'c1' } }, async ({ page, url }) => {
    const seen = await watchReads(page);
    await page.goto(url);
    await readyButton(page, 1).waitFor();
    await boardUpdates(page, seen, 4);
    assert.equal(seen.helps, 1);
    awaiting.push(pending[1]);
    await boardUpdates(page, seen, 4);
    await readyButton(page, 2).waitFor();
    assert.equal(seen.helps, 2);
  });
});

test('une lecture qui échoue est retentée à la mise à jour suivante du tableau', async () => {
  const failing = new Set(['/repos/o/r/contents/docs/CHANGELOG.md']);
  await withPanel({ config: approval, awaiting: pending, files: { ...changelog }, branches: { main: 'c1' }, failing }, async ({ page, url }) => {
    const seen = await watchReads(page);
    await page.goto(url);
    await until(() => seen.helps > 0, 'the first read');
    failing.clear();
    const before = seen.helps;
    await boardUpdates(page, seen, 4);
    assert.ok(seen.helps > before, 'read again');
    const after = seen.helps;
    await boardUpdates(page, seen, 3);
    assert.equal(seen.helps, after, 'then no more');
  });
});

test('à l\'ouverture, la fenêtre montre ce qui est connu puis se corrige sur place, sans toucher au numéro commencé', async () => {
  const files = { ...changelog };
  await withPanel({ config: approval, awaiting: pending, files, branches: { main: 'c1' } }, async ({ page, url }) => {
    const seen = await watchReads(page);
    await page.goto(url);
    await readyButton(page, 2).waitFor();
    await boardUpdates(page, seen, 3);
    let answer;
    const held = new Promise((ok) => { answer = ok; });
    await page.route('**/contents/docs/CHANGELOG.md*', async (route) => { await held; await route.fallback(); });
    files['docs/CHANGELOG.md'] = changelog['docs/CHANGELOG.md'].replace('## [0.17.0]', '## [0.18.0] - 2026-11-05\n\n- Menu\n\n## [0.17.0]');
    await readyButton(page, 2).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Dernière version : 0.17.0', { exact: true }).waitFor();
    const field = dialog.getByRole('textbox', { name: 'Numéro de version' });
    await field.fill('0.1');
    answer();
    await dialog.getByText('Dernière version : 0.18.0', { exact: true }).waitFor();
    assert.equal(await field.inputValue(), '0.1');
    assert.equal(await field.getAttribute('placeholder'), 'ex. 0.19.0');
  });
});

test('le journal des changements bouge pendant que la fenêtre est ouverte : « Confirmer » juge sur celui du moment', async () => {
  const files = { ...changelog };
  await withPanel({ config: approval, awaiting: pending, files, branches: { main: 'c1' } }, async ({ page, url, writes }) => {
    const seen = await watchReads(page);
    const dialog = await openDialog(page, url);
    await dialog.getByText('Dernière version : 0.17.0', { exact: true }).waitFor();
    await boardUpdates(page, seen, 3);
    files['docs/CHANGELOG.md'] = changelog['docs/CHANGELOG.md'].replace('## [0.17.0]', '## [0.19.0] - 2026-11-05\n\n- Menu\n\n## [0.17.0]');
    await confirm(dialog, '0.18.0');
    await dialog.getByRole('alert').filter({ hasText: '0.19.0' }).waitFor();
    assert.equal(requests(writes).length, 0);
  });
});

test('projet changé pendant la lecture : sa réponse n\'apparaît jamais dans la fenêtre de l\'autre projet', async () => {
  await withPanel({ config: approval, awaiting: pending, files: { ...changelog }, branches: { main: 'c1' }, repos: ['o/r', 'o/alpha'], viewport: { width: 1280, height: 800 } }, async ({ page, url }) => {
    const seen = await watchReads(page);
    const reply = (body) => (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(body) });
    // The other project waits for the owner's approval too, with one change and no CHANGELOG.
    await page.route('**/repos/o/alpha/contents/factory.config.json*', reply({ content: Buffer.from(JSON.stringify(approval)).toString('base64'), encoding: 'base64', sha: 's' }));
    await page.route('**/repos/o/alpha/issues?*awaiting-production*', reply([pending[0]]));
    let answer;
    const held = new Promise((ok) => { answer = ok; });
    await page.route('**/repos/o/r/contents/docs/CHANGELOG.md*', async (route) => { await held; await route.fallback(); });
    await page.addInitScript(() => localStorage.setItem('factory.project', 'o/r'));
    await page.goto(url);
    await until(() => seen.helps > 0, 'the read of the first project');
    await page.locator('#projects .project-item', { hasText: 'alpha' }).click();
    await readyButton(page, 1).click();
    // Even for an instant: every line the window shows from now on.
    await page.evaluate(() => {
      const hint = document.getElementById('release-version-hint');
      window.__hints = [hint.textContent];
      new MutationObserver(() => window.__hints.push(hint.textContent)).observe(hint, { childList: true, characterData: true, subtree: true });
    });
    const answered = page.waitForResponse('**/repos/o/r/contents/docs/CHANGELOG.md*');
    answer();
    await (await answered).finished();
    await boardUpdates(page, seen, 2);
    assert.deepEqual((await page.evaluate(() => window.__hints)).filter(Boolean), []);
    assert.equal(await page.locator('#release-version-input').getAttribute('placeholder'), 'ex. 1.0.0');
  });
});

test('le journal des changements devient illisible au moment de « Confirmer » : celui déjà connu sert, et la demande part', async () => {
  const failing = new Set();
  await withPanel({ config: approval, awaiting: pending, files: { ...emptyLog }, branches: { main: 'c1' }, failing }, async ({ page, url, writes }) => {
    const dialog = await openDialog(page, url);
    await dialog.getByText('Dernière version : 0.17.0', { exact: true }).waitFor();
    failing.add('/repos/o/r/contents/docs/CHANGELOG.md');
    await confirm(dialog, '0.16.0');
    await dialog.getByRole('alert').filter({ hasText: '0.17.0' }).waitFor();
    await confirm(dialog, '0.18.0');
    await page.getByText(/Mise en production lancée/).waitFor();
    assert.equal(requests(writes).length, 1);
  });
});
