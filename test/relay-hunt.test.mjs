// Issue #708: every 50 delivered requests, the relay's guard opens a « Chasse aux erreurs répétées » card. Issue #801: the
// card is an idea to sort; only the owner's « Garder » (factory:kept) starts it, through the real decision path.
import { test } from 'node:test';
import { withLabelEvents } from './label-events.mjs';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L, AGENT_MARKER } from '../scripts/lib/labels.mjs';

const REPO = 'phoibe/app';
const NOW = Date.parse('2026-12-01T12:00:00Z');
const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', FACTORY_ROUTINE_TOKEN: 'tok' };
const fetchOk = (sink) => async (url, init) => { sink.push({ url, init }); return { ok: true, json: async () => ({ claude_code_session_url: 'https://claude.ai/code/s' }) }; };
const payloadOf = (body) => JSON.parse(JSON.parse(body).text.split('\n\n').slice(1).join('\n\n'));
const at = (min) => new Date(Date.parse('2026-12-01T09:00:00Z') + min * 60_000).toISOString();
const HUB = '/repos/phoibe/factory/contents/pause.json?ref=claude/factory-pause';
const TITLE = 'Chasse aux erreurs répétées';
const STAGE_FILES = ['STACK.md', 'PRODUCT.md', '.factory/stages/stack.md', '.factory/stages/hunt.md', '.factory/AGENT.md'];

// A small fake GitHub: issues and PRs live in `world`, the factory states in `world.refs`, every write in `calls`.
function huntWorld({ hunt, issues = [], prs = [], files = STAGE_FILES, hub = null } = {}) {
  const world = { issues: [...issues], prs: [...prs], refs: hunt === undefined ? {} : { hunt }, hub, files };
  const calls = [];
  const find = (n) => world.issues.find((i) => i.number === n) || world.prs.find((p) => p.number === n);
  const asIssue = (i) => ({ state: i.open === false ? 'closed' : 'open', ...i, labels: (i.labels || []).map((name) => ({ name })) });
  let next = 500;
  const gh = {
    calls,
    getIssue: async (n) => { const i = find(n); return i && asIssue(i); },
    getRepo: async () => ({ default_branch: 'main' }),
    dispatch: async (wf, ref, inputs) => calls.push(['dispatch', wf, ref, inputs]),
    getPr: async (n) => world.prs.find((p) => p.number === n),
    listPulls: async () => world.prs.filter((p) => p.state !== 'closed'),
    listClosedPulls: async () => world.prs.filter((p) => p.state === 'closed'),
    listIssues: async ({ labels }) => world.issues.filter((i) => i.open !== false && i.labels.includes(labels)).map(asIssue),
    listOpenIssues: async () => world.issues.filter((i) => i.open !== false).map(asIssue),
    paginate: async (path) => {
      calls.push(['paginate', path]);
      const q = new URLSearchParams(path.split('?')[1]);
      return world.issues.filter((i) => i.open === false && q.get('state') === 'closed' && i.labels.includes(q.get('labels'))).map(asIssue);
    },
    listComments: async () => [],
    listEvents: async (n) => withLabelEvents(find(n)?.labels, find(n)?.events),
    comment: async (n, body) => calls.push(['comment', n, body]),
    addLabels: async (n, ls) => { calls.push(['add', n, ...ls]); const i = find(n); if (i) i.labels.push(...ls); },
    removeLabel: async (n, l) => { calls.push(['remove', n, l]); const i = find(n); if (i) i.labels = i.labels.filter((x) => x !== l); },
    closeIssue: async (n) => { calls.push(['close', n]); const i = find(n); if (i) i.open = false; },
    getContent: async (path) => (world.files.includes(path) ? { content: '' } : null),
    createIssue: async (title, body, labels) => {
      const number = next++;
      world.issues.push({ number, title, body, labels: [...labels] });
      calls.push(['create', title, body, labels]);
      if (world.createLost) throw new Error('502 Bad Gateway');
      return { number };
    },
    getState: async (name) => { if (world.stateFails) throw new Error('500 Internal Server Error'); return world.refs[name] ?? null; },
    setState: async (name, value) => { calls.push(['setState', name, value]); world.refs[name] = value; },
    request: async (method, path) => (path === HUB && world.hub ? { content: Buffer.from(JSON.stringify(world.hub)).toString('base64') } : null),
  };
  return { gh, world };
}

