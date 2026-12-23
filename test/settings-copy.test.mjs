import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secretNames, usedWorkflows, buildCopy, copyProblems, saveCopy, checkCopies, rebuildAll, COPY_BRANCH } from '../scripts/settings-copy.mjs';
import { repoKey } from '../scripts/lib/runners.mjs';

const NOW = Date.parse('2026-12-01T06:00:00Z');
const DAY = 24 * 3600_000;
const b64 = (t) => Buffer.from(t).toString('base64');
const err = (method, path, code) => new Error(`${method} ${path} -> ${code} refused`);

// A fake project seen through one token: its labels, variables, environment and settings copy. `refuse`: the
// HTTP status GitHub answers this token for 'labels', 'variables' or 'environment'. `writes` records every write.
function project({ repo = 'o/p', id = 1, name = 'p', labels = [], variables = {}, environment = null, copy, refuse = {} } = {}) {
  const state = { labels: structuredClone(labels), variables: { ...variables }, copy: copy === undefined ? undefined : copy };
  const writes = [];
  const R = `/repos/${repo}`;
  async function request(method, path, body) {
    if (method !== 'GET') writes.push([method, path, body]);
    if (path === `${R}/contents/settings.json?ref=${COPY_BRANCH}`) return state.copy === undefined ? null : { content: b64(typeof state.copy === 'string' ? state.copy : JSON.stringify(state.copy)) };
    if (path === `${R}/environments/github-pages`) {
      if (refuse.environment) throw err(method, path, refuse.environment);
      return environment ? { name: 'github-pages', deployment_branch_policy: environment.policy } : null;
    }
    if (path === `${R}/labels` && method === 'POST') {
      if (refuse.labels) throw err(method, path, refuse.labels);
      if (state.labels.some((l) => l.name === body.name)) throw err(method, path, 422);
      state.labels.push(body);
      return body;
    }
    if (path === `${R}/actions/variables` && method === 'POST') {
      if (refuse.variables) throw err(method, path, refuse.variables);
      if (body.name in state.variables) throw err(method, path, 409);
      state.variables[body.name] = body.value;
      return null;
    }
    throw new Error(`unexpected ${method} ${path}`);
  }
  async function paginate(path, accept, key) {
    if (path.startsWith(`${R}/labels?`)) { if (refuse.labels) throw err('GET', path, refuse.labels); return state.labels; }
    if (path.startsWith(`${R}/actions/variables?`)) {
      if (refuse.variables) throw err('GET', path, refuse.variables);
      assert.equal(key, 'variables');
      return Object.entries(state.variables).map(([n, value]) => ({ name: n, value }));
    }
    if (path.startsWith(`${R}/environments/github-pages/deployment-branch-policies?`)) return environment?.branches.map((b) => ({ name: b, type: 'branch' })) || [];
    throw new Error(`unexpected GET ${path}`);
  }
  return { state, writes, target: { id, name, repo, api: { request, paginate } } };
}

const fresh = (over = {}) => ({
  version: 1, copiedAt: new Date(NOW - 3 * DAY).toISOString(), repo: 'o/p',
  labels: [{ name: 'factory:feature', color: '0e8a16', description: '' }], variables: { DEPLOY_HOST: 'example' },
  secrets: [{ name: 'NTFY_TOPIC', where: 'x' }], environments: {}, routines: ['…'], ...over,
});

function alerts() {
  const sent = [];
  return { sent, fetchImpl: async (_url, init) => { sent.push(JSON.parse(init.body)); return { ok: true }; } };
}

test('the secrets are named from the workflows, never with a value, and the token GitHub gives is left out', () => {
  const names = secretNames([
    'env:\n  A: ${{ secrets.NTFY_TOPIC }}\n  B: ${{ secrets.GITHUB_TOKEN }}\n  C: ${{secrets.CLAUDE_CODE_OAUTH_TOKEN}}',
    'x: ${{ secrets.NTFY_TOPIC }}',
  ]);
  assert.deepEqual(names, ['CLAUDE_CODE_OAUTH_TOKEN', 'NTFY_TOPIC']);
  assert.deepEqual(usedWorkflows('jobs:\n  a:\n    uses: phoibe/factory/.github/workflows/relay.yml@stable\n  b:\n    uses: ./.github/workflows/x.yml'), ['relay.yml']);
});

