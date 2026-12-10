// Issue #754: a checks stage announced on a card while nothing runs (no job running nor queued, no event for 10
// minutes) is started again by the guard, three times at most per commit. Played in the fake world (test/sim/world.mjs):
// a bug card whose PR reaches its checks, and checks that GitHub loses (`lost`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, OWNER } from './sim/world.mjs';
import { L, CHECKS_FAILED_MARKER } from '../scripts/lib/labels.mjs';
import { readFrozen, writeFrozen, frozenLine, FROZEN_BLOCKED_MARKER, FROZEN_CAUSES } from '../scripts/lib/frozen.mjs';
import { writeOutage } from '../scripts/lib/outage.mjs';
import { markGitHubDown } from '../scripts/lib/ratelimit.mjs';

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

// Issue #754, task 3: after 3 relaunches the stage is blocked with its cause, one phone alert per outage, and the
// owner's « réessaie » gives 3 tries again.

// A bug card whose checks are always lost as `state.how` (the scenario sets it to null once the cause is fixed).
// `engine`: the factory's engine; on « github-actions » the agent's end dispatches the checks on main (agent-end.mjs).
async function alwaysLost(how, { engine = 'claude-cloud' } = {}) {
  const { seen, spy } = spying();
  const state = { how, passes: 0 };
  const w = createWorld({ config: { ...base, runner: engine }, spy, ntfy: true, lost: () => { state.passes++; return state.how; } });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  const pr = w.prOf(n);
  assert.ok(pr, 'the fix opened a PR');
  return { w, n, pr, seen, state };
}
const blockComments = (w, n) => w.get(n).comments.filter((c) => (c.body || '').includes(FROZEN_BLOCKED_MARKER));
const dispatchesOf = (seen, pr) => seen.dispatched.filter((x) => x === pr).length;
const RETRY_TOLD = "C'est noté : je relance l'étape";

// `before`: the card's `checksFor` dispatches that were not the guard's (the agent's end on the « GitHub Actions » engine).
function assertBlocked(w, n, pr, seen, cause, before = 0) {
  const why = w.log.filter((l) => /guard|frozen|report|decision/.test(l)).slice(-25).join('\n');
  assert.equal(dispatchesOf(seen, pr) - before, 3, why);
  assert.ok(w.labels(n).includes(L.blocked), `the card is blocked\n${why}`);
  assert.ok(!w.labels(pr).includes(L.checks), 'the PR no longer says its checks run');
  const told = blockComments(w, n);
  assert.equal(told.length, 1, why);
  assert.ok(told[0].body.includes(FROZEN_CAUSES[cause]), told[0].body);
  assert.equal(readFrozen(w.get(pr).body)?.blocked, true);
}

test('a failed report: 3 relaunches, then blocked on the full disk', async () => {
  const { w, n, pr, seen } = await alwaysLost('report-failed');
  await w.wait(60);
  assertBlocked(w, n, pr, seen, 'disk');
  // A full disk is not red checks: no agent sent to fix the code.
  for (const k of [n, pr]) assert.ok(!w.get(k).comments.some((c) => (c.body || '').includes(CHECKS_FAILED_MARKER)));
  assert.ok(!w.stages().includes('fix-checks'), w.stages().join(', '));
  assert.equal(w.alerts.length, 1, JSON.stringify(w.alerts));
  assert.ok(w.alerts[0].message.includes(FROZEN_CAUSES.disk), w.alerts[0].message);
});

for (const [name, how, cause] of [["a label with no run: 3 relaunches, then blocked, GitHub n'a pas lancé la tâche", 'no-run', 'not-started'], ['a vanished run: 3 relaunches, then blocked, le serveur de dev ne répond plus', 'vanished', 'server']]) {
  test(name, async () => {
    const { w, n, pr, seen } = await alwaysLost(how);
    await w.wait(60);
    assertBlocked(w, n, pr, seen, cause);
    assert.equal(w.alerts.length, 1, JSON.stringify(w.alerts));
  });
}

