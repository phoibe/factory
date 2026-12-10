// Scope check of issue #783 (branch suites wait their turn): what the change could break outside the files it touches.
// Each test runs the real code of a neighbour of the change: the relay's PR checks job (`reserve --kind pr`), a
// project still holding the copy of machine-turn.mjs from before #783, the panel's rules file, the agent's thread, and
// the relay's GitHub client and tick (the reads the new alignment check adds to each guard pass).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from '../scripts/lib/config.mjs';
import { mergeConfig } from '../panel/lib.mjs';
import { filterThread } from '../agent/scripts/thread.mjs';
import { github } from '../scripts/lib/github.mjs';
import { suitesPart, alignBody } from '../scripts/relay/suites.mjs';
import { DECIDED_MARKER } from '../scripts/lib/machine-suites.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'agent/scripts/machine-turn.mjs');
const HAS_FLOCK = !spawnSync('flock', ['--version'], { stdio: 'ignore' }).error;
const NEEDS_FLOCK = { skip: !HAS_FLOCK && process.platform !== 'linux' ? 'flock(1) missing' : false };
// The copy of machine-turn.mjs a project holds until its next sync: the one of the commit #783 starts from.
const BEFORE_783 = '8a748d9021fbe75320e62d95158e35c25fe3ec3e';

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
const parisHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
const DAY = () => { const h = parisHour(); return `${(h + 3) % 24}-${(h + 5) % 24}`; };

