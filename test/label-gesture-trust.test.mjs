// Issue #817: on an organisation's project, a person who can only triage can add and remove labels. A label gesture
// moves, starts, closes or picks a card only when it comes from the owner, a factory bot or someone who can write;
// a label that unlocks a later step (auto-go, close, kept) counts only when the last one who added it is trusted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay, strangerMessage, eventFromPayload } from '../scripts/relay.mjs';
import { withSenderTrust } from '../scripts/relay/events.mjs';
import { decide } from '../scripts/lib/decide.mjs';
import { labelSetByTrusted, trustedActor } from '../scripts/lib/trust.mjs';
import { L, AGENT_MARKER } from '../scripts/lib/labels.mjs';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const quiet = () => {};
const config = { runner: 'claude-cloud', maxParallel: 2, maxQuestions: 2, autoPick: true, stages: { acceptance: true, checks: true, grilling: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
const env = { FACTORY_ROUTINE_URL: 'https://routine.example/fire', FACTORY_ROUTINE_TOKEN: 't' };
const OWNER = 'acme';
const TRIAGER = 'sorter';
const WRITER = 'dev';
const isWriter = async (login) => login === WRITER;
const labeled = (label, login) => ({ event: 'labeled', label: { name: label }, actor: { login }, created_at: '2026-12-15T11:00:00Z' });

function fakeGh({ issues = [], events = {} }) {
  const calls = [];
  const find = (n) => issues.find((i) => i.number === n);
  const shape = (i) => ({ state: 'open', title: 't', user: { login: OWNER }, author_association: 'OWNER', created_at: '2026-12-01T00:00:00Z', ...i, labels: (i.labels || []).map((name) => ({ name })) });
  return {
    calls,
    isWriter,
    getIssue: async (n) => { const i = find(n); return i && shape(i); },
    updateIssue: async (n, patch) => { calls.push(['update', n]); const i = find(n); if (i) Object.assign(i, patch); },
    getRepo: async () => ({ default_branch: 'main' }),
    dispatch: async (...a) => calls.push(['dispatch', ...a]),
    getPr: async () => null,
    listPulls: async () => [],
    listClosedPulls: async () => [],
    listIssues: async ({ labels } = {}) => issues.filter((i) => i.state !== 'closed' && (!labels || (i.labels || []).includes(labels))).map(shape),
    listOpenIssues: async () => issues.filter((i) => i.state !== 'closed').map(shape),
    listComments: async () => [],
    listEvents: async (n) => events[n] || [],
    listPrFiles: async () => [],
    comment: async (n) => calls.push(['comment', n]),
    addLabels: async (n, ls) => { calls.push(['add', n, ...ls]); const i = find(n); if (i) i.labels = [...new Set([...(i.labels || []), ...ls])]; },
    removeLabel: async (n, l) => { calls.push(['remove', n, l]); const i = find(n); if (i) i.labels = (i.labels || []).filter((x) => x !== l); },
    merge: async (n) => calls.push(['merge', n]),
    closeIssue: async (n) => calls.push(['close', n]),
    closePr: async (n) => calls.push(['close', n]),
    request: async () => null,
    getState: async () => null, setState: async () => {},
    deployments: async () => [], recentDeployments: async () => [], deploymentStatuses: async () => [],
  };
}
const relayOn = (gh) => {
  const fired = [];
  const fetchImpl = async (url, init) => { fired.push(init); return { ok: true, status: 200, json: async () => ({}), text: async () => '' }; };
  const relay = createRelay({ gh, repo: `${OWNER}/app`, config, env, fetchImpl, log: quiet, now: () => NOW, sleep: async () => {} });
  return { relay, fired };
};
// The agent's end of run (the owner's token removes factory:running), as the relay receives it.
const endOfRun = (n) => ({ kind: 'issue', event: 'issues', action: 'unlabeled', removedLabel: L.running, number: n, labels: [], fromOwner: true, senderTrusted: true });

// ---- Who is trusted for a gesture ----

test('the owner and the factory bots are trusted for a gesture without asking GitHub, others only when they can write', async () => {
  let asked = 0;
  const ask = async (login) => { asked += 1; return login === WRITER; };
  for (const login of [OWNER, 'ACME', 'github-actions[bot]', 'claude[bot]']) assert.equal(await trustedActor(login, OWNER, ask), true, login);
  assert.equal(asked, 0);
  assert.equal(await trustedActor(WRITER, OWNER, ask), true);
  assert.equal(await trustedActor(TRIAGER, OWNER, ask), false);
  assert.equal(await trustedActor('', OWNER, ask), false);
});

test('a label counts only when the last one who added it is trusted', async () => {
  const events = [labeled(L.autoGo, OWNER), { event: 'unlabeled', label: { name: L.autoGo }, actor: { login: OWNER } }, labeled(L.autoGo, TRIAGER)];
  assert.equal(await labelSetByTrusted(events, L.autoGo, (l) => trustedActor(l, OWNER, isWriter)), false);
  assert.equal(await labelSetByTrusted([labeled(L.autoGo, TRIAGER), labeled(L.autoGo, WRITER)], L.autoGo, (l) => trustedActor(l, OWNER, isWriter)), true);
  assert.equal(await labelSetByTrusted([], L.autoGo, (l) => trustedActor(l, OWNER, isWriter)), false);
});

test('GitHub down while asking who set a label: nothing is trusted, the step stops to be replayed', async () => {
  const down = async () => { throw Object.assign(new Error('Service Unavailable'), { status: 503 }); };
  await assert.rejects(labelSetByTrusted([labeled(L.close, TRIAGER)], L.close, (l) => trustedActor(l, OWNER, down)));
});

// ---- The gesture's author, from the webhook ----

const issuePayload = (action, label, sender) => ({
  action, label: { name: label }, sender: { login: sender }, repository: { owner: { login: OWNER }, private: false },
  issue: { number: 5, user: { login: OWNER }, author_association: 'OWNER', body: '', labels: [{ name: L.feature }, { name: L.building }], created_at: '2026-12-01T00:00:00Z' },
});

test('a triager removing « building », adding « blocked » or removing « running » takes no relay pass', async () => {
  for (const [action, label] of [['unlabeled', L.building], ['labeled', L.blocked], ['unlabeled', L.running]]) {
    const ev = await withSenderTrust(eventFromPayload('issues', issuePayload(action, label, TRIAGER)), (l) => trustedActor(l, OWNER, isWriter));
    assert.equal(ev.senderTrusted, false, label);
    assert.equal(strangerMessage(ev), true, label);
    assert.equal(decide(ev, config, { inFlight: 0 }).type, 'ignore', label);
  }
});

test('the same gestures by the owner or by someone who can write go the usual way', async () => {
  for (const sender of [OWNER, WRITER, 'github-actions[bot]']) {
    const ev = await withSenderTrust(eventFromPayload('issues', issuePayload('unlabeled', L.building, sender)), (l) => trustedActor(l, OWNER, isWriter));
    assert.equal(ev.senderTrusted, true, sender);
    assert.equal(strangerMessage(ev), false, sender);
    assert.equal(decide(ev, config, { inFlight: 0 }).type, 'dequeue', sender);
  }
});

test('a pull request label gesture by a triager takes no relay pass either', async () => {
  const p = { action: 'unlabeled', label: { name: L.running }, sender: { login: TRIAGER }, repository: { owner: { login: OWNER } },
    pull_request: { number: 7, labels: [], state: 'open', head: { ref: 'claude/issue-5-x' } } };
  const ev = await withSenderTrust(eventFromPayload('pull_request', p), (l) => trustedActor(l, OWNER, isWriter));
  assert.equal(strangerMessage(ev), true);
});

// ---- Labels that unlock a later step ----

test('« close » added by a triager: the end of the agent run does not close the card', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.feature, L.building, L.close, 'factory:already-done'] }], events: { 5: [labeled(L.close, TRIAGER)] } });
  await relayOn(gh).relay.handle(endOfRun(5), { ownerLogin: OWNER });
  assert.ok(!gh.calls.some((c) => c[0] === 'close'), JSON.stringify(gh.calls));
});