// Spec criterion 2: the passes are dispatched on main (the agent's end on the « GitHub Actions » engine, a delivery,
// the guard's relaunches), where reportLost never looks. The card is still started again within a quarter of an hour.
test('a failed report of a pass dispatched on main: relaunched within 15 minutes, then blocked', async () => {
  const { w, n, pr, seen } = await alwaysLost('report-failed', { engine: 'github-actions' });
  assert.ok(w.labels(pr).includes(L.checks), 'the PR waits on its checks');
  // Its first pass was dispatched on main by the agent's end, its jobs hang on main's commit: none on the PR's.
  const before = dispatchesOf(seen, pr);
  assert.equal(before, 1);
  assert.ok(w.runs.some((r) => r.head_sha !== w.get(pr).sha && r.jobs?.some((j) => j.name === 'report' && j.conclusion === 'failure')));
  // The card holds no lock: the guard's rule applies to it.
  assert.ok(![n, pr].some((k) => w.labels(k).includes(L.running)));
  const start = w.now;
  const line = () => frozenLine(readFrozen(w.get(pr).body), 'Europe/Paris');
  await until(w, () => /^Relancée automatiquement à \d\dh\d\d \(essai 1 sur 3\)$/.test(line() || ''), 15);
  assert.ok(w.now - start <= 15 * MIN, `${(w.now - start) / MIN} min`);
  await w.wait(60);
  assertBlocked(w, n, pr, seen, 'disk', before);
  assert.ok(!w.stages().includes('fix-checks'), w.stages().join(', '));
  assert.equal(w.alerts.length, 1, JSON.stringify(w.alerts));
});

test('blocked, nothing starts by itself any more', async () => {
  const { w, n, pr, seen } = await alwaysLost('no-run');
  await w.wait(60);
  assertBlocked(w, n, pr, seen, 'not-started');
  await w.wait(120);
  assert.equal(dispatchesOf(seen, pr), 3);
  assert.equal(blockComments(w, n).length, 1);
  assert.equal(w.alerts.length, 1, JSON.stringify(w.alerts));
});

test('réessaie gives three tries again', async () => {
  const { w, n, pr, seen, state } = await alwaysLost('no-run');
  await w.wait(60);
  assertBlocked(w, n, pr, seen, 'not-started');
  // Still failing: three more relaunches, then blocked again (a new outage rings again).
  await w.owner.say(n, 'réessaie');
  assert.ok(!w.labels(n).includes(L.blocked), 'unblocked');
  assert.equal(readFrozen(w.get(pr).body), null, 'the count starts again');
  assert.ok(w.get(n).comments.some((c) => (c.body || '').includes(RETRY_TOLD)));
  await w.wait(60);
  assert.equal(dispatchesOf(seen, pr), 6, w.log.slice(-20).join('\n'));
  assert.ok(w.labels(n).includes(L.blocked));
  assert.equal(blockComments(w, n).length, 2);
  assert.equal(w.alerts.length, 2, JSON.stringify(w.alerts));
  // The cause is fixed: « réessaie » ends the card, the stage runs in the same pass (no dispatch).
  state.how = null;
  await w.owner.say(n, 'réessaie');
  assert.ok(w.get(pr).merged_at, w.log.slice(-20).join('\n'));
  assert.equal(dispatchesOf(seen, pr), 6);
});

// Review Focus 4: « réessaie » twice in a row starts the stage once.
test('réessaie twice in a row starts the stage once', async () => {
  const { w, n, pr, seen, state } = await alwaysLost('no-run');
  await w.wait(60);
  assertBlocked(w, n, pr, seen, 'not-started');
  const before = state.passes;
  w.owner.sayNoSettle(n, 'réessaie');
  w.owner.sayNoSettle(n, 'réessaie');
  await w.settle();
  assert.equal(state.passes - before, 1, w.log.slice(-30).join('\n'));
  assert.equal(w.get(n).comments.filter((c) => (c.body || '').includes(RETRY_TOLD)).length, 1, w.log.slice(-30).join("\n"));
  assert.equal(readFrozen(w.get(pr).body), null);
});

