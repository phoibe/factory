// yolivesound #115: a long routine build that still works must not be taken for dead and doubled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aliveAt, markAlive, markPhase, phaseOf, PHASE_OF_TASK, runOf, beatDue, heartbeat, beat, beatAndStamp, SESSION_MARKER, BEAT_MINUTES } from '../agent/scripts/alive.mjs';
import { SESSION_MARKER as RELAY_MARKER } from '../scripts/lib/labels.mjs';

const MIN = 60_000;
// GitHub as the beat sees it: the card's « Dernier lancement » comment, and every edit taken.
const okGh = (args) => (args.includes('PATCH') ? '{}' : JSON.stringify([{ id: 2, body: `${SESSION_MARKER}\nDernier lancement`, user: { login: 'github-actions[bot]' } }]));

test('the agent finds the same « Dernier lancement » comment as the relay', () => {
  assert.equal(SESSION_MARKER, RELAY_MARKER);
});

test('a sign of life is written once and replaced in place', () => {
  const first = markAlive('note', '2026-11-16T18:00:00.000Z');
  assert.equal(aliveAt(first), Date.parse('2026-11-16T18:00:00.000Z'));
  const second = markAlive(first, '2026-11-16T18:10:00.000Z');
  assert.equal(aliveAt(second), Date.parse('2026-11-16T18:10:00.000Z'));
  assert.equal(second.match(/factory-alive/g).length, 1);
  assert.ok(second.startsWith('note'));
  assert.equal(aliveAt('no note'), null);
  assert.equal(aliveAt('<!-- factory-alive garbage -->'), null);
});

test('the run comes from the journal', () => {
  const j = '{"kind":"skill","name":"x"}\n{"t":"t","kind":"run","stage":"build","issue":115,"pr":null,"repo":"phoibe/app"}\n';
  assert.deepEqual(runOf(j), { repo: 'phoibe/app', issue: 115, pr: null });
  assert.equal(runOf('{"kind":"run","stage":"build","issue":3}'), null, 'no repo: nothing to write to');
  assert.equal(runOf(''), null);
});

test('a beat is due every ten minutes', () => {
  assert.ok(beatDue(null, 0));
  assert.ok(!beatDue(0, (BEAT_MINUTES - 1) * MIN));
  assert.ok(beatDue(0, BEAT_MINUTES * MIN));
});

test('the hook beats at most every ten minutes, and only for a factory run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'alive-'));
  const journalFile = join(dir, 'j.jsonl');
  const session = `test-${process.pid}-${Date.now()}`;
  const launched = [];
  // The beat goes through: the detached process stamps its time.
  const launch = (run, iso, stamp) => { launched.push([run, iso]); beatAndStamp({ ...run, iso, stamp }, okGh); };
  assert.equal(heartbeat({ session, journalFile, now: 0, launch }), false, 'no journal: no run');
  writeFileSync(journalFile, '{"kind":"run","stage":"build","issue":7,"pr":null,"repo":"phoibe/app"}\n');
  const t0 = Date.parse('2026-11-16T18:00:00Z');
  assert.equal(heartbeat({ session, journalFile, now: t0, launch }), true);
  assert.equal(heartbeat({ session, journalFile, now: t0 + 5 * MIN, launch }), false);
  assert.equal(heartbeat({ session, journalFile, now: t0 + 10 * MIN, launch }), true);
  assert.deepEqual(launched.map(([r, iso]) => [r.issue, iso]), [[7, '2026-11-16T18:00:00.000Z'], [7, '2026-11-16T18:10:00.000Z']]);
});

