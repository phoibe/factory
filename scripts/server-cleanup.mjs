// Automatic cleanup of the dev server (issue #749): a closed list of places, measured and removed by the code
// account or the key account itself, never root, never the owner. The server also runs the owner's real trading
// stack, so every step is conservative: links are never followed nor entered, a walk never leaves its device, only
// folders owned by the running account are listed, and each path is checked again right before it is removed.
// Dependency-free on purpose: root downloads this one file to the server (hash pinned).
import { spawnSync as nodeSpawnSync } from 'node:child_process';
import * as nodeFs from 'node:fs';
import { userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Version of the closed list. A place is removed only once the owner approved a version >= its `since`.
export const LIST_VERSION = 2;

export const LOCATIONS = [
  { id: 'temp', since: 1, label: 'Fichiers temporaires des runners' },
  { id: 'tools', since: 1, label: 'Outils téléchargés par les runners et plus utilisés' },
  { id: 'gone', since: 1, label: 'Dossiers de travail de projets retirés du serveur' },
  { id: 'browsers', since: 1, label: 'Anciennes versions des navigateurs de test' },
  { id: 'grype', since: 1, label: 'Anciennes bases de vulnérabilités' },
  { id: 'tmp', since: 2, label: 'Restes de tests dans /tmp' },
];

export const TEMP_QUIET_MS = 3_600_000;
// A leftover of tests in /tmp (issue #931) goes only once unchanged for this long, whatever the free room.
export const TMP_QUIET_MS = 86_400_000;
// The closed list of /tmp: top-level names, and the numbered folders of pytest under `pytest-of-<account>`.
const TMP_NAMES = /^(playwright_|playwright-artifacts-|pip-|tmp)/;
export const TOOL_IDLE_DAYS = 7;
export const CACHE_IDLE_DAYS = 30;
// A work folder of a project no longer installed goes only once unchanged for this long (a renamed project in use).
export const GONE_QUIET_DAYS = 30;

// A pass runs when the free room of the disk falls under this percentage (once per drop).
export const CLEANUP_LOW = 15;
// The night pass runs once a night, from NIGHT_HOUR up to (not including) NIGHT_END_HOUR, local time. Outside this
// window no night pass: a missed night waits for the next one, nothing goes in daylight.
export const NIGHT_HOUR = 2;
export const NIGHT_END_HOUR = 6;
const ERRORS_PER_UNIT = 20;

const DAY_MS = 86_400_000;
const AGE_BASED = new Set(['tools', 'browsers', 'grype']);
const RUNNER_IDS = new Set(['temp', 'tools', 'gone']);

// Size and dates of a tree, read with lstat only: links are counted as themselves and never followed, entries on
// another device are neither counted nor entered, and each inode counts once (hard links).
// lastUse = newest atime of a regular file (directory atimes change on every listing), or the path's own mtime when
// it holds no regular file; lastChange = newest mtime of any entry.
export function measure(path, { fs = nodeFs } = {}) {
  const top = fs.lstatSync(path);
  const seen = new Set();
  let bytes = 0;
  let lastUse = -Infinity;
  let lastChange = top.mtimeMs;
  const walk = (p, st) => {
    if (st.dev !== top.dev) return;
    const key = `${st.dev}:${st.ino}`;
    if (seen.has(key)) return;
    seen.add(key);
    bytes += st.blocks * 512;
    if (st.mtimeMs > lastChange) lastChange = st.mtimeMs;
    if (st.isFile() && st.atimeMs > lastUse) lastUse = st.atimeMs;
    if (!st.isDirectory()) return;
    let names = [];
    try { names = fs.readdirSync(p); } catch { return; }
    for (const name of names) {
      const child = join(p, name);
      let cst;
      try { cst = fs.lstatSync(child); } catch { continue; }
      walk(child, cst);
    }
  };
  walk(path, top);
  return { bytes, lastUse: lastUse === -Infinity ? top.mtimeMs : lastUse, lastChange, dev: top.dev, uid: top.uid };
}

// lstat of a real folder (not a link) owned by `uid` (any owner when uid is null) and, when `dev` is given, on that
// device; null otherwise.
function realDir(fs, path, uid, dev) {
  let st;
  try { st = fs.lstatSync(path); } catch { return null; }
  if (st.isSymbolicLink() || !st.isDirectory()) return null;
  if (uid != null && st.uid !== uid) return null;
  if (dev != null && st.dev !== dev) return null;
  return st;
}

function list(fs, path) {
  try { return fs.readdirSync(path).sort(); } catch { return []; }
}

// The absolute path with its parent folders resolved (the folders root chose), the last part left as is so that a
// link there is still seen by lstat. Null for a relative or missing path.
function anchored(fs, path) {
  if (typeof path !== 'string' || !isAbsolute(path)) return null;
  try { return join(fs.realpathSync(dirname(path)), basename(path)); } catch { return null; }
}

// One unit of the closed list, or null when it is a link, not owned by uid or on another device than its parent.
function unit(fs, { id, path, root, runner, parentDev, uid, name, dirOnly = true, group, rank }) {
  let st;
  try { st = fs.lstatSync(path); } catch { return null; }
  if (st.isSymbolicLink()) return null;
  if (dirOnly ? !st.isDirectory() : !(st.isDirectory() || st.isFile())) return null;
  if (uid != null && st.uid !== uid) return null;
  if (st.dev !== parentDev) return null;
  const m = measure(path, { fs });
  const c = { id, path, root, runner, bytes: m.bytes, lastUse: m.lastUse, lastChange: m.lastChange, dev: m.dev, name };
  if (group !== undefined) Object.assign(c, { group, rank });
  return c;
}

// Browser versions and vulnerability bases of a home: every version, the newest included (plan() keeps it).
function cacheUnits(fs, home, uid) {
  const out = [];
  const h = anchored(fs, home);
  const hst = h && realDir(fs, h, uid);
  if (!hst) return out;
  const cache = join(h, '.cache');
  const cst = realDir(fs, cache, uid, hst.dev);
  if (!cst) return out;
  const pw = join(cache, 'ms-playwright');
  const pst = realDir(fs, pw, uid, cst.dev);
  if (pst) {
    for (const name of list(fs, pw)) {
      const m = /^(.+)-(\d+)$/.exec(name);
      if (!m) continue;
      const c = unit(fs, { id: 'browsers', path: join(pw, name), root: pw, runner: false, parentDev: pst.dev, uid, name, group: `browsers:${m[1]}`, rank: Number(m[2]) });
      if (c) out.push(c);
    }
  }
  const grype = join(cache, 'grype');
  const gst = realDir(fs, grype, uid, cst.dev);
  const db = join(grype, 'db');
  const dst = gst && realDir(fs, db, uid, gst.dev);
  if (dst) {
    for (const name of list(fs, db)) {
      if (!/^\d+$/.test(name)) continue;
      const c = unit(fs, { id: 'grype', path: join(db, name), root: db, runner: false, parentDev: dst.dev, uid, name: `grype ${name}`, group: 'grype', rank: Number(name) });
      if (c) out.push(c);
    }
  }
  return out;
}

// The /tmp root wrote in the settings file; none (an older settings file): /tmp is neither read nor cleaned.
const tmpDirOf = (conf) => (typeof conf?.tmpDir === 'string' && isAbsolute(conf.tmpDir) ? conf.tmpDir : null);

// The leftovers of tests of the account in /tmp (issue #931): only the closed list, only entries the account owns, on
// the device of /tmp, never a link. /tmp itself belongs to root (any owner accepted for it, never for what is inside).
function tmpUnits(fs, tmpDir, uid) {
  const out = [];
  const t = tmpDir && anchored(fs, tmpDir);
  const tst = t && realDir(fs, t, null);
  if (!tst) return out;
  const base = { id: 'tmp', root: t, runner: false, uid };
  for (const name of list(fs, t)) {
    if (TMP_NAMES.test(name)) {
      const c = unit(fs, { ...base, path: join(t, name), parentDev: tst.dev, name, dirOnly: false });
      if (c) out.push(c);
      continue;
    }
    if (!name.startsWith('pytest-of-')) continue;
    const of = join(t, name);
    const ost = realDir(fs, of, uid, tst.dev);
    if (!ost) continue;
    for (const n of list(fs, of)) {
      if (!/^pytest-\d+$/.test(n)) continue;
      const c = unit(fs, { ...base, path: join(of, n), parentDev: ost.dev, name: `${name}/${n}` });
      if (c) out.push(c);
    }
  }
  return out;
}

// Everything of the closed list found for one account (conf.runners[].dir, conf.home), owned by `uid`.
// `gone` is skipped for a runner (reason `conf`) when installedRepos is empty or misses the runner's own repo (none for
// a runner of an organisation), and for every runner when root marked the list incomplete (installedReposComplete
// false: an organisation runner on the server runs projects it cannot name): a bad settings file would otherwise make
// every work folder look gone.
export function inventory(conf, { fs = nodeFs, uid = process.getuid() } = {}) {
  const candidates = [];
  const skipped = [];
  const installed = Array.isArray(conf.installedRepos) ? conf.installedRepos.filter((r) => typeof r === 'string').map((r) => r.toLowerCase()) : [];
  // A runner listed twice (found under two scanned folders) is looked at once: its units would be counted twice.
  const seen = new Set();
  for (const runner of Array.isArray(conf.runners) ? conf.runners : []) {
    const dir = anchored(fs, runner?.dir);
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    const rst = realDir(fs, dir, uid);
    if (!rst) continue;
    const work = join(dir, '_work');
    const wst = realDir(fs, work, uid, rst.dev);
    if (!wst) continue;
    const base = { root: dir, runner: true, uid };

    const temp = join(work, '_temp');
    const tst = realDir(fs, temp, uid, wst.dev);
    if (tst) {
      for (const name of list(fs, temp)) {
        const c = unit(fs, { ...base, id: 'temp', path: join(temp, name), parentDev: tst.dev, name, dirOnly: false });
        if (c) candidates.push(c);
      }
    }

    const tool = join(work, '_tool');
    const tlst = realDir(fs, tool, uid, wst.dev);
    if (tlst) {
      for (const t of list(fs, tool)) {
        const tdir = join(tool, t);
        const st = realDir(fs, tdir, uid, tlst.dev);
        if (!st) continue;
        for (const v of list(fs, tdir)) {
          const c = unit(fs, { ...base, id: 'tools', path: join(tdir, v), parentDev: st.dev, name: `${t} ${v}` });
          if (c) candidates.push(c);
        }
      }
    }

    const own = typeof runner.repo === 'string' ? runner.repo.toLowerCase() : '';
    if (conf.installedReposComplete === false || !own || !installed.includes(own)) {
      skipped.push({ root: dir, reason: 'conf' });
      continue;
    }
    for (const name of list(fs, work)) {
      if (name.startsWith('_') || installed.includes(name.toLowerCase())) continue;
      const c = unit(fs, { ...base, id: 'gone', path: join(work, name), parentDev: wst.dev, name });
      if (c) candidates.push(c);
    }
  }
  candidates.push(...cacheUnits(fs, conf.home, uid));
  candidates.push(...tmpUnits(fs, tmpDirOf(conf), uid));
  return { candidates, skipped };
}

const under = (path, mount) => mount === '/' || path === mount || path.startsWith(`${mount}/`);

// What to remove now. Pure: the clock, the approval, busy runners and noatime mounts are given.
export function plan({ candidates, now, approved, busy = new Set(), accountBusy = false, noatime = [] }) {
  const remove = [];
  const skipped = [];
  const noted = new Set();
  const skip = (root, reason) => {
    const key = `${reason}\0${root}`;
    if (!noted.has(key)) { noted.add(key); skipped.push({ root, reason }); }
  };
  const highest = new Map();
  for (const c of candidates) if (c.group !== undefined) highest.set(c.group, Math.max(highest.get(c.group) ?? -Infinity, c.rank));
  const since = new Map(LOCATIONS.map((l) => [l.id, l.since]));
  for (const c of candidates) {
    if (!since.has(c.id) || !Number.isInteger(approved) || approved < since.get(c.id)) { skip(c.root, 'not-approved'); continue; }
    // A leftover of /tmp is not kept by a busy runner: removeAll leaves it when a process of the account holds it.
    if (c.id !== 'tmp' && (c.runner ? busy.has(c.root) : accountBusy)) { skip(c.root, 'busy'); continue; }
    if (AGE_BASED.has(c.id) && noatime.some((m) => under(c.path, m))) { skip(c.root, 'noatime'); continue; }
    const go = {
      temp: () => now - c.lastChange >= TEMP_QUIET_MS,
      tmp: () => now - c.lastChange >= TMP_QUIET_MS,
      tools: () => now - c.lastUse >= TOOL_IDLE_DAYS * DAY_MS,
      gone: () => now - c.lastChange >= GONE_QUIET_DAYS * DAY_MS,
      browsers: () => c.rank < highest.get(c.group) && now - c.lastUse >= CACHE_IDLE_DAYS * DAY_MS,
      grype: () => c.rank < highest.get(c.group) && now - c.lastUse >= CACHE_IDLE_DAYS * DAY_MS,
    }[c.id];
    if (go()) remove.push(c);
  }
  return { remove, skipped };
}

// Why a planned path may no longer be removed (a job may have swapped it, or a folder above it, for a link), or null.
function recheck(fs, c, uid) {
  if (!RUNNER_IDS.has(c.id) && !AGE_BASED.has(c.id) && c.id !== 'tmp') return 'EPATH';
  if (typeof c.path !== 'string' || typeof c.root !== 'string' || !isAbsolute(c.path) || !c.path.startsWith(`${c.root}/`)) return 'EPATH';
  const st = fs.lstatSync(c.path);
  if (st.isSymbolicLink()) return 'ELINK';
  if (st.uid !== uid) return 'EOWNER';
  if (st.dev !== c.dev) return 'EXDEV';
  if (fs.realpathSync(dirname(c.path)) !== dirname(c.path)) return 'ELINK';
  return null;
}

const codeOf = (err) => (typeof err?.code === 'string' ? err.code : 'EUNKNOWN');

// The programs, working folders and open files of the running account's processes (/proc/<pid>/exe, cwd and fd/*,
// ` (deleted)` cut),
// or null when the list of processes cannot be read. Another account's processes are passed over, and so is a link
// that cannot be read (the process gone, or one of another namespace the system hides even from its own account).
function liveFolders(fs, procDir, uid) {
  let pids;
  try { pids = fs.readdirSync(procDir); } catch { return null; }
  const out = [];
  for (const pid of pids) {
    if (!/^\d+$/.test(pid)) continue;
    let mine;
    try { mine = fs.lstatSync(join(procDir, pid)).uid === uid; } catch { continue; }
    if (!mine) continue;
    let fds = [];
    try { fds = fs.readdirSync(join(procDir, pid, 'fd')).map((n) => join('fd', n)); } catch { /* see above */ }
    for (const link of ['exe', 'cwd', ...fds]) {
      try { out.push(fs.readlinkSync(join(procDir, pid, link)).replace(/ \(deleted\)$/, '')); } catch { /* see above */ }
    }
  }
  return out;
}

// Removes one unit bottom-up, by hand rather than with rmSync: each entry is read with lstat and never followed (a
// link is unlinked as itself), and an entry on another device than the unit (a disk mounted inside) is noted EXDEV
// and left in place with its parents. Returns the bytes really freed (a file's blocks count only when its last link
// goes) and whether the whole unit is gone.
function removeTree(fs, path, dev, errors) {
  let freed = 0;
  const rm = (p) => {
    try {
      const st = fs.lstatSync(p);
      if (st.dev !== dev) { errors.push({ path: p, code: 'EXDEV' }); return false; }
      if (st.isDirectory()) {
        let whole = true;
        for (const name of fs.readdirSync(p)) if (!rm(join(p, name))) whole = false;
        if (!whole) return false;
        fs.rmdirSync(p);
        freed += st.blocks * 512;
        return true;
      }
      fs.unlinkSync(p);
      if (st.nlink <= 1) freed += st.blocks * 512;
      return true;
    } catch (err) {
      errors.push({ path: p, code: codeOf(err) });
      return false;
    }
  };
  const whole = rm(path);
  return { freed, whole };
}

// Removes the planned units, each checked again right before. A runner that took a job since the plan keeps all its
// units (isBusy is asked once, before its first one); likewise the account's browsers and bases (isAccountBusy,
// asked once). A unit holding a mount point (mountPoints: the machine's mount paths), or the program or working folder
// of a process of the running account (procDir, read once per pass), is left whole (EBUSY). Safe by
// default: without an answer a runner and the account count as busy, without the list of mount points nothing
// is removed (EMOUNTS), and without the list of processes every unit is left (EBUSY). An error is noted and the pass goes on, never retried; a unit notes at most ERRORS_PER_UNIT
// errors, then one EMORE entry with the count of the rest. A unit only partly removed is reported with
// `partial: true`; bytes are always the room really freed.
export function removeAll(items, { fs = nodeFs, uid = process.getuid(), isBusy = () => true, isAccountBusy = () => true, mountPoints, procDir = '/proc' } = {}) {
  const removed = [];
  const errors = [];
  const skipped = [];
  const answers = new Map();
  const ask = (key, fn, arg) => {
    if (!answers.has(key)) {
      let b = true;
      try { b = Boolean(fn(arg)); } catch { b = true; }
      answers.set(key, b);
    }
    return answers.get(key);
  };
  const noted = new Set();
  let live;
  for (const c of items) {
    const busy = c.id === 'tmp' ? false : c.runner ? ask(`runner:${c.root}`, isBusy, c.root) : ask('account', isAccountBusy);
    if (busy) {
      if (!noted.has(c.root)) { noted.add(c.root); skipped.push({ root: c.root, reason: 'busy' }); }
      continue;
    }
    try {
      const why = recheck(fs, c, uid);
      if (why) { errors.push({ path: c.path, code: why }); continue; }
    } catch (err) {
      errors.push({ path: c.path, code: codeOf(err) });
      continue;
    }
    if (!Array.isArray(mountPoints)) {
      errors.push({ path: c.path, code: 'EMOUNTS' });
      continue;
    }
    if (mountPoints.some((m) => typeof m === 'string' && (m === c.path || m.startsWith(`${c.path}/`)))) {
      errors.push({ path: c.path, code: 'EBUSY' });
      continue;
    }
    if (live === undefined) live = liveFolders(fs, procDir, uid);
    if (live === null || live.some((p) => p === c.path || p.startsWith(`${c.path}/`))) {
      errors.push({ path: c.path, code: 'EBUSY' });
      continue;
    }
    const mine = [];
    const { freed, whole } = removeTree(fs, c.path, c.dev, mine);
    errors.push(...mine.slice(0, ERRORS_PER_UNIT));
    if (mine.length > ERRORS_PER_UNIT) errors.push({ path: c.path, code: 'EMORE', more: mine.length - ERRORS_PER_UNIT });
    if (whole) removed.push({ id: c.id, path: c.path, bytes: freed });
    else if (freed > 0) removed.push({ id: c.id, path: c.path, bytes: freed, partial: true });
  }
  return { removed, errors, skipped };
}

// Room the owner's own home could win (older browser versions and vulnerability bases, whatever their age).
// Read-only: lstat and readdir only.
export function ownerDuplicates(home, { fs = nodeFs } = {}) {
  const units = cacheUnits(fs, home, null);
  const highest = new Map();
  for (const c of units) highest.set(c.group, Math.max(highest.get(c.group) ?? -Infinity, c.rank));
  let bytes = 0;
  let count = 0;
  for (const c of units) if (c.rank < highest.get(c.group)) { bytes += c.bytes; count += 1; }
  return { bytes, count };
}

// ---- Tick, trace and command line

// Free room of a disk in percent, rounded like df (used rounded up).
export function freePercent({ blocks, bfree, bavail }) {
  const used = Number(blocks) - Number(bfree);
  const room = used + Number(bavail);
  if (!Number.isFinite(room) || room <= 0) return null;
  return 100 - Math.ceil((used * 100) / room);
}

// Which pass to run now, if any, and the state to keep. Pure. Nothing without an approved list. Under CLEANUP_LOW %
// free: one `low` pass per drop (lowDone is cleared once the room is back), at any hour. Between NIGHT_HOUR and
// NIGHT_END_HOUR (local): one `nightly` pass a night; a missed night waits for the next one, never in daylight. A `low`
// pass that falls when the night pass is due counts as it.
export function decideRun({ hour, today, state, free, approved }) {
  const next = {
    lastNightly: typeof state?.lastNightly === 'string' ? state.lastNightly : null,
    lowDone: state?.lowDone === true,
  };
  if (!Number.isInteger(approved) || approved < 1) return { run: null, state: next };
  const known = typeof free === 'number' && Number.isFinite(free);
  const low = known && free < CLEANUP_LOW;
  if (known && !low) next.lowDone = false;
  const nightDue = Number.isInteger(hour) && hour >= NIGHT_HOUR && hour < NIGHT_END_HOUR
    && typeof today === 'string' && next.lastNightly !== today;
  if (low && !next.lowDone) {
    next.lowDone = true;
    if (nightDue) next.lastNightly = today;
    return { run: 'low', state: next };
  }
  if (nightDue) {
    next.lastNightly = today;
    return { run: 'nightly', state: next };
  }
  return { run: null, state: next };
}

// The runner folders among `dirs` that run a job now: a process named Runner.Worker whose program lies inside the
// folder or inside the folder its `bin` leads to (since #748 a link to the shared copy of the runner software, which
// /proc shows resolved), same rule as job_running in dev-server.sh. Every runner on one shared copy is thus busy while
// any job runs on it. A Runner.Worker of the running account whose program cannot be read (other than gone) makes
// every runner busy; another account's is passed over.
export function busyRunners(procDir, dirs, { fs = nodeFs, uid = process.getuid() } = {}) {
  const busy = new Set();
  const roots = dirs.filter((d) => typeof d === 'string' && d !== '').map((d) => {
    let bin;
    try { bin = fs.realpathSync(join(d, 'bin')); } catch { bin = join(d, 'bin'); }
    return { d, prefixes: [`${d}/`, `${bin}/`] };
  });
  let pids = [];
  try { pids = fs.readdirSync(procDir); } catch { return busy; }
  for (const pid of pids) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      if (fs.readFileSync(join(procDir, pid, 'comm'), 'utf8').trim() !== 'Runner.Worker') continue;
    } catch { continue; }
    let exe;
    try {
      exe = fs.readlinkSync(join(procDir, pid, 'exe')).replace(/ \(deleted\)$/, '');
    } catch (err) {
      if (err?.code === 'ENOENT') continue;
      let mine = false;
      try { mine = fs.lstatSync(join(procDir, pid)).uid === uid; } catch { mine = false; }
      if (mine) for (const r of roots) busy.add(r.d);
      continue;
    }
    for (const r of roots) if (r.prefixes.some((p) => exe.startsWith(p))) busy.add(r.d);
  }
  return busy;
}