test('« close » added by the agent (the owner\'s token): the card is closed as today', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.feature, L.building, L.close, 'factory:already-done'] }], events: { 5: [labeled(L.close, OWNER)] } });
  await relayOn(gh).relay.handle(endOfRun(5), { ownerLogin: OWNER });
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 5), JSON.stringify(gh.calls));
});

test('« auto-go » added by a triager on a spec waiting for the « go »: the build does not start', async () => {
  const gh = fakeGh({ issues: [{ number: 6, labels: [L.feature, L.specReview, L.autoGo] }], events: { 6: [labeled(L.autoGo, TRIAGER)] } });
  const { relay, fired } = relayOn(gh);
  await relay.handle(endOfRun(6), { ownerLogin: OWNER });
  assert.equal(fired.length, 0);
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.building));
});

test('« auto-go » added by the agent: the build starts without a « go », as today', async () => {
  const gh = fakeGh({ issues: [{ number: 6, labels: [L.feature, L.specReview, L.autoGo] }], events: { 6: [labeled(L.autoGo, 'claude[bot]')] } });
  const { relay, fired } = relayOn(gh);
  await relay.handle(endOfRun(6), { ownerLogin: OWNER });
  assert.equal(fired.length, 1);
});

test('an idea « kept » by a triager is not picked by the factory; kept by the owner, it is', async () => {
  for (const [who, picked] of [[TRIAGER, false], [OWNER, true]]) {
    const gh = fakeGh({ issues: [{ number: 9, body: `${AGENT_MARKER}\nidée`, labels: [L.feature, L.kept] }], events: { 9: [labeled(L.kept, who)] } });
    const { relay, fired } = relayOn(gh);
    await relay.handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false }, { ownerLogin: OWNER });
    assert.equal(fired.length > 0, picked, who);
  }
});

