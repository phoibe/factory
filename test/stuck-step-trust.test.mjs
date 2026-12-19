// Issue #872: a step label (« en cours », « spec à valider »…) put on a card by someone who can only triage is not taken
// for a real step: the stuck detector never relaunches an agent for it. Played in the simulated project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from './sim/world.mjs';
import { L } from '../scripts/lib/labels.mjs';

const base = {
  runner: 'claude-cloud', maxParallel: 2, autoPick: false,
  stages: { grilling: true, specReview: true, plan: true, tdd: true, review: true, designPass: true, screenshots: true, checks: true, acceptance: true },
  review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true },
};

test('an idea a triager labels « building » is never launched by the stuck detector, nor turned red', async () => {
  const w = createWorld({ config: base, ntfy: true });
  const n = await w.agentIdea({ title: 'Idée', labels: [L.feature] });
  await w.triager.label(n, L.building);
  await w.wait(180);
  assert.equal(w.fires.filter((f) => f.issue === n).length, 0, JSON.stringify(w.fires));
  assert.notEqual(w.refs.stuck?.[n]?.red, true);
});

test('the same label put by the owner is a real step: the card is relaunched when nothing moves', async () => {
  const w = createWorld({ config: base, ntfy: true });
  const n = await w.agentIdea({ title: 'Idée', labels: [L.feature] });
  await w.owner.label(n, L.building);
  await w.wait(180);
  assert.ok(w.fires.some((f) => f.issue === n), JSON.stringify(w.fires));
});

test('a triager adding a step label to a card really at work does not silence the stuck detector', async () => {
  const w = createWorld({ config: base, ntfy: true });
  const n = await w.agentIdea({ title: 'Idée', labels: [L.feature] });
  await w.owner.label(n, L.building);
  await w.triager.label(n, L.fixing);
  await w.wait(180);
  assert.ok(w.fires.some((f) => f.issue === n && f.stage !== 'fix-checks'), JSON.stringify(w.fires));
});
