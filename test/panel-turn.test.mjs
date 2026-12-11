import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { TURN_STEP, turnOf, holderText, waitText, branchWaitText } from '../panel/turn.mjs';

const T0 = Date.parse('2026-11-03T18:00:00Z');
const iso = (min) => new Date(T0 + min * 60_000).toISOString();
const MIN = 60_000;
const job = (steps, extra = {}) => ({ status: 'in_progress', started_at: iso(0), steps, ...extra });
const turnStep = (extra) => ({ name: `${TURN_STEP} (PR #629)`, ...extra });
const run = { head_branch: 'factory/issue-629' };

test('a pass whose turn step runs is waiting since that step began', () => {
  const t = turnOf(run, [job([{ name: 'Set up job', status: 'completed', conclusion: 'success' }, turnStep({ status: 'in_progress', started_at: iso(5) })])]);
  assert.deepEqual(t, { kind: 'pr', pr: 629, branch: null, state: 'waiting', since: T0 + 5 * MIN });
  // A queued step has no start yet: the job's start stands in.
  const q = turnOf(run, [job([turnStep({ status: 'queued', started_at: null })], { started_at: iso(2) })]);
  assert.equal(q.state, 'waiting');
  assert.equal(q.since, T0 + 2 * MIN);
});

test('a pass whose turn step is done holds the machine since then', () => {
  const t = turnOf(run, [job([turnStep({ status: 'completed', conclusion: 'success', started_at: iso(1), completed_at: iso(9) }), { name: 'Checks', status: 'in_progress' }])]);
  assert.deepEqual(t, { kind: 'pr', pr: 629, branch: null, state: 'holding', since: T0 + 9 * MIN });
  // A finished job holds nothing.
  assert.equal(turnOf(run, [job([turnStep({ status: 'completed', conclusion: 'success', completed_at: iso(9) })], { status: 'completed' })]), null);
});

test("a job on GitHub's machines (step skipped) and a job without the step say nothing", () => {
  assert.equal(turnOf(run, [job([turnStep({ status: 'completed', conclusion: 'skipped', completed_at: iso(1) })])]), null);
  assert.equal(turnOf(run, [job([turnStep({ status: 'completed', conclusion: 'failure', completed_at: iso(1) })])]), null);
  assert.equal(turnOf(run, [job([{ name: 'Checks', status: 'in_progress', started_at: iso(1) }])]), null);
  assert.equal(turnOf(run, [job()]), null);
  assert.equal(turnOf(run, []), null);
  assert.equal(turnOf(run, undefined), null);
});

test('a branch suite is named by its branch', () => {
  const t = turnOf({ head_branch: 'main' }, [job([{ name: TURN_STEP, status: 'in_progress', started_at: iso(3) }])]);
  assert.deepEqual(t, { kind: 'branch', pr: null, branch: 'main', state: 'waiting', since: T0 + 3 * MIN });
});

const prHolder = { kind: 'pr', pr: 629, branch: null, project: 'Pulsar Wheel' };

test('under an hour the card says who holds the machine when known', () => {
  assert.equal(holderText(prHolder), 'la PR #629 de Pulsar Wheel');
  assert.equal(holderText({ kind: 'branch', pr: null, branch: 'main', project: 'Pulsar Novae' }), 'la suite de main de Pulsar Novae');
  assert.equal(waitText({ since: T0, holder: null, now: T0 + 20 * MIN }), 'En attente de la machine');
  assert.equal(waitText({ since: T0, holder: prHolder, now: T0 + 59 * MIN }), 'En attente de la machine, tenue par la PR #629 de Pulsar Wheel');
});

test('after an hour the card says since when', () => {
  assert.equal(waitText({ since: T0, holder: prHolder, now: T0 + 70 * MIN }), 'Attend la machine depuis 1 h 10, tenue par la PR #629 de Pulsar Wheel');
  assert.equal(waitText({ since: T0, holder: null, now: T0 + 60 * MIN }), 'Attend la machine depuis 1 h');
});

test('the branch line', () => {
  // Issue #792: arrival order at any hour, the PRs never go first.
  assert.equal(branchWaitText({ branch: 'main', since: T0, now: T0 + 130 * MIN }), 'La suite de main attend la machine depuis 2 h 10');
});

