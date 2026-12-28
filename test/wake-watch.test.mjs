// Issue #959: the regular wake-up stopped for four days in silence. The factory's own passes now look at its age, start
// it again and tell the owner once, on a card that closes by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markGitHubDown } from '../scripts/lib/ratelimit.mjs';
import { watchWake, WAKE_STOPPED_MARKER } from '../scripts/lib/wake-watch.mjs';

const MIN = 60_000;
const BOT = 'github-actions[bot]';

// A small GitHub: the runs of wake.yml, the issues and the queue lock. `fail(method, path)` true: that call breaks.
function world({ lastWake, runs = [], issues = [], refuseDispatch = false } = {}) {
  let now = Date.parse('2026-12-28T08:00:00Z');
  const w = {
    now: () => now,
    pass: (min) => { now += min * MIN; },
    fail: null,
    dispatches: 0,
    runs: [...runs, ...(lastWake == null ? [] : [{ status: 'completed', conclusion: 'success', created_at: new Date(now - lastWake * MIN).toISOString() }])],
    issues: [...issues],
    comments: [],
    wakes: () => w.runs.unshift({ status: 'completed', conclusion: 'success', created_at: new Date(now).toISOString() }),
  };
  const check = (method, path) => { if (w.fail?.(method, path)) throw new Error(`${method} ${path} -> 502`); };
  const list = (path) => {
    const u = new URL(path.replace('{repo}', 'phoibe/factory'), 'https://x');
    const state = u.searchParams.get('state') || 'open';
    return w.issues.filter((i) => state === 'all' || i.state === state);
  };
  let held = false;
  w.gh = {
    async request(method, path, body) {
      check(method, path);
      if (/\/wake\.yml\/runs/.test(path)) {
        const status = new URL(path, 'https://x').searchParams.get('status');
        const found = w.runs.filter((r) => !status || r.conclusion === status || r.status === status);
        return { total_count: found.length, workflow_runs: found };
      }
      throw new Error(`unexpected ${method} ${path} ${JSON.stringify(body)}`);
    },
    async paginate(path) { check('GET', path); return list(path); },
    async listOpenIssues() { check('GET', '/issues'); return w.issues.filter((i) => i.state === 'open'); },
    async dispatch(workflow, ref) {
      check('POST', `/dispatches/${workflow}`);
      if (refuseDispatch) throw new Error('POST dispatches -> 403 refused');
      assert.deepEqual([workflow, ref], ['wake.yml', 'main']);
      w.dispatches++;
      if (w.relaunchRuns) { w.wakes(); now += 2000; }
    },
    async createIssue(title, body, labels = []) {
      check('POST', '/issues');
      const card = { number: 900 + w.issues.length, title, body, labels, state: 'open', created_at: new Date(now).toISOString(), user: { login: BOT } };
      w.issues.push(card);
      return card;
    },
    async comment(n, body) { check('POST', '/comments'); w.comments.push({ n, body }); },
    async closeIssue(n) { check('PATCH', '/issues'); w.issues.find((i) => i.number === n).state = 'closed'; },
    queueLock: {
      acquire: async () => { if (held) return false; held = true; return true; },
      ageMs: async () => 0, release: async () => { held = false; }, takeOver: async () => {},
    },
  };
  w.look = () => watchWake({ gh: w.gh, owner: 'phoibe', now: w.now, log: () => {} });
  w.cards = () => w.issues.filter((i) => i.body.includes(WAKE_STOPPED_MARKER) && i.user.login === BOT);
  return w;
}

test('a wake-up seen less than 30 minutes ago: nothing is started nor said', async () => {
  const w = world({ lastWake: 29 });
  await w.look();
  assert.equal(w.dispatches, 0);
  assert.equal(w.issues.length, 0);
});

test('past 30 minutes the next pass starts it again and tells the owner once, however many passes follow', async () => {
  const w = world({ lastWake: 31 });
  await w.look();
  assert.equal(w.dispatches, 1);
  assert.equal(w.cards().length, 1);
  for (let i = 0; i < 4; i++) { w.pass(10); await w.look(); }
  assert.equal(w.cards().length, 1);
  assert.ok(w.dispatches > 1, 'a wake-up still silent is started again');
});

test('two passes at the same moment send one notification', async () => {
  const w = world({ lastWake: 600 });
  await Promise.all([w.look(), w.look()]);
  assert.equal(w.cards().length, 1);
});

