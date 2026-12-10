// Issue #395: the chat server only receives a read-only token; the panel writes with the full one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newConversation, addExchange, upsertIndex, issueRequest, readTokenProblem, probeSaysWritable, PROBE_RIGHTS, WRITE_PROBES, READ_TOKEN_URL, readTokenUrl, WRITABLE_TOKEN, CLASSIC_TOKEN, fineGrained, probeUrl, hasScopes } from '../panel/chat.mjs';
import { tokenCreateUrl } from '../panel/lib.mjs';

test('the create link asks GitHub for a one-year, read-only (contents) token', () => {
  const u = new URL(READ_TOKEN_URL);
  assert.equal(u.origin + u.pathname, 'https://github.com/settings/personal-access-tokens/new');
  assert.equal(u.searchParams.get('expires_in'), '365');
  assert.equal(u.searchParams.get('contents'), 'read');
  for (const p of ['issues', 'pull_requests', 'administration', 'workflows']) assert.equal(u.searchParams.get(p), null);
});

test('on a phone the read token gets its own dated name, with the same read-only right', () => {
  assert.equal(readTokenUrl(false), READ_TOKEN_URL);
  const u = new URL(readTokenUrl(true, new Date('2026-12-09T10:00:00Z')));
  const base = new URL(READ_TOKEN_URL);
  assert.equal(u.origin + u.pathname, base.origin + base.pathname);
  assert.match(u.searchParams.get('name'), /téléphone/);
  assert.ok(u.searchParams.get('name').endsWith('2026-12-09'), u.searchParams.get('name'));
  const others = (x) => Object.fromEntries([...x.searchParams].filter(([k]) => k !== 'name'));
  assert.deepEqual(others(u), others(base));
});

// GitHub's prefilled token form caps the name at 40 characters: a longer one would not fit.
test('every prefilled token name fits GitHub\'s 40 characters, and the phone names say « téléphone »', () => {
  const today = new Date('2026-12-09T10:00:00Z');
  for (const phone of [true, false]) {
    for (const link of [tokenCreateUrl(phone, today), readTokenUrl(phone, today)]) {
      const name = new URL(link).searchParams.get('name');
      assert.ok(name.length <= 40, `${name} (${name.length})`);
      if (phone) assert.match(name, /téléphone/);
    }
  }
});

test('a write probe means « can write » only when GitHub let it past its permission check', () => {
  for (const s of [401, 403, 404, 409, 410, 415, 301, 307]) assert.equal(probeSaysWritable(s), false, s);
  for (const s of [200, 201, 204, 400, 422]) assert.equal(probeSaysWritable(s), true, s);
});

test('the refusal names the rights GitHub let through, as its token page names them', () => {
  for (const [, path] of WRITE_PROBES) assert.ok(PROBE_RIGHTS[path], path);
  const ok = { same: false, status: 200, login: 'phoibe', owner: 'phoibe', readable: true };
  assert.equal(readTokenProblem({ ...ok, writable: ['Webhooks', 'Pages'] }),
    'Ce jeton peut modifier vos projets (Webhooks, Pages) : créez-en un en lecture seule avec le bouton ci-dessus.');
  assert.equal(readTokenProblem({ ...ok, writable: false }), null);
});

test('coller mon jeton complet est refusé avec un message clair', () => {
  assert.equal(WRITABLE_TOKEN, 'Ce jeton peut modifier vos projets : créez-en un en lecture seule avec le bouton ci-dessus.');
  const ok = { same: false, status: 200, login: 'Phoibe', owner: 'phoibe', readable: true, writable: false };
  assert.equal(readTokenProblem(ok), null);
  assert.equal(readTokenProblem({ ...ok, same: true }), WRITABLE_TOKEN);
  assert.equal(readTokenProblem({ ...ok, writable: true }), WRITABLE_TOKEN);
  assert.match(readTokenProblem({ ...ok, status: 401 }), /GitHub ne reconnaît pas ce jeton/);
  assert.match(readTokenProblem({ ...ok, login: 'intrus' }), /autre compte/);
  assert.match(readTokenProblem({ ...ok, readable: false }), /ne peut pas lire ce projet/);
});