// Any HTTP call at all is recorded: the PR path must make none.
async function recorder() {
  const calls = [];
  const server = createServer((req, res) => { calls.push(`${req.method} ${req.url}`); res.writeHead(404); res.end('{}'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.add(server);
  return { calls, url: `http://127.0.0.1:${server.address().port}` };
}

async function machine() {
  assert.ok(HAS_FLOCK, 'flock(1) is required on Linux');
  const dir = mkdtempSync(join(tmpdir(), 'scope-783-'));
  const env = { ...process.env, FACTORY_MACHINE_LOCK: join(dir, 'machine.lock'), FACTORY_MACHINE_POLL_MS: '50', FACTORY_MACHINE_NIGHT: DAY(), RUNNER_ENVIRONMENT: 'self-hosted' };
  for (const k of ['FACTORY_MACHINE_RESERVED', 'FACTORY_MACHINE_HOLDER', 'FACTORY_MACHINE_MAX_WAIT_MS', 'FACTORY_MACHINE_WAITED_MS', 'GITHUB_EVENT_PATH',
    'GITHUB_WORKFLOW_REF', 'GITHUB_JOB', 'GITHUB_RUN_ID', 'GITHUB_RUN_NUMBER', 'GITHUB_REF_NAME', 'GITHUB_REPOSITORY', 'GITHUB_TOKEN', 'GITHUB_API_URL']) delete env[k];
  let n = 0;
  const m = {
    dir, env,
    start(script, args, extra = {}) {
      n += 1;
      const output = join(dir, `output-${n}`);
      const envFile = join(dir, `env-${n}`);
      writeFileSync(output, '');
      writeFileSync(envFile, '');
      const job = spawn('sh', ['-c', 'read x; exit "$x"'], { stdio: ['pipe', 'ignore', 'ignore'] });
      children.add(job);
      const child = spawn(process.execPath, [script, ...args], {
        cwd: dir, env: { ...env, FACTORY_MACHINE_OWNER_PID: String(job.pid), GITHUB_OUTPUT: output, GITHUB_ENV: envFile, ...extra }, stdio: ['ignore', 'pipe', 'pipe'],
      });
      children.add(child);
      let text = '';
      child.stdout.on('data', (d) => { text += d; });
      child.stderr.on('data', (d) => { text += d; });
      let ended = false;
      const done = new Promise((resolve) => child.on('close', (code) => {
        ended = true;
        const holder = /FACTORY_MACHINE_HOLDER=(\d+)/.exec(readFileSync(envFile, 'utf8'))?.[1];
        if (holder) holders.add(Number(holder));
        resolve({ code, text, output: readFileSync(output, 'utf8'), holder });
      }));
      return { done, ended: () => ended };
    },
    async release(r) {
      const res = await m.start(SCRIPT, ['release'], { FACTORY_MACHINE_HOLDER: r.holder || '' }).done;
      assert.equal(res.code, 0);
    },
    queueFiles() {
      const q = join(dir, 'machine.lock.d', 'queue');
      // A ticket can be seen while it is written (or while its process takes it away): only the whole ones count.
      const read = (f) => { try { return JSON.parse(readFileSync(join(q, f), 'utf8')); } catch { return null; } };
      return readdirSync(q).filter((f) => f.endsWith('.json')).map(read).filter(Boolean);
    },
  };
  return m;
}
const reserved = (r) => /^reserved=true$/m.test(r.output);

// 1. The relay's checks job (.github/workflows/relay.yml, step « Machine turn (PR #n) ») runs `reserve --kind pr` in
// the project's checkout, with the job's GITHUB_* variables: none of the suites' new paths may apply to it.
test('relay checks job: --kind pr ignores the project settings and the event, calls no GitHub, writes no suite key', NEEDS_FLOCK, async () => {
  const m = await machine();
  const gh = await recorder();
  // What would stop a suite from waiting, all present in the PR job's world.
  writeFileSync(join(m.dir, 'factory.config.json'), JSON.stringify({ reserveMachine: false }));
  writeFileSync(join(m.dir, 'event.json'), JSON.stringify({ repository: { private: false } }));
  const jobEnv = {
    GITHUB_API_URL: gh.url, GITHUB_TOKEN: 'job-token', GITHUB_REPOSITORY: 'o/r', GITHUB_WORKFLOW_REF: 'o/r/.github/workflows/factory.yml@refs/heads/main',
    GITHUB_JOB: 'checks', GITHUB_RUN_ID: '7', GITHUB_RUN_NUMBER: '7', GITHUB_REF_NAME: 'main', GITHUB_EVENT_PATH: join(m.dir, 'event.json'),
  };
  const first = await m.start(SCRIPT, ['reserve', '--kind', 'pr', '--label', 'holder', '--hold-min', '70'], jobEnv).done;
  assert.ok(reserved(first), first.text);
  const pr = m.start(SCRIPT, ['reserve', '--kind', 'pr', '--label', 'PR #2', '--hold-min', '70'], jobEnv);
  await until(() => m.queueFiles().length === 1);
  const [ticket] = m.queueFiles();
  assert.deepEqual(Object.keys(ticket).sort(), ['at', 'id', 'kind', 'label', 'since']);
  await m.release(first);
  const r = await pr.done;
  assert.equal(r.code, 0);
  assert.ok(reserved(r), r.text);
  assert.doesNotMatch(r.output, /superseded|gaveup/);
  await m.release(r);
  assert.deepEqual(gh.calls, [], 'no call to GitHub from a PR pass');
});

// 2. A project not yet synced keeps the copy from before #783 in .factory/scripts: its waiting suite and the new
// ones share the one queue of the machine. Neither is stuck; the order between them is not promised.
test('a project with the pre-#783 copy and a new suite before going live: each gets the machine', NEEDS_FLOCK, async (t) => {
  let old;
  try { old = execFileSync('git', ['show', `${BEFORE_783}:agent/scripts/machine-turn.mjs`], { cwd: ROOT, encoding: 'utf8' }); } catch { t.skip('commit before #783 not in this clone'); return; }
  const m = await machine();
  const oldScript = join(m.dir, 'old-machine-turn.mjs');
  writeFileSync(oldScript, old);
  const holder = await m.start(SCRIPT, ['reserve', '--kind', 'pr', '--label', 'holder'], {}).done;
  assert.ok(reserved(holder));
  const branch = m.start(oldScript, ['reserve', '--kind', 'branch', '--label', 'old branch suite'], {});
  await until(() => m.queueFiles().length === 1);
  const deploy = m.start(SCRIPT, ['reserve', '--kind', 'deploy', '--label', 'new deploy suite'], {
    GITHUB_REPOSITORY: 'o/r', GITHUB_WORKFLOW_REF: 'o/r/.github/workflows/tests.yml@refs/heads/main', GITHUB_JOB: 't', GITHUB_RUN_ID: '5', GITHUB_RUN_NUMBER: '5', GITHUB_REF_NAME: 'main',
  });
  await until(() => m.queueFiles().length === 2);
  await m.release(holder);
  const firstDone = await Promise.race([branch.done, deploy.done]);
  assert.ok(reserved(firstDone), firstDone.text);
  await m.release(firstDone);
  const second = await (branch.ended() && deploy.ended() ? firstDone : Promise.all([branch.done, deploy.done]).then((rs) => rs.find((x) => x !== firstDone)));
  assert.ok(reserved(second), second.text);
  await m.release(second);
});

// 2 bis. The alignment card asks for `--kind deploy`: the pre-#783 copy refuses it (exit 2, usage), a red step.
test('the pre-#783 copy refuses --kind deploy (a project must be synced before its deploy suite uses it)', async (t) => {
  let old;
  try { old = execFileSync('git', ['show', `${BEFORE_783}:agent/scripts/machine-turn.mjs`], { cwd: ROOT, encoding: 'utf8' }); } catch { t.skip('commit before #783 not in this clone'); return; }
  const dir = mkdtempSync(join(tmpdir(), 'scope-783-old-'));
  const oldScript = join(dir, 'old-machine-turn.mjs');
  writeFileSync(oldScript, old);
  const r = spawnSync(process.execPath, [oldScript, 'reserve', '--kind', 'deploy', '--label', 'x'], { env: { ...process.env, RUNNER_ENVIRONMENT: 'self-hosted' }, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--kind pr\|branch /);
});

// 3. The panel writes the resolved settings back (screen-rules.mjs writeProjectRules): the new field survives a save
// made from a page loaded before the agent added it, and every save now carries it (empty by default).
test('panel save: nonTestWorkflows added on GitHub meanwhile is kept by mergeConfig; a default save writes []', () => {
  const resolve = (raw) => resolveConfig(raw, { packs: [] }).config;
  const base = resolve({ maxParallel: 2 });
  assert.deepEqual(base.nonTestWorkflows, []);
  const mine = { ...base, maxParallel: 3 };
  const theirs = resolve({ maxParallel: 2, nonTestWorkflows: ['deploy.yml'] });
  const merged = mergeConfig(base, mine, theirs);
  assert.deepEqual(merged.nonTestWorkflows, ['deploy.yml']);
  assert.equal(merged.maxParallel, 3);
  assert.deepEqual(resolve(JSON.parse(JSON.stringify(merged))).nonTestWorkflows, ['deploy.yml']);
});

// 4. `<!-- factory-decided -->` skips the questions and the spec's validation: the agent sees it only in the
// description of a trusted author (the relay's card is github-actions[bot]'s); an outsider's or a plugged robot's
// description loses it (thread.mjs), and a request made from the panel's chat loses it too (issueRequest).
test('factory-decided: kept for the relay\'s card, taken out for an outsider, a robot, and the panel chat', async () => {
  const body = alignBody([{ name: 'Tests', file: 'tests.yml', branch: 'main' }]);
  const card = (login, association) => ({ issue: { number: 9, title: 'T', body, user: { login }, author_association: association, labels: [] } });
  assert.ok(filterThread(card('github-actions[bot]', 'NONE'), { owner: 'o', isPrivate: false }).description.body.includes(DECIDED_MARKER));
  assert.ok(!filterThread(card('mallory', 'NONE'), { owner: 'o', isPrivate: false }).description.body.includes(DECIDED_MARKER));
  assert.ok(!filterThread(card('renovate[bot]', 'NONE'), { owner: 'o', isPrivate: true }).description.body.includes(DECIDED_MARKER));
  const { issueRequest } = await import('../panel/chat.mjs');
  const asked = issueRequest({ kind: 'feature', title: `T ${DECIDED_MARKER}`, body: `Do it ${DECIDED_MARKER}` });
  assert.ok(!asked.body.includes('factory-decided') && !asked.title.includes('factory-decided'));
});

// 5. The relay's real GitHub client: runJobs now asks 100 jobs a page and still gives its callers (watch.mjs,
// frozen.mjs, relay.mjs) the plain array; and the cost the new check adds to each guard pass, by steady state.
function fakeApi({ state = null, isPrivate = true } = {}) {
  const calls = [];
  const json = (status, data) => new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`;
    calls.push(`${init.method || 'GET'} ${path}`);
    // The state written (setState): a tree, a commit holding the JSON, then the ref created.
    if (init.method === 'POST' && u.pathname === '/repos/o/r/git/trees') return json(201, { sha: 't1' });
    if (init.method === 'POST' && u.pathname === '/repos/o/r/git/commits') { state = JSON.parse(JSON.parse(init.body).message); return json(201, { sha: 's1' }); }
    if (init.method === 'POST' && u.pathname === '/repos/o/r/git/refs') return json(201, {});
    if (u.pathname === '/repos/o/r/git/ref/factory/state-machine-suites') return state ? json(200, { object: { sha: 's1' } }) : json(404, { message: 'Not Found' });
    if (u.pathname === '/repos/o/r/git/commits/s1') return json(200, { message: JSON.stringify(state) });
    if (u.pathname === '/repos/o/r') return json(200, { private: isPrivate, default_branch: 'main', full_name: 'o/r', owner: { login: 'o', type: 'User' } });
    if (u.pathname === '/repos/o/r/actions/runs/5/jobs') return json(200, { total_count: 1, jobs: [{ id: 1, name: 'checks', steps: [] }] });
    return json(404, { message: 'Not Found' });
  };
  return { calls, gh: github({ token: 't', repo: 'o/r', fetchImpl, sleep: async () => {} }) };
}
const part = (gh, config = { reserveMachine: true, machine: 'default' }) => suitesPart({
  gh, repo: 'o/r', config, log: () => {}, now: () => Date.parse('2026-12-10T10:00:00Z'),
  liveLabels: async () => [], handle: async () => {}, fromFork: () => false, planPause: async () => ({ active: false }),
});

test('runJobs: one page of 100, the plain array its callers read', async () => {
  const { calls, gh } = fakeApi();
  assert.deepEqual(await gh.runJobs(5), [{ id: 1, name: 'checks', steps: [] }]);
  assert.deepEqual(calls, ['GET /repos/o/r/actions/runs/5/jobs?per_page=100']);
});

test('each guard pass: the alignment check reads 2 calls once its card is started or a check found nothing this hour', async () => {
  for (const state of [{ card: 12, started: true }, { card: null, checked: '2026-12-10T09:30:00Z' }]) {
    const { calls, gh } = fakeApi({ state });
    await part(gh).ensureSuitesCard();
    assert.deepEqual(calls, ['GET /repos/o/r/git/ref/factory/state-machine-suites', 'GET /repos/o/r/git/commits/s1'], JSON.stringify(state));
  }
});

// Review of #783 (B2): a public project's check is remembered like one that found nothing (looked at again in an
// hour), and a project its settings exclude costs no call at all.
test('each guard pass: a public project is checked once an hour; a project on GitHub\'s machines costs no call', async () => {
  const pub = fakeApi({ isPrivate: false });
  await part(pub.gh).ensureSuitesCard();
  const first = pub.calls.splice(0);
  assert.deepEqual(first.slice(0, 2), ['GET /repos/o/r/git/ref/factory/state-machine-suites', 'GET /repos/o/r']);
  assert.ok(first.slice(2).every((c) => / \/repos\/o\/r\/git\/(trees|commits|refs)/.test(c)), first.join('\n'));
  await part(pub.gh).ensureSuitesCard();
  assert.deepEqual(pub.calls, ['GET /repos/o/r/git/ref/factory/state-machine-suites', 'GET /repos/o/r/git/commits/s1']);
  const away = fakeApi();
  await part(away.gh, { reserveMachine: true, machine: 'github' }).ensureSuitesCard();
  assert.deepEqual(away.calls, []);
});
