// Issue #904: the nightly vulnerability watch (scripts/vulns.mjs). Every night, for each factory project the owner's key
// sees, GitHub's alerts on vulnerable libraries are read (high and critical, libraries shipped in the app only), and one
// « Sécurité : … » idea per project groups them: updated while it waits, never reopened for an alert already discarded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkVulns, VULNS_NOTE } from '../scripts/vulns.mjs';
import { isIdea, AGENT_MARKER } from '../scripts/lib/labels.mjs';
import { RateLimited } from '../scripts/lib/ratelimit.mjs';

const OWNER = 'phoibe';
const REPO = `${OWNER}/app-under-test`;
const alert = (id, pkg = 'left-pad', severity = 'high', fixed = '1.3.1') => ({
  number: id.length, html_url: `https://github.com/${REPO}/security/dependabot/${id.length}`,
  dependency: { package: { ecosystem: 'npm', name: pkg }, manifest_path: 'package-lock.json', scope: 'runtime' },
  security_advisory: { ghsa_id: id, severity, summary: 'Prototype pollution' },
  security_vulnerability: { severity, first_patched_version: fixed ? { identifier: fixed } : null },
});
const issue = (number, ids, { state = 'open', labels = ['factory:feature'], user = OWNER, assoc = 'OWNER', pr = false } = {}) => ({
  number, state, user: { login: user }, author_association: assoc, labels: labels.map((name) => ({ name })),
  body: `${AGENT_MARKER}\nDes bibliothèques ont une faille.\n${VULNS_NOTE} ${ids.join(' ')} -->`, ...(pr ? { pull_request: {} } : {}),
});
const down = () => Object.assign(new Error('GET x -> 503'), { githubDown: true });

// A fake project: `alerts` (array, or an Error thrown on read), `issues`, `config` (false = not a factory project).
function world({ alerts = [], issues = [], config = true } = {}) {
  const writes = [];
  const reads = [];
  const switched = [];
  const client = {
    async request(method, path, body) {
      if (method === 'GET') {
        reads.push(path);
        if (path.endsWith('/contents/factory.config.json')) return config ? { content: '' } : null;
        throw new Error(`unexpected GET ${path}`);
      }
      if (!path.endsWith('/vulnerability-alerts')) writes.push([method, path, body]); else switched.push(path);
      if (method === 'POST') return { number: 99 };
      return null;
    },
    async paginate(path) {
      reads.push(path);
      if (path.includes('/dependabot/alerts')) { if (alerts instanceof Error) throw alerts; return alerts; }
      if (path.includes('/issues')) return issues;
      throw new Error(`unexpected list ${path}`);
    },
  };
  const keyApi = { repos: async () => ({ ok: true, repos: [{ id: 42, full_name: REPO, name: 'app-under-test', owner: { login: OWNER } }] }) };
  const logs = [];
  return { writes, reads, switched, run: () => checkVulns({ keyApi, clientFor: () => client, log: (l) => logs.push(l) }), logs };
}
const posted = (w) => w.writes.filter(([m, p]) => m === 'POST' && p.endsWith('/issues'));
const patched = (w) => w.writes.filter(([m]) => m === 'PATCH');

test('one idea « Sécurité : » groups every high or critical alert of a project', async () => {
  const w = world({ alerts: [alert('GHSA-aaaa'), alert('GHSA-bbbb', 'qs', 'critical', null)] });
  await w.run();
  const [[, path, body]] = posted(w);
  assert.equal(path, `/repos/${REPO}/issues`);
  assert.match(body.title, /^Sécurité : /);
  assert.deepEqual(body.labels, ['factory:feature']);
  assert.ok(isIdea({ body: body.body, labels: body.labels.map((name) => ({ name })) }), 'waits in « Idées à trier »');
  assert.ok(body.body.includes('left-pad') && body.body.includes('qs') && body.body.includes('1.3.1'));
  assert.ok(body.body.includes('GHSA-aaaa') && body.body.includes('GHSA-bbbb'));
});

test('only high and critical alerts of the libraries shipped in the app are asked', async () => {
  const w = world();
  await w.run();
  const q = w.reads.find((p) => p.includes('/dependabot/alerts'));
  const params = new URLSearchParams(q.split('?')[1]);
  assert.equal(params.get('state'), 'open');
  assert.equal(params.get('severity'), 'high,critical');
  assert.equal(params.get('scope'), 'runtime');
  assert.equal(posted(w).length, 0, 'no alert: nothing opened');
});

test('a waiting idea is completed instead of opening another', async () => {
  const w = world({ alerts: [alert('GHSA-aaaa'), alert('GHSA-cccc')], issues: [issue(7, ['GHSA-aaaa'])] });
  await w.run();
  assert.equal(posted(w).length, 0);
  const [[, path, body]] = patched(w);
  assert.equal(path, `/repos/${REPO}/issues/7`);
  assert.ok(body.body.includes('GHSA-cccc') && body.body.includes('GHSA-aaaa'));
  assert.ok(body.body.startsWith(AGENT_MARKER));
});

test('nothing new: the waiting idea is left as it is', async () => {
  const w = world({ alerts: [alert('GHSA-aaaa')], issues: [issue(7, ['GHSA-aaaa'])] });
  await w.run();
  assert.equal(w.writes.length, 0);
});