// Review #556: a classic token with delete_repo, workflow or admin:* but no repo scope answers the probes like a
// read-only one. GitHub lists a classic token's scopes in x-oauth-scopes: any scope at all makes it a token of the old
// type, refused (issue #558, same rule as the chat server).
test('a classic token with any scope is refused, whatever the probes say', () => {
  const ok = { status: 200, login: 'o', owner: 'o', readable: true, writable: false };
  for (const scopes of ['delete_repo, workflow', 'read:user, admin:org', 'repo', 'read:user, read:org', 'user:email,read:packages']) {
    assert.equal(hasScopes(new Headers({ 'x-oauth-scopes': scopes })), true, scopes);
  }
  assert.equal(readTokenProblem({ ...ok, classic: true }), CLASSIC_TOKEN);
  assert.equal(hasScopes(new Headers()), false); // a fine-grained token: no scopes, the probes decide
  assert.equal(hasScopes(null), false);
  assert.equal(readTokenProblem(ok), null);
});

test('a conversation is stored as the server stored it', () => {
  const conv = newConversation('c1', 'Je peux exporter ?\nsuite', '2026-11-13T10:00:00Z');
  assert.deepEqual(conv, { id: 'c1', title: 'Je peux exporter ?', state: 'open', created: '2026-11-13T10:00:00Z', updated: '2026-11-13T10:00:00Z', messages: [] });
  assert.equal(newConversation('c2', '', 'x').title, 'Image envoyée');
  addExchange(conv, { text: 'Je peux exporter ?', images: ['attachments/chat/1-a.png'] }, 'Non.', '2026-11-13T10:01:00Z',
    [{ title: 'Exporter', kind: 'feature', body: 'x' }]);
  assert.deepEqual(conv.messages, [
    { who: 'me', text: 'Je peux exporter ?', images: ['attachments/chat/1-a.png'], at: '2026-11-13T10:01:00Z' },
    // Proposed, not created: the owner confirms each request on its card (issue #492).
    { who: 'agent', text: 'Non.', at: '2026-11-13T10:01:00Z', proposals: [{ id: conv.messages[1].proposals[0].id, title: 'Exporter', kind: 'feature', body: 'x', state: 'pending' }] },
  ]);
  assert.equal(conv.updated, '2026-11-13T10:01:00Z');
  conv.state = 'closed';
  addExchange(conv, { text: 'Encore' }, 'Oui.', '2026-11-13T10:02:00Z');
  assert.equal(conv.state, 'open'); // a new message reopens it
  assert.equal(conv.messages.at(-1).proposals, undefined);
});

test('the index keeps one entry per conversation, most recent first', () => {
  const conv = { id: 'c1', title: 'Export', updated: '2026-11-13T10:00:00Z', state: 'open', messages: [] };
  const index = upsertIndex([{ id: 'old', title: 'x', updated: '2026-11-01T00:00:00Z', state: 'closed' }, { id: 'c1', title: 'avant', updated: '2026-11-02T00:00:00Z', state: 'closed' }], conv);
  assert.deepEqual(index, [{ id: 'c1', title: 'Export', updated: '2026-11-13T10:00:00Z', state: 'open' }, { id: 'old', title: 'x', updated: '2026-11-01T00:00:00Z', state: 'closed' }]);
  assert.deepEqual(upsertIndex(null, conv).map((c) => c.id), ['c1']);
});

test('the issues the agent proposes are created as the server created them', () => {
  assert.deepEqual(issueRequest({ kind: 'bug', title: 'Plante', body: 'Quand…' }),
    { title: 'Plante', labels: ['factory:bug'], body: 'Quand…\n\n_Demandé depuis le chat du tableau de suivi._' });
  // A feature the owner asked for is kept, and the agent marker leaves it to the queue instead of starting it at once.
  assert.deepEqual(issueRequest({ kind: 'feature', title: 'Exporter', body: 'Il veut.' }),
    { title: 'Exporter', labels: ['factory:feature', 'factory:kept'], body: '<!-- factory-agent -->\nIl veut.\n\n_Demandé depuis le chat du tableau de suivi._' });
});

