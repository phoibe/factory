// Automatic cleanup of the dev server (issue #749): a closed list of places, measured and removed by the code
// account or the key account itself, never root, never the owner. The server also runs the owner's real trading
// stack, so every step is conservative: links are never followed nor entered, a walk never leaves its device, only
// folders owned by the running account are listed, and each path is checked again right before it is removed.
// Dependency-free on purpose: root downloads this one file to the server (hash pinned).
import * as nodeFs from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';

// Version of the closed list. A place is removed only once the owner approved a version >= its `since`.
export const LIST_VERSION = 1;

export const LOCATIONS = [
  { id: 'temp', since: 1, label: 'Fichiers temporaires des runners' },
  { id: 'tools', since: 1, label: 'Outils téléchargés par les runners et plus utilisés' },
  { id: 'gone', since: 1, label: 'Dossiers de travail de projets retirés du serveur' },
  { id: 'browsers', since: 1, label: 'Anciennes versions des navigateurs de test' },
  { id: 'grype', since: 1, label: 'Anciennes bases de vulnérabilités' },
];

export const TEMP_QUIET_MS = 3_600_000;
export const TOOL_IDLE_DAYS = 7;
export const CACHE_IDLE_DAYS = 30;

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

// Everything of the closed list found for one account (conf.runners[].dir, conf.home), owned by `uid`.
// `gone` is skipped for a runner (reason `conf`) when installedRepos is empty or misses the runner's own repo: a bad
// settings file would otherwise make every work folder look gone.
export function inventory(conf, { fs = nodeFs, uid = process.getuid() } = {}) {
  const candidates = [];
  const skipped = [];
  const installed = Array.isArray(conf.installedRepos) ? conf.installedRepos.filter((r) => typeof r === 'string').map((r) => r.toLowerCase()) : [];
  for (const runner of Array.isArray(conf.runners) ? conf.runners : []) {
    const dir = anchored(fs, runner?.dir);
    const rst = dir && realDir(fs, dir, uid);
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
    if (!own || !installed.includes(own)) {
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
    if (c.runner ? busy.has(c.root) : accountBusy) { skip(c.root, 'busy'); continue; }
    if (AGE_BASED.has(c.id) && noatime.some((m) => under(c.path, m))) { skip(c.root, 'noatime'); continue; }
    const go = {
      temp: () => now - c.lastChange >= TEMP_QUIET_MS,
      tools: () => now - c.lastUse >= TOOL_IDLE_DAYS * DAY_MS,
      gone: () => true,
      browsers: () => c.rank < highest.get(c.group) && now - c.lastUse >= CACHE_IDLE_DAYS * DAY_MS,
      grype: () => c.rank < highest.get(c.group) && now - c.lastUse >= CACHE_IDLE_DAYS * DAY_MS,
    }[c.id];
    if (go()) remove.push(c);
  }
  return { remove, skipped };
}

// Why a planned path may no longer be removed (a job may have swapped it, or a folder above it, for a link), or null.
function recheck(fs, c, uid) {
  if (!RUNNER_IDS.has(c.id) && !AGE_BASED.has(c.id)) return 'EPATH';
  if (typeof c.path !== 'string' || typeof c.root !== 'string' || !isAbsolute(c.path) || !c.path.startsWith(`${c.root}/`)) return 'EPATH';
  const st = fs.lstatSync(c.path);
  if (st.isSymbolicLink()) return 'ELINK';
  if (st.uid !== uid) return 'EOWNER';
  if (st.dev !== c.dev) return 'EXDEV';
  if (fs.realpathSync(dirname(c.path)) !== dirname(c.path)) return 'ELINK';
  return null;
}

const codeOf = (err) => (typeof err?.code === 'string' ? err.code : 'EUNKNOWN');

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
// asked once). A unit holding a mount point (mountPoints: the machine's mount paths) is left whole (EBUSY). An error
// is noted and the pass goes on, never retried. A unit only partly removed is reported with `partial: true`; bytes
// are always the room really freed.
export function removeAll(items, { fs = nodeFs, uid = process.getuid(), isBusy = () => true, isAccountBusy = () => false, mountPoints = [] } = {}) {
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
  for (const c of items) {
    const busy = c.runner ? ask(`runner:${c.root}`, isBusy, c.root) : ask('account', isAccountBusy);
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
    if (mountPoints.some((m) => typeof m === 'string' && (m === c.path || m.startsWith(`${c.path}/`)))) {
      errors.push({ path: c.path, code: 'EBUSY' });
      continue;
    }
    const { freed, whole } = removeTree(fs, c.path, c.dev, errors);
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