async function tick(gh, sent = [], logs = []) {
  const relay = createRelay({ gh, repo: REPO, config, env, fetchImpl: fetchOk(sent), now: () => NOW, log: (m) => logs.push(m) });
  await relay.handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  return { sent, logs };
}

// First launches only: in this world no agent ever answers, so the guard relaunches a building card at every tick.
const launchesOf = (sent, n) => sent.map((s) => payloadOf(s.init.body)).filter((p) => p.issue === n && !p.relaunch);
const huntCards = (gh) => gh.calls.filter((c) => c[0] === 'create' && c[1] === TITLE);
// A request delivered by a merged PR from its factory branch.
let num = 1000;
function delivered(labels, mergedAt, { merged = true } = {}) {
  const n = num++;
  return {
    issue: { number: n, open: false, labels: [...labels] },
    pr: { number: n + 5000, state: 'closed', merged_at: merged ? mergedAt : null, closed_at: mergedAt, body: `Closes #${n}`, head: { ref: `claude/issue-${n}-x`, repo: { full_name: REPO } }, labels: [] },
  };
}
const worldWith = (opts, deliveries = []) => huntWorld({ ...opts, issues: [...(opts.issues || []), ...deliveries.map((d) => d.issue)], prs: [...(opts.prs || []), ...deliveries.map((d) => d.pr)] });

test('the 50th delivery opens the hunt card as an idea to sort, never started by itself', async () => {
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(0) } }, [delivered([L.feature], at(10))]);
  const sent = [];
  for (let k = 0; k < 3; k++) await tick(gh, sent);
  const made = huntCards(gh);
  assert.equal(made.length, 1);
  assert.deepEqual(made[0][3], [L.hunt]);
  assert.ok(made[0][2].startsWith(AGENT_MARKER));
  const n = world.issues.find((i) => i.title === TITLE).number;
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[1] === n), 'no step label');
  assert.equal(launchesOf(sent, n).length, 0, 'not launched');
  assert.deepEqual(world.refs.hunt, { count: 0, last: at(10) });
});

test('« Garder » on the hunt idea starts it at the next tick, once; the factory full, it waits in the queue', async () => {
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(0) } }, [delivered([L.feature], at(10))]);
  const sent = [];
  await tick(gh, sent);
  const card = world.issues.find((i) => i.title === TITLE);
  card.labels.push(L.kept);
  for (let k = 0; k < 3; k++) await tick(gh, sent);
  assert.ok(card.labels.includes(L.building), card.labels.join(', '));
  assert.equal(launchesOf(sent, card.number).length, 1);
  assert.equal(launchesOf(sent, card.number)[0].stage, 'hunt');

  const busy = [{ number: 1, labels: [L.feature, L.building] }, { number: 2, labels: [L.bug, L.building] }];
  const full = huntWorld({ hunt: { count: 0, last: at(0) }, issues: [...busy, { number: 42, title: TITLE, body: AGENT_MARKER, labels: [L.hunt, L.kept] }] });
  const none = [];
  await tick(full.gh, none);
  assert.ok(full.gh.calls.some((c) => c[0] === 'add' && c[1] === 42 && c[2] === L.queued));
  assert.equal(launchesOf(none, 42).length, 0);
});

test('« Garder » put by someone who can only triage does not start the hunt idea (issue #817)', async () => {
  const card = { number: 42, title: TITLE, body: AGENT_MARKER, labels: [L.hunt, L.kept], events: [{ event: 'labeled', label: { name: L.kept }, actor: { login: 'sorter' } }] };
  const { gh } = huntWorld({ hunt: { count: 0, last: at(0) }, issues: [card] });
  gh.isWriter = async () => false;
  const sent = [];
  for (let k = 0; k < 2; k++) await tick(gh, sent);
  assert.equal(launchesOf(sent, 42).length, 0);
  assert.ok(!card.labels.includes(L.building));
});

