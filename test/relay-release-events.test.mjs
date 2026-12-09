import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L } from '../scripts/lib/labels.mjs';

// Issue #735: the agent of the « GitHub Actions » engine writes with the workflow's token, which starts no workflow.
// What its label removal, its push or its PR used to trigger is replayed by the end of its run (release).
const config = { runner: 'github-actions', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 } };
const quiet = () => {};
const own = (ref) => ({ ref, sha: 's', repo: { full_name: 'phoibe/app' } });
function fakeGh({ issues = [], prs = [], files = {} } = {}) {
  const calls = [];
  const find = (n) => issues.find((i) => i.number === n) || prs.find((p) => p.number === n);
  return {
    calls,
    getIssue: async (n) => { const i = find(n); return i && { state: 'open', ...i, labels: (i.labels || []).map((name) => ({ name })) }; },
    getRepo: async () => ({ default_branch: 'main' }),
    getPr: async (n) => prs.find((p) => p.number === n),
    listPulls: async () => prs.filter((p) => p.state === 'open').map((p) => ({ ...p, labels: (p.labels || []).map((name) => ({ name })) })),
    listPrFiles: async (n) => files[n] || [],
    removeLabel: async (n, l) => { calls.push(['remove', n, l]); const i = find(n); if (i) i.labels = i.labels.filter((x) => x !== l); },
    dispatch: async (wf, ref, inputs) => calls.push(['dispatch', JSON.parse(inputs.payload)]),
    merge: async (n) => calls.push(['merge', n]),
    comment: async (n, b) => calls.push(['comment', n, b]),
  };
}
const release = (gh, payload) => createRelay({ gh, repo: 'phoibe/app', config, env: {}, log: quiet, sleep: async () => {} }).release(payload);
const dispatched = (gh) => gh.calls.filter((c) => c[0] === 'dispatch').map((c) => c[1]);

test('the card is replayed even when the agent took its lock off itself', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.specReview] }] });
  await release(gh, { issue: 7 });
  assert.deepEqual(dispatched(gh), [{ replay: 7 }]);
  assert.equal(gh.calls.filter((c) => c[0] === 'remove').length, 0);
});

test('a lock left on is taken off, then the card replayed', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building, L.running] }] });
  await release(gh, { issue: 7 });
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'remove').map((c) => [c[1], c[2]]), [[7, L.running]]);
  assert.deepEqual(dispatched(gh), [{ replay: 7 }]);
});

test('the PR a build left waiting for its checks gets them', async () => {
  const gh = fakeGh({
    issues: [{ number: 7, labels: [L.feature, L.building] }],
    prs: [{ number: 12, state: 'open', body: 'Closes #7', head: own('claude/issue-7-x'), base: { ref: 'main' }, labels: [L.checks], user: { login: 'phoibe' }, author_association: 'OWNER' }],
  });
  await release(gh, { issue: 7 });
  assert.deepEqual(dispatched(gh), [{ replay: 7 }, { checksFor: 12 }]);
});

test('the documents PR of the card is merged', async () => {
  const gh = fakeGh({
    issues: [{ number: 7, labels: [L.feature, L.specReview] }],
    prs: [{ number: 13, state: 'open', body: '', head: own('claude/docs-7'), base: { ref: 'main' }, labels: [], user: { login: 'github-actions[bot]' } }],
    files: { 13: [{ filename: 'GLOSSARY.md', status: 'added' }] },
  });
  await release(gh, { issue: 7 });
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'merge').map((c) => c[1]), [13]);
});

test("a fork's PR or an outsider's PR linked to the card is left alone", async () => {
  const gh = fakeGh({
    issues: [{ number: 7, labels: [L.feature, L.building] }],
    prs: [
      { number: 14, state: 'open', body: 'Closes #7', head: { ref: 'claude/docs-7', sha: 's', repo: { full_name: 'evil/app' } }, base: { ref: 'main' }, labels: [L.checks], user: { login: 'evil' }, author_association: 'NONE' },
      { number: 15, state: 'open', body: 'Closes #7', head: own('feature'), base: { ref: 'main' }, labels: [L.checks], user: { login: 'evil' }, author_association: 'CONTRIBUTOR' },
    ],
    files: { 14: [{ filename: 'GLOSSARY.md', status: 'added' }] },
  });
  await release(gh, { issue: 7 });
  assert.deepEqual(dispatched(gh), [{ replay: 7 }]);
  assert.equal(gh.calls.filter((c) => c[0] === 'merge').length, 0);
});

test('a PR the agent is still working on is not sent to its checks', async () => {
  const gh = fakeGh({
    issues: [{ number: 7, labels: [L.feature, L.building] }],
    prs: [{ number: 12, state: 'open', body: 'Closes #7', head: own('claude/issue-7-x'), base: { ref: 'main' }, labels: [L.checks, L.running], user: { login: 'phoibe' }, author_association: 'OWNER' }],
  });
  await release(gh, { issue: 7, pr: 12 });
  // The PR is the run's own: its lock is taken off and it is replayed like the card, never twice.
  assert.deepEqual(dispatched(gh), [{ replay: 7 }, { replay: 12 }]);
});

test('one dispatch failing once does not skip the others', async () => {
  const gh = fakeGh({
    issues: [{ number: 7, labels: [L.feature, L.building] }],
    prs: [{ number: 12, state: 'open', body: 'Closes #7', head: own('claude/issue-7-x'), base: { ref: 'main' }, labels: [L.checks], user: { login: 'phoibe' }, author_association: 'OWNER' }],
  });
  const send = gh.dispatch;
  let failed = false;
  gh.dispatch = async (...a) => { if (!failed) { failed = true; throw new Error('boom'); } return send(...a); };
  await release(gh, { issue: 7 });
  assert.deepEqual(dispatched(gh), [{ checksFor: 12 }]);
});
