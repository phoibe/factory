// Issue #738: on a project owned by an organisation, a member or a collaborator counts as trusted only when GitHub
// says they can write in it (write, maintain, admin). Read and triage are outsiders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { github } from '../scripts/lib/github.mjs';
import { canWrite, trustedAuthor, trustedCard, READ_ONLY } from '../scripts/lib/trust.mjs';
import { isGitHubDown } from '../scripts/lib/ratelimit.mjs';
import { eventFromPayload, strangerMessage } from '../scripts/relay/events.mjs';

const answer = (status, body = {}) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body), headers: new Map() });

const RIGHTS = {
  reader: { permission: 'read', role_name: 'read' },
  triager: { permission: 'read', role_name: 'triage' },
  writer: { permission: 'write', role_name: 'write' },
  keeper: { permission: 'write', role_name: 'maintain' },
  boss: { permission: 'admin', role_name: 'admin' },
  custom: { permission: 'write', role_name: 'release-manager' },
};
const PEOPLE = Object.keys(RIGHTS);
const comment = (login, association, id) => ({ id, user: { login, type: 'User' }, author_association: association, body: 'ok <!-- factory-blocked -->' });
const memberComments = () => PEOPLE.map((login, i) => comment(login, i % 2 ? 'COLLABORATOR' : 'MEMBER', i + 1));

// A URL-routed fake GitHub: `routes` maps a path (after the API address) to an answer or a function giving one.
function fakeGitHub({ repo = { owner: { login: 'acme', type: 'Organization' }, private: false }, rights = RIGHTS, comments = memberComments(), issues = [], permission } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    const path = url.replace('https://api.github.com', '').split('?')[0];
    calls.push(path);
    if (path === '/repos/acme/app') return typeof repo === 'function' ? repo() : answer(200, repo);
    const perm = /^\/repos\/acme\/app\/collaborators\/([^/]+)\/permission$/.exec(path);
    if (perm) {
      const login = decodeURIComponent(perm[1]);
      if (permission) return permission(login);
      return rights[login] ? answer(200, { ...rights[login], user: { login } }) : answer(404, { message: 'Not Found' });
    }
    if (path === '/repos/acme/app/issues/5/comments') return answer(200, structuredClone(comments));
    if (path === '/repos/acme/app/issues') return answer(200, structuredClone(issues));
    return answer(404, { message: 'Not Found' });
  };
  const gh = () => github({ token: 't', repo: 'acme/app', sleep: async () => {}, fetchImpl });
  const asked = (login) => calls.filter((p) => p.includes('/collaborators/') && (!login || p.includes(`/collaborators/${login}/`))).length;
  return { gh, calls, asked };
}

test('canWrite keeps write, maintain, admin and a custom role on write; refuses read, triage, none and nothing', () => {
  for (const login of ['writer', 'keeper', 'boss', 'custom']) assert.equal(canWrite(RIGHTS[login]), true, login);
  for (const login of ['reader', 'triager']) assert.equal(canWrite(RIGHTS[login]), false, login);
  assert.equal(canWrite({ permission: 'none', role_name: 'none' }), false);
  assert.equal(canWrite({ role_name: 'maintain' }), true);
  assert.equal(canWrite(null), false);
  assert.equal(canWrite(undefined), false);
  assert.equal(canWrite({}), false);
});

for (const isPrivate of [false, true]) {
  test(`a read-only member of the organisation is no longer trusted (${isPrivate ? 'private' : 'public'} project)`, async () => {
    const { gh } = fakeGitHub({ repo: { owner: { login: 'acme', type: 'Organization' }, private: isPrivate } });
    const list = await gh().listComments(5);
    const by = (login) => list.find((c) => c.user.login === login);
    for (const login of ['reader', 'triager']) {
      const c = by(login);
      assert.equal(c.author_association, READ_ONLY, login);
      assert.equal(c.untrusted, true, login);
      assert.doesNotMatch(c.body, /factory-/, login);
      assert.equal(trustedAuthor(c, 'acme'), false, login);
    }
    for (const login of ['writer', 'keeper', 'boss', 'custom']) {
      const c = by(login);
      assert.match(c.author_association, /^(MEMBER|COLLABORATOR)$/, login);
      assert.match(c.body, /factory-blocked/, login);
      assert.equal(trustedAuthor(c, 'acme'), true, login);
    }
  });
}

test("a read-only member's issue is not a project card and loses its notes", async () => {
  const issue = { number: 9, title: 'Bug', body: 'x <!-- factory-blocked -->', user: { login: 'reader', type: 'User' }, author_association: 'MEMBER', labels: [] };
  const { gh } = fakeGitHub({ issues: [issue] });
  const [seen] = await gh().listOpenIssues();
  assert.equal(trustedCard(seen, 'acme'), false);
  assert.doesNotMatch(seen.body, /factory-/);
});

test('the owner, the factory bots and OWNER are trusted without asking GitHub', async () => {
  const comments = [
    comment('acme', 'MEMBER', 1), comment('ACME', 'COLLABORATOR', 2),
    { ...comment('github-actions[bot]', 'NONE', 3), user: { login: 'github-actions[bot]', type: 'Bot' } },
    { ...comment('claude[bot]', 'NONE', 4), user: { login: 'claude[bot]', type: 'Bot' } },
    comment('someone', 'OWNER', 5),
    { ...comment('helper[bot]', 'MEMBER', 6), user: { login: 'helper[bot]', type: 'Bot' } },
    { ...comment('robot', 'COLLABORATOR', 7), user: { login: 'robot', type: 'Bot' } },
  ];
  const { gh, asked } = fakeGitHub({ comments });
  const list = await gh().listComments(5);
  assert.equal(asked(), 0);
  for (const c of list.slice(0, 5)) assert.equal(trustedAuthor(c, 'acme'), true, c.user.login);
  // A connected robot stays treated as today (its association is kept).
  assert.equal(list[5].author_association, 'MEMBER');
  assert.equal(list[6].author_association, 'COLLABORATOR');
});

