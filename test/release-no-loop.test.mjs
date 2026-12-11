// Issue #735, scope check: since the end of a fallback run (`release`) always asks for a replay, two facts keep it
// from looping and from costing anything on Cloud Claude.
// 1. `release` is a job of relay.yml that runs only when decide says `agent == 'true'`, and decide says so only for a
//    workflow_dispatch whose payload is a run description: the one sender of such a payload is fireAgent on the
//    « GitHub Actions » engine. On Cloud Claude no dispatch of the factory is one, so `release` never runs there.
// 2. What `release` dispatches itself ({ replay }, { checksFor }) is never read as a run description: its run has no
//    agent job, so no `release` job either. A fallback run whose agent did nothing ends after one replay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld } from './sim/world.mjs';
import { createRelay, eventFromPayload } from '../scripts/relay.mjs';
import { workflowJobs } from '../scripts/lib/job-families.mjs';
import { L } from '../scripts/lib/labels.mjs';

const config = (runner) => ({
  runner, maxParallel: 2, autoPick: false,
  stages: { grilling: true, specReview: true, plan: true, tdd: true, review: true, designPass: true, screenshots: true, checks: true, acceptance: true },
  review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true },
});
// Every dispatch of the project's workflow the relay sends, and the GitHub client it sent it with.
function watched(options) {
  const sent = [];
  let client = null;
  const world = createWorld({
    ...options,
    spy: (gh) => {
      client = gh;
      return { ...gh, dispatch: async (wf, ref, inputs) => { if (wf === 'factory.yml') sent.push(inputs?.payload || ''); return gh.dispatch(wf, ref, inputs); } };
    },
  });
  return { world, sent, gh: () => client };
}
// What decide makes of a dispatched payload: only the kind `dispatch` starts an agent job, hence a `release` job.
const kindOf = (payload) => eventFromPayload('workflow_dispatch', { inputs: { payload }, repository: { owner: { login: 'phoibe' } } }).kind;

test('in relay.yml, release and the agent jobs run only when decide asked for an agent', () => {
  const yml = readFileSync(new URL('../.github/workflows/relay.yml', import.meta.url), 'utf8');
  const jobs = workflowJobs(yml).filter((j) => j.name === 'release' || j.name === 'docs-save' || j.name.startsWith('agent'));
  assert.deepEqual(jobs.map((j) => j.name).sort(), ['agent-answer', 'agent-build', 'agent-prepare', 'docs-save', 'release']);
  for (const j of jobs) assert.match(j.body, /^\s*if: .*needs\.decide\.outputs\.agent == 'true'/m, j.name);
});

test('on Cloud Claude, no dispatch of whole journeys is a run description: release never runs', async () => {
  // A feature up to its merge, with captures, a remark and previews; then a bug whose first checks are red.
  const a = watched({ config: config('claude-cloud'), agent: { ui: true }, previews: true });
  const n = await a.world.owner.openIssue({ title: 'Nouveau bouton', labels: [L.feature] });
  await a.world.owner.say(n, 'go');
  await a.world.owner.say(a.world.prOf(n), 'Le bouton plus grand');
  await a.world.owner.say(a.world.prOf(n), 'ok');
  let k = 0;
  const b = watched({ config: config('claude-cloud'), checks: () => (k++ ? 'success' : 'failure') });
  const bug = await b.world.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  await b.world.wait(10);
  assert.ok(a.world.get(a.world.prOf(n)).merged_at && b.world.get(b.world.prOf(bug)).merged_at, 'both journeys went to their merge');
  assert.ok(a.world.fires.length >= 3 && b.world.fires.length >= 2, 'the agents went through the routine');
  const all = [...a.sent, ...b.sent];
  assert.ok(all.length > 0, 'the factory did dispatch (previews, checks)');
  assert.deepEqual(all.filter((p) => kindOf(p) === 'dispatch'), []);
});

test('on the fallback engine, the end of a run whose agent did nothing asks for one replay, and the replay starts nothing', async () => {
  // The world plays the fallback agent job, then the release job of the same run (test/sim/world.mjs): this agent did nothing.
  const { world, sent } = watched({ config: config('github-actions'), agent: { bugfix: 'die' } });
  const n = await world.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  // The launch: one run description, sent by fireAgent.
  assert.equal(kindOf(sent[0]), 'dispatch');
  assert.equal(JSON.parse(sent[0]).stage, 'bugfix');
  // Then the release job of that run, and every run it starts, until nothing moves. The guard's wake-up (a tick each
  // event may dispatch, issue #754) starts no agent and is not the release's.
  const after = sent.slice(1).filter((p) => kindOf(p) !== 'tick');
  assert.deepEqual(after.map((p) => JSON.parse(p)), [{ replay: n }]);
  assert.deepEqual(after.map(kindOf), ['replay']);
  assert.ok(!world.labels(n).includes(L.running), 'the lock is off');
  assert.deepEqual(world.fires.map((f) => f.level), ['build'], 'one agent job, no routine');
});

test('nothing release may dispatch is read as a run description', () => {
  for (const payload of [{ replay: 7 }, { checksFor: 12 }, { pushed: 12 }]) assert.notEqual(kindOf(JSON.stringify(payload)), 'dispatch', JSON.stringify(payload));
  // What fireAgent sends is one, and only it: a stage, an issue.
  assert.equal(kindOf(JSON.stringify({ repo: 'phoibe/app', issue: 7, pr: null, stage: 'build' })), 'dispatch');
});
