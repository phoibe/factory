// Issue #792, final review: the stuck-card detector part (scripts/relay/stuck.mjs) driven alone with a fake GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stuckPart } from '../scripts/relay/stuck.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { STUCK_STATE } from '../scripts/lib/stuck.mjs';
import { withLabelEvents } from './label-events.mjs';

const T0 = Date.parse('2026-12-11T10:00:00Z');
const MIN = 60_000;
const owned = { user: { login: 'own' }, author_association: 'OWNER' };

function part({ gh, extra = {}, env = {} }) {
  const clock = { t: T0 };
  const states = {};
  const base = {
    getState: async (k) => states[k] ?? null, setState: async (k, v) => { if (v) states[k] = structuredClone(v); else delete states[k]; },
    listOpenIssues: async () => [], listPulls: async () => [], listComments: async () => [],
    openRuns: async () => [], runJobs: async () => [], commitJobs: async () => [], listEvents: async () => [],
  };
  const all = { ...base, ...gh };
  // Issue #872: the cards' labels come as added by the factory (the detector asks who added a step label).
  const listEvents = all.listEvents;
  all.listEvents = async (n) => {
    const item = [...(await all.listOpenIssues()), ...(await all.listPulls())].find((i) => i.number === n);
    return withLabelEvents(item?.labels, await listEvents(n));
  };
  const ctx = { gh: all, repo: 'own/app', env, now: () => clock.t, log: () => {}, sleep: async () => {}, fromFork: () => false, lockStart: async () => null, ...extra };
  return { p: stuckPart(ctx), clock, states };
}

test('a red card whose alert could not be sent is alerted at a later heartbeat, once', async () => {
  const issue = { number: 7, labels: [{ name: L.bug }], ...owned, comments: 0, html_url: 'x' };
  const pr = { number: 8, labels: [{ name: L.checks }], ...owned, body: 'Closes #7', head: { sha: 'abc', ref: 'claude/issue-7' }, comments: 0 };
  let calls = 0;
  const said = [];
  const comment = async (n, body) => { calls += 1; if (calls === 1) throw new Error('refused'); said.push({ id: calls, body, user: { login: 'github-actions[bot]' }, created_at: new Date(clock.t).toISOString() }); };
  const { p, clock, states } = part({ gh: { listOpenIssues: async () => [issue], listPulls: async () => [pr], comment, listComments: async (n) => (n === 7 ? said : []), getCommit: async () => ({ committer: { date: '2026-12-11T08:00:00Z' } }) } });
  for (let i = 0; i < 30; i += 1) { await p.watchStuck('own'); clock.t += 5 * MIN; }
  assert.equal(states[STUCK_STATE]['7'].red, true);
  assert.equal(states[STUCK_STATE]['7'].told, true);
  assert.equal(said.length, 1);
  assert.match(said[0].body, /@own .*bloquée depuis/);
});

async function ownerSpokeLast(withStranger) {
  const comments = [{ ...owned, body: 'Voici ma réponse', created_at: new Date(T0).toISOString() }];
  const issue = { number: 7, labels: [{ name: L.bug }, { name: L.blocked }], ...owned, get comments() { return comments.length; }, html_url: 'x' };
  const replays = [];
  const { p, clock, states } = part({
    gh: { listOpenIssues: async () => [issue], listComments: async () => comments.map((c) => ({ ...c })) },
    extra: { handle: async () => { replays.push(clock.t); } },
  });
  for (let i = 0; i < 12 * 6; i += 1) {
    if (withStranger && i % 10 === 9) comments.push({ user: { login: 'stranger' }, author_association: 'NONE', body: '+1', created_at: new Date(clock.t).toISOString() });
    await p.watchStuck('own');
    clock.t += 5 * MIN;
  }
  return { replays: replays.length, red: Boolean(states[STUCK_STATE]?.['7']?.red) };
}

test('an outsider\'s comments never move a card: the owner\'s unanswered message is replayed all the same', async () => {
  const alone = await ownerSpokeLast(false);
  assert.deepEqual(alone, { replays: 1, red: true });
  assert.deepEqual(await ownerSpokeLast(true), alone);
});

