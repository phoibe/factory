// Journeys of issue #665: every project of the list shows its number of new answers from the agent, and on a phone a
// dark dot on the arrow says another project has one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';
import { repoKey } from '../panel/machine.mjs';

const AGENT = '<!-- factory-agent -->\n';
const at = (s) => new Date(Date.now() - s * 1000).toISOString();
const mine = (text, s = 20) => ({ body: text, created_at: at(s), html_url: 'u', user: { login: 'o' }, author_association: 'OWNER' });
const answer = (text) => ({ body: AGENT + text, created_at: at(0), html_url: 'u', user: { login: 'o' }, author_association: 'OWNER' });

const repos = ['o/alpha', 'o/r'];
const desk = { width: 1280, height: 800 };
const phone = { width: 390, height: 800 };
const WAIT = { timeout: 15_000 };

// Project A (o/r): conversation 7, already read on this device; with `spec`, a card waiting for the owner (blue dot).
function setup({ spec = true, second = false } = {}) {
  const issues = [issue(7, 'Combien de demandes en cours ?', ['factory:question'], { comments: 1, body: 'Bonjour' })];
  const comments = { 7: [mine('Et maintenant ?')] };
  if (second) { issues.push(issue(8, 'Une autre question', ['factory:question'], { comments: 0, body: 'Salut' })); comments[8] = []; }
  if (spec) issues.push(issue(3, 'Spec', ['factory:feature', 'factory:spec-review']));
  const bump = (n) => {
    const conv = issues.find((i) => i.number === n);
    comments[n].push(answer('Deux demandes.'));
    conv.comments += 1;
    conv.updated_at = at(0);
  };
  const reply = () => { bump(7); if (second) bump(8); };
  return { issues, comments, reply };
}

const openOn = (page, repo, seen = { 7: 1 }) => page.addInitScript(([r, s]) => {
  localStorage.setItem('factory.project', r);
  localStorage.setItem('factory.chat.seen.o/r', JSON.stringify(s));
}, [repo, seen]);
const rowA = (page) => page.locator('#projects [data-repo="o/r"]');
const rowB = (page) => page.locator('#projects [data-repo="o/alpha"]');
const tabBadge = (page) => page.locator('#tab-chat #chat-badge:not([hidden])');

test('sur le projet B, une réponse arrive sur le projet A : un « 1 » apparaît sur A dans la liste, sans recharger', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ repos, issues, comments, viewport: desk }, async ({ page, url }) => {
    await openOn(page, 'o/alpha');
    await page.goto(url);
    await rowA(page).locator('.pdot-yours').waitFor(WAIT);
    assert.equal(await rowA(page).locator('.badge').count(), 0);
    reply();
    await rowA(page).locator('.badge', { hasText: '1' }).waitFor(WAIT);
    assert.equal(await rowA(page).locator('.badge').innerText(), '1');
    const name = await rowA(page).locator('.pname').boundingBox();
    const badge = await rowA(page).locator('.badge').boundingBox();
    assert.ok(badge.x >= name.x + name.width, 'the number is right of the name');
    assert.equal(await rowB(page).locator('.badge').count(), 0);
  });
});

test('le point de couleur de A reste inchangé', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ repos, issues, comments, viewport: desk }, async ({ page, url }) => {
    await openOn(page, 'o/alpha');
    await page.goto(url);
    await rowA(page).locator('.pdot-yours').waitFor(WAIT);
    reply();
    await rowA(page).locator('.badge').waitFor(WAIT);
    assert.equal(await rowA(page).locator('.pdot-yours').count(), 1);
  });
});

