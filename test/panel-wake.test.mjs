// Issue #754: the « Réglages généraux » page says when the regular wake-up (workflow « Réveil régulier ») is missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { frenchSpaces } from '../panel/stack.mjs';
import { WAKE_STALE_MS, WAKE_GUIDE_URL, readWake, wakeLine } from '../panel/wake.mjs';

// Issue #792: the regular wake-up is the only one; without it a project only moves on its own GitHub events.
const SENTENCE = frenchSpaces("Réveil régulier absent : la clé de réveil n'est pas créée, ou ne marche plus. Vos projets n'avancent plus qu'à leurs événements GitHub, et une carte coincée n'est plus signalée.");

test('the colon of the sentence never starts a line', () => {
  assert.match(wakeLine({ at: null, now }), /absent\u00a0:/);
});
const now = Date.parse('2026-12-09T20:43:00Z');

test('a run younger than 20 minutes says nothing', () => {
  assert.equal(WAKE_STALE_MS, 20 * 60_000);
  assert.equal(wakeLine({ at: now - 19 * 60_000, now }), null);
});

test('a run 20 minutes old, or no run at all, gives the sentence', () => {
  assert.equal(wakeLine({ at: now - 20 * 60_000, now }), SENTENCE);
  assert.equal(wakeLine({ at: null, now }), SENTENCE);
});

test('the guide is the factory document on the wake key', () => {
  assert.equal(WAKE_GUIDE_URL, 'https://github.com/phoibe/factory/blob/main/docs/cle-de-reveil.md');
});

const fake = (answer) => {
  const asked = [];
  const api = async (path, init) => { asked.push({ path, init }); if (answer instanceof Error) throw answer; return answer; };
  return { api, asked };
};
const failed = (status) => Object.assign(new Error(String(status)), { status });

test('readWake asks only the newest run of the wake workflow of the factory', async () => {
  const { api, asked } = fake({ total_count: 3, workflow_runs: [{ created_at: '2026-12-09T20:40:00Z' }] });
  assert.deepEqual(await readWake(api), { at: Date.parse('2026-12-09T20:40:00Z') });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].path, '/repos/phoibe/factory/actions/workflows/wake.yml/runs?per_page=1');
  assert.ok(!asked[0].init?.method || asked[0].init.method === 'GET', 'a read');
});

test('no run yet, or no workflow (404): no time', async () => {
  assert.deepEqual(await readWake(fake({ total_count: 0, workflow_runs: [] }).api), { at: null });
  assert.deepEqual(await readWake(fake(null).api), { at: null });
  assert.deepEqual(await readWake(fake(failed(404)).api), { at: null });
});

test('a refused or failed read never throws and is told apart from a missing wake-up', async () => {
  const refused = await readWake(fake(failed(401)).api);
  assert.equal(refused.at, null);
  assert.equal(refused.unreadable, true);
  assert.equal((await readWake(fake(failed(500)).api)).unreadable, true);
});

const screen = readFileSync(new URL('../panel/screen-general.mjs', import.meta.url), 'utf8');

test('the general page keeps the wake-up in its state object, emptied by its reset', () => {
  assert.match(screen, /const GENERAL_START = \{[^\n]*\bwake: null\b/);
  assert.match(screen, /onReset\(\(\) => \{\s*Object\.assign\(general, GENERAL_START/);
});

test('the general page keeps the session before reading the wake-up and checks it after', () => {
  const fn = screen.match(/\nasync function \w+\([^)]*\) \{\n(?:(?!\n\}\n)[^])*readWake\(api\)(?:(?!\n\}\n)[^])*\n\}\n/)?.[0];
  assert.ok(fn, 'an async function of the screen reads the wake-up');
  assert.match(fn, /const session = app\.token[^]*await readWake\(api\)/);
  assert.match(fn.slice(fn.indexOf('readWake(api)')), /if \(app\.token !== session\) return;/);
});
