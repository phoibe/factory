import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRunners } from '../scripts/runners.mjs';
import { repoKey } from '../scripts/lib/runners.mjs';
import { hub } from './cards.mjs';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const NOW = Date.parse('2026-11-06T12:00:00Z');

// A fake owner's account: repos, their runners, variables and runs. `calls` records every write.
function account({ repos, runners = {}, vars = {}, runs = {}, jobs = {}, refused = false, expires = null }) {
  const calls = [];
  const state = { vars: { ...vars }, runs: structuredClone(runs) };
  const request = async (method, path, body) => {
    if (method !== 'GET') calls.push([method, path, body]);
    let m;
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/contents\/factory\.config\.json$/.exec(path))) {
      const r = repos.find((x) => x.full_name === m[1]);
      return r?.config === undefined ? null : { content: b64(r.config) };
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/actions\/runners\/(\d+)$/.exec(path)) && method === 'DELETE') {
      runners[m[1]] = (runners[m[1]] || []).filter((x) => x.id !== Number(m[2]));
      return null;
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/actions\/runners/.exec(path))) return { runners: runners[m[1]] || [] };
    // FACTORY_RUNS_ON is kept under the repository's name, any other variable under « repo:NAME ».
    const varKey = (repo, name) => (name === 'FACTORY_RUNS_ON' ? repo : `${repo}:${name}`);
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/actions\/variables\/(\w+)$/.exec(path))) {
      const key = varKey(m[1], m[2]);
      if (method === 'GET') return state.vars[key] ? { name: m[2], value: state.vars[key] } : null;
      if (method === 'PATCH') { state.vars[key] = body.value; return null; }
      if (method === 'DELETE') { delete state.vars[key]; return null; }
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/actions\/variables$/.exec(path)) && method === 'POST') { state.vars[varKey(m[1], body.name)] = body.value; return null; }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/actions\/runs\?status=(\w+)/.exec(path))) {
      return { workflow_runs: (state.runs[m[1]] || []).filter((r) => r.status === m[2]) };
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)\/jobs/.exec(path))) return { jobs: jobs[m[2]] || [] };
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)\/(cancel|force-cancel)$/.exec(path))) {
      const run = state.runs[m[1]].find((r) => r.id === Number(m[2]));
      run.status = 'completed';
      run.conclusion = 'cancelled';
      return null;
    }
    if ((m = /^\/repos\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)$/.exec(path))) return state.runs[m[1]].find((r) => r.id === Number(m[2])) || null;
    if (/rerun-failed-jobs$/.test(path)) return null;
    throw new Error(`unexpected ${method} ${path}`);
  };
  return {
    calls,
    state,
    keyApi: { repos: async () => (refused ? { ok: false, status: 401, repos: [] } : { ok: true, status: 200, repos, expires }), request },
  };
}

function store(files = {}) {
  const data = structuredClone(files);
  const writes = [];
  return { data, writes, read: async (p) => data[p] ?? null, write: async (p, v) => { data[p] = v; writes.push(p); } };
}

const ids = { app: 101, 'secret-app': 102, site: 103, tool: 104, notes: 105 };
const priv = (name, config = {}) => ({ id: ids[name], full_name: `pierre/${name}`, name, private: true, config });
const online = [{ status: 'online', labels: [{ name: 'self-hosted' }] }];
// The install script of the stable branch (what the owner's install command downloads): able to install key runners.
const STABLE_READY = async () => 'register factory-cles runners';
// The cards that tell the owner (issue #964) live as long as the store; `sent` gets the factory's new messages to him.
const hubOf = (s) => (s.hub ||= hub('pierre'));
const run = async ({ sent = [], ...deps }) => {
  const { cards, factory } = hubOf(deps.store);
  const before = factory.messages.length;
  const res = await checkRunners({ now: () => NOW, sleep: async () => {}, log: () => {}, cards, owner: 'pierre', stableScript: STABLE_READY, ...deps });
  sent.push(...factory.messages.slice(before));
  return res;
};
const silent = (s) => assert.deepEqual(hubOf(s).factory.issues, []);

test('without the key, nothing is touched and the status says the key is missing', async () => {
  const s = store();
  const sent = [];
  const res = await run({ keyApi: null, store: s, sent });
  assert.deepEqual(sent, []);
  assert.equal(res.status.key, 'missing');
  assert.deepEqual(s.data['status.json'].projects, {});
});

test('a private project with its server online gets the runs-on variable', async () => {
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  const s = store();
  const res = await run({ keyApi: a.keyApi, store: s });
  assert.equal(a.state.vars['pierre/app'], '["self-hosted"]');
  const p = res.status.projects[await repoKey('101')];
  assert.deepEqual([p.machine, p.reason, p.online], ['dev-server', 'online', 1]);
});

test('the status written on the public branch never names a project', async () => {
  const a = account({ repos: [priv('secret-app')], runners: { 'pierre/secret-app': online } });
  const s = store();
  await run({ keyApi: a.keyApi, store: s });
  assert.doesNotMatch(JSON.stringify(s.data['status.json']), /secret-app/);
});

test('a public project, or one set to GitHub, loses the variable', async () => {
  const a = account({
    repos: [{ ...priv('site'), private: false }, priv('tool', { machine: 'github' })],
    runners: { 'pierre/site': online, 'pierre/tool': online },
    vars: { 'pierre/site': '["self-hosted"]', 'pierre/tool': '["self-hosted"]' },
  });
  await run({ keyApi: a.keyApi, store: store() });
  assert.deepEqual(a.state.vars, {});
});

test('a public project the key does not cover raises no warning', async () => {
  const a = account({ repos: [{ ...priv('site'), private: false }] });
  const request = a.keyApi.request;
  a.keyApi.request = async (method, path, body) => {
    if (path.includes('/actions/variables')) throw new Error(`GitHub ${method} ${path} -> 403`);
    return request(method, path, body);
  };
  const res = await run({ keyApi: a.keyApi, store: store() });
  const entry = res.status.projects[await repoKey('103')];
  assert.equal(entry.machine, 'github');
  assert.equal(entry.error, undefined);
});

test('the general setting on GitHub keeps every project there', async () => {
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  const res = await run({ keyApi: a.keyApi, store: store({ 'settings.json': { machine: 'github' } }) });
  assert.equal(a.state.vars['pierre/app'], undefined);
  assert.equal(res.status.general, 'github');
});

test('a repository without factory.config.json is not a project', async () => {
  const a = account({ repos: [{ id: 105, full_name: 'pierre/notes', name: 'notes', private: true }] });
  const res = await run({ keyApi: a.keyApi, store: store() });
  assert.deepEqual(res.status.projects, {});
  assert.deepEqual(a.calls, []);
});

test('server down: the variable goes, the stuck runs are cancelled and re-run on GitHub, one alert', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    vars: { 'pierre/app': '["self-hosted"]' },
    runs: { 'pierre/app': [{ id: 7, status: 'queued', event: 'issue_comment' }, { id: 8, status: 'queued', event: 'schedule' }, { id: 9, status: 'in_progress', event: 'issues' }] },
    jobs: { 7: [{ status: 'queued', labels: ['self-hosted'] }], 8: [{ status: 'queued', labels: ['self-hosted'] }], 9: [{ status: 'in_progress', labels: ['ubuntu-24.04'] }] },
  });
  const sent = [];
  const s = store({ 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online', online: 1 } } } });
  const res = await run({ keyApi: a.keyApi, store: s, sent });
  assert.equal(a.state.vars['pierre/app'], undefined);
  const paths = a.calls.map(([m, p]) => `${m} ${p}`);
  assert.ok(paths.includes('POST /repos/pierre/app/actions/runs/7/cancel'));
  assert.ok(paths.includes('POST /repos/pierre/app/actions/runs/7/rerun-failed-jobs'));
  assert.ok(paths.includes('POST /repos/pierre/app/actions/runs/8/cancel'));
  assert.ok(!paths.includes('POST /repos/pierre/app/actions/runs/8/rerun-failed-jobs'), 'a cancelled tick is redone by the next tick');
  assert.ok(!paths.some((p) => p.includes('/runs/9/')), 'a job on GitHub is left alone');
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, /hors ligne pour 1 projet/);
  assert.equal(res.status.projects[key].reason, 'offline');
});

