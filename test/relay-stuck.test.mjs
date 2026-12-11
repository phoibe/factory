// Issue #792: the stuck-card detector, played in the simulated project (test/sim/world.mjs) with the real relay. The
// pure rules are in test/stuck.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from './sim/world.mjs';
import { L, AGENT_MARKER } from '../scripts/lib/labels.mjs';
import { STUCK_MARKER } from '../scripts/lib/stuck.mjs';

const base = {
  runner: 'claude-cloud', maxParallel: 2, autoPick: false,
  stages: { grilling: true, specReview: true, plan: true, tdd: true, review: true, designPass: true, screenshots: true, checks: true, acceptance: true },
  review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true },
};
const stuckAlerts = (w) => w.alerts.filter((a) => /bloquée depuis/.test(a.message));

test('a card waiting for the owner for days is never stuck: no repair, no red, no alert of the detector', async () => {
  const w = createWorld({ config: base, ntfy: true });
  const n = await w.owner.openIssue({ title: 'Mode sombre', labels: [L.feature] });
  await w.wait(5);
  assert.ok(w.labels(n).includes(L.specReview), w.labels(n).join(','));
  const fires = w.fires.length;
  await w.wait(60 * 24);
  assert.equal(w.fires.length, fires, 'nothing relaunched');
  assert.equal(Object.values(w.refs.stuck || {}).some((e) => e.red), false);
  assert.equal(stuckAlerts(w).length, 0);
});

test('a checks pass that never starts: red at 75 minutes with its reason, one alert only, however long it stays', async () => {
  const w = createWorld({ config: base, ntfy: true, lost: () => 'no-run' });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  await w.wait(70);
  assert.equal(w.refs.stuck?.[n]?.red, undefined, 'not red before 75 minutes');
  await w.wait(15);
  assert.equal(w.refs.stuck[n].red, true);
  assert.equal(w.refs.stuck[n].reason, 'not-started');
  assert.equal(stuckAlerts(w).length, 1);
  assert.match(stuckAlerts(w)[0].message, /carte n° 1 est bloquée depuis 1 h \d\d \(les contrôles n'ont pas démarré\)/);
  await w.wait(180);
  assert.equal(stuckAlerts(w).length, 1, 'one alert per card');
  // Nothing written on the card by the detector itself: the red lives in the factory's state.
  assert.equal(w.get(n).comments.filter((c) => c.body.includes(STUCK_MARKER)).length, 0, 'no repair fits checks');
});

test('a stranger\'s « réessaie » on a red card does nothing; the owner\'s starts its step again', async () => {
  const w = createWorld({ config: { ...base }, ntfy: true, lost: (pr, attempt) => (attempt <= 2 ? 'no-run' : null) });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  await w.wait(90);
  assert.equal(w.refs.stuck[n].red, true);
  await w.stranger.say(n, 'réessaie');
  await w.wait(5);
  assert.equal(w.refs.stuck[n].red, true, 'still red after a stranger wrote');
  await w.owner.say(n, 'réessaie');
  await w.wait(20);
  assert.equal(w.get(n).open, false, 'checks started again, green, merged');
  assert.ok(w.get(n).comments.some((c) => c.body.includes(AGENT_MARKER) && /je relance l'étape/.test(c.body)));
});

test('an agent that stops without a word: relaunched once with its stage an hour later, then red, never a loop', async () => {
  let builds = 0;
  const w = createWorld({ config: base, ntfy: true, agent: { bugfix: () => { builds += 1; } } });
  const n = await w.owner.openIssue({ title: 'Muet', labels: [L.bug] });
  await w.wait(55);
  assert.equal(builds, 1);
  await w.wait(15);
  assert.equal(builds, 2, 'relaunched once');
  assert.equal(w.fires.at(-1).relaunch, true);
  assert.equal(w.fires.at(-1).stage, 'bugfix');
  await w.wait(300);
  assert.equal(builds, 2, 'never relaunched again');
  assert.equal(w.refs.stuck[n].red, true);
  assert.equal(w.refs.stuck[n].reason, 'agent');
  assert.equal(stuckAlerts(w).length, 1);
});

test('a card the old engine left with no step label (labels taken off) is picked up again', async () => {
  let builds = 0;
  const w = createWorld({ config: base, agent: { bugfix: () => { builds += 1; } } });
  const n = await w.owner.openIssue({ title: 'Ancien', labels: [L.bug] });
  await w.wait(5);
  assert.equal(builds, 1);
  // The old engine's labels taken off by hand, its agent gone.
  const card = w.get(n);
  card.labels = card.labels.filter((l) => l === L.bug);
  await w.wait(70);
  assert.ok(w.fires.some((f) => f.stage === 'resume' && f.issue === n), 'resumed where it was');
  await w.wait(30);
  assert.equal(w.get(n).open, false, 'the resumed card ends well');
});
