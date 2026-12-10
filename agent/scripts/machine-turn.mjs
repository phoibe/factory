#!/usr/bin/env node
// The machine's turn (#740): on the dev server, a checks pass reserves the machine once, before its first step, and
// keeps it until the job ends; one pass at a time for all projects and all unix accounts.
//
//   reserve --kind pr|branch|deploy --label <text> [--hold-min <n>] [--config <path>]
//                                                              wait for the machine (in line), then keep it
//   release                                                    give back the machine this job holds
//   status                                                     print { holder, queue } as JSON
//   hold                                                       (internal) the detached process that keeps the machine
//
// Node has no flock: an open descriptor is locked by handing it to flock(1), and the lock belongs to the open file, so
// this process keeps it. `reserve` writes its ticket (locked the same way), waits until it is next in line and the
// machine lock is taken, then hands the lock to a detached `hold` process and exits. The kernel frees the lock when
// `hold` ends: on SIGTERM (`release`), when the job's process is gone, or at its maximum life.
// The projects learn that the machine is reserved from FACTORY_MACHINE_RESERVED=1 (GITHUB_ENV).
// The label (which may name a private project) is never printed: it goes to the ticket and holder files only.
// Nothing here may turn the checks red: without flock or a writable folder, the checks go on unreserved.
// #783: a project's own suites wait too: `branch` (a branch suite) and `deploy` (a suite before going live, ranked with
// the PRs by day). They have no wait limit. Of two waiting runs of the same suite (repository + workflow file + job +
// branch), the newer takes the older's place in line and the older asks GitHub to cancel itself (`superseded=true`),
// after checking with the job's token that the newer run is real; refused or never stopped, it waits again and tests
// later. The token is never printed. Cancelling stops every job of the run: a run one of whose jobs has taken its turn
// (it tests, or has tested) is never cancelled; its waiting jobs stay (`stays`) and test before the newer run. Each side
// writes its mark, then looks at the other's: the job about to cancel marks the run as being cancelled (a locked file,
// gone with its process) then checks that no job of the run has started; a job that takes the machine marks the run as
// started then checks that it is not being cancelled, and lets the machine go again if it is.
// Only `node:` modules: this file is copied alone into the projects.
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync, chmodSync, closeSync, fchmodSync, fstatSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync,
  statSync, unlinkSync, writeSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const DEFAULT_LOCK = '/run/lock/factory-machine.lock';
const SETTINGS_URL = 'https://raw.githubusercontent.com/phoibe/factory/factory-runners/settings.json';
const DEFAULT_NIGHT = Object.freeze({ from: 22, to: 7 });
const PR_MAX_WAIT_MS = 21_600_000;
const DEFAULT_HOLD_MIN = 360;
const NIGHT_REFRESH_MS = 10 * 60_000;
const SAY_WAITING_MS = 10 * 60_000;
const RELEASE_WAIT_MS = 30_000;
const STALE_TMP_MS = 60_000;
const DEFAULT_CANCEL_GRACE_MS = 300_000;
const RECHECK_MS = 60_000;
const STARTED_KEEP_MS = 3 * 86_400_000;
const KINDS = new Set(['pr', 'branch', 'deploy']);

// ---------- pure parts ----------

// The night window, from "22-7" or { from, to }: whole hours 0–23, different; anything else is the default 22 → 7.
export function parseNight(value) {
  let from;
  let to;
  if (typeof value === 'string') {
    const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(value);
    if (m) { from = Number(m[1]); to = Number(m[2]); }
  } else if (value && typeof value === 'object') {
    ({ from, to } = value);
  }
  const hour = (h) => Number.isInteger(h) && h >= 0 && h <= 23;
  return hour(from) && hour(to) && from !== to ? { from, to } : { ...DEFAULT_NIGHT };
}

const parisHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: 'numeric', hourCycle: 'h23' });

// Whether `date` falls in the night window, Paris time (the window may cross midnight).
export function isNight(date, night) {
  const { from, to } = parseNight(night);
  const h = Number(parisHour.format(date));
  return from < to ? h >= from && h < to : h >= from || h < to;
}