// Scope check of #754 (B2): a tick dispatched by the regular wake-up (run named « Factory tick » by factory.yml) is
// redone by the next tick, like a scheduled one; another dispatched run (an agent's) is re-run.
test('server down: a cancelled dispatched tick is not re-run, a dispatched agent run is', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    vars: { 'pierre/app': '["self-hosted"]' },
    runs: { 'pierre/app': [{ id: 7, status: 'queued', event: 'workflow_dispatch', display_title: 'Factory' }, { id: 8, status: 'queued', event: 'workflow_dispatch', display_title: 'Factory tick' }] },
    jobs: { 7: [{ status: 'queued', labels: ['self-hosted'] }], 8: [{ status: 'queued', labels: ['self-hosted'] }] },
  });
  const s = store({ 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online', online: 1 } } } });
  await run({ keyApi: a.keyApi, store: s });
  const paths = a.calls.map(([m, p]) => `${m} ${p}`);
  assert.ok(paths.includes('POST /repos/pierre/app/actions/runs/8/cancel'));
  assert.ok(paths.includes('POST /repos/pierre/app/actions/runs/7/rerun-failed-jobs'));
  assert.ok(!paths.includes('POST /repos/pierre/app/actions/runs/8/rerun-failed-jobs'), 'a cancelled tick is redone by the next tick');
});

// The two families of runners (ADR 0048): the code runners take the jobs that run the project's code, the key runners
// (account and label factory-cles) the jobs that hold a key. Only the key jobs read FACTORY_RUNS_ON_KEYS.
const keys = [{ status: 'online', labels: [{ name: 'factory-cles' }] }];
const keysOff = [{ status: 'offline', labels: [{ name: 'factory-cles' }] }];
const codeOff = [{ status: 'offline', labels: [{ name: 'self-hosted' }] }];
const paths = (a) => a.calls.map(([m, p]) => `${m} ${p}`);
const keysWritten = (a) => a.calls.some(([m, p, b]) => (m === 'POST' && b?.name === 'FACTORY_RUNS_ON_KEYS') || (m === 'PATCH' && p.endsWith('/FACTORY_RUNS_ON_KEYS')));

test('a project with code runners and no key runner is to secure: its key jobs stay on GitHub', async () => {
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  const res = await run({ keyApi: a.keyApi, store: store() });
  assert.equal(a.state.vars['pierre/app'], '["self-hosted"]');
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_KEYS'], undefined);
  const entry = res.status.projects[await repoKey('101')];
  assert.equal(entry.toSecure, true);
  assert.equal(entry.keys, false);
  assert.equal('light' in entry, false);
});

test('key runners online: the key jobs get their own variable and the project is no longer to secure', async () => {
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': [...online, ...keys] } });
  const res = await run({ keyApi: a.keyApi, store: store() });
  assert.equal(a.state.vars['pierre/app'], '["self-hosted"]', 'a key runner is not counted as a code runner');
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_KEYS'], '["factory-cles"]');
  const entry = res.status.projects[await repoKey('101')];
  assert.equal(entry.keys, true);
  assert.equal('toSecure' in entry, false);
});

test('key runners down, code runners up: only the key jobs move', async () => {
  const a = account({
    repos: [priv('app')],
    runners: { 'pierre/app': [...online, ...keysOff] },
    vars: { 'pierre/app': '["self-hosted"]', 'pierre/app:FACTORY_RUNS_ON_KEYS': '["factory-cles"]' },
    runs: { 'pierre/app': [{ id: 7, status: 'queued', event: 'issue_comment' }, { id: 8, status: 'in_progress', event: 'pull_request' }] },
    jobs: { 7: [{ status: 'queued', labels: ['factory-cles'] }], 8: [{ status: 'in_progress', labels: ['self-hosted'] }] },
  });
  const res = await run({ keyApi: a.keyApi, store: store() });
  assert.equal(a.state.vars['pierre/app'], '["self-hosted"]');
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_KEYS'], undefined);
  assert.ok(paths(a).includes('POST /repos/pierre/app/actions/runs/7/cancel'));
  assert.ok(paths(a).includes('POST /repos/pierre/app/actions/runs/7/rerun-failed-jobs'));
  assert.ok(!paths(a).some((p) => p.includes('/runs/8/')), 'a test suite running on a code runner is never cut');
  const entry = res.status.projects[await repoKey('101')];
  assert.equal(entry.keys, false);
  assert.equal('toSecure' in entry, false);
});

test('code runners down, key runners up: only the code jobs move', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    runners: { 'pierre/app': [...codeOff, ...keys] },
    vars: { 'pierre/app': '["self-hosted"]', 'pierre/app:FACTORY_RUNS_ON_KEYS': '["factory-cles"]' },
    runs: { 'pierre/app': [{ id: 7, status: 'queued', event: 'issue_comment' }, { id: 8, status: 'queued', event: 'pull_request' }] },
    jobs: { 7: [{ status: 'queued', labels: ['factory-cles'] }], 8: [{ status: 'queued', labels: ['self-hosted'] }] },
  });
  const s = store({ 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online', online: 1 } } } });
  const res = await run({ keyApi: a.keyApi, store: s });
  assert.equal(a.state.vars['pierre/app'], undefined);
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_KEYS'], '["factory-cles"]');
  assert.ok(paths(a).includes('POST /repos/pierre/app/actions/runs/8/cancel'));
  assert.ok(!paths(a).some((p) => p.includes('/runs/7/')), 'a run waiting on a key runner is left alone');
  assert.equal(res.status.projects[key].keys, true);
});

test('server down: both variables go', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    runners: { 'pierre/app': [...codeOff, ...keysOff] },
    vars: { 'pierre/app': '["self-hosted"]', 'pierre/app:FACTORY_RUNS_ON_KEYS': '["factory-cles"]' },
  });
  const s = store({ 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online', online: 1 } } } });
  await run({ keyApi: a.keyApi, store: s });
  assert.equal(a.state.vars['pierre/app'], undefined);
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_KEYS'], undefined);
});

test('runners unreadable with a 4xx: counted as none, so the key jobs leave the server', async () => {
  const a = account({ repos: [priv('app')], vars: { 'pierre/app:FACTORY_RUNS_ON_KEYS': '["factory-cles"]' } });
  const request = a.keyApi.request;
  a.keyApi.request = async (method, path, body) => {
    if (/\/actions\/runners/.test(path)) throw new Error(`GitHub ${method} ${path} -> 403`);
    return request(method, path, body);
  };
  await run({ keyApi: a.keyApi, store: store() });
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_KEYS'], undefined);
});

test('a project set to GitHub, or never installed on the server, is not to secure', async () => {
  const a = account({
    repos: [priv('app'), priv('tool', { machine: 'github' })],
    runners: { 'pierre/tool': online },
  });
  const sent = [];
  const res = await run({ keyApi: a.keyApi, store: store(), sent });
  assert.deepEqual(sent, []);
  for (const id of ['101', '104']) {
    const entry = res.status.projects[await repoKey(id)];
    assert.equal('toSecure' in entry, false, id);
    assert.equal(entry.keys, false, id);
  }
  assert.equal(res.status.secureNotified, undefined);
});

