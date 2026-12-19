// Issue #792: the board line of a card the stuck-card detector turned red, and the read of its state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stuckLine, readStuck, STUCK_REASONS } from '../panel/stuck.mjs';

const T0 = Date.parse('2026-12-11T10:00:00Z');
const MIN = 60_000;
// The line keeps « : » and the guillemets with their word by non-breaking spaces; read as plain spaces.
const spaced = (text) => text.replace(/\u00a0/g, ' ');

test('a red card says since when, why in one simple sentence, and what to do', () => {
  assert.equal(spaced(stuckLine({ red: true, since: T0, reason: 'agent' }, T0 + 80 * MIN)), "Bloquée depuis 1 h 20 : l'agent s'est arrêté sans finir. Écrivez « réessaie » sur la carte.");
  assert.equal(spaced(stuckLine({ red: true, since: T0, reason: 'not-started' }, T0 + 75 * MIN)), "Bloquée depuis 1 h 15 : les contrôles n'ont pas démarré. Écrivez « réessaie » sur la carte.");
  assert.equal(spaced(stuckLine({ red: true, since: T0, reason: 'github' }, T0 + 90 * MIN)), 'Bloquée depuis 1 h 30 : GitHub ne répond pas. Écrivez « réessaie » sur la carte.');
});

test('a card not red, or no entry, has no line; an unknown reason reads as a stopped agent', () => {
  assert.equal(stuckLine(null, T0), null);
  assert.equal(stuckLine({ since: T0 }, T0 + 80 * MIN), null);
  assert.match(stuckLine({ red: true, since: T0, reason: 'x' }, T0 + 80 * MIN), new RegExp(STUCK_REASONS.agent));
});

test('the reasons are plain French, one short clause each, never a technical word', () => {
  for (const [k, text] of Object.entries(STUCK_REASONS)) {
    assert.ok(text.length <= 60, k);
    assert.doesNotMatch(text, /\b(job|run|workflow|runner|token|API|lock)\b/i, k);
  }
});

test('the state is read from the factory ref; the red entries come by card and by PR; none is {}', async () => {
  const msg = JSON.stringify({ 7: { sig: 's', since: T0, pr: 12, red: true, reason: 'agent' }, 9: { sig: 's', since: T0 } });
  const api = async (path) => {
    if (path === '/repos/o/r/git/ref/factory/state-stuck') return { object: { sha: 'c1' } };
    if (path === '/repos/o/r/git/commits/c1') return { message: msg };
    throw Object.assign(new Error('unexpected'), { status: 500 });
  };
  const got = await readStuck(api, 'o/r');
  assert.deepEqual(Object.keys(got).sort(), ['12', '7']);
  const none = async () => { throw Object.assign(new Error('Not Found'), { status: 404 }); };
  assert.deepEqual(await readStuck(none, 'o/r'), {});
  const down = async () => { throw Object.assign(new Error('boom'), { status: 502 }); };
  await assert.rejects(readStuck(down, 'o/r'));
});
