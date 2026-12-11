// One GitHub call that fails in passing must never lose the owner's work (issues #490, #576, #616, #456, #716).
// The relay makes many GitHub calls in a row; when one throws (a 5xx after the client's retries, a timeout), the rest
// of the step does not run. That is only fine when something replays it: the tick re-runs a decision stopped by
// GitHub (scripts/relay.mjs retriedLater), finds a lost report from the checks' job, or finds the unfinished work
// from what GitHub shows (a card without its start). Each passage below is played once without failure, then once
// per GitHub call of the relay, with that call failing once; after a following passage (the ticks), the cards must
// end exactly as without the failure, with at most one message more for the owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from './sim/world.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { readFrozen } from '../scripts/lib/frozen.mjs';

const base = {
  runner: 'claude-cloud', maxParallel: 2, autoPick: false,
  stages: { grilling: true, specReview: true, plan: true, tdd: true, review: true, designPass: true, screenshots: true, checks: true, acceptance: true },
  review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true },
};
// Between two owner steps, one tick passes. After the last one, the « following passage »: a few ticks (a decision
// re-run, a lost report made again), then a wait long past the 10 minutes after which a preview check that never
// reported starts again (lib/frozen.mjs FROZEN_MS), then a few ticks more.
const STEP_MINUTES = 5;
async function followingPassage(w) {
  await w.wait(10);
  w.idle(90);
  await w.wait(10);
}

// `world` is built again for every play: some options hold state (the red checks' counter).
const PASSAGES = [
  { name: 'a feature from « go » to the merge', world: () => ({ config: base, previews: true }), run: async (w, step) => {
    const n = await step(() => w.owner.openIssue({ title: 'Mode sombre', labels: [L.feature] }));
    await step(() => w.owner.say(n, 'go'));
    await step(() => w.owner.say(w.prOf(n), 'ok'));
  } },
  { name: 'a bug fixed and merged', world: () => ({ config: base }), run: async (w, step) => {
    await step(() => w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] }));
  } },
  { name: 'captures approved with « ok »', world: () => ({ config: base, agent: { ui: true }, previews: true }), run: async (w, step) => {
    const n = await step(() => w.owner.openIssue({ title: 'Nouveau bouton', labels: [L.feature] }));
    await step(() => w.owner.say(n, 'go'));
    await step(() => w.owner.say(w.prOf(n), 'ok'));
  } },
  { name: 'red checks fixed by the agent', world: () => { let reds = 1; return { config: base, checks: () => (reds-- > 0 ? 'failure' : 'success') }; }, run: async (w, step) => {
    await step(() => w.owner.openIssue({ title: 'Calcul', labels: [L.bug] }));
  } },
  { name: 'a PR put in conflict, brought up to date', world: () => ({ config: base, agent: { conflicts: (issue, pr) => (pr === 4 ? 3 : null) } }), run: async (w, step) => {
    // Two bugs: merging the first puts the second in conflict, which is brought up to date, then merged.
    w.pauseAgents();
    await step(() => w.owner.openIssue({ title: 'A', labels: [L.bug] }));
    await step(() => w.owner.openIssue({ title: 'B', labels: [L.bug] }));
    await step(() => w.resumeAgents());
  } },
  // Issue #735: on the « GitHub Actions » engine the agent writes with the workflow's token, and the end of its run
  // (release) starts what its writes used to start.
  { name: 'two features built together: the second is checked again on the new mix', world: () => ({ config: base, previews: true }), run: async (w, step) => {
    const a = await step(() => w.owner.openIssue({ title: 'A', labels: [L.feature] }));
    const b = await step(() => w.owner.openIssue({ title: 'B', labels: [L.feature] }));
    await step(() => w.owner.say(a, 'go'));
    await step(() => w.owner.say(b, 'go'));
    await step(() => w.owner.say(w.prOf(a), 'ok'));
    await step(() => w.owner.say(w.prOf(b), 'ok'));
  } },
  { name: 'a factory update lands before the « ok »: merged on the green checks', world: () => ({ config: base, previews: true }), run: async (w, step) => {
    const n = await step(() => w.owner.openIssue({ title: 'Mode sombre', labels: [L.feature] }));
    await step(() => w.owner.say(n, 'go'));
    await step(() => w.land(['.factory/AGENT.md']));
    await step(() => w.owner.say(w.prOf(n), 'ok'));
  } },
  { name: 'a bug fixed and merged on the GitHub Actions engine', world: () => ({ config: { ...base, runner: 'github-actions' } }), run: async (w, step) => {
    await step(() => w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] }));
  } },
  { name: 'red checks fixed by the agent on the GitHub Actions engine', world: () => { let reds = 1; return { config: { ...base, runner: 'github-actions' }, checks: () => (reds-- > 0 ? 'failure' : 'success') }; }, run: async (w, step) => {
    await step(() => w.owner.openIssue({ title: 'Calcul', labels: [L.bug] }));
  } },
  { name: 'the hunt card opened by the counter', world: () => ({ config: base, hunt: { count: 49 } }), run: async (w, step) => {
    await step(() => w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] }));
  } },
  // Issue #754, final review: its first passes lost, the checks are started again once by the guard, then report green
  // and merge. A report stopped half-way keeps the frozen count (never 3 fresh tries); the merged card ends with none.
  { name: 'a lost pass relaunched once by the guard, then merged', world: () => ({ config: base, ntfy: true, lost: (pr, attempt) => (attempt <= 2 ? 'no-run' : null) }), run: async (w, step) => {
    await step(() => w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] }));
    await w.wait(30);
  } },
  // Issue #754: a checks stage GitHub loses for good (`lost`, test/sim/world.mjs) is relaunched by the guard three
  // times, then the card is blocked with its cause and one phone alert. One bug card, no other card starts by itself.
  ...[
    ['a failed report, relaunched three times then blocked', 'report-failed'],
    ['a checks label with no run, relaunched three times then blocked', 'no-run'],
    ['a vanished run, relaunched three times then blocked', 'vanished'],
  ].map(([name, how]) => ({
    name, world: () => ({ config: base, ntfy: true, lost: () => how }), frozen: true, run: async (w, step) => {
      await step(() => w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] }));
      await w.wait(60);
    },
  })),
];