test('the « à sécuriser » notification is sent once, for all projects together', async () => {
  const a = account({ repos: [priv('app'), priv('secret-app')], runners: { 'pierre/app': online, 'pierre/secret-app': online } });
  const s = store();
  const sent = [];
  await run({ keyApi: a.keyApi, store: s, sent });
  await run({ keyApi: a.keyApi, store: s, sent });
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent[0].message.replace('@pierre', ''), /app|pierre/);
});

test('no project to secure: no notification, and nothing is marked as sent', async () => {
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': [...online, ...keys] } });
  const sent = [];
  await run({ keyApi: a.keyApi, store: store(), sent });
  assert.deepEqual(sent, []);
});

// Right after a merge, the install command still downloads the old script (stable is promoted later): no project is
// flagged and the one-time alert is kept until that script can install key runners.
for (const [why, stableScript] of [
  ['an old install script', async () => 'register self-hosted runners only'],
  ['an unreadable install script', async () => { throw new Error('GET stable -> 502'); }],
  ['a missing install script', async () => null],
]) {
  test(`stable branch with ${why}: no project to secure, no alert, nothing marked as sent`, async () => {
    const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
    const sent = [];
    const res = await run({ keyApi: a.keyApi, store: store(), stableScript, sent });
  assert.deepEqual(sent, []);
    const entry = res.status.projects[await repoKey('101')];
    assert.equal('toSecure' in entry, false);
    assert.equal(entry.keys, false);
    assert.equal(a.state.vars['pierre/app'], '["self-hosted"]');
    assert.deepEqual(sent, []);
  });
}

test('a project to secure keeps its card when the install script cannot be read for a moment', async () => {
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  const s = store();
  await run({ keyApi: a.keyApi, store: s });
  await run({ keyApi: a.keyApi, store: s, stableScript: async () => { throw new Error('GET stable -> 502'); } });
  assert.equal(hubOf(s).factory.open().length, 1);
  assert.equal(hubOf(s).factory.issues.length, 1);
});

test('stable branch ready: the project is to secure, told once by a card that closes when it is done', async () => {
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  const s = store();
  const sent = [];
  const res = await run({ keyApi: a.keyApi, store: s, sent });
  await run({ keyApi: a.keyApi, store: s, sent });
  assert.equal(res.status.projects[await repoKey('101')].toSecure, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, /sécuriser/);
  const done = account({ repos: [priv('app')], runners: { 'pierre/app': [...online, ...keys] } });
  await run({ keyApi: done.keyApi, store: s, sent });
  assert.equal(sent.length, 1);
  assert.deepEqual([hubOf(s).factory.open(), hubOf(s).project('pierre/app').open()], [[], []]);
});

test('key runners gone and the cleanup cut halfway: the key runs are cancelled again at the next check', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    runners: { 'pierre/app': online },
    vars: { 'pierre/app': '["self-hosted"]', 'pierre/app:FACTORY_RUNS_ON_KEYS': '["factory-cles"]' },
    runs: { 'pierre/app': [{ id: 21, status: 'queued', event: 'issue_comment' }] },
    jobs: { 21: [{ status: 'queued', labels: ['factory-cles'] }] },
  });
  const s = store({ 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online', online: 1, keys: true } } } });
  const request = a.keyApi.request;
  const flaky = { ...a.keyApi, request: async (m, p, b) => {
    if (m === 'POST' && p.endsWith('/runs/21/cancel')) throw new Error(`${m} ${p} -> 502`);
    return request(m, p, b);
  } };
  const first = await run({ keyApi: flaky, store: s });
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_KEYS'], undefined);
  assert.equal(first.status.projects[key].error, true);
  await run({ keyApi: a.keyApi, store: s });
  assert.ok(paths(a).includes('POST /repos/pierre/app/actions/runs/21/cancel'));
});

test('a card that could not be opened is opened at the next check, once', async () => {
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  const s = store();
  hubOf(s).factory.down = true;
  await run({ keyApi: a.keyApi, store: s });
  hubOf(s).factory.down = false;
  for (let i = 0; i < 3; i++) await run({ keyApi: a.keyApi, store: s });
  assert.equal(hubOf(s).factory.issues.length, 1);
});

test('a run that will not stop yet is re-run at the next check', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    vars: { 'pierre/app': '["self-hosted"]' },
    runs: { 'pierre/app': [{ id: 7, status: 'in_progress', event: 'issues' }] },
    jobs: { 7: [{ status: 'in_progress', labels: ['self-hosted'] }] },
  });
  // The cancel is accepted but the run stays in progress (its runner is gone).
  const stubborn = { ...a.keyApi, request: async (m, p, b) => (/\/(force-)?cancel$/.test(p) ? (a.calls.push([m, p, b]), null) : a.keyApi.request(m, p, b)) };
  const s = store({ 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online' } } } });
  const first = await run({ keyApi: stubborn, store: s });
  assert.ok(a.calls.some(([, p]) => p.endsWith('/runs/7/force-cancel')));
  assert.deepEqual(first.status.projects[key].rerun.map((r) => r.id), [7]);
  a.state.runs['pierre/app'][0].status = 'completed';
  const second = await run({ keyApi: a.keyApi, store: s });
  assert.ok(a.calls.some(([m, p]) => m === 'POST' && p.endsWith('/runs/7/rerun-failed-jobs')));
  assert.equal(second.status.projects[key].rerun, undefined);
});

test('a refused key is reported and announced once', async () => {
  const a = account({ repos: [], refused: true });
  const sent = [];
  const s = store({ 'status.json': { key: 'ok', projects: {} } });
  const res = await run({ keyApi: a.keyApi, store: s, sent });
  assert.equal(res.status.key, 'refused');
  assert.equal(sent.length, 1);
  await run({ keyApi: a.keyApi, store: s, sent });
  assert.equal(sent.length, 1);
});

test('an unchanged status is not written again within the hour', async () => {
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  const s = store();
  await run({ keyApi: a.keyApi, store: s });
  await run({ keyApi: a.keyApi, store: s });
  assert.equal(s.writes.filter((p) => p === 'status.json').length, 1);
});

test('the public logs never name a private project', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    vars: { 'pierre/app': '["self-hosted"]' },
    runs: { 'pierre/app': [{ id: 7, status: 'queued', event: 'issues' }] },
    jobs: { 7: [{ status: 'queued', labels: ['self-hosted'] }] },
  });
  const lines = [];
  const s = store({ 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online' } } } });
  await checkRunners({ keyApi: a.keyApi, store: s, cards: hubOf(s).cards, owner: 'pierre', now: () => NOW, sleep: async () => {}, log: (l) => lines.push(l) });
  assert.ok(lines.length > 0);
  for (const l of lines) assert.doesNotMatch(l, /pierre|app/, l);
});