const done = (n, labels, closedAt = at(5), extra = {}) => ({ number: n, open: false, labels, state_reason: 'completed', closed_at: closedAt, ...extra });

test('first run: 60 delivered requests in the history open the card on the first tick', async () => {
  const history = Array.from({ length: 60 }, (_, k) => done(100 + k, [k % 2 ? L.feature : L.bug]));
  const { gh, world } = huntWorld({ issues: history });
  await tick(gh);
  assert.equal(huntCards(gh).length, 1);
  assert.equal(world.refs.hunt.count, 0);
});

test('first run: only the requests closed after the latest hunt count, refused and duplicate ones never', async () => {
  const history = [
    done(90, [L.hunt, L.kept], at(100)),
    ...Array.from({ length: 55 }, (_, k) => done(100 + k, [L.feature], at(50))),
    ...Array.from({ length: 10 }, (_, k) => done(200 + k, [L.bug], at(150))),
    done(300, [L.feature], at(150), { state_reason: 'not_planned' }),
    done(301, [L.feature, L.duplicate], at(150)),
  ];
  const { gh, world } = huntWorld({ issues: history });
  await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.equal(world.refs.hunt.count, 10);
});

test('an open review générale: no card, the count is held at 0', async () => {
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(0) }, issues: [{ number: 7, labels: [L.audit, L.building] }] }, [delivered([L.feature], at(10))]);
  await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.deepEqual(world.refs.hunt, { count: 0, last: at(10) });
});

test('during the plan limit pause no card opens and the count is kept; the pause over, exactly one card', async () => {
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(0) }, hub: { since: new Date(NOW - 3600_000).toISOString(), until: NOW + 3600_000 } }, [delivered([L.feature], at(10))]);
  await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.equal(world.refs.hunt.count, 50);
  world.hub = null;
  await tick(gh);
  await tick(gh);
  assert.equal(huntCards(gh).length, 1);
});

test('an open hunt card: no second card; closed without a PR, the count restarts from 0', async () => {
  const { gh, world } = worldWith({ hunt: { count: 70, last: at(0) }, issues: [{ number: 40, labels: [L.hunt, L.kept, L.building] }] }, [delivered([L.feature], at(10))]);
  await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.deepEqual(world.refs.hunt, { count: 0, last: at(10) });
  world.issues.find((i) => i.number === 40).open = false; // nothing found: closed with no PR
  const more = [delivered([L.feature], at(20)), delivered([L.bug], at(21)), delivered([L.feature], at(22))];
  world.issues.push(...more.map((d) => d.issue));
  world.prs.push(...more.map((d) => d.pr));
  await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.deepEqual(world.refs.hunt, { count: 3, last: at(22) });
});

test('the card created but GitHub\'s answer lost: the next tick opens no second one', async () => {
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(0) } }, [delivered([L.feature], at(10))]);
  world.createLost = true;
  await tick(gh);
  world.createLost = false;
  await tick(gh);
  assert.equal(huntCards(gh).length, 1);
});

test('merges of reviews générales, UI improvements, stack sheets and closed-unmerged PRs do not count', async () => {
  const others = [delivered([L.audit], at(10)), delivered([L.uiPolish], at(11)), delivered([L.stack, L.kept], at(12)), delivered([L.feature], at(13), { merged: false })];
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(0) } }, others);
  await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.equal(world.refs.hunt.count, 49);
});

test('a merge looked at before (back in the list after a late comment) is not counted twice', async () => {
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(10) } }, [delivered([L.feature], at(10)), delivered([L.feature], at(3))]);
  await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.equal(world.refs.hunt.count, 49);
});

