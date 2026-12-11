// Issue #738, scope proof: on an organisation's project, a member or collaborator counts only with write, maintain or
// admin rights. Real code of the relay, the agent and the panel against a fake GitHub: the human owner of an
// organisation project stays trusted, a personal project asks nothing, the permission questions never all leave at
// once, a passing failure is never kept, and a corrected answer redraws the board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { github } from '../scripts/lib/github.mjs';
import { trustedAuthor, trustedCard, writersOnly as relayWritersOnly } from '../scripts/lib/trust.mjs';
import { eventFromPayload, strangerMessage } from '../scripts/relay/events.mjs';
import { writerCheck, writersOnly, trusted } from '../agent/scripts/specs.mjs';
import { SHARED } from '../scripts/stamp-panel.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const answer = (status, body = {}) => ({ ok: status < 400, status, json: async () => structuredClone(body), text: async () => JSON.stringify(body), headers: new Map() });
const user = (login, type = 'User') => ({ login, type });
const issue = (n, login, assoc) => ({ number: n, title: `t${n}`, body: 'x', user: user(login, /\[bot\]$/.test(login) ? 'Bot' : 'User'), author_association: assoc, labels: [] });
const tick = () => new Promise((ok) => setImmediate(ok));

function fake({ ownerType = 'Organization', issues = [], perm = () => answer(200, { permission: 'admin', role_name: 'admin' }), slow = false } = {}) {
  const calls = [];
  let inFlight = 0, maxInFlight = 0;
  const fetchImpl = async (url) => {
    const path = url.replace('https://api.github.com', '').split('?')[0];
    calls.push(path);
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      if (slow) { await tick(); await tick(); }
      if (path === '/repos/acme/app') return answer(200, { owner: { login: 'acme', type: ownerType }, private: false });
      const m = /\/collaborators\/([^/]+)\/permission$/.exec(path);
      if (m) return perm(decodeURIComponent(m[1]));
      if (path === '/repos/acme/app/issues') return answer(200, issues);
      return answer(404, { message: 'Not Found' });
    } finally { inFlight--; }
  };
  const gh = () => github({ token: 't', repo: 'acme/app', sleep: async () => {}, fetchImpl });
  return { gh, calls, perms: () => calls.filter((p) => p.includes('/collaborators/')).length, max: () => maxInFlight };
}

test('the human owner (MEMBER, admin) of an organisation project stays trusted; the org login, OWNER and bots are never asked about', async () => {
  const f = fake({ issues: [issue(1, 'alice', 'MEMBER'), issue(2, 'acme', 'OWNER'), issue(3, 'claude[bot]', 'NONE'), issue(4, 'github-actions[bot]', 'MEMBER'), issue(5, 'alice', 'MEMBER')] });
  const list = await f.gh().listIssues();
  assert.equal(list.filter((i) => trustedCard(i, 'acme')).length, 5);
  assert.deepEqual(f.calls.filter((p) => p.includes('/collaborators/')), ['/repos/acme/app/collaborators/alice/permission']);
});

test('the relay asks no permission question on a personal project', async () => {
  const f = fake({ ownerType: 'User', issues: [issue(1, 'bob', 'COLLABORATOR'), issue(2, 'acme', 'OWNER')] });
  const list = await f.gh().listIssues();
  assert.ok(list.every((i) => trustedAuthor(i, 'acme')));
  assert.equal(f.perms(), 0);
});

test("the agent's writerCheck on a personal project reads the repository once and asks nothing else", () => {
  const asked = [];
  const check = writerCheck((p) => { asked.push(p); return { owner: { type: 'User' } }; }, 'me/app');
  const seen = writersOnly([{ user: user('bob'), author_association: 'COLLABORATOR' }, { user: user('carl'), author_association: 'COLLABORATOR' }], 'me', check);
  assert.ok(seen.every((c) => trusted(c, 'me')));
  assert.deepEqual(asked, ['repos/me/app']);
});

test('the relay asks every member once but never more than four questions at a time', async () => {
  const K = 40;
  const issues = Array.from({ length: K }, (_, i) => issue(i + 1, `m${i}`, i % 2 ? 'MEMBER' : 'COLLABORATOR'));
  const f = fake({ issues, slow: true });
  const list = await f.gh().listIssues();
  assert.equal(f.perms(), K);
  assert.ok(list.every((i) => trustedCard(i, 'acme')));
  assert.ok(f.max() >= 2, 'the questions still go a few at a time');
  assert.ok(f.max() <= 4 + 2, `at most four permission questions in flight (plus the list and repository reads), saw ${f.max()}`);
});

test("writersOnly of the relay keeps at most four of its own questions in flight, and keeps each answer at its place", async () => {
  let inFlight = 0, max = 0;
  const isWriter = async (login) => {
    inFlight++; max = Math.max(max, inFlight);
    await tick(); await tick();
    inFlight--;
    return Number(login.slice(1)) % 3 !== 0;
  };
  const items = Array.from({ length: 25 }, (_, i) => ({ user: user(`m${i}`), author_association: 'MEMBER' }));
  const out = await relayWritersOnly(items, 'acme', isWriter);
  assert.ok(max <= 4, `saw ${max} questions in flight`);
  out.forEach((c, i) => assert.equal(trustedAuthor(c, 'acme'), i % 3 !== 0, c.user.login));
});