test('au survol du nombre, « 1 nouvelle réponse »', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ repos, issues, comments, viewport: desk }, async ({ page, url }) => {
    await openOn(page, 'o/alpha');
    await page.goto(url);
    await rowA(page).locator('.pdot-yours').waitFor(WAIT);
    reply();
    const badge = rowA(page).locator('.badge');
    await badge.waitFor(WAIT);
    assert.equal(await badge.getAttribute('title'), '1 nouvelle réponse');
    assert.equal(await badge.getAttribute('aria-label'), '1 nouvelle réponse');
  });
  const two = setup({ second: true });
  await withPanel({ repos, issues: two.issues, comments: two.comments, viewport: desk }, async ({ page, url }) => {
    await openOn(page, 'o/alpha', { 7: 1, 8: 0 });
    await page.goto(url);
    await rowA(page).locator('.pdot-yours').waitFor(WAIT);
    two.reply();
    const badge = rowA(page).locator('.badge', { hasText: '2' });
    await badge.waitFor(WAIT);
    assert.equal(await badge.getAttribute('title'), '2 nouvelles réponses');
    assert.equal(await badge.getAttribute('aria-label'), '2 nouvelles réponses');
  });
});

// Criteria 4 and 5: one journey.
test('un clic sur A l\'ouvre sur « Suivi », le « 1 » est toujours là dans la liste et sur l\'onglet « Agent » ; en ouvrant l\'onglet « Agent », la réponse est à l\'écran et le nombre disparaît aux deux endroits', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ repos, issues, comments, viewport: desk }, async ({ page, url }) => {
    await openOn(page, 'o/alpha');
    await page.goto(url);
    await rowA(page).locator('.pdot-yours').waitFor(WAIT);
    reply();
    await rowA(page).locator('.badge').waitFor(WAIT);
    await rowA(page).click();
    await page.locator('#projects [data-repo="o/r"][aria-current="true"]').waitFor();
    assert.equal(await page.getByRole('tab', { name: 'Suivi' }).getAttribute('aria-selected'), 'true');
    await tabBadge(page).waitFor({ timeout: 5000 });
    assert.match(await page.locator('#tab-chat').innerText(), /^Agent\s*1$/);
    assert.equal(await rowA(page).locator('.badge').innerText(), '1');
    // A while later (the chat read its conversations), both still say 1.
    await page.waitForTimeout(3000);
    assert.match(await page.locator('#tab-chat').innerText(), /^Agent\s*1$/);
    assert.equal(await rowA(page).locator('.badge').innerText(), '1');
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('#chat-messages .msg.agent', { hasText: 'Deux demandes.' }).waitFor();
    await tabBadge(page).waitFor({ state: 'detached', timeout: 5000 });
    await rowA(page).locator('.badge').waitFor({ state: 'detached', timeout: 5000 });
  });
});

test('si je reste sur la conversation pendant que la réponse arrive, aucun nombre n\'apparaît', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ repos, issues, comments, viewport: desk }, async ({ page, url }) => {
    await openOn(page, 'o/r');
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('.conv.current', { hasText: 'Combien de demandes' }).waitFor();
    reply();
    await page.locator('#chat-messages .msg.agent', { hasText: 'Deux demandes.' }).waitFor(WAIT);
    await page.waitForTimeout(3000);
    assert.equal(await rowA(page).locator('.badge').count(), 0);
    assert.equal(await tabBadge(page).count(), 0);
  });
});

test('une conversation terminée ne compte plus', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ repos, issues, comments, viewport: desk }, async ({ page, url }) => {
    await openOn(page, 'o/alpha');
    await page.goto(url);
    await rowA(page).locator('.pdot-yours').waitFor(WAIT);
    reply();
    await rowA(page).locator('.badge').waitFor(WAIT);
    issues[0].state = 'closed';
    await rowA(page).locator('.badge').waitFor({ state: 'detached', ...WAIT });
  });
});

test('sur téléphone, un point sombre sur la flèche signale la réponse d\'un autre projet ; toucher le nom ouvre la liste avec le nombre', async () => {
  const { issues, comments, reply } = setup({ spec: false });
  await withPanel({ repos, issues, comments, viewport: phone }, async ({ page, url }) => {
    await openOn(page, 'o/alpha');
    await page.goto(url);
    await page.locator('#project-switch').waitFor();
    await page.waitForTimeout(1500);
    assert.equal(await page.locator('#switch-dot.pdot-unread').count(), 0);
    reply();
    const dot = page.locator('#switch-dot.pdot-unread');
    await dot.waitFor(WAIT);
    assert.equal(await dot.getAttribute('aria-label'), 'Un autre projet a une nouvelle réponse');
    await page.locator('#project-switch').click();
    assert.equal(await page.locator('#projects-dialog-list [data-repo="o/r"] .badge').innerText(), '1');
  });
});

