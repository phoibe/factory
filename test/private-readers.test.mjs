// Issue #816: a private project (or an enterprise's « internal » one) trusts the same people as a public one: the owner,
// the members and collaborators who can write (issue #738) and the factory's bots. Everyone else is an outsider there
// too: left aside by the thread the agent reads, notes taken out by the relay's client, the webhook and the panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../agent/scripts/thread.mjs';
import { github } from '../scripts/lib/github.mjs';
import { trustRead } from '../scripts/lib/trust.mjs';
import { eventFromPayload } from '../scripts/relay/events.mjs';

const NOTE = '<!-- factory-agent -->';
const SECRET = 'texte du lecteur';
const RIGHTS = { reader: { permission: 'read', role_name: 'read' }, writer: { permission: 'write', role_name: 'write' } };
const ORG = { owner: { login: 'acme', type: 'Organization' }, full_name: 'acme/app' };
const PROJECTS = [
  ['private', { ...ORG, private: true, visibility: 'private' }],
  ['internal', { ...ORG, private: true, visibility: 'internal' }],
];
const issueBy = (login, association) => ({
  number: 5, title: 'Demande', state: 'open', labels: [], created_at: '2026-01-01T00:00:00Z',
  user: { login, type: 'User' }, author_association: association, body: `${SECRET} ${NOTE}`,
});
const commentBy = (login, association, id) => ({
  id, user: { login, type: 'User' }, author_association: association, created_at: `2026-01-0${id}T00:00:00Z`, body: `${login}: ${SECRET} ${NOTE}`,
});

// The agent's thread: `gh(path)` answers like `gh api`.
function threadGh(project, issue, comments) {
  const asked = [];
  const gh = (path) => {
    const p = path.split('?')[0];
    if (p === 'repos/acme/app') return project;
    const perm = /^repos\/acme\/app\/collaborators\/([^/]+)\/permission$/.exec(p);
    if (perm) {
      asked.push(perm[1]);
      if (RIGHTS[perm[1]]) return RIGHTS[perm[1]];
      throw new Error('HTTP 404');
    }
    if (p === 'repos/acme/app/issues/5') return issue;
    if (p === 'repos/acme/app/issues/5/comments') return /page=1$/.test(path) ? comments : [];
    throw new Error(`unexpected ${path}`);
  };
  return { gh, asked };
}

for (const [name, project] of PROJECTS) {
  test(`${name} organisation project: the agent's thread leaves aside a member who can only read`, () => {
    const { gh } = threadGh(project, issueBy('reader', 'MEMBER'), [commentBy('reader', 'MEMBER', 1), commentBy('writer', 'MEMBER', 2)]);
    const { code, out } = main(['5', '--repo', 'acme/app'], { gh, remote: () => 'https://github.com/acme/app.git' });
    assert.equal(code, 0);
    assert.ok(out.includes("[message d'une personne extérieure au projet laissé de côté]"), out);
    assert.ok(!out.includes(`reader: ${SECRET}`), out);
    assert.ok(out.includes(`writer: ${SECRET}`), out);
    assert.ok(out.includes('[description écrite par une personne extérieure au projet'), out);
  });

  test(`${name} organisation project: the relay's client strips a read-only member's notes and never writes one`, async () => {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      const path = url.replace('https://api.github.com', '').split('?')[0];
      calls.push({ method: init.method || 'GET', path, body: init.body });
      const ok = (body) => ({ ok: true, status: 200, json: async () => structuredClone(body), text: async () => JSON.stringify(body), headers: new Map() });
      if (path === '/repos/acme/app') return ok(project);
      const perm = /\/collaborators\/([^/]+)\/permission$/.exec(path);
      if (perm) return RIGHTS[perm[1]] ? ok(RIGHTS[perm[1]]) : { ok: false, status: 404, json: async () => ({}), text: async () => '', headers: new Map() };
      if (init.method && init.method !== 'GET') return ok({});
      if (path === '/repos/acme/app/issues/5') return ok(issueBy('reader', 'MEMBER'));
      throw new Error(`unexpected ${path}`);
    };
    const gh = github({ token: 't', repo: 'acme/app', sleep: async () => {}, fetchImpl });
    const read = await gh.getIssue(5);
    assert.equal(read.untrusted, true);
    assert.ok(!read.body.includes('factory-agent'));
    await gh.updateIssue(5, { body: 'x\n\n<!-- factory-relaunch {} -->' });
    assert.deepEqual(calls.filter((c) => c.method !== 'GET'), []);
  });

  test(`${name} project: the webhook does not take an outsider's agent note for the agent's`, () => {
    const ev = eventFromPayload('issues', {
      action: 'labeled', label: { name: 'factory:feature' }, sender: { login: 'acme' },
      repository: { ...project, owner: { login: 'acme', type: 'Organization' } },
      issue: { ...issueBy('alice', 'NONE'), body: `${SECRET} ${NOTE}` },
    });
    assert.equal(ev.fromAgent, false);
    assert.ok(!ev.snapshot.body.includes('factory-agent'));
  });
}

test("the panel cleans an outsider's notes in every project's answer, private ones too", () => {
  const [item] = trustRead('/repos/acme/app/issues?state=open', [issueBy('alice', 'NONE')], () => true);
  assert.equal(item.untrusted, true);
  assert.ok(!item.body.includes('factory-agent'));
});

test('a personal private project: an invited collaborator stays trusted and nobody is asked about', () => {
  const project = { owner: { login: 'alice', type: 'User' }, full_name: 'acme/app', private: true };
  const { gh, asked } = threadGh(project, issueBy('alice', 'OWNER'), [commentBy('bob', 'COLLABORATOR', 1)]);
  const { code, out } = main(['5', '--repo', 'acme/app'], { gh, remote: () => 'https://github.com/acme/app.git' });
  assert.equal(code, 0);
  assert.ok(out.includes(`bob: ${SECRET}`), out);
  assert.deepEqual(asked, []);
});
