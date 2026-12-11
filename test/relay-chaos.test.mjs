// One GitHub call that fails in passing must never lose the owner's work (issues #490, #576, #616, #456, #716).
// The relay makes many GitHub calls in a row; when one throws (a 5xx after the client's retries, a timeout), the rest
// of the step does not run. That is only fine when something replays it: the heartbeat re-runs a decision stopped by
// GitHub (scripts/relay.mjs retriedLater), or finds the unfinished work from what GitHub shows (a card without its
// start, a card the stuck-card detector sees unmoved). Each passage below is played once without failure, then once
// per GitHub call of the relay, with that call failing once; after a following passage (the ticks), the cards must
// end exactly as without the failure, with at most one message more for the owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from './sim/world.mjs';
import { L } from '../scripts/lib/labels.mjs';

const base = {
  runner: 'claude-cloud', maxParallel: 2, autoPick: false,
  stages: { grilling: true, specReview: true, plan: true, tdd: true, review: true, designPass: true, screenshots: true, checks: true, acceptance: true },
  review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true },
};
// Between two owner steps, one heartbeat passes. After the last one, the « following passage »: a few heartbeats (a
// decision re-run), then a wait past the hour after which the stuck-card detector looks at a card that no longer moves
// (lib/stuck.mjs STUCK_MS), then the 15 minutes after which it turns red, and a heartbeat more.
const STEP_MINUTES = 5;
async function followingPassage(w) {
  await w.wait(10);
  w.idle(90);
  await w.wait(20);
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
  // Issue #792: checks GitHub loses (`lost`, test/sim/world.mjs) are never relaunched by the factory on its own: the
  // card stays in its checks, turns red 75 minutes later with its reason and one phone alert, and the owner's
  // « réessaie » starts the checks again, which then pass and merge.
  ...[
    ['a failed report', 'report-failed'],
    ['a checks label with no run', 'no-run'],
    ['a vanished run', 'vanished'],
  ].map(([name, how]) => ({
    name: `${name}: red after 75 minutes with one alert, « réessaie » starts the checks again`, world: () => ({ config: base, ntfy: true, lost: (pr, attempt) => (attempt <= 2 ? how : null) }), stuck: true, run: async (w, step) => {
      const n = await step(() => w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] }));
      await w.wait(90); // red after 75 minutes; a heartbeat whose read fails puts it 5 minutes later
      await step(() => w.owner.say(n, 'réessaie'));
    },
  })),
];

// The end state the owner sees: every card's labels, open or closed, merged or not; the cards the stuck-card detector
// turned red (its state, issue #792) and the phone alerts sent.
function endState(w) {
  const out = {};
  for (const i of w.items.values()) out[`${i.pr ? 'PR' : 'issue'} #${i.number}`] = `${i.open ? 'open' : i.merged_at ? 'merged' : 'closed'} [${[...i.labels].sort().join(', ')}]`;
  out.stuck = `red: ${Object.entries(w.refs.stuck || {}).filter(([, e]) => e.red).map(([k, e]) => `${k} ${e.reason}`).join(', ') || 'none'}`;
  out.alerts = `alerts: ${w.alerts.length}`;
  return out;
}
const botMessages = (w) => [...w.items.values()].reduce((s, i) => s + i.comments.filter((c) => c.user.login === 'github-actions[bot]').length, 0);

async function play(passage, failCall, rate = false) {
  const w = createWorld({ ...passage.world(), chaos: { failCall, rate } });
  const step = async (fn) => { const r = await fn(); await w.wait(STEP_MINUTES); return r; };
  let error = null;
  try { await passage.run(w, step); } catch (e) { error = e; }
  const calls = w.calls.length;
  await followingPassage(w);
  const codeErrors = w.runs.filter((r) => r.codeError).map((r) => r.codeError.message);
  return { w, calls, error, state: endState(w), messages: botMessages(w), codeErrors, fires: w.fires.map((f) => f.stage).join(',') };
}

// Review #813: GitHub's rate limit too, on the first two passages (a feature, a bug): a limit met just after the agent
// started was replayed by the tick and started a second agent (`inPlace` rethrew it).
const RATE_PASSAGES = new Set([PASSAGES[0].name, PASSAGES[1].name]);
for (const passage of PASSAGES) for (const rate of RATE_PASSAGES.has(passage.name) ? [false, true] : [false]) {
  test(`relay chaos: ${passage.name}: one GitHub call ${rate ? 'meeting the rate limit' : 'failing in passing'} loses nothing`, async () => {
    const clean = await play(passage, null);
    assert.equal(clean.error, null, `the passage itself fails without any failure: ${clean.error?.stack}`);
    assert.deepEqual(clean.codeErrors, [], 'a relay job fails without any failure');
    assert.ok(clean.calls > 0);
    if (passage.stuck) {
      // Without any failure the card went red once, rang once, and was merged after « réessaie »: each play must end so.
      const prs = [...clean.w.items.values()].filter((i) => i.pr);
      assert.equal(prs.length, 1, JSON.stringify(clean.state));
      assert.match(clean.state[`PR #${prs[0].number}`], /^merged/, JSON.stringify(clean.state));
      assert.equal(clean.state.alerts, 'alerts: 1');
    }
    assert.equal(clean.state.stuck, 'red: none', `no card ends red: ${JSON.stringify(clean.state)}`);
    const lost = [];
    for (let k = 1; k <= clean.calls; k++) {
      const r = await play(passage, k, rate);
      const call = r.w.calls[k - 1];
      const what = `GitHub call #${k} (${call?.method} ${call?.arg})${rate ? ' (rate limit)' : ''}`;
      const diff = Object.keys({ ...clean.state, ...r.state }).filter((c) => clean.state[c] !== r.state[c])
        .map((c) => `${c} ended as ${r.state[c] || 'missing'} instead of ${clean.state[c] || 'missing'}`);
      const problems = [
        ...(r.error ? [`the owner's next step could not happen (${r.error.message})`] : []),
        ...r.codeErrors.map((m) => `a relay job then failed on a code error (${m})`),
        ...diff,
        // One agent more than without the failure: a step replayed after its launch (review #813).
        ...(r.fires.split(',').length > clean.fires.split(',').length ? [`the agents started were ${r.fires} instead of ${clean.fires}`] : []),
        ...(r.messages > clean.messages + 1 ? [`${r.messages - clean.messages} more messages to the owner`] : []),
      ];
      if (problems.length) lost.push(`passage "${passage.name}": ${what} failed once and ${problems.join('; ')}.\n    ${r.w.log.filter((l) => l.startsWith('job ')).join('\n    ')}`);
      if (lost.length >= 5) break; // enough to see the pattern
    }
    assert.deepEqual(lost, [], `${lost.join('\n')}\nA step must survive one failed GitHub call: either end the run on a step the tick replays (see retriedLater in scripts/relay.mjs), or make the next tick find the unfinished work from what GitHub shows (a card without its start), never from memory.`);
  });
}