test('the copy leaves out the variables the factory recomputes, the plan readings, and keeps the secrets as names', () => {
  const copy = buildCopy({
    repo: 'o/p', now: NOW,
    labels: [{ name: 'bug', color: 'd73a4a', description: null, id: 4, url: 'u' }],
    vars: { FACTORY_RUNS_ON: '["self-hosted"]', FACTORY_RUNS_ON_KEYS: 'k', FACTORY_RUNS_ON_DEPLOY: 'd', FACTORY_DEV_DISK: '{}', DEPLOY_HOST: 'example' },
    secrets: ['NTFY_TOPIC'], general: { machine: 'github', quota: { at: 1 } },
  });
  assert.deepEqual(copy.labels, [{ name: 'bug', color: 'd73a4a', description: '' }]);
  assert.deepEqual(copy.variables, { DEPLOY_HOST: 'example' });
  assert.deepEqual(copy.secrets.map((s) => s.name), ['NTFY_TOPIC']);
  assert.ok(copy.secrets[0].where.includes('o/p/settings/secrets/actions'));
  assert.deepEqual(copy.general, { machine: 'github' });
  assert.equal(copy.copiedAt, new Date(NOW).toISOString());
  assert.ok(copy.routines.length > 0);
});

test('a fresh and complete copy has no problem; an old, missing, unreadable or short one has', () => {
  assert.deepEqual(copyProblems(fresh(), { labels: [{ name: 'factory:feature' }], variables: { DEPLOY_HOST: 'example', FACTORY_RUNS_ON: 'x' } }, NOW), []);
  assert.equal(copyProblems(fresh({ copiedAt: new Date(NOW - 15 * DAY).toISOString() }), {}, NOW).length, 1);
  assert.equal(copyProblems(fresh({ copiedAt: 'hier' }), {}, NOW).length, 1);
  assert.equal(copyProblems(undefined, {}, NOW).length, 1);
  assert.equal(copyProblems(null, {}, NOW).length, 1); // unreadable
  assert.equal(copyProblems(fresh({ labels: undefined }), {}, NOW).length, 1);
  // What lives in the project but not in the copy: the copy would not rebuild it.
  const short = copyProblems(fresh(), { labels: [{ name: 'factory:feature' }, { name: 'urgent' }], variables: { OTHER: '1' }, environment: true }, NOW);
  assert.equal(short.length, 3);
  assert.ok(short.some((p) => p.includes('urgent')) && short.some((p) => p.includes('OTHER')));
});

test('the Monday copy creates its own branch once, then replaces its file; it never fails on a variable list it cannot read', async () => {
  const files = {};
  let branch = false;
  const writes = [];
  const gh = {
    paginate: async (path) => { if (path.startsWith('/repos/{repo}/labels?')) return [{ name: 'bug', color: 'd73a4a', description: '' }]; if (/deployment-branch-policies/.test(path)) return [{ name: 'main' }]; throw new Error(path); },
    request: async (method, path, body) => {
      if (path === '/repos/{repo}/environments/github-pages') return { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
      if (method === 'PUT') { writes.push(body); files[path] = body; return {}; }
      throw new Error(path);
    },
    getContent: async (path, ref) => (ref === 'factory-runners' && path === 'settings.json' ? { content: b64('{"machine":"github","quota":{"a":1}}') } : (ref === COPY_BRANCH && branch ? { sha: 's1', content: b64('{}') } : null)),
    getBranch: async () => (branch ? { ref: 'x' } : null),
    createOrphanBranch: async (name, f) => { assert.equal(name, COPY_BRANCH); branch = true; Object.assign(files, f); },
  };
  const env = { GITHUB_REPOSITORY: 'o/p', FACTORY_VARS: 'not json' };
  const first = await saveCopy({ gh, env, workflows: ['${{ secrets.NTFY_TOPIC }}'], now: () => NOW });
  assert.ok(files['README.md'] && files['settings.json']);
  const saved = JSON.parse(files['settings.json']);
  assert.deepEqual(saved.variables, {});
  assert.deepEqual(saved.environments['github-pages'], { protectedBranches: false, customBranches: true, branches: ['main'] });
  assert.deepEqual(saved.general, { machine: 'github' });
  assert.ok(first.incomplete.includes('variables'));
  await saveCopy({ gh, env: { ...env, FACTORY_VARS: '{"A":"1"}' }, workflows: [], now: () => NOW + DAY });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].sha, 's1');
  assert.equal(writes[0].branch, COPY_BRANCH);
  assert.deepEqual(JSON.parse(Buffer.from(writes[0].content, 'base64').toString()).variables, { A: '1' });
});

