import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { github } from '../scripts/lib/github.mjs';

const MIN = 60_000;
const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', FACTORY_ROUTINE_TOKEN: 'tok' };
const quiet = () => {};
// The routine text is a title line, a blank line, then the JSON payload.
const payloadOf = (body) => JSON.parse(JSON.parse(body).text.split('\n\n').slice(1).join('\n\n'));

// A small fake GitHub: issues and PRs live in `state`, every write is recorded in `calls`.
function fakeGh(state) {
  const calls = [];
  const find = (n) => state.issues.find((i) => i.number === n) || state.prs.find((p) => p.number === n);
  return {
    calls,
    getIssue: async (n) => { const i = find(n); return i && { state: i.open === false ? 'closed' : 'open', ...i, labels: (i.labels || []).map((name) => ({ name })) }; },
    updateIssue: async (n, patch) => { Object.assign(find(n), patch); },
    getRepo: async () => ({ default_branch: 'main' }),
    dispatch: async (wf, ref, inputs) => calls.push(['dispatch', wf, ref, inputs]),
    react: async (id, c) => calls.push(['react', id, c]),
    getPr: async (n) => state.prs.find((p) => p.number === n),
    listPulls: async () => state.prs.filter((p) => p.state !== 'closed'),
    listClosedPulls: async () => state.prs.filter((p) => p.state === 'closed'),
    listIssues: async ({ labels }) => state.issues.filter((i) => i.open !== false && i.labels.includes(labels)).map((i) => ({ ...i, labels: i.labels.map((name) => ({ name })) })),
    listOpenIssues: async () => [...state.issues, ...state.prs.map((p) => ({ ...p, pull_request: {} }))].filter((i) => i.open !== false && i.state !== 'closed').map((i) => ({ ...i, state: 'open', labels: (i.labels || []).map((name) => ({ name })) })),
    listComments: async (n) => state.comments?.[n] || [],
    listEvents: async (n) => state.events?.[n] || [],
    comment: async (n, body) => calls.push(['comment', n, body]),
    addLabels: async (n, ls) => { calls.push(['add', n, ...ls]); const i = find(n); if (i) i.labels = [...new Set([...(i.labels || []), ...ls])]; },
    removeLabel: async (n, l) => { calls.push(['remove', n, l]); const i = find(n); if (i) i.labels = (i.labels || []).filter((x) => x !== l); },
    merge: async (n) => calls.push(['merge', n]),
    closeIssue: async (n) => { calls.push(['close', n]); const i = find(n); if (i) i.open = false; },
    deployments: async () => [{ id: 1 }],
    recentDeployments: async () => state.deployments || [{ id: 1, environment: 'Preview' }],
    deploymentStatuses: async () => [{ state: 'success', environment_url: 'https://preview.example' }],
  };
}
// A routine that answers each launch with the next status of the list (200 once it runs out).
function routine(statuses = [], sent = []) {
  const left = [...statuses];
  const fetchImpl = async (url, init) => {
    sent.push(init);
    const status = left.length ? left.shift() : 200;
    return { ok: status === 200, status, text: async () => 'busy', json: async () => ({ claude_code_session_url: 'https://claude.ai/code/s' }) };
  };
  return { fetchImpl, sent };
}
const make = (gh, statuses = [], { cfg = config, at = 0 } = {}) => {
  const clock = { t: at };
  const r = routine(statuses);
  const relay = createRelay({ gh, repo: 'phoibe/app', config: cfg, env, fetchImpl: r.fetchImpl, log: quiet, now: () => clock.t, sleep: async () => {} });
  return { relay, clock, sent: r.sent };
};
const owner = (n, text, labels, kind = 'issue') => ({ kind, event: 'issue_comment', action: 'created', number: n, labels, text, fromOwner: true });
const names = async (gh, n) => (await gh.getIssue(n)).labels.map((l) => l.name);

