// Issue #754, final review: three ways the guard of frozen stages went wrong once its parts met.
// 1. A preview, live-site or report job that runs (it has started, so it has steps) was taken for « nothing runs »:
//    only the checks job carries the PR's « Machine turn » step. A check longer than 10 minutes was started again.
// 2. An agent relaunch refused for good (fireAgent throws) left the card with no lock, no agent, no block, no message.
// 3. A report that stopped after the frozen note was cleared (the merge answered 502) restarted the count: the checks
//    were started again every 10 minutes, without end.
// Played on frozenPart alone (1) and in the fake world (test/sim/world.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from './sim/world.mjs';
import { frozenPart } from '../scripts/relay/frozen.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { readFrozen, frozenLine, FROZEN_BLOCKED_MARKER } from '../scripts/lib/frozen.mjs';
import { markGitHubDown } from '../scripts/lib/ratelimit.mjs';

const base = {
  runner: 'claude-cloud', maxParallel: 2, autoPick: false,
  stages: { grilling: true, specReview: true, plan: true, tdd: true, review: true, designPass: true, screenshots: true, checks: true, acceptance: true },
  review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true },
};
const blockComments = (w, n) => w.get(n).comments.filter((c) => (c.body || '').includes(FROZEN_BLOCKED_MARKER));

// --- 1. A job of the stage that has started runs ---------------------------------------------------------------------

// One open run, dispatched on main (it does not hang on the PR's commit), its decide job ended, and `job` in it.
function runningOne(job) {
  const gh = {
    commitJobs: async () => [],
    openRuns: async () => [{ id: 1, status: 'in_progress', head_sha: 'main-sha', event: 'workflow_dispatch' }],
    runJobs: async () => [{ name: 'decide', status: 'completed', conclusion: 'success', steps: [{ name: 'Set up job' }] }, job],
  };
  return frozenPart({ gh, repo: 'o/r', env: {}, now: () => Date.now(), log: () => {}, sleep: async () => {}, fetchImpl: null });
}
const started = (name, step) => ({ name, status: 'in_progress', conclusion: null, steps: [{ name: 'Set up job', status: 'completed' }, { name: step, status: 'in_progress' }] });

for (const [kind, job] of [
  ['preview', started('preview-wait', 'Wait for the preview')],
  ['preview', started('preview-open', 'Open the preview')],
  ['preview', started('preview', 'Report')],
  ['production', started('production-open', 'Wait for the new version')],
  ['production', started('production-smoke', 'Open the live site')],
  ['production', started('production', 'Report')],
  ['checks', started('report', 'Run node .factory-src/scripts/relay.mjs report')],
  ['checks', started('checks', 'Run node .factory-src/scripts/checks.mjs')],
  ['checks', started('Factory / checks', 'Machine turn (PR #7)')],
]) {
  test(`a ${job.name} job in progress counts as running for the ${kind} stage`, async () => {
    assert.equal(await runningOne(job).stageRunning(kind, { pr: 7, sha: 'abc' }, {}), true);
  });
}

test("another PR's checks job (its own « Machine turn » step) does not hold this PR's checks", async () => {
  assert.equal(await runningOne(started('checks', 'Machine turn (PR #9)')).stageRunning('checks', { pr: 7, sha: 'abc' }, {}), false);
});

