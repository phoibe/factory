#!/usr/bin/env node
// The machine's turn (#740): on the dev server, a checks pass reserves the machine once, before its first step, and
// keeps it until the job ends; one pass at a time for all projects and all unix accounts.
//
//   reserve --kind pr|branch --label <text> [--hold-min <n>]   wait for the machine (in line), then keep it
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
// Only `node:` modules: this file is copied alone into the projects.
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync, chmodSync, closeSync, fchmodSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync,
  statSync, unlinkSync, writeSync,
} from 'node:fs';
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

const byArrival = (a, b) => (a.at - b.at) || String(a.id).localeCompare(String(b.id));

// Whose turn it is: by day, the PRs first (by arrival), a branch suite only when no PR waits; by night, by arrival.
export function nextInLine(tickets, night) {
  const line = [...(tickets || [])].sort(byArrival);
  const first = night ? line[0] : (line.find((t) => t.kind === 'pr') || line[0]);
  return first ? first.id : null;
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
  return { lock, state, queue: join(state, 'queue'), holder: join(state, 'holder') };
}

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
    try { unlinkSync(file); } catch { /* another account's file, or already gone */ }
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

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) { out[argv[i].slice(2)] = argv[i + 1]; i += 1; }
  }
  return out;
}

async function reserve(opts) {
  const kind = opts.kind;
  if (kind !== 'pr' && kind !== 'branch') { console.error('Usage: machine-turn.mjs reserve --kind pr|branch --label <text> [--hold-min <n>]'); return 2; }
  if (process.env.RUNNER_ENVIRONMENT !== 'self-hosted') { say('Not on the dev server: nothing to reserve.'); return goOn(); }
  if (process.env.FACTORY_MACHINE_RESERVED === '1') { say('The machine is already reserved for this pass.'); return goOn(); }
  if (!hasFlock()) { warn('flock is missing: the checks run without reserving the machine.'); return goOn(); }
  const holdMin = Number(opts['hold-min']) > 0 ? Number(opts['hold-min']) : DEFAULT_HOLD_MIN;
  const poll = Number(process.env.FACTORY_MACHINE_POLL_MS) > 0 ? Number(process.env.FACTORY_MACHINE_POLL_MS) : 3000;
  const envWait = process.env.FACTORY_MACHINE_MAX_WAIT_MS;
  const maxWait = envWait && Number(envWait) > 0 ? Number(envWait) : (kind === 'pr' ? PR_MAX_WAIT_MS : Infinity);
  const p = paths(process.env.FACTORY_MACHINE_LOCK || DEFAULT_LOCK);

  let lockFd;
  let ticket;
  const at = Date.now();
  const id = `${at}-${process.pid}`;
  try {
    lockFd = prepare(p);
    ticket = lockedFile(p.queue, id, { id, kind, label: String(opts.label ?? ''), at, since: new Date(at).toISOString() });
  } catch {
    warn('The machine cannot be reserved from this account (folder not writable): the checks run without reserving it.');
    return goOn();
  }

  const night = nightReader();
  let saidAt = 0;
  for (;;) {
    const line = tickets(p);
    const mixed = line.some((t) => t.kind === 'branch') && line.some((t) => t.kind === 'pr');
    const isNow = mixed ? isNight(new Date(), await night()) : true;
    if (nextInLine(line, isNow) === id && tryLock(lockFd)) break;
    if (Date.now() - at > maxWait) {
      try { unlinkSync(ticket.file); } catch { /* gone */ }
      closeSync(ticket.fd);
      githubFile('GITHUB_OUTPUT', ['gaveup=true']);
      say(`Waited ${Math.round((Date.now() - at) / 60_000)} min for the machine: the pass gives up and will be started again.`);
      return 1;
    }
    if (Date.now() - saidAt >= SAY_WAITING_MS) {
      saidAt = Date.now();
      const holder = holderOf(p);
      say(`Waiting for the machine (${line.length} in line${holder ? `, held by a ${holder.kind === 'pr' ? 'PR' : 'branch suite'}` : ''}).`);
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
      detached: true, stdio: ['ignore', 'ignore', 'ignore', lockFd, holderFd],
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
  const queue = tickets(p).sort(byArrival).map(({ id, kind, label, since }) => ({ id, kind, label, since }));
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
