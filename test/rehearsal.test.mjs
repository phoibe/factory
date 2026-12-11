// The rehearsal: whole journeys through the factory, from the owner's first message to the merge, in a fake
// GitHub that behaves like the real one (test/sim/world.mjs). A version is declared stable only when they pass
// (stable.yml runs every test), so a broken journey is caught here, not by the owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld, healthProblems, FILTER } from './sim/world.mjs';
import { L, AGENT_MARKER } from '../scripts/lib/labels.mjs';

const base = {
  runner: 'claude-cloud', maxParallel: 2, autoPick: false,
  stages: { grilling: true, specReview: true, plan: true, tdd: true, review: true, designPass: true, screenshots: true, checks: true, acceptance: true },
  review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true },
};
const healthy = (world) => assert.deepEqual(healthProblems(world), [], world.log.slice(-40).join('\n'));

test('rehearsal: the simulated workflow filter is the one projects really have', () => {
  for (const file of ['.github/workflows/factory.yml']) {
    const yml = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const named = (re) => [...yml.matchAll(re)].map((m) => m[1]);
    assert.deepEqual(new Set(named(/github\.event\.label\.name == '([^']+)'/g)), new Set([...FILTER.issueLabeled, ...FILTER.prLabeled, ...FILTER.unlabeled]), file);
  }
});

test('rehearsal: a feature goes from the first message to the merge, and its issue closes', async () => {
  const w = createWorld({ config: base });
  const n = await w.owner.openIssue({ title: 'Mode sombre', labels: [L.feature] });
  assert.ok(w.labels(n).includes(L.specReview));
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  assert.ok(pr, 'the build opened a PR');
  healthy(w);
  assert.deepEqual(w.stages(), ['grilling', 'build']);
  assert.ok(w.get(pr).merged_at, 'no preview: green checks go live directly');
});

test('rehearsal: a visible change needs one « ok » on the captures, with the preview link, then goes live', async () => {
  const w = createWorld({ config: base, agent: { ui: true }, previews: true });
  const n = await w.owner.openIssue({ title: 'Nouveau bouton', labels: [L.feature] });
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  assert.ok(w.labels(pr).includes(L.visualReview));
  await w.owner.say(pr, 'Le bouton plus grand');
  assert.equal(w.stages().at(-1), 'visual-fix');
  // The checks ran while he looked: the preview link is already there, still on the captures step.
  assert.ok(w.labels(pr).includes(L.visualReview));
  assert.ok(w.get(pr).comments.some((c) => c.body.includes('https://preview.example')));
  await w.owner.say(pr, 'ok');
  assert.ok(!w.labels(pr).includes(L.acceptance), 'no second « ok » asked');
  healthy(w);
});

test('rehearsal: captures approved before the checks ran still go live on that one « ok »', async () => {
  const w = createWorld({ config: base, agent: { ui: true, serialChecks: true }, previews: true });
  const n = await w.owner.openIssue({ title: 'Nouveau bouton', labels: [L.feature] });
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  await w.owner.say(pr, 'ok');
  assert.ok(!w.labels(pr).includes(L.acceptance), 'no second « ok » asked');
  healthy(w);
});

test('rehearsal: a bug is fixed and merged without asking anything', async () => {
  const w = createWorld({ config: base });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  healthy(w);
  assert.deepEqual(w.stages(), ['bugfix']);
  assert.ok(w.get(w.prOf(n)).merged_at);
});

test('rehearsal: with one place, the second feature waits and starts as soon as the first PR is open', async () => {
  const w = createWorld({ config: { ...base, maxParallel: 1 }, previews: true });
  const a = await w.owner.openIssue({ title: 'A', labels: [L.feature] });
  const b = await w.owner.openIssue({ title: 'B', labels: [L.feature] });
  w.pauseAgents();
  await w.owner.say(a, 'go');
  await w.owner.say(b, 'go');
  assert.ok(w.labels(b).includes(L.queued), 'B waits while A builds');
  await w.resumeAgents();
  assert.ok(w.labels(b).includes(L.building), 'A has its PR: B starts');
  await w.owner.say(w.prOf(a), 'ok');
  await w.owner.say(w.prOf(b), 'ok');
  healthy(w);
});

test('rehearsal: a message written during a build that already went live does not restart the card', async () => {
  const w = createWorld({ config: base });
  const n = await w.owner.openIssue({ title: 'Export', labels: [L.feature] });
  w.pauseAgents();
  await w.owner.say(n, 'go'); // the build has started, its agent is not done yet
  await w.owner.say(n, 'Et en CSV aussi');
  assert.ok(w.labels(n).includes(L.pending));
  await w.resumeAgents();
  // Here the build was merged before its agent released the lock: the card is over, it must not start again.
  assert.deepEqual(w.stages(), ['grilling', 'build']);
  assert.ok(w.get(n).comments.some((c) => /déjà terminée/.test(c.body)), 'the owner learns why nothing happens');
  healthy(w);
});

test('rehearsal: a message written while the agent works is answered once it has finished', async () => {
  const w = createWorld({ config: base, previews: true });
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

test('rehearsal: a PR put in conflict by another merge is updated and still goes live', async () => {
  const w = createWorld({ config: base, previews: true, agent: { conflicts: (issue, pr) => (pr === 4 ? 3 : null) } });
  const a = await w.owner.openIssue({ title: 'A', labels: [L.feature] });
  const b = await w.owner.openIssue({ title: 'B', labels: [L.feature] });
  await w.owner.say(a, 'go');
  await w.owner.say(b, 'go');
  await w.owner.say(w.prOf(a), 'ok'); // merging A puts B in conflict
  await w.owner.say(w.prOf(b), 'ok'); // the merge fails: the branch is brought up to date
  assert.ok(w.stages().includes('update-branch'));
  assert.ok(w.labels(w.prOf(b)).includes(L.acceptance), 'back to the owner after fresh checks');
  await w.owner.say(w.prOf(b), 'ok');
  healthy(w);
});

// Issue #706, criterion 6: A's merge moves main after B's green checks, which ran on a mix that no longer exists. B
// is checked again on the new mix, then merged by the same « ok ».
// Issue #790: one checks pass per PR and code version; the second feature is merged on its own green checks.
test('rehearsal: two features built together: each goes live on its own green checks, without a second pass', async () => {
  const w = createWorld({ config: base, previews: true });
  const a = await w.owner.openIssue({ title: 'A', labels: [L.feature] });
  const b = await w.owner.openIssue({ title: 'B', labels: [L.feature] });
  await w.owner.say(a, 'go');
  await w.owner.say(b, 'go');
  const [pa, pb] = [w.prOf(a), w.prOf(b)];
  await w.owner.say(pa, 'ok');
  await w.owner.say(pb, 'ok');
  const said = (n) => w.get(n).comments.map((c) => c.body).join('\n');
  for (const n of [pa, pb]) assert.doesNotMatch(said(n), /depuis les derniers contrôles/);
  for (const n of [pa, pb]) {
    assert.ok(w.get(n).merged_at, `PR #${n} merged`);
    assert.equal(w.get(n).comments.filter((c) => c.body.trim() === 'ok').length, 1, `one « ok » on PR #${n}`);
  }
  healthy(w);
});

// Issue #779: a factory update lands on the target between the green checks and the owner's « ok »: it changes
// nothing the checks look at, so the feature is merged on its green checks.
test('rehearsal: a factory update lands between the checks and the « ok »: merged without a second checks pass', async () => {
  const asked = [];
  const spy = (gh) => ({ ...gh, dispatch: async (wf, ref, inputs) => { if (/checksFor/.test(inputs?.payload || '')) asked.push(inputs.payload); return gh.dispatch(wf, ref, inputs); } });
  const w = createWorld({ config: base, previews: true, spy });
  const n = await w.owner.openIssue({ title: 'A', labels: [L.feature] });
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  await w.land(['.factory/AGENT.md']);
  await w.owner.say(pr, 'ok');
  assert.ok(w.get(pr).merged_at, 'merged');
  assert.doesNotMatch(w.get(pr).comments.map((c) => c.body).join('\n'), /depuis les derniers contrôles/);
  assert.deepEqual(asked, [], 'no second checks pass');
  healthy(w);
});

test('rehearsal: red checks are fixed by the agent, then the feature goes live', async () => {
  let reds = 1;
  const w = createWorld({ config: base, checks: () => (reds-- > 0 ? 'failure' : 'success') });
  const n = await w.owner.openIssue({ title: 'Calcul', labels: [L.feature] });
  await w.owner.say(n, 'go');
  assert.ok(w.stages().includes('fix-checks'));
  healthy(w);
});

test('rehearsal: an agent that skipped the code review gets no catch-up run, and the card ends well (issue #788)', async () => {
  const w = createWorld({
    config: base,
    agent: {
      build: (r, { openPr, addLabels }) => {
        const pr = openPr('agent', { issue: r.issue, files: [{ path: '.factory/journal/b.jsonl', content: [
          { t: 'a', kind: 'run', stage: 'build' }, { t: 'a', kind: 'skill', name: 'writing-plans' }, { t: 'a', kind: 'skill', name: 'test-driven-development' },
          { t: 'a', kind: 'test', ok: false }, { t: 'a', kind: 'test', ok: true }].map((e) => JSON.stringify(e)).join('\n') }] });
        addLabels('agent', pr, [L.checks]);
      },
    },
  });
  const n = await w.owner.openIssue({ title: 'Sans revue', labels: [L.feature] });
  await w.owner.say(n, 'go');
  assert.ok(!w.stages().includes('skills-fix'));
  healthy(w);
});

test('rehearsal: an agent session that vanishes is caught by the guard and the card ends well', async () => {
  let first = true;
  const w = createWorld({ config: base, agent: { build: (r, api) => (first ? ((first = false), 'die') : api.behaviours.build(r)) } });
  const n = await w.owner.openIssue({ title: 'Fragile', labels: [L.feature] });
  await w.owner.say(n, 'go');
  assert.ok(w.labels(n).includes(L.running), 'the dead session never released its lock');
  await w.wait(80); // an hour unmoved: the stuck-card detector releases the lock and relaunches it (issue #792)
  assert.equal(w.stages().filter((s) => s === 'build').length, 2, 'relaunched once');
  assert.equal(w.fires.at(-1).relaunch, true);
  healthy(w);
});

// Issue #792: relaunched once by the stuck-card detector an hour later, then red 15 minutes after, with one alert and
// no message on the card.
test('rehearsal: a build that ends without a PR or a question is relaunched once, then turns red with one alert', async () => {
  const w = createWorld({ config: base, ntfy: true, agent: { build: () => {} } });
  const n = await w.owner.openIssue({ title: 'Muet', labels: [L.feature] });
  await w.owner.say(n, 'go');
  await w.wait(70);
  assert.equal(w.stages().filter((s) => s === 'build').length, 2);
  await w.wait(30);
  assert.equal(w.stages().filter((s) => s === 'build').length, 2, 'no third run');
  assert.equal(w.refs.stuck?.[n]?.red, true);
  assert.equal(w.refs.stuck[n].reason, 'agent');
  assert.equal(w.alerts.filter((a) => /bloquée/.test(a.message)).length, 1);
  assert.ok(!w.labels(n).includes(L.blocked), 'red on the board, not « Bloqué » waiting for the owner');
});

test('rehearsal: an issue left open after its merge is closed by the stuck-card detector and frees its place', async () => {
  const w = createWorld({ config: { ...base, maxParallel: 1 } });
  const a = await w.owner.openIssue({ title: 'A', labels: [L.feature] });
  await w.owner.say(a, 'go');
  // Lost close: reopen the issue the factory closed, as if GitHub had never closed it.
  const i = w.get(a);
  i.open = true;
  i.labels.push(L.building);
  const b = await w.owner.openIssue({ title: 'B', labels: [L.feature] });
  await w.owner.say(b, 'go');
  assert.ok(w.labels(b).includes(L.queued));
  await w.wait(70); // an hour unmoved: the stuck-card detector's merge repair finishes it (issue #792)
  assert.equal(w.get(a).open, false);
  healthy(w);
});

test('rehearsal: a stranger\'s request on a public project is never picked by itself (issue #564)', async () => {
  const w = createWorld({ config: { ...base, autoPick: true } });
  const n = await w.stranger.openIssue({ title: 'Ça plante', labels: [L.bug] });
  await w.wait(10);
  assert.deepEqual(w.stages(), [], 'it waits for the owner');
  assert.ok(!w.labels(n).includes(L.autoPicked) && !w.labels(n).includes(L.building), w.labels(n).join(', '));
});

test('rehearsal: an idea the owner keeps starts at once when a place is free, without waiting for another event (issue #406)', async () => {
  const w = createWorld({ config: { ...base, autoPick: true } });
  const n = await w.agentIdea({ title: 'Bouton cassé', labels: [L.bug] });
  assert.deepEqual(w.stages(), [], 'an idea waits for the owner to sort it');
  await w.owner.keep(n);
  assert.deepEqual(w.stages(), ['bugfix'], 'kept: it takes the free place right away');
  healthy(w);
});

// Issue #674: the agent hands its PR back to the checks, then stops without taking off its lock (on the PR and its
// issue). The recette is asked for; with no tick for half an hour, the owner's « ok » still goes live at once.
test('rehearsal: an agent that forgot its lock after handing the PR over does not hold the « ok » back, with no tick', async () => {
  const w = createWorld({ config: base, previews: true, agent: { build: (r, api) => {
    api.behaviours.build(r);
    const pr = w.prOf(r.issue);
    api.addLabels('agent', pr, [L.running]); // the run held both cards, like a branch update
    return 'die'; // gone without its last action
  } } });
  const n = await w.owner.openIssue({ title: 'Imprimer la liste', labels: [L.feature] });
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  assert.ok(w.labels(pr).includes(L.acceptance), 'the recette is asked for');
  assert.ok(w.labels(pr).includes(L.running), 'the lock was left behind');
  w.idle(30);
  await w.owner.say(pr, 'ok');
  assert.ok(w.get(pr).merged_at, w.log.slice(-30).join('\n'));
  healthy(w);
});