test('a project whose instructions do not know the hunt yet: no card, the count kept', async () => {
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(0) }, files: STAGE_FILES.filter((f) => f !== '.factory/stages/hunt.md') }, [delivered([L.feature], at(10))]);
  await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.equal(world.refs.hunt.count, 50);
});

test('the framing under way: no card, the count kept', async () => {
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(0) }, issues: [{ number: 2, labels: [L.project, L.grilling] }] }, [delivered([L.feature], at(10))]);
  await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.equal(world.refs.hunt.count, 50);
});

test('the counter unreadable: logged, nothing opened', async () => {
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(0) } }, [delivered([L.feature], at(10))]);
  world.stateFails = true;
  const { logs } = await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.ok(logs.some((m) => /^hunt: .*500/.test(m)), logs.join('\n'));
});

test('first run while the closed PRs could not be read: the merges already in the history are never counted again', async () => {
  const history = Array.from({ length: 40 }, (_, k) => done(100 + k, [L.feature]));
  const { gh, world } = huntWorld({ issues: history });
  const list = gh.listClosedPulls;
  gh.listClosedPulls = async () => { throw new Error('502 Bad Gateway'); };
  await tick(gh);
  assert.equal(world.refs.hunt.count, 40);
  assert.ok(world.refs.hunt.last, 'a first count always saves where it stopped');
  // Read again at the next tick: the PRs merged before the first count come back in the list.
  gh.listClosedPulls = list;
  const old = Array.from({ length: 10 }, (_, k) => delivered([L.feature], at(k)));
  world.issues.push(...old.map((d) => d.issue));
  world.prs.push(...old.map((d) => d.pr));
  await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.equal(world.refs.hunt.count, 40);
});

// Final review of #708: a card created but never started would hold the count at 0 for ever, autoPick skipping it.
// Issue #801: an idea is never started by itself; once kept, the guard starts it at a later tick, once.

test('the card created but GitHub\'s answer lost: no second card, and it waits for « Garder »', async () => {
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(0) } }, [delivered([L.feature], at(10))]);
  world.createLost = true;
  await tick(gh);
  world.createLost = false;
  const sent = [];
  for (let k = 0; k < 4; k++) await tick(gh, sent);
  assert.equal(huntCards(gh).length, 1);
  const card = world.issues.find((i) => i.title === TITLE);
  assert.deepEqual(card.labels, [L.hunt]);
  assert.equal(launchesOf(sent, card.number).length, 0);
});

test('the counter not saved right after the card is created: no second card, the count reset later', async () => {
  const { gh, world } = worldWith({ hunt: { count: 49, last: at(0) } }, [delivered([L.feature], at(10))]);
  const real = gh.setState;
  let failed = false;
  gh.setState = async (name, v) => { if (name === 'hunt' && v.count === 0 && !failed) { failed = true; throw new Error('502 Bad Gateway'); } return real(name, v); };
  const sent = [];
  for (let k = 0; k < 3; k++) await tick(gh, sent);
  assert.equal(huntCards(gh).length, 1);
  const card = world.issues.find((i) => i.title === TITLE);
  assert.equal(launchesOf(sent, card.number).length, 0);
  assert.deepEqual(world.refs.hunt, { count: 0, last: at(10) });
});

test('a hunt card already moving (blocked, or with its PR) is never started again', async () => {
  const pr = { number: 900, state: 'open', body: 'Closes #42', head: { ref: 'claude/issue-42-chasse', repo: { full_name: REPO } }, labels: [] };
  const issues = [{ number: 41, labels: [L.hunt, L.kept, L.blocked] }, { number: 42, labels: [L.hunt, L.kept] }];
  const { gh } = huntWorld({ hunt: { count: 0, last: at(0) }, issues, prs: [pr] });
  const sent = [];
  await tick(gh, sent);
  assert.equal(sent.length, 0);
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && [41, 42].includes(c[1])), JSON.stringify(gh.calls));
});