// Part: scripts/relay/watch.mjs (conflicts, stale locks).
const NOW = Date.parse('2026-11-04T18:00:00Z');
const minutesAgo = (m) => new Date(NOW - m * MIN).toISOString();
const tick = { kind: 'tick', event: 'schedule', labels: [], fromOwner: false };
// The agent lock was put `labeledAgo` minutes ago and, maybe, removed `unlabeledAgo` minutes ago.
const runEvents = (labeledAgo, unlabeledAgo) => [
  { event: 'labeled', label: { name: L.running }, created_at: minutesAgo(labeledAgo) },
  ...(unlabeledAgo == null ? [] : [{ event: 'unlabeled', label: { name: L.running }, created_at: minutesAgo(unlabeledAgo) }]),
];
const onTick = (gh, cfg = config) => make(gh, [], { cfg, at: NOW });

test('the tick sends a PR stuck in conflict to a branch update', async () => {
  const gh = fakeGh({
    issues: [{ number: 52, labels: [L.feature, L.building] }, { number: 61, labels: [L.checks], pull_request: {} }],
    prs: [{ number: 61, state: 'open', mergeable_state: 'dirty', body: 'Closes #52', head: { sha: 'abc' }, labels: [L.checks] }],
  });
  const { relay, sent } = onTick(gh);
  await relay.handle(tick);
  assert.equal(payloadOf(sent[0].body).stage, 'update-branch');
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 61 && c[2] === L.checks));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 61 && c[2] === L.fixing));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 61 && /conflit/.test(c[2])));
});

test('the tick leaves a mergeable PR alone', async () => {
  const gh = fakeGh({ issues: [{ number: 61, labels: [L.checks], pull_request: {} }], prs: [{ number: 61, state: 'open', mergeable_state: 'clean', body: '', head: { sha: 'abc' } }] });
  const { relay, sent } = onTick(gh);
  await relay.handle(tick);
  assert.equal(sent.length, 0);
  assert.deepEqual(gh.calls, []);
});

// yolivesound #115: a routine session has no time limit. Past 150 min, a recent sign of life keeps the lock.
const sessionNote = (aliveAgo, login = 'github-actions[bot]') => [{ id: 1, user: { login }, body: `<!-- factory-session -->\nDernier lancement${aliveAgo == null ? '' : `\n<!-- factory-alive ${minutesAgo(aliveAgo)} -->`}` }];
const longBuild = (labeledAgo, comments) => fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building, L.running] }], prs: [], events: { 7: runEvents(labeledAgo) }, comments: { 7: comments } });

test('a long build that still gives signs of life keeps its lock: no second agent', async () => {
  const gh = longBuild(170, sessionNote(5));
  const { relay, sent } = onTick(gh);
  await relay.handle(tick);
  assert.equal(sent.length, 0);
  assert.ok(!gh.calls.some((c) => c[0] === 'remove' && c[2] === L.running));
});

// Its lock is released (repair R3); the build itself is relaunched by the stuck-card detector (relay-stuck).
test('a long build whose signs of life stopped, or that has none, is taken for dead as before', async () => {
  for (const comments of [sessionNote(45), sessionNote(null), sessionNote(5, 'stranger')]) {
    const gh = longBuild(170, comments);
    const { relay } = onTick(gh);
    await relay.handle(tick);
    assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 7 && c[2] === L.running));
  }
});

test('a sign of life older than the lock does not count, and no lock lasts past six hours', async () => {
  for (const [labeledAgo, aliveAgo] of [[170, 175], [370, 2]]) {
    const gh = longBuild(labeledAgo, sessionNote(aliveAgo));
    await onTick(gh).relay.handle(tick);
    assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 7 && c[2] === L.running), `${labeledAgo}/${aliveAgo}`);
  }
});

test('an agent lock older than its time limit is released at the tick, a fresh one never', async () => {
  const gh = fakeGh({
    issues: [{ number: 5, labels: [L.feature, L.grilling, L.running] }, { number: 6, labels: [L.feature, L.grilling, L.running] }],
    prs: [], events: { 5: runEvents(200), 6: runEvents(20) },
  });
  await onTick(gh).relay.handle(tick);
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 5 && c[2] === L.running));
  assert.ok(!gh.calls.some((c) => c[1] === 6));
});

