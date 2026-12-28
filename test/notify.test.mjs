import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { waitingCards, problemCards, NOTIFIED_MARKER } from '../scripts/lib/notify.mjs';
import { agentReply } from '../agent/scripts/release.mjs';
import { markGitHubDown } from '../scripts/lib/ratelimit.mjs';
import { LostTurnError } from '../scripts/lib/lock.mjs';
import { createRelay } from '../scripts/relay.mjs';
import { L } from '../scripts/lib/labels.mjs';

const card = (number, labels, extra = {}) => ({ number, title: `Carte ${number}`, html_url: `https://github.com/o/p/issues/${number}`, labels: labels.map((name) => ({ name })), ...extra });

test('only the waiting-for-owner cases give a card, questions of the agent included', () => {
  const cards = [
    card(1, [L.specReview]), card(2, [L.visualReview], { pull_request: {} }), card(3, [L.acceptance], { pull_request: {} }), card(4, [L.blocked]),
    card(5, [L.building]), card(6, [L.checks], { pull_request: {} }), card(7, [L.grilling]),
  ];
  assert.deepEqual(waitingCards(cards).map((c) => [c.number, c.label]), [[1, L.specReview], [2, L.visualReview], [3, L.acceptance], [4, L.blocked], [7, L.grilling]]);
});

test('a card an agent is working on, or a spec that starts by itself, does not wait for the owner', () => {
  assert.deepEqual(waitingCards([card(1, [L.blocked, L.running]), card(2, [L.specReview, L.autoGo])]), []);
});

test('no file of the factory sends anything to the old phone-alert service any more', () => {
  const old = ['nt', 'fy'].join('');
  const files = execFileSync('git', ['ls-files', 'scripts', 'agent', 'panel', '.github', 'server', 'defaults', 'STACK.md', 'README.md'], { encoding: 'utf8' }).split('\n').filter((f) => /\.(mjs|js|sh|md|ya?ml|json|py)$/.test(f));
  assert.ok(files.length > 100);
  // Issue #980: relay.yml still declares the retired secret, unread, for the projects that pass it. Only that declaration is let through.
  const declaration = `      ${old.toUpperCase()}_TOPIC:\n        required: false\n`;
  const text = (f) => (f === '.github/workflows/relay.yml' ? readFileSync(f, 'utf8').replace(declaration, '') : readFileSync(f, 'utf8'));
  assert.deepEqual(files.filter((f) => text(f).toLowerCase().includes(old)), []);
});

// Issue #964: the factory's robot mentions the owner on the card itself. `fail`: the next posts that break, 'before'
// GitHub wrote anything or 'after' (its answer was lost).
const BOT = { user: { login: 'github-actions[bot]' } };
const OWNER = { user: { login: 'o' }, author_association: 'OWNER' };
function setup({ items, events = {}, comments = {}, fail = [], refs = {}, failState = false }) {
  let id = 1000;
  const gh = {
    listIssues: async ({ labels }) => items.filter((i) => i.labels.some((l) => l.name === labels)),
    listEvents: async (n) => events[n] || [],
    listComments: async (n) => [...(comments[n] || [])],
    comment: async (n, body) => {
      const how = fail.shift();
      if (how === 'before') throw markGitHubDown(new Error('down'));
      (comments[n] ||= []).push({ id: ++id, body, created_at: '2026-01-01T02:00:00Z', ...BOT });
      if (how === 'after') throw markGitHubDown(new Error('answer lost'));
      return { id, body };
    },
    getState: async (name) => refs[name] ?? null,
    setState: async (name, value) => { if (failState) throw new Error('refused'); if (value) refs[name] = structuredClone(value); else delete refs[name]; },
  };
  const relay = () => createRelay({ gh, repo: 'o/projet', config: { runner: 'claude-cloud', maxParallel: 2, stages: {}, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } }, env: {}, fetchImpl: async () => assert.fail('nothing leaves GitHub'), log: () => {} });
  const told = (n = 1) => (comments[n] || []).filter((c) => c.user.login === BOT.user.login && c.body.includes(NOTIFIED_MARKER));
  return { gh, pass: () => relay().notifyWaiting(), told, comments, refs };
}

const labeledAt = (label, id = 7) => [{ id, event: 'labeled', label: { name: label }, created_at: '2026-01-01T00:00:00Z' }];
const round = (id) => ({ id, body: '<!-- factory-agent -->\n❓ **1.** …\n<!-- factory-round -->', created_at: '2026-01-01T00:00:00Z', ...OWNER });
const answer = (id, who = OWNER) => ({ id, body: 'oui à tout', created_at: '2026-01-01T01:00:00Z', ...who });

