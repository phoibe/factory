import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L, AGENT_MARKER } from '../scripts/lib/labels.mjs';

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
    isWriter: async () => false,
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
const make = (gh, statuses = [], { cfg = config, at = 0, log = quiet } = {}) => {
  const clock = { t: at };
  const r = routine(statuses);
  const relay = createRelay({ gh, repo: 'phoibe/app', config: cfg, env, fetchImpl: r.fetchImpl, log, now: () => clock.t, sleep: async () => {} });
  return { relay, clock, sent: r.sent };
};
const owner = (n, text, labels, kind = 'issue') => ({ kind, event: 'issue_comment', action: 'created', number: n, labels, text, fromOwner: true });
const names = async (gh, n) => (await gh.getIssue(n)).labels.map((l) => l.name);

// Part: scripts/relay/launches.mjs (launch and relaunch the agent, the queue, autoPick).
const go = (n) => owner(n, 'go', [L.feature, L.specReview]);

test('a saturated service leaves the card at its step, with no message for the owner', async () => {
  const gh = fakeGh({ issues: [{ number: 3, body: 'Ma demande', labels: [L.feature, L.specReview] }], prs: [] });
  const { relay } = make(gh, [529]);
  await relay.handle(go(3));
  assert.ok(!gh.calls.some((c) => c[0] === 'comment'));
  assert.deepEqual((await names(gh, 3)).filter((l) => l !== L.running), [L.feature, L.specReview, L.relaunch]);
});

test('a failed agent start is retried at the next tick once its delay has passed', async () => {
  const gh = fakeGh({ issues: [{ number: 3, body: 'Ma demande', labels: [L.feature, L.specReview] }], prs: [] });
  const { relay, clock, sent } = make(gh, [529]);
  await relay.handle(go(3));
  clock.t = MIN;
  await relay.retryLaunches();
  assert.equal(sent.length, 1, 'not due yet: nothing is sent');
  clock.t = 2 * MIN;
  await relay.retryLaunches();
  assert.equal(sent.length, 2);
  assert.equal(payloadOf(sent[1].body).stage, 'build');
  const labels = await names(gh, 3);
  assert.ok(labels.includes(L.building) && !labels.includes(L.specReview) && !labels.includes(L.relaunch));
});

test('a spec approval waits in the queue when every place is taken', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }, { number: 2, labels: [L.building] }, { number: 3, labels: [L.feature, L.specReview] }], prs: [] });
  const { relay, sent } = make(gh);
  await relay.handle(go(3));
  assert.equal(sent.length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 3 && c[2] === L.queued));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 3 && /file d'attente/.test(c[2])));
});

test('autoPick starts a bug before an older feature and says it picked the card by itself', async () => {
  const issue = (number, ...labels) => ({ number, labels, created_at: `2026-01-${String(number).padStart(2, '0')}T00:00:00Z`, user: { login: 'phoibe' } });
  const gh = fakeGh({ issues: [issue(1, L.feature), issue(2, L.bug)], prs: [] });
  const { relay, sent } = make(gh, [], { cfg: { ...config, maxParallel: 1, autoPick: true, maxQuestions: 1 } });
  await relay.dequeue();
  assert.deepEqual(sent.map((s) => { const p = payloadOf(s.body); return [p.issue, p.stage]; }), [[2, 'bugfix']]);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 2 && c.includes(L.building)));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 2 && /prise d'elle-même/.test(c[2])));
});

test('autoPick off: a free place and an open issue start nothing', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.bug], created_at: '2026-01-01T00:00:00Z' }], prs: [] });
  const { relay, sent } = make(gh, [], { cfg: { ...config, autoPick: false } });
  await relay.dequeue();
  assert.equal(sent.length, 0);
  assert.deepEqual(gh.calls, []);
});

// Issue #955: at each reading of the queue, the log says why an open request is not picked (numbers and fixed reasons).
const pickCfg = { ...config, autoPick: true, maxQuestions: 1 };
const card = (number, labels, more = {}) => ({ number, labels, title: `Titre secret ${number}`, body: '', created_at: `2026-01-${String(number).padStart(2, '0')}T00:00:00Z`, user: { login: 'phoibe' }, ...more });
const labeled = (name, login) => ({ event: 'labeled', label: { name }, actor: { login }, created_at: '2026-01-20T00:00:00Z' });
const tick = { kind: 'tick', event: 'schedule', number: null, labels: [], fromOwner: false };
const logged = (gh, cfg = pickCfg) => {
  const lines = [];
  const made = make(gh, [], { cfg, log: (line) => lines.push(String(line)) });
  // The queue's lines about the cards left aside; `about(n)`: those that name card n.
  return { ...made, lines, about: (n) => lines.filter((l) => l.startsWith('file : ') && new RegExp(`#${n}\\b`).test(l)) };
};