test('the card mentions the owner, gives the hour of the last wake-up in Paris and takes no place', async () => {
  const w = world({ lastWake: 60 }); // 07:00 UTC
  await w.look();
  const [card] = w.cards();
  assert.match(card.body, /@phoibe\b/);
  assert.match(card.body, /8:00/);
  assert.deepEqual(card.labels, []);
});

test('a card the owner closed himself is not sent again for the same stop', async () => {
  const w = world({ lastWake: 60 });
  await w.look();
  w.issues[0].state = 'closed';
  w.pass(10);
  await w.look();
  assert.equal(w.cards().length, 1);
});

test('the wake-up is back: the card closes by itself, and a later stop is told again', async () => {
  const w = world({ lastWake: 60 });
  await w.look();
  w.pass(6); w.wakes(); w.pass(5);
  await w.look();
  assert.equal(w.cards()[0].state, 'closed');
  w.pass(40);
  await w.look();
  assert.equal(w.cards().length, 2);
});

test('a stop right after the relaunched wake-up is a new stop: the owner is told again', async () => {
  const w = world({ lastWake: 60 });
  w.relaunchRuns = true; // GitHub creates the relaunched run just before the card
  await w.look();
  w.pass(5);
  await w.look();
  assert.equal(w.cards()[0].state, 'closed');
  w.pass(40);
  await w.look();
  assert.equal(w.cards().length, 2);
});

test('the queue lock held by another run: the pass gives up in seconds, never holding back the event it follows', async () => {
  const w = world({ lastWake: 60 });
  await w.gh.queueLock.acquire();
  let waited = 0;
  await watchWake({ gh: w.gh, owner: 'phoibe', now: () => w.now() + waited, log: () => {}, sleep: async (ms) => { waited += ms; } });
  assert.ok(waited < 40_000, String(waited));
  assert.equal(w.cards().length, 0);
});

test('GitHub down during the relaunch is no refusal: nothing is said, the next pass does it', async () => {
  const w = world({ lastWake: 60 });
  const dispatch = w.gh.dispatch;
  w.gh.dispatch = async () => { throw markGitHubDown(new Error('POST -> 503')); };
  await w.look();
  assert.equal(w.cards().length, 0);
  w.gh.dispatch = dispatch;
  await w.look();
  assert.doesNotMatch(w.cards()[0].body, /refus/);
});

test('failed runs do not count as wake-ups', async () => {
  const w = world({ lastWake: 60 });
  w.runs.unshift({ status: 'completed', conclusion: 'failure', created_at: new Date(w.now()).toISOString() });
  await w.look();
  assert.equal(w.cards().length, 1);
});

test('a wake-up never seen is a stop too', async () => {
  const w = world({});
  await w.look();
  assert.equal(w.cards().length, 1);
  w.pass(40);
  await w.look();
  assert.equal(w.cards().length, 1);
});

test('a refused relaunch still tells the owner, without saying it was started', async () => {
  const w = world({ lastWake: 60, refuseDispatch: true });
  await w.look();
  assert.equal(w.cards().length, 1);
  assert.match(w.cards()[0].body, /refus/);
});

test("someone else's issue carrying the marker is neither the card nor closed", async () => {
  const theirs = { number: 5, state: 'open', body: WAKE_STOPPED_MARKER, created_at: '2026-12-28T07:59:00Z', user: { login: 'stranger' }, labels: [] };
  const w = world({ lastWake: 60, issues: [theirs] });
  await w.look();
  assert.equal(w.cards().length, 1);
  w.wakes();
  await w.look();
  assert.equal(theirs.state, 'open');
});

// Every GitHub call fails once, in turn: the pass never throws, a failure is never read as a stop, and the next pass finishes.
test('any GitHub call failing once: nothing wrong is said, and the next pass finishes the work', async () => {
  for (const [lastWake, cards] of [[5, 0], [60, 1]]) {
    for (let k = 0; k < 8; k++) {
      const w = world({ lastWake });
      let n = 0;
      w.fail = () => n++ === k;
      await w.look();
      if (!cards) assert.equal(w.issues.length, 0, `call ${k}`);
      w.pass(1);
      await w.look();
      assert.equal(w.cards().length, cards, `call ${k}`);
      if (cards) assert.ok(w.dispatches >= 1, `call ${k}`);
    }
  }
});