test('each wait is told once on its card, by a message that mentions the owner and says what to do, however many passes', async () => {
  for (const [label, what] of [[L.specReview, /Spec à valider/], [L.visualReview, /Captures à valider/], [L.acceptance, /Recette prête/], [L.blocked, /bloquée/]]) {
    const s = setup({ items: [card(1, [label])], events: { 1: labeledAt(label) } });
    for (let i = 0; i < 3; i++) await s.pass();
    assert.equal(s.told().length, 1, label);
    assert.match(s.told()[0].body, /@o /);
    assert.match(s.told()[0].body, what);
    assert.equal(agentReply(s.told()[0]), false, 'never taken for the agent speaking');
  }
});

test('a new wait on the same card is told again', async () => {
  const s = setup({ items: [card(1, [L.blocked])], events: { 1: labeledAt(L.blocked, 7) } });
  await s.pass();
  s.gh.listEvents = async () => labeledAt(L.blocked, 8);
  await s.pass();
  assert.equal(s.told().length, 2);
});

test('the agent\'s questions are told once per round, and only while they wait for an answer', async () => {
  const comments = { 1: [] };
  const s = setup({ items: [card(1, [L.grilling])], comments });
  await s.pass();
  assert.equal(s.told().length, 0, 'no question yet');
  comments[1].push(round(11));
  await s.pass(); await s.pass();
  assert.equal(s.told().length, 1);
  assert.match(s.told()[0].body, /questions/i);
  comments[1].push(answer(2000, { user: { login: 'inconnu' }, author_association: 'NONE' }));
  await s.pass();
  assert.equal(s.told().length, 1, 'an outsider answers nothing');
  comments[1].push(answer(2001));
  await s.pass();
  assert.equal(s.told().length, 1, 'answered');
  comments[1].push(round(2002));
  await s.pass(); await s.pass();
  assert.equal(s.told().length, 2, 'the next round');
});

test('questions already answered when the pass looks are not told', async () => {
  const s = setup({ items: [card(1, [L.grilling])], comments: { 1: [round(11), answer(12)] } });
  await s.pass();
  assert.equal(s.told().length, 0);
});

test('a card no longer waiting leaves the state', async () => {
  const s = setup({ items: [], refs: { notified: { 1: [`${L.blocked}@7`] } } });
  await s.pass();
  assert.equal(s.refs.notified, undefined);
});

test('a message that did not leave is sent at the next pass; one that left without an answer is not sent twice', async () => {
  for (const how of ['before', 'after']) {
    const s = setup({ items: [card(1, [L.specReview])], events: { 1: labeledAt(L.specReview) }, fail: [how] });
    for (let i = 0; i < 3; i++) await s.pass();
    assert.equal(s.told().length, 1, how);
  }
});

test('a state that cannot be written never repeats the message', async () => {
  const s = setup({ items: [card(1, [L.specReview])], events: { 1: labeledAt(L.specReview) }, failState: true });
  for (let i = 0; i < 3; i++) await s.pass();
  assert.equal(s.told().length, 1);
});

test('someone else\'s copy of the robot\'s message does not stand for it', async () => {
  const model = setup({ items: [card(1, [L.specReview])], events: { 1: labeledAt(L.specReview) } });
  await model.pass();
  const s = setup({ items: [card(1, [L.specReview])], events: { 1: labeledAt(L.specReview) }, comments: { 1: [{ ...answer(5, { user: { login: 'inconnu' }, author_association: 'NONE' }), body: model.told()[0].body }] } });
  await s.pass();
  assert.equal(s.told().length, 1);
});

test('the newest wait of a card is the one told, whatever order GitHub lists the events in', async () => {
  const label = L.blocked;
  const s = setup({ items: [card(1, [label])], refs: { notified: { 1: [`${label}@8`] } } });
  s.gh.listRepoEvents = async () => [7, 8].map((id) => ({ ...labeledAt(label, id)[0], issue: { number: 1 } }));
  await s.pass();
  assert.equal(s.told().length, 0);
});

// The cards the robot opens for what concerns no card: one per problem, closed by itself.
function board({ fail = [] } = {}) {
  const issues = [];
  const comments = {};
  const broken = () => { const how = fail.shift(); if (how instanceof Error) throw how; return how; };
  const gh = {
    listOpenIssues: async () => { if (broken()) throw markGitHubDown(new Error('down')); return issues.filter((i) => i.state === 'open'); },
    listComments: async (n) => comments[n] || [],
    createIssue: async (title, body, labels = []) => {
      const how = broken();
      if (how === 'before') throw markGitHubDown(new Error('down'));
      const i = { number: issues.length + 1, title, body, labels, state: 'open', ...BOT };
      issues.push(i);
      if (how === 'after') throw markGitHubDown(new Error('answer lost'));
      return i;
    },
    comment: async (n, body) => { (comments[n] ||= []).push({ body, ...BOT }); },
    closeIssue: async (n) => { issues.find((i) => i.number === n).state = 'closed'; },
  };
  let told = {};
  const look = async (problems) => { told = await problemCards({ gh, owner: 'o', told, problems, log: () => {} }); return told; };
  return { gh, issues, comments, look, told: () => told };
}
const disk = (level) => ({ disk: { level, title: 'Serveur de dev', text: `Il reste peu de place (${level}).` } });