// Issue #658: the agent published its questions, then stopped without taking off its lock. Past HANDOVER_MINUTES
// without a move (no comment, no sign of life), the lock is taken for dead well before 150 minutes.
const ROUND = '<!-- factory-agent -->\n1. Le bouton apparaît-il sur chaque ligne refusée ? ➡️ oui\n\nRépondez par numéro (ex. « 1 oui, 2 non : … »), ou « oui à tout ».\n<!-- factory-upstream stage=grilling model=claude-x role=plan text=0123456789abcdef -->';
const ESTIMATE = '<!-- factory-agent -->\n<!-- factory-estimate size=medium min=40 max=90 -->\nTaille de la demande : moyenne.';
const stuck = ({ extra = [], labels = [L.feature, L.grilling, L.running], aliveAgo = 29, roundAgo = 28, lockAgo = 35, body = ROUND, login = 'phoibe' } = {}) => fakeGh({
  issues: [{ number: 247, labels }], prs: [],
  events: { 247: runEvents(lockAgo) },
  comments: { 247: [
    { id: 1, user: { login: 'github-actions[bot]' }, created_at: minutesAgo(lockAgo), body: `<!-- factory-session -->\nDernier lancement${aliveAgo == null ? '' : `\n<!-- factory-alive ${minutesAgo(aliveAgo)} -->`}` },
    { id: 2, user: { login }, created_at: minutesAgo(roundAgo), body },
    ...extra,
  ] },
});
const lockRemoved = (gh) => gh.calls.some((c) => c[0] === 'remove' && c[1] === 247 && c[2] === L.running);

test('questions published, lock left behind, nothing moves since: the tick frees the card (issue #658)', async () => {
  const gh = stuck();
  const { relay, sent } = onTick(gh);
  await relay.handle(tick, { ownerLogin: 'phoibe' });
  assert.ok(lockRemoved(gh), JSON.stringify(gh.calls));
  assert.equal(sent.length, 0); // no agent relaunched: the card waits for the owner
});

test('a round ending with the new round marker frees the stuck card the same way (issue #788)', async () => {
  const gh = stuck({ body: '<!-- factory-agent -->\n1. Une question ?\n<!-- factory-round -->\n\n---\n_Généré par Claude Code_' });
  const { relay, sent } = onTick(gh);
  await relay.handle(tick, { ownerLogin: 'phoibe' });
  assert.ok(lockRemoved(gh), JSON.stringify(gh.calls));
  assert.equal(sent.length, 0);
  const stranger = stuck({ body: '<!-- factory-agent -->\n<!-- factory-round -->', login: 'stranger' });
  await onTick(stranger).relay.handle(tick, { ownerLogin: 'phoibe' });
  assert.ok(!lockRemoved(stranger), 'a stranger\'s round marker frees nothing');
});

test('the answer given on GitHub meanwhile is handled once the stuck lock is freed (issue #658)', async () => {
  const gh = stuck({ extra: [{ id: 3, user: { login: 'phoibe' }, created_at: minutesAgo(5), body: 'oui à tout' }], labels: [L.feature, L.grilling, L.running, L.pending] });
  const { relay, sent } = onTick(gh);
  await relay.handle(tick, { ownerLogin: 'phoibe' });
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 247 && c[2] === L.pending), JSON.stringify(gh.calls));
  assert.equal(payloadOf(sent[0].body).stage, 'grilling');
});

test('an owner message on a card stuck after its questions starts the agent instead of waiting (issue #658)', async () => {
  const gh = stuck();
  const { relay, sent } = onTick(gh);
  await relay.handle(owner(247, 'oui à tout', [L.feature, L.grilling, L.running]), { ownerLogin: 'phoibe' });
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[1] === 247 && c[2] === L.pending), JSON.stringify(gh.calls));
  assert.equal(payloadOf(sent[0].body).stage, 'grilling');
});

