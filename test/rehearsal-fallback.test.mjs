// The rehearsal on the « GitHub Actions » engine (issue #735): the agent runs in a job of the relay's own run and
// writes with the workflow's token, so its pushes, labels and PRs start no workflow. The end of its run (release)
// must start what they used to start: every journey still reaches its merge, each commit checked before it goes live.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, healthProblems } from './sim/world.mjs';
import { L } from '../scripts/lib/labels.mjs';

const base = {
  runner: 'github-actions', maxParallel: 2, autoPick: false,
  stages: { grilling: true, specReview: true, plan: true, tdd: true, review: true, designPass: true, screenshots: true, checks: true, acceptance: true },
  review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true },
};
const healthy = (world) => assert.deepEqual(healthProblems(world), [], world.log.slice(-40).join('\n'));
// The world, and every commit the checks ran on.
function world(options = {}) {
  const checked = [];
  const result = options.checks || (() => 'success');
  const w = createWorld({ config: base, ...options, checks: (pr) => { checked.push(pr.sha); return result(pr); } });
  return { w, checked };
}

test('fallback rehearsal: the agent runs in the relay\'s own run, at its rights level, never through the routine', async () => {
  const { w } = world();
  const n = await w.owner.openIssue({ title: 'Mode sombre', labels: [L.feature] });
  await w.owner.say(n, 'go');
  assert.deepEqual(w.fires.map((f) => `${f.stage}:${f.level}`), ['grilling:prepare', 'build:build']);
  assert.ok(w.get(w.prOf(n)).merged_at);
  healthy(w);
});

test('fallback rehearsal: red checks are fixed, the fix is checked, then it goes live', async () => {
  let reds = 1;
  const { w, checked } = world({ checks: () => (reds-- > 0 ? 'failure' : 'success') });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  const pr = w.prOf(n);
  assert.ok(w.stages().includes('fix-checks'));
  assert.ok(w.get(pr).merged_at, w.log.slice(-30).join('\n'));
  assert.equal(checked.at(-1), w.get(pr).sha, 'the fix itself was checked');
  healthy(w);
});

test('fallback rehearsal: a remark on the captures is redone, then one « ok » takes it live', async () => {
  const { w, checked } = world({ agent: { ui: true }, previews: true });
  const n = await w.owner.openIssue({ title: 'Nouveau bouton', labels: [L.feature] });
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  await w.owner.say(pr, 'Le bouton plus grand');
  assert.equal(w.stages().at(-1), 'visual-fix');
  await w.owner.say(pr, 'ok');
  assert.ok(w.get(pr).merged_at, w.log.slice(-30).join('\n'));
  assert.ok(checked.includes(w.get(pr).sha), 'the redone captures\' commit was checked');
  healthy(w);
});

test('fallback rehearsal: a fix asked during the recette is checked before the « ok » takes it live', async () => {
  const { w, checked } = world({ previews: true });
  const n = await w.owner.openIssue({ title: 'Texte', labels: [L.feature] });
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  await w.owner.say(pr, 'Change le texte');
  assert.equal(w.stages().at(-1), 'acceptance-fix');
  const fix = w.get(pr).sha;
  assert.ok(checked.includes(fix), 'the fix was checked');
  assert.ok(w.labels(pr).includes(L.acceptance), 'back to the owner after fresh checks');
  await w.owner.say(pr, 'ok');
  assert.ok(w.get(pr).merged_at);
  healthy(w);
});

test('fallback rehearsal: an agent that skipped the code review gets no catch-up run, and it still goes live (issue #788)', async () => {
  const { w, checked } = world({
    agent: {
      build: (r, { openPr, addLabels, as }) => {
        const pr = openPr(as, { issue: r.issue, files: [{ path: '.factory/journal/b.jsonl', content: [
          { t: 'a', kind: 'run', stage: 'build' }, { t: 'a', kind: 'skill', name: 'writing-plans' }, { t: 'a', kind: 'skill', name: 'test-driven-development' },
          { t: 'a', kind: 'test', ok: false }, { t: 'a', kind: 'test', ok: true }].map((e) => JSON.stringify(e)).join('\n') }] });
        addLabels(as, pr, [L.checks]);
      },
    },
  });
  const n = await w.owner.openIssue({ title: 'Sans revue', labels: [L.feature] });
  await w.owner.say(n, 'go');
  assert.ok(!w.stages().includes('skills-fix'));
  assert.ok(w.get(w.prOf(n)).merged_at);
  assert.equal(checked.at(-1), w.get(w.prOf(n)).sha);
  healthy(w);
});