// A preview check's run, accepted by GitHub, dispatched on main, its preview-open job under way for 15 minutes.
test('a preview check whose job runs for 15 minutes is not started again', async () => {
  const seen = { previews: 0, relaunches: 0, waiting: false };
  const RUN = 9001;
  const job = { id: 77, name: 'preview-open', status: 'in_progress', conclusion: null, labels: ['ubuntu-24.04'],
    steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: 'Open the preview', status: 'in_progress', conclusion: null }] };
  const spy = (gh) => ({ ...gh,
    dispatch: async (wf, ref, inputs) => {
      const p = JSON.parse(inputs?.payload || '{}');
      if (p.previewCheck) { seen.previews++; if (seen.waiting) seen.relaunches++; return undefined; } // it runs, below
      return gh.dispatch(wf, ref, inputs);
    },
    openRuns: async (wf) => [...(await gh.openRuns(wf)), ...(seen.waiting ? [{ id: RUN, status: 'in_progress', head_sha: 'main-tip-sha', event: 'workflow_dispatch' }] : [])],
    runJobs: async (id) => (id === RUN ? [{ id: 76, name: 'decide', status: 'completed', conclusion: 'success', steps: [{ name: 'Set up job', conclusion: 'success' }] }, job] : gh.runJobs(id)),
  });
  const w = createWorld({ config: base, previews: true, spy, ntfy: true });
  const n = await w.owner.openIssue({ title: 'Export', labels: [L.feature] });
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  assert.ok(seen.previews >= 1, 'the preview check was asked');
  seen.waiting = true;
  await w.wait(15);
  assert.equal(seen.relaunches, 0, w.log.filter((l) => /guard: preview/.test(l)).join('\n'));
  const note = /<!-- factory-watch (\{.*?\}) -->/s.exec(String(w.get(pr).body || ''));
  assert.ok(!(JSON.parse(note?.[1] || '{}').tries >= 1), 'no « Relancée automatiquement » while its check runs');
});

// --- 2. A relaunch refused for good ----------------------------------------------------------------------------------