// Whether a check pass holds the machine (issue #740): the lock file is opened read-only here (never created, never
// through a link) and flock tries it by descriptor, as tryLock in machine-turn.mjs does; `flock -n <path>` would open
// it with O_CREAT, which a sticky folder refuses to another account (fs.protected_regular). flock answering 1 means
// busy. A missing or odd lock file, a missing flock or any other failure means no check pass. The cleanup never keeps
// that lock: the descriptor is closed right after.
export function machineHeld(lockPath, { spawnSync = nodeSpawnSync, fs = nodeFs } = {}) {
  if (typeof lockPath !== 'string' || !isAbsolute(lockPath)) return false;
  let fd;
  try {
    fd = fs.openSync(lockPath, nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW | nodeFs.constants.O_NONBLOCK);
    if (!fs.fstatSync(fd).isFile()) return false;
    const r = spawnSync('flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd], timeout: 60_000 });
    if (!r || r.error) return false;
    return r.status === 1;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ }
  }
}

// Mount table lines (/proc/self/mounts): the mount path with its octal escapes (\040 space, \011 tab, \012 newline,
// \134 backslash) decoded, and its options.
function mountTable(text) {
  const decode = (s) => s.replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
  return String(text).split('\n').map((l) => l.split(' ')).filter((f) => f.length >= 4 && f[1] !== '')
    .map((f) => ({ path: decode(f[1]), options: f[3].split(',') }));
}

