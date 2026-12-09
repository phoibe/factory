// Issue #754: a checks stage announced on a card while nothing runs (no job running nor queued, no event for 10
// minutes) is started again by the guard, three times at most per commit. Played in the fake world (test/sim/world.mjs):
// a bug card whose PR reaches its checks, and checks that GitHub loses (`lost`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, OWNER } from './sim/world.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { readFrozen, writeFrozen } from '../scripts/lib/frozen.mjs';
import { writeOutage } from '../scripts/lib/outage.mjs';

const base = {
  runner: 'claude-cloud', maxParallel: 2, autoPick: false,
  stages: { grilling: true, specReview: true, plan: true, tdd: true, review: true, designPass: true, screenshots: true, checks: true, acceptance: true },
  review: { maxLoops: 3 },
};
const MIN = 60_000;

// What the relay did, seen from outside: the frozen notes it wrote on each PR, its `checksFor` dispatches, and the
// ones that failed. `failDispatch`: how many `checksFor` dispatches fail before GitHub takes them; `runsUnreadable`:
// the open runs cannot be read.
function spying({ failDispatch = 0, runsUnreadable = false } = {}) {
  const seen = { notes: [], dispatched: [], failed: 0 };
  let failures = failDispatch;
  const spy = (gh) => ({
    ...gh,
    updateIssue: async (n, fields) => {
      if (fields?.body !== undefined) { const note = readFrozen(fields.body); if (note) seen.notes.push({ n, ...note }); }
      return gh.updateIssue(n, fields);
    },
    dispatch: async (wf, ref, inputs) => {
      const checksFor = JSON.parse(inputs?.payload || '{}').checksFor;
      if (checksFor && failures > 0) { failures--; seen.failed++; throw Object.assign(new Error('dispatch -> 502 Bad Gateway'), { status: 502 }); }
      if (checksFor) seen.dispatched.push(Number(checksFor));
      return gh.dispatch(wf, ref, inputs);
    },
    ...(runsUnreadable ? { openRuns: async () => { throw new Error('GET runs -> 500'); } } : {}),
  });
  return { seen, spy };
}

// A bug card whose checks are lost as `how` until the guard starts them again; returns its PR's number once the card
// waits on its checks. (The PR's opening and its checks label may both ask for a pass: both are lost.)
async function lostOnce(how, options = {}) {
  const { seen, spy } = spying(options);
  const w = createWorld({ config: base, spy, ntfy: true, lost: () => (seen.dispatched.length ? null : how) });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  const pr = w.prOf(n);
  assert.ok(pr, 'the fix opened a PR');
  assert.ok(w.labels(pr).includes(L.checks), 'the PR waits on its checks');
  return { w, n, pr, seen };
}
const notesOf = (seen, pr) => seen.notes.filter((s) => s.n === pr);
// Ticks pass until `cond` holds, within a generous limit.
async function until(w, cond, minutes = 60) {
  for (let m = 0; m < minutes && !cond(); m += 5) await w.wait(5);
  assert.ok(cond(), `never happened\n${w.log.slice(-20).join('\n')}`);
}

