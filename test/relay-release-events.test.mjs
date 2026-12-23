import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay, eventFromPayload } from '../scripts/relay.mjs';
import { decide } from '../scripts/lib/decide.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { markGitHubDown } from '../scripts/lib/ratelimit.mjs';

// Issue #735: the agent of the « GitHub Actions » engine writes with the workflow's token, which starts no workflow.
// What its label removal, its push or its PR used to trigger is replayed by the end of its run (release). `heads` is
// what the decision saw of the card's PRs when it started the agent (their head commit, and whether they waited for
// their checks): a PR whose head moved during the run gets what a push would have started.
const config = { runner: 'github-actions', maxParallel: 2, stages: { grilling: true, acceptance: true, checks: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
const quiet = () => {};
const own = (ref, sha = 's') => ({ ref, sha, repo: { full_name: 'phoibe/app' } });
const ownerPr = (number, { sha = 's', labels = [], issue = 7, ref = `claude/issue-${issue}-x` } = {}) => ({
  number, state: 'open', body: `Closes #${issue}`, head: own(ref, sha), base: { ref: 'main' }, labels, user: { login: 'phoibe' }, author_association: 'OWNER',
});
function fakeGh({ issues = [], prs = [], files = {} } = {}) {
  const calls = [];
  const find = (n) => issues.find((i) => i.number === n) || prs.find((p) => p.number === n);
  return {
    calls, issues, prs,
    getIssue: async (n) => { const i = find(n); return i && { state: 'open', ...i, labels: (i.labels || []).map((name) => ({ name })), ...(prs.includes(i) ? { pull_request: {} } : {}) }; },
    getRepo: async () => ({ default_branch: 'main' }),
    getPr: async (n) => prs.find((p) => p.number === n),
    listPulls: async () => prs.filter((p) => p.state === 'open').map((p) => ({ ...p, labels: (p.labels || []).map((name) => ({ name })) })),
    listPrFiles: async (n) => files[n] || [],
    removeLabel: async (n, l) => { calls.push(['remove', n, l]); const i = find(n); if (i) i.labels = i.labels.filter((x) => x !== l); },
    addLabels: async (n, ls) => { calls.push(['add', n, ls]); const i = find(n); if (i) i.labels = [...new Set([...(i.labels || []), ...ls])]; },
    dispatch: async (wf, ref, inputs) => calls.push(['dispatch', JSON.parse(inputs.payload)]),
    merge: async (n) => calls.push(['merge', n]),
    comment: async (n, b) => calls.push(['comment', n, b]),
  };
}
const release = (gh, payload, opts) => createRelay({ gh, repo: 'phoibe/app', config, env: {}, log: quiet, sleep: async () => {} }).release(payload, opts);
const dispatched = (gh) => gh.calls.filter((c) => c[0] === 'dispatch').map((c) => c[1]);
// What the relay decides on each dispatch, with the labels the item carries now (as handle reads them live).
function decisions(gh) {
  return dispatched(gh).map((payload) => {
    let ev = eventFromPayload('workflow_dispatch', { inputs: { payload: JSON.stringify(payload) }, repository: { owner: { login: 'phoibe' } } });
    const pr = gh.prs.find((p) => p.number === ev.number);
    const item = pr || gh.issues.find((i) => i.number === ev.number);
    if (ev.kind === 'replay') ev = { ...ev, kind: pr ? 'pr' : 'issue' };
    ev = { ...ev, labels: [...(item?.labels || [])], ...(pr ? { open: true, headRef: pr.head.ref } : {}) };
    return { n: ev.number, action: decide(ev, config, { inFlight: 0, lockFresh: false }) };
  });
}
const checksStarted = (gh) => [...new Set(decisions(gh).filter((d) => d.action.type === 'checks').map((d) => d.n))];

test('the card is replayed even when the agent took its lock off itself', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.specReview] }] });
  await release(gh, { issue: 7 }, { heads: {} });
  assert.deepEqual(dispatched(gh), [{ replay: 7 }]);
  assert.equal(gh.calls.filter((c) => c[0] === 'remove').length, 0);
});