export const mountPaths = (text) => mountTable(text).map((m) => m.path);
export const noatimeMounts = (text) => mountTable(text).filter((m) => m.options.includes('noatime')).map((m) => m.path);

const { O_RDONLY, O_WRONLY, O_CREAT, O_EXCL, O_APPEND, O_NOFOLLOW } = nodeFs.constants;

// JSON of a file of the trace folder, never through a link; null when absent or unreadable.
function readOwn(fs, path) {
  let fd;
  try {
    fd = fs.openSync(path, O_RDONLY | O_NOFOLLOW);
    return JSON.parse(fs.readFileSync(fd, 'utf8'));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ }
  }
}

// Writes a file of the trace folder whole: a new temporary file (never through a link), then a rename.
function writeWhole(fs, dir, name, data, mode) {
  const tmp = join(dir, `.${name}.${process.pid}.tmp`);
  try { fs.unlinkSync(tmp); } catch { /* none */ }
  const fd = fs.openSync(tmp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, mode);
  try {
    fs.writeSync(fd, data);
    fs.fchmodSync(fd, mode);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, join(dir, name));
}

// The trace, opened for appending (never through a link). Throws when it cannot be written.
function openTrace(fs, dir) {
  const fd = fs.openSync(join(dir, 'trace.jsonl'), O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW, 0o600);
  try {
    fs.fchmodSync(fd, 0o600);
  } catch (err) {
    fs.closeSync(fd);
    throw err;
  }
  return fd;
}

