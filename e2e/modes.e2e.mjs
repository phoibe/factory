// Journeys of issue #643: the « Mode » list, the « Se passer de Fable » button, the « Très élevé » effort and the
// « Revues allégées » switch of « Réglages généraux ».
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel } from './fixture.mjs';

const decode = (w) => JSON.parse(Buffer.from(w.body.content, 'base64').toString('utf8'));
const settingsPuts = (writes) => writes.filter((w) => w.method === 'PUT' && w.path === '/repos/phoibe/factory/contents/settings.json');
const openPage = async (page, url) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Réglages généraux' }).click();
  await page.getByRole('heading', { name: 'Réglages généraux', level: 1 }).waitFor();
  await page.locator('#general:not([aria-busy])').waitFor(); // opened at once, filled when the settings are read
};
const ROLES = ['plan', 'code', 'review', 'audit', 'simple'];
const save = async (page) => {
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await page.getByText('Réglages généraux enregistrés', { exact: false }).waitFor({ timeout: 5000 });
};
// [engine, effort] of each role, in the order of the page.
const grid = (page) => Promise.all(ROLES.map(async (r) => [await page.locator(`#model-${r}`).inputValue(), await page.locator(`#effort-${r}`).inputValue()]));
const modeShown = async (page) => (await page.locator('#mode option:checked').textContent()).trim();
const mode = (page) => page.getByRole('combobox', { name: 'Mode', exact: true });
const ECONOME = [['opus', 'high'], ['sonnet', 'high'], ['opus', 'medium'], ['sonnet', 'high'], ['haiku', 'low']];
const ECONOMY_HELP = "Relecture finale d'une petite demande et relectures après correction à l'effort moyen au plus.";
const spaced = (s) => s.replace(/[\u00a0\u202f]/g, ' ').replace(/’/g, "'"); // typographic spaces and apostrophes

test('le bloc Modèles commence par la liste Mode ; avec des réglages hors grille elle affiche Personnalisé', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    assert.equal(await page.locator('#general fieldset select').first().getAttribute('id'), 'mode');
    await mode(page).waitFor();
    assert.equal(await modeShown(page), 'Personnalisé');
    assert.deepEqual((await page.locator('#mode option:not([disabled])').allTextContents()).map((t) => t.trim()), ['Économe', 'Compromis', 'Poussé']);
  });
});

test('choisir Économe règle les cinq rôles, enregistré puis rechargé il reste Économe', async () => {
  const saved = { machine: 'dev-server', models: { plan: 'opus', code: 'sonnet', review: 'opus', audit: 'sonnet', simple: 'haiku' }, efforts: { code: 'high', review: 'medium' }, economy: true, night: { from: 22, to: 7 } };
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server' } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    await mode(page).selectOption({ label: 'Économe' });
    assert.deepEqual(await grid(page), ECONOME);
    await page.getByText('Modifications non enregistrées').waitFor();
    await save(page);
    const puts = settingsPuts(writes);
    assert.equal(puts.length, 1);
    assert.deepEqual(decode(puts[0]), saved);
  });
  await withPanel({ factoryFiles: { 'settings.json': saved } }, async ({ page, url }) => {
    await openPage(page, url);
    assert.equal(await modeShown(page), 'Économe');
  });
});

test('changer l effort d un rôle affiche Personnalisé, le remettre affiche Économe', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    await mode(page).selectOption({ label: 'Économe' });
    await page.locator('#effort-code').selectOption({ label: 'Moyen' });
    assert.equal(await modeShown(page), 'Personnalisé');
    await page.locator('#effort-code').selectOption({ label: 'Élevé' });
    assert.equal(await modeShown(page), 'Économe');
    assert.equal(await page.locator('#mode option', { hasText: 'Personnalisé' }).count(), 0, 'Personnalisé only when nothing matches');
  });
});

test('sur Économe le bouton Se passer de Fable est grisé', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    const button = page.getByRole('button', { name: 'Se passer de Fable' });
    assert.equal(await button.isDisabled(), false, 'the defaults use Fable');
    await mode(page).selectOption({ label: 'Économe' });
    assert.equal(await page.getByRole('button', { name: 'Se passer de Fable' }).isDisabled(), true);
  });
});

