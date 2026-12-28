// Issue #401: the engine moved into scripts/relay/, but `node scripts/relay.mjs <command>` is what the workflows run.
// These tests run the real command line in a child process, with GitHub answered by a stub (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RELAY = fileURLToPath(new URL('../scripts/relay.mjs', import.meta.url));
// GitHub as seen by an empty repository: no config file, no lock, nothing open. Writes succeed.
const STUB = `globalThis.fetch = async (url, init = {}) => {
  const method = init.method || 'GET';
  if (/wake\\.yml/.test(String(url))) console.log('ASKED ' + method + ' wake.yml');
  const json = (status, body) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (/wake\\.yml\\/runs/.test(String(url))) return process.env.WAKE_DOWN ? json(403, {}) : json(200, { workflow_runs: [{ created_at: new Date().toISOString() }] });
  if (method !== 'GET') return json(201, { sha: 'abc', id: 1 });
  // PR #4 has moved on since its checks started (their report is stale).
  if (/\\/pulls\\/4$/.test(String(url))) return json(200, { number: 4, state: 'open', body: '', labels: [], head: { sha: 'newer', ref: 'b' }, base: { ref: 'main' } });
  if (/\\/contents\\/|\\/git\\/ref/.test(String(url))) return json(404, { message: 'Not Found' });
  return json(200, []);
};`;

function runRelay(command, event, eventName = 'schedule', args = [], env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-cli-'));
  writeFileSync(join(dir, 'stub.mjs'), STUB);
  writeFileSync(join(dir, 'event.json'), JSON.stringify(event));
  const out = join(dir, 'out.txt');
  writeFileSync(out, '');
  const r = spawnSync(process.execPath, ['--import', join(dir, 'stub.mjs'), RELAY, command, ...args], {
    encoding: 'utf8', timeout: 60_000,
    env: { PATH: process.env.PATH, GITHUB_REPOSITORY: 'o/r', GITHUB_REPOSITORY_OWNER: 'o', GITHUB_TOKEN: 't', GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH: join(dir, 'event.json'), GITHUB_OUTPUT: out, ...env },
  });
  try { return { ...r, outputs: readFileSync(out, 'utf8') }; } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('the command line « decide » still handles an event from start to end', () => {
  const r = runRelay('decide', { repository: { owner: { login: 'o' } } });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /ReferenceError|is not defined/);
});

// Issue #706: the checks job's own limit is a backstop for its two passes (2 × checksMinutes + 10).
test('decide writes the checks job backstop', () => {
  const r = runRelay('decide', { repository: { owner: { login: 'o' } } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.outputs, /^checksMinutes<<(\S+)\n30\n\1$/m);
  assert.match(r.outputs, /^checksJobMinutes<<(\S+)\n70\n\1$/m);
});

test('report reads an unreadable --flaky as none', () => {
  const r = runRelay('report', { repository: { owner: { login: 'o' } } }, 'workflow_run',
    ['--result', 'success', '--pr', '4', '--sha', 'abc', '--started', '', '--transient', '', '--flaky', 'garbage', '--timed-out', '', '--base', '', '--conflict', '']);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /SyntaxError|Unexpected token/);
});

// A checks run's duration is measured when its report arrives, not once the report got the queue lock (up to 13 min
// later): a run replaced after 1 min must not pass for one stopped at a short time limit (5 min in Paramètres).
test('the checks report measures the run before waiting for the queue lock', () => {
  const src = readFileSync(RELAY, 'utf8');
  const at = src.indexOf('const reportAt = ');
  const call = src.indexOf('withLock(gh.queueLock, () => relay.report(');
  assert.ok(at > 0 && call > at, 'the time is taken before the lock');
  assert.match(src.slice(call, src.indexOf('\n', call)), /now: reportAt/);
});

test('the checks report takes the end of the checks job when GitHub gives it', () => {
  const src = readFileSync(RELAY, 'utf8');
  assert.match(src, /const reportAt = checksEndedAt\(await gh\.runJobs\(process\.env\.GITHUB_RUN_ID\)\.catch\(\(\) => \[\]\)\) \?\? Date\.now\(\);/);
});