test('a lock left on is taken off, then the card replayed', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building, L.running] }] });
  await release(gh, { issue: 7 }, { heads: {} });
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'remove').map((c) => [c[1], c[2]]), [[7, L.running]]);
  assert.deepEqual(dispatched(gh), [{ replay: 7 }]);
});

test('the PR a build opened and left waiting for its checks gets them', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }], prs: [ownerPr(12, { labels: [L.checks] })] });
  await release(gh, { issue: 7 }, { heads: {} });
  assert.deepEqual(checksStarted(gh), [12]);
});

test('a build that left its lock on the PR it opened: the lock is taken off and the PR gets its checks', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }], prs: [ownerPr(12, { labels: [L.checks, L.running] })] });
  await release(gh, { issue: 7 }, { heads: {} });
  assert.ok(!gh.prs[0].labels.includes(L.running));
  assert.deepEqual(checksStarted(gh), [12]);
});

test('a fix pushed on the run\'s own PR gets its checks (fix-checks)', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.bug, L.building] }], prs: [ownerPr(12, { sha: 'fix', labels: [L.fixing, L.checks] })] });
  await release(gh, { issue: 7, pr: 12 }, { heads: { 12: { sha: 'red', checks: false } } });
  assert.deepEqual(checksStarted(gh), [12]);
});

test('a fix pushed during the recette is checked again and leaves the recette (acceptance-fix)', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }], prs: [ownerPr(12, { sha: 'fix', labels: [L.acceptance] })] });
  await release(gh, { issue: 7, pr: 12 }, { heads: { 12: { sha: 'ok', checks: false } } });
  assert.deepEqual(checksStarted(gh), [12]);
  const checks = decisions(gh).find((d) => d.action.type === 'checks');
  assert.ok(checks.action.remove.includes(L.acceptance));
});

test('a run that only answered on a PR in recette starts no checks', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }], prs: [ownerPr(12, { sha: 'same', labels: [L.acceptance] })] });
  await release(gh, { issue: 7, pr: 12 }, { heads: { 12: { sha: 'same', checks: false } } });
  assert.deepEqual(checksStarted(gh), []);
});

test('a PR of the card already waiting for its checks before the run, untouched, is not sent to them again', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }], prs: [ownerPr(12, { sha: 'same', labels: [L.checks] })] });
  await release(gh, { issue: 7 }, { heads: { 12: { sha: 'same', checks: true } } });
  assert.deepEqual(checksStarted(gh), []);
});

test('a push on another PR of the card, during a run on the issue, gets its checks', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }], prs: [ownerPr(12, { sha: 'new', labels: [L.acceptance] })] });
  await release(gh, { issue: 7 }, { heads: { 12: { sha: 'old', checks: false } } });
  assert.deepEqual(checksStarted(gh), [12]);
});

test('the documents PR of the card is sent to its checks, merged once they are green (issue #907)', async () => {
  const gh = fakeGh({
    issues: [{ number: 7, labels: [L.feature, L.specReview] }],
    prs: [{ number: 13, state: 'open', body: '', head: own('claude/docs-7'), base: { ref: 'main' }, labels: [], user: { login: 'github-actions[bot]' } }],
    files: { 13: [{ filename: 'GLOSSARY.md', status: 'added' }] },
  });
  await release(gh, { issue: 7 }, { heads: {} });
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'merge').map((c) => c[1]), []);
  assert.deepEqual(checksStarted(gh), [13]);
});

test('the stack sheet PR, whose checks the documents save asks for, is not sent to them a second time', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.stack] }], prs: [{ ...ownerPr(14, { ref: 'claude/issue-7-stack', labels: [L.checks] }), user: { login: 'github-actions[bot]' } }] });
  await release(gh, { issue: 7 }, { heads: {} });
  assert.deepEqual(checksStarted(gh), []);
});