test('sur téléphone, un point rouge ou bleu sur la flèche reste prioritaire', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ repos, issues, comments, viewport: phone }, async ({ page, url }) => {
    await openOn(page, 'o/alpha');
    await page.goto(url);
    await page.locator('#switch-dot.pdot-yours').waitFor(WAIT);
    reply();
    await page.locator('#project-switch').click();
    await page.locator('#projects-dialog-list [data-repo="o/r"] .badge', { hasText: '1' }).waitFor(WAIT);
    const cls = await page.locator('#switch-dot').getAttribute('class');
    assert.match(cls, /pdot-yours/);
    assert.doesNotMatch(cls, /pdot-unread/);
  });
});

test('le titre de l\'onglet du navigateur ne change pas', async () => {
  const { issues, comments, reply } = setup();
  await withPanel({ repos, issues, comments, viewport: desk }, async ({ page, url }) => {
    await openOn(page, 'o/alpha');
    await page.goto(url);
    await rowA(page).locator('.pdot-yours').waitFor(WAIT);
    const before = await page.title();
    reply();
    await rowA(page).locator('.badge').waitFor(WAIT);
    assert.equal(await page.title(), before);
  });
});

// Contrast between two colours as the browser paints them (any CSS colour syntax), background found up the tree.
async function contrast(page, selector, fore, back) {
  return page.evaluate(([sel, f, b]) => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return ctx.getImageData(0, 0, 1, 1).data; };
    const solid = (node, prop) => {
      for (let n = node; n; n = n.parentElement) {
        const c = getComputedStyle(n)[prop];
        if (rgba(c)[3] === 255) return c;
        prop = 'backgroundColor';
      }
      return getComputedStyle(document.body).backgroundColor;
    };
    const lum = (c) => {
      const [r, g, bl] = [...rgba(c)].slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    };
    const el = document.querySelector(sel);
    const one = f === 'color' ? getComputedStyle(el).color : solid(el, 'backgroundColor');
    const two = b === 'self' ? solid(el, 'backgroundColor') : solid(el.parentElement, 'backgroundColor');
    const [hi, lo] = [lum(one), lum(two)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }, [selector, fore, back]);
}

for (const colorScheme of ['light', 'dark']) {
  test(`en thème ${colorScheme === 'dark' ? 'sombre' : 'clair'}, le nombre et le point sombre restent lisibles`, async () => {
    const { issues, comments, reply } = setup({ spec: false });
    await withPanel({ repos, issues, comments, viewport: desk, device: { colorScheme } }, async ({ page, url }) => {
      await openOn(page, 'o/alpha');
      await page.goto(url);
      await rowA(page).waitFor(WAIT);
      reply();
      await rowA(page).locator('.badge').waitFor(WAIT);
      const badge = '#projects [data-repo="o/r"] .badge';
      assert.ok(await contrast(page, badge, 'color', 'self') >= 4.5, 'figure on the badge');
      assert.ok(await contrast(page, badge, 'background', 'parent') >= 3, 'badge on the row');
      await page.setViewportSize(phone);
      await page.locator('#switch-dot.pdot-unread').waitFor(WAIT);
      assert.ok(await contrast(page, '#switch-dot', 'background', 'parent') >= 3, 'dot on the header');
    });
  });
}

test('si GitHub ne répond plus pour un projet, son nombre reste affiché, sans message d\'erreur', async () => {
  const { issues, comments, reply } = setup();
  const failing = new Set();
  await withPanel({ repos, issues, comments, failing, viewport: desk }, async ({ page, url }) => {
    await openOn(page, 'o/alpha');
    await page.goto(url);
    await rowA(page).locator('.pdot-yours').waitFor(WAIT);
    reply();
    await rowA(page).locator('.badge').waitFor(WAIT);
    failing.add('/repos/o/r/issues');
    await page.waitForTimeout(16_000);
    assert.equal(await rowA(page).locator('.badge').innerText(), '1');
    assert.equal(await rowA(page).locator('.pdot-yours').count(), 1);
    assert.doesNotMatch(await page.locator('#toast').getAttribute('class') || '', /\bshow\b/);
  });
});

