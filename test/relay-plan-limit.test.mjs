// Issue #633: Claude refuses a model because the plan is full. The relay sets the card aside, alerts the owner once,
// pauses every automatic launch, and starts the cards again at the end time or on the owner's answer.
import { test } from 'node:test';
import { withLabelEvents } from './label-events.mjs';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L, SESSION_MARKER, AGENT_MARKER } from '../scripts/lib/labels.mjs';
import { readRelaunch, relaunchLine } from '../scripts/lib/relaunch.mjs';
import { markPlanLimit, stopForPlanLimit, readPlanLimitNote, projectKey } from '../agent/scripts/plan-limit.mjs';

const MIN = 60_000;
const T0 = Date.parse('2026-11-28T14:30:00Z');
const UNTIL = Date.parse('2026-11-28T17:00:00Z');
const iso = (t) => new Date(t).toISOString();
const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: true, checks: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', FACTORY_ROUTINE_TOKEN: 'tok' };
const quiet = () => {};
const payloadOf = (body) => JSON.parse(JSON.parse(body).text.split('\n\n').slice(1).join('\n\n'));
const b64 = (o) => ({ content: Buffer.from(JSON.stringify(o)).toString('base64') });
const HUB = { v: 1, since: iso(T0), until: UNTIL, scope: 'model', family: 'fable', first: { repo: 'phoibe/app', issue: 7 } };

// The fake GitHub of test/relay-relaunch.test.mjs, plus label events stamped with the clock, comments kept, and
// `request` serving the owner's settings and the hub (state.hub; state.hubFails: the read is refused).
function fakeGh(state, clock) {
  const calls = [];
  let id = 100;
  state.comments ||= {};
  state.events ||= {};
  const find = (n) => state.issues.find((i) => i.number === n) || state.prs.find((p) => p.number === n);
  const event = (n, kind, name) => (state.events[n] ||= []).push({ id: ++id, event: kind, label: { name }, created_at: iso(clock.t), issue: { number: n } });
  return {
    calls,
    getIssue: async (n) => { const i = find(n); return i && { state: i.open === false ? 'closed' : 'open', ...i, labels: (i.labels || []).map((name) => ({ name })) }; },
    updateIssue: async (n, patch) => { calls.push(['update', n]); Object.assign(find(n), patch); },
    getRepo: async () => ({ default_branch: 'main' }),
    dispatch: async (wf, ref, inputs) => calls.push(['dispatch', wf, ref, inputs]),
    react: async () => {},
    getPr: async (n) => { const p = state.prs.find((x) => x.number === n); return p && { state: p.open === false ? 'closed' : 'open', ...p }; },
    listPulls: async () => state.prs.filter((p) => p.open !== false),
    listClosedPulls: async () => [],
    listIssues: async ({ labels }) => [...state.issues, ...state.prs.map((p) => ({ ...p, pull_request: {} }))]
      .filter((i) => i.open !== false && (i.labels || []).includes(labels)).map((i) => ({ ...i, labels: i.labels.map((name) => ({ name })) })),
    listOpenIssues: async () => [...state.issues, ...state.prs.map((p) => ({ ...p, pull_request: {} }))]
      .filter((i) => i.open !== false).map((i) => ({ ...i, labels: (i.labels || []).map((name) => ({ name })) })),
    // The factory's states (lib/github.mjs getState): the phone alerts already sent, the stuck cards' clocks.
    getState: async (name) => (state.refs ||= {})[name] ?? null,
    setState: async (name, value) => { state.refs ||= {}; if (value) state.refs[name] = value; else delete state.refs[name]; },
    listComments: async (n) => state.comments[n] || [],
    listEvents: async (n) => withLabelEvents([...state.issues, ...state.prs].find((i) => i.number === n)?.labels, state.events[n]),
    comment: async (n, body) => {
      calls.push(['comment', n, body]);
      const c = { id: ++id, body, user: { login: 'github-actions[bot]' }, created_at: iso(clock.t) };
      (state.comments[n] ||= []).push(c);
      return c;
    },
    updateComment: async (cid, body) => { for (const list of Object.values(state.comments)) for (const c of list) if (c.id === cid) c.body = body; },
    closeIssue: async (n) => { calls.push(['close', n]); find(n).open = false; },
    closePr: async (n) => { calls.push(['closePr', n]); find(n).open = false; },
    addLabels: async (n, ls) => {
      calls.push(['add', n, ...ls]);
      const i = find(n);
      for (const l of ls) if (!(i.labels || []).includes(l)) event(n, 'labeled', l);
      i.labels = [...new Set([...(i.labels || []), ...ls])];
    },
    removeLabel: async (n, l) => {
      calls.push(['remove', n, l]);
      const i = find(n);
      if (i && (i.labels || []).includes(l)) { event(n, 'unlabeled', l); i.labels = i.labels.filter((x) => x !== l); }
    },
    request: async (method, path) => {
      calls.push(['request', method, path]);
      if (path.includes('/settings.json')) return b64({ models: { plan: 'fable', review: 'fable' } });
      if (path === '/repos/phoibe/factory/contents/pause.json?ref=claude/factory-pause') {
        if (state.hubFails) throw new Error(`GET ${path} -> 403 Forbidden`);
        return state.hub ? b64(state.hub) : null;
      }
      return null;
    },
  };
}

