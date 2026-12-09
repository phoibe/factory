// Journeys of issue #714: a change card (a PR) also names the request it delivers, « · demande #622 », so the owner
// finds a request on the board by its number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const phone = { width: 390, height: 844 };
const pull = (number, title, labels, body) => issue(number, title, labels, { body, pull_request: { url: 'x' }, html_url: `https://github.com/o/r/pull/${number}` });
const estimate = (size) => ({
  body: `<!-- factory-agent -->\n<!-- factory-estimate size=${size} min=10 max=20 -->\nJe pense que c'est une demande.`,
  created_at: new Date(Date.now() - 60_000).toISOString(), html_url: 'u', user: { login: 'o' }, author_association: 'OWNER',
});
// The request #622 and the change #625 that delivers it (« Closes #622 »), at the checks.
const delivered = () => [
  issue(622, 'Exporter la liste en PDF', ['factory:feature', 'factory:checks']),
  pull(625, 'Exporter la liste en PDF', ['factory:feature', 'factory:checks'], 'Ajoute l\'export.\n\nCloses #622'),
];

test('la carte d\'une modification nomme aussi la demande qu\'elle livre', async () => {
  await withPanel({ issues: delivered() }, async ({ page, url }) => {
    await page.goto(url);
    const kind = page.locator('.ticket[data-number="625"] .kind');
    await kind.filter({ hasText: 'modification #625 · demande #622' }).waitFor({ timeout: 15_000 });
    assert.match(await kind.innerText(), /^Fonctionnalité · modification #625 · demande #622$/);
    // As a search of the page for « #622 » would: the text is found, on that change's card.
    const found = page.locator('#board').getByText('#622');
    await found.first().waitFor({ timeout: 15_000 });
    assert.equal(await found.count(), 1);
    assert.equal(await found.evaluate((n) => n.closest('.ticket')?.dataset.number), '625');
    assert.ok(await found.isVisible());
  });
});

test('la carte d\'une modification qui ne livre aucune demande ne change pas', async () => {
  const alone = pull(630, 'Corriger le menu', ['factory:bug', 'factory:checks'], 'Corrige le menu, sans demande liée.');
  await withPanel({ issues: [alone] }, async ({ page, url }) => {
    await page.goto(url);
    const kind = page.locator('.ticket[data-number="630"] .kind');
    await kind.filter({ hasText: 'modification #630' }).waitFor({ timeout: 15_000 });
    assert.equal(await kind.innerText(), 'Bug · modification #630');
  });
});

test('la carte d\'une demande sans modification ne change pas', async () => {
  const request = issue(12, 'Le tri plante', ['factory:bug', 'factory:grilling'], { comments: 1 });
  await withPanel({ issues: [request], comments: { 12: [estimate('small')] } }, async ({ page, url }) => {
    await page.goto(url);
    const kind = page.locator('.ticket[data-number="12"] .kind');
    await kind.filter({ hasText: 'petite demande #12' }).waitFor({ timeout: 15_000 });
    assert.equal(await kind.innerText(), 'Bug · petite demande #12');
    await kind.locator('.size-tag', { hasText: 'petite demande' }).waitFor({ timeout: 15_000 });
    assert.doesNotMatch(await kind.innerText(), /modification/);
  });
});

test('sur téléphone, la première ligne d\'une carte de modification se lit en entier', async () => {
  await withPanel({ issues: delivered(), viewport: phone, device: { hasTouch: true, isMobile: true } }, async ({ page, url }) => {
    await page.goto(url);
    const kind = page.locator('.ticket[data-number="625"] .kind');
    await kind.filter({ hasText: 'modification #625 · demande #622' }).waitFor({ timeout: 15_000 });
    await kind.scrollIntoViewIfNeeded();
    const box = await kind.evaluate((k) => {
      const card = k.closest('.ticket').getBoundingClientRect();
      const r = k.getBoundingClientRect();
      return { scroll: k.scrollWidth, client: k.clientWidth, left: r.left, right: r.right, cardLeft: card.left, cardRight: card.right, page: document.documentElement.scrollWidth, width: window.innerWidth };
    });
    assert.ok(box.scroll <= box.client, `texte rogné : ${box.scroll} > ${box.client}`);
    assert.ok(box.left >= box.cardLeft - 0.5 && box.right <= box.cardRight + 0.5, `la ligne dépasse de la carte : ${JSON.stringify(box)}`);
    assert.ok(box.page <= box.width, `la page défile de côté : ${box.page} > ${box.width}`);
  });
});