test('a personal project asks nothing', async () => {
  const { gh, asked, calls } = fakeGitHub({ repo: { owner: { login: 'acme', type: 'User' }, private: false }, comments: [comment('reader', 'COLLABORATOR', 1), comment('triager', 'COLLABORATOR', 2)] });
  const list = await gh().listComments(5);
  assert.equal(asked(), 0);
  assert.ok(calls.filter((p) => p === '/repos/acme/app').length <= 1);
  for (const c of list) assert.equal(trustedAuthor(c, 'acme'), true, c.user.login);
});

test('one question per person per pass, asked again by the next pass', async () => {
  const rights = { ...RIGHTS };
  const fake = fakeGitHub({ rights });
  const first = fake.gh();
  await first.listComments(5);
  const again = await first.listComments(5);
  assert.equal(fake.asked('reader'), 1);
  assert.equal(again.find((c) => c.user.login === 'reader').author_association, READ_ONLY);
  rights.reader = { permission: 'write', role_name: 'write' };
  const next = await fake.gh().listComments(5);
  assert.equal(fake.asked('reader'), 2);
  assert.equal(trustedAuthor(next.find((c) => c.user.login === 'reader'), 'acme'), true);
});

test('GitHub down on the question stops the step and trusts nobody', async () => {
  const { gh, asked } = fakeGitHub({ permission: () => answer(503, { message: 'down' }) });
  const client = gh();
  await assert.rejects(client.listComments(5), isGitHubDown);
  const before = asked('reader');
  assert.ok(before >= 1);
  await assert.rejects(client.listComments(5), isGitHubDown);
  assert.ok(asked('reader') > before, 'a failure is not kept: the next read asks again');
});

test('a refused or missing answer means untrusted, without stopping', async () => {
  const { gh } = fakeGitHub({
    comments: [comment('reader', 'MEMBER', 1), comment('writer', 'COLLABORATOR', 2)],
    permission: (login) => (login === 'reader' ? answer(403, { message: 'Forbidden' }) : answer(404, { message: 'Not Found' })),
  });
  const list = await gh().listComments(5);
  for (const c of list) assert.equal(c.author_association, READ_ONLY, c.user.login);

  const orgUnknown = fakeGitHub({ repo: () => answer(404, { message: 'Not Found' }), comments: [comment('writer', 'MEMBER', 1), comment('reader', 'MEMBER', 2)] });
  const seen = await orgUnknown.gh().listComments(5);
  assert.equal(orgUnknown.asked(), 2, 'an unreadable repository counts as an organisation');
  assert.equal(seen[0].author_association, 'MEMBER');
  assert.equal(seen[1].author_association, READ_ONLY);
});

test("a read-only member's own issue event is an outsider's", async () => {
  const payload = (login) => ({
    action: 'reopened',
    repository: { owner: { login: 'acme', type: 'Organization' }, private: false },
    sender: { login, type: 'User' },
    issue: { number: 9, title: 'Bug', body: 'x', created_at: '2026-01-01T00:00:00Z', labels: [], user: { login, type: 'User' }, author_association: 'MEMBER' },
  });
  const { gh } = fakeGitHub();
  const client = gh();
  assert.equal(strangerMessage(eventFromPayload('issues', await client.writersOnly(payload('reader')))), true);
  assert.equal(strangerMessage(eventFromPayload('issues', await client.writersOnly(payload('writer')))), false);
  const source = readFileSync(new URL('../scripts/relay.mjs', import.meta.url), 'utf8');
  assert.match(source, /eventFromPayload\(process\.env\.GITHUB_EVENT_NAME, await gh\.writersOnly\(payload\)\)/);
});

test('the permission question is counted under one route, whatever the login', async () => {
  const { gh } = fakeGitHub();
  const client = gh();
  await client.listComments(5);
  const routes = Object.keys(client.usage().routes);
  assert.ok(routes.includes('GET /repos/{repo}/collaborators/:login/permission'), routes.join(', '));
  assert.ok(!routes.some((r) => /collaborators\/(reader|writer)/.test(r)));
});

// A write's answer is never used to decide trust: GitHub down on the question after a write that went through must
// not stop the step, or the replay would write a second time.
test('a write already done never fails on the permission question, which is only asked for reads', async () => {
  const calls = [];
  const issue = { number: 9, title: 'Bug', body: 'x', user: { login: 'reader', type: 'User' }, author_association: 'MEMBER', state: 'closed' };
  const fetchImpl = async (url, init = {}) => {
    const path = url.replace('https://api.github.com', '').split('?')[0];
    calls.push(`${init.method || 'GET'} ${path}`);
    if (path === '/repos/acme/app') return answer(200, { owner: { login: 'acme', type: 'Organization' }, private: false });
    if (path.includes('/collaborators/')) return answer(503, { message: 'down' });
    if (path === '/repos/acme/app/issues/9') return answer(200, structuredClone(issue));
    return answer(404, { message: 'Not Found' });
  };
  const gh = github({ token: 't', repo: 'acme/app', sleep: async () => {}, fetchImpl });
  await gh.closeIssue(9);
  assert.equal(calls.filter((c) => c.includes('/collaborators/')).length, 0);
  await assert.rejects(gh.getIssue(9), isGitHubDown);
});