// The place in line: the inherited rank, else the arrival; then the arrival, then the id.
const place = (t) => (Number.isFinite(t.rank) ? t.rank : t.at);
const byArrival = (a, b) => (place(a) - place(b)) || (a.at - b.at) || String(a.id).localeCompare(String(b.id));

const prRank = (t) => t.kind === 'pr' || t.kind === 'deploy';

// Whose turn it is: by day, the PRs and the suites before going live first (by place), a branch suite only when none
// of them waits; by night, by place. A superseded ticket never counts. Of the runs of the same suite at the first
// place, the newest goes first (the older ones are on their way out, or test after it), unless older ones stay
// (their run already tests, so it is never cancelled): then the oldest that stays.
export function nextInLine(tickets, night) {
  const line = [...(tickets || [])].filter((t) => !t.superseded).sort(byArrival);
  const first = night ? line[0] : (line.find(prRank) || line[0]);
  if (!first) return null;
  if (!first.key) return first.id;
  const same = line.filter((t) => t.key === first.key && place(t) === place(first));
  const stay = same.filter((t) => t.stays);
  if (stay.length) return stay.reduce((a, b) => (b.at < a.at ? b : a)).id;
  return same.reduce((a, b) => (b.at > a.at ? b : a)).id;
}

// A suite's key: repository, workflow file and branch (all in GITHUB_WORKFLOW_REF), and job.
export function suiteKey(env) {
  const ref = env?.GITHUB_WORKFLOW_REF;
  if (!ref) return null;
  return createHash('sha256').update(`${ref}|${env.GITHUB_JOB ?? ''}`).digest('hex').slice(0, 16);
}

// A new ticket's place: the best place of the live tickets of the same suite, or its own arrival.
export function inheritedRank(tickets, key, at) {
  let rank = at;
  for (const t of tickets || []) if (key && t.key === key && place(t) < rank) rank = place(t);
  return rank;
}

// How long a pass may wait: the PRs 6 h (the relay starts them again), the projects' suites without end.
export function waitLimit(kind, env) {
  const given = Number(env?.FACTORY_MACHINE_MAX_WAIT_MS);
  if (env?.FACTORY_MACHINE_MAX_WAIT_MS && given > 0) return given;
  return kind === 'pr' ? PR_MAX_WAIT_MS : Infinity;
}

// The workflow file of GITHUB_WORKFLOW_REF (owner/repo/<path>@<ref>), as GitHub writes a run's `path`.
function workflowPath(ref) {
  const at = ref.lastIndexOf('@');
  return (at < 0 ? ref : ref.slice(0, at)).split('/').slice(2).join('/');
}

// Whether `run` (as GitHub gives it) is a newer, unfinished run of this very suite, in this repository.
export function newerRun(own, run) {
  if (!run || typeof run !== 'object' || !own?.GITHUB_WORKFLOW_REF || !own.GITHUB_REPOSITORY) return false;
  const repo = String(run.repository?.full_name || '').toLowerCase();
  return repo === String(own.GITHUB_REPOSITORY).toLowerCase()
    && run.path === workflowPath(own.GITHUB_WORKFLOW_REF)
    && Boolean(own.GITHUB_REF_NAME) && run.head_branch === own.GITHUB_REF_NAME
    && Number.isInteger(run.run_number) && run.run_number > Number(own.GITHUB_RUN_NUMBER)
    && run.status !== 'completed';
}

// ---------- the machine ----------

const say = (text) => console.log(text);
const warn = (text) => console.log(`::warning::${text}`);

function hasFlock() {
  return !spawnSync('flock', ['--version'], { stdio: 'ignore' }).error;
}

