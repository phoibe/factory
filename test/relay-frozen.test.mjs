// Issue #754: a checks stage announced on a card while nothing runs (no job running nor queued, no event for 10
// minutes) is started again by the guard, three times at most per commit. Played in the fake world (test/sim/world.mjs):
// a bug card whose PR reaches its checks, and checks that GitHub loses (`lost`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, OWNER } from './sim/world.mjs';
import { L, CHECKS_FAILED_MARKER, SESSION_MARKER } from '../scripts/lib/labels.mjs';
import { markAlive } from '../agent/scripts/alive.mjs';
import { readFrozen, writeFrozen, frozenLine, FROZEN_BLOCKED_MARKER, FROZEN_CAUSES } from '../scripts/lib/frozen.mjs';
import { writeOutage } from '../scripts/lib/outage.mjs';
import { markGitHubDown } from '../scripts/lib/ratelimit.mjs';

const base = {
  runner: 'claude-cloud', maxParallel: 2, autoPick: false,
  stages: { grilling: true, specReview: true, plan: true, tdd: true, review: true, designPass: true, screenshots: true, checks: true, acceptance: true },
  review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true },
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

// Scope check of #754 (B3): a blocked agent launch whose block is over (the owner answered something other than
// « réessaie », or put the label back by hand) leaves its note on the PR; the PR back on its checks, same commit, must
// still have its frozen checks started again: the launch note is another stage's, it silences nothing.
test('a told launch block left on the PR no longer blocked does not silence its frozen checks', async () => {
  const { w, n, pr, seen } = await lostOnce('no-run');
  const sha = w.get(pr).sha;
  w.get(pr).body = writeFrozen(w.get(pr).body, { kind: 'launch', sha, tries: 3, blocked: true, told: true, cause: 'no-result', stage: 'fix-checks', at: w.now - 60 * MIN, blockedAt: w.now - 50 * MIN });
  assert.ok(!w.labels(pr).includes(L.blocked) && !w.labels(n).includes(L.blocked), 'nothing is blocked any more');
  await w.wait(15);
  assert.deepEqual(seen.dispatched, [pr], `the frozen checks are started again\n${w.log.slice(-20).join('\n')}`);
});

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
  const second = notesOf(seen, pr).filter((s) => s.tries === 2 && !s.reported); // a reported note keeps the count only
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

// Issue #754, task 4: the preview check, the live-site check and an agent launch that never started follow the same
// rule. (The live-site check, which the fake world does not deliver, is played in test/relay.test.mjs.)

// A feature card with a preview whose checks GitHub loses (the run never reports): the ones its checks asked for, then
// the first `drop` relaunches. `seen.relaunches`: the preview checks asked for once the card waits on its preview.
async function lostPreview({ drop = 0, spy: wrap = (g) => g, chaos = null } = {}) {
  const seen = { previews: 0, relaunches: 0, waiting: false, checksFor: 0 };
  const spy = (gh) => wrap({ ...gh, dispatch: async (wf, ref, inputs) => {
    const p = JSON.parse(inputs?.payload || '{}');
    if (p.previewCheck) {
      seen.previews++;
      if (!seen.waiting) return undefined;
      if (++seen.relaunches <= drop) return undefined;
    }
    if (p.checksFor) seen.checksFor++;
    return gh.dispatch(wf, ref, inputs);
  } });
  const w = createWorld({ config: base, previews: true, spy, ntfy: true, ...(chaos ? { chaos } : {}) });
  const n = await w.owner.openIssue({ title: 'Export', labels: [L.feature] });
  await w.owner.say(n, 'go');
  const pr = w.prOf(n);
  assert.ok(seen.previews >= 1, `the preview check was asked\n${w.log.slice(-20).join('\n')}`);
  seen.waiting = true;
  return { w, n, pr, seen };
}
const watchNote = (body) => { const m = /<!-- factory-watch (\{.*?\}) -->/s.exec(String(body || '')); return m ? JSON.parse(m[1]) : null; };
// A GitHub client whose first call matching `fails(method, args)` throws once, as GitHub down (502).
const failingOnce = (fails, state) => (g) => new Proxy(g, { get(t, k) {
  const fn = t[k];
  if (typeof fn !== 'function') return fn;
  return (...a) => {
    if (state.armed && state.failed < (state.times || 1) && fails(String(k), a, state)) {
      state.failed++;
      return Promise.reject(markGitHubDown(Object.assign(new Error(`${String(k)} -> 502 Bad Gateway (injected)`), { status: 502 })));
    }
    return fn(...a);
  };
} });

