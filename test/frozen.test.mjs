// A stage stopped with no result is started again by the guard, three times at most (issue #754). Pure rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FROZEN_MARKER, FROZEN_MS, FROZEN_MAX_TRIES, FROZEN_CAUSES, DISK_STEP, FROZEN_BLOCKED_MARKER,
  readFrozen, writeFrozen, retriedState, frozenLine, frozenStep, frozenCause, blockedText, outageAlertText,
} from '../scripts/lib/frozen.mjs';
import * as panel from '../panel/frozen.mjs';
import { writeWatch } from '../scripts/lib/watch.mjs';

const MIN = 60_000;
const T0 = Date.parse('2026-12-09T20:00:00Z');

test('the constants of the plan', () => {
  assert.equal(FROZEN_MS, 10 * MIN);
  assert.equal(FROZEN_MAX_TRIES, 3);
  assert.equal(FROZEN_MARKER, '<!-- factory-frozen');
  assert.equal(DISK_STEP, 'Disk space (dev server)');
  assert.equal(FROZEN_BLOCKED_MARKER, '<!-- factory-frozen-blocked -->');
  assert.deepEqual(FROZEN_CAUSES, {
    server: 'le serveur de dev ne répond plus',
    disk: 'le disque du serveur de dev est plein',
    'not-started': "GitHub n'a pas lancé la tâche",
    denied: 'GitHub a refusé un droit',
    'no-result': "la tâche s'est arrêtée sans donner de résultat",
  });
});

test('the script library re-exports the panel helpers', () => {
  for (const name of ['FROZEN_MARKER', 'FROZEN_MAX_TRIES', 'readFrozen', 'writeFrozen', 'retriedState', 'frozenLine']) {
    assert.ok(name in panel, `panel/frozen.mjs exports ${name}`);
  }
  assert.equal(readFrozen, panel.readFrozen);
  assert.equal(frozenLine, panel.frozenLine);
});

// frozenStep, rule by rule.
const base = { kind: 'checks', sha: 'abc', tries: 0, at: 0, started: true };

test('a stage quiet for 9 min 59 s waits', () => {
  const r = frozenStep(base, { sha: 'abc', now: T0 + 10 * MIN - 1000, running: false, lastEventAt: T0 });
  assert.equal(r.action, 'wait');
});

test('a stage quiet for 10 min is started again, first try', () => {
  const now = T0 + 10 * MIN;
  const r = frozenStep(base, { sha: 'abc', now, running: false, lastEventAt: T0 });
  assert.equal(r.action, 'retry');
  assert.equal(r.state.tries, 1);
  assert.equal(r.state.started, false);
  assert.equal(r.state.at, now);
  assert.equal(r.state.sha, 'abc');
});

test('the last relaunch counts as an event', () => {
  const s = { ...base, tries: 1, at: T0 + 5 * MIN };
  assert.equal(frozenStep(s, { sha: 'abc', now: T0 + 12 * MIN, running: false, lastEventAt: T0 }).action, 'wait');
  assert.equal(frozenStep(s, { sha: 'abc', now: T0 + 15 * MIN, running: false, lastEventAt: T0 }).action, 'retry');
});

test('a running stage waits', () => {
  const r = frozenStep(base, { sha: 'abc', now: T0 + 60 * MIN, running: true, lastEventAt: T0 });
  assert.equal(r.action, 'wait');
});

test('after 3 tries the card is blocked', () => {
  const r = frozenStep({ ...base, tries: 3, at: T0 }, { sha: 'abc', now: T0 + 10 * MIN, running: false, lastEventAt: T0 });
  assert.equal(r.action, 'block');
  assert.equal(r.state.blocked, true);
  assert.equal(r.state.tries, 3);
});

test('a relaunch whose dispatch was not made is made again without counting', () => {
  const s = { ...base, tries: 2, at: T0, started: false };
  const r = frozenStep(s, { sha: 'abc', now: T0 + MIN, running: false, lastEventAt: T0 });
  assert.equal(r.action, 'redo');
  assert.equal(r.state.tries, 2);
  assert.equal(r.state.started, false);
});

test('a relaunch seen running is confirmed', () => {
  const s = { ...base, tries: 2, at: T0, started: false };
  const r = frozenStep(s, { sha: 'abc', now: T0 + MIN, running: true, lastEventAt: T0 });
  assert.equal(r.action, 'confirm');
  assert.equal(r.state.started, true);
  assert.equal(r.state.tries, 2);
});

test('a note for another commit restarts the count', () => {
  const s = { ...base, sha: 'old', tries: 3, at: T0, blocked: true, started: false };
  const r = frozenStep(s, { sha: 'new', now: T0 + 10 * MIN, running: false, lastEventAt: T0 });
  assert.equal(r.action, 'retry');
  assert.equal(r.state.tries, 1);
  assert.equal(r.state.sha, 'new');
  assert.ok(!r.state.blocked);
});

test('no note at all starts a fresh count', () => {
  const r = frozenStep(null, { sha: 'abc', now: T0 + 10 * MIN, running: false, lastEventAt: T0 });
  assert.equal(r.action, 'retry');
  assert.equal(r.state.tries, 1);
});

test('a blocked card stays blocked', () => {
  const r = frozenStep({ ...base, tries: 3, blocked: true }, { sha: 'abc', now: T0 + 60 * MIN, running: false, lastEventAt: T0 });
  assert.equal(r.action, 'blocked');
});

// frozenCause, one per cause.
const selfHosted = (over = {}) => ({ name: 'checks', labels: ['self-hosted'], conclusion: 'cancelled', steps: [], ...over });