test('a stuck lock is kept while the agent may still be at work (issue #658)', async () => {
  const cases = {
    'round published 5 min ago': { roundAgo: 5, aliveAgo: 5 },
    'sign of life 3 min ago': { aliveAgo: 3 },
    'sign of life 20 min ago': { aliveAgo: 20 },
    'only an estimate since the lock': { body: ESTIMATE },
    'round published before the lock': { lockAgo: 30, roundAgo: 33, aliveAgo: 30 },
    'round written by a stranger': { login: 'stranger' },
    'blocked card, message 5 min ago': { labels: [L.feature, L.building, L.blocked, L.running], body: '<!-- factory-agent -->\nUne question ?', roundAgo: 5, aliveAgo: 5 },
  };
  for (const [name, opts] of Object.entries(cases)) {
    const gh = stuck(opts);
    const { relay, sent } = onTick(gh);
    await relay.handle(tick, { ownerLogin: 'phoibe' });
    assert.ok(!lockRemoved(gh), `${name}: ${JSON.stringify(gh.calls)}`);
    assert.equal(sent.length, 0, name);
  }
});

test('a build whose agent last spoke 28 min ago keeps its lock: no second agent (issue #658)', async () => {
  const gh = stuck({ labels: [L.feature, L.building, L.running], body: '<!-- factory-agent -->\nJe commence la construction.' });
  const { relay, sent } = onTick(gh);
  await relay.handle(tick, { ownerLogin: 'phoibe' });
  assert.ok(!lockRemoved(gh), JSON.stringify(gh.calls));
  assert.equal(sent.length, 0);
});

test('the robot\'s message that tells the owner is not the agent speaking: the stuck card is freed all the same (issue #964)', async () => {
  const told = { id: 3, user: { login: 'github-actions[bot]' }, created_at: minutesAgo(3), body: '<!-- factory-notified -->\n<!-- factory-agent -->\n@phoibe Cette carte est bloquée' };
  const gh = stuck({ extra: [told] });
  await onTick(gh).relay.handle(tick, { ownerLogin: 'phoibe' });
  assert.ok(lockRemoved(gh), JSON.stringify(gh.calls));
});

test('a blocked card whose agent asked its question and stopped is freed too (issue #658)', async () => {
  const gh = stuck({ labels: [L.feature, L.building, L.blocked, L.running], body: '<!-- factory-agent -->\nIl me manque la clé du service : pouvez-vous la créer ?' });
  await onTick(gh).relay.handle(tick, { ownerLogin: 'phoibe' });
  assert.ok(lockRemoved(gh), JSON.stringify(gh.calls));
});

// Issue #658 review: an auto-go spec does not wait for the owner (the build starts on its own, scripts/lib/decide.mjs).
// Freeing its lock would fire the build at once, a second agent if the first one is still at work.
const SPEC = '<!-- factory-agent -->\n<!-- factory-spec -->\n## Spec (version 1)\nJe lance la construction sans attendre votre validation.\n<!-- factory-upstream stage=spec model=claude-x role=plan text=0123456789abcdef -->';

test('an auto-go spec whose agent went quiet keeps its lock: no build fired behind it (issue #658)', async () => {
  const gh = stuck({ labels: [L.feature, L.specReview, L.autoGo, L.running], body: SPEC, roundAgo: 30, aliveAgo: 29, lockAgo: 40 });
  const { relay, sent } = onTick(gh);
  await relay.handle(tick, { ownerLogin: 'phoibe' });
  assert.ok(!lockRemoved(gh), JSON.stringify(gh.calls));
  assert.equal(sent.length, 0, `launched: ${sent.map((s) => payloadOf(s.body).stage)}`);
});

test('a spec waiting for validation, nothing moved since: lock freed, no agent launched (issue #658)', async () => {
  const gh = stuck({ labels: [L.feature, L.specReview, L.running], body: SPEC, roundAgo: 30, aliveAgo: 29, lockAgo: 40 });
  const { relay, sent } = onTick(gh);
  await relay.handle(tick, { ownerLogin: 'phoibe' });
  assert.ok(lockRemoved(gh), JSON.stringify(gh.calls));
  assert.equal(sent.length, 0);
});