// Review Focus 4: a card being retried (not blocked yet) keeps its count and its stage is not started twice.
test('réessaie on a card that is not frozen-blocked changes nothing here', async () => {
  const { w, n, pr, seen, state } = await alwaysLost('no-run');
  await until(w, () => readFrozen(w.get(pr).body)?.started === true);
  const before = state.passes;
  const note = readFrozen(w.get(pr).body);
  await w.owner.say(n, 'réessaie');
  assert.deepEqual(readFrozen(w.get(pr).body), note, 'the counter is untouched');
  assert.ok(state.passes - before <= 1, `${state.passes - before} passes`);
  assert.ok(!w.get(n).comments.some((c) => (c.body || '').includes(RETRY_TOLD)));
  assert.equal(dispatchesOf(seen, pr), 1);
});

test('two cards blocked by the same cause ring once, with "2 cartes touchées"', async () => {
  const { spy } = spying();
  const w = createWorld({ config: base, spy, ntfy: true, lost: () => 'no-run' });
  const a = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  const b = await w.owner.openIssue({ title: 'Le menu plante', labels: [L.bug] });
  await w.wait(90);
  for (const n of [a, b]) assert.ok(w.labels(n).includes(L.blocked), `#${n} blocked\n${w.log.slice(-20).join('\n')}`);
  assert.equal(w.alerts.length, 1, JSON.stringify(w.alerts));
  assert.match(w.alerts[0].message, /2 cartes touchées/);
  assert.ok(w.alerts[0].message.includes(FROZEN_CAUSES['not-started']));
  // Nothing about the outage is written on another card: each card has its own block message only.
  for (const n of [a, b]) assert.equal(blockComments(w, n).length, 1);
});

test('a relaunch alone rings nothing', async () => {
  const { w, pr, seen } = await alwaysLost('no-run');
  await until(w, () => dispatchesOf(seen, pr) === 2);
  assert.equal(w.alerts.length, 0, JSON.stringify(w.alerts));
});

// A relay step survives one GitHub call that fails: the block's note is written first, and the next pass finishes the
// writes from what GitHub shows, never posting its message twice.
for (const [what, fails] of [
  ['the label of the checks', (m, a) => m === 'removeLabel' && a[1] === L.checks],
  ['the blocked label', (m, a) => m === 'addLabels' && a[1]?.includes(L.blocked)],
  ['the message', (m, a) => m === 'comment' && String(a[1]).includes(FROZEN_BLOCKED_MARKER)],
  ['the note after the message', (m, a) => m === 'updateIssue' && readFrozen(a[1]?.body)?.told],
]) {
  test(`a block whose write of ${what} fails once is finished by the next pass`, async () => {
    const { seen, spy } = spying();
    let failed = 0;
    const flaky = (gh) => {
      const g = spy(gh);
      return new Proxy(g, { get(t, k) {
        const fn = t[k];
        if (typeof fn !== 'function') return fn;
        return (...a) => { if (!failed && fails(String(k), a)) { failed++; return Promise.reject(Object.assign(new Error(`${String(k)} -> 422`), { status: 422 })); } return fn(...a); };
      } });
    };
    const w = createWorld({ config: base, spy: flaky, ntfy: true, lost: () => 'no-run' });
    const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
    const pr = w.prOf(n);
    await w.wait(80);
    assert.equal(failed, 1, `the write failed once\n${w.log.slice(-20).join('\n')}`);
    assertBlocked(w, n, pr, seen, 'not-started');
    assert.equal(readFrozen(w.get(pr).body)?.told, true);
    assert.equal(w.alerts.length, 1, JSON.stringify(w.alerts));
  });
}

// The open PRs that cannot be read once do not end the outage: it does not ring a second time.
test('an unreadable PR list does not ring the same outage again', async () => {
  const { seen, spy } = spying();
  const broken = { on: false };
  const failing = (gh) => ({ ...spy(gh), listPulls: async () => { if (broken.on) throw new Error('GET pulls -> 500'); return gh.listPulls(); } });
  const w = createWorld({ config: base, spy: failing, ntfy: true, lost: () => 'no-run' });
  const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
  await w.wait(60);
  assert.ok(w.labels(n).includes(L.blocked));
  assert.equal(w.alerts.length, 1);
  broken.on = true;
  w.tick();
  await w.settle();
  broken.on = false;
  await w.wait(10);
  assert.equal(w.alerts.length, 1, JSON.stringify(w.alerts));
  assert.equal(seen.dispatched.length, 3);
});

