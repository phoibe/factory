// Journeys of issue #630: the « Effort » list of each role and the « Revues allégées » switch (« Mode économe » until
// issue #643) of « Réglages généraux ».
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
const efforts = (page) => Promise.all(ROLES.map((r) => page.locator(`#effort-${r}`).inputValue()));
const save = async (page) => {
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await page.getByText('Réglages généraux enregistrés', { exact: false }).waitFor({ timeout: 5000 });
};

test('chaque type de tâche a une liste Effort réglée comme aujourd hui', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    assert.deepEqual(await efforts(page), ['high', 'medium', 'high', 'high', 'low']);
    assert.deepEqual((await page.locator('#effort-code option').allTextContents()).map((t) => t.trim()), ['Faible', 'Moyen', 'Élevé', 'Très élevé']);
    await page.getByRole('combobox', { name: 'Effort, Revue', exact: true }).waitFor();
  });
});

test('un effort changé, enregistré puis rechargé est conservé', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server' } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    await page.locator('#effort-review').selectOption({ label: 'Faible' });
    await save(page);
    const puts = settingsPuts(writes);
    assert.equal(puts.length, 1);
    assert.deepEqual(decode(puts[0]), { machine: 'dev-server', models: {}, efforts: { review: 'low' }, economy: true, night: { from: 22, to: 7 } });
  });
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server', models: {}, efforts: { review: 'low' }, economy: true } } }, async ({ page, url }) => {
    await openPage(page, url);
    assert.equal(await page.locator('#effort-review').inputValue(), 'low');
  });
});

test('un effort remis à sa valeur de départ disparaît des réglages enregistrés', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server', efforts: { review: 'low' } } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    await page.locator('#effort-review').selectOption({ label: 'Élevé' });
    await save(page);
    assert.deepEqual(decode(settingsPuts(writes)[0]).efforts, {});
  });
});

test('l interrupteur Revues allégées est allumé ; coupé, enregistré puis rechargé il reste coupé', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server' } } }, async ({ page, url, writes }) => {
    await openPage(page, url);
    const box = page.getByRole('checkbox', { name: 'Revues allégées' });
    assert.equal(await box.isChecked(), true);
    await box.uncheck();
    await page.getByText('Modifications non enregistrées').waitFor();
    await save(page);
    assert.equal(decode(settingsPuts(writes)[0]).economy, false);
  });
  await withPanel({ factoryFiles: { 'settings.json': { economy: false } } }, async ({ page, url }) => {
    await openPage(page, url);
    assert.equal(await page.getByRole('checkbox', { name: 'Revues allégées' }).isChecked(), false);
  });
});

test('des réglages illisibles grisent la liste Mode, Se passer de Fable, les listes Effort et Revues allégées', async () => {
  for (const factoryFiles of [{ 'settings.json': 'pas du json {' }, null]) {
    await withPanel(factoryFiles ? { factoryFiles } : { failing: new Set(['/repos/phoibe/factory/contents/settings.json']) }, async ({ page, url }) => {
      await openPage(page, url);
      await page.getByText('Impossible de lire les réglages actuels. Réessayez dans un instant.').waitFor();
      for (const r of ROLES) assert.equal(await page.locator(`#effort-${r}`).isDisabled(), true, `${r} disabled`);
      assert.equal(await page.getByRole('checkbox', { name: 'Revues allégées' }).isDisabled(), true);
      assert.equal(await page.locator('#mode').isDisabled(), true, 'Mode disabled');
      assert.equal(await page.getByRole('button', { name: 'Se passer de Fable' }).isDisabled(), true, 'Se passer de Fable disabled');
      // Review of #643: DESIGN.md « Boutons et champs inactifs : opacité 55 % » holds for the lists, the box and the radios too.
      const looks = await page.evaluate(() => [...document.querySelectorAll('#general :is(button, select, input):disabled')]
        .map((e) => ({ id: e.id || e.value, opacity: getComputedStyle(e).opacity, cursor: getComputedStyle(e).cursor })));
      assert.ok(looks.length >= 14, JSON.stringify(looks)); // Mode, the button, 10 lists, the box, 2 radios
      assert.deepEqual(looks.filter((l) => l.opacity !== '0.55' || l.cursor !== 'default'), [], 'not at 55 %');
    });
  }
});

const spaced = (s) => s.replace(/[\u00a0\u202f]/g, ' ').replace(/’/g, "'"); // typographic spaces and apostrophes

// Issue #678: the box only caps the effort now; its sentence no longer speaks of rounds limited to the fixes.
test('dans les réglages généraux, le texte sous la case Revues allégées est le nouveau et ne parle plus de relectures limitées aux corrections', async () => {
  await withPanel({}, async ({ page, url }) => {
    await openPage(page, url);
    const help = spaced((await page.locator('#economy-help').textContent()).trim());
    assert.equal(help, "Relecture finale d'une petite demande et relectures après correction à l'effort moyen au plus.");
    assert.doesNotMatch(help, /limitées aux corrections|2ᵉ|3ᵉ/);
  });
});