// Issue #674: the branch update agent put the PR back on its checks (10:08:37), then stopped without taking off its
// lock. The checks passed and the recette waits for the owner (10:31), but the card stayed « Un agent travaille »:
// the lock was only released at a tick, a few a day. Now every event of the relay frees such a lock.
const AT = (hhmm) => Date.parse(`2026-12-02T${hhmm}Z`);
const labeledAt = (name, iso) => ({ event: 'labeled', label: { name }, created_at: `2026-12-02T${iso}Z` });
const aliveNote = (hhmmss) => ({ id: 9, user: { login: 'github-actions[bot]' }, created_at: '2026-12-02T09:40:00Z', body: `<!-- factory-session -->\n<!-- factory-agent -->\nDernier lancement de l'agent : **mise à jour de la branche**, à 10:40.${hhmmss ? `\n<!-- factory-alive 2026-12-02T${hhmmss}Z -->` : ''}` });
// PR 570 « Closes #562 », in recette with the lock left behind on both cards. `prEvents`: the PR's label history.
const recette = ({ prLabels = [L.acceptance, L.running], issueLabels = [L.feature, L.building, L.running], prEvents, issueEvents, alive = '10:08:00', pending = false, more = [], prComments = [], issueComments = [] } = {}) => fakeGh({
  issues: [
    { number: 562, labels: issueLabels },
    { number: 570, labels: [...prLabels, ...(pending ? [L.pending] : [])], pull_request: {} },
    { number: 600, labels: [] },
    ...more.map((p) => ({ number: p.number, labels: p.labels, pull_request: {} })),
  ],
  prs: [{ number: 570, state: 'open', body: 'Closes #562', head: { sha: 'abc', ref: 'claude/issue-562-x' }, labels: prLabels }, ...more],
  events: {
    562: issueEvents || [labeledAt(L.running, '09:40:00')],
    570: prEvents || [labeledAt(L.running, '09:40:00'), labeledAt(L.checks, '10:08:37'), labeledAt(L.acceptance, '10:31:00')],
  },
  comments: { 562: issueComments, 570: [aliveNote(alive), ...prComments, ...(pending ? [{ id: 11, user: { login: 'phoibe' }, created_at: '2026-12-02T10:35:00Z', body: 'le bouton est trop petit' }] : [])] },
});
const removed = (gh, n) => gh.calls.some((c) => c[0] === 'remove' && c[1] === n && c[2] === L.running);
const replays = (gh) => gh.calls.filter((c) => c[0] === 'dispatch').map((c) => JSON.parse(c[3]?.payload || '{}').replay).filter(Boolean);

test('issue #674: a PR handed to the recette, its lock left behind, is freed by any owner event, without a tick', async () => {
  const gh = recette();
  const { relay, sent } = make(gh, [], { at: AT('10:40') });
  await relay.handle(owner(600, 'une idée en passant', []), { ownerLogin: 'phoibe' });
  assert.ok(removed(gh, 570), `PR lock: ${JSON.stringify(gh.calls)}`);
  assert.ok(removed(gh, 562), `issue lock: ${JSON.stringify(gh.calls)}`);
  assert.equal(sent.length, 0); // no agent: the card waits for the owner
  assert.deepEqual(replays(gh).sort(), [562, 570]); // replayed in fresh runs: messages written meanwhile are handled
});

test('issue #674: the owner\'s « ok » on the stuck recette merges it instead of waiting', async () => {
  const gh = recette();
  const { relay } = make(gh, [], { at: AT('10:40') });
  await relay.handle(owner(570, 'ok', [L.acceptance, L.running], 'pr'), { ownerLogin: 'phoibe' });
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 570), JSON.stringify(gh.calls));
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.pending), JSON.stringify(gh.calls));
});

