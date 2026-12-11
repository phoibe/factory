import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitingCards, alertText, sendAlert } from '../scripts/lib/notify.mjs';
import { createRelay } from '../scripts/relay.mjs';
import { L } from '../scripts/lib/labels.mjs';

const card = (number, labels, extra = {}) => ({ number, title: `Carte ${number}`, html_url: `https://github.com/o/p/issues/${number}`, labels: labels.map((name) => ({ name })), ...extra });

test('only the four waiting-for-owner cases give a card', () => {
  const cards = [
    card(1, [L.specReview]), card(2, [L.visualReview], { pull_request: {} }), card(3, [L.acceptance], { pull_request: {} }), card(4, [L.blocked]),
    card(5, [L.building]), card(6, [L.checks], { pull_request: {} }), card(7, [L.grilling]),
  ];
  assert.deepEqual(waitingCards(cards).map((c) => [c.number, c.label]), [[1, L.specReview], [2, L.visualReview], [3, L.acceptance], [4, L.blocked]]);
});

test('a card an agent is working on, or a spec that starts by itself, does not wait for the owner', () => {
  assert.deepEqual(waitingCards([card(1, [L.blocked, L.running]), card(2, [L.specReview, L.autoGo])]), []);
});

test('the text says the project, what is expected, in French', () => {
  assert.match(alertText('mon-projet', L.specReview), /Spec à valider sur mon-projet/);
  assert.match(alertText('mon-projet', L.visualReview), /Captures à valider sur mon-projet/);
  assert.match(alertText('mon-projet', L.acceptance), /Recette prête sur mon-projet/);
  assert.match(alertText('mon-projet', L.blocked), /bloquée sur mon-projet/);
});

test('sendAlert posts JSON to ntfy with the link, and never throws', async () => {
  const sent = [];
  const ok = await sendAlert({ topic: 'secret-topic', message: 'Salut', click: 'https://x/1', fetchImpl: async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true }; } });
  assert.equal(ok, true);
  assert.equal(sent[0].url, 'https://ntfy.sh');
  assert.deepEqual([sent[0].body.topic, sent[0].body.message, sent[0].body.click], ['secret-topic', 'Salut', 'https://x/1']);
  assert.equal(await sendAlert({ topic: 'secret-topic', message: 'a', fetchImpl: async () => { throw new Error('down'); } }), false);
  assert.equal(await sendAlert({ topic: 'secret-topic', message: 'a', fetchImpl: async () => ({ ok: false, status: 500 }) }), false);
  assert.equal(await sendAlert({ topic: '', message: 'a', fetchImpl: async () => assert.fail('no topic, no call') }), false);
});

// Issue #792: ntfy is the factory's only channel. The keys of the alerts sent live in the factory state `notified`,
// never in a message on the card (which mailed the owner a second time).
function setup({ items, events = {}, comments = {}, topic = 'secret-topic', fail = false, refs = {}, failState = false }) {
  const calls = [];
  const posted = [];
  const gh = {
    listIssues: async ({ labels }) => items.filter((i) => i.labels.some((l) => l.name === labels)),
    listEvents: async (n) => events[n] || [],
    listComments: async (n) => comments[n] || [],
    comment: async (n, body) => { calls.push(['comment', n, body]); return { id: 99, body }; },
    updateComment: async (id, body) => { calls.push(['update', id, body]); },
    getState: async (name) => refs[name] ?? null,
    setState: async (name, value) => { if (failState) throw new Error('rate limit'); calls.push(['state', name]); if (value) refs[name] = structuredClone(value); else delete refs[name]; },
  };
  const fetchImpl = async (url, init) => { posted.push(JSON.parse(init.body)); if (fail) throw new Error('down'); return { ok: true }; };
  const relay = createRelay({ gh, repo: 'o/projet', config: { runner: 'claude-cloud', maxParallel: 2, stages: {}, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } }, env: topic ? { NTFY_TOPIC: topic } : {}, fetchImpl, log: () => {} });
  return { relay, calls, posted, refs };
}

const labeledAt = (label, id = 7) => [{ id, event: 'labeled', label: { name: label }, created_at: '2026-01-01T00:00:00Z' }];

