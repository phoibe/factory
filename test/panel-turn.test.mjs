import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { TURN_STEP, turnOf, holderText, waitText, branchWaitText, isNight } from '../panel/turn.mjs';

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
  assert.equal(branchWaitText({ branch: 'main', since: T0, now: T0 + 130 * MIN, night: false }), "La suite de main attend la machine depuis 2 h 10 : les PR passent d'abord");
  assert.equal(branchWaitText({ branch: 'main', since: T0, now: T0 + 130 * MIN, night: true }), 'La suite de main attend la machine depuis 2 h 10');
});

// The command is copied alone into every project, so it keeps its own copy of the rule: both must agree.
const CLI = new URL('../agent/scripts/machine-turn.mjs', import.meta.url);
test('the panel and the command agree on the night', { skip: !existsSync(CLI) && 'machine-turn.mjs comes with task 1' }, async () => {
  const cli = await import(CLI.href);
  for (const night of [{ from: 22, to: 7 }, { from: 1, to: 5 }, { from: 7, to: 22 }]) {
    for (const base of [Date.UTC(2026, 0, 15), Date.UTC(2026, 6, 15)]) {
      for (let h = 0; h < 24; h++) {
        const date = new Date(base + h * 60 * MIN + 30 * MIN);
        assert.equal(isNight(date, night), cli.isNight(date, night), `${night.from}-${night.to} at ${date.toISOString()}`);
      }
    }
  }
});

test('the night is read in Paris time and may cross midnight', () => {
  const night = { from: 22, to: 7 };
  // January: Paris = UTC+1; July: Paris = UTC+2.
  assert.equal(isNight(new Date('2026-01-15T22:00:00Z'), night), true); // 23:00 Paris
  assert.equal(isNight(new Date('2026-01-15T05:59:00Z'), night), true); // 06:59 Paris
  assert.equal(isNight(new Date('2026-01-15T06:00:00Z'), night), false); // 07:00 Paris
  assert.equal(isNight(new Date('2026-07-15T19:59:00Z'), night), false); // 21:59 Paris
  assert.equal(isNight(new Date('2026-07-15T20:00:00Z'), night), true); // 22:00 Paris
  assert.equal(isNight(new Date('2026-07-15T12:00:00Z'), { from: 7, to: 22 }), true); // 14:00 Paris
});
