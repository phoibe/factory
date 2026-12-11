// Issue #740: a checks pass that waited 6 hours for the dev server (another pass held it) gives up and says so
// (`transient: 'machine'`). Waiting is never a red check: no attempt counted, no agent, no message, no block; the
// relay starts the checks again shortly, and never on top of a pass still waiting or running.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { readOutage, writeOutage } from '../scripts/lib/outage.mjs';

const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', FACTORY_ROUTINE_TOKEN: 'tok' };
const quiet = () => {};
const fetchOk = (sink) => async (url, init) => { sink.push({ url, init }); return { ok: true, json: async () => ({ claude_code_session_url: 'https://claude.ai/code/s' }) }; };
const tick = { kind: 'tick', event: 'schedule', labels: [], fromOwner: false };
const T = Date.parse('2026-11-06T10:00:00Z');
const HOUR = 3_600_000;

// A small fake GitHub: issue #1 and its PR #10 waiting for its checks; every write is recorded in `calls`.
function world(marker = null) {
  const state = {
    issues: [{ number: 1, labels: [L.feature, L.building] }, { number: 10, labels: [L.checks], pull_request: {} }],
    prs: [{ number: 10, body: writeOutage('Closes #1', marker), head: { sha: 'abc', ref: 'claude/issue-1-x' }, base: { ref: 'main' }, labels: [L.checks], state: 'open' }],
  };
  const calls = [];
  const find = (n) => state.prs.find((p) => p.number === n) || state.issues.find((i) => i.number === n);
  const labelsOf = (n) => (n === 10 ? state.prs[0].labels : find(n)?.labels || []);
  const setLabels = (n, ls) => { if (n === 10) { state.prs[0].labels = ls; state.issues[1].labels = ls; } else if (find(n)) find(n).labels = ls; };
  const gh = {
    calls,
    getIssue: async (n) => { const i = find(n); return i && { state: 'open', ...i, labels: labelsOf(n).map((name) => ({ name })) }; },
    updateIssue: async (n, fields) => { calls.push(['update', n]); Object.assign(find(n), fields); },
    getRepo: async () => ({ default_branch: 'main' }),
    dispatch: async (wf, ref, inputs) => calls.push(['dispatch', wf, ref, inputs]),
    getPr: async (n) => state.prs.find((p) => p.number === n),
    listPulls: async () => state.prs.filter((p) => p.state !== 'closed'),
    listClosedPulls: async () => [],
    listIssues: async ({ labels }) => state.issues.filter((i) => labelsOf(i.number).includes(labels)).map((i) => ({ ...i, labels: labelsOf(i.number).map((name) => ({ name })) })),
    listOpenIssues: async () => state.issues.map((i) => ({ ...i, state: 'open', labels: labelsOf(i.number).map((name) => ({ name })) })),
    listComments: async () => [],
    listEvents: async () => [],
    comment: async (n, body) => calls.push(['comment', n, body]),
    addLabels: async (n, ls) => { calls.push(['add', n, ...ls]); setLabels(n, [...new Set([...labelsOf(n), ...ls])]); },
    removeLabel: async (n, l) => { calls.push(['remove', n, l]); setLabels(n, labelsOf(n).filter((x) => x !== l)); },
    merge: async (n) => calls.push(['merge', n]),
    closeIssue: async (n) => calls.push(['close', n]),
    deployments: async () => [{ id: 1 }],
    recentDeployments: async () => [{ id: 1, environment: 'Preview' }],
    deploymentStatuses: async () => [{ state: 'success', environment_url: 'https://preview.example' }],
  };
  return { state, gh, pr: state.prs[0] };
}

// Nothing the owner or the fix agent would see: no comment, no label moved, no agent launched.
function assertQuiet({ gh, pr, sent }) {
  assert.equal(sent.length, 0, 'no agent launched');
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'comment'), [], 'nothing written on the PR nor the issue');
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'add' || c[0] === 'remove'), [], 'no label changed');
  assert.ok(pr.labels.includes(L.checks));
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c.includes(L.blocked)));
}

test('a pass that gave up waiting for the machine is relaunched: no red, no attempt, no agent', async () => {
  const w = world();
  const sent = [];
  const relay = createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.report({ result: 'failure', transient: 'machine', pr: 10, sha: 'abc', now: T });
  assertQuiet({ ...w, sent });
  assert.ok(relay.outputs.retryInMs > 0, 'the report job starts it again shortly');
  assert.equal(readOutage(w.pr.body).sha, 'abc');
});