// Round 2 of the final review: a stranded card is started once. A launch that fails for a lasting reason says so on
// the card once, then the card waits for the owner's message (like any card after a failed launch); never during the
// plan limit pause.
const strandedCard = () => [{ number: 42, title: TITLE, body: AGENT_MARKER, labels: [L.hunt, L.kept] }];
const commentsOn = (gh, n) => gh.calls.filter((c) => c[0] === 'comment' && c[1] === n);
async function tickWith(gh, { fetchImpl, env: e = env } = {}) {
  const relay = createRelay({ gh, repo: REPO, config, env: e, fetchImpl, now: () => NOW, log: () => {} });
  await relay.handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
}
// The fake keeps the comments the factory writes, as GitHub does.
function withComments(gh) {
  gh.listComments = async (n) => commentsOn(gh, n).map((c) => ({ body: c[2], user: { login: 'github-actions[bot]' } }));
  return gh;
}

test('a stranded card the routine refuses (401): one message, then it waits for the owner', async () => {
  const { gh } = huntWorld({ hunt: { count: 0, last: at(0) }, issues: strandedCard() });
  withComments(gh);
  const refused = async () => ({ ok: false, status: 401, text: async () => 'unauthorized', json: async () => ({}) });
  for (let k = 0; k < 5; k++) await tickWith(gh, { fetchImpl: refused });
  assert.equal(commentsOn(gh, 42).length, 1, JSON.stringify(commentsOn(gh, 42)));
});

test('a stranded card with the routine secrets missing: one message, then it waits for the owner', async () => {
  const { gh } = huntWorld({ hunt: { count: 0, last: at(0) }, issues: strandedCard() });
  withComments(gh);
  for (let k = 0; k < 5; k++) await tickWith(gh, { fetchImpl: fetchOk([]), env: {} });
  assert.equal(commentsOn(gh, 42).length, 1, JSON.stringify(commentsOn(gh, 42)));
});

test('a stranger\'s comment on the kept hunt idea does not hold it back: it starts', async () => {
  const { gh, world } = huntWorld({ hunt: { count: 0, last: at(0) }, issues: strandedCard() });
  gh.listComments = async () => [{ body: 'hello', user: { login: 'stranger' }, author_association: 'NONE' }];
  const sent = [];
  for (let k = 0; k < 3; k++) await tick(gh, sent);
  assert.ok(world.issues[0].labels.includes(L.building), world.issues[0].labels.join(', '));
  assert.equal(launchesOf(sent, 42).length, 1);
});

test('a stranded card is not started during the plan limit pause, and starts once it is over', async () => {
  const { gh, world } = huntWorld({ hunt: { count: 0, last: at(0) }, issues: strandedCard(), hub: { since: new Date(NOW - 3600_000).toISOString(), until: NOW + 3600_000 } });
  const sent = [];
  for (let k = 0; k < 3; k++) await tick(gh, sent);
  assert.equal(launchesOf(sent, 42).length, 0);
  assert.deepEqual(world.issues[0].labels, [L.hunt, L.kept]);
  world.hub = null;
  await tick(gh, sent);
  assert.equal(launchesOf(sent, 42).length, 1);
});

// Issue #732: the forms put their label for any author; an outsider's issue neither holds the hunt nor counts.
const stranger = { user: { login: 'stranger' }, author_association: 'NONE' };
test('an outsider\'s issue labelled as framing does not hold the due hunt back', async () => {
  const { gh } = worldWith({ hunt: { count: 49, last: at(0) }, issues: [{ number: 2, labels: [L.project], ...stranger }] }, [delivered([L.feature], at(10))]);
  await tick(gh);
  assert.equal(huntCards(gh).length, 1);
});

test('first run: requests an outsider opened and closed himself are not counted as deliveries', async () => {
  const history = [
    ...Array.from({ length: 10 }, (_, k) => done(100 + k, [L.feature])),
    ...Array.from({ length: 60 }, (_, k) => done(200 + k, [L.bug], at(5), stranger)),
  ];
  const { gh, world } = huntWorld({ issues: history });
  await tick(gh);
  assert.equal(huntCards(gh).length, 0);
  assert.equal(world.refs.hunt.count, 10);
});
