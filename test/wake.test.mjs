// Issue #754: GitHub's own 5-minute schedule skips ticks for long stretches. The factory's wake-up workflow (wake.yml,
// dispatched every 5 minutes from outside) sends each project's guard a tick when GitHub's schedule did not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { wakeAll } from '../scripts/wake.mjs';
import { repoKey } from '../scripts/lib/runners.mjs';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const FACTORY = 'phoibe/factory';

// A fake GitHub: `runs[full_name]` is the newest scheduled run's creation date (undefined: no factory.yml, null: none
// yet); `refuse[full_name]` the HTTP status every call on that repository answers. `calls` records every call.
function world({ runs = {}, refuse = {} } = {}) {
  const calls = [];
  const request = (who) => async (method, path, body) => {
    calls.push({ who, method, path, body });
    const m = /^\/repos\/([^/]+\/[^/]+)\/actions\/workflows\/factory\.yml\/(runs\?.*|dispatches)$/.exec(path);
    if (!m) throw new Error(`unexpected ${method} ${path}`);
    if (refuse[m[1]]) throw new Error(`${method} ${path} -> ${refuse[m[1]]} {"message":"Resource not accessible by ${m[1]}"}`);
    if (!(m[1] in runs)) throw new Error(`${method} ${path} -> 404 {"message":"Not Found"}`); // no factory.yml
    if (m[2] === 'dispatches') return null;
    return { total_count: runs[m[1]] ? 1 : 0, workflow_runs: runs[m[1]] ? [{ created_at: runs[m[1]], event: 'schedule' }] : [] };
  };
  return { calls, request };
}

const repo = (id, name, branch = 'main') => ({ id, name, full_name: `pierre/${name}`, default_branch: branch, private: true });

function setup({ repos = [], runs = {}, refuse = {}, key = true } = {}) {
  const w = world({ runs: { [FACTORY]: null, ...runs }, refuse });
  const lines = [];
  const keyApi = key ? { repos: async () => ({ ok: true, status: 200, repos }), request: w.request('key') } : null;
  const own = { repo: FACTORY, branch: 'main', request: w.request('own') };
  const run = () => wakeAll({ keyApi, own, now: () => NOW, log: (l) => lines.push(l) });
  const dispatches = () => w.calls.filter((c) => c.method === 'POST');
  return { ...w, lines, run, dispatches };
}

test('every factory project gets one tick dispatch on its default branch, even right after a scheduled run, and no run is read', async () => {
  const s = setup({ repos: [repo(1, 'app'), repo(2, 'site', 'trunk')], runs: { 'pierre/app': ago(1), 'pierre/site': null } });
  const out = await s.run();
  const sent = s.dispatches().filter((c) => c.who === 'key');
  assert.deepEqual(sent.map((c) => [c.path, c.body]), [
    ['/repos/pierre/app/actions/workflows/factory.yml/dispatches', { ref: 'main', inputs: { payload: '{"tick":true}' } }],
    ['/repos/pierre/site/actions/workflows/factory.yml/dispatches', { ref: 'trunk', inputs: { payload: '{"tick":true}' } }],
  ]);
  assert.ok(!s.calls.some((c) => /event=schedule/.test(c.path)), 'the heartbeat never looks at GitHub\'s own schedule');
  assert.equal(out.woken, 3); // both projects and the factory
  assert.equal(out.failed, 0);
});

test('a repository without factory.yml is skipped', async () => {
  const s = setup({ repos: [repo(1, 'notes'), repo(2, 'app')], runs: { 'pierre/app': ago(10) } });
  const out = await s.run();
  assert.equal(out.woken, 2); // the project and the factory; « notes » answered 404
  assert.equal(out.failed, 0);
});

test('one project answering 403 does not stop the others, and no line of the log holds a project name', async () => {
  const s = setup({ repos: [repo(1, 'secret-app'), repo(2, 'site')], runs: { 'pierre/secret-app': ago(10), 'pierre/site': ago(10) }, refuse: { 'pierre/secret-app': 403 } });
  const out = await s.run();
  const sent = s.dispatches().map((c) => c.path);
  assert.ok(sent.includes('/repos/pierre/site/actions/workflows/factory.yml/dispatches'));
  assert.ok(sent.includes(`/repos/${FACTORY}/actions/workflows/factory.yml/dispatches`));
  assert.equal(out.failed, 1);
  const k = await repoKey('1');
  assert.ok(s.lines.some((l) => l.includes(k) && l.includes('403')), s.lines.join('\n'));
  for (const l of s.lines) assert.ok(!/secret-app|pierre|site|Resource not accessible/.test(l), l);
});

test('without the runners key only the factory is woken', async () => {
  const s = setup({ key: false });
  const out = await s.run();
  assert.deepEqual(s.dispatches().map((c) => [c.who, c.path, c.body.ref]), [['own', `/repos/${FACTORY}/actions/workflows/factory.yml/dispatches`, 'main']]);
  assert.equal(out.woken, 1);
  assert.ok(s.lines.some((l) => /FACTORY_RUNNERS_TOKEN/.test(l)), s.lines.join('\n'));
});

test('the factory is not woken twice when the key lists it', async () => {
  const s = setup({ repos: [{ id: 9, name: 'factory', full_name: FACTORY, default_branch: 'main' }] });
  const out = await s.run();
  assert.equal(s.dispatches().length, 1);
  assert.equal(out.woken, 1);
});

test('the wake-up workflow: dispatched only, actions: write only, on GitHub machines', () => {
  const text = readFileSync(new URL('../.github/workflows/wake.yml', import.meta.url), 'utf8');
  assert.match(text, /^name: Réveil régulier$/m);
  const on = /^on:\n((?: {2}.*\n)+)/m.exec(text)?.[1] || '';
  assert.deepEqual(on.split('\n').filter((l) => /^ {2}\S/.test(l)).map((l) => l.trim()), ['workflow_dispatch:']);
  const perms = /^permissions:\n((?: {2}.*\n)+)/m.exec(text)?.[1] || '';
  assert.deepEqual(perms.trim().split('\n').map((l) => l.trim()), ['actions: write']);
  assert.ok(!/id-token/.test(text));
  assert.match(text, /^ {4}runs-on: ubuntu-24\.04$/m);
  assert.match(text, /run: node scripts\/wake\.mjs/);
  assert.match(text, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(text, /FACTORY_RUNNERS_TOKEN: \$\{\{ secrets\.FACTORY_RUNNERS_TOKEN \}\}/);
});

// Review #813: the key's list of projects failing on the network (no answer at all) still wakes the factory itself.
test('a key list that throws still wakes the factory', async () => {
  const calls = [];
  const own = { repo: 'phoibe/factory', branch: 'main', request: async (method, path) => { calls.push(`${method} ${path}`); return {}; } };
  const keyApi = { repos: async () => { throw new Error('fetch failed'); }, request: async () => ({}) };
  const out = await wakeAll({ keyApi, own, log: () => {} });
  assert.ok(calls.some((c) => c.startsWith('POST') && c.includes('dispatches')), calls.join('\n'));
  assert.equal(out.woken, 1);
});