for (const [name, how] of [['a checks label with no run is started again after 10 minutes', 'no-run'], ['a run that vanished is started again', 'vanished']]) {
  test(name, async () => {
    const { w, pr, seen } = await lostOnce(how);
    await w.wait(15);
    const notes = notesOf(seen, pr);
    assert.ok(notes.length, `a frozen note was written\n${w.log.slice(-20).join('\n')}`);
    assert.ok(notes.every((s) => s.tries === 1 && s.kind === 'checks' && s.sha === w.get(pr).sha), JSON.stringify(notes));
    assert.ok(notes.some((s) => s.started === true), 'the relaunch is confirmed once dispatched');
    assert.deepEqual(seen.dispatched, [pr]);
    assert.ok(w.get(pr).merged_at, 'the relaunched checks merged the card');
    assert.equal(readFrozen(w.get(pr).body), null, 'the note is gone once the checks reported');
    assert.equal(w.alerts.length, 0, 'no phone alert for a relaunch');
    assert.ok(w.log.some((l) => /guard: checks of #\d+ frozen, started again \(try 1 of 3\)/.test(l)));
  });
}

test('a vanished run on the dev server is noted with its cause', async () => {
  const { w, pr, seen } = await lostOnce('vanished');
  await w.wait(15);
  assert.equal(notesOf(seen, pr)[0]?.cause, 'server');
});

// A relaunch is dispatched on the default branch: its jobs hang on main's commit, not on the PR's (like GitHub).
test("a relaunch that vanished on the dev server is the cause of the next one", async () => {
  const { seen, spy } = spying();
  const w = createWorld({ config: base, spy, lost: () => [`no-run`, 'vanished'][seen.dispatched.length] ?? null });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  const pr = w.prOf(n);
  await until(w, () => seen.dispatched.length === 1);
  // Runs that ask for no checks come after the lost pass (ticks, a relay's own tick): their checks job is skipped.
  w.tick({ dispatched: true });
  await w.settle();
  await until(w, () => seen.dispatched.length === 2);
  const second = notesOf(seen, pr).filter((s) => s.tries === 2);
  assert.ok(second.length, JSON.stringify(notesOf(seen, pr)));
  assert.ok(second.every((s) => s.cause === 'server'), JSON.stringify(second));
  await w.settle();
  assert.ok(w.get(pr).merged_at);
});

// A card frozen for hours: its cause is looked for in the last 2 hours of runs only, never in every run since.
test('the cause of a long frozen card reads only the recent runs', async () => {
  const asked = [];
  const { seen, spy } = spying();
  const counting = (gh) => ({ ...spy(gh), runJobs: async (id) => { asked.push(id); return gh.runJobs(id); } });
  const w = createWorld({ config: base, spy: counting, lost: () => (seen.dispatched.length ? null : 'no-run') });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  const pr = w.prOf(n);
  w.idle(6 * 60);
  // Six hours of runs with no checks (the relay's own ticks and events) between the freeze and now.
  const old = [];
  for (let k = 0; k < 60; k++) {
    const at = new Date(w.now - (6 * 60 - 5 * k) * MIN).toISOString();
    const id = 10_000 + k;
    if (w.now - Date.parse(at) > 2 * 60 * MIN) old.push(id);
    w.runs.push({ id, status: 'completed', conclusion: 'success', event: 'workflow_dispatch', head_sha: 'main0', created_at: at, jobs: [] });
  }
  asked.length = 0;
  w.tick();
  await w.settle();
  assert.deepEqual(seen.dispatched, [pr], w.log.slice(-20).join('\n'));
  assert.deepEqual(asked.filter((id) => old.includes(id)), [], 'no run older than 2 hours is read');
  assert.ok(asked.length <= 30, `${asked.length} runs read`);
});

// After green checks with a recette, the card keeps factory:checks while its preview is checked (a preview watch
// note): that is the preview stage, never a frozen checks stage.
test('a card waiting for its preview check is not a frozen checks stage', async () => {
  const seen = { checksFor: [], previews: 0 };
  const spy = (gh) => ({ ...gh, dispatch: async (wf, ref, inputs) => {
    const p = JSON.parse(inputs?.payload || '{}');
    if (p.previewCheck) { seen.previews++; return undefined; } // the preview run waits for the dev server
    if (p.checksFor) seen.checksFor.push(p.checksFor);
    return gh.dispatch(wf, ref, inputs);
  } });
  const w = createWorld({ config: base, previews: true, spy });
  const n = await w.owner.openIssue({ title: 'Export', labels: [L.feature] });
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  assert.ok(seen.previews >= 1 && w.labels(pr).includes(L.checks), 'the card waits for its preview check');
  await w.wait(60);
  assert.deepEqual(seen.checksFor, [], w.log.filter((l) => /frozen/.test(l)).join('\n'));
});

test('a queued job with no step is not frozen', async () => {
  const { w, pr, seen } = await lostOnce('queued');
  await w.wait(60);
  assert.deepEqual(notesOf(seen, pr), []);
  assert.deepEqual(seen.dispatched, []);
  assert.ok(w.labels(pr).includes(L.checks));
});

test('two wake-ups in the same minute count one try', async () => {
  const { w, pr, seen } = await lostOnce('no-run');
  w.idle(11);
  w.tick();
  w.tick();
  await w.settle();
  assert.deepEqual(seen.dispatched, [pr]);
  assert.ok(notesOf(seen, pr).every((s) => s.tries === 1), JSON.stringify(notesOf(seen, pr)));
});

test('a new commit restarts the count', async () => {
  const { w, pr, seen } = await lostOnce('no-run');
  const i = w.get(pr);
  i.body = writeFrozen(i.body, { kind: 'checks', sha: 'old', tries: 3, at: w.now - 60 * MIN, started: true });
  await w.wait(15);
  const notes = notesOf(seen, pr);
  assert.ok(notes.length, 'started again');
  assert.ok(notes.every((s) => s.tries === 1 && s.sha === i.sha), JSON.stringify(notes));
  assert.deepEqual(seen.dispatched, [pr]);
});

test("a fork's PR and an outsider's PR are left alone", async () => {
  const { seen, spy } = spying();
  const w = createWorld({ config: base, spy });
  const add = (n, extra) => w.items.set(n, {
    number: n, pr: true, title: `PR ${n}`, body: 'Résumé', labels: [L.checks], open: true, comments: [], events: [],
    branch: `feature-${n}`, sha: `sha${n}`, files: [], created_at: new Date(w.now).toISOString(), updated_at: new Date(w.now).toISOString(),
    user: { login: OWNER }, author_association: 'OWNER', ...extra,
  });
  add(101, { fork: 'stranger/app' });
  add(102, { user: { login: 'stranger' }, author_association: 'NONE' });
  add(103, {}); // the owner's own PR: the control, started again
  await w.wait(15);
  assert.deepEqual(seen.dispatched, [103], w.log.slice(-20).join('\n'));
  assert.deepEqual([...new Set(seen.notes.map((s) => s.n))], [103]);
});

test('an outage with a planned retry is left to its own schedule', async () => {
  const { w, pr, seen } = await lostOnce('no-run');
  const i = w.get(pr);
  i.body = writeOutage(i.body, { sha: i.sha, since: w.now, tries: 1, next: w.now + 60 * MIN });
  await w.wait(15);
  assert.deepEqual(notesOf(seen, pr), []);
  assert.deepEqual(seen.dispatched, []);
});

test('an unreadable run list relaunches nothing', async () => {
  const { w, pr, seen } = await lostOnce('no-run', { runsUnreadable: true });
  await w.wait(30);
  assert.deepEqual(notesOf(seen, pr), []);
  assert.deepEqual(seen.dispatched, []);
});

test('a dispatch that fails is made again without counting', async () => {
  const { w, pr, seen } = await lostOnce('no-run', { failDispatch: 1 });
  await until(w, () => seen.failed === 1);
  assert.deepEqual(seen.dispatched, []);
  assert.equal(readFrozen(w.get(pr).body)?.tries, 1);
  assert.equal(readFrozen(w.get(pr).body)?.started, false);
  await w.wait(5);
  assert.equal(seen.failed, 1);
  assert.deepEqual(seen.dispatched, [pr]);
  assert.ok(notesOf(seen, pr).every((s) => s.tries === 1), JSON.stringify(notesOf(seen, pr)));
  assert.ok(w.get(pr).merged_at);
});
