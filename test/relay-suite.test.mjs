// Issue #790: the project's « Suite complète », on the default branch's head; red opens one urgent request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suitePart, SUITE_RED_MARKER, SUITE_FIX_TITLE } from '../scripts/relay/suite.mjs';
import { eventFromPayload } from '../scripts/relay/events.mjs';

function world({ head = 'a'.repeat(40), issues = [] } = {}) {
  const states = {};
  const created = [];
  const dispatched = [];
  const continued = [];
  const failed = [];
  const started = [];
  const gh = {
    getRepo: async () => ({ default_branch: 'main' }),
    getBranch: async () => ({ object: { sha: world.head } }),
    getState: async (k) => states[k] ?? null,
    setState: async (k, v) => { if (v) states[k] = v; else delete states[k]; },
    listIssues: async () => [...issues, ...created],
    createIssue: async (title, body, labels) => { const i = { number: 100 + created.length, title, body, labels: labels.map((name) => ({ name })), user: { login: 'github-actions[bot]' } }; created.push(i); return i; },
    getIssue: async (n) => ({ number: n, state: 'open', labels: [{ name: 'factory:production' }] }),
    dispatch: async (wf, ref, inputs) => dispatched.push(inputs),
  };
  world.head = head;
  const ctx = { gh, repo: 'o/app', config: { checksMinutes: 30 }, now: () => 1000, log: () => {}, sleep: async () => {}, outputs: {},
    dequeue: async () => {}, startRedo: async (n) => started.push(n), releaseToProduction: async (n) => continued.push(n), releaseSuiteFailed: async (n) => failed.push(n) };
  Object.assign(ctx, suitePart(ctx));
  return { ctx, states, created, dispatched, continued, failed, started };
}

test("the panel's button is an event that starts the suite on main's head", async () => {
  const ev = eventFromPayload('workflow_dispatch', { inputs: { payload: '{"suite":true}' }, repository: { owner: { login: 'o' } } });
  assert.equal(ev.kind, 'suite');
  const w = world();
  await w.ctx.startSuite();
  assert.equal(w.ctx.outputs.suite, 'a'.repeat(40));
  assert.equal(w.states.suite.state, 'running');
});

test('a second ask on the same head while it runs starts nothing', async () => {
  const w = world();
  await w.ctx.startSuite();
  w.ctx.outputs.suite = undefined;
  assert.equal(await w.ctx.startSuite(), null);
  assert.equal(w.ctx.outputs.suite, undefined);
});

test('red opens one urgent bug request; red again does not open a second', async () => {
  const w = world();
  await w.ctx.startSuite();
  await w.ctx.suiteReport({ sha: 'a'.repeat(40), result: 'failure' });
  assert.equal(w.states.suite.state, 'fail');
  assert.equal(w.created.length, 1);
  assert.equal(w.created[0].title, SUITE_FIX_TITLE);
  assert.deepEqual(w.created[0].labels.map((l) => l.name).sort(), ['factory:bug', 'factory:kept', 'factory:urgent']);
  await w.ctx.startSuite();
  await w.ctx.suiteReport({ sha: 'a'.repeat(40), result: 'failure' });
  assert.equal(w.created.length, 1);
  // Review #865: opened by the factory's token, the request gets no event of its own: the factory starts it itself.
  assert.deepEqual(w.started, [100]);
});

test("an outsider's issue carrying the marker is not that request", async () => {
  const w = world({ issues: [{ number: 5, body: SUITE_RED_MARKER, user: { login: 'stranger' }, author_association: 'NONE', labels: [{ name: 'factory:bug' }] }] });
  await w.ctx.startSuite();
  await w.ctx.suiteReport({ sha: 'a'.repeat(40), result: 'failure' });
  assert.equal(w.created.length, 1);
});

test('green with a release waiting: the release goes on; red: it ends; an outage: no verdict', async () => {
  const green = world();
  await green.ctx.startSuite({ release: 7 });
  await green.ctx.suiteReport({ sha: 'a'.repeat(40), result: 'success' });
  assert.deepEqual(green.continued, [7]);
  assert.equal(green.states.suite.state, 'pass');
  const red = world();
  await red.ctx.startSuite({ release: 7 });
  await red.ctx.suiteReport({ sha: 'a'.repeat(40), result: 'failure' });
  assert.deepEqual(red.failed, [7]);
  const down = world();
  await down.ctx.startSuite({ release: 7 });
  await down.ctx.suiteReport({ sha: 'a'.repeat(40), result: 'failure', transient: true });
  assert.equal(down.states.suite, undefined);
  assert.equal(down.created.length, 0);
});