test('un nom de projet long est coupé par « … » avant le nombre', async () => {
  const issues = [], comments = {}, seen = {};
  for (let n = 7; n < 19; n++) {
    issues.push(issue(n, `Question ${n}`, ['factory:question'], { comments: 1, body: 'Bonjour' }));
    comments[n] = [answer('Oui.')];
    seen[n] = 0;
  }
  // The dev server saw only alpha: the orange « ! » of #504 sits on the same row.
  const factoryFiles = { 'status.json': { key: 'ok', checkedAt: at(300), projects: { [await repoKey(1)]: { machine: 'dev-server', reason: 'online' } } } };
  await withPanel({ repos, issues, comments, factoryFiles, viewport: { width: 1280, height: 900 } }, async ({ page, url }) => {
    await openOn(page, 'o/alpha', seen);
    await page.goto(url);
    await rowA(page).locator('.badge', { hasText: '12' }).waitFor(WAIT);
    await rowA(page).locator('.pwarn').waitFor(WAIT);
    const box = await page.evaluate(() => {
      const row = document.querySelector('#projects [data-repo="o/r"]');
      row.querySelector('.pname').textContent = 'un-nom-de-projet-vraiment-tres-long-pour-la-colonne';
      const name = row.querySelector('.pname'), badge = row.querySelector('.badge'), warn = row.querySelector('.pwarn');
      const r = row.getBoundingClientRect(), b = badge.getBoundingClientRect(), w = warn.getBoundingClientRect();
      return { cut: name.scrollWidth > name.clientWidth, ellipsis: getComputedStyle(name).textOverflow, badgeW: b.width, badgeRight: b.right, warnW: w.width, warnRight: w.right, rowRight: r.right, rowW: r.width };
    });
    assert.ok(box.rowW <= 260, `narrow list (${box.rowW})`);
    assert.ok(box.cut, 'the name is cut');
    assert.equal(box.ellipsis, 'ellipsis');
    assert.ok(box.badgeW >= 18, `whole number (${box.badgeW})`);
    assert.ok(box.warnW >= 18, `whole « ! » (${box.warnW})`);
    assert.ok(box.badgeRight <= box.rowRight && box.warnRight <= box.rowRight, 'inside the row');
  });
});

test('en mode instantané, une réponse terminée après avoir quitté le projet est signalée sur ce projet', async () => {
  await withPanel({ repos, chatServer: { delay: 2500, answer: 'Deux demandes.' }, viewport: desk }, async ({ page, url }) => {
    await page.addInitScript(() => localStorage.setItem('factory.project', 'o/r'));
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
    await page.locator('#chat-input').fill('Combien de demandes en cours ?');
    await page.locator('#chat-send').click();
    await rowB(page).click();
    await page.locator('#projects [data-repo="o/alpha"][aria-current="true"]').waitFor();
    await rowA(page).locator('.badge', { hasText: '1' }).waitFor({ timeout: 20_000 });
  });
});

test('sans conversation instantanée lue sur cet appareil, aucun fichier de discussion des autres projets n\'est lu', async () => {
  await withPanel({ repos, chatServer: {}, viewport: desk }, async ({ page, url, reads }) => {
    await page.addInitScript(() => localStorage.setItem('factory.project', 'o/alpha'));
    await page.goto(url);
    await rowA(page).waitFor(WAIT);
    await page.waitForTimeout(25_000);
    assert.ok(reads.some((p) => p === '/repos/o/r/issues'), 'the other project was checked');
    assert.equal(reads.filter((p) => p === '/repos/o/r/contents/index.json').length, 0);
  });
});