test('an environment the project token may not read is noted as not copied, and the copy is still written', async () => {
  const written = {};
  const gh = {
    paginate: async () => [],
    request: async (method, path) => { if (path.endsWith('/environments/github-pages')) throw err('GET', path, 403); throw new Error(path); },
    getContent: async () => null, getBranch: async () => null,
    createOrphanBranch: async (_n, f) => Object.assign(written, f),
  };
  const r = await saveCopy({ gh, env: { GITHUB_REPOSITORY: 'o/p', FACTORY_VARS: '{}' }, workflows: [], now: () => NOW });
  assert.ok(r.incomplete.includes('environments'));
  assert.ok(written['settings.json']);
});

test('the monthly check stays silent when every copy is fine', async () => {
  const a = project({ copy: fresh(), labels: [{ name: 'factory:feature' }], variables: { DEPLOY_HOST: 'example' } });
  const { sent, fetchImpl } = alerts();
  const problems = await checkCopies({ targets: [a.target], topic: 't', now: () => NOW, fetchImpl, log: () => {} });
  assert.equal(problems.length, 0);
  assert.equal(sent.length, 0);
  assert.equal(a.writes.length, 0);
});

test('the monthly check sends one alert for all the copies that fall short, and its log never names a project', async () => {
  const a = project({ repo: 'o/alpha', id: 11, name: 'alpha', copy: fresh({ copiedAt: new Date(NOW - 20 * DAY).toISOString() }) });
  const b = project({ repo: 'o/beta', id: 12, name: 'beta' }); // no copy at all
  const c = project({ repo: 'o/gamma', id: 13, name: 'gamma', copy: fresh(), refuse: { labels: 403, variables: 403 } }); // fine: what the key cannot see is not judged
  const lines = [];
  const { sent, fetchImpl } = alerts();
  const problems = await checkCopies({ targets: [a.target, b.target, c.target], topic: 't', now: () => NOW, fetchImpl, log: (l) => lines.push(l) });
  assert.equal(problems.length, 2);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].message.includes('alpha') && sent[0].message.includes('beta') && !sent[0].message.includes('gamma'));
  const log = lines.join('\n');
  assert.ok(!/alpha|beta|gamma/.test(log));
  assert.ok(log.includes(await repoKey('11')));
  for (const p of [a, b, c]) assert.equal(p.writes.length, 0);
});

test('GitHub down during the check is a problem said to the owner, never « everything is fine »', async () => {
  const a = project({ copy: fresh() });
  a.target.api.request = async () => { throw new Error('GET x -> 502 bad gateway'); };
  const { sent, fetchImpl } = alerts();
  const problems = await checkCopies({ targets: [a.target], topic: 't', now: () => NOW, fetchImpl, log: () => {} });
  assert.equal(problems.length, 1);
  assert.equal(sent.length, 1);
});