test('a preview check with no report starts again after 10 minutes and the card reaches its recette', async () => {
  const { w, pr, seen } = await lostPreview();
  await w.wait(5);
  assert.equal(seen.relaunches, 0, 'not before 10 minutes');
  await w.wait(10);
  assert.equal(seen.relaunches, 1, w.log.slice(-20).join('\n'));
  assert.ok(w.labels(pr).includes(L.acceptance), 'the recette opens with the check');
  assert.equal(watchNote(w.get(pr).body), null);
  assert.equal(seen.checksFor, 0, 'no checks pass for a preview');
});

test('a preview check that never reports is blocked after 3 tries, then réessaie restarts the check only', async () => {
  const { w, n, pr, seen } = await lostPreview({ drop: 3 });
  await w.wait(60);
  assert.equal(seen.relaunches, 3, w.log.slice(-20).join('\n'));
  assert.ok(w.labels(n).includes(L.blocked));
  assert.ok(!w.labels(pr).includes(L.checks));
  assert.ok(!w.labels(pr).includes(L.acceptance), 'no recette without its check');
  assert.equal(blockComments(w, n).length, 1);
  assert.match(blockComments(w, n)[0].body, /Vérification de l'aperçu/);
  // One phone alert for the outage (the spec to validate rang before, as always).
  assert.equal(w.alerts.filter((x) => x.message.includes(FROZEN_CAUSES['not-started'])).length, 1, JSON.stringify(w.alerts));
  await w.wait(60);
  assert.equal(seen.relaunches, 3, 'nothing starts by itself once blocked');
  const stages = w.stages().length;
  await w.owner.say(n, 'réessaie');
  assert.equal(seen.relaunches, 4);
  assert.deepEqual(w.stages().slice(stages), [], 'no agent for « réessaie »');
  assert.equal(seen.checksFor, 0, 'no checks pass');
  assert.ok(w.labels(pr).includes(L.acceptance), w.log.slice(-20).join('\n'));
  assert.ok(!w.labels(n).includes(L.blocked));
});

// A relay step survives one GitHub call that fails: the block's note is written first, the next pass finishes it.
for (const [what, fails] of [
  ['the label of the checks', (m, a) => m === 'removeLabel' && a[1] === L.checks],
  ['the blocked label', (m, a) => m === 'addLabels' && a[1]?.includes(L.blocked)],
  ['the message', (m, a) => m === 'comment' && String(a[1]).includes(FROZEN_BLOCKED_MARKER)],
  ['the note before the relaunch', (m, a) => m === 'updateIssue' && watchNote(a[1]?.body)?.started === false],
  ['the note after the message', (m, a) => m === 'updateIssue' && watchNote(a[1]?.body)?.told],
]) {
  test(`a preview check whose write of ${what} fails once is still blocked once, after 3 tries`, async () => {
    const state = { armed: false, failed: 0 };
    const { w, n, pr, seen } = await lostPreview({ drop: 99, spy: failingOnce(fails, state) });
    state.armed = true;
    await w.wait(80);
    assert.equal(state.failed, 1, `the write failed once\n${w.log.slice(-20).join('\n')}`);
    assert.equal(seen.relaunches, 3, w.log.slice(-20).join('\n'));
    assert.ok(w.labels(n).includes(L.blocked));
    assert.ok(!w.labels(pr).includes(L.checks));
    assert.equal(blockComments(w, n).length, 1);
    assert.equal(watchNote(w.get(pr).body)?.told, true);
  });
}

for (const [what, fails] of [
  ['the step label', (m, a) => m === 'addLabels' && a[1]?.includes(L.checks)],
  ["the card's blocked label", (m, a, s) => m === 'removeLabel' && a[0] === s.n && a[1] === L.blocked],
  ['the fresh note', (m, a) => m === 'updateIssue' && watchNote(a[1]?.body)?.tries === 0 && watchNote(a[1]?.body)?.started === false],
  ['the dispatch', (m, a) => m === 'dispatch' && /previewCheck/.test(a[2]?.payload || '')],
  ['the message', (m, a) => m === 'comment' && String(a[1]).includes(RETRY_TOLD)],
]) {
  test(`réessaie on a blocked preview check whose write of ${what} fails once starts the check once`, async () => {
    const state = { armed: false, failed: 0, n: null };
    const { w, n, pr, seen } = await lostPreview({ drop: 3, spy: failingOnce(fails, state), chaos: {} });
    state.n = n;
    await w.wait(60);
    assert.ok(w.labels(n).includes(L.blocked), w.log.slice(-20).join('\n'));
    assert.equal(seen.relaunches, 3);
    const stages = w.stages().length;
    state.armed = true;
    await w.owner.say(n, 'réessaie');
    await w.wait(15);
    const log = () => w.log.slice(-30).join('\n');
    assert.equal(state.failed, 1, `the write failed\n${log()}`);
    assert.equal(seen.relaunches, 4, `the check started again exactly once\n${log()}`);
    assert.deepEqual(w.stages().slice(stages), [], `no agent for « réessaie »\n${log()}`);
    assert.ok(w.labels(pr).includes(L.acceptance), log());
    assert.ok(!w.labels(n).includes(L.blocked), log());
  });
}

// An agent launch announced on the card (factory:running) that never started: no sign of life, no commit.
// `die`: how many fix-checks runs vanish before doing anything; `alive`: they give a sign of life first.
// `hub`: the plan limit pause the factory's hub holds once `pause.on` (a function of the world).
async function frozenFix({ die = 1, alive = false, commits = false, spy: wrap = (g) => g, hub = null } = {}) {
  const left = { die };
  const ref = {};
  const pause = { on: false };
  const spy = (gh) => wrap({ ...gh, request: async (method, path) => {
    if (String(path).includes('pause.json') && pause.on && hub) return { content: Buffer.from(JSON.stringify(hub(ref.w))).toString('base64') };
    return null;
  } });
  let reds = 1;
  const w = createWorld({
    config: base, spy, ntfy: true,
    checks: () => (reds-- > 0 ? 'failure' : 'success'),
    agent: { 'fix-checks': (r, tools) => {
      if (left.die-- <= 0) return tools.behaviours['fix-checks'](r, tools);
      if (commits) tools.push(tools.as, r.pr);
      if (alive) for (const c of tools.get(r.pr).comments) if ((c.body || '').includes(SESSION_MARKER)) c.body = markAlive(c.body, new Date(ref.w.now).toISOString());
      return 'die';
    } },
  });
  ref.w = w;
  const n = await w.owner.openIssue({ title: 'Calcul', labels: [L.bug] });
  const pr = w.prOf(n);
  assert.deepEqual(w.stages().filter((s) => s === 'fix-checks'), ['fix-checks'], `the fix was asked once\n${w.log.slice(-20).join('\n')}`);
  assert.ok([L.fixing, L.running].every((l) => w.labels(pr).includes(l)), 'the PR says an agent fixes it');
  return { w, n, pr, pause, fixes: () => w.stages().filter((s) => s === 'fix-checks').length };
}

// A Claude routine's first sign of life may come up to 10 minutes late (a beat that failed is made again at the agent's
// next tool call): such a launch is taken for never started only 20 minutes after its lock.
test('an agent launch run as a routine with no sign of life after 20 minutes is started again, once per pass', async () => {
  const { w, pr, fixes } = await frozenFix({ die: 2 });
  w.idle(19);
  w.tick();
  await w.settle();
  assert.equal(fixes(), 1, 'not before 20 minutes');
  w.idle(2);
  w.tick();
  w.tick();
  await w.settle();
  assert.equal(fixes(), 2, w.log.slice(-20).join('\n'));
  const note = readFrozen(w.get(pr).body);
  assert.deepEqual([note.kind, note.tries, note.started, note.sha], ['launch', 1, true, w.get(pr).sha]);
  assert.equal(w.fires.at(-1).relaunch, true);
  // The second relaunch starts for good: the card ends as usual.
  await w.wait(30);
  assert.equal(fixes(), 3);
  assert.ok(w.get(pr).merged_at, w.log.slice(-20).join('\n'));
  // A relaunch is never a fix attempt: one failed-checks message only.
  assert.equal(w.get(pr).comments.filter((c) => (c.body || '').includes(CHECKS_FAILED_MARKER)).length, 1);
});

test('an agent launch that never starts is blocked after 3 relaunches', async () => {
  const { w, n, pr, fixes } = await frozenFix({ die: 99 });
  await w.wait(120);
  assert.equal(fixes(), 4, w.log.slice(-20).join('\n'));
  assert.ok(w.labels(n).includes(L.blocked));
  assert.ok(![L.fixing, L.running].some((l) => w.labels(pr).includes(l)), w.labels(pr).join(', '));
  assert.equal(blockComments(w, n).length, 1);
  assert.match(blockComments(w, n)[0].body, /Lancement de l'agent/);
  // Run as a Claude routine, whose call went through: not GitHub's fault.
  assert.ok(blockComments(w, n)[0].body.includes(FROZEN_CAUSES['no-result']), blockComments(w, n)[0].body);
  await w.wait(60);
  assert.equal(fixes(), 4, 'nothing starts by itself once blocked');
  assert.equal(blockComments(w, n).length, 1);
});

test('réessaie on a card whose agent launch is blocked starts the same agent again, with 3 tries', async () => {
  const { w, n, pr, fixes } = await frozenFix({ die: 4 });
  await w.wait(120);
  assert.equal(fixes(), 4);
  assert.ok(w.labels(n).includes(L.blocked));
  // The agent starts this time: the card ends as usual.
  await w.owner.say(n, 'réessaie');
  assert.equal(fixes(), 5, w.log.slice(-20).join('\n'));
  assert.equal(w.fires.at(-1).stage, 'fix-checks');
  assert.ok(!w.labels(n).includes(L.blocked));
  assert.ok(w.get(n).comments.some((c) => (c.body || '').includes(RETRY_TOLD)));
  await w.wait(15);
  assert.ok(w.get(pr).merged_at, w.log.slice(-20).join('\n'));
});

// On the « GitHub Actions » engine the agent is a job of a run dispatched on main: it has no « Machine turn » step and
// writes no sign of life. Its open job alone says it works.
test('an agent job in progress in an open run is left alone, its decide job ended', async () => {
  const working = (g) => ({ ...g,
    openRuns: async () => [{ id: 4242, status: 'in_progress', head_sha: 'main-sha', event: 'workflow_dispatch' }],
    runJobs: async (id) => (id === 4242 ? [
      { id: 1, name: 'decide', status: 'completed', conclusion: 'success', steps: [{ name: 'Set up job', conclusion: 'success' }] },
      { id: 2, name: 'agent-build', status: 'in_progress', conclusion: null, steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: 'Run anthropics/claude-code-action', status: 'in_progress' }] },
    ] : g.runJobs(id)),
  });
  const { w, pr, fixes } = await frozenFix({ die: 1, spy: working });
  await w.wait(30);
  assert.equal(fixes(), 1, `no second agent\n${w.log.slice(-20).join('\n')}`);
  assert.equal(readFrozen(w.get(pr).body), null);
});