// Review of #754: a beat that failed is made again about 2 minutes later, not 10 (the guard would take the silent agent
// for one that never started); one that went through waits ten minutes.
test('a beat that failed is made again 2 minutes later; one that went through waits ten minutes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'alive-'));
  const journalFile = join(dir, 'j.jsonl');
  writeFileSync(journalFile, '{"kind":"run","stage":"fix-checks","issue":7,"pr":9,"repo":"phoibe/app"}\n');
  const session = `test-fail-${process.pid}-${Date.now()}`;
  const t0 = Date.parse('2026-11-16T18:00:00Z');
  const down = () => { throw new Error('gh: 502'); };
  const results = [];
  const launch = (gh) => (run, iso, stamp) => results.push(beatAndStamp({ ...run, iso, stamp }, gh));
  assert.equal(heartbeat({ session, journalFile, now: t0, launch: launch(down) }), true);
  assert.deepEqual(results, [false], 'the beat failed');
  assert.equal(heartbeat({ session, journalFile, now: t0 + MIN, launch: launch(okGh) }), false, 'not at once');
  assert.equal(heartbeat({ session, journalFile, now: t0 + 2 * MIN, launch: launch(okGh) }), true, 'made again 2 minutes later');
  assert.deepEqual(results, [false, true]);
  assert.equal(heartbeat({ session, journalFile, now: t0 + 5 * MIN, launch: launch(okGh) }), false, 'then ten minutes from the one that went through');
  assert.equal(heartbeat({ session, journalFile, now: t0 + 12 * MIN, launch: launch(okGh) }), true);
});

test('the beat edits the « Dernier lancement » comment of the issue and of the PR, and survives a GitHub failure', () => {
  const calls = [];
  const comments = { 7: [{ id: 1, body: 'hello' }, { id: 2, body: `${SESSION_MARKER}\nDernier lancement`, user: { login: 'github-actions[bot]' } }], 9: [] };
  const gh = (args) => {
    calls.push(args);
    if (args[1].includes('/issues/9/')) throw new Error('boom');
    const m = /issues\/(\d+)\/comments\?/.exec(args[1]);
    return m ? JSON.stringify(comments[m[1]]) : '{}';
  };
  beat({ repo: 'phoibe/app', issue: 7, pr: 9, iso: '2026-11-16T18:00:00.000Z' }, gh);
  const patch = calls.find((a) => a.includes('PATCH'));
  assert.deepEqual(patch.slice(0, 4), ['api', '-X', 'PATCH', 'repos/phoibe/app/issues/comments/2']);
  assert.equal(aliveAt(patch[5]), Date.parse('2026-11-16T18:00:00.000Z'));
  assert.ok(patch[5].includes('Dernier lancement'));
  assert.equal(calls.filter((a) => a.includes('PATCH')).length, 1);
});

// Review #556 (D5): on a public project anyone can post the marker. Only the factory's comment gets the beat, as in
// the relay (scripts/relay/state.mjs signOfLife).
test("the beat edits the factory's comment, never a stranger's that carries the marker", () => {
  const stranger = { id: 3, body: `${SESSION_MARKER}\nx`, user: { login: 'someone' }, author_association: 'NONE' };
  const factory = { id: 4, body: `${SESSION_MARKER}\nDernier lancement`, user: { login: 'github-actions[bot]' }, author_association: 'NONE' };
  const patched = (list) => {
    const calls = [];
    beat({ repo: 'phoibe/app', issue: 7, iso: '2026-11-16T18:00:00.000Z' }, (args) => { calls.push(args); return args.includes('PATCH') ? '{}' : JSON.stringify(list); });
    return calls.filter((a) => a.includes('PATCH')).map((a) => a[3]);
  };
  assert.deepEqual(patched([stranger, factory]), ['repos/phoibe/app/issues/comments/4']);
  assert.deepEqual(patched([stranger]), []);
  assert.deepEqual(patched([{ ...stranger, user: { login: 'Phoibe' } }]), ['repos/phoibe/app/issues/comments/3'], 'the owner counts');
});

