// Issue #766: the text of a link drawn as a button (« Voir l'aperçu ↗ », « Ouvrir l'aperçu à tester ») sits in the
// middle of its 44 px box, like the text of a real button, at every width from a phone to a computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';

const pr = (n, title, labels) => ({ ...issue(n, title, ['factory:feature', ...labels], { pull_request: { url: 'x' }, html_url: `https://github.com/o/r/pull/${n}` }), comments: 1 });
const said = [{ id: 1, body: 'Vous pouvez tester la nouvelle version ici : https://preview.example.com/', user: { login: 'github-actions[bot]' }, author_association: 'NONE', created_at: new Date().toISOString() }];
const issues = [
  pr(3, 'Imprimer la liste', ['factory:checks']),
  pr(4, 'Partager une recette', ['factory:acceptance']),
  pr(5, 'Trier par saison', ['factory:acceptance', 'factory:running']),
  pr(6, 'Exporter en PDF', ['factory:visual-review']),
];
const comments = Object.fromEntries(issues.map((i) => [i.number, said]));

// Distance between the middle of the text and the middle of its box inside the borders (a tab's 2 px underline is not
// part of what the text should sit in the middle of), for every visible link-button and real button.
const offsets = (page) => page.evaluate(() => [...document.querySelectorAll('a.button, button')].filter((n) => n.offsetParent && n.textContent.trim()).map((n) => {
  const box = n.getBoundingClientRect();
  const r = document.createRange(); r.selectNodeContents(n);
  const text = r.getBoundingClientRect();
  const where = n.closest('[data-number]')?.dataset.number;
  return { tag: n.tagName.toLowerCase(), label: `${n.textContent.trim()}${where ? ` (carte #${where})` : ''}`, gap: (text.top + text.height / 2) - (box.top + n.clientTop + n.clientHeight / 2) };
}));

for (const width of [320, 360, 375, 390, 1280]) {
  test(`à ${width} px, le texte des liens-boutons est centré en hauteur, comme celui d'un vrai bouton`, async () => {
    await withPanel({ issues, comments, viewport: { width, height: 900 } }, async ({ page, url }) => {
      await page.goto(url);
      await page.locator('.ticket[data-number="3"] a.preview').waitFor();
      await page.locator('.ticket[data-number="4"] a.preview').waitFor();
      await page.locator('.ticket[data-number="6"] a.preview').waitFor();
      const all = await offsets(page);
      const links = all.filter((o) => o.tag === 'a');
      assert.ok(links.some((o) => /aperçu/i.test(o.label)), `${width}px: a preview link is on screen ${JSON.stringify(links)}`);
      assert.ok(all.some((o) => o.tag === 'button'), `${width}px: a real button is on screen as a witness`);
      const off = all.filter((o) => Math.abs(o.gap) > 1).map((o) => `« ${o.label} » <${o.tag}> : ${o.gap.toFixed(1)} px`);
      assert.deepEqual(off, [], `${width}px: text not centred in its button:\n${off.join('\n')}`);
    });
  });
}

// Review of #766: in « Créer le jeton de lecture sur GitHub (tous les dépôts) ↗ » the arrow is a span inside the
// nowrap span. It stays on the line of « dépôts) », right after it with its space, and the text stays centred.
for (const width of [320, 390]) {
  test(`à ${width} px, la flèche du lien du jeton de lecture reste collée à « dépôts) », espace compris, et le texte reste centré`, async () => {
    await withPanel({ chatServer: { answer: 'Bonjour.' }, readToken: false, viewport: { width, height: 900 } }, async ({ page, url }) => {
      await page.goto(url);
      await page.getByRole('tab', { name: 'Agent', exact: true }).click();
      await page.locator('#chat-setup:not([hidden]) #read-token-link').waitFor();
      const r = await page.evaluate(() => {
        const a = document.getElementById('read-token-link');
        const arrow = document.createRange(); arrow.selectNodeContents(a.querySelector('[aria-hidden]'));
        const word = document.createRange(); word.selectNodeContents(a.querySelector('.nowrap').firstChild);
        const q = arrow.getBoundingClientRect(), z = word.getBoundingClientRect();
        const box = a.getBoundingClientRect(), all = document.createRange(); all.selectNodeContents(a);
        const text = all.getBoundingClientRect();
        return {
          arrowText: arrow.toString(), arrowWidth: q.width, glyphWidth: (() => { const g = document.createRange(), n = a.querySelector('[aria-hidden]').firstChild; g.setStart(n, n.length - 1); g.setEnd(n, n.length); return g.getBoundingClientRect().width; })(),
          sameLine: Math.abs(q.top - z.top) < 2, gapAfterWord: q.left - z.right,
          centreGap: (text.top + text.height / 2) - (box.top + a.clientTop + a.clientHeight / 2),
        };
      });
      assert.equal(r.arrowText, ' ↗', `${width}px: the arrow keeps its space ${JSON.stringify(r)}`);
      assert.ok(r.sameLine, `${width}px: the arrow is on the line of « dépôts) » ${JSON.stringify(r)}`);
      assert.ok(Math.abs(r.gapAfterWord) <= 1, `${width}px: the arrow comes right after « dépôts) » ${JSON.stringify(r)}`);
      assert.ok(r.arrowWidth - r.glyphWidth >= 2, `${width}px: the space before the arrow is drawn ${JSON.stringify(r)}`);
      assert.ok(Math.abs(r.centreGap) <= 1, `${width}px: text centred in the button ${JSON.stringify(r)}`);
    });
  });
}
