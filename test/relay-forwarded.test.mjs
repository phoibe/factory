// Review #813: the owner's « ok » sent from the panel is written on the request and forwarded to its PR. While an agent
// worked on the PR it was set aside like any message, but read back only from the PR's own thread: it was lost, and
// the PR stayed waiting for the owner forever.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from './sim/world.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { answerForPr } from '../scripts/lib/answer.mjs';

const base = { runner: 'claude-cloud', maxParallel: 2, autoPick: false,
  stages: { grilling: true, specReview: true, plan: true, tdd: true, review: true, designPass: true, screenshots: true, checks: true, acceptance: true },
  review: { maxLoops: 3 }, checks: { preview: false, liveCheck: false } };

for (const forwarded of [false, true]) {
  test(`an « ok » written ${forwarded ? 'from the panel' : 'on the PR'} while an agent fixes the captures merges the PR once it is done`, async () => {
    const w = createWorld({ config: base, agent: { ui: true } });
    const step = async (fn) => { const r = await fn(); await w.wait(5); return r; };
    const n = await step(() => w.owner.openIssue({ title: 'Bouton', labels: [L.feature] }));
    await step(() => w.owner.say(n, 'go'));
    const pr = w.prOf(n);
    w.pauseAgents();
    await step(() => w.owner.say(pr, 'le bouton en rouge'));
    await step(() => (forwarded ? w.owner.say(n, answerForPr(pr, 'ok')) : w.owner.say(pr, 'ok')));
    await step(() => w.resumeAgents());
    await w.wait(60);
    assert.ok(w.items.get(pr).merged_at, `PR #${pr} ended ${[...w.items.get(pr).labels].join(', ')}`);
  });
}