test('a switch cut halfway is finished at the next check: stuck runs are still cancelled', async () => {
  const key = await repoKey('101');
  // The variable is already gone, but the last check saw the project on the server.
  const a = account({
    repos: [priv('app')],
    runs: { 'pierre/app': [{ id: 7, status: 'queued', event: 'issues' }] },
    jobs: { 7: [{ status: 'queued', labels: ['self-hosted'] }] },
  });
  const s = store({ 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online', error: true } } } });
  await run({ keyApi: a.keyApi, store: s });
  assert.ok(a.calls.some(([m, p]) => m === 'POST' && p.endsWith('/runs/7/cancel')));
});

test('runs asking for custom runner labels are found too', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    vars: { 'pierre/app': '["factory","linux"]' },
    runs: { 'pierre/app': [{ id: 7, status: 'queued', event: 'issues' }] },
    jobs: { 7: [{ status: 'queued', labels: ['factory', 'linux'] }] },
  });
  const s = store({ 'settings.json': { labels: ['factory', 'linux'] }, 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online' } } } });
  await run({ keyApi: a.keyApi, store: s });
  assert.ok(a.calls.some(([m, p]) => m === 'POST' && p.endsWith('/runs/7/cancel')));
});

test('GitHub having a hiccup is not a refused key: nothing is written, no alert', async () => {
  const s = store({ 'status.json': { key: 'ok', projects: {} } });
  const keyApi = { repos: async () => ({ ok: false, status: 502, repos: [] }), request: async () => assert.fail() };
  const sent = [];
  const res = await run({ keyApi, store: s, sent });
  assert.deepEqual(sent, []);
  assert.equal(res.status, null);
  assert.deepEqual(s.writes, []);
});

test('without a working key, the last known machine of each project is kept, so the panel says the backup is off', async () => {
  const key = await repoKey('101');
  const prev = { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online', online: 1 } } };
  const missing = await run({ keyApi: null, store: store({ 'status.json': prev }) });
  assert.equal(missing.status.projects[key].machine, 'dev-server');
  assert.equal(missing.status.projects[key].stale, true);
  const refused = await run({ keyApi: { repos: async () => ({ ok: false, status: 401, repos: [] }), request: async () => assert.fail() }, store: store({ 'status.json': prev }) });
  assert.equal(refused.status.projects[key].machine, 'dev-server');
});

test('a 403 asking to wait is GitHub limiting, not a refused key', async () => {
  const s = store({ 'status.json': { key: 'ok', projects: {} } });
  const sent = [];
  const res = await run({ keyApi: { repos: async () => ({ ok: false, status: 429, repos: [] }), request: async () => assert.fail() }, store: s, sent });
  assert.deepEqual(sent, []);
  assert.equal(res.status, null);
});

test('a GitHub hiccup while reading the runners never cancels the work running on a healthy server', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    vars: { 'pierre/app': '["self-hosted"]' },
    runs: { 'pierre/app': [{ id: 7, status: 'in_progress', event: 'issue_comment' }] },
    jobs: { 7: [{ status: 'in_progress', labels: ['self-hosted'] }] },
  });
  const request = a.keyApi.request;
  a.keyApi.request = async (method, path, body) => {
    if (/\/actions\/runners/.test(path)) throw new Error('GET /repos/pierre/app/actions/runners -> 502');
    return request(method, path, body);
  };
  const prev = { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online', online: 1, since: '2026-11-06T10:00:00Z' } } };
  const sent = [];
  const res = await run({ keyApi: a.keyApi, store: store({ 'status.json': prev }), sent });
  assert.deepEqual(sent, []);
  assert.equal(a.state.vars['pierre/app'], '["self-hosted"]');
  assert.deepEqual(a.calls, []);
  assert.equal(res.status.projects[key].machine, 'dev-server');
  // Not a failed switch: the panel keeps saying « en ligne », and the next check does not redo a switch.
  assert.equal(res.status.projects[key].error, undefined);
  assert.equal(res.status.projects[key].unread, true);
});

test('the status branch unreadable for a moment stops the check instead of reading as « no setting »', async () => {
  const { branchStore } = await import('../scripts/runners.mjs');
  const gh = { getContent: async () => { throw new Error('GET /repos/o/factory/contents/settings.json -> 502'); } };
  await assert.rejects(branchStore(gh).read('settings.json'), /502/);
  const missing = branchStore({ getContent: async () => null });
  assert.equal(await missing.read('settings.json'), null);
});

// The free space of the dev server (#745): FACTORY_DEV_DISK, read by the check as an env value.
const disk = (free, ageMs = 0) => JSON.stringify({ free, at: (NOW - ageMs) / 1000 });
const FULL_ALERT = /presque plein \(4 % de place libre sur le disque\)/;
const switchCalls = (a) => a.calls.filter(([m, p]) => m === 'POST' && /\/runs\/\d+\/(cancel|force-cancel|rerun-failed-jobs)$/.test(p));
// Tests written before the key runners (#734): their projects have code runners only, so the stable branch is said
// not ready to install key runners, and no « à sécuriser » alert mixes with the space alerts.
const runDisk = (deps) => run({ stableScript: async () => null, ...deps });

test('without a reading the space is unknown, nothing moves and nothing is said', async () => {
  const key = await repoKey('101');
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online }, vars: { 'pierre/app': '["self-hosted"]' } });
  const prev = { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online', online: 1 } } };
  const sent = [];
  const res = await runDisk({ keyApi: a.keyApi, store: store({ 'status.json': prev }), sent });
  assert.deepEqual(res.status.disk, { free: null, low: false, full: false, where: 'disk', cleanup: null });
  assert.deepEqual([res.status.projects[key].machine, res.status.projects[key].reason], ['dev-server', 'online']);
  assert.deepEqual(sent, []);
  assert.deepEqual(a.calls, []);
});

test('low space: one alert, the projects stay on the server, and no repeat while it stays low', async () => {
  const key = await repoKey('101');
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online }, vars: { 'pierre/app': '["self-hosted"]' } });
  const s = store({ 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online' } } } });
  const sent = [];
  const first = await runDisk({ keyApi: a.keyApi, store: s, disk: disk(12), sent });
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, /il reste 12 % de place libre sur le disque/);
  assert.equal(first.status.projects[key].machine, 'dev-server');
  assert.equal(a.state.vars['pierre/app'], '["self-hosted"]');
  await runDisk({ keyApi: a.keyApi, store: s, disk: disk(13), sent });
  assert.equal(sent.length, 1);
});

test('almost full: new jobs go to GitHub, nothing running or queued on the server is cancelled, one alert', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    runners: { 'pierre/app': online },
    vars: { 'pierre/app': '["self-hosted"]' },
    runs: { 'pierre/app': [{ id: 7, status: 'in_progress', event: 'issues' }, { id: 8, status: 'queued', event: 'issue_comment' }] },
    jobs: { 7: [{ status: 'in_progress', labels: ['self-hosted'] }], 8: [{ status: 'queued', labels: ['self-hosted'] }] },
  });
  const s = store({ 'status.json': { key: 'ok', disk: { free: 22, low: false, full: false }, projects: { [key]: { machine: 'dev-server', reason: 'online' } } } });
  const sent = [];
  const res = await runDisk({ keyApi: a.keyApi, store: s, disk: disk(4), sent });
  assert.equal(a.state.vars['pierre/app'], undefined);
  assert.deepEqual([res.status.projects[key].machine, res.status.projects[key].reason], ['github', 'full']);
  assert.deepEqual(switchCalls(a), []);
  assert.equal(res.status.projects[key].rerun, undefined);
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, FULL_ALERT);
  assert.deepEqual(res.status.disk, { free: 4, low: true, full: true, where: 'disk', at: NOW, cleanup: null });
});

// Issue #1003: the banner says when the space was measured.
test('the status holds the time of the measure, written again only while a banner shows it', async () => {
  const after = async (free, prevAge, age) => {
    const s = store({});
    await runDisk({ keyApi: null, store: s, disk: disk(free, prevAge) });
    s.data['status.json'].checkedAt = new Date(NOW - 60_000).toISOString();
    await runDisk({ keyApi: null, store: s, disk: disk(free, age) });
    return s.data['status.json'].disk.at;
  };
  assert.equal(await after(12, 1_200_000, 60_000), NOW - 60_000);
  assert.equal(await after(4, 1_200_000, 60_000), NOW - 60_000);
  assert.equal(await after(40, 1_200_000, 60_000), NOW - 1_200_000);
  const lost = await runDisk({ keyApi: null, store: store({ 'status.json': { key: 'ok', disk: { free: 4, low: true, full: true, at: NOW }, projects: {} } }) });
  assert.equal('at' in lost.status.disk, false);
});

// The last cleanup (#749): carried from FACTORY_DEV_DISK into status.json, kept when a reading has none.
const CLEANED = { at: Math.floor(NOW / 1000) - 7200, freed: 1288490188 };
const diskCleaned = (free) => JSON.stringify({ free, at: NOW / 1000, cleanup: CLEANED });