test('an agent with a sign of life is left alone', async () => {
  const { w, pr, fixes } = await frozenFix({ alive: true });
  await w.wait(60);
  assert.equal(fixes(), 1, w.log.slice(-20).join('\n'));
  assert.equal(readFrozen(w.get(pr).body), null);
});

test('an agent that committed since its lock is left alone, even with no sign of life', async () => {
  const { w, pr, fixes } = await frozenFix({ commits: true });
  await w.wait(60);
  assert.equal(fixes(), 1, w.log.slice(-20).join('\n'));
  assert.equal(readFrozen(w.get(pr).body), null);
});

const HUB = (w) => ({ v: 1, since: new Date(w.now - MIN).toISOString(), until: w.now + 24 * 60 * MIN, scope: 'model', family: 'fable', first: { repo: 'phoibe/other', issue: 1 } });

test('during the plan pause a launch is neither restarted nor blocked, checks are', async () => {
  const { w, n, pr, pause, fixes } = await frozenFix({ die: 99, hub: HUB });
  pause.on = true;
  await w.wait(60);
  assert.equal(fixes(), 1, w.log.slice(-20).join('\n'));
  assert.ok(!w.labels(n).includes(L.blocked));
  assert.equal(readFrozen(w.get(pr).body), null, 'no try counted');
  // A frozen checks stage in the same pause: started again.
  const { seen, spy } = spying();
  const ref = {};
  const paused = (gh) => ({ ...spy(gh), request: async (method, path) => (String(path).includes('pause.json') ? { content: Buffer.from(JSON.stringify(HUB(ref.w))).toString('base64') } : null) });
  const w2 = createWorld({ config: base, spy: paused, lost: () => (seen.dispatched.length ? null : 'no-run') });
  ref.w = w2;
  const pr2 = w2.prOf(await w2.owner.openIssue({ title: 'Le bouton plante', labels: [L.bug] }));
  assert.ok(pr2 && w2.labels(pr2).includes(L.checks), w2.log.slice(-20).join('\n'));
  await w2.wait(15);
  assert.deepEqual(seen.dispatched, [pr2], w2.log.slice(-20).join('\n'));
});