test('« réessaie » on a merged card that stayed red redoes the merge repair, never a new build', async () => {
  const issue = { number: 7, labels: [{ name: L.bug }, { name: L.building }], ...owned, comments: 0, body: '' };
  const merged = { number: 8, labels: [], body: 'Closes #7', merged_at: '2026-12-11T07:00:00Z', head: { sha: 'abc', ref: 'claude/issue-7' }, user: { login: 'claude[bot]' }, author_association: 'NONE' };
  const did = [];
  let down = true; // GitHub fails the merge's end through the heartbeats, then answers
  const { p, clock, states } = part({
    gh: { listOpenIssues: async () => [issue], listClosedPulls: async () => [merged], removeLabel: async () => {}, comment: async () => {} },
    extra: {
      handle: async () => did.push('replay'),
      closeMerged: async () => { did.push('closeMerged'); if (down) throw Object.assign(new Error('GitHub 502 Bad Gateway'), { githubDown: true }); },
      launch: async (a) => { did.push(`launch ${a.stage}`); return true; },
    },
  });
  for (let i = 0; i < 20; i += 1) { await p.watchStuck('own', [merged]); clock.t += 5 * MIN; }
  assert.equal(states[STUCK_STATE]['7'].red, true);
  did.length = 0;
  down = false;
  assert.equal(await p.stuckRetry(7, 'own'), true);
  assert.deepEqual(did, ['closeMerged']);
});

test('« réessaie » on a card not red (only repaired a moment ago) goes the usual way', async () => {
  const issue = { number: 7, labels: [{ name: L.bug }, { name: L.building }], ...owned, comments: 0, body: '' };
  const { p, clock, states } = part({ gh: { listOpenIssues: async () => [issue] }, extra: { launch: async () => true } });
  for (let i = 0; i < 14; i += 1) { await p.watchStuck('own'); clock.t += 5 * MIN; }
  assert.ok(states[STUCK_STATE]['7'].repaired && !states[STUCK_STATE]['7'].red);
  assert.equal(await p.stuckRetry(7, 'own'), false);
});

test('the robot\'s message on a card waiting for the owner does not start its clock again (issue #964)', async () => {
  const comments = [];
  const issue = { number: 7, labels: [{ name: L.bug }, { name: L.blocked }], ...owned, get comments() { return comments.length; } };
  const { p, clock, states } = part({ gh: { listOpenIssues: async () => [issue], listComments: async () => [...comments] } });
  const pass = async (body, login) => {
    comments.push({ id: comments.length, body, user: { login }, author_association: login === 'own' ? 'OWNER' : 'NONE', created_at: new Date(clock.t).toISOString() });
    clock.t += 5 * MIN;
    await p.watchStuck('own');
    return states[STUCK_STATE]['7'].since;
  };
  await p.watchStuck('own');
  const since = await pass('<!-- factory-agent -->\nUne question', 'own');
  assert.equal(await pass('<!-- factory-notified -->\n<!-- factory-agent -->\n@own …', 'github-actions[bot]'), since);
  assert.ok((await pass('Voici', 'own')) > since, 'the owner\'s own message does');
});

test('the robot\'s own messages on a card whose owner spoke last never repeat the repair nor the notification (review of #964)', async () => {
  const comments = [{ id: 1, ...owned, body: 'Voici ma réponse', created_at: new Date(T0).toISOString() }];
  const issue = { number: 7, labels: [{ name: L.bug }, { name: L.blocked }], ...owned, get comments() { return comments.length; } };
  const replays = [];
  const { p, clock, states } = part({
    gh: {
      listOpenIssues: async () => [issue], listComments: async () => comments.map((c) => ({ ...c })),
      comment: async (n, body) => { comments.push({ id: comments.length + 1, user: { login: 'github-actions[bot]' }, body, created_at: new Date(clock.t).toISOString() }); },
    },
    extra: { handle: async () => { replays.push(clock.t); } },
  });
  for (let i = 0; i < 96; i += 1) { await p.watchStuck('own'); clock.t += 5 * MIN; }
  assert.deepEqual([replays.length, comments.length], [1, 2]);
  assert.equal(states[STUCK_STATE]['7'].red, true);
});