function writeTrace(fs, fd, line) {
  try {
    fs.writeSync(fd, `${JSON.stringify(line)}\n`);
  } finally {
    fs.closeSync(fd);
  }
}

const appendTrace = (fs, dir, line) => writeTrace(fs, openTrace(fs, dir), line);

// The settings file written by root: JSON only, with the account and an absolute trace folder; throws otherwise.
function readConf(fs, path) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('settings file: absolute path expected');
  const conf = JSON.parse(fs.readFileSync(path, 'utf8'));
  if (!conf || typeof conf !== 'object' || Array.isArray(conf)) throw new Error('settings file: object expected');
  if (typeof conf.account !== 'string' || conf.account === '') throw new Error('settings file: no account');
  if (typeof conf.traceDir !== 'string' || !isAbsolute(conf.traceDir)) throw new Error('settings file: no trace folder');
  return conf;
}

const absOr = (p, fallback) => (typeof p === 'string' && isAbsolute(p) ? p : fallback);

// Inventory and plan of one account. Unreadable mounts: every place counts as noatime and removal gets no mount
// points (removeAll then removes nothing).
function survey(conf, { fs, uid, now, approved }) {
  const procDir = absOr(conf.procDir, '/proc');
  const dirs = (Array.isArray(conf.runners) ? conf.runners : []).map((r) => anchored(fs, r?.dir)).filter(Boolean);
  let mountPoints;
  let noatime = ['/'];
  try {
    const text = fs.readFileSync(absOr(conf.mounts, '/proc/self/mounts'), 'utf8');
    mountPoints = mountPaths(text);
    noatime = noatimeMounts(text);
  } catch { /* unknown: see above */ }
  const busy = busyRunners(procDir, dirs, { fs, uid });
  const found = inventory(conf, { fs, uid });
  const planned = plan({ candidates: found.candidates, now, approved, busy, accountBusy: busy.size > 0, noatime });
  return { procDir, dirs, mountPoints, remove: planned.remove, skipped: [...found.skipped, ...planned.skipped] };
}