test('issue #674: the lock is kept while the agent may still be at work after handing the PR over', async () => {
  for (const [name, at, alive] of [['12 min after the checks', '10:20', '10:08:00'], ['sign of life 5 min ago', '10:40', '10:35:00']]) {
    const gh = recette({ alive });
    const { relay, sent } = make(gh, [], { at: AT(at) });
    await relay.handle(owner(600, 'une idée', []), { ownerLogin: 'phoibe' });
    assert.ok(!removed(gh, 570) && !removed(gh, 562), `${name}: ${JSON.stringify(gh.calls)}`);
    assert.equal(sent.length, 0, name);
  }
});

test('issue #674: an agent at work on a recette remark keeps its lock, and the owner\'s message waits', async () => {
  // Recette asked at 09:00, the owner's remark started the agent at 09:40; quiet for 28 min, no checks label since.
  const gh = recette({ prEvents: [labeledAt(L.acceptance, '09:00:00'), labeledAt(L.running, '09:40:00')], alive: '10:12:00' });
  const { relay, sent } = make(gh, [], { at: AT('10:40') });
  await relay.handle(owner(570, 'et la couleur aussi', [L.acceptance, L.running], 'pr'), { ownerLogin: 'phoibe' });
  assert.ok(!removed(gh, 570) && !removed(gh, 562), JSON.stringify(gh.calls));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 570 && c[2] === L.pending), JSON.stringify(gh.calls));
  assert.equal(sent.length, 0);
});

test('issue #674: a PR being fixed keeps its lock until the time limit', async () => {
  const fixing = [L.fixing, L.running];
  for (const [at, freed] of [['10:40', false], ['12:09', false], ['12:11', true]]) {
    const gh = recette({ prLabels: fixing, issueLabels: [L.feature, L.building], prEvents: [labeledAt(L.fixing, '09:39:00'), labeledAt(L.running, '09:40:00')], alive: '09:50:00' });
    const { relay } = make(gh, [], { at: AT(at) });
    await relay.handle(owner(600, 'une idée', []), { ownerLogin: 'phoibe' });
    assert.equal(removed(gh, 570), freed, at);
  }
});

test('issue #674: an event that launches an agent never frees the lock it just took', async () => {
  // The fake keeps the old label history: the new lock only exists in this relay run.
  const gh = recette({ prLabels: [L.acceptance, L.running], prEvents: [labeledAt(L.acceptance, '09:00:00'), labeledAt(L.running, '09:00:00'), labeledAt(L.checks, '09:01:00')], alive: null });
  const { relay, sent } = make(gh, [], { at: AT('12:00') });
  await relay.handle(owner(570, 'change la couleur du bouton', [L.acceptance, L.running], 'pr'), { ownerLogin: 'phoibe' });
  assert.equal(payloadOf(sent[0].body).stage, 'acceptance-fix');
  const live = await names(gh, 570);
  assert.ok(live.includes(L.running), JSON.stringify(gh.calls));
  assert.deepEqual(replays(gh), []);
});

test('issue #674: a checks event on one PR keeps its outputs; the stale lock of another is replayed in its own run', async () => {
  const gh = recette({ more: [{ number: 580, state: 'open', mergeable_state: 'clean', body: 'Closes #590', head: { sha: 'def', ref: 'claude/issue-590-y' }, labels: [L.checks] }] });
  const { relay } = make(gh, [], { cfg: { ...config, stages: { ...config.stages, checks: true } }, at: AT('10:40') });
  const { outputs } = await relay.handle({ kind: 'pr', event: 'pull_request', action: 'labeled', addedLabel: L.checks, number: 580, labels: [L.checks], fromOwner: true }, { ownerLogin: 'phoibe' });
  assert.equal(outputs.pr, '580');
  assert.ok(removed(gh, 570), JSON.stringify(gh.calls));
  assert.deepEqual(replays(gh).sort(), [562, 570]);
});

test('issue #674: the tick still frees the stuck recette and replays it in the same run', async () => {
  const gh = recette({ pending: true });
  const { relay } = make(gh, [], { at: AT('10:40') });
  await relay.handle(tick, { ownerLogin: 'phoibe' });
  assert.ok(removed(gh, 570) && removed(gh, 562), JSON.stringify(gh.calls));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 570 && c[2] === L.pending), JSON.stringify(gh.calls));
  assert.deepEqual(replays(gh), []);
});