test('the check keeps the last cleanup in the status, and the previous one when the reading has none', async () => {
  const first = await runDisk({ keyApi: null, store: store({ 'status.json': { key: 'ok', projects: {} } }), disk: diskCleaned(40) });
  assert.deepEqual(first.status.disk.cleanup, { at: CLEANED.at * 1000, freed: CLEANED.freed });
  const next = await runDisk({ keyApi: null, store: store({ 'status.json': first.status }), disk: disk(13) });
  assert.deepEqual(next.status.disk.cleanup, { at: CLEANED.at * 1000, freed: CLEANED.freed });
  const unknown = await runDisk({ keyApi: null, store: store({ 'status.json': next.status }) });
  assert.deepEqual(unknown.status.disk.cleanup, { at: CLEANED.at * 1000, freed: CLEANED.freed });
});

test('a carried cleanup keeps its two numbers only, and a broken one is dropped', async () => {
  const carried = (cleanup) => runDisk({ keyApi: null, store: store({ 'status.json': { key: 'ok', disk: { free: 40, low: false, full: false, cleanup }, projects: {} } }), disk: disk(40) });
  const kept = await carried({ at: 1_700_000_000_000, freed: 5, path: '/home/x' });
  assert.deepEqual(kept.status.disk.cleanup, { at: 1_700_000_000_000, freed: 5 });
  for (const bad of [{ at: 'x', freed: 5 }, { at: 1.5, freed: 5 }, { at: 1_700_000_000_000, freed: -1 }, { at: 1_700_000_000_000, freed: 1.5 }, 'text', [1, 2]]) {
    assert.equal((await carried(bad)).status.disk.cleanup, null, JSON.stringify(bad));
  }
});

test('the status carries numbers only for the cleanup', async () => {
  const res = await runDisk({ keyApi: null, store: store({ 'status.json': { key: 'ok', projects: {} } }), disk: diskCleaned(40) });
  assert.deepEqual(Object.keys(res.status.disk.cleanup).sort(), ['at', 'freed']);
  assert.ok(Object.values(res.status.disk.cleanup).every(Number.isInteger));
});

test('almost full stays until the space is back above 10 %, then the server takes the jobs again', async () => {
  const key = await repoKey('101');
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  const s = store({ 'status.json': { key: 'ok', disk: { free: 4, low: true, full: true }, projects: { [key]: { machine: 'github', reason: 'full', online: 1 } } } });
  s.hub = hub('pierre');
  await s.hub.factory.gh.createIssue('Serveur de dev', '<!-- factory-problem disk --><!-- factory-notified-key disk@full -->');
  s.data['status.json'].told = { disk: 'full' };
  const sent = [];
  const at7 = await runDisk({ keyApi: a.keyApi, store: s, disk: disk(7), sent });
  assert.deepEqual([at7.status.projects[key].machine, at7.status.projects[key].reason], ['github', 'full']);
  assert.deepEqual(a.calls, []);
  assert.deepEqual(sent, []);
  const at11 = await runDisk({ keyApi: a.keyApi, store: s, disk: disk(11), sent });
  assert.equal(a.state.vars['pierre/app'], '["self-hosted"]');
  assert.deepEqual([at11.status.projects[key].machine, at11.status.projects[key].reason], ['dev-server', 'online']);
  assert.deepEqual(sent, []);
  await runDisk({ keyApi: a.keyApi, store: s, disk: disk(22), sent });
  assert.deepEqual(hubOf(s).factory.open(), [], 'its card closes by itself');
  assert.deepEqual(sent, []);
});

test('the reading lost while almost full keeps the projects on GitHub, silently', async () => {
  const key = await repoKey('101');
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  const s = store({ 'status.json': { key: 'ok', disk: { free: 4, low: true, full: true }, projects: { [key]: { machine: 'github', reason: 'full', online: 1 } } } });
  const sent = [];
  const res = await runDisk({ keyApi: a.keyApi, store: s, disk: disk(30, 31 * 60_000), sent });
  assert.deepEqual([res.status.projects[key].machine, res.status.projects[key].reason], ['github', 'full']);
  assert.equal(res.status.disk.free, null);
  assert.equal(res.status.disk.full, true);
  assert.equal(a.state.vars['pierre/app'], undefined);
  assert.deepEqual(sent, []);
});

test('almost full, then the server goes off: the runs left on it are cancelled and re-run, « hors ligne » is sent', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    runs: { 'pierre/app': [{ id: 7, status: 'queued', event: 'issue_comment' }] },
    jobs: { 7: [{ status: 'queued', labels: ['self-hosted'] }] },
  });
  const s = store({ 'status.json': { key: 'ok', disk: { free: 4, low: true, full: true }, projects: { [key]: { machine: 'github', reason: 'full', online: 1 } } } });
  const sent = [];
  const res = await runDisk({ keyApi: a.keyApi, store: s, disk: disk(4), sent });
  assert.equal(res.status.projects[key].reason, 'offline');
  const paths = a.calls.map(([m, p]) => `${m} ${p}`);
  assert.ok(paths.includes('POST /repos/pierre/app/actions/runs/7/cancel'));
  assert.ok(paths.includes('POST /repos/pierre/app/actions/runs/7/rerun-failed-jobs'));
  assert.equal(sent.filter((m) => /hors ligne/.test(m.message)).length, 1);
});

test('an outage ended while almost full is over once the server takes the jobs again', async () => {
  const key = await repoKey('101');
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  const s = store({ 'status.json': { key: 'ok', disk: { free: 22, low: false, full: false }, projects: { [key]: { machine: 'dev-server', reason: 'online', online: 1 } } } });
  const sent = [];
  // Off: « hors ligne » (and the space alert of the reading taken meanwhile).
  await runDisk({ keyApi: account({ repos: [priv('app')] }).keyApi, store: s, disk: disk(4), sent });
  assert.equal(sent.filter((m) => /hors ligne/.test(m.message)).length, 1);
  sent.length = 0;
  // Back, but still almost full: the jobs stay on GitHub, nothing said yet.
  const back = await runDisk({ keyApi: a.keyApi, store: s, disk: disk(4), sent });
  assert.equal(back.status.projects[key].reason, 'full');
  await runDisk({ keyApi: a.keyApi, store: s, disk: disk(7), sent });
  assert.deepEqual(sent, []);
  const offline = () => hubOf(s).factory.open().filter((i) => /hors ligne/.test(i.title)).length;
  assert.equal(offline(), 1);
  // Space back above 10 %: the jobs return, the card closes.
  await runDisk({ keyApi: a.keyApi, store: s, disk: disk(11), sent });
  assert.equal(offline(), 0);
  assert.deepEqual(hubOf(s).project('pierre/app').open(), [], "the project's own card too");
  await runDisk({ keyApi: a.keyApi, store: s, disk: disk(12), sent });
  assert.deepEqual(sent, []);
});

test('off, back almost full, then off again: « hors ligne » is not repeated', async () => {
  const key = await repoKey('101');
  const s = store({ 'status.json': { key: 'ok', disk: { free: 4, low: true, full: true }, projects: { [key]: { machine: 'github', reason: 'offline' } } } });
  const sent = [];
  s.data['status.json'].projects[key].outage = true;
  s.data['status.json'].told = { disk: 'full', offline: 'offline' };
  await runDisk({ keyApi: account({ repos: [priv('app')], runners: { 'pierre/app': online } }).keyApi, store: s, disk: disk(4), sent });
  await runDisk({ keyApi: account({ repos: [priv('app')] }).keyApi, store: s, disk: disk(4), sent });
  assert.deepEqual(sent, []);
});