test('ten give-ups in a row over days never block the card nor tell of an outage', async () => {
  const w = world();
  const sent = [];
  for (let i = 0; i < 10; i++) {
    const relay = createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
    await relay.report({ result: 'failure', transient: 'machine', pr: 10, sha: 'abc', now: T + i * 6 * HOUR });
    assertQuiet({ ...w, sent });
    assert.ok(relay.outputs.retryInMs > 0, `give-up ${i + 1} is started again`);
    const st = readOutage(w.pr.body);
    assert.equal(st.sha, 'abc');
    assert.ok(!st.blocked, `give-up ${i + 1} does not block`);
  }
});

test('a wait cancelled before the pass started reports nothing', async () => {
  const w = world();
  const sent = [];
  const relay = createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.report({ result: 'cancelled', pr: 10, sha: 'abc', started: null, now: T + 7 * HOUR });
  assertQuiet({ ...w, sent });
  assert.deepEqual(w.gh.calls.filter((c) => c[0] === 'update'), [], 'nothing written');
  assert.equal(readOutage(w.pr.body), null);
});

test('a retry is not started on top of checks still waiting or running', async () => {
  const checksFor = (gh) => gh.calls.filter((c) => c[0] === 'dispatch' && JSON.parse(c[3].payload).checksFor === 10).length;
  const due = { sha: 'abc', since: T, tries: 1, next: T + 82 * 60_000, machine: true };
  const waiting = world(due);
  waiting.gh.checkRuns = async () => [{ name: 'relay / checks', status: 'in_progress', started_at: '2026-11-06T10:03:00Z' }];
  await createRelay({ gh: waiting.gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => T + 2 * HOUR, log: quiet, sleep: async () => {} }).handle(tick);
  assert.equal(checksFor(waiting.gh), 0, 'the pass waiting for the machine is left alone');

  const done = world(due);
  done.gh.checkRuns = async () => [{ name: 'relay / checks', status: 'completed', conclusion: 'cancelled', started_at: '2026-11-06T10:03:00Z', completed_at: '2026-11-06T11:00:00Z' }];
  await createRelay({ gh: done.gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => T + 2 * HOUR, log: quiet, sleep: async () => {} }).handle(tick);
  assert.equal(checksFor(done.gh), 1, 'once no checks run any more, the retry starts');
});

test('a give-up read with a time limit stays a time limit', async () => {
  const w = world();
  const sent = [];
  const relay = createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.report({ result: 'failure', transient: 'machine', timedOut: true, pr: 10, sha: 'abc', now: T });
  assert.equal(relay.outputs.retryInMs, undefined, 'not taken for a wait');
  assert.equal(readOutage(w.pr.body), null);
  assert.ok(sent.length > 0 || w.gh.calls.some((c) => c[0] === 'comment'), 'the time-limit path ran (fix agent or message)');
});

// A retry after an outage is a dispatched run on the default branch: its check runs hang on main's commit, never on
// the PR's. The pass it started is found through the runs in progress and their checks job's « Machine turn » step.
test('a retried pass waiting for the machine is found through the runs in progress, not the PR commit', async () => {
  const checksFor = (gh) => gh.calls.filter((c) => c[0] === 'dispatch' && JSON.parse(c[3].payload).checksFor === 10).length;
  const due = { sha: 'abc', since: T, tries: 1, next: T + 82 * 60_000, machine: true };
  const jobsOf = (pr, status) => [{ name: 'relay / decide', status: 'completed', steps: [] }, { name: 'relay / checks', status, steps: [{ name: 'Set up job', status: 'completed' }, { name: `Machine turn (PR #${pr})`, status: status === 'completed' ? 'completed' : 'in_progress' }] }];
  const tickWith = async (runs) => {
    const w = world(due);
    w.gh.checkRuns = async () => []; // nothing on the PR's commit
    w.gh.activeRuns = async () => runs.map((r) => ({ id: r.id }));
    w.gh.runJobs = async (id) => runs.find((r) => r.id === id)?.jobs || [];
    await createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => T + 2 * HOUR, log: quiet, sleep: async () => {} }).handle(tick);
    return checksFor(w.gh);
  };
  assert.equal(await tickWith([{ id: 7, jobs: jobsOf(10, 'in_progress') }]), 0, 'the waiting pass is left alone');
  assert.equal(await tickWith([{ id: 7, jobs: jobsOf(101, 'in_progress') }, { id: 8, jobs: jobsOf(1, 'in_progress') }]), 1, 'another PR\'s pass does not hold this one');
  assert.equal(await tickWith([{ id: 7, jobs: jobsOf(10, 'completed') }]), 1, 'a finished pass does not hold it');
  assert.equal(await tickWith([]), 1, 'no run in progress: the retry starts');
});

test('runs that cannot be read never hold a retry forever', async () => {
  const w = world({ sha: 'abc', since: T, tries: 1, next: T + 82 * 60_000, machine: true });
  w.gh.checkRuns = async () => [];
  w.gh.activeRuns = async () => { throw new Error('GET runs -> 403'); };
  await createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => T + 2 * HOUR, log: quiet, sleep: async () => {} }).handle(tick);
  assert.equal(w.gh.calls.filter((c) => c[0] === 'dispatch' && JSON.parse(c[3].payload).checksFor === 10).length, 1);
});