test('an idea of the agent, then kept by the owner, starts at the next tick when a place is free', async () => {
  const idea = card(9, [L.feature], { body: `${AGENT_MARKER}\nidée` });
  const state = { issues: [idea], prs: [] };
  const { relay, sent, about } = logged(fakeGh(state));
  await relay.handle(tick);
  assert.equal(sent.length, 0);
  assert.match(about(9).join(), /idée à trier/);
  idea.labels.push(L.kept);
  state.events = { 9: [labeled(L.kept, 'phoibe')] };
  await relay.handle(tick);
  assert.deepEqual(sent.map((s) => payloadOf(s.body).issue), [9]);
});

test('the same kept idea with every place taken is not started, and the log names the cards that hold the places', async () => {
  const idea = card(9, [L.feature, L.kept], { body: `${AGENT_MARKER}\nidée` });
  const run = async (...others) => {
    const got = logged(fakeGh({ issues: [...others, idea], prs: [], events: { 2: [labeled(L.queued, 'phoibe')], 9: [labeled(L.kept, 'phoibe')] } }));
    await got.relay.handle(tick);
    assert.ok(!got.sent.some((s) => payloadOf(s.body).issue === 9));
    return got.lines.filter((l) => l.startsWith('file : ')).join('\n');
  };
  assert.match(await run(card(1, [L.feature, L.building]), card(2, [L.bug, L.building])), /construction #1, #2$/);
  assert.match(await run(card(1, [L.feature, L.building]), card(2, [L.feature, L.autoPicked, L.grilling])), /construction #1 ; .*réponse #2$/);
  // The queue itself takes the last place: the card just started is named too.
  assert.match(await run(card(1, [L.feature, L.building]), card(2, [L.feature, L.queued])), /construction #1, #2$/);
});

test('each reason that leaves a request aside is logged with its number, never a title nor a name', async () => {
  const issues = [
    card(1, [L.feature], { body: `${AGENT_MARKER}\nidée` }),
    card(2, [L.feature, L.kept], { body: `${AGENT_MARKER}\nidée` }),
    card(3, [L.bug], { user: { login: 'stranger' }, author_association: 'NONE' }),
    card(4, [L.feature, L.noPick]),
    card(5, [L.bug]),
    card(6, [L.feature, L.autoPicked, L.grilling]),
    card(7, [L.feature]),
    card(8, [L.bug]), card(10, [L.bug]),
  ];
  const pr = card(50, [L.checks], { pull_request: {}, body: 'Closes #5' });
  const gh = fakeGh({ issues: [...issues, pr], prs: [], events: { 2: [labeled(L.kept, 'triager')] } });
  const { relay, sent, lines, about } = logged(gh, { ...pickCfg, maxParallel: 2 });
  await relay.dequeue();
  assert.deepEqual(sent.map((s) => payloadOf(s.body).issue), [8]);
  const reasons = { 1: /idée à trier/, 3: /auteur extérieur/, 4: new RegExp(L.noPick), 5: /modification déjà ouverte/, 10: /plus de place/ };
  for (const [n, reason] of Object.entries(reasons)) {
    assert.equal(about(n).length, 1, `one line for #${n}`);
    assert.match(about(n)[0], reason);
  }
  assert.deepEqual([about(6), about(8)], [[], []], 'neither a card in progress nor the one just picked');
  assert.doesNotMatch(lines.filter((l) => l.startsWith('file : ')).join('\n'), /Titre secret|stranger|triager|phoibe/);
  // With a place left, the last two reasons: « Garder » from someone who may not, and the questions already waiting.
  const roomy = logged(fakeGh({ issues: [issues[1], issues[5], issues[6]], prs: [], events: { 2: [labeled(L.kept, 'triager')] } }), { ...pickCfg, maxParallel: 5 });
  await roomy.relay.dequeue();
  assert.equal(roomy.sent.length, 0);
  assert.match(roomy.about(2).join(), /« Garder »/);
  assert.match(roomy.about(7).join(), /limite des questions/);
});

test('autoPick off is said in the log', async () => {
  const { relay, lines } = logged(fakeGh({ issues: [card(1, [L.bug])], prs: [] }), { ...pickCfg, autoPick: false });
  await relay.dequeue();
  assert.ok(lines.some((l) => /prise automatique éteinte/.test(l)));
});

test('a pick that fails to start says why the next requests are not taken', async () => {
  const gh = fakeGh({ issues: [card(1, [L.bug]), card(2, [L.bug])], prs: [] });
  const lines = [];
  const { relay } = make(gh, [401], { cfg: pickCfg, log: (line) => lines.push(String(line)) });
  await relay.dequeue();
  assert.ok(lines.some((l) => /^file : #2 .*lancement/.test(l)));
});

test('a queued card that fails to start is named as the reason nothing else is taken', async () => {
  const gh = fakeGh({ issues: [card(1, [L.feature, L.queued]), card(2, [L.bug])], prs: [], events: { 1: [labeled(L.queued, 'phoibe')] } });
  const lines = [];
  const { relay, sent } = make(gh, [401], { cfg: pickCfg, log: (line) => lines.push(String(line)) });
  await relay.dequeue();
  assert.equal(sent.length, 1);
  assert.ok(lines.some((l) => /^file : .*lancement de #1\b/.test(l)));
});
