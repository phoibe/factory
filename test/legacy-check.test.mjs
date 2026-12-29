// Issue #991: the one-off, read-only check of the three former passages (tools/legacy-check.mjs), before their code goes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkLegacy } from '../tools/legacy-check.mjs';
import { RateLimited } from '../scripts/lib/ratelimit.mjs';

const R = '/repos/pierre/app';
const NEW = '<!-- factory-round -->';
const OLD = '<!-- factory-upstream stage=grilling model=m role=plan -->';
const AGENT = '<!-- factory-agent -->';
const file = (text) => ({ content: Buffer.from(text).toString('base64') });
const says = (body, login = 'pierre', assoc = 'OWNER') => ({ body, user: { login }, author_association: assoc });
const refused = (code) => new Error(`GET ${R}/x -> ${code} pierre/app says no`);
const clean = () => ({
  [`${R}/contents`]: [{ name: 'factory.config.json' }],
  [`${R}/contents/factory.config.json`]: file('{}'),
  [`${R}/pulls?state=open&base=preprod&per_page=100`]: [],
  [`${R}/contents/.github/workflows/factory.yml`]: file('on:\n  # schedule: gone\n  issues:\n'),
  [`${R}/contents/.factory/stages/grilling.md`]: file(NEW),
  [`${R}/contents/.factory/stages/spec.md`]: file(NEW),
  [`${R}/issues?state=open&per_page=100`]: [],
});
const card = (comments, issue = {}) => ({
  [`${R}/issues?state=open&per_page=100`]: [{ number: 4, comments: comments.length, ...issue }],
  [`${R}/issues/4/comments?per_page=100`]: comments,
});

// One project whose answers are `clean()` changed by `over` (an Error is thrown; a path left out is a 404).
async function check(over = {}, listed = { ok: true }) {
  const answers = { ...clean(), ...over };
  const calls = [], logs = [];
  const get = (path) => { calls.push(path); const a = answers[path]; if (a instanceof Error) throw a; return a ?? null; };
  const client = {
    async request(method, path) { assert.equal(method, 'GET', 'the check only reads'); return get(path); },
    async paginate(path) { const a = get(path); if (!a) throw refused(404); return a; },
  };
  const out = await checkLegacy({
    keyApi: { repos: async () => ({ status: 200, repos: [{ full_name: 'pierre/app' }], ...listed }) },
    clientFor: () => client, log: (l) => logs.push(l),
  });
  return { out, calls, logs };
}
const count = async (over) => (await check(over)).out;

test('a project where everything is finished leaves nothing', async () => {
  assert.deepEqual(await count(), {
    listed: 1, followed: 1, notFollowed: 0, unknown: 0,
    preprod: { left: 0, unread: 0, implied: 0 }, schedule: { left: 0, unread: 0 }, round: { left: 0, unread: 0 },
  });
});

test('the former branch, or an open PR on it, is a leftover', async () => {
  assert.equal((await count({ [`${R}/git/ref/heads/preprod`]: { object: { sha: 'a' } } })).preprod.left, 1);
  assert.equal((await count({ [`${R}/pulls?state=open&base=preprod&per_page=100`]: [{ number: 1 }] })).preprod.left, 1);
});

test('a refused pull list is counted apart when the branch is absent; any other failure is not read', async () => {
  const pulls = `${R}/pulls?state=open&base=preprod&per_page=100`;
  assert.deepEqual((await count({ [pulls]: refused(403) })).preprod, { left: 0, unread: 0, implied: 1 });
  assert.deepEqual((await count({ [pulls]: refused(502) })).preprod, { left: 0, unread: 1, implied: 0 });
  assert.deepEqual((await count({ [`${R}/git/ref/heads/preprod`]: refused(403) })).preprod, { left: 0, unread: 1, implied: 0 });
});