function tick(conf, { fs, uid, now, hour, today, spawnSync, statfs }) {
  const dir = conf.traceDir;
  const old = readOwn(fs, join(dir, 'state.json')) ?? {};
  let free = null;
  try { free = freePercent(statfs(conf.disk)); } catch { free = null; }
  // /tmp on a disk of its own (a tmpfs, issue #931): the lower free room of the two decides.
  const tmpDir = tmpDirOf(conf);
  let apart = false;
  try { apart = tmpDir !== null && fs.statSync(tmpDir).dev !== fs.statSync(conf.disk).dev; } catch { apart = false; }
  if (apart) {
    let tmpFree = null;
    try { tmpFree = freePercent(statfs(tmpDir)); } catch { tmpFree = null; }
    if (tmpFree !== null && (free === null || tmpFree < free)) free = tmpFree;
  }
  const d = decideRun({ now, hour, today, state: old, free, approved: conf.approved });
  const at = Math.floor(now / 1000);
  let deferredOn = typeof old.deferredOn === 'string' ? old.deferredOn : null;
  const keep = (state) => {
    const next = deferredOn ? { ...state, deferredOn } : state;
    if (JSON.stringify(next) !== JSON.stringify(old)) writeWhole(fs, dir, 'state.json', JSON.stringify(next), 0o600);
  };
  if (d.run === null) { keep(d.state); return 0; }
  // A check pass holds the machine: nothing is decided, the pass is asked again on the next tick (noted once a day).
  if (machineHeld(conf.machineLock, { spawnSync, fs })) {
    if (deferredOn !== today) {
      appendTrace(fs, dir, { at, kind: 'deferred', pass: d.run, removed: [], freed: 0, errors: [], skipped: [] });
      deferredOn = today;
    }
    keep({ lastNightly: typeof old.lastNightly === 'string' ? old.lastNightly : null, lowDone: old.lowDone === true });
    return 0;
  }
  // The pass is recorded as done and its trace opened before anything goes: a failure here removes nothing, and a
  // pass that removed files is never run again on every tick.
  keep(d.state);
  const fd = openTrace(fs, dir);
  let line;
  try {
    const s = survey(conf, { fs, uid, now, approved: conf.approved });
    const out = removeAll(s.remove, {
      fs,
      uid,
      isBusy: (root) => busyRunners(s.procDir, [root], { fs, uid }).has(root),
      isAccountBusy: () => busyRunners(s.procDir, s.dirs, { fs, uid }).size > 0,
      mountPoints: s.mountPoints,
      procDir: s.procDir,
    });
    const freed = out.removed.reduce((n, r) => n + r.bytes, 0);
    line = { at, kind: d.run, removed: out.removed, freed, errors: out.errors, skipped: [...s.skipped, ...out.skipped] };
  } catch (err) {
    writeTrace(fs, fd, { at, kind: d.run, removed: [], freed: 0, errors: [{ path: dir, code: codeOf(err) }], skipped: [] });
    throw err;
  }
  writeTrace(fs, fd, line);
  writeWhole(fs, dir, 'last.json', JSON.stringify({ at, freed: line.freed }), 0o644);
  return 0;
}