// Re-review of #754: no beat can go through when the card has no « Dernier lancement » comment (the « GitHub Actions »
// engine, the question chat, a session note that was not posted) or GitHub is down. The agent must not beat at every
// tool call then: a beat that finds no comment counts as done, and a failed one is made again about 2 minutes later.
for (const [what, gh, most] of [
  ['the card has no « Dernier lancement » comment', (a) => (a.includes('PATCH') ? '{}' : '[]'), 1],
  ['GitHub is down', () => { throw new Error('gh: 502'); }, 5],
]) {
  test(`no beat storm when ${what}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'alive-'));
    const journalFile = join(dir, 'j.jsonl');
    writeFileSync(journalFile, '{"kind":"run","stage":"build","issue":7,"pr":9,"repo":"phoibe/app"}\n');
    const session = `storm-${process.pid}-${Math.random().toString(36).slice(2)}`;
    let beats = 0;
    const launch = (run, iso, stamp) => { beats++; beatAndStamp({ ...run, iso, stamp }, gh); };
    const t0 = Date.parse('2026-11-16T18:00:00Z');
    // 60 tool calls in 10 minutes, one every 10 seconds.
    for (let i = 0; i < 60; i++) heartbeat({ session, journalFile, now: t0 + i * 10_000, launch });
    assert.ok(beats <= most, `${beats} beats in 10 minutes`);
  });
}

// Issue #770: the agent's phase in its build, derived from the sub-agents it launches (no instruction to follow).
const line = (o) => JSON.stringify(o);
const RUN = line({ t: '2026-12-10T10:00:00.000Z', kind: 'run', stage: 'build', issue: 7, pr: null, repo: 'phoibe/app' });
const agent = (t, task) => line({ t, kind: 'agent', model: null, role: 'code', task, label: 'x' });

test('phaseOf follows the sub-agents of a build', () => {
  const plan = [RUN, agent('2026-12-10T10:01:00.000Z', 'plan')];
  assert.deepEqual(phaseOf(plan.join('\n')), { phase: 'plan', at: '2026-12-10T10:01:00.000Z' });
  const build = [...plan, agent('2026-12-10T10:05:00.000Z', 'build'), agent('2026-12-10T10:09:00.000Z', 'build'), line({ t: '2026-12-10T10:10:00.000Z', kind: 'test', ok: true })];
  assert.deepEqual(phaseOf(build.join('\n')), { phase: 'ecriture', at: '2026-12-10T10:05:00.000Z' });
  const review = [...build, agent('2026-12-10T10:20:00.000Z', 'final-review')];
  assert.deepEqual(phaseOf(review.join('\n')), { phase: 'relecture', at: '2026-12-10T10:20:00.000Z' });
  const shots = [...review, line({ t: '2026-12-10T10:30:00.000Z', kind: 'shots' })];
  assert.deepEqual(phaseOf(shots.join('\n')), { phase: 'captures', at: '2026-12-10T10:30:00.000Z' });
  assert.equal(PHASE_OF_TASK['review-fix'], 'relecture');
  for (const gone of ['task-review', 'short-check']) assert.ok(!Object.hasOwn(PHASE_OF_TASK, gone), gone);
  // The fast lane is gone: its entry tells nothing.
  assert.equal(phaseOf([RUN, line({ t: '2026-12-10T10:02:00.000Z', kind: 'lane', lane: 'fast' })].join('\n')), null);
});

test('with no sub-agent, loading test-driven-development or systematic-debugging is the writing phase, writing-plans the plan phase', () => {
  const skill = (t, name) => line({ t, kind: 'skill', name });
  assert.deepEqual(phaseOf([RUN, skill('2026-12-10T10:01:00.000Z', 'superpowers:writing-plans')].join('\n')), { phase: 'plan', at: '2026-12-10T10:01:00.000Z' });
  assert.deepEqual(phaseOf([RUN, skill('2026-12-10T10:01:00.000Z', 'writing-plans'), skill('2026-12-10T10:04:00.000Z', 'test-driven-development')].join('\n')),
    { phase: 'ecriture', at: '2026-12-10T10:04:00.000Z' });
  const bug = line({ t: '2026-12-10T10:00:00.000Z', kind: 'run', stage: 'bugfix', issue: 7, pr: null, repo: 'phoibe/app' });
  assert.deepEqual(phaseOf([bug, skill('2026-12-10T10:02:00.000Z', 'systematic-debugging')].join('\n')), { phase: 'ecriture', at: '2026-12-10T10:02:00.000Z' });
  assert.equal(phaseOf([RUN, skill('2026-12-10T10:02:00.000Z', 'impeccable')].join('\n')), null);
});

test('phaseOf says nothing outside a build, nor from an earlier run', () => {
  const grilling = line({ t: '2026-12-10T09:00:00.000Z', kind: 'run', stage: 'grilling', issue: 7, pr: null, repo: 'phoibe/app' });
  assert.equal(phaseOf([grilling, agent('2026-12-10T09:01:00.000Z', 'plan')].join('\n')), null);
  assert.equal(phaseOf([RUN, agent('2026-12-10T10:01:00.000Z', 'plan'), grilling].join('\n')), null);
  assert.equal(phaseOf([RUN, agent('2026-12-10T10:01:00.000Z', 'unknown-kind')].join('\n')), null);
  assert.equal(phaseOf(''), null);
  assert.equal(phaseOf('not json\n{'), null);
});

test('a phase note is written once and replaced in place', () => {
  const first = markPhase('note', 'plan', '2026-12-10T10:01:00.000Z');
  assert.match(first, /<!-- factory-phase plan 2026-12-10T10:01:00.000Z -->/);
  const second = markPhase(first, 'relecture', '2026-12-10T10:20:00.000Z');
  assert.equal(second.match(/factory-phase/g).length, 1);
  assert.match(second, /<!-- factory-phase relecture 2026-12-10T10:20:00.000Z -->/);
  assert.ok(second.startsWith('note'));
});

test('a new phase launches a beat at once; the same phase waits for the usual ten minutes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'alive-'));
  const journalFile = join(dir, 'j.jsonl');
  const session = `phase-${process.pid}-${Math.random().toString(36).slice(2)}`;
  const launched = [];
  const launch = (run, iso, stamp) => { launched.push(run); beatAndStamp({ ...run, iso, stamp }, okGh); };
  const t0 = Date.parse('2026-12-10T10:00:00Z');
  writeFileSync(journalFile, [RUN, agent('2026-12-10T10:01:00.000Z', 'plan')].join('\n') + '\n');
  assert.equal(heartbeat({ session, journalFile, now: t0 + 2 * MIN, launch }), true);
  assert.equal(launched.at(-1).phase, 'plan');
  assert.equal(heartbeat({ session, journalFile, now: t0 + 3 * MIN, launch }), false, 'same phase, fresh beat');
  writeFileSync(journalFile, [RUN, agent('2026-12-10T10:01:00.000Z', 'plan'), agent('2026-12-10T10:03:30.000Z', 'build')].join('\n') + '\n');
  assert.equal(heartbeat({ session, journalFile, now: t0 + 4 * MIN, launch }), true, 'new phase');
  assert.deepEqual([launched.at(-1).phase, launched.at(-1).phaseAt], ['ecriture', '2026-12-10T10:03:30.000Z']);
  assert.equal(heartbeat({ session, journalFile, now: t0 + 5 * MIN, launch }), false);
});

test('the beat writes the sign of life and the phase in the same edit', () => {
  const calls = [];
  const gh = (args) => { calls.push(args); return okGh(args); };
  beat({ repo: 'phoibe/app', issue: 7, iso: '2026-12-10T10:05:00.000Z', phase: 'relecture', phaseAt: '2026-12-10T10:04:00.000Z' }, gh);
  const body = calls.find((a) => a.includes('PATCH'))[5];
  assert.equal(aliveAt(body), Date.parse('2026-12-10T10:05:00.000Z'));
  assert.match(body, /<!-- factory-phase relecture 2026-12-10T10:04:00.000Z -->/);
  // Without a phase, the edit is as before.
  calls.length = 0;
  beat({ repo: 'phoibe/app', issue: 7, iso: '2026-12-10T10:05:00.000Z' }, gh);
  assert.doesNotMatch(calls.find((a) => a.includes('PATCH'))[5], /factory-phase/);
});

// A phase that cannot be told (GitHub down, no « Dernier lancement » comment) does not make a beat at every tool call.
for (const [what, gh, most] of [
  ['the card has no « Dernier lancement » comment', (a) => (a.includes('PATCH') ? '{}' : '[]'), 1],
  ['GitHub is down', () => { throw new Error('gh: 502'); }, 5],
]) {
  test(`no beat storm for a phase when ${what}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'alive-'));
    const journalFile = join(dir, 'j.jsonl');
    writeFileSync(journalFile, [RUN, agent('2026-12-10T10:01:00.000Z', 'build')].join('\n') + '\n');
    const session = `pstorm-${process.pid}-${Math.random().toString(36).slice(2)}`;
    let beats = 0;
    const launch = (run, iso, stamp) => { beats++; beatAndStamp({ ...run, iso, stamp }, gh); };
    const t0 = Date.parse('2026-12-10T10:02:00Z');
    for (let i = 0; i < 60; i++) heartbeat({ session, journalFile, now: t0 + i * 10_000, launch });
    assert.ok(beats <= most, `${beats} beats in 10 minutes`);
  });
}
