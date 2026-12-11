// Issue #722: the « depuis … » at the top of a card counts from the moment the card entered its current situation,
// and restarts from zero at each resumption.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
let id = 0;
const ev = (number, event, label, min) => ({ id: ++id, event, label: { name: label }, issue: { number }, created_at: ago(min) });
// « depuis 2 h 18 » → 138, « depuis 5 min » → 5.
const minutes = (text) => {
  const m = /depuis (?:(\d+) h(?: (\d+))?|(\d+) min)/.exec(text);
  assert.ok(m, `a time in « ${text} »`);
  return m[3] ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2] || 0);
};
// The card's time once its events are read (the board draws before they arrive): `ok` tells the expected range.
async function sinceOf(page, n, ok) {
  const since = page.locator(`.ticket[data-number="${n}"] .since`);
  await since.waitFor();
  await page.waitForFunction(([sel, lo, hi]) => {
    const m = /depuis (?:(\d+) h(?: (\d+))?|(\d+) min)/.exec(document.querySelector(sel)?.textContent || '');
    if (!m) return false;
    const v = m[3] ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2] || 0);
    return v >= lo && v <= hi;
  }, [`.ticket[data-number="${n}"] .since`, ...ok], { timeout: 15_000 }).catch(() => {});
  return minutes(await since.textContent());
}

test('après la fusion de la demande attendue, la carte passe dans « Les agents travaillent » et son « depuis » repart de zéro', async () => {
  const card = issue(5, 'Exporter en PDF', ['factory:feature', 'factory:building', 'factory:running']);
  const events = [ev(5, 'labeled', 'factory:building', 190), ev(5, 'labeled', 'factory:running', 190), ev(5, 'unlabeled', 'factory:running', 170),
    ev(5, 'labeled', 'factory:blocked', 170), ev(5, 'unlabeled', 'factory:blocked', 1), ev(5, 'labeled', 'factory:running', 1)];
  await withPanel({ issues: [card], events }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('section.lane-working .ticket[data-number="5"]').waitFor();
    const since = await sinceOf(page, 5, [0, 9]);
    assert.ok(since < 10, `depuis ${since} min`);
    assert.equal(await page.locator('.ticket[data-number="5"] .eta').count(), 1, 'the estimate line stays');
  });
});

test('quand l\'agent reprend après votre réponse, la carte affiche quelques minutes, pas le temps total passé à l\'étape', async () => {
  const card = issue(6, 'Ajouter un compte', ['factory:feature', 'factory:grilling', 'factory:running']);
  const events = [ev(6, 'labeled', 'factory:grilling', 300), ev(6, 'labeled', 'factory:running', 300), ev(6, 'unlabeled', 'factory:running', 295),
    ev(6, 'labeled', 'factory:running', 2)];
  await withPanel({ issues: [card], events }, async ({ page, url }) => {
    await page.goto(url);
    const since = await sinceOf(page, 6, [0, 9]);
    assert.ok(since < 10, `depuis ${since} min`);
  });
});

test('une carte dans « À vous de jouer » compte depuis que l\'agent vous a rendu la main', async () => {
  const card = issue(7, 'Trier les factures', ['factory:feature', 'factory:grilling'], { comments: 1 });
  const events = [ev(7, 'labeled', 'factory:grilling', 300), ev(7, 'labeled', 'factory:running', 300), ev(7, 'unlabeled', 'factory:running', 295)];
  const question = { id: 1, user: { login: 'o' }, author_association: 'OWNER', created_at: ago(10), html_url: 'https://github.com/o/r/issues/7#issuecomment-1',
    body: '<!-- factory-agent -->\nPar quelle date trier les factures ?' };
  await withPanel({ issues: [card], events, comments: { 7: [question] } }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('section.lane-yours .ticket[data-number="7"]').waitFor();
    const since = await sinceOf(page, 7, [9, 15]);
    assert.ok(since >= 9 && since <= 15, `depuis ${since} min`);
  });
});

test('une carte qui sort de la file d\'attente compte depuis le démarrage de l\'agent', async () => {
  // The queue label is added on top of « building »: the stage stay began when the card entered the queue.
  const card = issue(8, 'Imprimer la liste', ['factory:feature', 'factory:building', 'factory:running']);
  const events = [ev(8, 'labeled', 'factory:building', 120), ev(8, 'labeled', 'factory:queued', 120), ev(8, 'unlabeled', 'factory:queued', 2),
    ev(8, 'labeled', 'factory:running', 2)];
  await withPanel({ issues: [card], events }, async ({ page, url }) => {
    await page.goto(url);
    await page.locator('section.lane-working .ticket[data-number="8"]').waitFor();
    const since = await sinceOf(page, 8, [0, 9]);
    assert.ok(since < 10, `depuis ${since} min`);
  });
});