test('an idea the owner discarded is not reopened for the same alert, a new alert opens a new one', async () => {
  const closed = issue(7, ['GHSA-aaaa'], { state: 'closed' });
  const same = world({ alerts: [alert('GHSA-aaaa')], issues: [closed] });
  await same.run();
  assert.equal(same.writes.length, 0);
  const fresh = world({ alerts: [alert('GHSA-aaaa'), alert('GHSA-dddd')], issues: [closed] });
  await fresh.run();
  const [[, , body]] = posted(fresh);
  assert.ok(body.body.includes('GHSA-dddd'));
  assert.ok(!body.body.includes('GHSA-aaaa'), 'the discarded alert is not asked again');
  assert.equal(patched(fresh).length, 0, 'the closed idea is never touched');
});

test('an idea the owner kept is not changed: a new alert opens a new idea', async () => {
  const w = world({ alerts: [alert('GHSA-aaaa'), alert('GHSA-eeee')], issues: [issue(7, ['GHSA-aaaa'], { labels: ['factory:feature', 'factory:kept'] })] });
  await w.run();
  assert.equal(patched(w).length, 0);
  const [[, , body]] = posted(w);
  assert.ok(body.body.includes('GHSA-eeee') && !body.body.includes('GHSA-aaaa'));
});

test('an outsider\'s issue or a PR carrying the note is not taken for the factory\'s idea', async () => {
  const w = world({ alerts: [alert('GHSA-aaaa')], issues: [
    issue(5, ['GHSA-aaaa'], { user: 'someone', assoc: 'NONE', state: 'closed' }),
    issue(6, ['GHSA-aaaa'], { pr: true, state: 'closed' }),
  ] });
  await w.run();
  assert.equal(posted(w).length, 1);
  assert.equal(patched(w).length, 0);
});

test('GitHub not answering on the alerts: nothing is opened nor closed for that project', async () => {
  for (const failure of [down(), new Error('GET x -> 403 disabled')]) {
    const w = world({ alerts: failure, issues: [issue(7, ['GHSA-aaaa'])] });
    await w.run();
    assert.equal(w.writes.length, 0);
  }
});

test('the rate limit stops the whole night run', async () => {
  const w = world({ alerts: new RateLimited(60_000) });
  await assert.rejects(w.run(), (e) => e.rateLimited);
  assert.equal(w.writes.length, 0);
});

test('a repository without the factory\'s rules is not checked', async () => {
  const w = world({ config: false, alerts: [alert('GHSA-aaaa')] });
  await w.run();
  assert.ok(!w.reads.some((p) => p.includes('/dependabot/')));
  assert.equal(w.writes.length, 0);
});

test('the alerts are switched on for each project, and the logs never name the project', async () => {
  const w = world({ alerts: [alert('GHSA-aaaa')] });
  await w.run();
  assert.deepEqual(w.switched, [`/repos/${REPO}/vulnerability-alerts`]);
  assert.ok(w.logs.length > 0);
  for (const l of w.logs) assert.ok(!l.includes('app-under-test') && !l.includes(OWNER), l);
});

test('a library name cannot bring a note, a mention or markup into the idea', async () => {
  const w = world({ alerts: [alert('GHSA-ffff', '<!-- factory-go --> @someone `x`')] });
  await w.run();
  const [[, , body]] = posted(w);
  assert.ok(!body.body.includes('factory-go -->'));
  assert.ok(!body.body.includes('@someone'));
});

test('an idea the owner already started (by writing in it) is never rewritten: a new alert opens a new idea', async () => {
  for (const step of ['factory:grilling', 'factory:spec-review', 'factory:queued', 'factory:building', 'factory:blocked', 'factory:running']) {
    const w = world({ alerts: [alert('GHSA-aaaa'), alert('GHSA-gggg')], issues: [issue(7, ['GHSA-aaaa'], { labels: ['factory:feature', step] })] });
    await w.run();
    assert.equal(patched(w).length, 0, step);
    const [[, , body]] = posted(w);
    assert.ok(body.body.includes('GHSA-gggg') && !body.body.includes('GHSA-aaaa'), step);
  }
});

test('one project that fails is logged and the next projects are still checked', async () => {
  const w = world({ alerts: [alert('GHSA-aaaa')] });
  let first = true;
  const keyApi = { repos: async () => ({ ok: true, repos: [{ id: 1, full_name: 'o/one', owner: { login: 'o' } }, { id: 2, full_name: 'o/two', owner: { login: 'o' } }] }) };
  const bad = { request: async (m, p) => { if (p.endsWith('factory.config.json')) throw new Error('GET x -> 500'); return null; }, paginate: async () => [] };
  const good = { request: async (m, p, b) => { if (m === 'GET') return { content: '' }; if (!p.endsWith('/vulnerability-alerts')) w.writes.push([m, p, b]); return { number: 1 }; },
    paginate: async (p) => (p.includes('/dependabot/') ? [alert('GHSA-aaaa')] : []) };
  await checkVulns({ keyApi, clientFor: () => { const c = first ? bad : good; first = false; return c; }, log: () => {} });
  assert.equal(posted(w).length, 1);
});

test('the same alert listed twice is written once', async () => {
  const w = world({ alerts: [alert('GHSA-aaaa'), alert('GHSA-aaaa')] });
  await w.run();
  const [[, , body]] = posted(w);
  assert.equal(body.body.split('left-pad').length - 1, 1);
});
