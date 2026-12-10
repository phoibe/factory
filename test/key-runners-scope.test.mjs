// Issue #734, scope check: what the change touches outside its own files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkRunners } from '../scripts/runners.mjs';
import { repoKey } from '../scripts/lib/runners.mjs';
import { machineLine, forgottenProjects, installCommand } from '../panel/machine.mjs';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const REPO = { id: 101, full_name: 'pierre/app', name: 'app', private: true };

// A fake GitHub for one private project: its runners, its variables, no run under way.
function github({ runners, vars = {} }) {
  const state = { vars: { ...vars } };
  const request = async (method, path, body) => {
    let m;
    if (path.endsWith('/contents/factory.config.json')) return { content: b64({}) };
    if (/\/actions\/runners/.test(path)) return { runners };
    if ((m = /\/actions\/variables\/(\w+)$/.exec(path))) {
      if (method === 'GET') return state.vars[m[1]] ? { name: m[1], value: state.vars[m[1]] } : null;
      if (method === 'PATCH') { state.vars[m[1]] = body.value; return null; }
      if (method === 'DELETE') { delete state.vars[m[1]]; return null; }
    }
    if (/\/actions\/variables$/.test(path) && method === 'POST') { state.vars[body.name] = body.value; return null; }
    if (/\/actions\/runs\?status=/.test(path)) return { workflow_runs: [] };
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { state, keyApi: { repos: async () => ({ ok: true, status: 200, repos: [REPO] }), request } };
}
const store = (files = {}) => ({ data: structuredClone(files), async read(p) { return this.data[p] ?? null; }, async write(p, v) { this.data[p] = v; } });
// The stable branch's install script already installs key runners (the check flags nothing before that).
const check = (gh, s, sent = []) => checkRunners({ keyApi: gh.keyApi, store: s, stableScript: async () => 'KEY_LABEL=factory-cles', now: () => NOW, sleep: async () => {}, log: () => {}, topic: 't', fetchImpl: async (_u, o) => { sent.push(String(o?.body)); return { ok: true }; } });

const runner = (status, ...labels) => ({ status, labels: labels.map((name) => ({ name })) });
const CODE = runner('online', 'self-hosted', 'Linux', 'X64', 'factory-dev');
const LIGHT = runner('online', 'factory-leger');
const KEYS = runner('online', 'factory-cles');

// The `runs-on` lines of the relay.yml the projects run until the next promotion to stable (main before #734).
const OLD_SHORT = "vars.FACTORY_RUNS_ON_LIGHT && fromJSON(vars.FACTORY_RUNS_ON_LIGHT) || vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04'";
const OLD_LONG = "vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04'";
// GitHub's `a && fromJSON(a) || b && fromJSON(b) || 'x'`, for these expressions only.
function runsOn(expr, vars) {
  for (const part of expr.split(' || ')) {
    const lit = /^'(.*)'$/.exec(part);
    if (lit) return [lit[1]];
    const name = /^vars\.(\w+) && fromJSON\(vars\.\1\)$/.exec(part)[1];
    if (vars[name]) return JSON.parse(vars[name]);
  }
}
// A job is taken when an online runner carries every label it asks for (GitHub's machines always answer).
const taken = (labels, runners) => labels[0] === 'ubuntu-24.04' || runners.some((r) => r.status === 'online' && labels.every((l) => r.labels.some((x) => x.name.toLowerCase() === l.toLowerCase())));

test('a project still on the relay.yml of before #734 keeps a runner for every job after the new check', async () => {
  for (const [what, runners] of [['light runner online', [CODE, LIGHT]], ['key runners already there', [CODE, KEYS]], ['code runners only', [CODE]], ['server off', [{ ...CODE, status: 'offline' }, { ...LIGHT, status: 'offline' }]]]) {
    const gh = github({ runners, vars: { FACTORY_RUNS_ON: '["self-hosted"]', FACTORY_RUNS_ON_LIGHT: '["factory-leger"]' } });
    await check(gh, store());
    assert.equal(gh.state.vars.FACTORY_RUNS_ON_LIGHT, undefined, what);
    for (const expr of [OLD_SHORT, OLD_LONG]) {
      const labels = runsOn(expr, gh.state.vars);
      assert.ok(!labels.includes('factory-leger') && !labels.includes('factory-cles'), `${what}: ${labels}`);
      assert.ok(taken(labels, runners), `${what}: no runner for ${labels}`);
    }
  }
});

test('a status.json written before #734 (field « light ») is taken over without a false alert, and the panel reads both', async () => {
  const k = await repoKey('101');
  const old = { checkedAt: new Date(NOW - 15 * 60_000).toISOString(), key: 'ok', general: 'dev-server', labels: ['self-hosted'], projects: { [k]: { machine: 'dev-server', reason: 'online', online: 2, light: true, since: '2026-12-01T00:00:00.000Z' } } };
  const args = { hash: k, isPrivate: true, general: 'dev-server', project: 'default', now: NOW };
  assert.deepEqual(machineLine({ status: old, ...args }), { text: 'Serveur de dev : en ligne, place libre inconnue.', tone: 'ok' });
  const sent = [];
  const s = store({ 'status.json': old });
  const res = await check(github({ runners: [CODE, KEYS], vars: { FACTORY_RUNS_ON: '["self-hosted"]', FACTORY_RUNS_ON_LIGHT: '["factory-leger"]' } }), s, sent);
  assert.deepEqual(res.alerts, []);
  assert.deepEqual(sent, []);
  const entry = s.data['status.json'].projects[k];
  assert.deepEqual(entry, { machine: 'dev-server', reason: 'online', online: 1, keys: true, since: '2026-12-01T00:00:00.000Z' });
  assert.deepEqual(machineLine({ status: s.data['status.json'], ...args }), { text: 'Serveur de dev : en ligne, place libre inconnue.', tone: 'ok' });
});

test('a project « à sécuriser » is not also announced as forgotten above « Avancé »', async () => {
  const k = await repoKey('101');
  const s = store();
  await check(github({ runners: [CODE] }), s);
  const status = s.data['status.json'];
  assert.equal(status.projects[k].toSecure, true);
  assert.deepEqual(forgottenProjects({ status, general: 'dev-server', now: NOW, projects: [{ name: 'app', hash: k, isPrivate: true, created: '2026-01-01T00:00:00Z', project: 'default' }] }), []);
});

test('the panel gives the same install command as the creation tool (scripts/factory.sh)', () => {
  const cmd = /local cmd="(bash <\(curl [^"]+)"/.exec(readFileSync('scripts/factory.sh', 'utf8'))[1];
  assert.equal(installCommand('pierre/app'), cmd.replace('$REPO', 'pierre/app'));
});