// Review of #674 (round 2): two ends of a run put no hand-back label. A fix on a remark that pushes nothing (a question,
// a setting on the owner's side) leaves the PR in recette, labels untouched (agent/stages/acceptance-fix.md, step 4);
// an answer to the owner on a building issue whose PR is in recette changes no step (feedback.md). The agent's reply
// since the lock is then its hand-back: past HANDOVER_MINUTES with nothing moving, the lock is freed.
const reply = (hhmm, extra = '') => ({ id: 20, user: { login: 'claude[bot]' }, created_at: `2026-12-02T${hhmm}:00Z`, body: `<!-- factory-agent -->\nIl faut ajouter la variable chez l'hébergeur : voici les clics.${extra}` });
const remarkRun = (opts = {}) => recette({ prEvents: [labeledAt(L.acceptance, '09:00:00'), labeledAt(L.running, '09:40:00')], alive: '09:50:00', ...opts });

test('issue #674: a fix on a remark that answered without code is freed, and the owner\'s « ok » merges', async () => {
  const gh = remarkRun({ prComments: [reply('09:55')] });
  const { relay } = make(gh, [], { at: AT('10:40') });
  await relay.handle(owner(570, 'ok', [L.acceptance, L.running], 'pr'), { ownerLogin: 'phoibe' });
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 570), JSON.stringify(gh.calls));
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.pending), JSON.stringify(gh.calls));
});

test('issue #674: an answer to the owner on a building issue whose PR is in recette frees the issue', async () => {
  const gh = recette({ prLabels: [L.acceptance], prEvents: [labeledAt(L.checks, '08:00:00'), labeledAt(L.acceptance, '09:00:00')], issueComments: [reply('09:50')] });
  const { relay, sent } = make(gh, [], { at: AT('10:40') });
  await relay.handle(owner(600, 'une idée', []), { ownerLogin: 'phoibe' });
  assert.ok(removed(gh, 562), JSON.stringify(gh.calls));
  assert.equal(sent.length, 0);
});

test('issue #674: a reply does not free a lock while the agent may still be at work', async () => {
  const cases = {
    'reply 20 min ago': [{ prComments: [reply('10:20')] }, '10:40'],
    'sign of life 5 min ago': [{ prComments: [reply('09:55')], alive: '10:35:00' }, '10:40'],
    'only an estimate': [{ prComments: [{ ...reply('09:55'), body: '<!-- factory-agent -->\n<!-- factory-estimate size=small min=5 max=20 -->\nPetite correction.' }] }, '10:40'],
    'a message of the relay': [{ prComments: [reply('09:55', '\n\n---\n_Message automatique de la software factory_')] }, '10:40'],
    'a reply before the lock': [{ prComments: [reply('09:30')] }, '10:40'],
    'a reply by a stranger': [{ prComments: [{ ...reply('09:55'), user: { login: 'stranger' } }] }, '10:40'],
    'the recette label taken off since the lock': [{ prLabels: [L.running], prEvents: [labeledAt(L.acceptance, '09:00:00'), labeledAt(L.running, '09:40:00'), { event: 'unlabeled', label: { name: L.acceptance }, created_at: '2026-12-02T09:58:00Z' }], prComments: [reply('09:55')] }, '10:40'],
  };
  for (const [name, [opts, at]] of Object.entries(cases)) {
    const gh = remarkRun(opts);
    const { relay, sent } = make(gh, [], { at: AT(at) });
    await relay.handle(owner(600, 'une idée', []), { ownerLogin: 'phoibe' });
    assert.ok(!removed(gh, 570) && !removed(gh, 562), `${name}: ${JSON.stringify(gh.calls)}`);
    assert.equal(sent.length, 0, name);
  }
});

