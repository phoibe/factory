// #740: the three checks of the spec, between the relay workflow and the machine reservation
// (agent/scripts/machine-turn.mjs). Their names show in the PR summary, in the owner's language.
import { stopKeeper } from './own-process.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRelay } from '../scripts/relay.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { readOutage } from '../scripts/lib/outage.mjs';

const SCRIPT = fileURLToPath(new URL('../agent/scripts/machine-turn.mjs', import.meta.url));
const HAS_FLOCK = !spawnSync('flock', ['--version'], { stdio: 'ignore' }).error;
// Tests that need flock(1) skip when it is missing, except on Linux where its absence fails them.
const NEEDS_FLOCK = { skip: !HAS_FLOCK && process.platform !== 'linux' ? 'flock(1) missing' : false };

const yml = readFileSync(new URL('../.github/workflows/relay.yml', import.meta.url), 'utf8');
const job = (name) => {
  const m = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n|(?![\\s\\S]))`, 'm').exec(yml);
  assert.ok(m, `job ${name}`);
  return m[1];
};
// The steps of the checks job, each as its own text, in order.
const steps = () => {
  const checks = job('checks');
  const body = checks.slice(checks.indexOf('\n    steps:\n') + '\n    steps:\n'.length);
  return body.split(/\n(?=      - )/).map((s) => s.replace(/^\s*#.*$/gm, '').trim()).filter(Boolean);
};
const stepById = (id) => {
  const s = steps().find((t) => new RegExp(`^- id: ${id}$`, 'm').test(t));
  assert.ok(s, `step ${id}`);
  return s;
};

const children = new Set();
const holders = new Set();
after(() => {
  for (const c of children) { try { c.kill('SIGKILL'); } catch { /* gone */ } }
  for (const pid of holders) stopKeeper(pid);
});

async function until(fn, limit = 30_000) {
  const end = Date.now() + limit;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('state not reached in time');
    await new Promise((r) => setTimeout(r, 25));
  }
}

// A machine of its own: a temp lock and a dummy job process the holder watches.
function machine() {
  assert.ok(HAS_FLOCK, 'flock(1) is required on Linux');
  const dir = mkdtempSync(join(tmpdir(), 'machine-contract-'));
  const jobProcess = spawn('sleep', ['600'], { stdio: 'ignore' });
  children.add(jobProcess);
  const env = {
    ...process.env,
    FACTORY_MACHINE_LOCK: join(dir, 'machine.lock'),
    FACTORY_MACHINE_POLL_MS: '50',
    FACTORY_MACHINE_OWNER_PID: String(jobProcess.pid),
    RUNNER_ENVIRONMENT: 'self-hosted',
  };
  delete env.FACTORY_MACHINE_RESERVED;
  delete env.FACTORY_MACHINE_HOLDER;
  delete env.FACTORY_MACHINE_MAX_WAIT_MS;
  let n = 0;
  const m = {
    dir, env, lock: env.FACTORY_MACHINE_LOCK,
    // Runs a machine-turn command like a workflow step: its exit code, its GITHUB_OUTPUT and GITHUB_ENV texts.
    run(args, extra = {}) {
      n += 1;
      const output = join(dir, `output-${n}`);
      const envFile = join(dir, `env-${n}`);
      writeFileSync(output, '');
      writeFileSync(envFile, '');
      const child = spawn(process.execPath, [SCRIPT, ...args], { env: { ...env, GITHUB_OUTPUT: output, GITHUB_ENV: envFile, ...extra }, stdio: 'ignore' });
      children.add(child);
      return new Promise((resolve) => child.on('close', (code) => {
        const envText = readFileSync(envFile, 'utf8');
        const holder = /FACTORY_MACHINE_HOLDER=(\d+)/.exec(envText)?.[1];
        if (holder) holders.add(Number(holder));
        resolve({ code, output: readFileSync(output, 'utf8'), env: envText, holder });
      }));
    },
    reserve(extra = {}) { return m.run(['reserve', '--kind', 'pr', '--label', 'PR #1 de app'], extra); },
    status() {
      const r = spawnSync(process.execPath, [SCRIPT, 'status'], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    },
    free() { return spawnSync('flock', ['-n', m.lock, 'true']).status === 0; },
  };
  return m;
}

// The variables a step leaves in GITHUB_ENV, as the later steps of the job see them.
const parseEnv = (text) => Object.fromEntries(text.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

// One pass of the checks: a node process (checks.mjs) that starts a shell (npm run → the project's script). The
// shell exits 0 only when it is told the machine is reserved and the machine lock is indeed held by someone else.
const PASS = `
const { spawnSync } = require('node:child_process');
if (process.env.FACTORY_MACHINE_RESERVED !== '1') process.exit(5);
const r = spawnSync('sh', ['-c', '[ "$FACTORY_MACHINE_RESERVED" = 1 ] || exit 3; if flock -n "$LOCK" true; then exit 4; fi; exit 0'], { stdio: 'ignore' });
process.exit(r.status ?? 6);
`;

test('un passage à plusieurs étapes ne réserve la machine qu\'une fois', NEEDS_FLOCK, async () => {
  // (a) The workflow: one reservation step, before the first pass; the passes never touch the machine.
  const all = steps();
  const reserving = all.filter((s) => /machine-turn\.mjs reserve/.test(s));
  assert.equal(reserving.length, 1, 'one reservation step');
  const runAt = all.findIndex((s) => /^- id: run$/m.test(s));
  assert.ok(runAt > 0 && all.indexOf(reserving[0]) < runAt, 'reserved before the first pass');
  for (const id of ['run', 'retry']) assert.doesNotMatch(stepById(id), /machine-turn/, id);
  const giveBack = all.filter((s) => /machine-turn\.mjs release/.test(s));
  assert.equal(giveBack.length, 1, 'one release step');
  assert.match(giveBack[0], /if: always\(\)/);

  // (b) Live: reserved once, kept across both passes and their child processes.
  const m = machine();
  const r = await m.reserve();
  assert.equal(r.code, 0);
  assert.match(r.output, /^reserved=true$/m);
  const jobEnv = { ...m.env, ...parseEnv(r.env), LOCK: m.lock };
  assert.equal(jobEnv.FACTORY_MACHINE_RESERVED, '1');
  const holder = m.status().holder?.id;
  assert.ok(holder, 'a holder');
  for (const pass of ['first pass', 're-run']) {
    const p = spawnSync(process.execPath, ['-e', PASS], { env: jobEnv, stdio: 'ignore' });
    assert.equal(p.status, 0, `${pass}: reserved and the machine held (exit ${p.status})`);
    assert.equal(m.status().holder?.id, holder, `${pass}: same holder`);
  }
  // A second reservation inside the pass (a project's own script asking again) never queues.
  const again = await m.run(['reserve', '--kind', 'branch', '--label', 'x'], parseEnv(r.env));
  assert.equal(again.code, 0);
  assert.doesNotMatch(again.output, /reserved=|gaveup=/);
  assert.deepEqual(m.status().queue, []);
  assert.equal(m.status().holder?.id, holder);

  const released = await m.run(['release'], { FACTORY_MACHINE_HOLDER: r.holder });
  assert.equal(released.code, 0);
  await until(() => m.free());
});

// A small fake GitHub: issue #1 and its PR #10 waiting for its checks; every write is recorded in `calls`.
function world() {
  const pr = { number: 10, body: 'Closes #1', head: { sha: 'abc', ref: 'claude/issue-1-x' }, base: { ref: 'main' }, labels: [L.checks], state: 'open' };
  const issues = [{ number: 1, labels: [L.feature, L.building] }, { number: 10, labels: pr.labels, pull_request: {} }];
  const calls = [];
  const find = (n) => (n === 10 ? pr : issues.find((i) => i.number === n));
  const labelsOf = (n) => find(n)?.labels || [];
  const gh = {
    calls,
    getIssue: async (n) => { const i = find(n); return i && { state: 'open', ...i, labels: labelsOf(n).map((name) => ({ name })) }; },
    updateIssue: async (n, fields) => { calls.push(['update', n]); Object.assign(find(n), fields); },
    getRepo: async () => ({ default_branch: 'main' }),
    dispatch: async (wf, ref, inputs) => calls.push(['dispatch', wf, ref, inputs]),
    getPr: async (n) => (n === 10 ? pr : undefined),
    listPulls: async () => [pr],
    listClosedPulls: async () => [],
    listIssues: async ({ labels }) => issues.filter((i) => labelsOf(i.number).includes(labels)).map((i) => ({ ...i, labels: labelsOf(i.number).map((name) => ({ name })) })),
    listOpenIssues: async () => issues.map((i) => ({ ...i, state: 'open', labels: labelsOf(i.number).map((name) => ({ name })) })),
    listComments: async () => [],
    listEvents: async () => [],
    comment: async (n, body) => calls.push(['comment', n, body]),
    addLabels: async (n, ls) => { calls.push(['add', n, ...ls]); },
    removeLabel: async (n, l) => { calls.push(['remove', n, l]); },
    merge: async (n) => calls.push(['merge', n]),
    closeIssue: async (n) => calls.push(['close', n]),
  };
  return { gh, pr };
}

test('une attente longue ne rend jamais un contrôle rouge', NEEDS_FLOCK, async () => {
  // (a) The machine is held: the wait never gives up (issue #792), whatever an old limit variable says.
  const m = machine();
  const first = await m.reserve();
  const late = m.reserve({ FACTORY_MACHINE_MAX_WAIT_MS: '200' });
  const outcome = await Promise.race([late.then(() => 'ended'), new Promise((r) => setTimeout(() => r('waiting'), 800))]);
  assert.equal(outcome, 'waiting', 'still in line');
  await m.run(['release'], { FACTORY_MACHINE_HOLDER: first.holder });
  const got = await late;
  assert.equal(got.code, 0);
  assert.match(got.output, /^reserved=true$/m);
  assert.doesNotMatch(got.output, /gaveup=/);
  await m.run(['release'], { FACTORY_MACHINE_HOLDER: got.holder });

  // (b) The workflow tells a turn step killed while waiting as a wait, never as red checks; the wait counts in no
  // pass's limit.
  const checks = job('checks');
  assert.match(checks, /transient: \$\{\{ steps\.turn\.outcome == 'failure' && 'machine' \|\|/);
  const turn = stepById('turn');
  assert.doesNotMatch(turn, /timeout-minutes/);
  assert.doesNotMatch(turn, /continue-on-error/, 'a killed wait must end the step in failure');
  for (const id of ['run', 'retry']) {
    assert.match(stepById(id), /timeout-minutes: \$\{\{ fromJSON\(needs\.decide\.outputs\.checksMinutes \|\| '30'\) \}\}/, id);
  }
  // The outage step that would say « true » runs after a failure before the passes: the wait wins in the output.
  const transient = /transient: \$\{\{ ([^\n]*) \}\}/.exec(checks)[1];
  assert.ok(transient.indexOf("'machine'") < transient.indexOf('steps.outage.outputs.transient'));

  // (c) The relay hears it: no block, no message, no agent, a retry planned.
  const w = world();
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url, init }); return { ok: true, json: async () => ({}) }; };
  const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
  const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', FACTORY_ROUTINE_TOKEN: 'tok' };
  const relay = createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl, log: () => {} });
  await relay.report({ result: 'failure', transient: 'machine', pr: 10, sha: 'abc', now: Date.parse('2026-11-06T10:00:00Z') });
  assert.equal(sent.length, 0, 'no agent');
  assert.deepEqual(w.gh.calls.filter((c) => c[0] === 'comment'), [], 'no comment');
  assert.ok(!w.gh.calls.some((c) => c[0] === 'add' && c.includes(L.blocked)), 'not blocked');
  assert.ok(relay.outputs.retryInMs > 0, 'started again shortly');
  assert.equal(readOutage(w.pr.body), null, 'a wait is no outage: nothing noted');
});

// A GitHub expression of the job outputs, run in JS (same `&&`, `||`, `==` on strings; a missing output is '').
function evaluate(expr, steps) {
  const js = expr.replace(/steps\.(\w+)\.(outcome|outputs\.(\w+))/g, (_, id, what, out) => JSON.stringify(out ? steps[id]?.outputs?.[out] ?? '' : steps[id]?.outcome ?? ''));
  return new Function(`return (${js.replace(/==/g, '===').replace(/!===/g, '!==')});`)();
}

// A pass waiting for the machine, cancelled by a newer run on the same commit after an hour or more: it never started,
// so the report must not take it for a hung test.
test('une attente annulée ne passe jamais pour un contrôle bloqué', async () => {
  const expr = /\n      started: \$\{\{ ([^\n]*) \}\}/.exec(job('checks'))?.[1];
  assert.ok(expr, 'a started output');
  const head = { outcome: 'success', outputs: { started: '1000' } };
  assert.equal(evaluate(expr, { head, turn: { outcome: 'cancelled', outputs: {} } }), '', 'cancelled while waiting: no start');
  assert.equal(evaluate(expr, { head, turn: { outcome: 'failure', outputs: {} } }), '', 'killed while waiting: no start');
  assert.equal(evaluate(expr, { head, turn: { outcome: 'success', outputs: { reserved: 'true', started: '5000' } } }), '5000', 'reserved: its start');
  assert.equal(evaluate(expr, { head, turn: { outcome: 'success', outputs: { started: '5000' } } }), '5000', 'went on unreserved: its start');
  assert.equal(evaluate(expr, { head, turn: { outcome: 'skipped', outputs: {} } }), '1000', 'GitHub machine or box unticked: the head step');

  const w = world();
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url, init }); return { ok: true, json: async () => ({}) }; };
  const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 } };
  const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', FACTORY_ROUTINE_TOKEN: 'tok' };
  const relay = createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl, log: () => {} });
  await relay.report({ result: 'cancelled', pr: 10, sha: 'abc', started: Number(evaluate(expr, { head, turn: { outcome: 'cancelled', outputs: {} } })) || null, now: 1000 * 1000 + 7 * 3_600_000 });
  assert.equal(sent.length, 0, 'no agent');
  assert.deepEqual(w.gh.calls.filter((c) => c[0] === 'comment'), [], 'no comment');
  assert.deepEqual(w.gh.calls.filter((c) => c[0] === 'add' || c[0] === 'remove'), [], 'no label moved');
});

// A turn step that failed without saying it gave up (killed, crashed) still never ran a pass: a wait, like the tick's
// reading of a lost report (neverGotMachine), never red checks for the fix agent.
test('un tour de machine qui échoue est toujours une attente, jamais un rouge', () => {
  const expr = /transient: \$\{\{ ([^\n]*) \}\}/.exec(job('checks'))?.[1];
  assert.ok(expr, 'a transient output');
  assert.equal(evaluate(expr, { turn: { outcome: 'failure', outputs: {} }, outage: { outputs: { transient: 'true' } } }), 'machine', 'killed while waiting');
  assert.equal(evaluate(expr, { turn: { outcome: 'success', outputs: {} }, run: { outputs: { transient: 'true' } } }), 'true', 'a pass that ran keeps its outage');
  assert.equal(evaluate(expr, { turn: { outcome: 'skipped', outputs: {} }, outage: { outputs: { transient: 'true' } } }), 'true', 'no turn: as before');
  assert.equal(evaluate(expr, { turn: { outcome: 'success', outputs: {} }, run: { outputs: {} } }), '', 'a red pass stays red');
});

// The report hears when the job began, before its wait for the machine, so that the wait is never outage time.
test("l'attente de la machine n'est jamais comptée comme une panne", () => {
  const queued = /\n      queued: \$\{\{ ([^\n]*) \}\}/.exec(job('checks'))?.[1];
  assert.ok(queued, 'a queued output');
  assert.equal(evaluate(queued, { head: { outputs: { started: '1000' } } }), '1000', 'the head step, before the turn');
  const report = job('report');
  assert.match(report, /--queued "\$QUEUED"/);
  assert.match(report, /QUEUED: \$\{\{ needs\.checks\.outputs\.queued \}\}/);
});

test('un projet sur les machines GitHub ne réserve rien', NEEDS_FLOCK, async () => {
  // (a) The step only runs on the dev server, and only when the project's box is ticked.
  const cond = /^\s*if: ([^\n]+)$/m.exec(stepById('turn'))?.[1] || '';
  assert.match(cond, /runner\.environment == 'self-hosted'/);
  assert.match(cond, /needs\.decide\.outputs\.reserveMachine != 'false'/);
  assert.doesNotMatch(cond, /\|\|/, 'both are required');

  // (b) Even run there, the reservation touches nothing.
  const m = machine();
  const r = await m.reserve({ RUNNER_ENVIRONMENT: 'github-hosted' });
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.output, /reserved=|gaveup=/);
  assert.equal(r.env, '');
  assert.equal(existsSync(m.lock), false);
  assert.equal(existsSync(`${m.lock}.d`), false);
});