test('cocher ou décocher la case Revues allégées ne change rien d autre sur l écran : les modes et les réglages par rôle restent comme je les ai laissés', async () => {
  await withPanel({ factoryFiles: { 'settings.json': { machine: 'dev-server', models: { code: 'sonnet' }, efforts: { review: 'low' } } } }, async ({ page, url }) => {
    await openPage(page, url);
    // Everything of the « Modèles » block except the box itself and the « unsaved » line.
    const state = () => page.evaluate(() => ({
      mode: document.querySelector('#mode option:checked').textContent.trim(),
      lists: [...document.querySelectorAll('#general select')].map((s) => [s.id, s.value, s.disabled]),
      fable: document.getElementById('without-fable').disabled,
      help: document.getElementById('economy-help').textContent,
      texts: [...document.querySelectorAll('#general fieldset p')].map((p) => p.textContent),
    }));
    const before = await state();
    const box = page.getByRole('checkbox', { name: 'Revues allégées', exact: true });
    await box.uncheck();
    assert.deepEqual(await state(), before);
    await box.check();
    assert.deepEqual(await state(), before);
  });
});

test('sur téléphone, la nouvelle phrase de Revues allégées ne fait pas déborder la page', async () => {
  await withPanel({ viewport: { width: 390, height: 844 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.getByText('Plus', { exact: true }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.locator('#general:not([aria-busy])').waitFor();
    const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth,
      help: Math.round(document.getElementById('economy-help').getBoundingClientRect().right) }));
    assert.ok(m.scroll <= 390, `horizontal scroll: ${m.scroll} > 390`);
    assert.ok(m.help <= 390, `hint overflows: ${JSON.stringify(m)}`);
  });
});

test('sur téléphone la ligne d un type de tâche ne déborde pas avec sa liste Effort', async () => {
  await withPanel({ viewport: { width: 390, height: 844 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.getByText('Plus', { exact: true }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.locator('#effort-review').waitFor();
    const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth,
      selects: [...document.querySelectorAll('#general-view select')].map((s) => Math.round(s.getBoundingClientRect().right)) }));
    assert.ok(m.scroll <= 390, `horizontal scroll: ${m.scroll} > 390`);
    assert.ok(m.selects.length === 11 && m.selects.every((r) => r <= 390), JSON.stringify(m));
  });
});

// The « Consommation » page (issue #628) gets a « Revues allégées » list beside « Période » and « Taille ».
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
const FABLE = 'claude-fable-5-2';
const USAGE = { 'o/r': months([
  run(2, { economy: true }, [['review', 'final-review', FABLE, 'medium']]),
  run(3, {}, [['review', 'final-review', FABLE, 'high']]), // a record from before #630: no economy field
]) };
const reviewEngines = (page) => page.locator('#usage tbody tr').evaluateAll((trs) => trs
  .map((tr) => [...tr.querySelectorAll('th, td')].map((c) => c.innerText.trim()))
  .filter((c) => c[0] === 'Revue').map((c) => c[1]));

test('sur la page Consommation la liste Revues allégées filtre les lignes', async () => {
  await withPanel({ usage: USAGE }, async ({ page, url }) => {
    await openPage(page, url);
    await page.getByRole('button', { name: 'Voir la consommation' }).click();
    await page.getByRole('heading', { name: 'Consommation', level: 1 }).waitFor();
    await page.locator('#usage:not([aria-busy])').waitFor();
    const list = page.getByRole('combobox', { name: 'Revues allégées' });
    assert.deepEqual((await list.locator('option').allTextContents()).map((t) => t.trim()), ['Tous', 'Allumé', 'Éteint']);
    const order = await page.locator('.usage-filters select').evaluateAll((s) => s.map((x) => x.id));
    assert.equal(order.indexOf('usage-economy'), order.indexOf('usage-size') + 1, 'right after « Taille »');
    assert.deepEqual((await reviewEngines(page)).sort(), ['Fable · moyen', 'Fable · élevé'].sort());
    await list.selectOption({ label: 'Allumé' });
    assert.deepEqual(await reviewEngines(page), ['Fable · moyen']);
    await page.getByRole('combobox', { name: 'Revues allégées' }).selectOption({ label: 'Éteint' });
    assert.deepEqual(await reviewEngines(page), ['Fable · élevé']);
    await page.getByRole('combobox', { name: 'Revues allégées' }).selectOption({ label: 'Tous' });
    assert.equal((await reviewEngines(page)).length, 2);
  });
});

