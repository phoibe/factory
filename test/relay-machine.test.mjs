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

test('a wait cancelled before the pass started reports nothing', async () => {
  const w = world();
  const sent = [];
  const relay = createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.report({ result: 'cancelled', pr: 10, sha: 'abc', started: null, now: T + 7 * HOUR });
  assertQuiet({ ...w, sent });
  assert.deepEqual(w.gh.calls.filter((c) => c[0] === 'update'), [], 'nothing written');
  assert.equal(readOutage(w.pr.body), null);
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