test('each relay run ends by printing its GitHub reads, free answers and reserve (issue #491)', () => {
  const r = runRelay('decide', { repository: { owner: { login: 'o' } } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /GitHub usage: \d+ counted reads, \d+ free \(304\), \d+ writes, reserve/);
  assert.match(r.stdout, /\n {2}\d+ GET \/repos\/\{repo\}\//);
});

// A decide, release or report run that waited too long for the queue lock ends on the step the tick re-runs (it
// writes the `ratelimited` output), instead of failing for good with its event lost.
test('a run that waited too long for the queue lock is re-run by the tick, only for the commands that can be', async () => {
  const { retriedLater } = await import('../scripts/relay.mjs');
  const { withLock } = await import('../scripts/lib/lock.mjs');
  let t = 0;
  const store = { acquire: async () => false, ageMs: async () => 10, release: async () => {} };
  const e = await withLock(store, async () => {}, { waitMs: 5000, pollMs: 1000, sleep: async (ms) => { t += ms; }, now: () => t }).catch((x) => x);
  for (const command of ['decide', 'release', 'report']) assert.equal(retriedLater(command, e), true, command);
  assert.equal(retriedLater('prod-report', e), false);
  assert.equal(retriedLater('decide', new Error('a bug')), false);
});

// On a public project anyone can comment: a stranger's comment takes neither the queue lock nor a relay pass.
test('a stranger\'s comment ends at once: no lock, no write, nothing to start', () => {
  const comment = (login) => ({ action: 'created', repository: { owner: { login: 'o' } }, issue: { number: 5, labels: [] }, comment: { id: 1, body: 'hello', user: { login } } });
  const stranger = runRelay('decide', comment('someone'), 'issue_comment');
  assert.equal(stranger.status, 0, stranger.stderr);
  assert.match(stranger.stdout, /GitHub usage: \d+ counted reads, \d+ free \(304\), 0 writes/);
  assert.match(stranger.outputs, /agent<<\S+\nfalse\n/);
  const owner = runRelay('decide', comment('o'), 'issue_comment');
  assert.equal(owner.status, 0, owner.stderr);
  assert.doesNotMatch(owner.stdout, /GitHub usage: \d+ counted reads, \d+ free \(304\), 0 writes/, 'the owner\'s comment still takes the lock');
});

// Issue #726: the checks job says « denied » when GitHub refused the workflow a right: the command line passes it to
// the report as such, like « server », instead of reading it as a plain outage.
test('report passes --transient denied through to the relay', () => {
  const src = readFileSync(RELAY, 'utf8');
  const call = src.slice(src.indexOf('relay.report({'), src.indexOf('}));', src.indexOf('relay.report({')));
  const parse = /transient: ([^\n]*?), *\n/.exec(call)?.[1] || /transient: (.*?), flaky/.exec(call)?.[1];
  assert.ok(parse, 'transient is parsed');
  // The expression is evaluated on the three values the checks job can send.
  const read = (value) => new Function('arg', `return ${parse};`)((name) => (name === 'transient' ? value : ''));
  assert.equal(read('denied'), 'denied');
  assert.equal(read('server'), 'server');
  assert.equal(read('true'), true);
  assert.equal(read(''), false);
  // Issue #740: a pass that gave up waiting for the machine.
  assert.equal(read('machine'), 'machine');
});

// Issue #740: the checks job reserves the dev server unless the project's settings say not to, and its backstop on the
// dev server adds the wait for the machine.
test('decide tells the checks job whether to reserve the machine and its backstop with the wait', () => {
  const r = runRelay('decide', { repository: { owner: { login: 'o' } } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.outputs, /^reserveMachine<<(\S+)\ntrue\n\1$/m);
  assert.match(r.outputs, /^checksWaitJobMinutes<<(\S+)\n1520\n\1$/m);
});

test('the machine is not reserved only when the project unticked it', async () => {
  const { checksOutputs } = await import('../scripts/relay.mjs');
  assert.equal(checksOutputs({ reserveMachine: false }).reserveMachine, 'false');
  assert.equal(checksOutputs({ reserveMachine: true }).reserveMachine, 'true');
  assert.equal(checksOutputs({}).reserveMachine, 'true');
  assert.deepEqual(checksOutputs({ checksMinutes: 30 }), { checksMinutes: '30', checksJobMinutes: '70', checksWaitJobMinutes: '1520', reserveMachine: 'true' });
  assert.equal(checksOutputs({ checksMinutes: 180 }).checksWaitJobMinutes, '1810');
});

// Issue #959: the factory's own passes look after the regular wake-up; no other project's does, nor a stranger's event.
test('only a pass of the factory itself looks at the regular wake-up, and a failed look stops nothing', () => {
  const tick = { inputs: { payload: '{"tick":true}' }, repository: { owner: { login: 'phoibe' } } };
  const factory = { GITHUB_REPOSITORY: 'phoibe/factory', GITHUB_REPOSITORY_OWNER: 'phoibe' };
  const asked = (r) => { assert.equal(r.status, 0, r.stderr); return /ASKED GET wake\.yml/.test(r.stdout); };
  assert.equal(asked(runRelay('decide', tick, 'workflow_dispatch', [], factory)), true);
  assert.equal(asked(runRelay('decide', tick, 'workflow_dispatch', [], { ...factory, WAKE_DOWN: '1' })), true);
  assert.equal(asked(runRelay('decide', tick, 'workflow_dispatch')), false);
  const stranger = { action: 'created', issue: { number: 5, labels: [], user: { login: 'phoibe' }, author_association: 'OWNER' }, comment: { id: 1, body: 'hello', user: { login: 'someone' }, author_association: 'NONE' }, sender: { login: 'someone' }, repository: { owner: { login: 'phoibe' } } };
  assert.equal(asked(runRelay('decide', stranger, 'issue_comment', [], factory)), false);
});