// What a pass would remove now if the whole list were approved, by place. Removes nothing.
function dryRun(conf, { fs, uid, now, stdout }) {
  const s = survey(conf, { fs, uid, now, approved: LIST_VERSION });
  const locations = LOCATIONS.map((l) => {
    const units = s.remove.filter((c) => c.id === l.id);
    return { id: l.id, label: l.label, since: l.since, count: units.length, bytes: units.reduce((n, c) => n + c.bytes, 0), items: units.map((c) => c.name) };
  });
  const total = locations.reduce((n, l) => n + l.bytes, 0);
  stdout.write(`${JSON.stringify({ locations, total, skipped: s.skipped })}\n`);
  appendTrace(fs, conf.traceDir, { at: Math.floor(now / 1000), kind: 'dry', removed: [], freed: 0, errors: [], skipped: s.skipped });
  return 0;
}

// `node server-cleanup.mjs <cmd> <arg>`: 0 done, 2 refused, 1 failure. dry-run and tick run only as the settings
// file's account and never as root; measure-owner never as root.
export async function main(argv, deps) {
  const { uid, user, fs = nodeFs, stdout, stderr = process.stderr } = deps;
  const [cmd, arg] = argv;
  const fail = (msg) => { stderr.write(`server-cleanup: ${msg}\n`); return 1; };
  if (cmd === 'version') { stdout.write(`${LIST_VERSION}\n`); return 0; }
  if (cmd === 'measure-owner') {
    if (uid === 0 || !Number.isInteger(uid)) return 2;
    if (typeof arg !== 'string' || !isAbsolute(arg)) return fail('measure-owner <home>');
    stdout.write(`${JSON.stringify(ownerDuplicates(arg, { fs }))}\n`);
    return 0;
  }
  if (cmd !== 'tick' && cmd !== 'dry-run') return fail('commands: tick, dry-run, measure-owner, version');
  if (uid === 0 || !Number.isInteger(uid)) return 2;
  let conf;
  try { conf = readConf(fs, arg); } catch (err) { return fail(err?.message ?? 'settings file'); }
  if (user !== conf.account) return 2;
  try {
    return cmd === 'tick' ? tick(conf, { ...deps, fs }) : dryRun(conf, { ...deps, fs });
  } catch (err) {
    return fail(`${cmd}: ${codeOf(err)}`);
  }
}

const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function runDirectly() {
  try {
    return Boolean(process.argv[1]) && nodeFs.realpathSync(process.argv[1]) === nodeFs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (runDirectly()) {
  const d = new Date();
  let user = null;
  try { user = userInfo().username; } catch { user = null; }
  main(process.argv.slice(2), {
    uid: process.getuid(), user, now: d.getTime(), hour: d.getHours(), today: localDay(d), fs: nodeFs,
    spawnSync: nodeSpawnSync, stdout: process.stdout, stderr: process.stderr, statfs: (p) => nodeFs.statfsSync(p),
  }).then((code) => { process.exitCode = code; }, () => { process.exitCode = 1; });
}