test('almost full leaves the projects set to GitHub and the public ones alone, and is announced even without the key', async () => {
  const a = account({
    repos: [{ ...priv('site'), private: false }, priv('tool', { machine: 'github' })],
    // A public project has no runner left on the server (issue #866: the check removes them).
    runners: { 'pierre/tool': online },
  });
  const res = await runDisk({ keyApi: a.keyApi, store: store({ 'status.json': { key: 'ok', projects: {} } }), disk: disk(4) });
  assert.equal(res.status.projects[await repoKey('103')].reason, 'public');
  assert.equal(res.status.projects[await repoKey('104')].reason, 'setting');
  assert.deepEqual(a.calls, []);
  const sent = [];
  const keyless = await runDisk({ keyApi: null, store: store({ 'status.json': { key: 'missing', projects: {} } }), disk: disk(4), sent });
  assert.equal(keyless.status.disk.full, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, FULL_ALERT);
});

test('the space check never names a project in the status or the logs', async () => {
  const key = await repoKey('102');
  const a = account({ repos: [priv('secret-app')], runners: { 'pierre/secret-app': online }, vars: { 'pierre/secret-app': '["self-hosted"]' } });
  const lines = [];
  const s = store({ 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online' } } } });
  await checkRunners({ keyApi: a.keyApi, store: s, cards: hubOf(s).cards, owner: 'pierre', disk: disk(4), now: () => NOW, sleep: async () => {}, log: (l) => lines.push(l) });
  assert.equal(s.data['status.json'].projects[key].reason, 'full');
  assert.doesNotMatch(JSON.stringify(s.data), /secret|pierre/);
  assert.ok(lines.length > 0);
  for (const l of lines) assert.doesNotMatch(l, /secret|pierre/, l);
});

// ---- #745 with #734: the key runners are on the same server, so an almost full server takes no key job either --------
test('almost full: the key jobs go to GitHub too, without cancelling what waits on the key runners', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    runners: { 'pierre/app': [...online, ...keys] },
    vars: { 'pierre/app': '["self-hosted"]', 'pierre/app:FACTORY_RUNS_ON_KEYS': '["factory-cles"]' },
    runs: { 'pierre/app': [{ id: 7, status: 'queued', event: 'issue_comment' }] },
    jobs: { 7: [{ status: 'queued', labels: ['factory-cles'] }] },
  });
  const s = store({ 'status.json': { key: 'ok', disk: { free: 22, low: false, full: false }, projects: { [key]: { machine: 'dev-server', reason: 'online', online: 1, keys: true } } } });
  const res = await run({ keyApi: a.keyApi, store: s, disk: disk(4) });
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_KEYS'], undefined);
  assert.deepEqual(switchCalls(a), []);
  const entry = res.status.projects[key];
  assert.equal(entry.keys, false);
  assert.equal(entry.keysFull, true);
  assert.equal(entry.rerun, undefined);
});

test('almost full no more: the key jobs return to the key runners', async () => {
  const key = await repoKey('101');
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': [...online, ...keys] } });
  const s = store({ 'status.json': { key: 'ok', disk: { free: 4, low: true, full: true }, projects: { [key]: { machine: 'github', reason: 'full', online: 1, keys: false, keysFull: true } } } });
  const res = await run({ keyApi: a.keyApi, store: s, disk: disk(11) });
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_KEYS'], '["factory-cles"]');
  assert.equal(res.status.projects[key].keys, true);
  assert.equal('keysFull' in res.status.projects[key], false);
});

test('almost full, then the key runners go off: what waited on them is cancelled and re-run on GitHub', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    runners: { 'pierre/app': [...online, ...keysOff] },
    runs: { 'pierre/app': [{ id: 7, status: 'queued', event: 'issue_comment' }] },
    jobs: { 7: [{ status: 'queued', labels: ['factory-cles'] }] },
  });
  const s = store({ 'status.json': { key: 'ok', disk: { free: 4, low: true, full: true }, projects: { [key]: { machine: 'github', reason: 'full', online: 1, keys: false, keysFull: true } } } });
  const res = await run({ keyApi: a.keyApi, store: s, disk: disk(4) });
  assert.ok(paths(a).includes('POST /repos/pierre/app/actions/runs/7/cancel'));
  assert.ok(paths(a).includes('POST /repos/pierre/app/actions/runs/7/rerun-failed-jobs'));
  assert.equal('keysFull' in res.status.projects[key], false);
});

// Issue #868: the deploy variable, set from the project's setting only, once the stable install command can add deploy
// runners; a run waiting for the deploy runner is never cancelled.
const STABLE_DEPLOY = async () => 'register factory-cles runners, then factory-mise-en-ligne runners';
const DEPLOY_VALUE = '["factory-mise-en-ligne"]';

test('a private project on the server gets its deploy variable even with every runner offline', async () => {
  const a = account({ repos: [priv('app')] });
  await run({ keyApi: a.keyApi, store: store(), stableScript: STABLE_DEPLOY });
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_DEPLOY'], DEPLOY_VALUE);
  assert.equal(a.state.vars['pierre/app'], undefined);
});

test('the deploy variable waits until the stable install command can add deploy runners', async () => {
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  await run({ keyApi: a.keyApi, store: store() });
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_DEPLOY'], undefined);
  const b = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  await run({ keyApi: b.keyApi, store: store(), stableScript: async () => { throw new Error('unreadable'); } });
  assert.equal(b.state.vars['pierre/app:FACTORY_RUNS_ON_DEPLOY'], undefined);
});

test('a project set to GitHub, or public, loses its deploy variable', async () => {
  const a = account({
    repos: [{ ...priv('site'), private: false }, priv('tool', { machine: 'github' }), priv('notes')],
    vars: { 'pierre/site:FACTORY_RUNS_ON_DEPLOY': DEPLOY_VALUE, 'pierre/tool:FACTORY_RUNS_ON_DEPLOY': DEPLOY_VALUE },
  });
  await run({ keyApi: a.keyApi, store: store(), stableScript: STABLE_DEPLOY });
  assert.equal(a.state.vars['pierre/site:FACTORY_RUNS_ON_DEPLOY'], undefined);
  assert.equal(a.state.vars['pierre/tool:FACTORY_RUNS_ON_DEPLOY'], undefined);
  assert.equal(a.state.vars['pierre/notes:FACTORY_RUNS_ON_DEPLOY'], DEPLOY_VALUE);
});

test('a run waiting for the deploy runner is never cancelled when the code or key runners go', async () => {
  const key = await repoKey('101');
  const a = account({
    repos: [priv('app')],
    vars: { 'pierre/app': '["self-hosted"]', 'pierre/app:FACTORY_RUNS_ON_KEYS': '["factory-cles"]', 'pierre/app:FACTORY_RUNS_ON_DEPLOY': DEPLOY_VALUE },
    runs: { 'pierre/app': [{ id: 7, status: 'queued', event: 'workflow_dispatch' }] },
    jobs: { 7: [{ name: 'factory / deploy', status: 'queued', labels: ['factory-mise-en-ligne'] }] },
  });
  const s = store({ 'status.json': { key: 'ok', projects: { [key]: { machine: 'dev-server', reason: 'online', online: 1, keys: true } } } });
  await run({ keyApi: a.keyApi, store: s, stableScript: STABLE_DEPLOY });
  assert.ok(!a.calls.some(([, p]) => p.includes('/runs/7/')), 'the waiting deploy is left alone');
  assert.equal(a.state.vars['pierre/app:FACTORY_RUNS_ON_DEPLOY'], DEPLOY_VALUE);
  assert.equal(a.state.vars['pierre/app'], undefined);
});