test('the write probes cover files, requests and pull requests, always with an empty body', () => {
  assert.deepEqual(WRITE_PROBES.slice(0, 3), [['PUT', 'contents/.factory-write-probe'], ['POST', 'labels'], ['POST', 'pulls']]);
  // Measured with a real read-only token (29/11/2026): POST issues {} answers 422 (body checked first), POST labels {} 403.
  assert.ok(!WRITE_PROBES.some(([m, p]) => m === 'POST' && p === 'issues'));
});

// Issue #558: a token that can launch automated tasks or change the project's settings is refused too.
test('the write probes also cover Actions, settings, secrets, variables, environments, webhooks, Pages, deployments, statuses and SSH keys', () => {
  assert.deepEqual(WRITE_PROBES.slice(3), [
    ['PUT', 'actions/oidc/customization/sub'],
    ['POST', 'keys'],
    ['PUT', 'actions/secrets/FACTORY_WRITE_PROBE'],
    ['POST', 'actions/variables'],
    ['POST', 'environments/github-pages/variables'],
    ['POST', 'hooks'],
    ['POST', 'pages/deployments'],
    ['POST', 'deployments'],
    ['POST', 'statuses/{sha}'],
    ['POST', '/user/keys'],
  ]);
  // Never a probe that acts with an empty body: a Pages build would really start.
  assert.ok(!WRITE_PROBES.some(([, p]) => p.includes('pages/builds')));
});

test('a probe path is under the project unless it is absolute (the account\'s SSH keys)', () => {
  const sha = 'a'.repeat(40);
  assert.equal(probeUrl('o/r', 'hooks', sha), '/repos/o/r/hooks');
  assert.equal(probeUrl('o/r', 'statuses/{sha}', sha), `/repos/o/r/statuses/${sha}`);
  assert.equal(probeUrl('o/r', '/user/keys', sha), '/user/keys');
});