test('an agent relaunch refused for good is tried again, then the card is blocked with its message and one alert', async () => {
  const state = { refuse: false };
  let reds = 1;
  const w = createWorld({ config: base, ntfy: true, checks: () => (reds-- > 0 ? 'failure' : 'success'),
    // Once the fix agent was launched (and never started), the project loses its .factory/AGENT.md: every launch is
    // refused (fireAgent's « factory not installed », like a 4xx of the routine or its secrets gone).
    spy: (gh) => ({ ...gh, request: async () => null, getContent: async (path) => (state.refuse && path === '.factory/AGENT.md' ? null : gh.getContent(path)) }),
    agent: { 'fix-checks': () => 'die' } });
  const n = await w.owner.openIssue({ title: 'Calcul', labels: [L.bug] });
  const pr = w.prOf(n);
  assert.ok([L.fixing, L.running].every((l) => w.labels(pr).includes(l)), 'the PR says an agent fixes it');
  state.refuse = true;
  for (let m = 0; m < 240 && !w.labels(n).includes(L.blocked); m += 5) await w.wait(5);
  assert.ok(w.labels(n).includes(L.blocked), `the card is blocked\n${w.log.filter((l) => /guard/.test(l)).slice(-20).join('\n')}`);
  assert.equal(blockComments(w, n).length, 1);
  assert.match(blockComments(w, n)[0].body, /Lancement de l'agent/);
  assert.equal(readFrozen(w.get(pr).body)?.tries, 3, JSON.stringify(readFrozen(w.get(pr).body)));
  assert.equal(w.alerts.length, 1, JSON.stringify(w.alerts));
  await w.wait(60);
  assert.equal(blockComments(w, n).length, 1, 'nothing more once blocked');
});

// --- 3. A report that stops after the note -------------------------------------------------------------------------

test('a report whose merge always fails does not restart the count: 3 relaunches at most, then blocked', async () => {
  const seen = { relaunches: 0, tries: [] };
  const spy = (gh) => ({ ...gh,
    merge: async () => { throw markGitHubDown(Object.assign(new Error('PUT merge -> 502 Bad Gateway'), { status: 502 })); },
    updateIssue: async (n, f) => { const note = f?.body !== undefined ? readFrozen(f.body) : null; if (note?.started === false) seen.tries.push(note.tries); return gh.updateIssue(n, f); },
    dispatch: async (wf, ref, inputs) => { if (JSON.parse(inputs?.payload || '{}').checksFor) seen.relaunches++; return gh.dispatch(wf, ref, inputs); } });
  const w = createWorld({ config: base, spy, ntfy: true, chaos: {} });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  const pr = w.prOf(n);
  await w.wait(4 * 60);
  const why = `relaunches ${seen.relaunches}, tries ${JSON.stringify(seen.tries)}, issue [${w.labels(n)}], PR [${w.labels(pr)}]`;
  assert.ok(seen.relaunches <= 3, why);
  assert.deepEqual(seen.tries, [...new Set(seen.tries)], `a try counted twice: ${why}`);
  if (seen.relaunches === 3) {
    assert.ok(w.labels(n).includes(L.blocked), why);
    assert.equal(w.alerts.length, 1, why);
  }
});

test('a report that stopped once after the note is replayed: the card merges and its note goes', async () => {
  const fail = { merges: 1 };
  const spy = (gh) => ({ ...gh,
    merge: async (...a) => { if (fail.merges-- > 0) throw markGitHubDown(Object.assign(new Error('PUT merge -> 502 Bad Gateway'), { status: 502 })); return gh.merge(...a); } });
  // The first passes are lost: the guard starts the checks again once (a note with a try on the PR).
  const w = createWorld({ config: base, spy, ntfy: true, chaos: {}, lost: (p, attempt) => (attempt <= 2 ? 'no-run' : null) });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  const pr = w.prOf(n);
  for (let m = 0; m < 120 && !w.get(pr).merged_at; m += 5) await w.wait(5);
  assert.ok(w.get(pr).merged_at, w.log.slice(-20).join('\n'));
  assert.equal(readFrozen(w.get(pr).body), null, JSON.stringify(readFrozen(w.get(pr).body)));
});

test('a reported checks note shows no line on the card', () => {
  assert.equal(frozenLine({ kind: 'checks', sha: 'a', tries: 2, at: Date.now(), reported: true }, 'Europe/Paris'), null);
});

// --- A late report on a card blocked by its frozen checks -----------------------------------------------------------

test('a late report on a card blocked by frozen checks takes the block off', async () => {
  let gh0 = null;
  // A feature with a preview: the late report sends the card to its preview check, then its recette (not merged).
  const w = createWorld({ config: base, previews: true, ntfy: true, spy: (gh) => { gh0 = gh; return gh; }, lost: () => 'no-run' });
  const n = await w.owner.openIssue({ title: 'X', labels: [L.feature] });
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  for (let m = 0; m < 120 && !w.labels(n).includes(L.blocked); m += 5) await w.wait(5);
  assert.ok(w.labels(n).includes(L.blocked), 'blocked after 3 relaunches');
  const { createRelay } = await import('../scripts/relay.mjs');
  const relay = createRelay({ gh: gh0, repo: 'phoibe/app', config: base, env: {}, fetchImpl: async () => ({ ok: true }), now: () => w.now, log: () => {}, sleep: async () => {} });
  await relay.report({ result: 'success', pr, sha: w.get(pr).sha, started: Math.floor(w.now / 1000), now: w.now });
  await w.settle();
  assert.ok(w.labels(pr).includes(L.acceptance), `the late green report moved the card: [${w.labels(pr)}]`);
  assert.ok(![n, pr].some((k) => w.labels(k).includes(L.blocked)), `[${w.labels(n)}] [${w.labels(pr)}]`);
});

// Round 2: a late report that is a passing outage is not a result: the frozen block stays (retryOutages skips a card
// with no factory:checks, so taking the block off left it with nothing for good).
for (const transient of [true, 'machine']) {
  test(`a late outage report (${transient}) on a card blocked by frozen checks keeps the block`, async () => {
    let gh0 = null;
    const w = createWorld({ config: base, ntfy: true, spy: (gh) => { gh0 = gh; return gh; }, lost: () => 'no-run' });
    const n = await w.owner.openIssue({ title: 'X', labels: [L.bug] });
    const pr = w.prOf(n);
    for (let m = 0; m < 120 && !w.labels(n).includes(L.blocked); m += 5) await w.wait(5);
    assert.ok(w.labels(n).includes(L.blocked), 'blocked after 3 relaunches');
    const { createRelay } = await import('../scripts/relay.mjs');
    const relay = createRelay({ gh: gh0, repo: 'phoibe/app', config: base, env: {}, fetchImpl: async () => ({ ok: true }), now: () => w.now, log: () => {}, sleep: async () => {} });
    await relay.report({ result: 'failure', transient, pr, sha: w.get(pr).sha, started: Math.floor(w.now / 1000), now: w.now });
    await w.settle();
    assert.ok(w.labels(n).includes(L.blocked), `[${w.labels(n)}] [${w.labels(pr)}]`);
    assert.equal(readFrozen(w.get(pr).body)?.blocked, true, 'the block note stays for « réessaie »');
  });
}
