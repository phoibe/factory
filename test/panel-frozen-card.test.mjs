// Issue #754: a stage the guard started again says so on its card, « Relancée automatiquement à 21h43 (essai 2 sur 3) »,
// in place of « Plus long que prévu ». Only for the PR's current commit: after a new commit the old note is never shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retriedLine } from '../panel/live.mjs';
import { writeFrozen } from '../panel/frozen.mjs';
import { writeWatch } from '../scripts/lib/watch.mjs';
import { fn, files } from './panel-source.mjs';

const AT = Date.parse('2026-12-09T20:43:00Z');
const TZ = 'Europe/Paris';
const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const LINE = 'Relancée automatiquement à 21h43 (essai 2 sur 3)';
const pr = (note) => ({ number: 12, pull_request: {}, column: 'checks', labels: ['factory:checks'], body: writeFrozen('Corrige #3', note) });
const checks = (extra) => ({ kind: 'checks', sha: HEAD, tries: 2, at: AT, started: true, ...extra });
const at = (extra) => ({ lane: 'working', running: false, head: HEAD, timeZone: TZ, ...extra });

test('a checks card relaunched on its current commit says so, not « Plus long que prévu »', () => {
  const line = retriedLine(pr(checks()), at());
  assert.equal(line, LINE);
  assert.doesNotMatch(line, /Plus long que prévu/);
});

test('no try yet, or blocked: no line (the card keeps today\'s)', () => {
  assert.equal(retriedLine(pr(checks({ tries: 0 })), at()), null);
  assert.equal(retriedLine(pr(checks({ blocked: true })), at()), null);
});

test('a card with an agent at work keeps today\'s line', () => {
  assert.equal(retriedLine(pr(checks()), at({ running: true })), null);
});

test('a card waiting for you keeps today\'s line', () => {
  assert.equal(retriedLine(pr(checks()), at({ lane: 'yours' })), null);
});

test('after a new commit the old note is never shown (Review Focus 2)', () => {
  assert.equal(retriedLine(pr(checks()), at({ head: OTHER })), null);
  // The PR's head not read yet (or unreadable): no line rather than a stale one.
  assert.equal(retriedLine(pr(checks()), at({ head: null })), null);
  assert.equal(retriedLine(pr(checks({ sha: undefined })), at()), null);
});

test('a preview watch note counts out of 3, on its commit', () => {
  const card = { number: 12, pull_request: {}, column: 'acceptance', labels: [], body: writeWatch('Corrige #3', { kind: 'preview', check: { sha: HEAD }, tries: 2, at: AT }) };
  assert.equal(retriedLine(card, at()), LINE);
  assert.equal(retriedLine(card, at({ head: OTHER })), null);
});

test('a release card with a live-site watch note at try 1 gets the line (no PR head to compare)', () => {
  const card = { number: 30, column: 'release', labels: ['factory:production'], body: writeWatch('- Titre (#12)', { kind: 'production', check: { sha: HEAD }, tries: 1, at: AT }) };
  assert.equal(retriedLine(card, at({ head: null })), 'Relancée automatiquement à 21h43 (essai 1 sur 3)');
});

test('the card puts the line in its time paragraph in place of timeLine, and adds it on a release card', () => {
  const card = fn('card');
  assert.match(card, /retriedLine\(c, \{ lane, running, head: live\.heads\.get\(c\.number\) \?\? null \}\)/);
  assert.match(card, /retried \? el\('p', \{ class: 'eta', 'data-time': '' \}, retried\)/);
});

test('the board reads the PR\'s head only for a PR card carrying a relaunch note, and keeps it with the board', () => {
  const src = files['screen-board.mjs'];
  assert.match(src, /c\.pull_request && retriedState\(c\.body\)\s*\?\s*await cachedGet\(`\/repos\/\$\{repo\}\/pulls\/\$\{c\.number\}`\)/);
  assert.match(src, /const BOARD_KEYS = \[[^\]]*'heads'/);
  assert.match(src, /const blankBoard = \(\) => \(\{[^\n]*heads: new Map\(\)/);
});
