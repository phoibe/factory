// #740: a checks pass reserves the dev server once, keeps it until the job ends, one pass at a time for all projects.
import { stopKeeper } from './own-process.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextInLine, suiteKey, inheritedRank, newerRun, withOrder, passKey } from '../agent/scripts/machine-turn.mjs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const SCRIPT = fileURLToPath(new URL('../agent/scripts/machine-turn.mjs', import.meta.url));
const HAS_FLOCK = !spawnSync('flock', ['--version'], { stdio: 'ignore' }).error;
// Tests that need flock(1) skip when it is missing, except on Linux where its absence fails them.
const NEEDS_FLOCK = { skip: !HAS_FLOCK && process.platform !== 'linux' ? 'flock(1) missing' : false };

const children = new Set();
after(() => {
  for (const c of children) { try { c.kill('SIGKILL'); } catch { /* gone */ } }
  for (const pid of holders) stopKeeper(pid);
});
const holders = new Set();

async function until(fn, limit = 30_000) {
  const end = Date.now() + limit;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('state not reached in time');
    await new Promise((r) => setTimeout(r, 25));
  }
}

function owner() {
  const c = spawn('sleep', ['600'], { stdio: 'ignore' });
  children.add(c);
  return c;
}

// A machine of its own for each test: a temp lock, a dummy job process.
function machine() {
  assert.ok(HAS_FLOCK, 'flock(1) is required on Linux');
  const dir = mkdtempSync(join(tmpdir(), 'machine-turn-'));
  const job = owner();
  const env = {
    ...process.env,
    FACTORY_MACHINE_LOCK: join(dir, 'machine.lock'),
    FACTORY_MACHINE_POLL_MS: '50',
    FACTORY_MACHINE_OWNER_PID: String(job.pid),
    RUNNER_ENVIRONMENT: 'self-hosted',
    FACTORY_MACHINE_ORDER_URL: 'http://127.0.0.1:9/turn-order.json', // never GitHub itself from the tests (#834)
  };
  delete env.FACTORY_MACHINE_RESERVED;
  delete env.FACTORY_MACHINE_HOLDER;
  let n = 0;
  const m = {
    dir, env, job, lock: env.FACTORY_MACHINE_LOCK,
    // Starts a command; `done` resolves with its exit code, its printed text and its GitHub files.
    start(args, extra = {}) {
      n += 1;
      const output = join(dir, `output-${n}`);
      const envFile = join(dir, `env-${n}`);
      writeFileSync(output, '');
      writeFileSync(envFile, '');
      const child = spawn(process.execPath, [SCRIPT, ...args], { env: { ...env, GITHUB_OUTPUT: output, GITHUB_ENV: envFile, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
      children.add(child);
      let text = '';
      child.stdout.on('data', (d) => { text += d; });
      child.stderr.on('data', (d) => { text += d; });
      const done = new Promise((resolve) => child.on('close', (code) => {
        const out = readFileSync(output, 'utf8');
        const envText = readFileSync(envFile, 'utf8');
        const holder = /FACTORY_MACHINE_HOLDER=(\d+)/.exec(envText)?.[1];
        if (holder) holders.add(Number(holder));
        resolve({ code, text, output: out, env: envText, holder });
      }));
      return { child, done, text: () => text };
    },
    reserve(label, kind = 'pr', extra = {}) { return m.start(['reserve', '--kind', kind, '--label', label], extra); },
    async release(r) {
      const res = await m.start(['release'], { FACTORY_MACHINE_HOLDER: r.holder || '' }).done;
      assert.equal(res.code, 0);
    },
    status() {
      const r = spawnSync(process.execPath, [SCRIPT, 'status'], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    },
    free() { return spawnSync('flock', ['-n', m.lock, 'true']).status === 0; },
  };
  return m;
}

const at = (iso) => new Date(iso);


// Issue #792: one pass at a time, in arrival order, whatever its kind and the hour: no PR priority, no night.
test('the line is served in arrival order whatever the kind', () => {
  const tickets = [{ id: 'b1', kind: 'branch', at: 1 }, { id: 'p2', kind: 'pr', at: 2 }, { id: 'd3', kind: 'deploy', at: 3 }];
  assert.equal(nextInLine(tickets), 'b1');
  assert.equal(nextInLine([...tickets].reverse()), 'b1', 'order comes from arrival, not from the list');
  assert.equal(nextInLine(tickets.slice(1)), 'p2');
  assert.equal(nextInLine([{ id: 'p2', kind: 'pr', at: 2 }, { id: 'd1', kind: 'deploy', at: 1 }]), 'd1');
  assert.equal(nextInLine([]), null);
});

test('the inherited rank wins over the arrival; a superseded ticket never counts', () => {
  const t = [{ id: 'p2', kind: 'pr', at: 2 }, { id: 'b3', kind: 'branch', at: 3, rank: 1 }];
  assert.equal(nextInLine(t), 'b3');
  assert.equal(nextInLine([{ id: 'b1', kind: 'branch', at: 1, superseded: true }, { id: 'b2', kind: 'branch', at: 2 }]), 'b2');
  assert.equal(nextInLine([{ id: 'b1', kind: 'branch', at: 1, superseded: true }]), null);
  // Two runs of the same suite with the same rank: the newer one tests first (the older one is on its way out).
  assert.equal(nextInLine([{ id: 'old', kind: 'branch', key: 'k', at: 1 }, { id: 'new', kind: 'branch', key: 'k', at: 5, rank: 1 }]), 'new');
  // Same place, mixed keys: one answer whatever the order of the list.
  const tie = [
    { id: 'a', kind: 'branch', key: 'k', at: 1 },
    { id: 'b', kind: 'branch', key: 'k', at: 5, rank: 1 },
    { id: 'c', kind: 'branch', at: 1 },
  ];
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const o of orders) assert.equal(nextInLine(o.map((i) => tie[i])), 'b', o.join(''));
  assert.equal(inheritedRank([], 'k', 9), 9);
  assert.equal(inheritedRank([{ key: 'k', at: 4 }, { key: 'k', at: 6, rank: 2 }, { key: 'x', at: 1 }], 'k', 9), 2);
  assert.equal(inheritedRank([{ key: 'k', at: 12 }], 'k', 9), 9);
});

test('a suite is known by its repository, workflow file, job and branch', () => {
  const env = { GITHUB_WORKFLOW_REF: 'o/r/.github/workflows/tests.yml@refs/heads/main', GITHUB_JOB: 'test', GITHUB_RUN_ID: '1' };
  const k = suiteKey(env);
  assert.match(k, /^[0-9a-f]{16}$/);
  assert.equal(suiteKey({ ...env, GITHUB_RUN_ID: '2', GITHUB_RUN_NUMBER: '7' }), k, 'another run of the same suite');
  assert.notEqual(suiteKey({ ...env, GITHUB_WORKFLOW_REF: 'o/r/.github/workflows/e2e.yml@refs/heads/main' }), k, 'file');
  assert.notEqual(suiteKey({ ...env, GITHUB_JOB: 'lint' }), k, 'job');
  assert.notEqual(suiteKey({ ...env, GITHUB_WORKFLOW_REF: 'o/r/.github/workflows/tests.yml@refs/heads/preprod' }), k, 'branch');
  assert.notEqual(suiteKey({ ...env, GITHUB_WORKFLOW_REF: 'o/other/.github/workflows/tests.yml@refs/heads/main' }), k, 'repository');
  assert.equal(suiteKey({ GITHUB_JOB: 'test' }), null);
});


test('a newer run is one of the same suite, same repository, later and not finished', () => {
  const own = { GITHUB_REPOSITORY: 'o/r', GITHUB_WORKFLOW_REF: 'o/r/.github/workflows/tests.yml@refs/heads/main', GITHUB_REF_NAME: 'main', GITHUB_RUN_NUMBER: '10' };
  const run = { id: 11, path: '.github/workflows/tests.yml', head_branch: 'main', run_number: 11, status: 'queued', repository: { full_name: 'o/r' } };
  assert.equal(newerRun(own, run), true);
  assert.equal(newerRun(own, { ...run, path: '.github/workflows/other.yml' }), false, 'another path');
  assert.equal(newerRun(own, { ...run, head_branch: 'preprod' }), false, 'another branch');
  assert.equal(newerRun(own, { ...run, run_number: 9 }), false, 'a lower run number');
  assert.equal(newerRun(own, { ...run, run_number: 10 }), false, 'the same run number');
  assert.equal(newerRun(own, { ...run, status: 'completed' }), false, 'completed');
  assert.equal(newerRun(own, { ...run, repository: { full_name: 'x/r' } }), false, 'another repository');
  assert.equal(newerRun(own, null), false);
});

test('reserve takes a free machine and keeps it after the command has ended', NEEDS_FLOCK, async () => {
  const m = machine();
  const r = await m.reserve('PR 1 of app').done;
  assert.equal(r.code, 0);
  assert.equal(m.status().holder?.kind, 'pr');
  assert.equal(m.free(), false);
  assert.match(r.output, /^reserved=true$/m);
  assert.match(r.output, /^started=\d+$/m);
  assert.match(r.env, /^FACTORY_MACHINE_RESERVED=1$/m);
  assert.ok(r.holder);
  await m.release(r);
});

test('the state folders are open to every account, even when an earlier run stopped half-way', NEEDS_FLOCK, async () => {
  const m = machine();
  // An earlier run created the state folder and the queue at the account's default mode, then died.
  mkdirSync(join(`${m.lock}.d`, 'queue'), { recursive: true, mode: 0o755 });
  chmodSync(`${m.lock}.d`, 0o755);
  chmodSync(join(`${m.lock}.d`, 'queue'), 0o755);
  const r = await m.reserve('PR 1').done;
  assert.equal(r.code, 0);
  assert.match(r.output, /^reserved=true$/m);
  for (const dir of ['', 'queue', 'holder']) {
    assert.equal(statSync(join(`${m.lock}.d`, dir)).mode & 0o7777, 0o1777, dir || '.d');
  }
  await m.release(r);
});

test('release frees the machine', NEEDS_FLOCK, async () => {
  const m = machine();
  const r = await m.reserve('PR 1').done;
  assert.equal(m.free(), false);
  await m.release(r);
  await until(() => m.free());
  assert.equal(m.status().holder, null);
});

test('two PRs: the second waits, then takes the machine when the first releases', NEEDS_FLOCK, async () => {
  const m = machine();
  const first = await m.reserve('first').done;
  const second = m.reserve('second');
  let ended = false;
  second.done.then(() => { ended = true; });
  await until(() => m.status().queue.length === 1);
  assert.equal(ended, false);
  await m.release(first);
  const r = await second.done;
  assert.equal(r.code, 0);
  assert.match(r.output, /^reserved=true$/m);
  assert.equal(m.status().holder.label, 'second');
  await m.release(r);
});

test('three waiters are served in arrival order', NEEDS_FLOCK, async () => {
  const m = machine();
  const first = await m.reserve('first').done;
  const waiting = [];
  for (const label of ['A', 'B', 'C']) {
    waiting.push(m.reserve(label));
    await until(() => m.status().queue.length === waiting.length);
  }
  let last = first;
  const order = [];
  for (const w of waiting) {
    await m.release(last);
    last = await w.done;
    assert.equal(last.code, 0);
    order.push(m.status().holder.label);
  }
  assert.deepEqual(order, ['A', 'B', 'C']);
  await m.release(last);
});

// A ticket is rewritten in place when a suite steps aside; another process's clean-up may then remove the new file.
test('a waiter whose ticket file disappears puts it back and keeps its turn', NEEDS_FLOCK, async () => {
  const m = machine();
  const first = await m.reserve('first').done;
  const waiting = m.reserve('waiting');
  const [t] = await until(() => { const q = m.status().queue; return q.length === 1 && q; });
  rmSync(join(`${m.lock}.d`, 'queue', `${t.id}.json`));
  await until(() => m.status().queue.some((q) => q.id === t.id));
  await m.release(first);
  const r = await waiting.done;
  assert.equal(r.code, 0);
  assert.match(r.output, /^reserved=true$/m);
  await m.release(r);
});


test('a waiter that dies leaves the queue', NEEDS_FLOCK, async () => {
  const m = machine();
  const first = await m.reserve('first').done;
  const dying = m.reserve('dying');
  await until(() => m.status().queue.length === 1);
  dying.child.kill('SIGKILL');
  await dying.done;
  await until(() => m.status().queue.length === 0);
  const next = m.reserve('next');
  await until(() => m.status().queue.length === 1);
  await m.release(first);
  const r = await next.done;
  assert.equal(r.code, 0);
  assert.equal(m.status().holder.label, 'next');
  await m.release(r);
});

test('the machine is given back when the job\'s process disappears', NEEDS_FLOCK, async () => {
  const m = machine();
  const r = await m.reserve('PR 1').done;
  assert.equal(r.code, 0);
  assert.equal(m.free(), false);
  m.job.kill('SIGKILL');
  await until(() => m.free());
  await until(() => m.status().holder === null);
});

test('a PR waits as long as it takes: no limit, no give-up, its turn comes', NEEDS_FLOCK, async () => {
  const m = machine();
  const first = await m.reserve('first').done;
  const waiting = m.reserve('late', 'pr', { FACTORY_MACHINE_MAX_WAIT_MS: '100', FACTORY_MACHINE_WAITED_MS: '99999999' });
  await until(() => m.status().queue.length === 1);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(m.status().queue.length, 1, 'still waiting in line');
  await m.release(first);
  const r = await waiting.done;
  assert.equal(r.code, 0);
  assert.match(r.output, /^reserved=true$/m);
  assert.doesNotMatch(r.output, /gaveup=/);
  await m.release(r);
});
test('nothing is reserved on GitHub\'s machines, nor twice in the same pass', NEEDS_FLOCK, async () => {
  const m = machine();
  const hosted = await m.reserve('hosted', 'pr', { RUNNER_ENVIRONMENT: 'github-hosted' }).done;
  assert.equal(hosted.code, 0);
  assert.doesNotMatch(hosted.output, /reserved=/);
  assert.equal(existsSync(m.lock), false);
  assert.equal(existsSync(`${m.lock}.d`), false);
  const first = await m.reserve('first').done;
  const before = m.status().holder;
  const again = await m.reserve('again', 'pr', { FACTORY_MACHINE_RESERVED: '1' }).done;
  assert.equal(again.code, 0);
  assert.doesNotMatch(again.output, /reserved=/);
  assert.deepEqual(m.status().holder, before);
  assert.deepEqual(m.status().queue, []);
  await m.release(first);
});

test('without flock or a writable folder the checks go on unreserved', NEEDS_FLOCK, async () => {
  const m = machine();
  const empty = mkdtempSync(join(tmpdir(), 'machine-turn-path-'));
  const noFlock = await m.reserve('x', 'pr', { PATH: empty }).done;
  assert.equal(noFlock.code, 0);
  assert.doesNotMatch(noFlock.output, /reserved=|gaveup=/);
  assert.doesNotMatch(noFlock.env, /FACTORY_MACHINE_RESERVED/);
  // A folder this account cannot write to (root writes anywhere: a path under a plain file fails for everyone).
  const locked = join(m.dir, 'locked');
  mkdirSync(locked);
  chmodSync(locked, 0o500);
  const plain = join(m.dir, 'plain');
  writeFileSync(plain, '');
  const root = process.getuid?.() === 0;
  const locks = [join(plain, 'machine.lock'), ...(root ? [] : [join(locked, 'sub', 'machine.lock'), join(locked, 'machine.lock')])];
  for (const lock of locks) {
    const r = await m.reserve('x', 'pr', { FACTORY_MACHINE_LOCK: lock }).done;
    assert.equal(r.code, 0, lock);
    assert.doesNotMatch(r.output, /reserved=|gaveup=/, lock);
    assert.doesNotMatch(r.env, /FACTORY_MACHINE_RESERVED/, lock);
  }
});

// #740: the checks job reads the pass's start from this step whenever it ran; a pass that goes on unreserved has one too.
test('a pass that goes on without reserving still gets its start time', NEEDS_FLOCK, async () => {
  const m = machine();
  const plain = join(m.dir, 'plain');
  writeFileSync(plain, '');
  const empty = mkdtempSync(join(tmpdir(), 'machine-turn-path-'));
  const cases = {
    'GitHub machine': { RUNNER_ENVIRONMENT: 'github-hosted' },
    'already reserved': { FACTORY_MACHINE_RESERVED: '1' },
    'no flock': { PATH: empty },
    'folder not writable': { FACTORY_MACHINE_LOCK: join(plain, 'machine.lock') },
  };
  for (const [what, extra] of Object.entries(cases)) {
    const r = await m.reserve('x', 'pr', extra).done;
    assert.equal(r.code, 0, what);
    assert.match(r.output, /^started=\d+$/m, what);
    assert.doesNotMatch(r.output, /reserved=|gaveup=/, what);
  }
});

test('the label is never printed', NEEDS_FLOCK, async () => {
  const m = machine();
  const secret = 'Private Project Name 4242';
  const first = await m.reserve(secret).done;
  assert.equal(first.code, 0);
  const waiting = m.reserve(`${secret} bis`);
  await until(() => m.status().queue.length === 1);
  await m.release(first);
  const second = await waiting.done;
  assert.equal(second.code, 0);
  for (const r of [first, second]) assert.ok(!r.text.includes('Private Project'), 'label printed');
  await m.release(second);
});

// Several unix accounts run runners: an account with a strict umask must not create the machine's files unreadable by
// the others (they would then run unreserved, or take its live ticket for a dead one).
test('the machine files stay readable by every account, whatever the umask', NEEDS_FLOCK, async () => {
  const m = machine();
  const old = process.umask(0o077);
  let r;
  try { r = m.reserve('PR #1 de a'); } finally { process.umask(old); }
  const done = await r.done;
  assert.equal(done.code, 0);
  const mode = (f) => statSync(f).mode & 0o777;
  assert.equal(mode(m.lock) & 0o444, 0o444, 'the lock file');
  const held = readdirSync(join(`${m.lock}.d`, 'holder')).filter((f) => !f.startsWith('.'));
  assert.ok(held.length > 0, 'a holder file');
  for (const f of held) assert.equal(mode(join(`${m.lock}.d`, 'holder', f)) & 0o444, 0o444, 'the holder file');
  await m.release(done);
});

// ---- Issue #834: the order chosen in the panel (turn-order.json on the factory's runners branch) ----------------------
test('a pass the owner put first in the pile goes before the arrival order; the others follow in arrival order', () => {
  const tickets = [
    { id: 'a', kind: 'pr', at: 1, pass: 'pa' },
    { id: 'b', kind: 'branch', at: 2, pass: 'pb' },
    { id: 'c', kind: 'pr', at: 3, pass: 'pc' },
    { id: 'd', kind: 'pr', at: 4, pass: 'pd' },
  ];
  const ordered = withOrder(tickets, ['pc', 'pa', 'gone']);
  assert.equal(nextInLine(ordered), 'c');
  assert.equal(nextInLine(ordered.filter((t) => t.id !== 'c')), 'a');
  assert.equal(nextInLine(ordered.filter((t) => !['c', 'a'].includes(t.id))), 'b', 'a pass not in the order keeps its arrival place');
  assert.equal(nextInLine(withOrder(tickets, null)), 'a', 'no order: arrival order');
  assert.equal(nextInLine(withOrder(tickets, 'junk')), 'a');
});

test('a pass is known by a hash of its repository, run and attempt, never by a name', () => {
  const env = { GITHUB_REPOSITORY: 'Owner/Some-Repo', GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '2' };
  const key = passKey(env);
  assert.match(key, /^[0-9a-f]{24}$/);
  assert.equal(key, createHash('sha256').update('owner/some-repo|42|2').digest('hex').slice(0, 24));
  assert.equal(passKey({ ...env, GITHUB_RUN_ATTEMPT: undefined }), createHash('sha256').update('owner/some-repo|42|1').digest('hex').slice(0, 24));
  assert.notEqual(passKey({ ...env, GITHUB_RUN_ATTEMPT: '3' }), key, 'a re-run is a new pass');
  assert.equal(passKey({}), null);
});

// A local server stands for GitHub: it answers the order file, or fails.
async function orderServer() {
  const s = { order: [], fail: false, auth: [] };
  const server = createServer((req, res) => {
    s.auth.push(req.headers.authorization || null);
    if (s.fail) { res.writeHead(500); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ order: s.order }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  s.url = `http://127.0.0.1:${server.address().port}/turn-order.json`;
  s.close = () => server.close();
  return s;
}
const pass = (n) => ({ GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: String(n), GITHUB_RUN_ATTEMPT: '1' });

test('the waiting passes are served in the order chosen in the panel, the newcomers after them', NEEDS_FLOCK, async () => {
  const s = await orderServer();
  try {
    const m = machine();
    Object.assign(m.env, { FACTORY_MACHINE_ORDER_URL: s.url, FACTORY_MACHINE_ORDER_MS: '50' });
    const first = await m.reserve('first', 'pr', pass(1)).done;
    const waiting = [];
    for (const [label, n] of [['A', 2], ['B', 3], ['C', 4]]) {
      waiting.push(m.reserve(label, 'pr', pass(n)));
      await until(() => m.status().queue.length === waiting.length);
    }
    s.order = [passKey(pass(4)), passKey(pass(2))];
    await until(() => m.status().queue.map((q) => q.label).join() === 'C,A,B');
    let last = first;
    const served = [];
    for (let i = 0; i < 3; i += 1) {
      await m.release(last);
      const holder = await until(() => { const h = m.status().holder; return h && h.label !== served.at(-1) && h.label !== 'first' && h; });
      served.push(holder.label);
      last = await waiting[['A', 'B', 'C'].indexOf(holder.label)].done;
    }
    assert.deepEqual(served, ['C', 'A', 'B']);
    assert.ok(s.auth.every((a) => a === null), 'the job token is never sent anywhere but to GitHub');
    await m.release(last);
  } finally { s.close(); }
});

test('an order that cannot be read leaves the line in arrival order', NEEDS_FLOCK, async () => {
  const s = await orderServer();
  try {
    s.fail = true;
    const m = machine();
    Object.assign(m.env, { FACTORY_MACHINE_ORDER_URL: s.url, FACTORY_MACHINE_ORDER_MS: '50' });
    const first = await m.reserve('first', 'pr', pass(1)).done;
    const a = m.reserve('A', 'pr', { ...pass(2), GITHUB_TOKEN: 'secret-token' });
    await until(() => m.status().queue.length === 1);
    const b = m.reserve('B', 'pr', pass(3));
    await until(() => m.status().queue.length === 2 && s.auth.length > 0);
    assert.equal(m.status().queue.map((q) => q.label).join(), 'A,B');
    assert.ok(!s.auth.includes('Bearer secret-token'), 'the token only goes to api.github.com');
    await m.release(first);
    const ra = await a.done;
    assert.equal(m.status().holder.label, 'A');
    await m.release(ra);
    await m.release(await b.done);
  } finally { s.close(); }
});

// Issue #931: on the dev server each pass writes its temporary files in a folder of its own, under the runner's temp
// folder (on the disk of the runners, not in /tmp), removed when the pass gives the machine back.
const passTmp = (envText) => ({ tmpdir: /^TMPDIR=(.+)$/m.exec(envText)?.[1], own: /^FACTORY_PASS_TMP=(.+)$/m.exec(envText)?.[1] });

test('a pass on the dev server gets a temporary folder of its own, removed at release', NEEDS_FLOCK, async () => {
  const m = machine();
  const runnerTemp = mkdtempSync(join(tmpdir(), 'machine-turn-rt-'));
  const r = await m.reserve('PR 1', 'pr', { RUNNER_TEMP: runnerTemp }).done;
  assert.equal(r.code, 0);
  const { tmpdir: dir, own } = passTmp(r.env);
  assert.ok(dir, r.env);
  assert.equal(own, dir);
  assert.equal(join(dir, '..'), runnerTemp);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  writeFileSync(join(dir, 'left-by-a-test'), 'x');
  const res = await m.start(['release'], { FACTORY_MACHINE_HOLDER: r.holder || '', FACTORY_PASS_TMP: own, RUNNER_TEMP: runnerTemp }).done;
  assert.equal(res.code, 0);
  assert.equal(existsSync(dir), false);
  assert.ok(existsSync(runnerTemp));
});

test('a pass that goes on unreserved still gets its folder; GitHub\'s machines and a second reserve get none', NEEDS_FLOCK, async () => {
  const m = machine();
  const runnerTemp = mkdtempSync(join(tmpdir(), 'machine-turn-rt-'));
  const empty = mkdtempSync(join(tmpdir(), 'machine-turn-path-'));
  const noFlock = await m.reserve('x', 'pr', { PATH: empty, RUNNER_TEMP: runnerTemp }).done;
  assert.ok(passTmp(noFlock.env).tmpdir, noFlock.env);
  const hosted = await m.reserve('x', 'pr', { RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_TEMP: runnerTemp }).done;
  assert.equal(passTmp(hosted.env).tmpdir, undefined);
  const again = await m.reserve('x', 'pr', { FACTORY_PASS_TMP: join(runnerTemp, 'earlier'), FACTORY_MACHINE_RESERVED: '1', RUNNER_TEMP: runnerTemp }).done;
  assert.equal(passTmp(again.env).tmpdir, undefined);
  // Without a runner temp folder, nothing is made: the pass keeps the usual temporary folder.
  const none = await m.reserve('x', 'pr', { PATH: empty, RUNNER_TEMP: '' }).done;
  assert.equal(none.code, 0);
  assert.equal(passTmp(none.env).tmpdir, undefined);
});

test('release removes only a real folder right under the runner temp folder, never through a link', NEEDS_FLOCK, async () => {
  const m = machine();
  const runnerTemp = mkdtempSync(join(tmpdir(), 'machine-turn-rt-'));
  const outside = mkdtempSync(join(tmpdir(), 'machine-turn-out-'));
  writeFileSync(join(outside, 'keep'), 'x');
  const link = join(runnerTemp, 'pass-link');
  symlinkSync(outside, link);
  const deep = join(runnerTemp, 'a', 'b');
  mkdirSync(deep, { recursive: true });
  for (const target of [outside, link, deep, `${runnerTemp}/../${basename(outside)}`]) {
    const res = await m.start(['release'], { FACTORY_MACHINE_HOLDER: '', FACTORY_PASS_TMP: target, RUNNER_TEMP: runnerTemp }).done;
    assert.equal(res.code, 0, target);
  }
  assert.ok(existsSync(join(outside, 'keep')));
  assert.ok(existsSync(deep));
  assert.ok(lstatSync(link).isSymbolicLink());
});

test('a project that does not reserve the machine still gets the folder of its pass, with nothing reserved', NEEDS_FLOCK, async () => {
  const m = machine();
  const runnerTemp = mkdtempSync(join(tmpdir(), 'machine-turn-rt-'));
  const r = await m.start(['tmp'], { RUNNER_TEMP: runnerTemp }).done;
  assert.equal(r.code, 0);
  const { tmpdir: dir } = passTmp(r.env);
  assert.equal(join(dir, '..'), runnerTemp);
  assert.doesNotMatch(r.env, /FACTORY_MACHINE_RESERVED/);
  assert.equal(existsSync(m.lock), false);
});
