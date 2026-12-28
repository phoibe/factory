import { test } from 'node:test';
import assert from 'node:assert/strict';
import { github } from '../scripts/lib/github.mjs';
import { withLock, LostTurnError, isLostTurn } from '../scripts/lib/lock.mjs';

const answer = (status, body = {}) => ({ ok: status < 400, status, json: async () => body, text: async () => 'x', headers: new Map() });
const client = (answers, sink = []) => github({
  token: 't', repo: 'o/r', sleep: async () => {},
  fetchImpl: async (url, init) => { sink.push(init.method); const a = answers.shift(); if (a instanceof Error) throw a; return a; },
});

test('a GitHub 503 is retried instead of killing the step (PR #162)', async () => {
  const gh = client([answer(503), answer(200, { number: 162 })]);
  assert.equal((await gh.getPr(162)).number, 162);
});

test('a network error is retried too', async () => {
  const gh = client([new Error('ECONNRESET'), answer(200, { number: 1 })]);
  assert.equal((await gh.getPr(1)).number, 1);
});

test('a POST that hit a network error is not repeated (the server may have applied it), a PATCH is', async () => {
  const sink = [];
  await assert.rejects(client([new Error('ECONNRESET'), answer(201, { id: 1 })], sink).comment(1, 'hi'), /ECONNRESET/);
  assert.equal(sink.length, 1);
  const patched = [];
  await client([new Error('ECONNRESET'), answer(200, {})], patched).updateIssue(1, { body: 'x' });
  assert.deepEqual(patched, ['PATCH', 'PATCH']);
});

test('retries stop after a few tries and the error is reported', async () => {
  const sink = [];
  const gh = client([answer(503), answer(503), answer(503), answer(503)], sink);
  await assert.rejects(gh.getPr(1), /503/);
  assert.equal(sink.length, 4);
});

test('a POST is not repeated on a 500/502 (it may have been written), only on 503', async () => {
  const sink = [];
  await assert.rejects(client([answer(502)], sink).comment(1, 'hi'), /502/);
  assert.equal(sink.length, 1);
  assert.ok(await client([answer(503), answer(201, { id: 1 })]).comment(1, 'hi'));
});

test('a 4xx is not retried', async () => {
  const sink = [];
  await assert.rejects(client([answer(422)], sink).merge(1), /422/);
  assert.equal(sink.length, 1);
});

const limited = (status, headers) => ({ ok: false, status, json: async () => ({}), text: async () => 'rate limit', headers: new Map(Object.entries(headers)) });

test('a 429 pauses for the time GitHub asks, then the same call is retried', async () => {
  const waits = [];
  const answers = [limited(429, { 'retry-after': '3' }), answer(200, { number: 5 })];
  const gh = github({ token: 't', repo: 'o/r', sleep: async (ms) => { waits.push(ms); }, fetchImpl: async () => answers.shift() });
  assert.equal((await gh.getPr(5)).number, 5);
  assert.deepEqual(waits, [3000]);
});

test('a rate-limited POST is retried (GitHub did not apply it)', async () => {
  const sink = [];
  const gh = client([limited(403, { 'retry-after': '1' }), answer(201, { id: 1 })], sink);
  assert.ok(await gh.comment(1, 'hi'));
  assert.equal(sink.length, 2);
});

test('a wait too long to spend in place throws RateLimited, the event is taken up later', async () => {
  const gh = client([limited(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800) })]);
  await assert.rejects(gh.getPr(1), (e) => e.rateLimited === true && e.waitMs > 60_000);
});

test('a 403 without rate-limit headers is thrown at once (a refused permission)', async () => {
  const sink = [];
  await assert.rejects(client([limited(403, {})], sink).merge(1), (e) => /403/.test(e.message) && !e.rateLimited);
  assert.equal(sink.length, 1);
});

test('paginated reads pause on the rate limit too', async () => {
  const gh = client([limited(429, { 'retry-after': '2' }), answer(200, [{ id: 1, user: { login: 'o' } }])]);
  assert.deepEqual(await gh.listComments(1), [{ id: 1, user: { login: 'o' } }]);
});

test('pauses stop once three minutes were spent waiting in one run: the event is then taken up later', async () => {
  const many = Array.from({ length: 10 }, () => limited(429, { 'retry-after': '50' }));
  const gh = client([...many, answer(200, { number: 1 })]);
  await gh.getPr(1).catch(() => {});
  await gh.getPr(1).catch(() => {});
  await assert.rejects(gh.getPr(1), (e) => e.rateLimited === true);
});

test('no pause runs past the job\'s time: after 12 minutes of run, the limit is passed on so the event is taken up later', async () => {
  let t = 0;
  const gh = github({ token: 't', repo: 'o/r', now: () => t, sleep: async () => {}, fetchImpl: async () => answers.shift() });
  const answers = [limited(429, { 'retry-after': '30' }), answer(200, { number: 1 })];
  t = 11.8 * 60_000;
  await assert.rejects(gh.getPr(1), (e) => e.rateLimited === true);
});