// Issue #958: the status says whether the deploy runner is connected, for the panel and the release card. Nothing written
// = unknown, never « absent ».
const DEPLOYS = { commands: { deploy: './deploy.sh' } };
const deployRunner = (status) => ({ status, labels: [{ name: 'factory-mise-en-ligne' }] });
const deployState = async (config, runners, over = {}) => {
  const a = account({ repos: [{ ...priv('app', config), ...over.repo }], runners: { 'pierre/app': runners } });
  if (over.request) { const real = a.keyApi.request; a.keyApi.request = (...args) => over.request(real, ...args); }
  const res = await run({ keyApi: a.keyApi, store: store(over.files), stableScript: over.stable || STABLE_DEPLOY });
  return res.status.projects[await repoKey('101')]?.deploy;
};

test('the status tells a deploy runner connected, switched off or never installed', async () => {
  assert.equal(await deployState(DEPLOYS, [...online, deployRunner('online')]), 'online');
  assert.equal(await deployState(DEPLOYS, [...online, deployRunner('offline')]), 'offline');
  assert.equal(await deployState(DEPLOYS, online), 'missing');
});

test('no deploy state without a deploy command, for a public project, on GitHub, or before its deploys wait for a runner', async () => {
  assert.equal(await deployState({}, online), undefined);
  assert.equal(await deployState({ commands: { deploy: '  ' } }, online), undefined);
  assert.equal(await deployState(DEPLOYS, [], { repo: { private: false } }), undefined);
  assert.equal(await deployState({ ...DEPLOYS, machine: 'github' }, online), undefined);
  assert.equal(await deployState(DEPLOYS, online, { stable: STABLE_READY }), undefined);
});

test('a check that could not read the project never keeps nor invents a deploy state', async () => {
  const files = { 'status.json': { key: 'ok', projects: { [await repoKey('101')]: { machine: 'dev-server', reason: 'online', deploy: 'missing' } } } };
  for (const [what, code] of [['/actions/runners', 502], ['/actions/runners', 403], ['/contents/', 502], ['/actions/variables', 403]]) {
    const request = async (real, method, path, body) => { if (path.includes(what)) throw new Error(`GitHub ${method} ${path} -> ${code}`); return real(method, path, body); };
    assert.equal(await deployState(DEPLOYS, online, { files, request }), undefined, `${what} ${code}`);
  }
  const a = account({ repos: [priv('app', DEPLOYS)], refused: true });
  const res = await run({ keyApi: a.keyApi, store: store(files) });
  assert.equal(res.status.projects[await repoKey('101')].stale, true);
  assert.equal(res.status.projects[await repoKey('101')].deploy, undefined);
});

// ---- A project that is no longer private (issue #866) -------------------------------------------------------------------
const pub = (name, config = {}) => ({ ...priv(name, config), private: false });
const serverRunners = () => [
  { id: 1, status: 'online', busy: true, labels: [{ name: 'self-hosted' }] },
  { id: 2, status: 'online', labels: [{ name: 'self-hosted' }, { name: 'factory-cles' }] },
];

test('a project gone public loses its dev server runners, its stuck runs move to GitHub and the owner is told once', async () => {
  const a = account({
    repos: [pub('site')],
    runners: { 'pierre/site': serverRunners() },
    vars: { 'pierre/site': '["self-hosted"]', 'pierre/site:FACTORY_RUNS_ON_KEYS': '["factory-cles"]' },
    runs: { 'pierre/site': [{ id: 7, status: 'in_progress', event: 'issues' }, { id: 8, status: 'queued', event: 'issues' }] },
    jobs: { 7: [{ status: 'in_progress', labels: ['self-hosted'] }], 8: [{ status: 'queued', labels: ['factory-cles'] }] },
  });
  const sent = [];
  const prev = { checkedAt: new Date(NOW - 15 * 60_000).toISOString(), key: 'ok', projects: { [await repoKey('103')]: { machine: 'dev-server', reason: 'online', online: 2, keys: true } } };
  const s = store({ 'status.json': prev });
  const res = await run({ keyApi: a.keyApi, store: s, sent });
  assert.deepEqual(a.keyApi && (await a.keyApi.request('GET', '/repos/pierre/site/actions/runners')).runners, []);
  assert.deepEqual(a.state.vars, {});
  const cancelled = a.calls.filter(([m, p]) => m === 'POST' && /\/cancel$/.test(p)).map(([, p]) => p).sort();
  assert.deepEqual(cancelled, ['/repos/pierre/site/actions/runs/7/cancel', '/repos/pierre/site/actions/runs/8/cancel']);
  assert.ok(a.calls.some(([m, p]) => m === 'POST' && p.endsWith('/runs/7/rerun-failed-jobs')));
  const entry = res.status.projects[await repoKey('103')];
  assert.equal(entry.exposed, undefined);
  assert.equal(sent.filter((b) => /public/i.test(b.message)).length, 1);
  // The next check finds nothing left: no second alert.
  sent.length = 0;
  await run({ keyApi: a.keyApi, store: s, sent });
  assert.equal(sent.filter((b) => /public/i.test(b.message)).length, 0);
});

test('a public project whose runners GitHub refuses to remove is flagged, then cleared once they are gone', async () => {
  const a = account({ repos: [pub('site')], runners: { 'pierre/site': serverRunners() } });
  const request = a.keyApi.request;
  let refuse = true;
  a.keyApi.request = async (method, path, body) => {
    if (refuse && method === 'DELETE' && /\/actions\/runners\/\d+$/.test(path)) throw new Error(`GitHub ${method} ${path} -> 403`);
    return request(method, path, body);
  };
  const s = store();
  const first = await run({ keyApi: a.keyApi, store: s });
  assert.equal(first.status.projects[await repoKey('103')].exposed, true);
  refuse = false;
  const second = await run({ keyApi: a.keyApi, store: s });
  assert.equal(second.status.projects[await repoKey('103')].exposed, undefined);
});

test('a project gone public whose runners the key can no longer read is flagged when it was on the server', async () => {
  const a = account({ repos: [pub('site')] });
  const request = a.keyApi.request;
  a.keyApi.request = async (method, path, body) => {
    if (path.includes('/actions/')) throw new Error(`GitHub ${method} ${path} -> 403`);
    return request(method, path, body);
  };
  const prev = { checkedAt: new Date(NOW - 15 * 60_000).toISOString(), key: 'ok', projects: { [await repoKey('103')]: { machine: 'dev-server', reason: 'online', online: 1 } } };
  const res = await run({ keyApi: a.keyApi, store: store({ 'status.json': prev }) });
  assert.equal(res.status.projects[await repoKey('103')].exposed, true);
});

test('a private project meant for the server without any runner is told to run the install command', async () => {
  const a = account({ repos: [priv('app')], runners: { 'pierre/app': [] } });
  const res = await run({ keyApi: a.keyApi, store: store() });
  assert.equal(res.status.projects[await repoKey('101')].install, true);
  const b = account({ repos: [priv('app')], runners: { 'pierre/app': online } });
  const again = await run({ keyApi: b.keyApi, store: store() });
  assert.equal(again.status.projects[await repoKey('101')].install, undefined);
});

test('one failing GitHub call while moving the runs of a project gone public neither loses its alert nor its stuck runs', async () => {
  const a = account({
    repos: [pub('site')], runners: { 'pierre/site': serverRunners() }, vars: { 'pierre/site': '["self-hosted"]' },
    runs: { 'pierre/site': [{ id: 9, status: 'queued', event: 'issues' }] }, jobs: { 9: [{ status: 'queued', labels: ['factory-cles'] }] },
  });
  const request = a.keyApi.request;
  let failOnce = true;
  a.keyApi.request = async (method, path, body) => {
    if (failOnce && method === 'GET' && /\/actions\/runs\?status=/.test(path)) { failOnce = false; throw new Error(`GitHub ${method} ${path} -> 502`); }
    return request(method, path, body);
  };
  const s = store();
  const sent = [];
  for (let i = 0; i < 3; i++) await run({ keyApi: a.keyApi, store: s, sent });
  assert.equal(sent.filter((b) => /public/i.test(b.message)).length, 1);
  assert.ok(a.calls.some(([m, p]) => m === 'POST' && p.endsWith('/runs/9/cancel')));
});