test('main moved while the suite ran for a release: it is dispatched again on the new head', async () => {
  const w = world();
  await w.ctx.startSuite({ release: 7 });
  w.ctx.releaseToProduction = async () => { await w.ctx.startSuite({ release: 7 }); };
  w.ctx.suiteReport = suitePart(w.ctx).suiteReport;
  world.head = 'b'.repeat(40);
  await w.ctx.suiteReport({ sha: 'a'.repeat(40), result: 'success' });
  assert.equal(w.dispatched.length, 1);
  assert.deepEqual(JSON.parse(w.dispatched[0].payload), { suite: { release: 7 } });
});

// Review of #790: a single failed GitHub call never loses a release waiting on the suite.
const down = () => Object.assign(new Error('GitHub 502'), { githubDown: true });

test('the suite and deploy reports are replayed by the tick after an outage', async () => {
  const { retriedLater } = await import('../scripts/relay.mjs');
  for (const c of ['suite-report', 'deploy-report']) assert.equal(retriedLater(c, down()), true, c);
});

test('a state read that fails during the report stops it for the replay, which goes on with the release', async () => {
  const w = world();
  await w.ctx.startSuite({ release: 7 });
  const getState = w.ctx.gh.getState;
  let fail = true;
  w.ctx.gh.getState = async (k) => { if (fail) { fail = false; throw down(); } return getState(k); };
  await assert.rejects(w.ctx.suiteReport({ sha: 'a'.repeat(40), result: 'success' }));
  await w.ctx.suiteReport({ sha: 'a'.repeat(40), result: 'success' });
  assert.deepEqual(w.continued, [7]);
});

test('a release that fails while it goes on after a green suite is replayed with its release, never told twice', async () => {
  const w = world();
  await w.ctx.startSuite({ release: 7 });
  let fail = true;
  w.ctx.releaseToProduction = async (n) => { if (fail) { fail = false; throw down(); } w.continued.push(n); };
  await assert.rejects(w.ctx.suiteReport({ sha: 'a'.repeat(40), result: 'success' }));
  await w.ctx.suiteReport({ sha: 'a'.repeat(40), result: 'success' });
  assert.deepEqual(w.continued, [7]);
});

test("issue #806: the relay itself starts the suite when the panel's button is pressed", async () => {
  const { createRelay } = await import('../scripts/relay.mjs');
  const states = {};
  const head = 'b'.repeat(40);
  const gh = new Proxy({
    getRepo: async () => ({ default_branch: 'main', private: true, full_name: 'o/app' }),
    getBranch: async () => ({ object: { sha: head } }),
    getState: async (k) => states[k] ?? null,
    setState: async (k, v) => { if (v) states[k] = v; else delete states[k]; },
  }, { get: (t, k) => t[k] ?? (async () => []) });
  const relay = createRelay({ gh, repo: 'o/app', config: { runner: 'claude-cloud', maxParallel: 1, stages: {}, review: { maxLoops: 3 }, checks: {} }, env: {},
    now: () => 1000, log: () => {}, sleep: async () => {} });
  const res = await relay.handle(eventFromPayload('workflow_dispatch', { inputs: { payload: '{"suite":true}' }, repository: { owner: { login: 'o' } } }));
  assert.equal(res.action.type, 'suite');
  assert.equal(res.outputs.suite, head);
  assert.equal(states.suite?.state, 'running');
});

// Issue #929: the last commit where WebKit and Firefox were played green, given to the next pass to compare with.
test('a green pass of the three browsers is remembered and given to the next pass; a Chromium only pass keeps it', async () => {
  const a = 'a'.repeat(40), b = 'b'.repeat(40), c = 'c'.repeat(40);
  const w = world({ head: a });
  await w.ctx.startSuite();
  assert.equal(w.ctx.outputs.suiteBrowsersBase, undefined);
  await w.ctx.suiteReport({ sha: a, result: 'success', browsers: 'all' });
  assert.equal(w.states.suite.browsersAt, a);
  world.head = b;
  await w.ctx.startSuite();
  assert.equal(w.ctx.outputs.suiteBrowsersBase, a);
  await w.ctx.suiteReport({ sha: b, result: 'success', browsers: 'chromium' });
  assert.equal(w.states.suite.browsersAt, a);
  world.head = c;
  await w.ctx.startSuite();
  await w.ctx.suiteReport({ sha: c, result: 'failure', browsers: 'all' });
  assert.equal(w.states.suite.browsersAt, a);
  // Only the fixed word counts: anything else the tested code may have written leaves the remembered commit alone.
  await w.ctx.startSuite();
  await w.ctx.suiteReport({ sha: c, result: 'success', browsers: 'all\nbrowsersAt=x' });
  assert.equal(w.states.suite.browsersAt, a);
});