// The routine answers each launch with the next entry: a status, or { status, text }. ntfy alerts are counted apart.
function routine(answers) {
  const left = [...answers];
  const sent = [];
  const alerts = [];
  const fetchImpl = async (url, init) => {
    if (String(url).startsWith('https://ntfy.sh')) { alerts.push(JSON.parse(init.body)); return { ok: true, status: 200 }; }
    sent.push(init);
    const a = left.length ? left.shift() : 200;
    const { status, text } = typeof a === 'object' ? a : { status: a, text: 'busy' };
    return { ok: status === 200, status, text: async () => text, json: async () => ({}) };
  };
  return { fetchImpl, sent, alerts };
}

const make = (state, { answers = [], at = T0, env: extraEnv = {}, conf = {} } = {}) => {
  const clock = { t: at };
  const gh = fakeGh(state, clock);
  const r = routine(answers);
  const relay = createRelay({ gh, repo: 'phoibe/app', config: { ...config, ...conf }, env: { ...env, ...extraEnv }, fetchImpl: r.fetchImpl, log: quiet, now: () => clock.t, sleep: async () => {} });
  return { relay, gh, clock, sent: r.sent, alerts: r.alerts };
};

// What the agent leaves when it stops on the limit (Task 3): the note on its « Dernier lancement » comment, and its
// lock taken 10 minutes before.
const note = (over = {}) => ({ at: iso(T0), stage: 'build', issue: 7, pr: null, scope: 'model', family: 'fable', until: UNTIL, first: true, firstCard: { repo: 'phoibe/app', issue: 7 }, hubSince: iso(T0), ...over });
const sessionComment = (n) => ({ id: 9000 + n.issue * 10 + (n.pr ? 1 : 0), user: { login: 'phoibe' }, body: markPlanLimit(`${SESSION_MARKER}\n${AGENT_MARKER}\nDernier lancement de l'agent : **Construction**.`, n) });
const lockEvent = (t) => [{ id: 1, event: 'labeled', label: { name: L.running }, created_at: iso(t) }];
// A building card whose agent was stopped by the limit (its lock already removed by the agent).
function stopped(state, n, over = {}) {
  const nt = note({ issue: n, ...over });
  state.issues.push({ number: n, body: `Demande ${n}`, labels: [L.feature, L.building], created_at: '2026-11-01' });
  state.comments[n] = [sessionComment(nt)];
  state.events[n] = lockEvent(Date.parse(nt.at) - 10 * MIN);
  return nt;
}
const unlabeled = (n, kind = 'issue') => ({ kind, event: kind === 'pr' ? 'pull_request' : 'issues', action: 'unlabeled', removedLabel: L.running, number: n, labels: [], fromOwner: true });
const said = (n, text, labels = []) => ({ kind: 'issue', event: 'issue_comment', action: 'created', number: n, labels, text, fromOwner: true });
const labelsOf = async (gh, n) => (await gh.getIssue(n)).labels.map((l) => l.name).filter((l) => l !== L.running);
const stateOf = async (gh, n) => readRelaunch((await gh.getIssue(n)).body);
const comments = (gh, n, re) => gh.calls.filter((c) => c[0] === 'comment' && c[1] === n && (!re || re.test(c[2])));