test('the panel and the chat server send exactly the same write probes', async () => {
  const { readFile } = await import('node:fs/promises');
  const py = await readFile(new URL('../server/chat/service.py', import.meta.url), 'utf8');
  const block = py.match(/^WRITE_PROBES = \(([\s\S]*?)^\)/m)[1];
  const server = [...block.matchAll(/\("(\w+)", "([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(server, WRITE_PROBES);
});

test('seul un jeton du nouveau type (github_pat_) est accepté, les autres sont refusés avec un message clair', () => {
  assert.equal(CLASSIC_TOKEN, 'Ce type de jeton n\'est pas accepté : créez-en un avec le bouton ci-dessus.');
  assert.equal(fineGrained('github_pat_11ABC'), true);
  for (const t of ['ghp_abc', 'gho_abc', 'ghu_abc', 'ghs_abc', 'lecture', '', 'GITHUB_PAT_x', ' github_pat_x']) assert.equal(fineGrained(t), false, t);
  const ok = { same: false, status: 200, login: 'Phoibe', owner: 'phoibe', readable: true, writable: false };
  assert.equal(readTokenProblem({ ...ok, classic: true }), CLASSIC_TOKEN);
  assert.equal(readTokenProblem({ ...ok, classic: true, writable: true }), CLASSIC_TOKEN);
  // Only a classic token has scopes: GitHub sends an empty X-OAuth-Scopes to a fine-grained one.
  assert.equal(hasScopes(new Headers({ 'x-oauth-scopes': 'repo, workflow' })), true);
  assert.equal(hasScopes(new Headers({ 'x-oauth-scopes': '' })), false);
  assert.equal(hasScopes(new Headers({ 'x-oauth-scopes': '  ' })), false);
  assert.equal(hasScopes(new Headers({})), false);
  // My full token pasted here keeps its own message, whatever its type.
  assert.equal(readTokenProblem({ same: true, classic: true }), WRITABLE_TOKEN);
});

test('la fiche produit dit que le serveur de discussion ne reçoit qu\'un jeton de lecture', async () => {
  const { readFile } = await import('node:fs/promises');
  const product = await readFile(new URL('../PRODUCT.md', import.meta.url), 'utf8');
  assert.match(product, /serveur de discussion ne reçoit qu'un jeton de lecture seule/);
  // Issue #558: what else the chat refuses.
  assert.match(product, /lancer des tâches automatiques/);
  assert.match(product, /ajouter une clé SSH au compte/);
  assert.match(product, /tout jeton qui n'est pas du nouveau type/);
  assert.match(product, /poser une fausse coche verte sur une modification/);
  assert.doesNotMatch(product, /l'état des versions/);
});

test('a conversation id from the chat server is used only when it is a plain id (never a path for the full token)', async () => {
  const { conversationId } = await import('../panel/chat.mjs');
  assert.equal(conversationId('20261113-101010-abcde', null), '20261113-101010-abcde');
  assert.equal(conversationId('../../pulls/42/merge#', 'c1'), 'c1'); // the id the panel already had
  assert.match(conversationId('../../collaborators/x#', null), /^\d{8}-\d{6}-[a-z0-9]{5}$/); // a new one of its own
  assert.match(conversationId(undefined, null, new Date('2026-11-13T10:11:12Z')), /^20261113-101112-[a-z0-9]{5}$/);
  assert.equal(conversationId('x'.repeat(65), 'c1'), 'c1');
});

test('a rate-limited GitHub answer (403 with no request left, or retry-after) is « GitHub down », never « cannot write »', async () => {
  const { githubBusy, probeSaysWritable: writable } = await import('../panel/chat.mjs');
  const h = (o) => new Headers(o);
  assert.equal(githubBusy(403, h({ 'x-ratelimit-remaining': '0' })), true);
  assert.equal(githubBusy(403, h({ 'retry-after': '60' })), true);
  assert.equal(githubBusy(429, h({})), true);
  assert.equal(githubBusy(502, h({})), true);
  assert.equal(githubBusy(403, h({ 'x-ratelimit-remaining': '12' })), false);
  assert.equal(writable(410), false); // issues turned off on the project: nobody can open one
  // A secondary rate limit may come with no header: only its message says it (issue #558).
  assert.equal(githubBusy(403, h({}), 'You have exceeded a secondary rate limit. Please wait.'), true);
  assert.equal(githubBusy(403, h({}), 'API Rate Limit exceeded for user'), true);
  assert.equal(githubBusy(403, h({}), 'Resource not accessible by personal access token'), false);
  assert.equal(githubBusy(422, h({}), 'rate limit'), false);
});

test('the panel creates at most 3 well-formed requests from one answer, whatever the chat server sends', async () => {
  const { wantedIssues } = await import('../panel/chat.mjs');
  const ok = (t) => ({ kind: 'feature', title: t, body: 'b' });
  assert.deepEqual(wantedIssues([ok('a'), ok('b'), ok('c'), ok('d')]).map((i) => i.title), ['a', 'b', 'c']);
  assert.deepEqual(wantedIssues([{ kind: 'bug', title: 'x', body: 'y' }, { kind: 'autre', title: 'z', body: '' }, { title: '' }, null, 'x']),
    [{ kind: 'bug', title: 'x', body: 'y' }, { kind: 'feature', title: 'z', body: '' }]);
  assert.equal(wantedIssues([{ kind: 'bug', title: 't'.repeat(500), body: 'b'.repeat(70000) }])[0].title.length, 200);
  assert.equal(wantedIssues([{ kind: 'bug', title: 't', body: 'b'.repeat(70000) }])[0].body.length, 60000);
  assert.deepEqual(wantedIssues('nope'), []);
});