test('a problem opens one card that mentions the owner and takes no place, then closes by itself', async () => {
  const b = board();
  for (let i = 0; i < 3; i++) await b.look(disk('low'));
  assert.equal(b.issues.length, 1);
  assert.match(b.issues[0].body, /@o /);
  assert.deepEqual(b.issues[0].labels, []);
  await b.look({ disk: null });
  assert.equal(b.issues[0].state, 'closed');
  assert.deepEqual(b.told(), {});
  await b.look(disk('low'));
  assert.equal(b.issues.length, 2, 'back again: a new card');
});

test('a problem that gets worse is told once more, on the same card', async () => {
  const b = board();
  await b.look(disk('low'));
  for (let i = 0; i < 3; i++) await b.look(disk('full'));
  assert.equal(b.issues.length, 1);
  assert.equal(b.comments[1].length, 1);
  assert.match(b.comments[1][0].body, /@o /);
});

test('a card the owner closed himself is not opened again while the same problem lasts', async () => {
  const b = board();
  await b.look(disk('low'));
  b.issues[0].state = 'closed';
  await b.look(disk('low'));
  assert.equal(b.issues.length, 1);
});

test('a problem not looked at this time keeps its card', async () => {
  const b = board();
  await b.look(disk('low'));
  await b.look({});
  assert.equal(b.issues[0].state, 'open');
  assert.deepEqual(b.told(), { disk: 'low' });
});

test('a card that could not be opened is opened next time; one opened without an answer is not opened twice', async () => {
  for (const how of ['before', 'after']) {
    const b = board({ fail: [undefined, how] });
    for (let i = 0; i < 3; i++) await b.look(disk('low'));
    assert.equal(b.issues.length, 1, how);
  }
});

test('GitHub down when the problem ends: the card is closed at the next look', async () => {
  const fail = [];
  const b = board({ fail });
  await b.look(disk('low'));
  fail.push('down');
  await b.look({ disk: null });
  assert.equal(b.issues[0].state, 'open');
  await b.look({ disk: null });
  assert.equal(b.issues[0].state, 'closed');
});

test('a card whose opening was forgotten (the run stopped before noting it) closes all the same once the problem ends', async () => {
  const b = board();
  await b.look(disk('low'));
  await problemCards({ gh: b.gh, owner: 'o', told: undefined, problems: { disk: null }, log: () => {} });
  assert.equal(b.issues[0].state, 'closed');
});

test('a run that lost its turn stops there', async () => {
  const b = board({ fail: [new LostTurnError('lost')] });
  await assert.rejects(b.look(disk('low')), LostTurnError);
});

test('what is already settled is told by a card closed at once', async () => {
  const b = board();
  await b.look({ public: { level: '1', title: 'Projets devenus publics', text: 'Fait.', done: true } });
  assert.equal(b.issues.length, 1);
  assert.equal(b.issues[0].state, 'closed');
  assert.deepEqual(b.told(), {});
});

test('a card someone else wrote with the robot\'s note is never taken for the robot\'s', async () => {
  const b = board();
  await b.look(disk('low'));
  const c = board();
  c.issues.push({ ...b.issues[0], state: 'open', user: { login: 'inconnu' } });
  await c.look(disk('low'));
  assert.equal(c.issues.length, 2);
  await c.look({ disk: null });
  assert.deepEqual(c.issues.map((i) => i.state), ['open', 'closed']);
});

test('a card whose launch waits for its relaunch sends no alert: the owner already answered (#383)', () => {
  assert.deepEqual(waitingCards([card(3, [L.specReview, L.relaunch])]), []);
  assert.equal(waitingCards([card(4, [L.blocked, L.relaunch], { body: '<!-- factory-relaunch {"blocked":true,"next":null} -->' })]).length, 1, 'given up after 3 hours');
});

// Issue #633: one alert per plan limit, for the first card only.
test('a card set aside for the plan limit alerts only when it is the first of the pause', async () => {
  const { writeRelaunch } = await import('../scripts/lib/relaunch.mjs');
  const state = (first) => writeRelaunch('', { stage: 'build', issue: 1, since: 0, next: null, planLimit: { at: '2026-11-28T14:00:00Z', scope: 'all', family: null, until: null, first, firstCard: null } });
  assert.deepEqual(waitingCards([card(1, [L.building, L.blocked, L.relaunch], { body: state(true) })]).map((c) => [c.number, c.label]), [[1, L.blocked]]);
  assert.deepEqual(waitingCards([card(2, [L.building, L.blocked, L.relaunch], { body: state(false) })]), []);
  assert.deepEqual(waitingCards([card(3, [L.specReview, L.blocked, L.relaunch], { body: state(true) })]).map((c) => [c.number, c.label]), [[3, L.blocked]], 'a refused « go »: the alert says the card is blocked');
});