test('a card a triager put in the queue is not started when a place frees; one the factory queued is', async () => {
  for (const [who, started] of [[TRIAGER, false], ['github-actions[bot]', true]]) {
    const gh = fakeGh({ issues: [{ number: 11, labels: [L.feature, L.queued] }], events: { 11: [labeled(L.queued, who)] } });
    const { relay, fired } = relayOn(gh);
    await relay.handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false }, { ownerLogin: OWNER });
    assert.equal(fired.length > 0, started, who);
  }
});

test('the factory\'s own dispatches (a checks request, a replay) carry no sender and are never asked about', async () => {
  for (const payload of [{ checksFor: 7 }, { replay: 5 }]) {
    const ev = await withSenderTrust(eventFromPayload('workflow_dispatch', { inputs: { payload: JSON.stringify(payload) }, repository: { owner: { login: OWNER } } }),
      () => { throw new Error('asked'); });
    assert.equal(ev.senderTrusted, undefined);
    assert.equal(strangerMessage(ev), false);
  }
});

// ---- Issue #872: closing and reopening a card, and step labels the stuck detector acts on ----

test('a triager closing or reopening a card takes no relay pass; the owner, a writer or the factory do as today', async () => {
  for (const action of ['closed', 'reopened']) {
    const p = { ...issuePayload(action, undefined, TRIAGER), label: undefined };
    const ev = await withSenderTrust(eventFromPayload('issues', p), (l) => trustedActor(l, OWNER, isWriter));
    assert.equal(ev.senderTrusted, false, action);
    assert.equal(strangerMessage(ev), true, action);
    for (const sender of [OWNER, WRITER, 'github-actions[bot]']) {
      const ok = await withSenderTrust(eventFromPayload('issues', { ...p, sender: { login: sender } }), (l) => trustedActor(l, OWNER, isWriter));
      assert.equal(strangerMessage(ok), false, `${action} by ${sender}`);
    }
  }
  const pr = { action: 'closed', sender: { login: TRIAGER }, repository: { owner: { login: OWNER } },
    pull_request: { number: 7, labels: [], state: 'closed', merged: false, head: { ref: 'claude/issue-5-x' } } };
  assert.equal(strangerMessage(await withSenderTrust(eventFromPayload('pull_request', pr), (l) => trustedActor(l, OWNER, isWriter))), true);
});

test('GitHub down while asking who closed a card: the event is replayed, never trusted by default', async () => {
  const down = async () => { throw Object.assign(new Error('Service Unavailable'), { status: 503 }); };
  const p = { ...issuePayload('closed', undefined, TRIAGER), label: undefined };
  await assert.rejects(withSenderTrust(eventFromPayload('issues', p), (l) => trustedActor(l, OWNER, down)));
});

test('a delivered card a triager reopened after the merge is closed all the same; reopened by a writer, it stays open', async () => {
  const { watchPart } = await import('../scripts/relay/watch.mjs');
  for (const [who, closed] of [[TRIAGER, true], [WRITER, false]]) {
    const calls = [];
    const gh = { isWriter, listOpenIssues: async () => [{ number: 5, state: 'open', labels: [{ name: L.feature }, { name: L.building }] }],
      listEvents: async () => [{ event: 'reopened', actor: { login: who }, created_at: '2026-12-15T11:00:00Z' }],
      removeLabel: async () => {}, closeIssue: async (n) => calls.push(n) };
    const part = watchPart({ gh, repo: `${OWNER}/app`, env: {}, log: quiet, now: () => NOW });
    await part.closeMerged([{ number: 7, merged_at: '2026-12-15T10:00:00Z', body: 'Closes #5', head: { ref: 'claude/issue-5-x' } }]);
    assert.equal(calls.includes(5), closed, who);
  }
});
