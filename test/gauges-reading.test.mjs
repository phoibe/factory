// The automatic reading of the top plan gauges (issue #651): one tiny request to Claude, the weekly percentages read
// from the response headers, written to gauges.json on factory-runners.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODEL, API_URL, requestInit, readingFrom, merged } from '../scripts/lib/gauges.mjs';
import { takeReading } from '../scripts/gauges.mjs';
import { GAUGES_FILE } from '../panel/gauges.mjs';

const ALL_RESET = 1765094400;
const FABLE_RESET = 1796126400;
const HEADERS = {
  'anthropic-ratelimit-unified-7d-utilization': '0.91', 'anthropic-ratelimit-unified-7d-reset': String(ALL_RESET), 'anthropic-ratelimit-unified-7d-status': 'allowed',
  'anthropic-ratelimit-unified-7d_oi-utilization': '1.0', 'anthropic-ratelimit-unified-7d_oi-reset': String(FABLE_RESET), 'anthropic-ratelimit-unified-7d_oi-status': 'rejected',
};
const iso = (s) => new Date(s * 1000).toISOString();
const answer = (status, headers = HEADERS) => ({ status, headers: new Headers(headers) });
const without = (prefix) => Object.fromEntries(Object.entries(HEADERS).filter(([k]) => !k.startsWith(prefix)));
const GOOD = { all: { used: 0.91, reset: iso(ALL_RESET) }, fable: { used: 1, reset: iso(FABLE_RESET) }, error: null };

test('both weekly gauges come from the response headers', () => {
  assert.deepEqual(readingFrom(answer(200)), GOOD);
});

test('a refused request (429, Fable week used up) still gives a good reading', () => {
  assert.deepEqual(readingFrom(answer(429)), GOOD);
});

test('missing headers give no number for that gauge', () => {
  assert.deepEqual(readingFrom(answer(200, without('anthropic-ratelimit-unified-7d_oi'))), { all: GOOD.all, fable: null, error: 'missing' });
  assert.deepEqual(readingFrom(answer(500, {})), { all: null, fable: null, error: 'missing' });
  assert.deepEqual(readingFrom(answer(200, { ...HEADERS, 'anthropic-ratelimit-unified-7d-utilization': 'abc' })), { all: null, fable: GOOD.fable, error: 'missing' });
  assert.deepEqual(readingFrom(answer(200, { ...HEADERS, 'anthropic-ratelimit-unified-7d_oi-reset': 'soon' })), { all: GOOD.all, fable: null, error: 'missing' });
});

test('a key Claude refuses (401, 403) gives no number at all', () => {
  for (const status of [401, 403]) assert.deepEqual(readingFrom(answer(status)), { all: null, fable: null, error: 'refused' });
});

test('a gauge not given keeps its previous value and date; the others take the new date', () => {
  const before = { v: 1, at: '2026-11-30T05:00:00.000Z', error: null, all: { used: 0.5, reset: iso(ALL_RESET), at: '2026-11-30T05:00:00.000Z' }, fable: { used: 0.4, reset: iso(FABLE_RESET), at: '2026-11-30T05:00:00.000Z' } };
  const now = new Date('2026-11-30T08:45:03.000Z');
  const next = merged(before, { all: GOOD.all, fable: null, error: 'missing' }, now);
  assert.deepEqual(next, { v: 1, at: now.toISOString(), error: 'missing', all: { ...GOOD.all, at: now.toISOString() }, fable: before.fable });
  assert.deepEqual(merged(null, GOOD, now), { v: 1, at: now.toISOString(), error: null, all: { ...GOOD.all, at: now.toISOString() }, fable: { ...GOOD.fable, at: now.toISOString() } });
});