// « réessaie » on a frozen-blocked card survives one GitHub call that fails (CLAUDE.md, relay steps): the decision
// stopped by GitHub is re-run by the tick (chaos world), or the guard finishes from what GitHub shows. Either way the
// stage starts again exactly once, with 3 fresh tries, and no agent is sent for the message.
for (const [what, fails, times = 1] of [
  ['nothing', () => false],
  ['the checks label', (m, a) => m === 'addLabels' && a[1]?.includes(L.checks)],
  ["the PR's blocked label", (m, a, pr) => m === 'removeLabel' && a[0] === pr && a[1] === L.blocked],
  ["the card's blocked label", (m, a, pr, n) => m === 'removeLabel' && a[0] === n && a[1] === L.blocked],
  ['the message', (m, a) => m === 'comment' && String(a[1]).includes(RETRY_TOLD)],
  ['the note', (m, a) => m === 'updateIssue' && a[1]?.body !== undefined && readFrozen(a[1].body) === null && /factory-frozen/.test(String(a.prev || ''))],
  // Every try of that run (in place too): the guard finishes from what GitHub shows.
  ['the note, on every try of the run', (m, a) => m === 'updateIssue' && a[1]?.body !== undefined && readFrozen(a[1].body) === null && /factory-frozen/.test(String(a.prev || '')), 3],
]) {
  test(`réessaie whose write of ${what} fails once starts the stage once, with 3 fresh tries`, async () => {
    const { seen, spy } = spying();
    const state = { how: 'no-run', passes: 0, failed: 0, armed: false, n: null, pr: null };
    const flaky = (gh) => {
      const g = spy(gh);
      return new Proxy(g, { get(t, k) {
        const fn = t[k];
        if (typeof fn !== 'function') return fn;
        return (...a) => {
          // The note write: the one that takes a frozen note away.
          const prev = k === 'updateIssue' ? state.w?.get(a[0])?.body : null;
          if (state.armed && state.failed < times && fails(String(k), Object.assign([...a], { prev }), state.pr, state.n)) {
            state.failed++;
            return Promise.reject(markGitHubDown(Object.assign(new Error(`${String(k)} -> 502 Bad Gateway (injected)`), { status: 502 })));
          }
          return fn(...a);
        };
      } });
    };
    const w = createWorld({ config: base, spy: flaky, ntfy: true, chaos: {}, lost: () => { state.passes++; return state.how; } });
    state.w = w;
    const n = await w.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] });
    const pr = w.prOf(n);
    Object.assign(state, { n, pr });
    await w.wait(60);
    assertBlocked(w, n, pr, seen, 'not-started');
    const stages = w.stages().length;
    const passes = state.passes;
    state.armed = true;
    await w.owner.say(n, 'réessaie');
    await w.wait(5);
    if (what !== 'nothing') assert.equal(state.failed, times, 'the write failed');
    if (times > 1) assert.ok(w.log.some((l) => /guard: checks of #\d+ no longer blocked: its frozen note cleared/.test(l)), 'the guard cleared the note');
    const log = () => w.log.slice(-30).join('\n');
    assert.equal(state.passes - passes, 1, `the stage started again exactly once\n${log()}`);
    assert.deepEqual(w.stages().slice(stages), [], `no agent for « réessaie »\n${log()}`);
    assert.ok(!w.labels(n).includes(L.blocked) && !w.labels(pr).includes(L.blocked), log());
    assert.ok(w.labels(pr).includes(L.checks), log());
    assert.ok(!readFrozen(w.get(pr).body)?.blocked, log());
    // Three fresh tries, then blocked again.
    await w.wait(60);
    assert.equal(dispatchesOf(seen, pr), 6, log());
    assert.ok(w.labels(n).includes(L.blocked), log());
    assert.equal(blockComments(w, n).length, 2);
  });
}