test('a factory state is kept in a ref whose commit message is the JSON, and removed with null', async () => {
  const refs = {};
  const commits = {};
  let seq = 0;
  const gh = github({
    token: 't', repo: 'o/r', sleep: async () => {},
    fetchImpl: async (url, init) => {
      const path = new URL(url).pathname.replace('/repos/o/r', '');
      const body = init.body ? JSON.parse(init.body) : null;
      if (init.method === 'POST' && path === '/git/trees') return answer(201, { sha: 'tree' });
      if (init.method === 'POST' && path === '/git/commits') { const sha = `c${++seq}`; commits[sha] = body.message; return answer(201, { sha }); }
      if (init.method === 'POST' && path === '/git/refs') { refs[body.ref.replace('refs/', '')] = body.sha; return answer(201, {}); }
      const ref = path.replace(/^\/git\/refs?\//, '');
      if (init.method === 'PATCH') { if (!refs[ref]) return answer(422); refs[ref] = body.sha; return answer(200, {}); }
      if (init.method === 'DELETE') { delete refs[ref]; return answer(204); }
      if (path.startsWith('/git/commits/')) return answer(200, { message: commits[path.split('/').pop()] });
      return refs[ref] ? answer(200, { object: { sha: refs[ref] } }) : answer(404);
    },
  });
  assert.equal(await gh.getState('sync'), null);
  await gh.setState('sync', { tries: 1 });
  assert.deepEqual(await gh.getState('sync'), { tries: 1 });
  await gh.setState('sync', { tries: 2 });
  assert.deepEqual(await gh.getState('sync'), { tries: 2 });
  await gh.setState('sync', null);
  assert.equal(await gh.getState('sync'), null);
});

// Issue #212: the queue lock's sign of life moves the lock forward, never over a run that took it over.
test('the queue lock gives a sign of life by moving its ref forward, and knows when it lost it', async () => {
  const calls = [];
  const replies = {
    'GET /git/ref/factory/lock': [null, { object: { sha: 'taken-over' } }],
    'POST /git/trees': [{ sha: 'tree1' }],
    'POST /git/commits': [{ sha: 'c1' }, { sha: 'c2' }, { sha: 'c3' }],
    'POST /git/refs': [{}],
    'PATCH /git/refs/factory/lock': [{}, 422],
  };
  const gh = github({
    token: 't', repo: 'o/r', sleep: async () => {},
    fetchImpl: async (url, init) => {
      const key = `${init.method} ${url.replace('https://api.github.com/repos/o/r', '')}`;
      calls.push({ key, body: init.body ? JSON.parse(init.body) : null });
      const a = (replies[key] || []).shift();
      if (a === null) return answer(404);
      if (a === 422) return answer(422);
      return answer(200, a);
    },
  });
  assert.equal(await gh.queueLock.acquire(), true);
  assert.equal(await gh.queueLock.refresh(), true);
  const beat = calls.filter((c) => c.key === 'POST /git/commits')[1].body;
  assert.deepEqual(beat.parents, ['c1']);
  assert.equal(beat.tree, 'tree1');
  const patch = calls.find((c) => c.key === 'PATCH /git/refs/factory/lock').body;
  assert.deepEqual(patch, { sha: 'c2', force: false });
  // Someone took the lock over: the fast-forward is refused, and this run no longer owns it.
  assert.equal(await gh.queueLock.refresh(), false);
  const before = calls.length;
  await gh.queueLock.release();
  assert.ok(!calls.slice(before).some((c) => c.key.startsWith('DELETE')), 'never drops a lock it lost');
});

test('a sign of life whose answer was lost but that went through is not taken for a lost lock', async () => {
  const replies = {
    'GET /git/ref/factory/lock': [null, { object: { sha: 'c2' } }],
    'POST /git/trees': [{ sha: 'tree1' }],
    'POST /git/commits': [{ sha: 'c1' }, { sha: 'c2' }],
    'POST /git/refs': [{}],
    'PATCH /git/refs/factory/lock': [422],
  };
  const gh = github({
    token: 't', repo: 'o/r', sleep: async () => {},
    fetchImpl: async (url, init) => {
      const a = (replies[`${init.method} ${url.replace('https://api.github.com/repos/o/r', '')}`] || []).shift();
      return a === null ? answer(404) : a === 422 ? answer(422) : answer(200, a);
    },
  });
  await gh.queueLock.acquire();
  assert.equal(await gh.queueLock.refresh(), true);
});

test('a late sign of life from an earlier hold never spoils the next hold of the same run', async () => {
  let releasePatch;
  const replies = {
    'GET /git/ref/factory/lock': [null, { object: { sha: 'c1' } }, null, { object: { sha: 'd1' } }, { object: { sha: 'd1' } }],
    'POST /git/trees': [{ sha: 't1' }, { sha: 't2' }],
    'POST /git/commits': [{ sha: 'c1' }, { sha: 'c2' }, { sha: 'd1' }],
    'POST /git/refs': [{}, {}],
    'DELETE /git/refs/factory/lock': [{}, {}],
  };
  const calls = [];
  const gh = github({
    token: 't', repo: 'o/r', sleep: async () => {},
    fetchImpl: async (url, init) => {
      const key = `${init.method} ${url.replace('https://api.github.com/repos/o/r', '')}`;
      calls.push(key);
      if (key === 'PATCH /git/refs/factory/lock') return new Promise((r) => { releasePatch = () => r(answer(422)); });
      const a = (replies[key] || []).shift();
      if (key.startsWith('DELETE')) return answer(204);
      return a === null ? answer(404) : answer(200, a);
    },
  });
  await gh.queueLock.acquire(); // c1
  const late = gh.queueLock.refresh(); // PATCH c1 -> c2 hangs
  await new Promise((r) => setImmediate(r));
  await gh.queueLock.release(); // ref is c1: dropped
  await gh.queueLock.acquire(); // d1, the next hold
  releasePatch();
  assert.equal(await late, false);
  const before = calls.length;
  await gh.queueLock.release();
  assert.ok(calls.slice(before).includes('DELETE /git/refs/factory/lock'), 'the next hold is still released');
});

test('a sign of life refused while the lock is still ours keeps the lock (a failed send, not a lost lock)', async () => {
  const calls = [];
  const replies = {
    'GET /git/ref/factory/lock': [null, { object: { sha: 'c1' } }, { object: { sha: 'c1' } }],
    'POST /git/trees': [{ sha: 't1' }],
    'POST /git/commits': [{ sha: 'c1' }, { sha: 'c2' }],
    'POST /git/refs': [{}],
  };
  const gh = github({
    token: 't', repo: 'o/r', sleep: async () => {},
    fetchImpl: async (url, init) => {
      const key = `${init.method} ${url.replace('https://api.github.com/repos/o/r', '')}`;
      calls.push(key);
      if (key.startsWith('PATCH')) return answer(422);
      if (key.startsWith('DELETE')) return answer(204);
      const a = (replies[key] || []).shift();
      return a === null ? answer(404) : answer(200, a);
    },
  });
  await gh.queueLock.acquire();
  await assert.rejects(gh.queueLock.refresh(), /422/);
  await gh.queueLock.release();
  assert.ok(calls.includes('DELETE /git/refs/factory/lock'), 'still released at the end');
});

test('the PRs of one branch are asked with the owner prefix GitHub expects, closed and merged ones included', async () => {
  const urls = [];
  const gh = github({ token: 't', repo: 'o/r', sleep: async () => {}, fetchImpl: async (url) => { urls.push(url); return answer(200, []); } });
  await gh.pullsByHead('claude/revert-pr-10');
  assert.match(urls[0], /\/repos\/o\/r\/pulls\?state=all&per_page=30&head=o%3Aclaude%2Frevert-pr-10$/);
});

test("the comments and reviews the relay reads lose the factory notes of strangers (issue #339)", async () => {
  const thread = [
    { id: 1, body: '<!-- factory-agent -->\nbloqué\n<!-- factory-waits-for #12 -->', user: { login: 'o' } },
    { id: 2, body: '<!-- factory-agent -->\n<!-- factory-waits-done -->', user: { login: 'stranger' }, author_association: 'NONE' },
  ];
  for (const read of [(gh) => gh.listComments(1), (gh) => gh.listCommentsSince(1, '2026-01-01T00:00:00Z'), (gh) => gh.listReviews(1)]) {
    const got = await read(client([answer(200, structuredClone(thread))]));
    assert.equal(got[0].body, thread[0].body);
    assert.equal(got[1].body.includes('<!-- factory-'), false);
  }
});

// Issue #372: refs/factory/live, the commit the site's version tag names, and the tag's short id resolved.
test('the live ref is created, moved and removed; a missing one reads as null', async () => {
  const refs = {};
  const seen = [];
  const gh = github({
    token: 't', repo: 'o/r', sleep: async () => {},
    fetchImpl: async (url, init) => {
      const path = new URL(url).pathname.replace('/repos/o/r', '');
      const body = init.body ? JSON.parse(init.body) : null;
      seen.push(`${init.method} ${path}`);
      if (init.method === 'POST' && path === '/git/refs') { refs[body.ref.replace('refs/', '')] = body.sha; return answer(201, {}); }
      const ref = path.replace(/^\/git\/refs?\//, '');
      if (init.method === 'PATCH') { if (!refs[ref]) return answer(422); refs[ref] = body.sha; return answer(200, {}); }
      if (init.method === 'DELETE') { if (!refs[ref]) return answer(422); delete refs[ref]; return answer(204); }
      return refs[ref] ? answer(200, { object: { sha: refs[ref] } }) : answer(404);
    },
  });
  assert.equal(await gh.getLiveRef(), null);
  await gh.setLiveRef('aaa');
  assert.equal(await gh.getLiveRef(), 'aaa');
  assert.ok(seen.includes('POST /git/refs'));
  await gh.setLiveRef('bbb');
  assert.equal(await gh.getLiveRef(), 'bbb');
  await gh.setLiveRef(null);
  assert.equal(await gh.getLiveRef(), null);
  await gh.setLiveRef(null); // already gone: no error
  assert.ok(seen.includes('GET /git/ref/factory/live'));
});

test('a version tag naming a commit GitHub does not know resolves to null (404 or 422), other errors throw', async () => {
  assert.deepEqual(await client([answer(200, { sha: 'full' })]).resolveCommit('abc1234'), { sha: 'full' });
  assert.equal(await client([answer(422)]).resolveCommit('fffffff'), null);
  assert.equal(await client([answer(404)]).resolveCommit('fffffff'), null);
  await assert.rejects(client([answer(403)]).resolveCommit('abc1234'));
});

test('the latest release is read from GitHub, and a project without one gives null (#615)', async () => {
  assert.deepEqual(await client([answer(200, { tag_name: 'v0.20.0', published_at: '2026-11-25T10:13:07Z' })]).latestRelease(), { tag_name: 'v0.20.0', published_at: '2026-11-25T10:13:07Z' });
  assert.equal(await client([answer(404)]).latestRelease(), null);
});

// A connection that never answers must not eat the whole job (15 min) and lose the owner's message with it.
test('a GitHub request that never answers is abandoned after the time limit: a read is tried again, then fails', async () => {
  let calls = 0;
  const hang = (url, init) => { calls++; return new Promise((_, ko) => { const alive = setTimeout(() => {}, 5000); init.signal?.addEventListener('abort', () => { clearTimeout(alive); ko(init.signal.reason); }); }); };
  const gh = github({ token: 't', repo: 'o/r', fetchImpl: hang, sleep: async () => {}, timeoutMs: 20 });
  await assert.rejects(gh.request('GET', '/repos/{repo}/issues'));
  assert.ok(calls > 1, 'the read is tried again');
});

test('a write that never answers is abandoned once, never sent twice', async () => {
  let calls = 0;
  const hang = (url, init) => { calls++; return new Promise((_, ko) => { const alive = setTimeout(() => {}, 5000); init.signal?.addEventListener('abort', () => { clearTimeout(alive); ko(init.signal.reason); }); }); };
  const gh = github({ token: 't', repo: 'o/r', fetchImpl: hang, sleep: async () => {}, timeoutMs: 20 });
  await assert.rejects(gh.request('POST', '/repos/{repo}/issues', { title: 'x' }));
  assert.equal(calls, 1);
});

// A waiting run polls every 4 s for up to 13 min: a commit never changes, so its date is read once, not at each poll.
test('a run waiting for the lock reads the date of the same lock commit only once', async () => {
  const keys = [];
  const gh = github({
    token: 't', repo: 'o/r', sleep: async () => {},
    fetchImpl: async (url, init) => {
      const key = `${init.method} ${url.replace('https://api.github.com/repos/o/r', '')}`;
      keys.push(key);
      if (key === 'GET /git/ref/factory/lock') return answer(200, { object: { sha: 'held' } });
      if (key === 'GET /git/commits/held') return answer(200, { committer: { date: new Date(Date.now() - 1000).toISOString() } });
      return answer(404);
    },
  });
  for (let i = 0; i < 5; i++) {
    assert.equal(await gh.queueLock.acquire(), false);
    assert.ok((await gh.queueLock.ageMs()) >= 1000);
  }
  assert.equal(keys.filter((k) => k === 'GET /git/commits/held').length, 1);
});

// ---- Fewer counted reads (issue #491): an unchanged answer read again in the same run is a free 304 ----
const tagged = (status, body, headers = {}) => ({ ok: status < 400, status, json: async () => body, text: async () => 'x', headers: new Map(Object.entries(headers)) });
const recorder = (answers) => {
  const sent = [];
  const gh = github({ token: 't', repo: 'o/r', sleep: async () => {}, fetchImpl: async (url, init) => { sent.push({ url, method: init.method, headers: init.headers }); return answers.shift(); } });
  return { gh, sent };
};

test('a read made again in the same run asks « changed? » and a 304 gives back the first answer, for free', async () => {
  const { gh, sent } = recorder([
    tagged(200, { number: 7, title: 'A' }, { etag: 'W/"a"', 'x-ratelimit-remaining': '900', 'x-ratelimit-limit': '1000' }),
    tagged(304, null, { etag: 'W/"a"', 'x-ratelimit-remaining': '900', 'x-ratelimit-limit': '1000' }),
  ]);
  assert.equal((await gh.getIssue(7)).title, 'A');
  assert.equal((await gh.getIssue(7)).title, 'A');
  assert.equal(sent[0].headers['if-none-match'], undefined);
  assert.equal(sent[1].headers['if-none-match'], 'W/"a"');
  const u = gh.usage();
  assert.equal(u.reads, 1);
  assert.equal(u.free, 1);
  assert.equal(u.remaining, 900);
  assert.equal(u.limit, 1000);
});

test('a resource that changed between two reads is read fresh: never the old answer', async () => {
  const { gh } = recorder([tagged(200, { number: 7, title: 'A' }, { etag: 'W/"a"' }), tagged(200, { number: 7, title: 'B' }, { etag: 'W/"b"' })]);
  await gh.getIssue(7);
  assert.equal((await gh.getIssue(7)).title, 'B');
  assert.equal(gh.usage().reads, 2);
});

test('writes never use the cache, and are tallied apart', async () => {
  const { gh, sent } = recorder([tagged(200, { number: 7 }, { etag: 'W/"a"' }), tagged(200, {}, {}), tagged(201, { id: 1 }, {})]);
  await gh.getIssue(7);
  await gh.updateIssue(7, { body: 'x' });
  await gh.comment(7, 'hi');
  assert.ok(sent.slice(1).every((s) => !s.headers['if-none-match']));
  assert.deepEqual([gh.usage().reads, gh.usage().writes], [1, 2]);
});

test('the same address with another format is another answer', async () => {
  const { gh, sent } = recorder([tagged(200, { number: 7 }, { etag: 'W/"a"' }), tagged(200, { number: 7, body_html: '<p>' }, { etag: 'W/"h"' })]);
  await gh.getIssue(7);
  await gh.getIssueHtml(7);
  assert.equal(sent[1].headers['if-none-match'], undefined);
});

test('a 404 is not kept: the next read asks plainly', async () => {
  const { gh, sent } = recorder([tagged(404, null, { etag: 'W/"n"' }), tagged(200, { number: 7 }, {})]);
  assert.equal(await gh.getIssue(7), null);
  assert.equal((await gh.getIssue(7)).number, 7);
  assert.equal(sent[1].headers['if-none-match'], undefined);
});

test('each page of a long list has its own « changed? » question', async () => {
  const next = { etag: 'W/"p1"', link: '<https://api.github.com/repos/o/r/issues?state=open&per_page=100&page=2>; rel="next"' };
  const { gh, sent } = recorder([
    tagged(200, [{ number: 1 }], next), tagged(200, [{ number: 2 }], { etag: 'W/"p2"' }),
    tagged(304, null, next), tagged(304, null, { etag: 'W/"p2"' }),
  ]);
  assert.deepEqual((await gh.listOpenIssues()).map((i) => i.number), [1, 2]);
  assert.deepEqual((await gh.listOpenIssues()).map((i) => i.number), [1, 2]);
  assert.deepEqual(sent.slice(2).map((s) => s.headers['if-none-match']), ['W/"p1"', 'W/"p2"']);
  assert.deepEqual([gh.usage().reads, gh.usage().free], [2, 2]);
});

test('reads are tallied by kind of address, numbers and commits put aside', async () => {
  const { gh } = recorder([tagged(200, [], {}), tagged(200, [], {}), tagged(200, {}, {})]);
  await gh.listComments(3);
  await gh.listComments(4);
  await gh.getCommit('0123456789abcdef0123456789abcdef01234567');
  assert.deepEqual(gh.usage().routes, { 'GET /repos/{repo}/issues/:n/comments': 2, 'GET /repos/{repo}/git/commits/:sha': 1 });
});

test('the end-of-run summary says what was read, what was free and the reserve left', async () => {
  const { formatUsage } = await import('../scripts/lib/github-usage.mjs');
  const text = formatUsage({ reads: 12, free: 30, writes: 4, remaining: 870, limit: 1000, routes: { 'GET /repos/{repo}/issues': 7, 'GET /repos/{repo}/pulls': 3, 'GET /repos/{repo}/issues/:n': 2 } });
  assert.match(text, /^GitHub usage: 12 counted reads, 30 free \(304\), 4 writes, reserve 870\/1000/);
  assert.match(text, /\n  7 GET \/repos\/\{repo\}\/issues\n  3 GET \/repos\/\{repo\}\/pulls\n  2 GET/);
  assert.match(formatUsage({ reads: 0, free: 0, writes: 0, remaining: null, limit: null, routes: {} }), /reserve unknown/);
});

test('the open cards of one label come from the one list of open issues, read once per run (issue #491)', async () => {
  const open = [
    { number: 3, created_at: '2026-11-03', labels: [{ name: 'factory:queued' }] },
    { number: 2, created_at: '2026-11-02', labels: [{ name: 'factory:checks' }], pull_request: {} },
    { number: 1, created_at: '2026-11-01', labels: [{ name: 'factory:queued' }, { name: 'factory:kept' }] },
  ];
  const { gh, sent } = recorder([tagged(200, open, { etag: 'W/"o"' }), tagged(304, null, { etag: 'W/"o"' }), tagged(200, [{ number: 9 }], {})]);
  assert.deepEqual((await gh.listIssues({ labels: 'factory:queued' })).map((i) => i.number), [3, 1]);
  assert.deepEqual((await gh.listIssues({ labels: 'factory:queued', sort: 'created', direction: 'asc' })).map((i) => i.number), [1, 3]);
  assert.match(sent[0].url, /\/issues\?state=open&per_page=100$/);
  assert.equal(sent[1].headers['if-none-match'], 'W/"o"');
  assert.deepEqual([gh.usage().reads, gh.usage().free], [1, 1]);
  // Any other question (closed ones too) is still asked to GitHub as it is.
  await gh.listIssues({ labels: 'factory:stack', state: 'all' });
  assert.match(sent[2].url, /state=all.*labels=factory%3Astack/);
});

test('a long list read twice keeps all its pages: GitHub\'s 304 carries no « next page » link (review of #491)', async () => {
  const next = { etag: 'W/"p1"', link: '<https://api.github.com/repos/o/r/issues/5/events?per_page=100&page=2>; rel="next"' };
  const { gh } = recorder([
    tagged(200, [{ id: 1 }], next), tagged(200, [{ id: 2 }], { etag: 'W/"p2"' }),
    tagged(304, null, { etag: 'W/"p1"' }), tagged(304, null, { etag: 'W/"p2"' }),
  ]);
  assert.deepEqual((await gh.listEvents(5)).map((e) => e.id), [1, 2]);
  assert.deepEqual((await gh.listEvents(5)).map((e) => e.id), [1, 2]);
});

const openItem = (number, label) => ({ number, created_at: `2026-11-${String(number).padStart(2, '0')}`, labels: [{ name: label }] });

test('a label is matched like GitHub does, whatever its case (review of #491)', async () => {
  const { gh } = recorder([tagged(200, [openItem(4, 'Factory:Queued')], { etag: 'W/"o"' })]);
  assert.deepEqual((await gh.listIssues({ labels: 'factory:queued' })).map((i) => i.number), [4]);
});

test('with a full page of open cards or more, each label is asked to GitHub as before (review of #491)', async () => {
  const many = Array.from({ length: 100 }, (_, k) => openItem(k + 1, 'factory:building'));
  const { gh, sent } = recorder([tagged(200, many, { etag: 'W/"o"' }), tagged(200, [openItem(7, 'factory:queued')], {})]);
  assert.deepEqual((await gh.listIssues({ labels: 'factory:queued' })).map((i) => i.number), [7]);
  assert.match(sent[1].url, /labels=factory%3Aqueued/);
});

// Issue #490: an owner's « go » answered by a GitHub outage longer than the retries was lost. The client marks such
// failures so the relay can end on its « retried at the next tick » step instead of failing for good.
test('a GitHub outage that outlasts the retries is marked as such (5xx, or no answer at all)', async () => {
  const { isGitHubDown } = await import('../scripts/lib/ratelimit.mjs');
  const e5 = await client([answer(502), answer(502), answer(502), answer(502)]).getPr(1).catch((e) => e);
  assert.match(String(e5), /502/);
  assert.equal(isGitHubDown(e5), true);
  const eNet = await client([new Error('ECONNRESET')]).comment(1, 'hi').catch((e) => e);
  assert.match(String(eNet), /ECONNRESET/);
  assert.equal(isGitHubDown(eNet), true);
  const eList = await client([answer(503), answer(503), answer(503), answer(503)]).listComments(1).catch((e) => e);
  assert.equal(isGitHubDown(eList), true);
});

test('a refused call (4xx) is not taken for an outage: replaying it would fail the same way', async () => {
  const { isGitHubDown } = await import('../scripts/lib/ratelimit.mjs');
  const e = await client([answer(422)]).comment(1, 'hi').catch((err) => err);
  assert.ok(e instanceof Error);
  assert.equal(isGitHubDown(e), false);
  assert.equal(isGitHubDown(new Error('boom')), false);
});

// GitHub reduced to the lock's ref: commits are numbered, every request is noted as « METHOD /path ».
function lockHub() {
  const hub = { ref: null, n: 0, seen: [] };
  hub.fetchImpl = async (url, init) => {
    const key = `${init.method} ${url.replace('https://api.github.com/repos/o/r', '')}`;
    hub.seen.push(key);
    const body = init.body ? JSON.parse(init.body) : {};
    if (key === 'GET /git/ref/factory/lock') return hub.ref ? answer(200, { object: { sha: hub.ref } }) : answer(404);
    if (key === 'POST /git/commits') return answer(201, { sha: `c${++hub.n}` });
    if (/^(POST|PATCH) \/git\/refs/.test(key)) { hub.ref = body.sha; return answer(200); }
    if (key === 'DELETE /git/refs/factory/lock') { hub.ref = null; return answer(204); }
    return answer(201, { sha: 'x' });
  };
  hub.gh = github({ token: 't', repo: 'o/r', sleep: async () => {}, fetchImpl: hub.fetchImpl });
  return hub;
}

test('a normal run, even 20 minutes long, goes to its end with no extra GitHub read', async () => {
  const hub = lockHub();
  const { gh } = hub;
  let t = 0, beat = null;
  const logs = [];
  const result = await withLock(gh.queueLock, async () => {
    for (let i = 0; i < 20; i++) { t += 60_000; await beat(); await gh.comment(1, `minute ${i + 1}`); }
    return 'done';
  }, { now: () => t, every: (fn) => { beat = fn; return () => {}; }, log: (m) => logs.push(m) });
  assert.equal(result, 'done');
  assert.deepEqual(hub.seen.filter((k) => k.startsWith('GET')), ['GET /git/ref/factory/lock', 'GET /git/ref/factory/lock']); // taking the lock, giving it back
  assert.equal(hub.seen.filter((k) => k === 'PATCH /git/refs/factory/lock').length, 20);
  assert.equal(hub.seen.filter((k) => k === 'POST /issues/1/comments').length, 20);
  assert.equal(hub.seen.at(-1), 'DELETE /git/refs/factory/lock');
  assert.deepEqual(logs, []);
});

test('once its turn is lost, a run sends no write at all; its reads and the lock\'s own calls still go', async () => {
  const hub = lockHub();
  const { gh } = hub;
  await gh.queueLock.acquire();
  gh.queueLock.guard(() => { throw new LostTurnError('taken over by another run'); });
  hub.seen.length = 0;
  const writes = [
    () => gh.addLabels(1, ['a']), () => gh.removeLabel(1, 'a'), () => gh.comment(1, 'x'), () => gh.updateComment(1, 'x'),
    () => gh.react(1, 'eyes'), () => gh.dispatch('factory.yml', 'main', {}), () => gh.merge(1), () => gh.closeIssue(1),
    () => gh.updateIssue(1, {}), () => gh.createIssue('t', 'b'), () => gh.setState('sync', { a: 1 }), () => gh.setState('sync', null),
    () => gh.setLiveRef('abc'), () => gh.rerunFailed(1), () => gh.request('POST', '/repos/{repo}/x', {}),
  ];
  for (const write of writes) await assert.rejects(write(), isLostTurn, String(write));
  assert.throws(() => gh.assertTurn(), isLostTurn);
  assert.deepEqual(hub.seen, []);
  await gh.getIssue(1);
  assert.equal(await gh.queueLock.refresh(), true);
  assert.deepEqual(hub.seen, ['GET /issues/1', 'POST /git/commits', 'PATCH /git/refs/factory/lock']);
  gh.queueLock.guard(null);
  await gh.comment(1, 'x');
  gh.assertTurn();
});

test('a run that lost its turn by its own clock sends nothing more to GitHub, not even to give the lock back', async () => {
  const hub = lockHub();
  const { gh } = hub;
  let t = 0;
  await assert.rejects(withLock(gh.queueLock, async () => {
    t = 3 * 60_000; hub.seen.length = 0;
    await gh.getIssue(1);
    await gh.addLabels(1, ['factory:running']);
  }, { now: () => t, every: () => () => {}, log: () => {} }), isLostTurn);
  assert.deepEqual(hub.seen, ['GET /issues/1']);
  assert.equal(hub.ref, 'c1');
});

// Issue #562 review: the turn is checked before every (re)send of a write, not only before the first one.
for (const [what, first] of [['a 5xx', () => answer(502)], ['a rate limit', () => ({ ...answer(429), headers: new Map([['retry-after', '30']]) })]]) {
  test(`a write answered ${what}, whose turn is lost during the wait, is not sent again`, async () => {
    let t = 0;
    const sent = [];
    const gh = github({
      token: 't', repo: 'o/r', now: () => t, sleep: async (ms) => { t += ms + 3 * 60_000; },
      fetchImpl: async (url, init) => { sent.push(init.method); return sent.length === 1 ? first() : answer(200, {}); },
    });
    gh.queueLock.guard(() => { if (t >= 3 * 60_000) throw new LostTurnError('no sign of life got through in time'); });
    await assert.rejects(gh.merge(1), isLostTurn);
    assert.deepEqual(sent, ['PUT']);
  });
}

// Issue #754: the Actions API reads of the frozen-stage guard.
const listed = (body, link = null) => ({ ok: true, status: 200, json: async () => body, text: async () => 'x', headers: new Map(link ? [['link', link]] : []) });
const recording = (answers, urls) => github({ token: 't', repo: 'o/r', sleep: async () => {}, fetchImpl: async (url) => { urls.push(url); return answers.shift(); } });

test('openRuns reads every open status on all its pages and keeps each run once', async () => {
  const urls = [];
  const gh = recording([
    listed({ total_count: 2, workflow_runs: [{ id: 1 }] }, '<https://api.github.com/next>; rel="next"'), listed({ total_count: 2, workflow_runs: [{ id: 2 }] }),
    listed({ total_count: 1, workflow_runs: [{ id: 2 }] }), listed({ total_count: 0, workflow_runs: [] }),
    listed({ total_count: 0, workflow_runs: [] }), listed({ total_count: 1, workflow_runs: [{ id: 3 }] }),
  ], urls);
  assert.deepEqual((await gh.openRuns('factory.yml')).map((r) => r.id), [1, 2, 3]);
  for (const s of ['queued', 'in_progress', 'requested', 'waiting', 'pending']) assert.ok(urls.some((u) => u.includes(`status=${s}`)), s);
});

test('a run list shorter than GitHub announced is an error, not the whole list', async () => {
  const gh = recording([listed({ total_count: 5, workflow_runs: [{ id: 1 }] })], []);
  await assert.rejects(gh.commitJobs('abc'), /1 of 5/);
});

test('commitJobs flattens the jobs of every run of the commit', async () => {
  const urls = [];
  const gh = recording([
    listed({ total_count: 2, workflow_runs: [{ id: 7 }, { id: 8 }] }),
    listed({ total_count: 1, jobs: [{ id: 70, name: 'checks' }] }), listed({ total_count: 2, jobs: [{ id: 80, name: 'decide' }, { id: 81, name: 'report' }] }),
  ], urls);
  assert.deepEqual((await gh.commitJobs('abc')).map((j) => j.id), [70, 80, 81]);
  assert.ok(urls[0].includes('/actions/runs?head_sha=abc'));
  assert.ok(urls[1].includes('/actions/runs/7/jobs'));
});

test("jobAnnotations reads a job's annotations", async () => {
  const urls = [];
  const gh = recording([listed([{ message: 'No space left on device' }])], urls);
  assert.equal((await gh.jobAnnotations(70))[0].message, 'No space left on device');
  assert.ok(urls[0].includes('/check-runs/70/annotations'));
});

test('runsSince reads the ended runs of a workflow created since a time, on all their pages', async () => {
  const urls = [];
  const gh = recording([listed({ total_count: 2, workflow_runs: [{ id: 4 }] }, '<https://api.github.com/next>; rel="next"'), listed({ total_count: 2, workflow_runs: [{ id: 5 }] })], urls);
  assert.deepEqual((await gh.runsSince('factory.yml', '2026-12-09T20:00:00.000Z')).map((r) => r.id), [4, 5]);
  assert.ok(urls[0].includes('/actions/workflows/factory.yml/runs?status=completed&created=%3E%3D2026-12-09T20%3A00%3A00.000Z'), urls[0]);
});

test('a comparison is read on all its pages, files from the first one', async () => {
  const urls = [];
  const commits = (n, from) => Array.from({ length: n }, (_, i) => ({ sha: `c${from + i}`, commit: { message: `m${from + i}` }, parents: [{}] }));
  const gh = github({
    token: 't', repo: 'o/r', sleep: async () => {},
    fetchImpl: async (url, init) => {
      urls.push([init.method, url]);
      const page = Number(/[?&]page=(\d+)/.exec(url)?.[1]);
      if (page === 1) return answer(200, { status: 'ahead', total_commits: 150, commits: commits(100, 0), files: [{ filename: 'a' }, { filename: 'b' }] });
      if (page === 2) return answer(200, { status: 'ahead', total_commits: 150, commits: commits(50, 100), files: [{ filename: 'a' }, { filename: 'b' }] });
      return answer(200, { status: 'ahead', total_commits: 150, commits: [], files: [] });
    },
  });
  const c = await gh.compareAll('m1', 'm2');
  assert.equal(c.commits.length, 150);
  assert.equal(c.files.length, 2);
  assert.equal(c.status, 'ahead');
  assert.equal(c.total_commits, 150);
  assert.equal(urls.length, 3);
  assert.ok(urls.every(([m, u]) => m === 'GET' && u.includes('/repos/o/r/compare/m1...m2?per_page=100&page=')));
  const missing = github({ token: 't', repo: 'o/r', sleep: async () => {}, fetchImpl: async () => answer(404) });
  assert.equal(await missing.compareAll('m1', 'm2'), null);
});

// Issue #968: the factory's tags are annotated (a tag object between the tag and its commit), one set by hand may not be.
test('tagCommit gives the commit a tag is on, null only when there is no such tag', async () => {
  const answer = (status, data) => new Response(JSON.stringify(data), { status });
  const read = (routes) => github({ token: 't', repo: 'o/r', sleep: async () => {}, fetchImpl: async (url) => {
    const key = Object.keys(routes).find((k) => String(url).endsWith(k));
    return key ? answer(...routes[key]) : answer(404, { message: 'Not Found' });
  } }).tagCommit('v1.2.0');
  assert.equal(await read({ '/git/ref/tags/v1.2.0': [200, { object: { type: 'commit', sha: 'c1' } }] }), 'c1');
  assert.equal(await read({ '/git/ref/tags/v1.2.0': [200, { object: { type: 'tag', sha: 't1' } }], '/git/tags/t1': [200, { object: { type: 'commit', sha: 'c2' } }] }), 'c2');
  assert.equal(await read({}), null);
  await assert.rejects(read({ '/git/ref/tags/v1.2.0': [403, { message: 'no' }] }));
  await assert.rejects(read({ '/git/ref/tags/v1.2.0': [200, { object: { type: 'tag', sha: 't1' } }], '/git/tags/t1': [403, {}] }));
});