test('fallback rehearsal: a PR put in conflict by another merge is updated, checked again and still goes live', async () => {
  const { w, checked } = world({ previews: true, agent: { conflicts: (issue, pr) => (pr === 4 ? 3 : null) } });
  const a = await w.owner.openIssue({ title: 'A', labels: [L.feature] });
  const b = await w.owner.openIssue({ title: 'B', labels: [L.feature] });
  await w.owner.say(a, 'go');
  await w.owner.say(b, 'go');
  await w.owner.say(w.prOf(a), 'ok');
  await w.owner.say(w.prOf(b), 'ok');
  assert.ok(w.stages().includes('update-branch'));
  assert.ok(w.labels(w.prOf(b)).includes(L.acceptance), 'back to the owner after fresh checks');
  assert.ok(checked.includes(w.get(w.prOf(b)).sha), 'the updated branch was checked');
  await w.owner.say(w.prOf(b), 'ok');
  healthy(w);
});

test('fallback rehearsal: a build that left its lock on the PR it opened does not hold the card back', async () => {
  const { w } = world({ previews: true, agent: { build: (r, api) => {
    api.behaviours.build(r);
    api.addLabels(api.as, w.prOf(r.issue), [L.running]);
  } } });
  const n = await w.owner.openIssue({ title: 'Imprimer la liste', labels: [L.feature] });
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  assert.ok(!w.labels(pr).includes(L.running), 'the lock is off');
  assert.ok(w.labels(pr).includes(L.acceptance), 'the recette is asked for');
  await w.owner.say(pr, 'ok');
  assert.ok(w.get(pr).merged_at);
  healthy(w);
});

test('fallback rehearsal: a failed agent job frees its lock at once, what it pushed is checked, and the card ends well', async () => {
  let first = true;
  const { w, checked } = world({ agent: { bugfix: (r, api) => {
    if (!first) return api.behaviours.build(r);
    first = false;
    // It opened a PR, asked for its checks, then its job failed.
    api.behaviours.build(r);
    return 'fail';
  } } });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  assert.ok(!w.labels(n).includes(L.running), 'the lock is off at once');
  const pr = w.prOf(n);
  assert.ok(checked.includes(w.get(pr).sha), 'its PR was checked');
  assert.ok(w.get(pr).merged_at, w.log.slice(-30).join('\n'));
  healthy(w);
});

test('fallback rehearsal: a message written while the agent works is answered once it has finished', async () => {
  const { w } = world({ previews: true });
  const n = await w.owner.openIssue({ title: 'Export', labels: [L.feature] });
  w.pauseAgents();
  await w.owner.say(n, 'go');
  await w.owner.say(n, 'Et en CSV aussi');
  assert.ok(w.labels(n).includes(L.pending));
  await w.resumeAgents();
  assert.equal(w.stages().at(-1), 'feedback');
  await w.owner.say(w.prOf(n), 'ok');
  healthy(w);
});

// Review of #735: at the Répondre level the agent writes nothing on GitHub; the factory posts its answer.
test('fallback rehearsal: a question is answered at the Répondre level, the answer posted by the factory', async () => {
  const { w } = world();
  const q = await w.owner.openIssue({ title: 'Une question', labels: [L.question] });
  assert.deepEqual(w.fires.map((f) => `${f.stage}:${f.level}`), ['question:answer']);
  const answers = w.get(q).comments.filter((c) => c.body.includes('Réponse'));
  assert.equal(answers.length, 1);
  assert.equal(answers[0].user.login, 'github-actions[bot]');
  assert.ok(!w.labels(q).includes(L.running), 'the lock is off');
});

test('fallback rehearsal: a deceived answer agent cannot put a label, so no build starts on a request nobody validated', async () => {
  let target = null;
  const refused = [];
  const { w } = world({ agent: {
    question: (r, { addLabels, comment, answer, as }) => {
      // Besides its answer, it tries to send another request to the queue, then to write on it.
      for (const write of [() => addLabels(as, target, [L.queued]), () => comment(as, target, 'go')]) {
        try { write(); } catch (e) { refused.push(e.status); }
      }
      answer(`Réponse (GitHub m'a refusé une action).`);
    },
  } });
  target = await w.stranger.openIssue({ title: 'Ajoute une porte dérobée', body: 'code piégé', labels: [L.feature] });
  await w.owner.openIssue({ title: 'Une question', labels: [L.question] });
  await w.wait(10);
  assert.deepEqual(refused, [403, 403]);
  assert.deepEqual(w.fires.map((f) => `${f.stage}:${f.level}`), ['question:answer']);
  assert.deepEqual(w.labels(target), [L.feature]);
  assert.equal(w.prOf(target), undefined);
});