// The relaunch survives one GitHub call that fails (CLAUDE.md, relay steps): before the launch, the next pass does it
// again; once the agent is started, its writes are retried in place, never a second agent.
for (const [what, fails] of [
  ['the note before the launch', (m, a) => m === 'updateIssue' && readFrozen(a[1]?.body)?.kind === 'launch' && readFrozen(a[1]?.body)?.started === false],
  ["the PR's lock taken off", (m, a, s) => m === 'removeLabel' && a[1] === L.running && a[0] === s.pr],
  ["the issue's lock taken off", (m, a, s) => m === 'removeLabel' && a[1] === L.running && a[0] === s.n],
  ['the note after the launch', (m, a) => m === 'updateIssue' && readFrozen(a[1]?.body)?.kind === 'launch' && readFrozen(a[1]?.body)?.started === true],
]) {
  test(`an agent relaunch whose write of ${what} fails once starts one agent`, async () => {
    const state = { armed: false, failed: 0 };
    const { w, n, pr, fixes } = await frozenFix({ die: 1, spy: failingOnce(fails, state) });
    Object.assign(state, { armed: true, n, pr });
    await w.wait(25);
    assert.equal(state.failed, 1, w.log.slice(-20).join('\n'));
    await w.wait(30);
    assert.equal(fixes(), 2, `one relaunch only\n${w.log.slice(-30).join('\n')}`);
    assert.ok(w.get(pr).merged_at, w.log.slice(-20).join('\n'));
  });
}