// Locks an open descriptor without waiting (the lock stays with the open file, so with this process).
function tryLock(fd) {
  const r = spawnSync('flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd] });
  return !r.error && r.status === 0;
}

function paths(lock) {
  const state = `${lock}.d`;
  return {
    lock, state, queue: join(state, 'queue'), holder: join(state, 'holder'), started: join(state, 'started'), cancelling: join(state, 'cancelling'),
  };
}

// A run's marks are named by a hash of repository and run id, never a name.
function runHash(env) {
  if (!env.GITHUB_RUN_ID || !env.GITHUB_REPOSITORY) return null;
  return createHash('sha256').update(`${String(env.GITHUB_REPOSITORY).toLowerCase()}|${env.GITHUB_RUN_ID}`).digest('hex').slice(0, 24);
}

// A run one of whose jobs has taken its turn leaves a mark.
function runMark(p, env) {
  const hash = runHash(env);
  return hash ? join(p.started, hash) : null;
}

// Marks the run as started; true when this call made the mark (it may take it back).
function markStarted(p, env) {
  const file = runMark(p, env);
  if (!file) return false;
  let made = false;
  try {
    makeDir(p.started);
    made = !existsSync(file);
    closeSync(openSync(file, 'a', 0o644));
    readable(file);
    // The marks of runs long over go (another account's cannot be removed: that account does it).
    for (const name of readdirSync(p.started)) {
      const old = join(p.started, name);
      try { if (Date.now() - statSync(old).mtimeMs > STARTED_KEEP_MS) unlinkSync(old); } catch { /* gone, or another account's */ }
    }
  } catch { /* no mark: the machine is taken all the same */ }
  return made;
}

const runStarted = (p, env) => { const file = runMark(p, env); return Boolean(file && existsSync(file)); };

// A job about to cancel its run says so first: a file it keeps locked, gone (or seen dead) when its process ends.
function markCancelling(p, env) {
  const run = runHash(env);
  if (!run) return null;
  try { makeDir(p.cancelling); return lockedFile(p.cancelling, `${run}-${process.pid}`, { run }); } catch { return null; }
}

function dropMark(m) {
  if (!m) return;
  try { if (fstatSync(m.fd).ino === statSync(m.file).ino) unlinkSync(m.file); } catch { /* gone */ }
  try { closeSync(m.fd); } catch { /* closed */ }
}

const runCancelling = (p, env) => { const run = runHash(env); return Boolean(run && liveEntries(p.cancelling).some((m) => m.run === run)); };

// Every account must be able to add its files: each state folder is 1777, set again when it already exists (an
// account that died between mkdir and chmod must not lock the others out). Another account's folder cannot be changed.
function makeDir(dir) {
  try { mkdirSync(dir); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  try { chmodSync(dir, 0o1777); } catch { /* another account's folder */ }
}

// Files too: a strict umask (077) would make them unreadable by the other accounts, which would then run unreserved or
// take a live ticket for a dead one. Another account's file cannot be changed (it set it already).
function readable(target) {
  try { if (typeof target === 'number') fchmodSync(target, 0o644); else chmodSync(target, 0o644); } catch { /* another account's file */ }
}

function prepare(p) {
  makeDir(p.state);
  makeDir(p.queue);
  makeDir(p.holder);
  if (!existsSync(p.lock)) closeSync(openSync(p.lock, 'a', 0o644));
  readable(p.lock);
  return openSync(p.lock, 'r');
}

// A file whose owner is gone has its lock free: it is skipped (and removed when allowed).
function alive(file) {
  let fd;
  try { fd = openSync(file, 'r'); } catch { return false; }
  try {
    if (!tryLock(fd)) return true;
    // Only the very file found dead: a ticket rewritten in place since then (same path, new file) stays.
    try { if (fstatSync(fd).ino === statSync(file).ino) unlinkSync(file); } catch { /* another account's file, or already gone */ }
    return false;
  } finally { closeSync(fd); }
}

function liveEntries(dir) {
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  const out = [];
  for (const name of names.sort()) {
    const file = join(dir, name);
    if (name.startsWith('.')) {
      // A file being written; dead (lock free) and old, it was left by a process killed at the wrong time.
      try { if (Date.now() - statSync(file).mtimeMs > STALE_TMP_MS) alive(file); } catch { /* gone */ }
      continue;
    }
    if (!name.endsWith('.json')) continue;
    let data;
    try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { continue; }
    if (alive(file)) out.push({ ...data, file });
  }
  return out;
}

const tickets = (p) => liveEntries(p.queue);
const holderOf = (p) => liveEntries(p.holder)[0] || null;

// Writes a locked file under a hidden name, then moves it in place (never seen unlocked). Returns its descriptor.
function lockedFile(dir, id, data) {
  const tmp = join(dir, `.${id}.json`);
  const fd = openSync(tmp, 'wx', 0o644);
  readable(fd);
  if (!tryLock(fd)) { closeSync(fd); throw new Error('cannot lock a state file'); }
  writeSync(fd, JSON.stringify(data));
  const file = join(dir, `${id}.json`);
  renameSync(tmp, file);
  return { fd, file };
}

function gone(pid) {
  if (!pid) return true;
  try { process.kill(pid, 0); } catch (e) { return e.code === 'ESRCH'; }
  try { return /\)\s+Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return false; }
}

// The job's process: FACTORY_MACHINE_OWNER_PID, else the nearest ancestor named Runner.Worker, else none.
function ownerPid() {
  const given = Number(process.env.FACTORY_MACHINE_OWNER_PID);
  if (Number.isInteger(given) && given > 0) return given;
  let pid = process.ppid;
  for (let i = 0; pid > 1 && i < 64; i += 1) {
    try {
      if (readFileSync(`/proc/${pid}/comm`, 'utf8').startsWith('Runner.Worker')) return pid;
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      pid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
    } catch { return null; }
  }
  return null;
}

function nightReader() {
  const fixed = process.env.FACTORY_MACHINE_NIGHT;
  if (fixed) { const n = parseNight(fixed); return async () => n; }
  let night = { ...DEFAULT_NIGHT };
  let readAt = -Infinity;
  return async () => {
    if (Date.now() - readAt < NIGHT_REFRESH_MS) return night;
    readAt = Date.now();
    try {
      const res = await fetch(SETTINGS_URL, { signal: AbortSignal.timeout(5000) });
      if (res.ok) night = parseNight((await res.json())?.night);
    } catch { /* keep the last known night */ }
    return night;
  };
}

function githubFile(name, lines) {
  const file = process.env[name];
  if (file) appendFileSync(file, lines.map((l) => `${l}\n`).join(''));
}

// The pass goes on without reserving the machine: it starts now (the checks job reads its start from this step).
function goOn() {
  try { githubFile('GITHUB_OUTPUT', [`started=${Math.floor(Date.now() / 1000)}`]); } catch { /* no start: the report then leaves it to the next run */ }
  return 0;
}

// The project's settings for its own suites: its box unticked, or a public project, means no wait. Unreadable: wait.
function noTurn(opts) {
  try {
    const config = JSON.parse(readFileSync(opts.config || 'factory.config.json', 'utf8'));
    if (config?.reserveMachine === false) return 'The project does not reserve the machine: nothing to wait for.';
  } catch { /* no readable settings: reserve */ }
  try {
    const event = process.env.GITHUB_EVENT_PATH && JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    if (event?.repository?.private === false) return 'A public project: nothing to wait for.';
  } catch { /* no readable event: reserve */ }
  return null;
}

// Supersession: the calls to GitHub, with the job's own token (never printed).
function github() {
  const env = process.env;
  const token = env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPOSITORY;
  if (!token || !repo || !env.GITHUB_RUN_ID) return null;
  const base = `${(env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '')}/repos/${repo}/actions/runs`;
  const call = (path, method = 'GET') => fetch(`${base}/${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
    signal: AbortSignal.timeout(10_000),
  });
  return {
    async isNewer(run) {
      if (!/^\d+$/.test(String(run))) return false;
      const res = await call(String(run));
      return res.ok && newerRun(env, await res.json());
    },
    async cancelSelf() {
      const res = await call(`${env.GITHUB_RUN_ID}/cancel`, 'POST');
      return res.status >= 200 && res.status < 300;
    },
  };
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) { out[argv[i].slice(2)] = argv[i + 1]; i += 1; }
  }
  return out;
}

async function reserve(opts) {
  const kind = opts.kind;
  if (!KINDS.has(kind)) { console.error('Usage: machine-turn.mjs reserve --kind pr|branch|deploy --label <text> [--hold-min <n>] [--config <path>]'); return 2; }
  if (process.env.RUNNER_ENVIRONMENT !== 'self-hosted') { say('Not on the dev server: nothing to reserve.'); return goOn(); }
  if (process.env.FACTORY_MACHINE_RESERVED === '1') { say('The machine is already reserved for this pass.'); return goOn(); }
  if (kind !== 'pr') { const why = noTurn(opts); if (why) { say(why); return goOn(); } }
  if (!hasFlock()) { warn('flock is missing: the checks run without reserving the machine.'); return goOn(); }
  const holdMin = Number(opts['hold-min']) > 0 ? Number(opts['hold-min']) : DEFAULT_HOLD_MIN;
  const poll = Number(process.env.FACTORY_MACHINE_POLL_MS) > 0 ? Number(process.env.FACTORY_MACHINE_POLL_MS) : 3000;
  const maxWait = waitLimit(kind, process.env);
  // Test only: time already waited, added to the measured wait (it can only make this process give up sooner).
  const waited = Number(process.env.FACTORY_MACHINE_WAITED_MS) > 0 ? Number(process.env.FACTORY_MACHINE_WAITED_MS) : 0;
  const grace = Number(process.env.FACTORY_MACHINE_CANCEL_GRACE_MS) > 0 ? Number(process.env.FACTORY_MACHINE_CANCEL_GRACE_MS) : DEFAULT_CANCEL_GRACE_MS;
  const key = kind === 'pr' ? null : suiteKey(process.env);
  const p = paths(process.env.FACTORY_MACHINE_LOCK || DEFAULT_LOCK);

  let lockFd;
  let ticket;
  const at = Date.now();
  const id = `${at}-${process.pid}`;
  try {
    lockFd = prepare(p);
    const data = { id, kind, label: String(opts.label ?? ''), at, since: new Date(at).toISOString() };
    if (key) Object.assign(data, { key, run: String(process.env.GITHUB_RUN_ID || ''), rank: inheritedRank(tickets(p), key, at) });
    ticket = { ...lockedFile(p.queue, id, data), data };
  } catch {
    warn('The machine cannot be reserved from this account (folder not writable): the checks run without reserving it.');
    return goOn();
  }

  // Rewrites this ticket (marked superseded or not, staying or not): a new locked file moved in place, then the old
  // one let go.
  const mark = (superseded, stays = ticket.data.stays) => {
    // A rewrite that broke half-way may have left its hidden file: it would block every later one.
    try { unlinkSync(join(p.queue, `.${id}.json`)); } catch { /* none */ }
    const data = { ...ticket.data, superseded, stays };
    if (!superseded) delete data.superseded;
    if (!stays) delete data.stays;
    const next = lockedFile(p.queue, id, data);
    closeSync(ticket.fd);
    ticket = { ...next, data };
  };

  const gh = key ? github() : null;
  const ownRun = String(process.env.GITHUB_RUN_ID || '');
  const checked = new Map(); // ticket id -> { newer, at }
  const asked = new Set(); // the newer tickets this run already asked GitHub about
  let cancelledAt = 0;
  let cancelling = null; // this job's mark while it cancels its run
  // A newer, real run of this suite waits too: this one asks GitHub to stop it (once per newer run).
  const supersede = async (line) => {
    for (const t of line) {
      // A job of this very run (a matrix leg) is no newer run: GitHub is not even asked.
      if (t.key !== key || t.id === id || !(t.at > at) || t.superseded || asked.has(t.id) || String(t.run) === ownRun) continue;
      const known = checked.get(t.id);
      let newer = known?.newer;
      if (!known || (!known.newer && Date.now() - known.at >= RECHECK_MS)) {
        try { newer = await gh.isNewer(t.run); } catch { newer = false; }
        checked.set(t.id, { newer, at: Date.now() });
      }
      if (!newer) continue;
      // Cancelling would stop a job of this run that tests, or has tested: this job stays, and tests before the newer.
      // Marked first, checked after: a job of this run taking the machine meanwhile sees the mark and lets it go.
      cancelling = markCancelling(p, process.env);
      if (!cancelling || runStarted(p, process.env)) {
        dropMark(cancelling);
        cancelling = null;
        if (!ticket.data.stays) {
          try { mark(false, true); } catch { /* next poll */ }
          say('A newer run of this suite waits, but this run already tests: it stays in line and tests first.');
        }
        continue;
      }
      asked.add(t.id);
      // Said and marked before asking: GitHub may stop this process as soon as it accepts.
      githubFile('GITHUB_OUTPUT', ['superseded=true']);
      try { mark(true); } catch { /* the old ticket stays: the newer one is ahead of it anyway */ }
      let ok = false;
      try { ok = await gh.cancelSelf(); } catch { ok = false; }
      if (ok) {
        say('A newer run of this suite waits: this run steps aside and is being cancelled.');
        cancelledAt = Date.now();
        return;
      }
      dropMark(cancelling);
      cancelling = null;
      githubFile('GITHUB_OUTPUT', ['superseded=false']);
      say('A newer run of this suite waits, but this run could not be stopped: it stays in line and tests after it.');
    }
  };

  const night = nightReader();
  let saidAt = 0;
  for (;;) {
    let line = tickets(p);
    if (gh && !cancelledAt) {
      await supersede(line);
      line = tickets(p);
    }
    if (cancelledAt) {
      // Cancelled: never takes the machine, unless GitHub never stops it; then back in line, to test later.
      if (Date.now() - cancelledAt < grace) { await sleep(poll); continue; }
      cancelledAt = 0;
      dropMark(cancelling);
      cancelling = null;
      githubFile('GITHUB_OUTPUT', ['superseded=false']);
      say('This run was not stopped: it goes back in line and tests later.');
    }
    // Back in line, or this ticket's file was removed (a clean-up that raced a rewrite): put it back, same place.
    // Not rewritten: tried again at the next poll, and the wait limit still holds meanwhile.
    let missing = !line.some((t) => t.id === id);
    if (ticket.data.superseded || missing) {
      try { mark(false); line = tickets(p); missing = !line.some((t) => t.id === id); } catch { /* next poll */ }
    }
    const mixed = line.some((t) => t.kind === 'branch') && line.some(prRank);
    const isNow = mixed ? isNight(new Date(), await night()) : true;
    if (!missing && nextInLine(line, isNow) === id && !ticket.data.superseded && tryLock(lockFd)) {
      // Marked first, checked after: a job of this run that is cancelling it sees the mark and does not cancel, or
      // this job sees its mark and lets the machine go (it will be stopped with its run, or tests once it is not).
      const made = markStarted(p, process.env);
      if (!runCancelling(p, process.env)) break;
      if (made) { try { unlinkSync(runMark(p, process.env)); } catch { /* gone */ } }
      closeSync(lockFd);
      lockFd = openSync(p.lock, 'r');
    }
    if (Date.now() - at + waited > maxWait) {
      try { unlinkSync(ticket.file); } catch { /* gone */ }
      closeSync(ticket.fd);
      githubFile('GITHUB_OUTPUT', ['gaveup=true']);
      say(`Waited ${Math.round((Date.now() - at) / 60_000)} min for the machine: the pass gives up and will be started again.`);
      return 1;
    }
    if (Date.now() - saidAt >= SAY_WAITING_MS) {
      saidAt = Date.now();
      const holder = holderOf(p);
      const what = { pr: 'PR', deploy: 'suite before going live' }[holder?.kind] || 'branch suite';
      say(`Waiting for the machine (${line.length} in line${holder ? `, held by a ${what}` : ''}).`);
    }
    await sleep(poll);
  }

  let holder;
  let child;
  try {
    const owner = ownerPid();
    const tmp = join(p.holder, `.${id}.json`);
    const file = join(p.holder, `${id}.json`);
    const holderFd = openSync(tmp, 'wx', 0o644);
    readable(holderFd);
    if (!tryLock(holderFd)) throw new Error('cannot lock the holder file');
    child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'hold', '--file', file, '--owner', String(owner || ''), '--hold-min', String(holdMin), '--poll', String(poll)], {
      detached: true, stdio: ['ignore', 'ignore', 'ignore', lockFd, holderFd], env: holderEnv(process.env),
    });
    if (!child.pid) throw new Error('cannot start the holder');
    child.unref();
    const since = new Date().toISOString();
    writeSync(holderFd, JSON.stringify({ id, kind, label: String(opts.label ?? ''), since, pid: child.pid }));
    renameSync(tmp, file);
    closeSync(holderFd);
    holder = child.pid;
  } catch {
    try { child?.kill('SIGTERM'); } catch { /* gone */ }
    warn('The machine could not be kept: the checks run without reserving it.');
    return goOn();
  } finally {
    try { unlinkSync(ticket.file); } catch { /* gone */ }
    closeSync(ticket.fd);
    closeSync(lockFd);
  }
  githubFile('GITHUB_OUTPUT', ['reserved=true', `started=${Math.floor(Date.now() / 1000)}`]);
  githubFile('GITHUB_ENV', ['FACTORY_MACHINE_RESERVED=1', `FACTORY_MACHINE_HOLDER=${holder}`]);
  say(`Machine reserved after ${Math.round((Date.now() - at) / 1000)} s.`);
  return 0;
}

// The holder outlives this step, as the same user as the tests: it gets no token (GITHUB_TOKEN, GH_TOKEN,
// ACTIONS_RUNTIME_TOKEN…), nor any other secret-looking variable, that the project's code could read from /proc.
export function holderEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/TOKEN|SECRET|PASSWORD|_KEY$|^GH_|^ACTIONS_/i.test(k)));
}

// The detached holder: it keeps the descriptors it was given (the machine lock, its holder file) until it ends.
async function hold(opts) {
  const file = opts.file;
  const owner = Number(opts.owner) || null;
  const end = Date.now() + (Number(opts['hold-min']) > 0 ? Number(opts['hold-min']) : DEFAULT_HOLD_MIN) * 60_000;
  const poll = Math.min(Number(opts.poll) > 0 ? Number(opts.poll) : 3000, 3000);
  const stop = () => {
    try { if (file && basename(file).endsWith('.json')) unlinkSync(file); } catch { /* gone */ }
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  process.on('SIGHUP', () => {});
  for (;;) {
    if (Date.now() >= end || (owner && gone(owner))) stop();
    await sleep(poll);
  }
}

async function release() {
  const pid = Number(process.env.FACTORY_MACHINE_HOLDER);
  if (!Number.isInteger(pid) || pid <= 0) { say('No machine reserved by this job.'); return 0; }
  const p = paths(process.env.FACTORY_MACHINE_LOCK || DEFAULT_LOCK);
  const mine = liveEntries(p.holder).find((h) => h.pid === pid);
  if (!mine) { say('The machine is no longer held by this job.'); return 0; }
  try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
  const end = Date.now() + RELEASE_WAIT_MS;
  while (!gone(pid)) {
    if (Date.now() > end) { warn('The machine is taking long to be given back.'); return 0; }
    await sleep(50);
  }
  say('Machine given back.');
  return 0;
}

function status() {
  const p = paths(process.env.FACTORY_MACHINE_LOCK || DEFAULT_LOCK);
  const h = holderOf(p);
  // In the order they are served (by night): of the runs of one suite at the same place, the newest first.
  const rest = tickets(p).sort(byArrival);
  const served = [];
  while (rest.length) {
    const next = nextInLine(rest, true);
    const i = next === null ? 0 : rest.findIndex((t) => t.id === next);
    served.push(...rest.splice(i, 1));
  }
  const queue = served.map(({ id, kind, label, since, superseded }) => ({ id, kind, label, since, ...(superseded ? { superseded } : {}) }));
  console.log(JSON.stringify({ holder: h ? { id: h.id, kind: h.kind, label: h.label, since: h.since, pid: h.pid } : null, queue }));
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const opts = args(rest);
  const run = { reserve, release, status, hold }[command];
  if (!run) { console.error('Usage: machine-turn.mjs reserve|release|status'); process.exit(2); }
  Promise.resolve(run(opts)).then((code) => { process.exitCode = code; }, () => {
    // Never a red check because of the machine's turn.
    warn('The machine\'s turn failed: the checks run without reserving it.');
    process.exitCode = command === 'reserve' ? goOn() : 0;
  });
}
