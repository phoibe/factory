// Issue #779: the files without effect on the checks are chosen in the Règles (« Avancé »), and a checks card the merge
// sent back to its checks says why.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';
import { writeChecked } from '../panel/checked.mjs';
import { noEffectHint } from '../scripts/lib/config-core.mjs';

// Same widths as e2e/phone-widths.e2e.mjs (WIDTHS), not imported: importing that file would run its journeys here.
const WIDTHS = [320, 360, 375, 390];
const REFUSAL = '« / » couvre tout le projet : indiquez un dossier ou un fichier précis. Rien n\'est enregistré tant que cette ligne reste.';
const LINE = 'Contrôles relancés : la n° 11 est passée';

const savedRules = (writes) => {
  const put = writes.filter((w) => w.method === 'PUT' && w.path.endsWith('/contents/factory.config.json')).pop();
  return put && JSON.parse(Buffer.from(put.body.content, 'base64').toString('utf8'));
};
const openAdvanced = async (page) => {
  await page.getByRole('tab', { name: 'Paramètres' }).click();
  await page.getByText('Avancé', { exact: true }).click(); // issue #342: technical settings are folded
};
const rerunPr = () => issue(12, 'Partager une recette', ['factory:feature', 'factory:checks'], {
  body: writeChecked('Corrige #3', { sha: 'a'.repeat(40), base: 'm1', merging: true, why: { kind: 'requests', prs: [11] } }),
  pull_request: { url: 'https://api.github.com/repos/o/r/pulls/12' }, html_url: 'https://github.com/o/r/pull/12', head: { sha: 'a'.repeat(40) },
});

test('le champ des fichiers sans effet est vide et la case des tests du glossaire décochée par défaut', async () => {
  await withPanel({}, async ({ page, url }) => {
    await page.goto(url);
    await openAdvanced(page);
    await page.getByText('Fichiers sans effet sur les contrôles', { exact: true }).waitFor();
    assert.equal(await page.locator('#no-effect-paths').inputValue(), '');
    assert.equal(await page.getByLabel('Mes tests lisent le glossaire et les décisions').isChecked(), false);
    assert.equal((await page.locator('#no-effect-hint').textContent()).trim(), noEffectHint(false));
  });
});

test('l\'aide suit la case des tests du glossaire', async () => {
  await withPanel({}, async ({ page, url }) => {
    await page.goto(url);
    await openAdvanced(page);
    const hint = page.locator('#no-effect-hint');
    await page.getByLabel('Mes tests lisent le glossaire et les décisions').check();
    await page.locator('#no-effect-hint', { hasText: noEffectHint(true) }).waitFor();
    await page.getByLabel('Mes tests lisent le glossaire et les décisions').uncheck();
    await page.locator('#no-effect-hint', { hasText: noEffectHint(false) }).waitFor();
    assert.equal((await hint.textContent()).trim(), noEffectHint(false));
  });
});

test('« / » est refusé avec un message et rien n\'est enregistré', async () => {
  await withPanel({}, async ({ page, url, writes }) => {
    await page.goto(url);
    await openAdvanced(page);
    await page.locator('#no-effect-paths').fill('docs/notes\n/');
    await page.locator('#no-effect-paths').press('Tab');
    const error = page.locator('#no-effect-error');
    await error.waitFor();
    assert.equal((await error.textContent()).trim(), REFUSAL);
    assert.equal(await page.locator('#no-effect-paths').getAttribute('aria-invalid'), 'true');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.locator('#toast', { hasText: 'couvre tout le projet' }).waitFor({ timeout: 5000 });
    assert.equal(savedRules(writes), undefined);
  });
});

test('un dossier et la case cochée sont enregistrés dans les réglages du projet', async () => {
  await withPanel({}, async ({ page, url, writes }) => {
    await page.goto(url);
    await openAdvanced(page);
    await page.locator('#no-effect-paths').fill('notes/');
    await page.locator('#no-effect-paths').press('Tab');
    await page.getByLabel('Mes tests lisent le glossaire et les décisions').check();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Paramètres enregistrés.', { exact: false }).waitFor({ timeout: 5000 });
    const saved = savedRules(writes);
    assert.deepEqual(saved.noEffectPaths, ['notes/']);
    assert.equal(saved.checksReadDocs, true);
  });
});

test('une carte relancée par une autre demande dit « Contrôles relancés : la n° 11 est passée »', async () => {
  await withPanel({ issues: [rerunPr()] }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('.ticket[data-number="12"]', { hasText: LINE }).waitFor();
  });
});

test('le champ et la ligne de carte tiennent de 320 à 390 px', async () => {
  await withPanel({ issues: [rerunPr()] }, async ({ page, url }) => {
    await page.setViewportSize({ width: WIDTHS[0], height: 800 });
    await page.goto(url);
    const line = page.locator('.ticket[data-number="12"] .rerun');
    await line.waitFor();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `board: no sideways scroll at ${width} px`);
      const [scroll, client] = await line.evaluate((e) => [e.scrollWidth, e.clientWidth]);
      assert.ok(scroll <= client, `the card line is not cut at ${width} px`);
    }
    await openAdvanced(page);
    await page.locator('#no-effect-paths').fill('/');
    await page.locator('#no-effect-paths').press('Tab');
    await page.locator('#no-effect-error').waitFor();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `settings: no sideways scroll at ${width} px`);
      for (const sel of ['#no-effect-paths', '#no-effect-error', '#no-effect-hint']) {
        const [scroll, client] = await page.locator(sel).evaluate((e) => [e.scrollWidth, e.clientWidth]);
        assert.ok(scroll <= client, `${sel} is not cut at ${width} px (${scroll} > ${client})`);
      }
    }
  });
});