// A store standing for the factory-runners branch, and a Claude answering `res` (or failing).
function setup({ stored = null, res = answer(429), fail = false } = {}) {
  const files = { [GAUGES_FILE]: stored };
  const writes = [];
  const calls = [];
  const store = { read: async (p) => files[p] ?? null, write: async (p, v) => { writes.push([p, v]); files[p] = v; } };
  const fetchImpl = async (url, init) => { calls.push({ url, init }); if (fail) throw new Error('network down'); return res; };
  return { store, writes, calls, fetchImpl };
}
const NOW = new Date('2026-11-30T08:45:03.000Z');
const now = () => NOW;
const minutesAgo = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const stored = (at, gaugeAt = at) => ({ v: 1, at, error: null, all: { used: 0.3, reset: iso(ALL_RESET), at: gaugeAt }, fable: { used: 0.2, reset: iso(FABLE_RESET), at: gaugeAt } });

test('a reading less than 10 minutes old is not asked again', async () => {
  const s = setup({ stored: stored(minutesAgo(5)) });
  assert.deepEqual(await takeReading({ token: 'k', store: s.store, fetchImpl: s.fetchImpl, now }), { skipped: true });
  assert.equal(s.calls.length, 0);
  assert.equal(s.writes.length, 0);
});

test('one tiny Fable request with the subscription key, and the file written', async () => {
  const s = setup({ stored: stored(minutesAgo(11)) });
  const { live } = await takeReading({ token: 'k', store: s.store, fetchImpl: s.fetchImpl, now });
  assert.equal(s.calls.length, 1);
  const { url, init } = s.calls[0];
  assert.equal(url, API_URL);
  assert.equal(API_URL, 'https://api.anthropic.com/v1/messages');
  assert.equal(init.method, 'POST');
  const h = new Headers(init.headers);
  assert.equal(h.get('authorization'), 'Bearer k');
  assert.equal(h.get('anthropic-beta'), 'oauth-2025-04-20');
  assert.equal(h.get('anthropic-version'), '2023-06-01');
  assert.equal(h.get('content-type'), 'application/json');
  const body = JSON.parse(init.body);
  assert.equal(MODEL, 'claude-fable-5-2');
  assert.equal(body.model, 'claude-fable-5-2');
  assert.equal(body.max_tokens, 1);
  assert.ok(init.signal, 'the request has a time limit');
  assert.deepEqual(s.writes, [[GAUGES_FILE, live]]);
  assert.deepEqual(live, { v: 1, at: NOW.toISOString(), error: null, all: { ...GOOD.all, at: NOW.toISOString() }, fable: { ...GOOD.fable, at: NOW.toISOString() } });
});

test('requestInit carries the Claude Code system prompt and nothing else of note', () => {
  const init = requestInit('k');
  assert.equal(JSON.parse(init.body).system, 'You are Claude Code, Anthropic\'s official CLI for Claude.');
  assert.deepEqual(JSON.parse(init.body).messages, [{ role: 'user', content: 'ok' }]);
});

test('without a key, the reading is refused without calling Claude', async () => {
  const s = setup({ stored: stored(minutesAgo(30)) });
  const { live } = await takeReading({ token: '', store: s.store, fetchImpl: s.fetchImpl, now });
  assert.equal(s.calls.length, 0);
  assert.equal(live.error, 'refused');
  assert.equal(live.all.used, 0.3, 'the previous numbers stay, stale');
  assert.deepEqual(s.writes.map(([p]) => p), [GAUGES_FILE]);
});

test('a network failure is « missing », the previous numbers kept', async () => {
  const s = setup({ stored: stored(minutesAgo(30)), fail: true });
  const { live } = await takeReading({ token: 'k', store: s.store, fetchImpl: s.fetchImpl, now });
  assert.equal(live.error, 'missing');
  assert.equal(live.at, NOW.toISOString());
  assert.deepEqual(live.fable, stored(minutesAgo(30)).fable);
});

test('an unreadable stored file counts as no reading and is overwritten', async () => {
  for (const bad of [null, 'garbage', { at: 'x' }]) {
    const s = setup({ stored: bad });
    const { live } = await takeReading({ token: 'k', store: s.store, fetchImpl: s.fetchImpl, now });
    assert.equal(s.calls.length, 1);
    assert.equal(live.error, null);
    assert.equal(s.writes.length, 1);
  }
});
