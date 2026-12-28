// Issue #790: the « Suite complète » line under the project's name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suiteLine } from '../panel/suite-line.mjs';
import { nextVersion } from '../panel/changelog.mjs';

const now = Date.parse('2026-12-11T12:00:00Z');
const head = 'abcdef1234567';

test('never run, running, green and red, said for the current version or an older one, never by a commit code', () => {
  assert.deepEqual(suiteLine(null, { now }), { tone: 'none', text: 'Suite complète : jamais lancée', run: null });
  assert.equal(suiteLine({ state: 'running' }, { now }).tone, 'busy');
  const green = suiteLine({ state: 'pass', sha: head, at: now - 2 * 3_600_000 }, { head, now });
  assert.equal(green.tone, 'ok');
  assert.equal(green.text, 'Suite complète : verte · version actuelle · il y a 2 h');
  const red = suiteLine({ state: 'fail', sha: head, at: now - 5 * 60_000, runId: '42' }, { head: 'other', now });
  assert.equal(red.tone, 'bad');
  assert.equal(red.text, 'Suite complète : rouge · version d\'avant · il y a 5 min');
  assert.equal(red.run, '42');
  assert.doesNotMatch(red.text, /abcdef/);
});

test('a state that is not the relay\'s shows as never run; an unknown head says nothing of the version', () => {
  assert.equal(suiteLine({ state: 'other' }, { now }).tone, 'none');
  assert.equal(suiteLine({ state: 'pass', sha: head, at: now }, { now }).text, 'Suite complète : verte · à l\'instant');
  assert.equal(suiteLine({ state: 'fail', sha: head, at: now, runId: '1; x' }, { now }).run, null);
});

test('the version suggested in the release dialog follows the last one', () => {
  assert.equal(nextVersion('0.17.0'), '0.18.0');
  assert.equal(nextVersion('1.4.2'), '1.5.0');
  assert.equal(nextVersion(null), '1.0.0');
  assert.equal(nextVersion('v2'), '1.0.0');
});
