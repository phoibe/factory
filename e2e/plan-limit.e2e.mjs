// Cards set aside because Claude refused a model for the plan limit (issue #633).
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';
import { writeRelaunch, relaunchLine, planLimitLine } from '../panel/relaunch.mjs';

const LABELS = ['factory:feature', 'factory:building', 'factory:blocked', 'factory:relaunch'];
const setAside = (number, title, planLimit) => {
  const state = { stage: 'build', issue: number, pr: null, since: Date.now(), planLimit };
  return { state, card: issue(number, title, LABELS, { body: writeRelaunch('Ma demande', state) }) };
};

test('une carte arrêtée par la limite du forfait est dans les bloquées avec « Limite du forfait atteinte · reprise prévue à … »', async () => {
  const { state, card } = setAside(3, 'Exporter en PDF', { until: Date.now() + 2 * 3600_000, first: true, place: null });
  await withPanel({ issues: [card] }, async ({ page, url }) => {
    await page.goto(url);
    const c = page.locator('section.lane-yours .ticket[data-number="3"]');
    await c.locator('.plan-limit').waitFor();
    assert.equal(await c.locator('.plan-limit').textContent(), planLimitLine(state));
    assert.match(await c.locator('.plan-limit').textContent(), /^Limite du forfait atteinte · reprise prévue (\S+ )?à \d{1,2}:\d{2}$/);
    assert.equal(await c.locator('.blocked-tag').textContent(), 'Bloqué');
    assert.equal(await c.locator('.relaunch').count(), 0, 'not a passing launch failure');
    assert.doesNotMatch(await c.textContent(), /de travail des agents/, 'no estimate of its work while it is set aside');
  });
});

test('sans heure de fin connue, la carte affiche « Limite du forfait atteinte · attend votre réponse »', async () => {
  const { card } = setAside(3, 'Exporter en PDF', { until: null, first: true, place: null });
  await withPanel({ issues: [card] }, async ({ page, url }) => {
    await page.goto(url);
    const c = page.locator('section.lane-yours .ticket[data-number="3"]');
    await c.locator('.plan-limit').waitFor();
    assert.equal(await c.locator('.plan-limit').textContent(), 'Limite du forfait atteinte · attend votre réponse');
  });
});

test('une autre carte touchée par la même limite porte la même mention sans rien vous demander', async () => {
  const until = Date.now() + 2 * 3600_000;
  const first = setAside(3, 'Exporter en PDF', { until, first: true, place: null });
  const other = setAside(5, 'Ajouter un compte', { until, first: false, place: { repo: 'o/r', number: 3 } });
  await withPanel({ issues: [first.card, other.card] }, async ({ page, url }) => {
    await page.goto(url);
    const c = page.locator('section.lane-queued .ticket[data-number="5"]');
    await c.locator('.plan-limit').waitFor();
    assert.equal(await c.locator('.plan-limit').textContent(), planLimitLine(other.state));
    assert.equal(await page.locator('section.lane-yours .ticket[data-number="5"]').count(), 0, 'not in « À vous de jouer »');
    assert.equal(await c.locator('.blocked-tag').count(), 0);
    assert.equal(await page.locator('.ticket.blocked[data-number="5"]').count(), 0, 'not red: it waits for nothing from you');
    assert.equal(await page.locator('section.lane-yours .ticket[data-number="3"]').count(), 1);
  });
});

test('une heure de fin éloignée affiche le jour : « reprise prévue lundi à 9:00 »', async () => {
  const monday = new Date();
  monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7 || 7));
  monday.setHours(9, 0, 0, 0);
  const { state, card } = setAside(3, 'Exporter en PDF', { until: monday.getTime(), first: true, place: null });
  await withPanel({ issues: [card] }, async ({ page, url }) => {
    await page.goto(url);
    const c = page.locator('.ticket[data-number="3"] .plan-limit');
    await c.waitFor();
    assert.equal(await c.textContent(), planLimitLine(state));
    assert.match(await c.textContent(), /reprise prévue lundi( \d+ \S+)? à 9:00$/);
  });
});

test('un lancement en échec passager affiche toujours « Relance prévue à … »', async () => {
  const next = Date.now() + 2 * 60_000;
  const passing = issue(4, 'Importer un fichier', ['factory:feature', 'factory:spec-review', 'factory:relaunch'], {
    body: writeRelaunch('Ma demande', { stage: 'build', issue: 4, pr: null, since: Date.now(), failures: 1, next }),
  });
  const { card } = setAside(3, 'Exporter en PDF', { until: Date.now() + 3600_000, first: true, place: null });
  await withPanel({ issues: [card, passing] }, async ({ page, url }) => {
    await page.goto(url);
    const c = page.locator('section.lane-working .ticket[data-number="4"]');
    await c.locator('.relaunch').waitFor();
    assert.equal(await c.locator('.relaunch').textContent(), relaunchLine({ next }));
    assert.equal(await c.locator('.plan-limit').count(), 0);
  });
});