test('Poussé puis Se passer de Fable : plan et revue passent sur Opus Très élevé, le reste ne bouge pas', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    await mode(page).selectOption({ label: 'Poussé' });
    const button = page.getByRole('button', { name: 'Se passer de Fable' });
    assert.equal(spaced((await page.locator('#without-fable-help').textContent()).trim()), 'Remplace Fable par Opus, un cran d\'effort plus haut');
    assert.equal(await button.getAttribute('aria-describedby'), 'without-fable-help');
    await button.click();
    assert.deepEqual(await grid(page), [['opus', 'xhigh'], ['opus', 'high'], ['opus', 'xhigh'], ['opus', 'high'], ['sonnet', 'low']]);
    assert.equal(await page.locator('#effort-plan option:checked').textContent(), 'Très élevé');
    assert.equal(await modeShown(page), 'Personnalisé');
    assert.equal(await page.getByRole('button', { name: 'Se passer de Fable' }).isDisabled(), true);
  });
});

test('Compromis puis Se passer de Fable : plan et revue passent sur Opus Élevé', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    await mode(page).selectOption({ label: 'Compromis' });
    await page.getByRole('button', { name: 'Se passer de Fable' }).click();
    assert.deepEqual(await grid(page), [['opus', 'high'], ['opus', 'medium'], ['opus', 'high'], ['opus', 'medium'], ['sonnet', 'low']]);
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
  });
});

test('la case Revues allégées a sa phrase et ne bouge pas quand on choisit un mode', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    const box = page.getByRole('checkbox', { name: 'Revues allégées', exact: true });
    assert.equal(await box.getAttribute('aria-describedby'), 'economy-help');
    assert.equal(spaced((await page.locator('#economy-help').textContent()).trim()), ECONOMY_HELP);
    await box.uncheck();
    await mode(page).selectOption({ label: 'Poussé' });
    assert.equal(await page.getByRole('checkbox', { name: 'Revues allégées', exact: true }).isChecked(), false);
    await page.getByRole('checkbox', { name: 'Revues allégées', exact: true }).check();
    await mode(page).selectOption({ label: 'Économe' });
    assert.equal(await page.getByRole('checkbox', { name: 'Revues allégées', exact: true }).isChecked(), true);
  });
});

