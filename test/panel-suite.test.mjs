// Issue #790: the « Suite complète » line under the project's name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suiteLine } from '../panel/suite-line.mjs';

const now = Date.parse('2026-12-11T12:00:00Z');

test('never run, running, green and red', () => {
  assert.deepEqual(suiteLine(null, now), { tone: 'none', text: 'Suite complète : jamais lancée' });
  assert.equal(suiteLine({ state: 'running' }, now).tone, 'busy');
  const green = suiteLine({ state: 'pass', sha: 'abcdef1234567', at: now - 2 * 3_600_000 }, now);
  assert.equal(green.tone, 'ok');
  assert.match(green.text, /verte · abcdef1 · il y a 2 h/);
  const red = suiteLine({ state: 'fail', sha: 'abcdef1234567', at: now - 5 * 60_000 }, now);
  assert.equal(red.tone, 'bad');
  assert.match(red.text, /rouge · abcdef1 · il y a 5 min/);
});

test('a state that is not the relay\'s shows as never run, and a strange sha is left out', () => {
  assert.equal(suiteLine({ state: 'other' }, now).tone, 'none');
  assert.doesNotMatch(suiteLine({ state: 'pass', sha: '<b>x</b>', at: now }, now).text, /<b>/);
});