test('issue #674: a reply during a build with no PR handed back keeps the issue locked', async () => {
  const gh = recette({ prLabels: [L.fixing], prEvents: [labeledAt(L.fixing, '09:39:00')], issueComments: [reply('09:50')] });
  const { relay } = make(gh, [], { at: AT('10:40') });
  await relay.handle(owner(600, 'une idée', []), { ownerLogin: 'phoibe' });
  assert.ok(!removed(gh, 562), JSON.stringify(gh.calls));
});

// Review of #674 (round 3). A PR blocked by its agent (a question, a setting on the owner's side: resume.md) keeps
// its recette or captures label: it follows the rule of issue #658 for blocked cards (the agent's last word, then
// HANDOVER_MINUTES of calm), not the hand-back of a PR, which never frees a blocked PR.
test('review of #674: a blocked PR still in recette or at its captures is freed by the rule of #658', async () => {
  for (const step of [L.acceptance, L.visualReview]) {
    const gh = recette({ prLabels: [step, L.blocked, L.running], issueLabels: [L.feature, L.building], prEvents: [labeledAt(step, '09:00:00'), labeledAt(L.running, '09:40:00'), labeledAt(L.blocked, '09:55:00')], alive: '09:50:00', prComments: [reply('09:55')] });
    const { relay, sent } = make(gh, [], { at: AT('10:40') });
    await relay.handle(owner(600, 'une idée', []), { ownerLogin: 'phoibe' });
    assert.ok(removed(gh, 570), `${step}: ${JSON.stringify(gh.calls)}`);
    assert.equal(sent.length, 0, step);
  }
});

// Review of #674 (round 3): an answer to the owner on a building issue while its PR was at its checks; the relay then
// moved the PR to the recette (checks taken off, recette put). That move is the relay's, not the agent's: the reply,
// then HANDOVER_MINUTES of calm, frees the issue.
test('review of #674: an answer while the PR was at its checks frees the issue once the relay put the PR in recette', async () => {
  const prEvents = [labeledAt(L.checks, '09:30:00'), { event: 'unlabeled', label: { name: L.checks }, created_at: '2026-12-02T10:00:00Z' }, labeledAt(L.acceptance, '10:00:00')];
  const gh = recette({ prLabels: [L.acceptance], prEvents, alive: '09:50:00', issueComments: [reply('09:50')] });
  const { relay, sent } = make(gh, [], { at: AT('10:40') });
  await relay.handle(owner(600, 'une idée', []), { ownerLogin: 'phoibe' });
  assert.ok(removed(gh, 562), JSON.stringify(gh.calls));
  assert.equal(sent.length, 0);
});

// Review of #674 (round 3, remark): GitHub dates its events to the second. A checks label put in the same second as
// the new lock, but before it in the PR's history, is older than the run: it hands nothing back.
test('review of #674: a checks label in the same second as the new lock, but before it, hands nothing back', async () => {
  const gh = recette({ prLabels: [L.checks, L.running], issueLabels: [L.feature, L.building], prEvents: [labeledAt(L.running, '09:00:00'), labeledAt(L.checks, '09:40:00'), labeledAt(L.running, '09:40:00')], alive: null });
  const { relay } = make(gh, [], { at: AT('10:40') });
  await relay.handle(owner(600, 'une idée', []), { ownerLogin: 'phoibe' });
  assert.ok(!removed(gh, 570), JSON.stringify(gh.calls));
});

// Issue #991: the former trial branch is finished on every project: a wake-up no longer asks GitHub for it.
test('a tick never asks GitHub for the former preprod branch, and the client can no longer merge, move or delete one', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  const asked = [];
  gh.getBranch = async (name) => { asked.push(name); return null; };
  // What the former step needed before it looked.
  gh.mergeBranches = async () => null;
  gh.deleteBranch = async () => {};
  await make(gh).relay.handle(tick);
  assert.ok(!asked.includes('preprod'), asked.join(', '));
  const client = github({ token: 't', repo: 'phoibe/app' });
  for (const name of ['deleteBranch', 'mergeBranches', 'setPrBase']) assert.equal(client[name], undefined, name);
});