// Design critique of #630: the engine and its effort sit side by side on one line, on a computer and on a phone. On a
// computer the small « Effort » label stands on that line too, before its list: no empty band above the engine.
// Re-critique of #643: on a phone they are side by side from 420 px only (the widest engine name and a 120 px effort
// list), so the phone case is checked at 450 px instead of 390 px; 390 px stacks every row (see modes.e2e.mjs).
for (const width of [1280, 450]) {
  test(`à ${width} px la liste du moteur et la liste Effort sont côte à côte sur une ligne`, async () => {
    await withPanel({ viewport: { width, height: 900 } }, async ({ page, url }) => {
      await page.goto(url);
      await page.getByRole('tab', { name: 'Suivi' }).waitFor();
      if (width < 600) await page.getByText('Plus', { exact: true }).click();
      await page.getByRole('button', { name: 'Réglages généraux' }).click();
      await page.locator('#general:not([aria-busy])').waitFor();
      const rows = await page.evaluate((roles) => roles.map((r) => {
        const a = document.getElementById(`model-${r}`).getBoundingClientRect();
        const b = document.getElementById(`effort-${r}`).getBoundingClientRect();
        const l = document.getElementById(`effort-${r}`).parentElement.querySelector('.effort-label').getBoundingClientRect();
        return { r, top: [Math.round(a.top), Math.round(b.top)], bottom: [Math.round(a.bottom), Math.round(b.bottom)], h: [a.height, b.height], right: Math.round(b.right),
          label: Math.round((l.top + l.bottom) / 2), labelHeight: Math.round(l.height) };
      }), ROLES);
      for (const row of rows) {
        assert.ok(Math.abs(row.top[0] - row.top[1]) <= 1 && Math.abs(row.bottom[0] - row.bottom[1]) <= 1, `not on one line: ${JSON.stringify(row)}`);
        if (width > 600) assert.ok(row.label > row.top[0] && row.label < row.bottom[0], `label above the line: ${JSON.stringify(row)}`);
        assert.ok(row.labelHeight < 30, `« Effort » split on two lines: ${JSON.stringify(row)}`);
        assert.ok(row.h.every((h) => h >= 44), `under 44 px: ${JSON.stringify(row)}`);
        assert.ok(row.right <= width, `overflow: ${JSON.stringify(row)}`);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width);
    });
  });
}

// Design critique of #630: on a phone the three lists of « Consommation » stand one under the other, same width.
test('sur téléphone les trois listes de la page Consommation sont l une sous l autre, de même largeur', async () => {
  await withPanel({ usage: USAGE, viewport: { width: 390, height: 844 } }, async ({ page, url }) => {
    await page.goto(url);
    await page.getByRole('tab', { name: 'Suivi' }).waitFor();
    await page.getByText('Plus', { exact: true }).click();
    await page.getByRole('button', { name: 'Réglages généraux' }).click();
    await page.getByRole('button', { name: 'Voir la consommation' }).click();
    await page.locator('#usage:not([aria-busy]) .usage-filters select').first().waitFor();
    const boxes = await page.locator('.usage-filters select').evaluateAll((s) => s.map((x) => {
      const b = x.getBoundingClientRect(); return { left: Math.round(b.left), width: Math.round(b.width), top: Math.round(b.top), bottom: Math.round(b.bottom) };
    }));
    assert.equal(boxes.length, 3);
    for (let i = 1; i < 3; i++) {
      assert.ok(boxes[i].top >= boxes[i - 1].bottom, `not one under the other: ${JSON.stringify(boxes)}`);
      assert.equal(boxes[i].left, boxes[0].left, `not lined up: ${JSON.stringify(boxes)}`);
      assert.equal(boxes[i].width, boxes[0].width, `not the same width: ${JSON.stringify(boxes)}`);
    }
  });
});

// Re-critique of #630: on a narrow phone the effort list goes back under the engine list rather than clip its name.
// The room an engine name needs: its text, the list's side paddings and about 20 px for the arrow.
for (const width of [390, 375, 360]) {
  test(`à ${width} px aucune liste du moteur ne coupe le nom du moteur choisi`, async () => {
    await withPanel({ viewport: { width, height: 900 } }, async ({ page, url }) => {
      await page.goto(url);
      await page.getByRole('tab', { name: 'Suivi' }).waitFor();
      await page.getByText('Plus', { exact: true }).click();
      await page.getByRole('button', { name: 'Réglages généraux' }).click();
      await page.locator('#general:not([aria-busy])').waitFor();
      const clipped = await page.evaluate((roles) => {
        const ctx = document.createElement('canvas').getContext('2d');
        return roles.map((r) => {
          const s = document.getElementById(`model-${r}`); const cs = getComputedStyle(s);
          ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const need = ctx.measureText(s.selectedOptions[0].text).width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 20;
          return { r, need: Math.ceil(need), has: Math.floor(s.getBoundingClientRect().width) };
        }).filter((x) => x.need > x.has);
      }, ROLES);
      assert.deepEqual(clipped, [], 'engine names clipped');
      // Re-critique of #643: under 420 px every row stacks (it was side by side at 390 px with the default efforts).
      for (const r of ROLES) {
        const [a, b] = await Promise.all([page.locator(`#model-${r}`).boundingBox(), page.locator(`#effort-${r}`).boundingBox()]);
        assert.ok(b.y >= a.y + a.height, `${r}: not stacked at ${width} px`);
      }
    });
  });
}
