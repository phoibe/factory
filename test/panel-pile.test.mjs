// Issue #834: the « Pile des contrôles », the dev server's line for all projects (pure part, panel/pile.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { passKeyOf, pileTurn, buildPile, moveKey, kindLabel, sinceText, waitingText, pileTitle, offPile, offPileReason, holderLate } from '../panel/pile.mjs';
import { passKey } from '../agent/scripts/machine-turn.mjs';

const T0 = Date.parse('2026-12-15T10:00:00Z');
const MIN = 60_000;
const iso = (min) => new Date(T0 + min * MIN).toISOString();

test('the panel names a pass exactly as the dev server does', async () => {
  const key = await passKeyOf('Owner/Repo', 42, 2);
  assert.equal(key, createHash('sha256').update('owner/repo|42|2').digest('hex').slice(0, 24));
  assert.equal(key, passKey({ GITHUB_REPOSITORY: 'Owner/Repo', GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '2' }));
  assert.equal(await passKeyOf('o/r', 7, undefined), passKey({ GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '7' }));
});

test('a run waiting for the machine becomes a pass of the pile, with its kind', () => {
  const step = (name, status) => ({ name, status, started_at: iso(1), completed_at: status === 'completed' ? iso(2) : null, conclusion: status === 'completed' ? 'success' : null });
  const jobs = (name, status = 'in_progress') => [{ status: 'in_progress', started_at: iso(0), steps: [step(name, status)] }];
  const pr = pileTurn({ id: 7, run_attempt: 2, head_branch: 'claude/x' }, jobs('Machine turn (PR #12)'));
  assert.deepEqual({ kind: pr.kind, pr: pr.pr, state: pr.state, runId: pr.runId, attempt: pr.attempt, since: pr.since }, { kind: 'pr', pr: 12, state: 'waiting', runId: 7, attempt: 2, since: T0 + MIN });
  assert.equal(pileTurn({ id: 8, head_branch: 'main' }, jobs('Machine turn')).kind, 'branch');
  assert.equal(pileTurn({ id: 8, head_branch: 'main' }, jobs('Machine turn')).attempt, 1);
  assert.equal(pileTurn({ id: 9, head_branch: 'main' }, jobs('Machine turn (suite complète)')).kind, 'deploy');
  assert.equal(pileTurn({ id: 9, head_branch: 'main' }, jobs('Machine turn (PR #3)', 'completed')).state, 'holding');
  assert.equal(pileTurn({ id: 9 }, [{ status: 'in_progress', steps: [{ name: 'Tests', status: 'in_progress' }] }]), null);
});

test('the kinds and the times are said simply', () => {
  assert.equal(kindLabel('pr'), 'contrôles');
  assert.equal(kindLabel('branch'), 'suite de branche');
  assert.equal(kindLabel('deploy'), 'suite complète');
  assert.equal(sinceText(T0, T0 + 6 * MIN), 'depuis 6 min');
  assert.equal(waitingText(T0, T0 + 3 * MIN), 'attend depuis 3 min');
  assert.equal(waitingText(T0, T0 + 20_000), "à l'instant");
  assert.equal(waitingText(T0, T0 + 75 * MIN), 'attend depuis 1 h 15');
  assert.equal(pileTitle({ kind: 'branch', branch: 'main' }), 'Suite de la branche main');
  assert.equal(pileTitle({ kind: 'deploy' }), 'Suite complète avant mise en ligne');
  assert.equal(pileTitle({ kind: 'pr', pr: 12, title: 'Corriger le tri' }), 'Corriger le tri');
  assert.equal(pileTitle({ kind: 'pr', pr: 12, title: null }), 'Demande #12');
});

test('the pile: the pass that holds the machine, then the others in the chosen order, the rest by arrival', () => {
  const e = (pass, since, state = 'waiting') => ({ pass, since, state, project: 'P', kind: 'pr' });
  const pile = buildPile([e('a', T0 + 1), e('h', T0, 'holding'), e('b', T0 + 2), e('c', T0 + 3), e('d', T0 + 4)], ['c', 'gone', 'a']);
  assert.equal(pile.holder.pass, 'h');
  assert.deepEqual(pile.waiting.map((w) => w.pass), ['c', 'a', 'b', 'd']);
  assert.deepEqual(buildPile([e('b', T0 + 2), e('a', T0 + 1)], null).waiting.map((w) => w.pass), ['a', 'b']);
  assert.equal(buildPile([], []).holder, null);
  // Two jobs of one run (a matrix) are one pass.
  assert.deepEqual(buildPile([e('a', T0 + 1), e('a', T0 + 2), e('b', T0 + 3)], []).waiting.map((w) => w.pass), ['a', 'b']);
});