test('sur téléphone une seule colonne, la liste Mode pleine largeur, bouton et phrase dessous', async () => {
  await withPanel({ viewport: { width: 390, height: 900 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.getByText('Plus', { exact: true }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.locator('#general:not([aria-busy]) #mode').waitFor();
    const m = await page.evaluate(() => {
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      const fs = document.querySelector('#general fieldset'); const cs = getComputedStyle(fs);
      return { scroll: document.documentElement.scrollWidth, content: fs.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
        mode: box('mode'), button: box('without-fable'), help: box('without-fable-help') };
    });
    assert.ok(m.scroll <= 390, `horizontal scroll: ${m.scroll} > 390`);
    assert.ok(m.mode.width >= m.content - 2, `Mode not full width: ${JSON.stringify(m)}`);
    assert.ok(m.button.top >= m.mode.bottom, `button not under the list: ${JSON.stringify(m)}`);
    assert.ok(m.help.top >= m.button.bottom, `phrase not under the button: ${JSON.stringify(m)}`);
  });
});

// Final review of #643: on a phone « Très élevé » was clipped to « Très éle » in the 96 px effort list. Whatever the
// width, no list of the engine or of the effort cuts its chosen name (DESIGN.md: side by side only when it fits).
// The room a name needs: its text, the list's side paddings and about 20 px for the arrow.
test('sur téléphone, « Très élevé » se lit en entier', async () => {
  const settings = { machine: 'dev-server', efforts: Object.fromEntries(ROLES.map((r) => [r, 'xhigh'])) };
  for (const width of [320, 360, 375, 390, 405, 410, 411, 419, 420, 450, 520, 599, 600]) {
    await withPanel({ viewport: { width, height: 900 }, factoryFiles: { 'settings.json': settings } }, async ({ page, url }) => {
      await page.goto(url);
      await page.getByRole('tab', { name: 'Suivi' }).waitFor();
      await page.getByText('Plus', { exact: true }).click();
      await page.getByRole('button', { name: 'Réglages généraux' }).click();
      await page.locator('#general:not([aria-busy])').waitFor();
      const clipped = await page.evaluate((roles) => {
        const ctx = document.createElement('canvas').getContext('2d');
        return roles.flatMap((r) => [`model-${r}`, `effort-${r}`]).map((id) => {
          const s = document.getElementById(id); const cs = getComputedStyle(s);
          ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const need = ctx.measureText(s.selectedOptions[0].text).width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 20;
          return { id, text: s.selectedOptions[0].text, need: Math.ceil(need), has: Math.floor(s.getBoundingClientRect().width) };
        }).filter((x) => x.need > x.has);
      }, ROLES);
      assert.deepEqual(clipped, [], `names clipped at ${width} px`);
      assert.equal(await page.locator('#effort-plan option:checked').textContent(), 'Très élevé');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, `horizontal scroll at ${width} px`);
    });
  }
});

// Re-critique of #643: on a phone the role rows zigzagged (each effort list as wide as its chosen effort, some rows side
// by side and others stacked, a row jumping when « Très élevé » was chosen). Now every effort list has the same width
// and every row the same layout, whatever the efforts chosen; and no list cuts any of its names, chosen or not.
const MIXED = { machine: 'dev-server', efforts: { plan: 'xhigh', code: 'low', review: 'medium', audit: 'high', simple: 'low' } };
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
test('à 390 px avec des efforts mêlés, toutes les lignes ont la même disposition et des listes Effort de même largeur', async () => {
  await withPanel({ viewport: { width: 390, height: 900 }, factoryFiles: { 'settings.json': MIXED } }, async ({ page, url }) => {
    const rows = await phoneRows(page, url, 390);
    assert.equal(await page.locator('#effort-plan option:checked').textContent(), 'Très élevé');
    assert.equal(new Set(rows.map((x) => x.layout)).size, 1, `rows differ: ${JSON.stringify(rows)}`);
    assert.notEqual(rows[0].layout, 'other', JSON.stringify(rows));
    assert.equal(new Set(rows.map((x) => x.effortWidth)).size, 1, `effort widths differ: ${JSON.stringify(rows)}`);
    assert.equal(new Set(rows.map((x) => x.right)).size, 1, `right edges zigzag: ${JSON.stringify(rows)}`);
  });
});
test('sur téléphone, à toute largeur, les lignes changent de disposition toutes ensemble et aucun nom n est coupé', async () => {
  for (const width of [320, 360, 390, 410, 411, 420, 450, 520, 600]) {
    await withPanel({ viewport: { width, height: 900 }, factoryFiles: { 'settings.json': MIXED } }, async ({ page, url }) => {
      const rows = await phoneRows(page, url, width);
      assert.equal(new Set(rows.map((x) => x.layout)).size, 1, `rows differ at ${width} px: ${JSON.stringify(rows)}`);
      assert.notEqual(rows[0].layout, 'other', JSON.stringify(rows));
      assert.equal(new Set(rows.map((x) => x.effortWidth)).size, 1, `effort widths differ at ${width} px: ${JSON.stringify(rows)}`);
      assert.equal(new Set(rows.map((x) => x.effortLeft)).size, 1, `effort lists not lined up at ${width} px: ${JSON.stringify(rows)}`);
      assert.deepEqual(rows.flatMap((x) => x.clipped), [], `names clipped at ${width} px`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, `horizontal scroll at ${width} px`);
      if (width >= 420) assert.equal(rows[0].layout, 'side', `stacked at ${width} px although both lists fit`);
    });
  }
});

// The « Consommation » page: the third list is « Revues allégées » (the `economy` field of the records).
const HOUR = 3600e3;
const hourKey = (ms) => new Date(ms).toISOString().slice(0, 13);
function run(hoursAgo, extra, tasks) {
  const at = Date.now() - hoursAgo * HOUR;
  return {
    at: new Date(at).toISOString(), issue: 1, stage: 'build', size: 'small', ...extra,
    tasks: tasks.map(([type, kind, model, effort]) => ({ type, kind, model, effort })),
    use: tasks.map(([, , model], i) => [hourKey(at), i, model, 0, 0, 0, 0, 100_000]),
  };
}
function months(runs) {
  const out = {};
  runs.forEach((r, i) => { const m = r.at.slice(0, 7); (out[m] ??= { v: 1, runs: {} }).runs[`s${i}`] = r; });
  return out;
}
const USAGE = { 'o/r': months([
  run(2, { economy: true }, [['review', 'final-review', 'claude-fable-5-2', 'medium']]),
  run(3, {}, [['review', 'final-review', 'claude-opus-5-5', 'xhigh']]), // no economy field: off
]) };
const reviewEngines = (page) => page.locator('#usage tbody tr').evaluateAll((trs) => trs
  .map((tr) => [...tr.querySelectorAll('th, td')].map((c) => c.innerText.trim()))
  .filter((c) => c[0] === 'Revue').map((c) => c[1]));

test('sur la page Consommation la troisième liste est Revues allégées et filtre comme avant', async () => {
  await withPanel({ usage: USAGE }, async ({ page, url }) => {
    await openPage(page, url);
    await page.getByRole('button', { name: 'Voir la consommation' }).click();
    await page.getByRole('heading', { name: 'Consommation', level: 1 }).waitFor();
    await page.locator('#usage:not([aria-busy])').waitFor();
    const lists = page.locator('.usage-filters select');
    assert.equal(await lists.nth(2).getAttribute('id'), 'usage-economy');
    const list = page.getByRole('combobox', { name: 'Revues allégées', exact: true });
    assert.deepEqual((await list.locator('option').allTextContents()).map((t) => t.trim()), ['Tous', 'Allumé', 'Éteint']);
    await list.selectOption({ label: 'Allumé' });
    assert.deepEqual(await reviewEngines(page), ['Fable · moyen']);
    await page.getByRole('combobox', { name: 'Revues allégées', exact: true }).selectOption({ label: 'Éteint' });
    assert.deepEqual(await reviewEngines(page), ['Opus · très élevé']);
    await page.getByRole('combobox', { name: 'Revues allégées', exact: true }).selectOption({ label: 'Tous' });
    assert.deepEqual((await reviewEngines(page)).sort(), ['Fable · moyen', 'Opus · très élevé'].sort());
  });
});

// Design critique of #643: the greyed button, the focus kept after a change, the help sentences' measure, the room
// under the « Mode » control.
test('sur Économe le bouton Se passer de Fable paraît inactif : opacité 55 %, curseur normal, filet inchangé au survol', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    await mode(page).selectOption({ label: 'Économe' });
    const button = page.locator('#without-fable');
    const look = () => button.evaluate((b) => { const s = getComputedStyle(b); return { opacity: s.opacity, cursor: s.cursor, border: s.borderTopColor }; });
    const before = await look();
    assert.equal(before.opacity, '0.55');
    assert.notEqual(before.cursor, 'pointer');
    await button.hover({ force: true });
    assert.equal((await look()).border, before.border, 'no hover border on a disabled button');
  });
});