test("a fork's PR or an outsider's PR linked to the card is left alone", async () => {
  const gh = fakeGh({
    issues: [{ number: 7, labels: [L.feature, L.building] }],
    prs: [
      { number: 14, state: 'open', body: 'Closes #7', head: { ref: 'claude/docs-7', sha: 's', repo: { full_name: 'evil/app' } }, base: { ref: 'main' }, labels: [L.checks], user: { login: 'evil' }, author_association: 'NONE' },
      { number: 15, state: 'open', body: 'Closes #7', head: own('feature'), base: { ref: 'main' }, labels: [L.checks, L.running], user: { login: 'evil' }, author_association: 'CONTRIBUTOR' },
    ],
    files: { 14: [{ filename: 'GLOSSARY.md', status: 'added' }] },
  });
  await release(gh, { issue: 7 }, { heads: {} });
  assert.deepEqual(dispatched(gh), [{ replay: 7 }]);
  assert.equal(gh.calls.filter((c) => c[0] === 'merge').length, 0);
  assert.ok(gh.prs[1].labels.includes(L.running));
});

test('another PR of the card that was there before the run keeps a lock it did not get from this run', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }], prs: [ownerPr(12, { labels: [L.checks, L.running] })] });
  await release(gh, { issue: 7 }, { heads: { 12: { sha: 's', checks: true } } });
  assert.ok(gh.prs[0].labels.includes(L.running));
  assert.deepEqual(checksStarted(gh), []);
});

// A failed agent job: its locks are freed and its cards replayed. A PR it never touched is never sent to its checks
// (nor is one when the decision could not say what the card had), and a documents PR is left to the documents save.
// What it did push gets what that push would have started on the owner's account: else nothing ever checks it.
test('a failed agent run starts nothing on a PR it did not touch, and merges nothing', async () => {
  const docs = { number: 13, state: 'open', body: '', head: own('claude/docs-7'), base: { ref: 'main' }, labels: [], user: { login: 'github-actions[bot]' } };
  for (const heads of [{ 12: { sha: 's', checks: true } }, null]) {
    const gh = fakeGh({
      issues: [{ number: 7, labels: [L.feature, L.building, L.running] }],
      prs: [ownerPr(12, { labels: [L.checks, L.running] }), { ...docs }],
      files: { 13: [{ filename: 'GLOSSARY.md', status: 'added' }] },
    });
    await release(gh, { issue: 7, pr: 12 }, { heads, agentFailed: true });
    assert.deepEqual(gh.calls.filter((c) => c[0] === 'remove').map((c) => c[1]).sort((a, b) => a - b), [7, 12]);
    assert.deepEqual(checksStarted(gh), [], JSON.stringify(heads));
    assert.equal(gh.calls.filter((c) => c[0] === 'merge').length, 0);
  }
});

test('a failed agent run that pushed on its PR gets that commit checked', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building, L.running] }], prs: [ownerPr(12, { sha: 'new', labels: [L.checks, L.running] })] });
  await release(gh, { issue: 7, pr: 12 }, { heads: { 12: { sha: 'old', checks: false } }, agentFailed: true });
  assert.deepEqual(checksStarted(gh), [12]);
});

test('GitHub failing to say the default branch never leaves the lock on', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building, L.running] }] });
  gh.getRepo = async () => { throw markGitHubDown(Object.assign(new Error('GET /repos -> 502'), { status: 502 })); };
  await release(gh, { issue: 7 }, { heads: {} }).catch(() => {});
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'remove').map((c) => [c[1], c[2]]), [[7, L.running]]);
});

test('one dispatch failing once does not skip the others', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }], prs: [ownerPr(12, { labels: [L.checks] })] });
  const send = gh.dispatch;
  let failed = false;
  gh.dispatch = async (...a) => { if (!failed) { failed = true; throw new Error('boom'); } return send(...a); };
  await release(gh, { issue: 7 }, { heads: {} });
  // Two were due (the PR's checks, the card's replay): the one after the failed one still went.
  assert.equal(dispatched(gh).length, 1);
});
