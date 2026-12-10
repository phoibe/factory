// #783: the suites a project starts itself (branch suites, suites before going live) wait their turn for the dev server
// like the PRs (agent/scripts/machine-turn.mjs). Their names show in the PR summary, in the owner's language.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { suiteKey } from '../agent/scripts/machine-turn.mjs';

const SCRIPT = fileURLToPath(new URL('../agent/scripts/machine-turn.mjs', import.meta.url));
const HAS_FLOCK = !spawnSync('flock', ['--version'], { stdio: 'ignore' }).error;
// Tests that need flock(1) skip when it is missing, except on Linux where its absence fails them.
const NEEDS_FLOCK = { skip: !HAS_FLOCK && process.platform !== 'linux' ? 'flock(1) missing' : false };

const children = new Set();
const holders = new Set();
const servers = new Set();
after(() => {
  for (const c of children) { try { c.kill('SIGKILL'); } catch { /* gone */ } }
  for (const pid of holders) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  for (const s of servers) s.close();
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

// The current hour in Paris, to place the night window around it (or away from it).
const parisHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
const DAY = () => { const h = parisHour(); return `${(h + 3) % 24}-${(h + 5) % 24}`; };
const NIGHT = () => { const h = parisHour(); return `${(h + 23) % 24}-${(h + 2) % 24}`; };

const REPO = 'o/r';
const FILE = '.github/workflows/tests.yml';
const suiteEnv = (run, extra = {}) => ({
  GITHUB_REPOSITORY: REPO,
  GITHUB_WORKFLOW_REF: `${REPO}/${FILE}@refs/heads/main`,
  GITHUB_JOB: 'test',
  GITHUB_REF_NAME: 'main',
  GITHUB_RUN_ID: String(run),
  GITHUB_RUN_NUMBER: String(run),
  GITHUB_TOKEN: 'job-token-secret',
  ...extra,
});

// A fake GitHub: answers the runs it knows, records every call and, on a cancel, stops the run's process as GitHub
// would (`cancel`: 'kill' | 403 | 'ignore').
async function fakeGitHub() {
  const calls = [];
  const runs = new Map();
  const processes = new Map();
  const g = { calls, runs, processes, cancel: 'kill' };
  const server = createServer((req, res) => {
    calls.push({ method: req.method, path: req.url, auth: req.headers.authorization });
    const get = /^\/repos\/o\/r\/actions\/runs\/(\d+)$/.exec(req.url);
    const cancel = /^\/repos\/o\/r\/actions\/runs\/(\d+)\/cancel$/.exec(req.url);
    if (req.method === 'GET' && get && runs.has(Number(get[1]))) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(runs.get(Number(get[1]))));
    }
    if (req.method === 'POST' && cancel && g.onCancel) {
      // Its own way: told the run, it answers (202) when the returned promise settles.
      Promise.resolve(g.onCancel(Number(cancel[1]))).then(() => { res.writeHead(202); res.end('{}'); });
      return undefined;
    }
    if (req.method === 'POST' && cancel) {
      if (g.cancel === 403) { res.writeHead(403); return res.end('{"message":"Resource not accessible by integration"}'); }
      if (g.cancel === 'kill') { try { processes.get(Number(cancel[1]))?.kill('SIGKILL'); } catch { /* gone */ } }
      res.writeHead(202);
      return res.end('{}');
    }
    res.writeHead(404);
    return res.end('{"message":"Not Found"}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.add(server);
  g.url = `http://127.0.0.1:${server.address().port}`;
  g.addRun = (id, fields = {}) => runs.set(id, { id, path: FILE, head_branch: 'main', run_number: id, status: 'queued', repository: { full_name: REPO }, ...fields });
  g.cancels = () => calls.filter((c) => c.method === 'POST');
  return g;
}

// A machine of its own: a temp lock, a dummy job process per command, the fake GitHub on GITHUB_API_URL.
async function machine(night = NIGHT()) {
  assert.ok(HAS_FLOCK, 'flock(1) is required on Linux');
  const dir = mkdtempSync(join(tmpdir(), 'branch-suites-'));
  const gh = await fakeGitHub();
  const env = {
    ...process.env,
    FACTORY_MACHINE_LOCK: join(dir, 'machine.lock'),
    FACTORY_MACHINE_POLL_MS: '50',
    FACTORY_MACHINE_NIGHT: night,
    GITHUB_API_URL: gh.url,
    RUNNER_ENVIRONMENT: 'self-hosted',
  };
  for (const k of ['FACTORY_MACHINE_RESERVED', 'FACTORY_MACHINE_HOLDER', 'FACTORY_MACHINE_MAX_WAIT_MS', 'FACTORY_MACHINE_WAITED_MS', 'GITHUB_EVENT_PATH',
    'GITHUB_WORKFLOW_REF', 'GITHUB_JOB', 'GITHUB_RUN_ID', 'GITHUB_RUN_NUMBER', 'GITHUB_REF_NAME', 'GITHUB_REPOSITORY', 'GITHUB_TOKEN']) delete env[k];
  let n = 0;
  const m = {
    dir, env, gh, lock: env.FACTORY_MACHINE_LOCK,
    // A dummy job process: it ends when told to, with the given exit code.
    job() {
      const c = spawn('sh', ['-c', 'read x; exit "$x"'], { stdio: ['pipe', 'ignore', 'ignore'] });
      children.add(c);
      c.end = (code) => c.stdin.end(`${code}\n`);
      return c;
    },
    start(args, extra = {}) {
      n += 1;
      const output = join(dir, `output-${n}`);
      const envFile = join(dir, `env-${n}`);
      writeFileSync(output, '');
      writeFileSync(envFile, '');
      const job = m.job();
      const child = spawn(process.execPath, [SCRIPT, ...args], {
        cwd: dir, env: { ...env, FACTORY_MACHINE_OWNER_PID: String(job.pid), GITHUB_OUTPUT: output, GITHUB_ENV: envFile, ...extra }, stdio: ['ignore', 'pipe', 'pipe'],
      });
      children.add(child);
      let text = '';
      child.stdout.on('data', (d) => { text += d; });
      child.stderr.on('data', (d) => { text += d; });
      let ended = false;
      const done = new Promise((resolve) => child.on('close', (code, signal) => {
        ended = true;
        const envText = readFileSync(envFile, 'utf8');
        const holder = /FACTORY_MACHINE_HOLDER=(\d+)/.exec(envText)?.[1];
        if (holder) holders.add(Number(holder));
        resolve({ code, signal, text, output: readFileSync(output, 'utf8'), env: envText, holder });
      }));
      return { child, job, done, text: () => text, output: () => readFileSync(output, 'utf8'), ended: () => ended };
    },
    reserve(kind, label, extra = {}, more = []) { return m.start(['reserve', '--kind', kind, '--label', label, ...more], extra); },
    suite(kind, run, extra = {}) {
      const r = m.reserve(kind, `suite ${run}`, suiteEnv(run, extra));
      m.gh.processes.set(run, r.child);
      return r;
    },
    async release(r) {
      const res = await m.start(['release'], { FACTORY_MACHINE_HOLDER: r.holder || '' }).done;
      assert.equal(res.code, 0);
    },
    status() {
      const r = spawnSync(process.execPath, [SCRIPT, 'status'], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    },
    holderLabel() { return m.status().holder?.label; },
    free() { return spawnSync('flock', ['-n', m.lock, 'true']).status === 0; },
  };
  return m;
}

const reserved = (r) => /^reserved=true$/m.test(r.output);
// The variables a step leaves in GITHUB_ENV, as the later steps of the job see them.
const parseEnv = (text) => Object.fromEntries(text.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const within = (promise, ms, what) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what}: not in time`)), ms))]);

test('une suite et une PR arrivent en même temps le jour : la PR d\'abord', NEEDS_FLOCK, async () => {
  const m = await machine(DAY());
  const first = await m.reserve('pr', 'holder').done;
  const suite = m.suite('branch', 10);
  await until(() => m.status().queue.length === 1);
  const pr = m.reserve('pr', 'PR');
  await until(() => m.status().queue.length === 2);
  await m.release(first);
  const r = await pr.done;
  assert.ok(reserved(r));
  assert.equal(m.holderLabel(), 'PR');
  assert.equal(suite.ended(), false, 'the suite still waits');
  await m.release(r);
  const s = await suite.done;
  assert.equal(s.code, 0);
  assert.ok(reserved(s));
  await m.release(s);
});

test('la nuit : ordre d\'arrivée', NEEDS_FLOCK, async () => {
  const m = await machine(NIGHT());
  const first = await m.reserve('pr', 'holder').done;
  const suite = m.suite('branch', 10);
  await until(() => m.status().queue.length === 1);
  const pr = m.reserve('pr', 'PR');
  await until(() => m.status().queue.length === 2);
  await m.release(first);
  const s = await suite.done;
  assert.ok(reserved(s));
  assert.equal(m.holderLabel(), 'suite 10');
  assert.equal(pr.ended(), false, 'the PR waits');
  await m.release(s);
  const r = await pr.done;
  assert.ok(reserved(r));
  await m.release(r);
});

test('une suite qui échoue rend la machine', NEEDS_FLOCK, async () => {
  const m = await machine();
  // (a) The job's process ends in failure: the machine goes to the suite that waits.
  const a = m.suite('branch', 10);
  const r = await a.done;
  assert.ok(reserved(r));
  const waiting = m.suite('deploy', 11);
  await until(() => m.status().queue.length === 1);
  a.job.end(1);
  const w = await waiting.done;
  assert.ok(reserved(w));
  assert.equal(m.holderLabel(), 'suite 11');
  // (b) A test step fails inside the job; the release step (if: always()) runs after it and gives the machine on.
  const next = m.suite('branch', 12);
  await until(() => m.status().queue.length === 1);
  const jobEnv = { ...m.env, ...parseEnv(w.env) };
  const step = spawnSync('sh', ['-c', '[ "$FACTORY_MACHINE_RESERVED" = 1 ] && exit 1; exit 9'], { env: jobEnv });
  assert.equal(step.status, 1, 'a red test step, run with the machine reserved');
  assert.equal(m.free(), false, 'a red step alone keeps the machine until the job ends or releases');
  await m.release(w);
  const n = await next.done;
  assert.ok(reserved(n));
  assert.equal(m.holderLabel(), 'suite 12');
  await m.release(n);
  await until(() => m.free());
});

test('une suite avant mise en ligne passe au rang des PR le jour', NEEDS_FLOCK, async () => {
  const m = await machine(DAY());
  const first = await m.reserve('pr', 'holder').done;
  const branch = m.reserve('branch', 'branch suite');
  await until(() => m.status().queue.length === 1);
  const deploy = m.reserve('deploy', 'deploy suite');
  await until(() => m.status().queue.length === 2);
  const pr = m.reserve('pr', 'PR');
  await until(() => m.status().queue.length === 3);
  await m.release(first);
  const d = await deploy.done;
  assert.ok(reserved(d));
  assert.equal(m.holderLabel(), 'deploy suite');
  assert.equal(branch.ended(), false, 'the branch suite still waits');
  assert.equal(pr.ended(), false);
  await m.release(d);
  const p = await pr.done;
  assert.equal(branch.ended(), false, 'the branch suite still waits');
  await m.release(p);
  const b = await branch.done;
  assert.ok(reserved(b));
  await m.release(b);
});

test('de deux lancements de la même suite qui attendent, seul le plus récent teste, et l\'ancien n\'est jamais vu comme réussi', NEEDS_FLOCK, async () => {
  const m = await machine(NIGHT());
  const first = await m.reserve('pr', 'holder').done;
  const older = m.suite('branch', 10);
  await until(() => m.status().queue.length === 1);
  const pr = m.reserve('pr', 'PR');
  await until(() => m.status().queue.length === 2);
  m.gh.addRun(11);
  const newer = m.suite('branch', 11);
  const o = await older.done;
  assert.notEqual(o.code, 0, 'stopped by GitHub, never a success');
  assert.match(o.output, /^superseded=true$/m);
  assert.doesNotMatch(o.output, /reserved=/);
  const cancels = m.gh.cancels();
  assert.equal(cancels.length, 1);
  assert.equal(cancels[0].path, '/repos/o/r/actions/runs/10/cancel');
  assert.equal(cancels[0].auth, 'Bearer job-token-secret');
  assert.ok(m.gh.calls.some((c) => c.method === 'GET' && c.path === '/repos/o/r/actions/runs/11'));
  assert.ok(!o.text.includes('job-token-secret') && !o.text.includes('suite 10'), 'no token nor label printed');
  await m.release(first);
  const nw = await newer.done;
  assert.ok(reserved(nw));
  assert.equal(m.holderLabel(), 'suite 11', 'the newer run before the PR');
  assert.equal(pr.ended(), false);
  await m.release(nw);
  const p = await pr.done;
  assert.ok(reserved(p));
  await m.release(p);
  assert.equal(m.gh.cancels().length, 1);
});

test('une attente de plus de 6 heures ne fait jamais échouer une suite', NEEDS_FLOCK, async () => {
  const m = await machine();
  const first = await m.reserve('pr', 'holder').done;
  const seven = { FACTORY_MACHINE_WAITED_MS: '25200000' };
  const suite = m.suite('branch', 10, seven);
  await until(() => /Waiting for the machine/.test(suite.text()));
  const pr = await m.reserve('pr', 'PR', seven).done;
  assert.equal(pr.code, 1);
  assert.match(pr.output, /^gaveup=true$/m);
  assert.equal(suite.ended(), false, 'the suite still waits');
  assert.doesNotMatch(suite.output(), /gaveup/);
  await m.release(first);
  const s = await suite.done;
  assert.equal(s.code, 0);
  assert.ok(reserved(s));
  await m.release(s);
});

// A ticket file kept locked by a process of its own, as a live waiter's would be: written and locked under a hidden
// name, then moved in place (never seen unlocked, or a waiter would clean it up as dead).
function forgedTicket(m, data) {
  const file = join(`${m.lock}.d`, 'queue', `${data.id}.json`);
  const tmp = join(`${m.lock}.d`, 'queue', `.${data.id}.json`);
  writeFileSync(tmp, JSON.stringify(data));
  const keeper = spawn('flock', ['-n', tmp, 'sh', '-c', 'mv "$0" "$1" && exec sleep 600', tmp, file], { stdio: 'ignore' });
  children.add(keeper);
  return keeper;
}

test('un autre projet ne peut pas arrêter une suite', NEEDS_FLOCK, async () => {
  const m = await machine();
  const first = await m.reserve('pr', 'holder').done;
  const mine = m.suite('branch', 10);
  await until(() => m.status().queue.length === 1);
  const key = suiteKey(suiteEnv(10));
  // Run 98 is another workflow file of the repository; run 99 is not one of its runs at all.
  m.gh.addRun(98, { path: '.github/workflows/other.yml' });
  const later = Date.now() + 1000;
  const k1 = forgedTicket(m, { id: `${later}-1`, kind: 'branch', label: 'x', at: later, key, run: '98' });
  const k2 = forgedTicket(m, { id: `${later}-2`, kind: 'branch', label: 'x', at: later, key, run: '99' });
  await until(() => m.status().queue.length === 3);
  await until(() => ['98', '99'].every((r) => m.gh.calls.some((c) => c.path === `/repos/o/r/actions/runs/${r}`)));
  assert.deepEqual(m.gh.cancels(), [], 'never cancels itself');
  assert.equal(mine.ended(), false);
  assert.doesNotMatch(mine.output(), /superseded/);
  await m.release(first);
  const r = await mine.done;
  assert.equal(r.code, 0);
  assert.ok(reserved(r));
  assert.deepEqual(m.gh.cancels(), []);
  k1.kill('SIGKILL');
  k2.kill('SIGKILL');
  await m.release(r);
});

test('sans droit d\'annuler, l\'ancienne suite reprend sa place', NEEDS_FLOCK, async () => {
  for (const how of ['refused', 'never stopped']) {
    const m = await machine();
    m.gh.cancel = how === 'refused' ? 403 : 'ignore';
    const grace = { FACTORY_MACHINE_CANCEL_GRACE_MS: '300' };
    const first = await m.reserve('pr', 'holder').done;
    const older = m.suite('branch', 10, grace);
    await until(() => m.status().queue.length === 1);
    m.gh.addRun(11);
    const newer = m.suite('branch', 11, grace);
    await until(() => m.gh.cancels().length === 1);
    if (how === 'never stopped') await until(() => /^superseded=false$/m.test(older.output()));
    await m.release(first);
    const nw = await newer.done;
    assert.ok(reserved(nw), how);
    assert.equal(m.holderLabel(), 'suite 11', how);
    assert.equal(older.ended(), false, `${how}: the older still waits`);
    assert.doesNotMatch(older.output(), /reserved=|gaveup=/, how);
    await m.release(nw);
    const o = await older.done;
    assert.equal(o.code, 0, how);
    assert.ok(reserved(o), `${how}: tests later`);
    assert.equal(m.gh.cancels().length, 1, `${how}: asked once`);
    await m.release(o);
  }
});

test('un reste de fichier en cours d\'écriture ne bloque jamais une suite', NEEDS_FLOCK, async () => {
  const m = await machine();
  m.gh.cancel = 'ignore';
  const grace = { FACTORY_MACHINE_CANCEL_GRACE_MS: '3000' };
  const first = await m.reserve('pr', 'holder').done;
  const older = m.suite('branch', 10, grace);
  await until(() => m.status().queue.length === 1);
  m.gh.addRun(11);
  const newer = m.suite('branch', 11, grace);
  const marked = await until(() => m.status().queue.find((t) => t.superseded));
  // A rewrite of the ticket that broke half-way left its hidden file behind (never over a rewrite under way).
  await until(() => { try { writeFileSync(join(`${m.lock}.d`, 'queue', `.${marked.id}.json`), '{', { flag: 'wx' }); return true; } catch { return false; } });
  await until(() => /^superseded=false$/m.test(older.output()));
  await m.release(first);
  const nw = await newer.done;
  assert.ok(reserved(nw));
  await m.release(nw);
  const o = await within(older.done, 15_000, 'the older suite');
  assert.equal(o.code, 0);
  assert.ok(reserved(o), 'tests later');
  await m.release(o);
});

test('case décochée, projet public : rien n\'attend', NEEDS_FLOCK, async () => {
  const m = await machine();
  const config = join(m.dir, 'config.json');
  writeFileSync(config, JSON.stringify({ reserveMachine: false }));
  const off = await m.start(['reserve', '--kind', 'branch', '--label', 'x', '--config', config], suiteEnv(10)).done;
  assert.equal(off.code, 0);
  assert.doesNotMatch(off.output, /reserved=|gaveup=/);
  assert.equal(existsSync(`${m.lock}.d`), false, 'no ticket');
  // The default config is the project's factory.config.json, in the folder the step runs in.
  writeFileSync(join(m.dir, 'factory.config.json'), JSON.stringify({ reserveMachine: false }));
  const offDefault = await m.reserve('deploy', 'x', suiteEnv(10)).done;
  assert.equal(offDefault.code, 0);
  assert.equal(existsSync(`${m.lock}.d`), false, 'no ticket');
  writeFileSync(join(m.dir, 'factory.config.json'), '{}');
  const event = join(m.dir, 'event.json');
  writeFileSync(event, JSON.stringify({ repository: { private: false } }));
  const pub = await m.reserve('branch', 'x', suiteEnv(10, { GITHUB_EVENT_PATH: event })).done;
  assert.equal(pub.code, 0);
  assert.doesNotMatch(pub.output, /reserved=|gaveup=/);
  assert.equal(existsSync(`${m.lock}.d`), false, 'no ticket');
  // A private project with the box ticked (or no readable file) does wait its turn.
  writeFileSync(event, JSON.stringify({ repository: { private: true } }));
  const priv = await m.reserve('branch', 'x', suiteEnv(10, { GITHUB_EVENT_PATH: event })).done;
  assert.ok(reserved(priv));
  await m.release(priv);
});

test('le gardien de la machine ne garde aucun jeton de la tâche', NEEDS_FLOCK, async () => {
  const m = await machine();
  const tokens = { GH_TOKEN: 'gh-token-secret', ACTIONS_RUNTIME_TOKEN: 'runtime-secret', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'oidc-secret', FACTORY_TOKEN: 'factory-secret' };
  const r = await m.suite('branch', 20, tokens).done;
  assert.ok(reserved(r));
  assert.ok(r.holder, 'a holder pid');
  // The holder lives the whole test step, as the same user: its environment must carry nothing to steal.
  const environ = readFileSync(`/proc/${r.holder}/environ`, 'utf8');
  for (const secret of ['job-token-secret', ...Object.values(tokens)]) assert.ok(!environ.includes(secret), `no ${secret} in the holder's environment`);
  assert.doesNotMatch(environ, /(^|\0)[A-Z_]*TOKEN=/, 'no token variable at all');
  await m.release(r);
});

// Several jobs of one run (matrix legs, or other jobs of the same workflow) each wait their turn: cancelling the run
// stops them all, so a run that already tests is never cancelled; its waiting job tests before the newer run.
async function ownRunTests({ holderJob, waiterJob, released }) {
  const m = await machine(NIGHT());
  const start = (run, job, label) => {
    const r = m.reserve('branch', label, suiteEnv(run, { GITHUB_JOB: job }));
    m.gh.processes.set(run, r.child);
    return r;
  };
  const a = await start(10, holderJob, 'run 10 a').done;
  assert.ok(reserved(a));
  let first;
  if (released) {
    // The job has tested and finished; the run goes on with its other jobs.
    await m.release(a);
    first = await m.reserve('pr', 'holder').done;
  }
  const b = start(10, waiterJob, 'run 10 b');
  await until(() => m.status().queue.length === 1);
  m.gh.addRun(11);
  const newer = start(11, waiterJob, 'run 11');
  await until(() => m.gh.cancels().length > 0 || (m.status().queue.length === 2 && m.status().queue[0].label === 'run 10 b'));
  assert.deepEqual(m.gh.cancels(), [], 'the own run is never cancelled');
  assert.equal(b.ended(), false, 'the job of the run that tests still waits');
  assert.ok(m.gh.calls.some((c) => c.path === '/repos/o/r/actions/runs/11'), 'the newer run was looked at');
  await m.release(released ? first : a);
  const rb = await b.done;
  assert.equal(rb.code, 0);
  assert.ok(reserved(rb), 'tests before the newer run');
  assert.doesNotMatch(rb.output, /superseded=true/);
  assert.equal(newer.ended(), false, 'the newer run waits behind');
  await m.release(rb);
  const rn = await newer.done;
  assert.ok(reserved(rn));
  await m.release(rn);
  assert.deepEqual(m.gh.cancels(), []);
}

test('une suite qui teste n\'est jamais arrêtée par l\'annulation d\'une autre tâche du même lancement (matrice)', NEEDS_FLOCK, async () => {
  await ownRunTests({ holderJob: 'test', waiterJob: 'test' });
});

test('une suite qui teste n\'est jamais arrêtée par l\'annulation d\'une autre tâche du même lancement (deux tâches)', NEEDS_FLOCK, async () => {
  await ownRunTests({ holderJob: 'e2e', waiterJob: 'unit' });
});

test('un lancement dont une tâche a déjà testé n\'est jamais annulé', NEEDS_FLOCK, async () => {
  await ownRunTests({ holderJob: 'e2e', waiterJob: 'unit', released: true });
});

test('deux tâches du même lancement qui attendent ne demandent rien à GitHub l\'une sur l\'autre', NEEDS_FLOCK, async () => {
  const m = await machine(NIGHT());
  const first = await m.reserve('pr', 'holder').done;
  const legA = m.reserve('branch', 'leg a', suiteEnv(10));
  await until(() => m.status().queue.length === 1);
  const legB = m.reserve('branch', 'leg b', suiteEnv(10));
  await until(() => m.status().queue.length === 2);
  m.gh.processes.set(10, legA.child);
  m.gh.addRun(11);
  const newer = m.suite('branch', 11);
  // None of run 10 has tested: it steps aside for the newer run.
  await until(() => m.gh.cancels().length > 0);
  await until(() => legA.ended());
  assert.ok(m.gh.cancels().every((c) => c.path === '/repos/o/r/actions/runs/10/cancel'));
  assert.ok(!m.gh.calls.some((c) => c.path === '/repos/o/r/actions/runs/10'), 'no GitHub call about a job of the own run');
  legB.child.kill('SIGKILL');
  await m.release(first);
  const nw = await newer.done;
  assert.ok(reserved(nw));
  await m.release(nw);
});

// Round 2 of the #783 review: a job of the run asks GitHub to cancel it; meanwhile the machine frees up and another job
// of the same run (another job name, first in line) would take it, and be stopped by the cancel while it tests.
test('une tâche du lancement qu\'on annule ne prend jamais la machine', NEEDS_FLOCK, async () => {
  for (const latency of [1500, 0]) {
    const m = await machine(NIGHT());
    const start = (run, job, label) => m.reserve('branch', label, suiteEnv(run, { GITHUB_JOB: job }));
    const other = start(5, 'lint', 'run 5');
    const held = await other.done;
    assert.ok(reserved(held));
    const e2e = start(10, 'e2e', 'run 10 e2e');
    await until(() => m.status().queue.length === 1);
    const unit = start(10, 'unit', 'run 10 unit');
    await until(() => m.status().queue.length === 2);
    // GitHub stops every job of run 10, after its latency; the machine frees up as the cancel is on its way.
    m.gh.onCancel = async (run) => {
      other.job.end(0);
      await new Promise((r) => setTimeout(r, latency));
      if (run === 10) for (const r of [e2e, unit]) { r.child.kill('SIGKILL'); r.job.kill('SIGKILL'); }
    };
    m.gh.addRun(11);
    const newer = start(11, 'unit', 'run 11 unit');
    const n = await within(newer.done, 30_000, `${latency} ms: the newer run`);
    assert.ok(reserved(n), `${latency} ms: the newer run tests`);
    const [e, u] = await Promise.all([e2e.done, unit.done]);
    assert.doesNotMatch(e.output, /reserved=true/, `${latency} ms: the job of the cancelled run never took the machine`);
    assert.doesNotMatch(u.output, /reserved=true/, `${latency} ms`);
    assert.equal(m.gh.cancels().length, 1, `${latency} ms`);
    await m.release(n);
  }
});