test('an agent stopped by the plan limit: its card leaves « en cours » and is set aside with the message naming Fable and its roles', async () => {
  const state = { issues: [], prs: [], comments: {}, events: {}, hub: HUB };
  stopped(state, 7);
  const { relay, gh, sent } = make(state, { at: T0 + MIN });
  const { action } = await relay.handle(unlabeled(7));
  assert.equal(action.type, 'plan-limit');
  const st = await stateOf(gh, 7);
  assert.equal(st.planLimit.first, true);
  assert.equal(st.planLimit.until, UNTIL);
  assert.equal(st.next, UNTIL);
  assert.equal(st.place, true, 'a build keeps its place');
  assert.deepEqual([st.stage, st.issue, st.extra.relaunch, st.extra.planLimit], ['build', 7, true, iso(T0)]);
  const labels = await labelsOf(gh, 7);
  assert.ok(labels.includes(L.blocked) && labels.includes(L.relaunch));
  const posted = comments(gh, 7);
  assert.equal(posted.length, 1);
  assert.ok(posted[0][2].startsWith(AGENT_MARKER));
  assert.ok(posted[0][2].includes('**Fable**, utilisé pour « Réfléchir »'));
  assert.ok(posted[0][2].includes('Message automatique de la software factory'));
  assert.equal(sent.length, 0, 'nothing is launched');
});

test('the same run\'s issue and PR events give one set-aside and one message', async () => {
  const state = { issues: [], prs: [], comments: {}, events: {}, hub: HUB };
  const nt = stopped(state, 7, { stage: 'fix-checks', pr: 10 });
  state.prs.push({ number: 10, body: 'Closes #7', head: { sha: 'a' }, labels: [L.fixing, L.pending] });
  state.comments[10] = [sessionComment(nt)];
  state.events[10] = lockEvent(T0 - 10 * MIN);
  const { relay, gh, alerts } = make(state, { at: T0 + MIN, env: { NTFY_TOPIC: 'topic' } });
  await relay.handle(unlabeled(10, 'pr'));
  await relay.handle(unlabeled(7));
  assert.equal(comments(gh, 7, /Limite du forfait atteinte/).length + comments(gh, 10, /Limite du forfait atteinte/).length, 1);
  assert.equal(gh.calls.filter((c) => c[0] === 'update' && c[1] === 7).length, 1, 'written once');
  const st = await stateOf(gh, 7);
  assert.deepEqual([st.stage, st.pr], ['fix-checks', 10]);
  const copy = readRelaunch((await gh.getPr(10)).body);
  assert.deepEqual([copy.of, copy.next, copy.planLimit.first], [7, UNTIL, true]);
  assert.ok(state.prs[0].labels.includes(L.relaunch));
  assert.ok(!state.prs[0].labels.includes(L.pending), 'its waiting mark is removed');
  assert.equal(alerts.length, 1);
});

test('another card touched by the same limit gets the short message and no phone alert', async () => {
  const state = { issues: [], prs: [], comments: {}, events: {}, hub: HUB };
  stopped(state, 7);
  stopped(state, 8, { at: iso(T0 + 5 * MIN), first: false });
  const { relay, gh, alerts, clock } = make(state, { at: T0 + MIN, env: { NTFY_TOPIC: 'topic' } });
  await relay.handle(unlabeled(7));
  assert.equal(alerts.length, 1, 'the first card rings');
  clock.t = T0 + 6 * MIN;
  await relay.handle(unlabeled(8));
  assert.equal(alerts.length, 1, 'no new alert');
  const short = comments(gh, 8);
  assert.equal(short.length, 1);
  assert.ok(short[0][2].includes("Limite du forfait atteinte (voir la carte #7) : j'ai arrêté cette tâche, elle reprendra avec les autres. Rien à faire de votre côté."));
  assert.equal((await stateOf(gh, 8)).planLimit.first, false);
});

test('during the pause nothing new starts: no queued card, no auto-pick, no relaunch of a stopped card, no fix', async () => {
  const state = { issues: [
    { number: 2, body: '', labels: [L.feature, L.queued], created_at: '2026-01-01' },
    { number: 3, body: '', labels: [L.feature], created_at: '2026-01-02', title: 'x' },
    { number: 4, body: '', labels: [L.feature, L.building, L.running], created_at: '2026-01-03' },
    { number: 1, body: 'feature', labels: [L.feature, L.building], created_at: '2026-01-04' },
  ], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }], comments: { 10: [] }, events: { 4: lockEvent(T0 - 4 * 60 * MIN) }, hub: HUB };
  const { relay, gh, sent } = make(state, { at: T0 + MIN, conf: { maxParallel: 5, autoPick: true } });
  await relay.dequeue();
  await relay.handle({ kind: 'tick', event: 'schedule', number: null, labels: [], fromOwner: false });
  await relay.report({ result: 'failure', pr: 10 });
  assert.equal(sent.length, 0);
  const fix = await stateOf(gh, 1);
  assert.equal(fix.stage, 'fix-checks');
  assert.equal(fix.planLimit.held, true);
  assert.equal(fix.next, UNTIL);
  assert.ok(!(await labelsOf(gh, 1)).includes(L.blocked));
  assert.equal(comments(gh, 1, /Limite du forfait/).length, 0, 'no message for a held fix');
});