test('a runner already gone when the check removes it (404) counts as removed', async () => {
  const a = account({ repos: [pub('site')], runners: { 'pierre/site': serverRunners() } });
  const request = a.keyApi.request;
  a.keyApi.request = async (method, path, body) => {
    if (method === 'DELETE' && /\/actions\/runners\/1$/.test(path)) { await request(method, path, body); throw new Error(`GitHub ${method} ${path} -> 404`); }
    return request(method, path, body);
  };
  const s = store();
  const sent = [];
  const res = await run({ keyApi: a.keyApi, store: s, sent });
  assert.equal(res.status.projects[await repoKey('103')].exposed, undefined);
  assert.equal(sent.filter((b) => /public/i.test(b.message)).length, 1);
});

test('a project gone public whose card could not be opened is told at the next check, by a card closed at once', async () => {
  const a = account({ repos: [pub('site')], runners: { 'pierre/site': serverRunners() } });
  const s = store();
  hubOf(s).factory.down = true;
  await run({ keyApi: a.keyApi, store: s });
  hubOf(s).factory.down = false;
  const sent = [];
  for (let i = 0; i < 3; i++) await run({ keyApi: a.keyApi, store: s, sent });
  assert.equal(sent.filter((b) => /public/i.test(b.message)).length, 1);
  assert.deepEqual(hubOf(s).factory.open(), []);
});

// Issue #964: the factory is public, so its cards never name a project; the detail is a card of the project itself.
test('the server off for several projects: one card in the factory that names none, one in each project the key can write in', async () => {
  const at = async (id) => [await repoKey(id), { machine: 'dev-server', reason: 'online', online: 1 }];
  const s = store({ 'status.json': { key: 'ok', projects: Object.fromEntries([await at('101'), await at('102'), await at('105')]) } });
  hubOf(s).project('pierre/notes').refuse = 403;
  const a = account({ repos: [priv('app'), priv('secret-app'), priv('notes')] });
  const sent = [];
  for (let i = 0; i < 3; i++) await run({ keyApi: a.keyApi, store: s, sent });
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, /3 projets/);
  assert.match(sent[0].message, /pas pu l'écrire dans 1 projet/);
  for (const i of hubOf(s).factory.issues) assert.doesNotMatch(`${i.title} ${i.body}`, /secret-app|pierre\/|notes/);
  for (const name of ['pierre/app', 'pierre/secret-app']) assert.equal(hubOf(s).project(name).messages.length, 1, name);
  // Back: every card closes, nothing more is sent.
  const back = account({ repos: [priv('app'), priv('secret-app'), priv('notes')], runners: Object.fromEntries(['app', 'secret-app', 'notes'].map((n) => [`pierre/${n}`, [...online, ...keys]])) });
  await run({ keyApi: back.keyApi, store: s, sent });
  assert.equal(sent.length, 1);
  assert.deepEqual([hubOf(s).factory, hubOf(s).project('pierre/app'), hubOf(s).project('pierre/secret-app')].flatMap((r) => r.open()), []);
});

test('a project that leaves the key\'s list for a while, or a status that could not be written, leaves no card open for good', async () => {
  const s = store({ 'status.json': { key: 'ok', projects: { [await repoKey('101')]: { machine: 'dev-server', reason: 'online', online: 1 } } } });
  const back = () => account({ repos: [priv('app')], runners: { 'pierre/app': [...online, ...keys] } }).keyApi;
  const write = s.write;
  s.write = async () => { throw new Error('PUT -> 502'); };
  await assert.rejects(run({ keyApi: account({ repos: [priv('app')] }).keyApi, store: s }));
  s.write = write;
  const open = () => [...hubOf(s).factory.open(), ...hubOf(s).project('pierre/app').open()].length;
  assert.equal(open(), 2);
  await run({ keyApi: back(), store: s });
  assert.equal(open(), 0);
  await run({ keyApi: account({ repos: [priv('app')] }).keyApi, store: s });
  assert.equal(open(), 2);
  await run({ keyApi: account({ repos: [] }).keyApi, store: s });
  await run({ keyApi: back(), store: s });
  assert.equal(open(), 0);
});

test('a project that never had the server is no outage', async () => {
  const s = store();
  for (let i = 0; i < 2; i++) await run({ keyApi: account({ repos: [priv('app')] }).keyApi, store: s });
  silent(s);
});

test('a key that stops working is told once, and the cards it can no longer judge stay as they are until it works again', async () => {
  const s = store({ 'status.json': { key: 'ok', projects: { [await repoKey('101')]: { machine: 'dev-server', reason: 'online', online: 1 } } } });
  const sent = [];
  await run({ keyApi: account({ repos: [priv('app')] }).keyApi, store: s, sent });
  for (let i = 0; i < 2; i++) await run({ keyApi: account({ repos: [], refused: true }).keyApi, store: s, sent });
  assert.equal(sent.length, 2);
  assert.match(sent[1].message, /clé d'accès/);
  assert.equal(hubOf(s).factory.open().length, 2);
  await run({ keyApi: account({ repos: [priv('app')], runners: { 'pierre/app': [...online, ...keys] } }).keyApi, store: s, sent });
  assert.equal(sent.length, 2);
  assert.deepEqual([...hubOf(s).factory.open(), ...hubOf(s).project('pierre/app').open()], []);
});

test('a key about to expire is told once, and its card closes once it is renewed', async () => {
  const s = store();
  const expires = (days) => account({ repos: [], expires: new Date(NOW + days * 24 * 3600_000).toISOString() }).keyApi;
  await run({ keyApi: expires(30), store: s });
  silent(s);
  const sent = [];
  for (let i = 0; i < 2; i++) await run({ keyApi: expires(4), store: s, sent });
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, /expire/);
  await run({ keyApi: expires(90), store: s, sent });
  assert.deepEqual([sent.length, hubOf(s).factory.open()], [1, []]);
});

test('a public project that keeps runners the key cannot remove has a card open until they are gone', async () => {
  const a = account({ repos: [pub('site')], runners: { 'pierre/site': serverRunners() } });
  const request = a.keyApi.request;
  let refuse = true;
  a.keyApi.request = async (method, path, body) => {
    if (refuse && method === 'DELETE' && /\/actions\/runners\/\d+$/.test(path)) throw new Error(`GitHub ${method} ${path} -> 403`);
    return request(method, path, body);
  };
  const s = store();
  for (let i = 0; i < 2; i++) await run({ keyApi: a.keyApi, store: s });
  assert.equal(hubOf(s).factory.open().length, 1);
  assert.deepEqual(hubOf(s).project('pierre/site').issues, [], 'nothing written in the public project');
  refuse = false;
  await run({ keyApi: a.keyApi, store: s });
  assert.equal(hubOf(s).factory.issues.length, 1);
  assert.deepEqual(hubOf(s).factory.open(), []);
});

// Review #990: a project taken out of the factory is archived; every write to it is refused, and its alert never closed.
test('an archived project is no longer listed for the checks', async () => {
  const { keyClient } = await import('../scripts/runners.mjs');
  const pages = [[{ id: 1, full_name: 'o/a' }, { id: 2, full_name: 'o/b', archived: true }], [{ id: 3, full_name: 'o/c', archived: true }], [{ id: 4, full_name: 'o/d' }], []];
  const listed = await keyClient('k', async (url) => new Response(JSON.stringify(pages[Number(new URL(url).searchParams.get('page')) - 1]))).repos();
  assert.deepEqual(listed.repos.map((r) => r.full_name), ['o/a', 'o/d']);
});