test('a stranger comment on an organisation issue opened by the owner (MEMBER) is ignored after one permission question', async () => {
  const f = fake();
  const payload = {
    action: 'created', repository: { owner: { login: 'acme', type: 'Organization' }, private: false },
    issue: issue(7, 'alice', 'MEMBER'), comment: { id: 1, body: 'spam', user: user('mallory'), author_association: 'NONE' }, sender: user('mallory'),
  };
  const ev = eventFromPayload('issue_comment', await f.gh().writersOnly(payload));
  assert.equal(strangerMessage(ev), true);
  assert.equal(f.perms(), 1);
});

test('GitHub down on the permission question is reported as GitHub down, never as trust', async () => {
  const f = fake({ perm: () => answer(503, { message: 'down' }) });
  const payload = {
    action: 'created', repository: { owner: { login: 'acme', type: 'Organization' }, private: false },
    issue: issue(7, 'alice', 'MEMBER'), comment: { id: 1, body: 'spam', user: user('mallory'), author_association: 'NONE' }, sender: user('mallory'),
  };
  await assert.rejects(f.gh().writersOnly(payload), (e) => e.githubDown === true);
});

// Agent side: one script process makes one check; a passing failure must not demote the owner for all of it.
const orgCheck = (perm) => {
  let asked = 0;
  const check = writerCheck((p) => {
    if (p === 'repos/acme/app') return { owner: { type: 'Organization' } };
    asked++;
    return perm(asked);
  }, 'acme/app');
  return { check, asked: () => asked };
};
const msgs = [{ user: user('alice'), author_association: 'MEMBER', body: 'go' }];

test("the agent never trusts on a failed permission question, and does not keep that failure", () => {
  let down = true;
  const { check } = orgCheck(() => { if (down) throw new Error('gh: Bad Gateway (HTTP 502)'); return { permission: 'admin' }; });
  assert.equal(trusted(writersOnly(msgs, 'acme', check)[0], 'acme'), false, 'never trusted by default');
  down = false;
  assert.equal(trusted(writersOnly(msgs, 'acme', check)[0], 'acme'), true, 'asked again once GitHub answers');
});

test('the agent asks a second time right away when the first question fails', () => {
  const { check, asked } = orgCheck((n) => { if (n === 1) throw new Error('gh: timeout'); return { permission: 'write' }; });
  assert.equal(check('alice'), true);
  assert.equal(asked(), 2);
});

test('the agent keeps a real « no »: a read-only answer and a 404 are asked once', () => {
  const ro = orgCheck(() => ({ permission: 'read', role_name: 'triage' }));
  assert.equal(ro.check('bob'), false);
  assert.equal(ro.check('bob'), false);
  assert.equal(ro.asked(), 1);
  const gone = orgCheck(() => { throw Object.assign(new Error('gh: Not Found (HTTP 404)'), { stderr: 'gh: Not Found (HTTP 404)' }); });
  assert.equal(gone.check('carl'), false);
  const after = gone.asked();
  assert.equal(gone.check('carl'), false);
  assert.equal(gone.asked(), after, 'a 404 is kept');
});

test('the agent does not keep a failed repository read', () => {
  let down = true;
  const asked = [];
  const check = writerCheck((p) => {
    asked.push(p);
    if (p === 'repos/me/app') { if (down) throw new Error('gh: HTTP 502'); return { owner: { type: 'User' } }; }
    throw new Error('gh: HTTP 502');
  }, 'me/app');
  assert.equal(check('bob'), false, 'an unknown project is treated as an organisation');
  down = false;
  assert.equal(check('bob'), true, 'the repository is read again and the personal project trusts its collaborator');
});

// Panel side: the panel's files with the shared ones next to them, as on the published site.
async function panelCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'scope738-panel-'));
  for (const f of readdirSync(join(ROOT, 'panel')).filter((x) => x.endsWith('.mjs'))) cpSync(join(ROOT, 'panel', f), join(dir, f));
  for (const f of SHARED) cpSync(join(ROOT, f), join(dir, f.split('/').at(-1)));
  Object.assign(globalThis, {
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, location: { hash: '', pathname: '/', search: '' },
    history: { replaceState() {} }, document: { getElementById: () => null, addEventListener() {} },
  });
  const { app } = await import(pathToFileURL(join(dir, 'common.mjs')).href);
  const { cachedGet } = await import(pathToFileURL(join(dir, 'github.mjs')).href);
  app.token = 't';
  app.projects = [{ repo: { full_name: 'acme/app', private: false, owner: { login: 'acme', type: 'Organization' } } }];
  return { dir, cachedGet };
}

test('panel: an unchanged list whose trust was corrected is reported as changed, so the board redraws it', async (t) => {
  const { dir, cachedGet } = await panelCopy();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let permFails = true;
  const list = [issue(3, 'alice', 'MEMBER')];
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).replace('https://api.github.com', '');
    if (path.includes('/collaborators/')) return permFails ? answer(502) : answer(200, { permission: 'admin' });
    if (init.headers?.['if-none-match']) return answer(304, null);
    return { ...answer(200, list), headers: new Map([['etag', '"e1"']]) };
  };
  const path = '/repos/acme/app/issues?state=open&per_page=100&page=1';
  const first = await cachedGet(path);
  assert.notEqual(first.data[0].author_association, 'MEMBER', 'a failed question never trusts');
  permFails = false;
  const second = await cachedGet(path);
  assert.equal(second.data[0].author_association, 'MEMBER');
  assert.equal(second.changed, true, 'the corrected answer must be drawn');
  const third = await cachedGet(path);
  assert.equal(third.changed, false, 'an unchanged answer with the same trust stays unchanged');
});