test('an owner message on another card launches normally during the pause', async () => {
  const state = { issues: [{ number: 3, body: '', labels: [L.feature, L.specReview] }], prs: [], comments: {}, events: {}, hub: HUB };
  stopped(state, 7);
  const { relay, sent } = make(state, { at: T0 + MIN });
  await relay.handle(unlabeled(7));
  await relay.handle(said(3, 'go', [L.feature, L.specReview]));
  assert.equal(sent.length, 1);
  assert.equal(payloadOf(sent[0].body).issue, 3);
});

test('at the end time the set-aside cards start again oldest first, then the queue', async () => {
  const state = { issues: [{ number: 9, body: '', labels: [L.feature, L.queued], created_at: '2026-01-01' }], prs: [], comments: {}, events: {}, hub: HUB };
  stopped(state, 8, { at: iso(T0 + 5 * MIN), first: false });
  stopped(state, 7);
  const { relay, gh, sent, clock } = make(state, { at: T0 + 6 * MIN, conf: { maxParallel: 3 } });
  await relay.handle(unlabeled(7));
  await relay.handle(unlabeled(8));
  await relay.retryLaunches();
  assert.equal(sent.length, 0, 'not before the end');
  clock.t = UNTIL;
  await relay.retryLaunches();
  await relay.dequeue();
  assert.deepEqual(sent.map((s) => payloadOf(s.body).issue), [7, 8, 9]);
  for (const s of sent.slice(0, 2)) {
    const p = payloadOf(s.body);
    assert.equal(p.relaunch, true);
    assert.equal(p.planLimit, iso(T0));
  }
  for (const n of [7, 8]) {
    assert.ok(!(await labelsOf(gh, n)).includes(L.blocked));
    assert.equal(await stateOf(gh, n), null);
  }
});

test('the first card with no end time waits for the owner, the others start once the pause is over', async () => {
  const state = { issues: [], prs: [], comments: {}, events: {}, hub: { ...HUB, until: null } };
  stopped(state, 7, { until: null });
  stopped(state, 8, { until: null, at: iso(T0 + 5 * MIN), first: false });
  const { relay, gh, sent, clock } = make(state, { at: T0 + 6 * MIN });
  await relay.handle(unlabeled(7));
  await relay.handle(unlabeled(8));
  clock.t = T0 + 12 * 60 * MIN;
  await relay.retryLaunches();
  assert.equal(sent.length, 0);
  clock.t = T0 + 24 * 60 * MIN + 6 * MIN;
  await relay.retryLaunches();
  assert.deepEqual(sent.map((s) => payloadOf(s.body).issue), [8]);
  assert.ok((await stateOf(gh, 7)).planLimit, 'the first still waits');
});

test('the owner\'s answer on a set-aside card starts it at once with the others behind it', async () => {
  const state = { issues: [], prs: [], comments: {}, events: {}, hub: HUB };
  stopped(state, 7);
  stopped(state, 8, { at: iso(T0 + 5 * MIN), first: false });
  const { relay, gh, sent, clock } = make(state, { at: T0 + 6 * MIN });
  await relay.handle(unlabeled(7));
  await relay.handle(unlabeled(8));
  clock.t = T0 + 30 * MIN;
  const { action } = await relay.handle(said(7, 'réessaie', await labelsOf(gh, 7)));
  assert.equal(action.type, 'relaunch');
  assert.deepEqual(sent.map((s) => payloadOf(s.body).issue), [7, 8]);
});

test('once the pause is over, a first card still waiting for the owner does not hold the queue', async () => {
  const state = { issues: [{ number: 9, body: '', labels: [L.feature, L.queued], created_at: '2026-01-01' }], prs: [], comments: {}, events: {}, hub: { ...HUB, until: null } };
  stopped(state, 7, { until: null });
  const { relay, sent, clock } = make(state, { at: T0 + MIN });
  await relay.handle(unlabeled(7));
  assert.equal(sent.length, 0);
  clock.t = T0 + 25 * 60 * MIN;
  await relay.dequeue();
  assert.deepEqual(sent.map((s) => payloadOf(s.body).issue), [9]);
});

