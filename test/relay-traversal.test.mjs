// Issue #801: after the merge of a delivered request, the relay records its traversal in the factory state `traversal`
// (read by the board). Best effort: a failed read never touches the merge nor what follows it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L } from '../scripts/lib/labels.mjs';

const REPO = 'phoibe/app';
const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: false }, review: { maxLoops: 3 }, checks: { preview: false }, production: 'auto' };
const T = (min) => new Date(Date.UTC(2026, 0, 1, 10, 0) + min * 60_000).toISOString();
const ev = (event, name, at) => ({ event, label: { name }, created_at: at });

function world({ state = null, issueLabels = [L.feature, L.building], closed = [], events = {} } = {}) {
  const refs = state ? { traversal: state } : {};
  const issues = { 1: { number: 1, labels: issueLabels.map((name) => ({ name })) } };
  for (const p of closed) issues[p.issue] = { number: p.issue, labels: (p.labels || [L.feature]).map((name) => ({ name })) };
  const calls = [];
  const pr = { number: 10, state: 'open', body: 'Closes #1', head: { sha: 'abc', ref: 'claude/issue-1-x', repo: { full_name: REPO } }, base: { ref: 'main' }, labels: [] };
  const gh = {
    calls, refs,
    getPr: async (n) => (n === 10 ? { ...pr, merged_at: calls.some((c) => c[0] === 'merge') ? T(60) : null } : null),
    getIssue: async (n) => issues[n] || null,
    getRepo: async () => ({ default_branch: 'main' }),
    merge: async (n) => calls.push(['merge', n]),
    removeLabel: async () => {}, addLabels: async () => {},
    comment: async (n, b) => calls.push(['comment', n, b]),
    closeIssue: async (n) => calls.push(['close', n]),
    listComments: async () => [], listIssues: async () => [], listPulls: async () => [], listPrFiles: async () => [],
    listAwaiting: async () => [],
    getContent: async () => null,
    listEvents: async (n) => events[n] ?? [],
    listClosedPullsPage: async () => closed.map((p) => ({ number: p.number, merged_at: p.mergedAt, body: `Closes #${p.issue}`, head: { ref: `claude/issue-${p.issue}-x`, repo: { full_name: REPO } } })),
    getState: async (name) => refs[name] ?? null,
    setState: async (name, value) => { calls.push(['setState', name, value]); refs[name] = value; },
    dispatch: async () => {},
  };
  return gh;
}

async function mergeNow(gh) {
  // Green checks with the recette switched off: the PR is merged at once.
  const relay = createRelay({ gh, repo: REPO, config, env: {}, log: () => {}, now: () => Date.parse(T(60)), sleep: async () => {} });
  await relay.report({ result: 'success', pr: 10, sha: 'abc' });
}

test('a delivered request\'s traversal is added to the state after its merge', async () => {
  const gh = world({ state: { entries: [{ issue: 7, mergedAt: T(-100), minutes: 20 }] },
    events: { 1: [ev('labeled', L.building, T(0))], 10: [ev('labeled', L.acceptance, T(30)), ev('unlabeled', L.acceptance, T(45))] } });
  await mergeNow(gh);
  assert.ok(gh.calls.some((c) => c[0] === 'merge'));
  assert.deepEqual(gh.refs.traversal.entries.map((e) => [e.issue, e.minutes]), [[7, 20], [1, 45]]);
});

test('without a state yet, the latest delivered requests are read once from the merged PRs', async () => {
  const closed = [{ number: 20, issue: 2, mergedAt: T(-60) }, { number: 30, issue: 3, mergedAt: T(-30), labels: [L.audit, L.feature] }];
  const gh = world({ closed, events: { 1: [ev('labeled', L.building, T(0))], 2: [ev('labeled', L.building, T(-90))] } });
  await mergeNow(gh);
  assert.deepEqual(gh.refs.traversal.entries.map((e) => [e.issue, e.minutes]), [[2, 30], [1, 60]]);
});

test('a review générale, a hunt or a stack sheet is no delivery: nothing recorded', async () => {
  const gh = world({ issueLabels: [L.audit, L.building], state: { entries: [] }, events: { 1: [ev('labeled', L.building, T(0))] } });
  await mergeNow(gh);
  assert.ok(!gh.calls.some((c) => c[0] === 'setState' && c[1] === 'traversal'));
});

test('a failed read leaves the merge and its messages as they were', async () => {
  const gh = world({ state: { entries: [] } });
  gh.listEvents = async () => { throw new Error('502 Bad Gateway'); };
  await mergeNow(gh);
  assert.ok(gh.calls.some((c) => c[0] === 'merge'));
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 1));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && /fusionné/.test(c[2])));
});

// Issue #903: each entry keeps its four stages; an entry recorded before keeps its traversal and gets its stages from
// its history when its PR is among the latest merged ones.
test('the stages of a delivered request are recorded with its traversal', async () => {
  const gh = world({ state: { entries: [] }, events: { 1: [ev('labeled', L.queued, T(-5)), ev('unlabeled', L.queued, T(0)), ev('labeled', L.building, T(0))],
    10: [ev('labeled', L.checks, T(40)), ev('unlabeled', L.checks, T(50))] } });
  await mergeNow(gh);
  assert.deepEqual(gh.refs.traversal.entries.map((e) => [e.issue, e.minutes, e.stages]), [[1, 65, { queue: 5, build: 40, checks: 10, merge: 10 }]]);
});

test('an entry recorded before the stages gets them from its history, or keeps its traversal alone', async () => {
  const closed = [{ number: 20, issue: 2, mergedAt: T(-60) }];
  const gh = world({ closed, state: { entries: [{ issue: 2, mergedAt: T(-60), minutes: 30 }, { issue: 3, mergedAt: T(-50), minutes: 25 }] },
    events: { 1: [ev('labeled', L.building, T(0))], 2: [ev('labeled', L.queued, T(-100)), ev('labeled', L.building, T(-90))] } });
  await mergeNow(gh);
  const byIssue = Object.fromEntries(gh.refs.traversal.entries.map((e) => [e.issue, e]));
  assert.deepEqual([byIssue[2].minutes, byIssue[2].stages], [40, { queue: 40, build: 0, checks: 0, merge: 0 }]);
  assert.deepEqual([byIssue[3].minutes, byIssue[3].stages], [25, undefined]);
  assert.ok(byIssue[1].stages);
});
