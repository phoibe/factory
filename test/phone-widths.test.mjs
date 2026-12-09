// Hunt #732, family F5 (#635, #647, #624, #692): every screen of the panel is tried on phones 320 to 390 px wide by
// e2e/phone-widths.e2e.mjs. A screen left out of its SCREENS list would again be checked at one width only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const journey = readFileSync(new URL('../e2e/phone-widths.e2e.mjs', import.meta.url), 'utf8');
const screens = readdirSync(new URL('../panel/', import.meta.url)).filter((f) => /^screen-.+\.mjs$/.test(f));

test('chaque écran du panneau (panel/screen-*.mjs) est essayé sur téléphone de 320 à 390 px', () => {
  assert.ok(screens.length > 0);
  const missing = screens.filter((f) => !journey.includes(`'${f}'`));
  assert.deepEqual(missing, [], `panel/${missing.join(', panel/')} is not in SCREENS of e2e/phone-widths.e2e.mjs. Add the screen there (its name, its files and how to open it): phone layouts are checked at 320, 360, 375 and 390 px, never at 390 px only.`);
});

test('les largeurs essayées descendent jusqu\'à 320 px', () => {
  const widths = JSON.parse(/export const WIDTHS = (\[[^\]]*\]);/.exec(journey)?.[1] || '[]');
  for (const w of [320, 360, 375, 390]) assert.ok(widths.includes(w), `e2e/phone-widths.e2e.mjs must try ${w} px (WIDTHS)`);
});

test('la passe design fait vérifier les mises en page téléphone jusqu\'à 320 px de large', () => {
  const md = readFileSync(new URL('../agent/stages/design-pass.md', import.meta.url), 'utf8');
  assert.match(md, /jusqu'à 320 px de large/, 'agent/stages/design-pass.md must say phone layouts are checked down to 320 px wide (320, 360, 375 and 390 px), not at one width.');
  assert.match(md, /e2e\/phone-widths\.e2e\.mjs/);
});