test('closing a set-aside card closes it and nothing starts it again', async () => {
  const state = { issues: [], prs: [], comments: {}, events: {}, hub: HUB };
  stopped(state, 7);
  const { relay, gh, sent, clock } = make(state, { at: T0 + MIN });
  await relay.handle(unlabeled(7));
  await relay.handle(said(7, 'fermer', await labelsOf(gh, 7)));
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 7));
  clock.t = UNTIL + MIN;
  await relay.retryLaunches();
  await relay.dequeue();
  assert.equal(sent.length, 0);
});

test('a set-aside build keeps its place and is not counted as a stop before finishing', async () => {
  const state = { issues: [{ number: 3, body: '', labels: [L.feature, L.specReview] }], prs: [], comments: {}, events: {}, hub: HUB };
  stopped(state, 7);
  const { relay, gh, sent, clock } = make(state, { at: T0 + MIN, conf: { maxParallel: 1 } });
  await relay.handle(unlabeled(7));
  const { action } = await relay.handle(said(3, 'go', [L.feature, L.specReview]));
  assert.equal(action.type, 'queue', 'the set-aside build holds the only place');
  clock.t = UNTIL;
  await relay.retryLaunches();
  assert.equal(sent.length, 1);
  // The resumed agent dies without a word: its lock is released (R3), then the stuck-card detector relaunches it once,
  // an hour later (issue #792), never « deux fois ».
  const tick = { kind: 'tick', event: 'schedule', number: null, labels: [], fromOwner: false };
  for (const m of [151, 156, 217]) { clock.t = UNTIL + m * MIN; await relay.handle(tick); }
  assert.equal(payloadOf(sent[1].body).issue, 7);
  assert.equal(comments(gh, 7, /s'était arrêté sans finir/).length, 1);
  assert.ok(!(await labelsOf(gh, 7)).includes(L.blocked));
});

test('a launch the routine refuses because the plan is full is set aside at once, without 3-hour retries', async () => {
  const state = { issues: [{ number: 3, body: 'Ma demande', labels: [L.feature, L.specReview] }], prs: [], comments: {}, events: {} };
  const { relay, gh } = make(state, { at: T0, answers: [{ status: 429, text: "You've hit your weekly limit · resets Nov 30, 9am (Europe/Paris)" }] });
  await relay.handle(said(3, 'go', [L.feature, L.specReview]));
  const st = await stateOf(gh, 3);
  assert.equal(st.planLimit.scope, 'all');
  assert.equal(st.planLimit.first, true);
  assert.equal(st.planLimit.until, Date.parse('2026-11-30T08:00:00Z'));
  assert.equal(st.failures, undefined, 'no #383 schedule');
  assert.equal(st.stage, 'build');
  const labels = await labelsOf(gh, 3);
  assert.ok(labels.includes(L.blocked) && labels.includes(L.relaunch));
  assert.ok(!(await gh.getIssue(3)).labels.some((l) => l.name === L.running));
  assert.equal(comments(gh, 3, /Tous les moteurs sont concernés/).length, 1);
});

test('a saturated service still gets « Relance prévue » retries', async () => {
  const state = { issues: [{ number: 3, body: 'Ma demande', labels: [L.feature, L.specReview] }], prs: [], comments: {}, events: {} };
  const { relay, gh } = make(state, { at: T0, answers: [529] });
  await relay.handle(said(3, 'go', [L.feature, L.specReview]));
  const st = await stateOf(gh, 3);
  assert.equal(st.planLimit, undefined);
  assert.equal(st.failures, 1);
  assert.equal(st.next, T0 + 2 * MIN);
  assert.match(relaunchLine(st, 'Europe/Paris', T0), /^Relance prévue à /);
  assert.ok(!(await labelsOf(gh, 3)).includes(L.blocked));
});

// ---- Fix round 1 ----

test('during the pause a spec published without validation does not start its build', async () => {
  const state = { issues: [{ number: 5, body: 'Ma demande', labels: [L.feature, L.specReview, L.autoGo] }], prs: [], comments: {}, events: {}, hub: HUB };
  const { relay, gh, sent, clock } = make(state, { at: T0 + MIN });
  await relay.handle({ ...unlabeled(5), fromOwner: false });
  assert.equal(sent.length, 0);
  const st = await stateOf(gh, 5);
  assert.equal(st.stage, 'build');
  assert.equal(st.planLimit.held, true);
  assert.ok((await labelsOf(gh, 5)).includes(L.relaunch));
  clock.t = UNTIL;
  await relay.retryLaunches();
  assert.deepEqual(sent.map((s) => payloadOf(s.body).stage), ['build'], 'it starts once the pause is over');
  assert.ok((await labelsOf(gh, 5)).includes(L.building));
});

test('refused again after the owner\'s answer: the card is a new first card, with the full message and a new alert', async () => {
  const state = { issues: [], prs: [], comments: {}, events: {}, hub: { ...HUB, until: null } };
  stopped(state, 7, { until: null });
  const { relay, gh, alerts, sent, clock } = make(state, { at: T0 + MIN, env: { NTFY_TOPIC: 'topic' }, answers: [{ status: 429, text: 'Claude AI usage limit reached' }] });
  await relay.handle(unlabeled(7));
  assert.equal(alerts.length, 1);
  clock.t = T0 + 30 * MIN;
  await relay.handle(said(7, 'réessaie', await labelsOf(gh, 7)));
  assert.equal(sent.length, 1, 'the routine was asked');
  const st = await stateOf(gh, 7);
  assert.equal(st.planLimit.first, true, 'it keeps its first flag');
  assert.equal(st.planLimit.at, iso(T0 + 30 * MIN));
  const posted = comments(gh, 7, /Limite du forfait atteinte/);
  assert.equal(posted.length, 2);
  assert.ok(posted[1][2].includes("Claude refuse pour l'instant"), 'the full message');
  assert.ok(!posted[1][2].includes('voir la carte #7'));
  assert.equal(alerts.length, 2, 'the phone rings again');
});

// ---- Fix round 2 ----

for (const event of ['pull_request_review', 'issue_comment']) {
  test(`an owner remark on a PR in visual review (${event}) starts its fix during the pause`, async () => {
    const state = { issues: [{ number: 5, body: 'Ma demande', labels: [L.feature, L.building], created_at: '2026-11-01' }], prs: [{ number: 10, body: 'Closes #5', head: { sha: 'a', ref: 'claude/issue-5' }, labels: [L.visualReview] }], comments: { 10: [] }, events: {}, hub: HUB };
    const { relay, sent } = make(state, { at: T0 + MIN });
    await relay.handle({ kind: 'pr', event, action: event === 'pull_request_review' ? 'submitted' : 'created', number: 10, labels: [L.visualReview], text: 'le bouton est trop petit', fromOwner: true });
    assert.equal(sent.length, 1);
    assert.equal(payloadOf(sent[0].body).pr, 10);
  });
}

test('the hub cannot be read: the project\'s own set-aside cards still pause it', async () => {
  const state = { issues: [{ number: 9, body: '', labels: [L.feature, L.queued], created_at: '2026-01-01' }], prs: [], comments: {}, events: {}, hubFails: true };
  stopped(state, 7, { hubSince: null });
  const { relay, gh, sent, clock } = make(state, { at: T0 + MIN, conf: { maxParallel: 3 } });
  await relay.handle(unlabeled(7));
  assert.ok((await stateOf(gh, 7)).planLimit);
  await relay.dequeue();
  assert.equal(sent.length, 0);
  clock.t = UNTIL;
  await relay.retryLaunches();
  await relay.dequeue();
  assert.deepEqual(sent.map((s) => payloadOf(s.body).issue), [7, 9]);
});

// ---- Final review ----

test('the pause ended in the hub by another project: this project\'s set-aside cards start again, then its queue', async () => {
  // Card #8 of this project and card #12 of phoibe/other were stopped by the same limit. The owner answered on #12:
  // its resumed agent wrote `endedAt` in the hub (spec point 6: « la pause se termine pour toute la factory »).
  const hub = { ...HUB, first: { repo: 'phoibe/other', issue: 12 } };
  const state = { issues: [{ number: 9, body: '', labels: [L.feature, L.queued], created_at: '2026-01-01' }], prs: [], comments: {}, events: {}, hub };
  stopped(state, 8, { at: iso(T0 + 5 * MIN), first: false, firstCard: { repo: 'phoibe/other', issue: 12 } });
  const { relay } = make(state, { at: T0 + 6 * MIN, conf: { maxParallel: 3 } });
  await relay.handle(unlabeled(8));
  state.hub = { ...hub, endedAt: iso(T0 + 31 * MIN) };
  const { relay: later, gh, sent } = make(state, { at: T0 + 40 * MIN, conf: { maxParallel: 3 } });
  await later.retryLaunches();
  await later.dequeue();
  assert.deepEqual(sent.map((s) => payloadOf(s.body).issue), [8, 9]);
  assert.ok(!(await labelsOf(gh, 8)).includes(L.blocked));
});

test('a card set aside after the hub\'s pause ended still pauses its project (a new limit the agent could not record)', async () => {
  const state = { issues: [{ number: 9, body: '', labels: [L.feature, L.queued], created_at: '2026-01-01' }], prs: [], comments: {}, events: {}, hub: { ...HUB, endedAt: iso(T0 + 31 * MIN) } };
  stopped(state, 8, { at: iso(T0 + 35 * MIN), hubSince: null, firstCard: { repo: 'phoibe/app', issue: 8 } });
  const { relay, sent } = make(state, { at: T0 + 36 * MIN, conf: { maxParallel: 3 } });
  await relay.handle(unlabeled(8));
  await relay.retryLaunches();
  await relay.dequeue();
  assert.equal(sent.length, 0);
});

test('the agent cannot write the hub: two cards of a project refused by the same limit ring once, the second gets the short message', async () => {
  const http = (c) => Object.assign(new Error(`HTTP ${c}`), { stderr: `gh: error (HTTP ${c})` });
  const posted = {};
  // GitHub as the agent sees it: the hub is absent and its writes are refused (phoibe/factory not among its repositories).
  const agentGh = (args) => {
    const path = args.find((a, i) => i > 0 && !a.startsWith('-') && !String(args[i - 1]).startsWith('-'));
    const method = args.includes('-X') ? args[args.indexOf('-X') + 1] : 'GET';
    if (path.includes('pause.json') && method === 'GET') throw http(404);
    if (path.includes('pause.json') || path.includes('git/ref')) throw http(403);
    if (/comments\?per_page/.test(path)) return '[]';
    if (method === 'POST' && /issues\/(\d+)\/comments$/.test(path)) posted[/issues\/(\d+)/.exec(path)[1]] = args.find((a) => a.startsWith('body=')).slice(5);
    return '{}';
  };
  const limit = { scope: 'model', family: 'fable', until: UNTIL };
  for (const [issue, t] of [[7, T0], [8, T0 + 5 * MIN]]) {
    stopForPlanLimit({ limit, run: { repo: 'phoibe/app', issue, pr: null, stage: 'build' }, gh: agentGh, git: () => 'main', now: t });
  }
  const state = { issues: [], prs: [], comments: {}, events: {}, hub: null };
  stopped(state, 7, readPlanLimitNote(posted[7]));
  stopped(state, 8, readPlanLimitNote(posted[8]));
  const { relay, gh, alerts, clock } = make(state, { at: T0 + MIN, env: { NTFY_TOPIC: 'topic' } });
  await relay.handle(unlabeled(7));
  clock.t = T0 + 6 * MIN;
  await relay.handle(unlabeled(8));
  assert.equal(alerts.length, 1, 'one alert for the project');
  assert.equal(comments(gh, 8, /Claude refuse pour l'instant/).length, 0);
  assert.equal(comments(gh, 8, /voir la carte #7\)/).length, 1);
  const st = await stateOf(gh, 8);
  assert.equal(st.planLimit.first, false);
  assert.deepEqual(st.planLimit.firstCard, { repo: 'phoibe/app', issue: 7 });
});

// ---- Review round 2 ----

test('the agent\'s hub write lands but gh reports a timeout: the card stays the first card, rings once, gets the full message', async () => {
  const posted = {};
  let stored = null;
  // GitHub as the agent sees it: the hub PUT is applied, but gh gets no answer in time (spawnSync ETIMEDOUT).
  const agentGh = (args) => {
    const path = args.find((a, i) => i > 0 && !a.startsWith('-') && !String(args[i - 1]).startsWith('-'));
    const method = args.includes('-X') ? args[args.indexOf('-X') + 1] : 'GET';
    if (path.includes('pause.json') && method === 'GET') {
      if (!stored) throw Object.assign(new Error('HTTP 404'), { stderr: 'gh: Not Found (HTTP 404)' });
      return JSON.stringify({ content: Buffer.from(stored).toString('base64'), sha: 'abc' });
    }
    if (path.includes('pause.json') && method === 'PUT') {
      stored = Buffer.from(args.find((a) => a.startsWith('content=')).slice(8), 'base64').toString('utf8');
      throw Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' });
    }
    if (path.includes('git/ref')) return JSON.stringify({ object: { sha: 'm' } });
    if (/comments\?per_page/.test(path)) return '[]';
    if (method === 'POST' && /issues\/(\d+)\/comments$/.test(path)) posted[/issues\/(\d+)/.exec(path)[1]] = args.find((a) => a.startsWith('body=')).slice(5);
    return '{}';
  };
  const r7 = stopForPlanLimit({ limit: { scope: 'model', family: 'fable', until: null }, run: { repo: 'phoibe/app', issue: 7, pr: null, stage: 'build' }, gh: agentGh, git: () => 'main', now: T0 });
  assert.equal(r7.hubSince ?? null, null, 'the agent believes the hub unwritten');
  assert.deepEqual(JSON.parse(stored).first, { key: projectKey('phoibe/app'), issue: 7 }, 'but the hub names this card');
  const state = { issues: [], prs: [], comments: {}, events: {}, hub: JSON.parse(stored) };
  stopped(state, 7, readPlanLimitNote(posted[7]));
  const { relay, gh, alerts } = make(state, { at: T0 + MIN, env: { NTFY_TOPIC: 'topic' } });
  await relay.handle(unlabeled(7));
  assert.equal(alerts.length, 1);
  assert.equal(comments(gh, 7, /Claude refuse pour l'instant/).length, 1);
  assert.equal(comments(gh, 7, /voir la carte #7\)/).length, 0);
  assert.equal((await stateOf(gh, 7)).planLimit.first, true);
});

test('the owner answers on a card that is not the first, end time unknown: the first card starts behind it', async () => {
  const state = { issues: [], prs: [], comments: {}, events: {}, hub: { ...HUB, until: null } };
  stopped(state, 7, { until: null });
  stopped(state, 8, { at: iso(T0 + 5 * MIN), until: null, first: false });
  const { relay } = make(state, { at: T0 + 6 * MIN, conf: { maxParallel: 3 } });
  await relay.handle(unlabeled(7));
  await relay.handle(unlabeled(8));
  const { relay: later, gh, sent } = make(state, { at: T0 + 20 * MIN, conf: { maxParallel: 3 } });
  await later.handle(said(8, 'réessaie', await labelsOf(gh, 8)));
  assert.deepEqual(sent.map((s) => payloadOf(s.body).issue), [8, 7]);
});

test('the owner answered in another project (hub ended), end time unknown: this project\'s first card starts again', async () => {
  const state = { issues: [], prs: [], comments: {}, events: {}, hub: { ...HUB, until: null } };
  stopped(state, 7, { until: null });
  const { relay } = make(state, { at: T0 + MIN });
  await relay.handle(unlabeled(7));
  state.hub = { ...state.hub, endedAt: iso(T0 + 30 * MIN) };
  const { relay: later, sent } = make(state, { at: T0 + 40 * MIN });
  await later.retryLaunches();
  assert.deepEqual(sent.map((s) => payloadOf(s.body).issue), [7]);
});

test('the hub\'s pause ends at its 24 h cap or its end time: a card of this project set aside before then starts again', async () => {
  for (const [hub, joined, at] of [
    [{ ...HUB, until: null, first: { repo: 'phoibe/other', issue: 12 } }, { at: iso(T0 + 600 * MIN), until: null }, T0 + 1441 * MIN],
    [{ ...HUB, first: { repo: 'phoibe/other', issue: 12 } }, { at: iso(T0 + 60 * MIN), until: UNTIL }, UNTIL + MIN],
  ]) {
    const state = { issues: [{ number: 9, body: '', labels: [L.feature, L.queued], created_at: '2026-01-01' }], prs: [], comments: {}, events: {}, hub };
    stopped(state, 8, { ...joined, first: false, firstCard: hub.first });
    const { relay } = make(state, { at: Date.parse(joined.at) + MIN, conf: { maxParallel: 3 } });
    await relay.handle(unlabeled(8));
    const { relay: before, sent: none } = make(state, { at: at - 2 * MIN, conf: { maxParallel: 3 } });
    await before.retryLaunches();
    await before.dequeue();
    assert.equal(none.length, 0, 'still paused just before the end');
    const { relay: later, sent } = make(state, { at, conf: { maxParallel: 3 } });
    await later.retryLaunches();
    await later.dequeue();
    assert.deepEqual(sent.map((s) => payloadOf(s.body).issue), [8, 9]);
  }
});