test('the tick alerts once per wait, with project, expectation and link, and writes nothing on the card', async () => {
  const s = setup({ items: [card(1, [L.specReview])], events: { 1: labeledAt(L.specReview) } });
  await s.relay.notifyWaiting();
  assert.equal(s.posted.length, 1);
  assert.match(s.posted[0].message, /Spec à valider sur projet/);
  assert.equal(s.posted[0].click, 'https://github.com/o/p/issues/1');
  await s.relay.notifyWaiting(); // no reminder
  assert.equal(s.posted.length, 1);
  assert.deepEqual(s.calls.filter((c) => c[0] !== 'state'), [], 'no message on the card');
  assert.deepEqual(s.refs.notified, { 1: [`${L.specReview}@7`] });
});

test('a new wait on the same card alerts again', async () => {
  const s = setup({ items: [card(1, [L.blocked])], events: { 1: labeledAt(L.blocked, 7) } });
  await s.relay.notifyWaiting();
  const again = setup({ items: [card(1, [L.blocked])], events: { 1: labeledAt(L.blocked, 8) }, refs: s.refs });
  await again.relay.notifyWaiting();
  assert.equal(again.posted.length, 1);
});

test('a card no longer waiting leaves the state', async () => {
  const s = setup({ items: [], refs: { notified: { 1: [`${L.blocked}@7`] } } });
  await s.relay.notifyWaiting();
  assert.equal(s.refs.notified, undefined);
});

test('without NTFY_TOPIC nothing is sent and nothing is written', async () => {
  const s = setup({ items: [card(1, [L.specReview])], events: { 1: labeledAt(L.specReview) }, topic: '' });
  await s.relay.notifyWaiting();
  assert.deepEqual([s.posted.length, s.calls.length], [0, 0]);
});

test('a failed send does not break the relay and is retried at the next tick', async () => {
  const s = setup({ items: [card(1, [L.specReview])], events: { 1: labeledAt(L.specReview) }, fail: true });
  await s.relay.notifyWaiting();
  assert.equal(s.posted.length, 1);
  assert.deepEqual(s.refs.notified?.[1] || [], [], 'key taken back');
  await s.relay.notifyWaiting();
  assert.equal(s.posted.length, 2); // retried
});

test('a failed state write never repeats the alert endlessly: nothing is sent without the key saved', async () => {
  const s = setup({ items: [card(1, [L.specReview])], events: { 1: labeledAt(L.specReview) }, failState: true });
  await s.relay.notifyWaiting();
  assert.equal(s.posted.length, 0);
});

test('a tick runs the alerts', async () => {
  const s = setup({ items: [card(1, [L.acceptance], { pull_request: {} })], events: { 1: labeledAt(L.acceptance) } });
  await s.relay.notifyWaiting();
  assert.match(s.posted[0].message, /Recette prête/);
});

test('the newest wait of a card is the one alerted, whatever order GitHub lists the events in', async () => {
  const label = L.blocked;
  const refs = { notified: { 1: [`${label}@8`] } };
  const gh = {
    listIssues: async ({ labels }) => (labels === label ? [card(1, [label])] : []),
    listRepoEvents: async () => [
      { id: 7, event: 'labeled', label: { name: label }, created_at: '2026-01-01T00:00:00Z', issue: { number: 1 } },
      { id: 8, event: 'labeled', label: { name: label }, created_at: '2026-02-01T00:00:00Z', issue: { number: 1 } },
    ],
    listEvents: async () => [],
    listComments: async () => [],
    getState: async (name) => refs[name] ?? null,
    setState: async () => { writes.push('state'); },
  };
  const sent = [];
  const writes = [];
  const relay = createRelay({ gh, repo: 'o/p', config: { runner: 'claude-cloud', maxParallel: 2, stages: {}, review: { maxLoops: 3 } }, env: { NTFY_TOPIC: 't' }, fetchImpl: async () => { sent.push(1); return { ok: true }; }, log: () => {} });
  await relay.notifyWaiting();
  assert.deepEqual([sent.length, writes], [0, []]);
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