test('après avoir choisi un mode, la liste Mode garde le focus', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    await mode(page).focus();
    await mode(page).selectOption({ label: 'Poussé' });
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'mode');
  });
});

test('après Se passer de Fable, devenu grisé, le focus passe à la liste Mode', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    await mode(page).selectOption({ label: 'Poussé' });
    await page.locator('#without-fable').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#without-fable').isDisabled(), true);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'mode');
  });
});

test('après avoir changé un moteur ou la case Revues allégées, le focus reste dessus', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    await page.locator('#effort-code').focus();
    await page.locator('#effort-code').selectOption({ label: 'Moyen' });
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'effort-code');
    await page.locator('#economy').focus();
    await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'economy');
  });
});

test('sur ordinateur les phrases de Revues allégées et de Se passer de Fable sont aussi étroites que celles des rôles', async () => {
  await withPanel({ viewport: { width: 1280, height: 900 } }, async ({ page, url }) => {
    await openPage(page, url);
    const m = await page.evaluate(() => {
      const cap = parseFloat(getComputedStyle(document.getElementById('model-plan-help')).maxWidth);
      const width = (id) => document.getElementById(id).getBoundingClientRect().width;
      return { cap, economy: width('economy-help'), fable: width('without-fable-help') };
    });
    assert.ok(m.cap > 0, `role help has no cap: ${JSON.stringify(m)}`);
    assert.ok(m.economy <= m.cap + 1, `Revues allégées too wide: ${JSON.stringify(m)}`);
    assert.ok(m.fable <= m.cap + 1, `Se passer de Fable too wide: ${JSON.stringify(m)}`);
  });
});

test('sous la phrase de Se passer de Fable, 24 px avant le premier rôle', async () => {
  await withPanel({ viewport: { width: 1280, height: 900 } }, async ({ page, url }) => {
    await openPage(page, url);
    const gap = await page.evaluate(() => document.querySelector('label[for=model-plan]').getBoundingClientRect().top
      - document.getElementById('without-fable-help').getBoundingClientRect().bottom);
    assert.ok(gap >= 23.5, `gap ${gap} < 24`);
  });
});