// The first give-up whose report job died: the tick makes the report again. The checks job never got its turn on the
// machine, so no pass ran: it is a wait, never a red.
const lostRuns = (started) => async () => [
  { id: 31, name: 'relay / checks', status: 'completed', conclusion: 'failure', started_at: started, completed_at: '2026-11-06T10:00:00Z' },
  { id: 32, name: 'relay / report', status: 'completed', conclusion: 'failure', started_at: '2026-11-06T10:01:00Z' },
];
test('a lost report of a pass that never got the machine is made again as a wait, not a red', async () => {
  const w = world();
  const sent = [];
  w.gh.checkRuns = lostRuns('2026-11-06T04:00:00Z');
  w.gh.getJob = async (id) => (id === 31 ? { id, steps: [{ name: 'Machine turn (PR #10)', conclusion: 'failure' }, { name: 'Run the checks', conclusion: 'skipped' }] } : null);
  await createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), now: () => T + 15 * 60_000, log: quiet, sleep: async () => {} }).handle(tick);
  assertQuiet({ ...w, sent });
  assert.equal(readOutage(w.pr.body)?.sha, 'abc', 'a retry is planned');
  assert.ok(!readOutage(w.pr.body).blocked);
});

test('a lost report of a pass that got the machine and went red stays red', async () => {
  const w = world();
  w.gh.checkRuns = lostRuns('2026-11-06T09:00:00Z');
  w.gh.getJob = async (id) => ({ id, steps: [{ name: 'Machine turn (PR #10)', conclusion: 'success' }, { name: 'Run the checks', conclusion: 'failure' }] });
  await createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => T + 15 * 60_000, log: quiet, sleep: async () => {} }).handle(tick);
  assert.equal(readOutage(w.pr.body), null, 'not taken for a wait');
});

// The give-up's note says « started again soon », not « GitHub is down »: a first ordinary outage after it starts its own
// schedule (silent retry, nothing said, never blocked at once), however long the relaunched pass waited for the machine.
test('a wait for the machine after a give-up is not counted as 3 hours of outage', async () => {
  const w = world();
  const sent = [];
  await createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'failure', transient: 'machine', pr: 10, sha: 'abc', now: T });
  const later = T + 3 * HOUR + 10 * 60_000;
  const relay = createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.report({ result: 'failure', transient: true, pr: 10, sha: 'abc', now: later });
  assertQuiet({ ...w, sent });
  assert.ok(relay.outputs.retryInMs > 0, 'retried shortly, as a first outage');
  const st = readOutage(w.pr.body);
  assert.equal(st.since, later, 'a fresh outage schedule');
  assert.ok(!st.blocked && !st.machine);
});

// An ordinary outage, then its retry waits more than 3 hours for the machine and meets a second outage: the wait is not
// outage time, so the card is not blocked at once.
test('the time a retried pass waited for the machine is not counted in the 3 hours of outage', async () => {
  const w = world();
  const sent = [];
  await createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'failure', transient: true, pr: 10, sha: 'abc', now: T });
  const queued = T + 5 * 60_000;
  const started = queued + 3 * HOUR + 10 * 60_000;
  await createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet })
    .report({ result: 'failure', transient: true, pr: 10, sha: 'abc', queued: queued / 1000, started: started / 1000, now: started + 5 * 60_000 });
  assertQuiet({ ...w, sent });
  assert.ok(!readOutage(w.pr.body).blocked);
  // The outage itself still ends in a block after 3 hours of real outage.
  await createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet })
    .report({ result: 'failure', transient: true, pr: 10, sha: 'abc', now: started + 3 * HOUR });
  assert.ok(readOutage(w.pr.body).blocked, 'a real 3-hour outage still blocks');
});

// A lost red report on a commit whose note is only a give-up: no outage was ever seen, the red is a red.
test('a lost red report after a give-up is not taken for an outage', async () => {
  const w = world({ sha: 'abc', since: T, tries: 1, next: T + 82 * 60_000, machine: true });
  const sent = [];
  w.gh.checkRuns = lostRuns('2026-11-06T09:00:00Z');
  w.gh.getJob = async (id) => ({ id, steps: [{ name: 'Machine turn (PR #10)', conclusion: 'success' }, { name: 'Run the checks', conclusion: 'failure' }] });
  await createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), now: () => T + 15 * 60_000, log: quiet, sleep: async () => {} }).handle(tick);
  assert.equal(readOutage(w.pr.body), null, 'not followed as an outage');
  assert.ok(sent.length > 0 || w.gh.calls.some((c) => c[0] === 'comment'), 'the red path ran (fix agent or message)');
});
