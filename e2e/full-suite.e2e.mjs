// Issue #790: the project's « Suite complète » under its name, its button, and the project's three commands.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const savedRules = (writes) => {
  const put = writes.filter((w) => w.method === 'PUT' && w.path.endsWith('/contents/factory.config.json')).pop();
  return put && JSON.parse(Buffer.from(put.body.content, 'base64').toString('utf8'));
};

test('un projet dont la suite n\'a jamais tourné le dit ; « Lancer » la demande sur la version actuelle', async () => {
  await withPanel({}, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.locator('#suite-state', { hasText: 'Suite complète : jamais lancée' }).waitFor();
    await page.getByRole('button', { name: 'Lancer' }).click();
    await page.locator('#suite-state', { hasText: 'Suite complète : en cours…' }).waitFor();
    const sent = writes.find((w) => w.path === '/repos/o/r/actions/workflows/factory.yml/dispatches');
    assert.deepEqual(sent?.body.inputs, { payload: '{"suite":true}' });
    assert.equal(await page.getByRole('button', { name: 'Lancer' }).isDisabled(), true);
  });
});

test('une suite verte, puis rouge, s\'affiche avec la version et l\'heure', async () => {
  // Half an hour ago: « il y a … min » whatever the time of day (two hours ago reads « hier » just after midnight).
  const at = Date.now() - 30 * 60_000;
  await withPanel({ suite: { state: 'pass', sha: 'abcdef1234567890', at } }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#suite-state', { hasText: /verte · .*il y a \d+ min/ }).waitFor();
  });
  await withPanel({ suite: { state: 'fail', sha: 'abcdef1234567890', at, runId: '77' } }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('#suite-state', { hasText: /rouge/ }).waitFor();
    assert.equal(await page.locator('#suite-line').getAttribute('data-tone'), 'bad');
    assert.equal(await page.getByRole('link', { name: 'Voir pourquoi la suite complète est rouge (nouvel onglet)' }).getAttribute('href'), 'https://github.com/o/r/actions/runs/77');
  });
});

test('les trois commandes du projet s\'enregistrent dans ses réglages ; un champ vidé les retire', async () => {
  await withPanel({}, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await page.getByText('Avancé', { exact: true }).click();
    for (const [id, value] of [['quick', 'npm run check'], ['full', 'make full'], ['deploy', './deploy.sh']]) {
      await page.locator(`#cmd-${id}`).fill(value);
      await page.locator(`#cmd-${id}`).press('Tab');
    }
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Paramètres enregistrés.', { exact: false }).waitFor({ timeout: 5000 });
    assert.deepEqual(savedRules(writes).commands, { quick: 'npm run check', full: 'make full', deploy: './deploy.sh' });
  });
});

test('« Projet sensible » s\'enregistre et impose « Sur mon accord »', async () => {
  await withPanel({}, async ({ page, url, writes }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Paramètres' }).click();
    await page.getByLabel(/Projet sensible/).check();
    assert.equal(await page.locator('#production-approval').isChecked(), true);
    assert.equal(await page.locator('#production-auto').isDisabled(), true);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Paramètres enregistrés.', { exact: false }).waitFor({ timeout: 5000 });
    assert.equal(savedRules(writes).sensitive, true);
  });
});

test('sur téléphone, de 320 à 390 px, la ligne de la suite tient sans défilement de côté', async () => {
  for (const width of [320, 360, 375, 390]) {
    await withPanel({ viewport: { width, height: 800 }, suite: { state: 'pass', sha: 'abcdef1234567890', at: Date.now() - 60_000 } }, async ({ page, url }) => {
      await page.goto(url);
      await page.locator('#suite-state', { hasText: 'verte' }).waitFor();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `${width}px: ${overflow}px de trop`);
      const box = await page.locator('#suite-line').boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width, `${width}px`);
    });
  }
});