test('a schedule in the trigger is a leftover; no trigger is not; a failed read is not read', async () => {
  const yml = `${R}/contents/.github/workflows/factory.yml`;
  assert.deepEqual((await count({ [yml]: file("on:\n  schedule:\n    - cron: '*/5 * * * *'\n") })).schedule, { left: 1, unread: 0 });
  for (const other of ["on: { schedule: [{ cron: '1 * * * *' }], issues: {} }\n", "on:\n  \"schedule\":\n    - cron: '1 * * * *'\n"]) {
    assert.deepEqual((await count({ [yml]: file(other) })).schedule, { left: 1, unread: 0 }, other);
  }
  // GitHub sends a file it finds too large without its text.
  assert.deepEqual((await count({ [yml]: file('') })).schedule, { left: 0, unread: 1 });
  assert.deepEqual((await count({ [yml]: null })).schedule, { left: 0, unread: 0 });
  assert.deepEqual((await count({ [yml]: refused(500) })).schedule, { left: 0, unread: 1 });
});

test('a project whose instructions do not write the new marker is a leftover', async () => {
  const spec = `${R}/contents/.factory/stages/spec.md`;
  assert.equal((await count({ [spec]: file('old') })).round.left, 1);
  assert.equal((await count({ [spec]: null })).round.left, 1);
  assert.equal((await count({ [spec]: file(`${NEW} ${OLD}`) })).round.left, 1);
  assert.deepEqual((await count({ [spec]: refused(500) })).round, { left: 0, unread: 1 });
});

test('an open card waiting on an old round is a leftover', async () => {
  assert.equal((await count(card([says(`${AGENT} ${OLD}`), says(`${AGENT} relay`)]))).round.left, 1);
});

test('a card answered, asked again the new way, or marked by an outsider is not', async () => {
  for (const comments of [
    [says(`${AGENT} ${OLD}`), says('oui')],
    [says(`${AGENT} ${OLD}`), says(`${AGENT} ${NEW}`)],
    [says(`${AGENT} ${OLD}`, 'stranger', 'NONE')],
  ]) assert.deepEqual((await count(card(comments))).round, { left: 0, unread: 0 });
  // An outsider's word is no answer.
  assert.equal((await count(card([says(`${AGENT} ${OLD}`), says('oui', 'stranger', 'NONE')]))).round.left, 1);
});

test('comments that cannot be read are not read, never finished', async () => {
  const w = card([says('x')]);
  w[`${R}/issues/4/comments?per_page=100`] = refused(500);
  assert.deepEqual((await count(w)).round, { left: 0, unread: 1 });
});

test('a repository the key cannot open is unknown; one without the factory is left alone', async () => {
  assert.equal((await count({ [`${R}/contents`]: null })).unknown, 1);
  assert.equal((await count({ [`${R}/contents`]: refused(403) })).unknown, 1);
  assert.equal((await count({ [`${R}/contents/factory.config.json`]: refused(500) })).unknown, 1);
  const none = await check({ [`${R}/contents/factory.config.json`]: null });
  assert.equal(none.out.notFollowed, 1);
  assert.equal(none.calls.length, 2);
});

test('a refused listing checks nothing, a rate limit stops the check', async () => {
  const no = await check({}, { ok: false, status: 401 });
  assert.equal(no.out, null);
  assert.deepEqual(no.calls, []);
  await assert.rejects(check({ [`${R}/contents`]: new RateLimited('rate limit') }));
});

test('the public log holds counts only, never a project nor an error text', async () => {
  const { logs } = await check({ [`${R}/contents/.github/workflows/factory.yml`]: refused(500), [`${R}/pulls?state=open&base=preprod&per_page=100`]: refused(502) });
  assert.ok(logs.length);
  for (const l of logs) { assert.match(l, /^[a-z :;,0-9-]+$/); assert.doesNotMatch(l, /pierre|app/); }
});

test('the workflow runs it by hand only, before the watch, with no more rights', () => {
  const yml = readFileSync(new URL('../.github/workflows/vulns.yml', import.meta.url), 'utf8');
  assert.match(yml, /- if: github\.event_name == 'workflow_dispatch'\n\s+run: node tools\/legacy-check\.mjs\n/);
  assert.ok(yml.indexOf('tools/legacy-check.mjs') < yml.indexOf('node scripts/vulns.mjs'));
  assert.match(yml, /persist-credentials: false/);
  assert.match(yml, /^permissions:\n  contents: read\n\n/m);
});