// The end state the owner sees: every card's labels, open or closed, merged or not; a PR's automatic relaunches
// (its frozen note, issue #754) and the phone alerts sent.
const triesOf = (i) => { const note = readFrozen(i.body || ''); return `tries=${note?.tries ?? 0} blocked=${note?.blocked === true}`; };
function endState(w) {
  const out = {};
  for (const i of w.items.values()) out[`${i.pr ? 'PR' : 'issue'} #${i.number}`] = `${i.open ? 'open' : i.merged_at ? 'merged' : 'closed'} [${[...i.labels].sort().join(', ')}]${i.pr ? ` ${triesOf(i)}` : ''}`;
  out.alerts = `alerts: ${w.alerts.length}`;
  return out;
}
const botMessages = (w) => [...w.items.values()].reduce((s, i) => s + i.comments.filter((c) => c.user.login === 'github-actions[bot]').length, 0);

async function play(passage, failCall) {
  const w = createWorld({ ...passage.world(), chaos: { failCall } });
  const step = async (fn) => { const r = await fn(); await w.wait(STEP_MINUTES); return r; };
  let error = null;
  try { await passage.run(w, step); } catch (e) { error = e; }
  const calls = w.calls.length;
  await followingPassage(w);
  const codeErrors = w.runs.filter((r) => r.codeError).map((r) => r.codeError.message);
  return { w, calls, error, state: endState(w), messages: botMessages(w), codeErrors };
}

for (const passage of PASSAGES) {
  test(`relay chaos: ${passage.name}: one GitHub call failing in passing loses nothing`, async () => {
    const clean = await play(passage, null);
    assert.equal(clean.error, null, `the passage itself fails without any failure: ${clean.error?.stack}`);
    assert.deepEqual(clean.codeErrors, [], 'a relay job fails without any failure');
    assert.ok(clean.calls > 0);
    if (passage.frozen) {
      // Without any failure the card ends blocked after 3 relaunches, with one phone alert: each play must end so.
      const prs = [...clean.w.items.values()].filter((i) => i.pr);
      assert.equal(prs.length, 1, JSON.stringify(clean.state));
      assert.match(clean.state[`PR #${prs[0].number}`], /tries=3 blocked=true$/, JSON.stringify(clean.state));
      assert.equal(clean.state.alerts, 'alerts: 1');
    }
    const lost = [];
    for (let k = 1; k <= clean.calls; k++) {
      const r = await play(passage, k);
      const call = r.w.calls[k - 1];
      const what = `GitHub call #${k} (${call?.method} ${call?.arg})`;
      const diff = Object.keys({ ...clean.state, ...r.state }).filter((c) => clean.state[c] !== r.state[c])
        .map((c) => `${c} ended as ${r.state[c] || 'missing'} instead of ${clean.state[c] || 'missing'}`);
      const problems = [
        ...(r.error ? [`the owner's next step could not happen (${r.error.message})`] : []),
        ...r.codeErrors.map((m) => `a relay job then failed on a code error (${m})`),
        ...diff,
        ...(r.messages > clean.messages + 1 ? [`${r.messages - clean.messages} more messages to the owner`] : []),
      ];
      if (problems.length) lost.push(`passage "${passage.name}": ${what} failed once and ${problems.join('; ')}.\n    ${r.w.log.filter((l) => l.startsWith('job ')).join('\n    ')}`);
      if (lost.length >= 5) break; // enough to see the pattern
    }
    assert.deepEqual(lost, [], `${lost.join('\n')}\nA step must survive one failed GitHub call: either end the run on a step the tick replays (see retriedLater in scripts/relay.mjs), or make the next tick find the unfinished work from what GitHub shows (a card without its start), never from memory.`);
  });
}