// Review #665: a write to project A that GitHub records after the owner went to project B is the owner's own comment
// (or conversation), never a « new answer » on A.
const posted = async (page, writes, path) => {
  for (let i = 0; i < 100 && !writes.some((w) => w.method === 'POST' && w.path === path); i++) await page.waitForTimeout(100);
  assert.ok(writes.some((w) => w.method === 'POST' && w.path === path), `${path} was written`);
};
const record = (issues, comments, n, body) => {
  const conv = issues.find((i) => i.number === n);
  comments[n].push({ ...mine('x', 0), body });
  conv.comments += 1;
  conv.updated_at = at(0);
};

test('mon message envoyé juste avant de changer de projet n\'est pas compté comme une nouvelle réponse', async () => {
  const issues = [issue(7, 'Combien de demandes en cours ?', ['factory:question'], { comments: 1, body: 'Bonjour' })];
  const comments = { 7: [answer('Deux demandes.')] };
  await withPanel({ repos, issues, comments, writeDelay: 1500, viewport: desk }, async ({ page, url, writes }) => {
    await openOn(page, 'o/r');
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.locator('.msg.agent', { hasText: 'Deux demandes.' }).waitFor(WAIT);
    await page.locator('#chat-input').fill('Et maintenant ?');
    await page.locator('#chat-send').click();
    await rowB(page).click();
    await page.locator('#projects [data-repo="o/alpha"][aria-current="true"]').waitFor();
    await posted(page, writes, '/repos/o/r/issues/7/comments');
    record(issues, comments, 7, 'Et maintenant ?');
    await page.waitForTimeout(25_000);
    assert.equal(await rowA(page).locator('.badge').count(), 0, 'no agent answer: no number on A');
  });
});

test('une nouvelle conversation créée juste avant de changer de projet signale ensuite la réponse de l\'agent', async () => {
  const issues = [];
  await withPanel({ repos, issues, comments: {}, writeDelay: 1500, viewport: desk }, async ({ page, url, writes }) => {
    await openOn(page, 'o/r', {});
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
    await page.locator('#chat-input').fill('Combien de demandes en cours ?');
    await page.locator('#chat-send').click();
    await rowB(page).click();
    await page.locator('#projects [data-repo="o/alpha"][aria-current="true"]').waitFor();
    await posted(page, writes, '/repos/o/r/issues');
    await page.waitForTimeout(3000); // GitHub's answer reaches the panel
    const conv = issues.find((i) => (i.labels || []).some((l) => (l.name || l) === 'factory:question'));
    assert.ok(conv, 'the conversation exists');
    conv.comments = 1;
    conv.updated_at = at(0);
    await rowA(page).locator('.badge', { hasText: '1' }).waitFor({ timeout: 25_000 });
  });
});

test('mon choix sur une carte, enregistré après avoir changé de projet, n\'est pas compté comme une nouvelle réponse', async () => {
  const issues = [issue(7, 'Le bouton plante', ['factory:question'], { comments: 1, body: 'Le bouton Enregistrer plante' })];
  const comments = { 7: [answer('Voici le bug que je vous propose.\n\n<creer-issue type="bug" titre="Enregistrer plante">\nLe bouton plante.\n</creer-issue>')] };
  await withPanel({ repos, issues, comments, writeDelay: 1500, viewport: desk }, async ({ page, url, writes }) => {
    await openOn(page, 'o/r');
    await page.goto(url);
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    const card = page.locator('.proposal', { hasText: 'Enregistrer plante' });
    await card.getByRole('button', { name: 'Ignorer' }).click();
    await rowB(page).click();
    await page.locator('#projects [data-repo="o/alpha"][aria-current="true"]').waitFor();
    await posted(page, writes, '/repos/o/r/issues/7/comments');
    await page.waitForTimeout(2000); // GitHub's answer reaches the panel
    record(issues, comments, 7, '<!-- factory-agent -->\n<!-- factory-proposal: x ignored -->');
    await page.waitForTimeout(25_000);
    assert.equal(await rowA(page).locator('.badge').count(), 0, 'no agent answer: no number on A');
  });
});