test('a refused dispatch is a denied right', () => {
  assert.equal(frozenCause({ jobs: [], dispatchStatus: 403 }), 'denied');
});

test('an annotation about a permission is a denied right', () => {
  assert.equal(frozenCause({ jobs: [selfHosted()], annotations: [{ message: 'Resource not accessible by integration' }] }), 'denied');
});

test('a failed disk step is a full disk', () => {
  const job = selfHosted({ conclusion: 'failure', steps: [{ name: 'Set up job', conclusion: 'success' }, { name: DISK_STEP, conclusion: 'failure' }] });
  assert.equal(frozenCause({ jobs: [job] }), 'disk');
});

// « ECONNREFUSED » holds « REFUS »: a network failure is not a right GitHub refused.
test('a refused connection is not a denied right', () => {
  const job = selfHosted({ conclusion: 'failure', steps: [{ name: 'Set up job', conclusion: 'success' }] });
  assert.notEqual(frozenCause({ jobs: [job], annotations: [{ message: 'connect ECONNREFUSED 140.82.112.6:443' }] }), 'denied');
  assert.equal(frozenCause({ jobs: [job], annotations: [{ message: 'Accès refusé par GitHub' }] }), 'denied');
});

test('an annotation about free space is a full disk', () => {
  assert.equal(frozenCause({ jobs: [{ name: 'checks', labels: ['ubuntu-latest'], conclusion: 'failure', steps: [] }], annotations: [{ message: 'ENOSPC: write failed' }] }), 'disk');
});

test('no job at all is a task GitHub did not start', () => {
  assert.equal(frozenCause({ jobs: [] }), 'not-started');
});

test('a self-hosted job cancelled with no step done is the dev server', () => {
  assert.equal(frozenCause({ jobs: [selfHosted()] }), 'server');
});

test('a lost runner annotation is the dev server', () => {
  const job = { name: 'checks', labels: ['ubuntu-latest'], conclusion: 'success', steps: [{ name: 'a', conclusion: 'success' }] };
  assert.equal(frozenCause({ jobs: [job], annotations: [{ message: 'The self-hosted runner lost communication with the server.' }] }), 'server');
});

test('anything else is a task that stopped without a result', () => {
  const job = selfHosted({ conclusion: 'failure', steps: [{ name: 'Set up job', conclusion: 'success' }] });
  assert.equal(frozenCause({ jobs: [job] }), 'no-result');
});

// The card line.
test('the card line gives the time and the try', () => {
  assert.equal(frozenLine({ tries: 2, at: Date.parse('2026-12-09T20:43:00Z') }, 'Europe/Paris'), 'Relancée automatiquement à 21h43 (essai 2 sur 3)');
});

test('no card line before a try or once blocked', () => {
  assert.equal(frozenLine({ tries: 0, at: T0 }, 'Europe/Paris'), null);
  assert.equal(frozenLine({ tries: 3, at: T0, blocked: true }, 'Europe/Paris'), null);
  assert.equal(frozenLine(null, 'Europe/Paris'), null);
});

// The note.
test('the note survives a value holding « --> »', () => {
  const state = { kind: 'launch', sha: 'a-->b<c', tries: 1, at: T0, started: true, labels: ['x-->'] };
  const body = writeFrozen('Description', state);
  assert.ok(body.startsWith('Description'));
  assert.equal((body.match(/-->/g) || []).length, 1, 'only the note itself ends a comment');
  assert.deepEqual(readFrozen(body), state);
  const again = writeFrozen(body, { ...state, tries: 2 });
  assert.equal(readFrozen(again).tries, 2);
  assert.equal((again.match(/factory-frozen/g) || []).length, 1, 'the note is replaced, not added');
  assert.equal(writeFrozen(again, null), 'Description');
  assert.equal(readFrozen('nothing here'), null);
});

test('the retried state comes from the frozen note, else the watch note', () => {
  assert.deepEqual(retriedState(writeWatch('Body', { kind: 'preview', tries: 1, at: T0 })), { kind: 'preview', tries: 1, at: T0 });
  assert.equal(retriedState(writeWatch('Body', { kind: 'preview', tries: 0, at: T0 })), null);
  const both = writeFrozen(writeWatch('Body', { kind: 'preview', tries: 1, at: T0 }), { kind: 'checks', sha: 's', tries: 2, at: T0, started: true });
  assert.equal(retriedState(both).kind, 'checks');
  assert.equal(retriedState(writeFrozen('Body', { kind: 'checks', sha: 's', tries: 3, at: T0, blocked: true })), null);
  assert.equal(retriedState('Body'), null);
});

// The messages.
test('the blocked message names the stage, the PR and the cause', () => {
  const text = blockedText('Vérifications', 12, 'disk');
  assert.ok(text.includes('« Vérifications »'));
  assert.ok(text.includes('#12'));
  assert.ok(text.includes(FROZEN_CAUSES.disk));
  assert.ok(text.includes('réessaie'));
  const noPr = blockedText('Mise en ligne', null, 'server');
  assert.ok(!noPr.includes('PR'));
  assert.ok(noPr.includes(FROZEN_CAUSES.server));
});

test('the outage alert counts the cards', () => {
  const one = outageAlertText('projet', 'server', 1);
  assert.ok(one.includes(FROZEN_CAUSES.server));
  assert.ok(one.includes('1 carte touchée'));
  assert.ok(outageAlertText('projet', 'disk', 3).includes('3 cartes touchées'));
});