test('the rebuild adds only what is missing, never replaces a value and never writes a secret', async () => {
  const a = project({
    copy: fresh({ labels: [{ name: 'bug', color: 'd73a4a', description: '' }, { name: 'urgent', color: 'ff0000', description: 'vite' }], variables: { DEPLOY_HOST: 'example', REGION: 'eu' } }),
    labels: [{ name: 'bug', color: '000000', description: 'mine' }], variables: { DEPLOY_HOST: 'changed' },
  });
  const { sent, fetchImpl } = alerts();
  await rebuildAll({ targets: [a.target], topic: 't', fetchImpl, log: () => {} });
  assert.deepEqual(a.state.labels.map((l) => l.name), ['bug', 'urgent']);
  assert.equal(a.state.labels[0].color, '000000');
  assert.deepEqual(a.state.variables, { DEPLOY_HOST: 'changed', REGION: 'eu' });
  assert.ok(a.writes.every(([m, p]) => m === 'POST' && !/secrets/.test(p)));
  assert.equal(sent.length, 1);
  assert.ok(sent[0].message.includes('urgent') && sent[0].message.includes('REGION') && sent[0].message.includes('NTFY_TOPIC'));
});

test('a label created past the first page (422) is taken as present, and a write refused to the key goes to the by-hand list', async () => {
  const a = project({ repo: 'o/a', name: 'a', copy: fresh({ labels: [{ name: 'old', color: '111111', description: '' }], variables: { X: '1' } }), refuse: { variables: 403 } });
  a.state.labels = [];
  const real = a.target.api.paginate;
  a.target.api.paginate = async (path, accept, key) => (path.includes('/labels?') ? [] : real(path, accept, key));
  a.state.labels.push({ name: 'old', color: '111111' }); // exists, but the list did not show it
  const b = project({ repo: 'o/b', id: 2, name: 'b', copy: fresh({ labels: [], variables: { Y: '2' } }) });
  const { sent, fetchImpl } = alerts();
  const results = await rebuildAll({ targets: [a.target, b.target], topic: 't', fetchImpl, log: () => {} });
  assert.deepEqual(results[0].labels, []);
  assert.ok(results[0].byHand.some((l) => l.includes('X')));
  assert.deepEqual(b.state.variables, { Y: '2' }); // the next project goes on
  assert.equal(sent.length, 1);
});

test('a project without a copy has nothing rebuilt, and says so', async () => {
  const a = project({ name: 'a' });
  const { sent, fetchImpl } = alerts();
  const results = await rebuildAll({ targets: [a.target], topic: 't', fetchImpl, log: () => {} });
  assert.equal(a.writes.length, 0);
  assert.ok(results[0].byHand.length > 0);
  assert.equal(sent.length, 1);
});

test('a copy that could not read a part of the settings is incomplete; an environment the project token may not see is not', () => {
  assert.equal(copyProblems(fresh({ incomplete: ['variables'] }), {}, NOW).length, 1);
  assert.deepEqual(copyProblems(fresh({ incomplete: ['environments'] }), { environment: true }, NOW), []);
  assert.ok(!copyProblems(fresh({ copiedAt: 'hier' }), {}, NOW)[0].includes('deux semaines'));
});

test('projects the key could not list are said, by the check and by the rebuild, never taken for « all is well »', async () => {
  const a = project({ copy: fresh(), labels: [{ name: 'factory:feature' }], variables: { DEPLOY_HOST: 'example' } });
  const { sent, fetchImpl } = alerts();
  const problems = await checkCopies({ targets: [a.target], unreached: 502, topic: 't', now: () => NOW, fetchImpl, log: () => {} });
  assert.equal(problems.length, 1);
  assert.equal(sent.length, 1);
  await rebuildAll({ targets: [a.target], unreached: 401, topic: 't', fetchImpl, log: () => {} });
  assert.ok(sent[1].message.includes('401'));
});

test('labels the key cannot read are not written blind: one by-hand line', async () => {
  const a = project({ copy: fresh(), refuse: { labels: 403 } });
  const results = await rebuildAll({ targets: [a.target], topic: 't', fetchImpl: alerts().fetchImpl, log: () => {} });
  assert.ok(!a.writes.some(([, p]) => p.endsWith('/labels')));
  assert.equal(results[0].byHand.filter((l) => l.includes('étiquettes')).length, 1);
});