test('moving a pass gives the full new order, the others keeping theirs', () => {
  const keys = ['a', 'b', 'c', 'd'];
  assert.deepEqual(moveKey(keys, 3, 0), ['d', 'a', 'b', 'c']);
  assert.deepEqual(moveKey(keys, 0, 2), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveKey(keys, 1, 1), keys);
  assert.deepEqual(moveKey(keys, 1, 9), ['a', 'c', 'd', 'b']);
  assert.deepEqual(keys, ['a', 'b', 'c', 'd'], 'the list given is never changed');
});

// Issue #845: two PRs at the checks step on the board, and the pile said « Aucun contrôle en cours ». Every PR at the
// checks step is in the pile or listed below it with the reason it is not.
test('a PR at the checks step that is not in the pile is listed with the reason', () => {
  const entries = [{ full: 'o/served', kind: 'pr', pr: 3, state: 'waiting', since: T0 }];
  const C = ['factory:checks'];
  const cards = [
    { full: 'o/served', project: 'served', number: 3, title: 'Dans la file', labels: C, onQueue: true },
    { full: 'o/served', project: 'served', number: 4, title: 'Pas encore arrivée', labels: C, onQueue: true },
    { full: 'o/served', project: 'served', number: 5, title: 'Corrigée par l\'agent', labels: ['factory:fixing'], onQueue: true },
    { full: 'o/served', project: 'served', number: 6, title: 'Bloquée : pas dans la colonne', labels: [...C, 'factory:blocked'], onQueue: true },
    { full: 'o/public', project: 'public', number: 9, title: 'Sur GitHub', labels: C, onQueue: false },
    { full: 'o/public', project: 'public', number: 2, title: 'Aussi sur GitHub', labels: C, onQueue: false },
    { full: 'o/quiet', project: 'quiet', number: 8, title: 'Pas encore arrivée, projet sans contrôle en cours', labels: C, onQueue: true },
  ];
  assert.deepEqual(offPile(cards, entries).map((c) => [c.full, c.number, c.why]), [
    ['o/public', 2, 'github'], ['o/public', 9, 'github'], ['o/quiet', 8, 'starting'], ['o/served', 4, 'behind'], ['o/served', 5, 'fixing'],
  ]);
  assert.match(offPileReason('github'), /machines GitHub/);
  assert.match(offPileReason('starting'), /pas encore/);
  assert.match(offPileReason('fixing'), /corrige/);
  assert.deepEqual(offPile(null, entries), []);
});

// Issue #852: a project has one code runner on the dev server. While its pass holds the machine, the project's other
// PRs at the checks step wait at GitHub for that runner: they never reach the line, and the pile said « se prépare »
// with nothing to do. They are now said to wait for the project's pass, and a pass that lasts an hour is flagged.
test('a PR waiting behind a pass of its own project says which one, not « se prépare »', () => {
  const C = ['factory:checks'];
  const entries = [{ full: 'o/one', kind: 'pr', pr: 389, state: 'holding', since: T0 }];
  const cards = [
    { full: 'o/one', project: 'one', number: 477, labels: C, onQueue: true },
    { full: 'o/one', project: 'one', number: 694, labels: C, onQueue: true },
    { full: 'o/two', project: 'two', number: 5, labels: C, onQueue: true },
  ];
  const off = offPile(cards, entries);
  assert.deepEqual(off.map((c) => [c.number, c.why]), [[477, 'behind'], [694, 'behind'], [5, 'starting']]);
  assert.equal(off[0].by.pr, 389);
  assert.match(offPileReason('behind', off[0].by), /#389/);
  assert.match(offPileReason('behind', { kind: 'branch', branch: 'main' }), /suite de main/);
  const branch = offPile([cards[0]], [{ full: 'o/one', kind: 'branch', branch: 'main', state: 'waiting', since: T0 }]);
  assert.equal(branch[0].why, 'behind');
});

test('a pass holding the machine an hour is flagged', () => {
  assert.equal(holderLate({ since: T0 }, T0 + 59 * MIN), false);
  assert.equal(holderLate({ since: T0 }, T0 + 60 * MIN), true);
  assert.equal(holderLate(null, T0), false);
});
