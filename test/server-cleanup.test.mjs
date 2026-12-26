import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as realFs from 'node:fs';
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, symlinkSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import {
  LIST_VERSION, LOCATIONS, TEMP_QUIET_MS, TMP_QUIET_MS, TOOL_IDLE_DAYS, CACHE_IDLE_DAYS,
  measure, inventory, plan, removeAll, ownerDuplicates,
  CLEANUP_LOW, NIGHT_END_HOUR, freePercent, decideRun, busyRunners, machineHeld, noatimeMounts, mountPaths, main,
} from '../scripts/server-cleanup.mjs';

const NOW = Date.parse('2026-12-10T03:00:00Z');
const DAY = 86_400_000;
const OLD = NOW - 365 * DAY;
const uid = process.getuid();

const fresh = () => mkdtempSync(join(tmpdir(), 'server-cleanup-'));
const sec = (ms) => ms / 1000;

// Writes a file (parents made) with the given access and change times.
function put(path, { atime = OLD, mtime = OLD, size = 100 } = {}) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, 'x'.repeat(size));
  utimesSync(path, sec(atime), sec(mtime));
  return path;
}

// Sets a folder's own times (after its content was written).
const touchDir = (path, ms) => utimesSync(path, sec(ms), sec(ms));

// Disk use of a tree, each inode once, never following links.
function du(path, seen = new Set()) {
  const st = lstatSync(path);
  const key = `${st.dev}:${st.ino}`;
  let total = seen.has(key) ? 0 : st.blocks * 512;
  seen.add(key);
  if (st.isDirectory()) for (const name of readdirSync(path)) total += du(join(path, name), seen);
  return total;
}

// A runner dir under a fresh tree, plus a home.
function server() {
  const base = fresh();
  const home = join(base, 'home');
  const runner = join(base, 'runners', 'r1');
  mkdirSync(join(runner, '_work'), { recursive: true });
  mkdirSync(join(home, '.cache'), { recursive: true });
  return { base, home, runner, conf: { home, runners: [{ dir: runner, repo: 'prive' }], installedRepos: ['prive', 'autre'] } };
}

const plain = { busy: new Set(), accountBusy: false, noatime: [], approved: 1, now: NOW };
const scan = (conf) => inventory(conf, { fs: realFs, uid });
const removePaths = (conf, extra = {}) => plan({ ...plain, ...extra, candidates: scan(conf).candidates }).remove.map((c) => c.path).sort();

test('the closed list is version 2 with six places, the leftovers of /tmp new in 2', () => {
  assert.deepEqual(LOCATIONS.map((l) => `${l.id}@${l.since}`), ['temp@1', 'tools@1', 'gone@1', 'browsers@1', 'grype@1', 'tmp@2']);
  assert.equal(Math.max(...LOCATIONS.map((l) => l.since)), LIST_VERSION);
  assert.equal(LIST_VERSION, 2);
  assert.equal(TMP_QUIET_MS, DAY);
  for (const l of LOCATIONS) assert.ok(typeof l.label === 'string' && l.label.length > 0);
  assert.equal(TEMP_QUIET_MS, 3_600_000);
  assert.equal(TOOL_IDLE_DAYS, 7);
  assert.equal(CACHE_IDLE_DAYS, 30);
});

test('a runner listed twice in the settings is looked at once', () => {
  const { runner, conf } = server();
  put(join(runner, '_work/_tool/node/18.0.0/x64/bin/node'), { atime: NOW - 8 * DAY });
  const twice = { ...conf, runners: [conf.runners[0], { dir: runner, repo: 'prive' }, { dir: `${runner}/`, repo: 'prive' }] };
  const found = scan(twice).candidates;
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.deepEqual(removePaths(twice), [join(runner, '_work/_tool/node/18.0.0')]);
});

test('a tool unused for 8 days goes, one used 2 days ago stays', () => {
  const { runner, conf } = server();
  put(join(runner, '_work/_tool/node/18.0.0/x64/bin/node'), { atime: NOW - 8 * DAY });
  put(join(runner, '_work/_tool/node/22.0.0/x64/bin/node'), { atime: NOW - 2 * DAY, mtime: NOW - 60 * DAY });
  assert.deepEqual(removePaths(conf), [join(runner, '_work/_tool/node/18.0.0')]);
});

test('a browser unused for 31 days goes, one used last week and the newest stay', () => {
  const { home, conf } = server();
  const pw = join(home, '.cache/ms-playwright');
  put(join(pw, 'chromium-1100/chrome'), { atime: NOW - 31 * DAY });
  put(join(pw, 'chromium-1150/chrome'), { atime: NOW - 7 * DAY });
  put(join(pw, 'chromium-1200/chrome'), { atime: NOW - 90 * DAY });
  const db = join(home, '.cache/grype/db');
  put(join(db, '4/vulnerability.db'), { atime: NOW - 40 * DAY });
  put(join(db, '5/vulnerability.db'), { atime: NOW - 40 * DAY });
  assert.deepEqual(removePaths(conf), [join(pw, 'chromium-1100'), join(db, '4')].sort());
});

test('last use is the newest file read, never the download date', () => {
  const { runner, conf } = server();
  put(join(runner, '_work/_tool/go/1.20.0/x64/bin/go'), { atime: NOW - 1 * DAY, mtime: NOW - 60 * DAY });
  put(join(runner, '_work/_tool/go/1.20.0/x64.complete'), { atime: NOW - 60 * DAY, mtime: NOW - 60 * DAY });
  const c = scan(conf).candidates.find((x) => x.id === 'tools');
  assert.equal(c.lastUse, NOW - 1 * DAY);
  assert.deepEqual(removePaths(conf), []);
});

test('temp files go only once quiet for an hour', () => {
  const { runner, conf } = server();
  put(join(runner, '_work/_temp/a'), { mtime: NOW - 2 * 3_600_000 });
  put(join(runner, '_work/_temp/b'), { mtime: NOW - 10 * 60_000 });
  put(join(runner, '_work/_temp/c/inner'), { mtime: NOW - 5 * 60_000 });
  touchDir(join(runner, '_work/_temp/c'), NOW - 3 * 3_600_000);
  assert.deepEqual(removePaths(conf), [join(runner, '_work/_temp/a')]);
});

test('the work folder of an installed project is never a candidate', () => {
  const { runner, conf } = server();
  for (const d of ['prive', 'Autre', 'ancien', '_temp/t', '_tool/node/1.0.0', '_actions/x']) put(join(runner, '_work', d, 'f'));
  for (const d of ['_diag', 'bin', 'externals']) put(join(runner, d, 'f'));
  const { candidates } = scan(conf);
  const gone = candidates.filter((c) => c.id === 'gone').map((c) => c.path);
  assert.deepEqual(gone, [join(runner, '_work/ancien')]);
  // Only the units of the closed list: never _temp, _tool, _actions, _diag, bin, externals nor an installed project.
  assert.deepEqual(candidates.map((c) => c.path).sort(), ['_temp/t', '_tool/node/1.0.0', 'ancien'].map((d) => join(runner, '_work', d)).sort());
  assert.ok(candidates.every((c) => c.runner && c.root === runner));
});

test('an empty or incomplete installed list skips the gone place', () => {
  for (const installedRepos of [[], ['autre']]) {
    const { runner, conf } = server();
    put(join(runner, '_work/ancien/f'));
    put(join(runner, '_work/prive/f'));
    const { candidates, skipped } = inventory({ ...conf, installedRepos }, { fs: realFs, uid });
    assert.equal(candidates.filter((c) => c.id === 'gone').length, 0);
    assert.ok(skipped.some((s) => s.root === runner && s.reason === 'conf'));
  }
});

test('a runner without a repo of its own (organisation runner) skips the gone place', () => {
  for (const repo of [undefined, '', null]) {
    const { runner, conf } = server();
    put(join(runner, '_work/ancien/f'));
    const { candidates, skipped } = inventory({ ...conf, runners: [{ dir: runner, repo }] }, { fs: realFs, uid });
    assert.equal(candidates.filter((c) => c.id === 'gone').length, 0, String(repo));
    assert.ok(skipped.some((s) => s.root === runner && s.reason === 'conf'), String(repo));
  }
});

test('an installed list marked incomplete (an organisation runner on the server) skips the gone place everywhere', () => {
  const { runner, conf } = server();
  put(join(runner, '_work/ancien/f'));
  const { candidates, skipped } = inventory({ ...conf, installedReposComplete: false }, { fs: realFs, uid });
  assert.equal(candidates.filter((c) => c.id === 'gone').length, 0);
  assert.ok(skipped.some((s) => s.root === runner && s.reason === 'conf'));
  // Other places of that runner are still looked at.
  put(join(runner, '_work/_temp/t'));
  assert.ok(inventory({ ...conf, installedReposComplete: false }, { fs: realFs, uid }).candidates.some((c) => c.id === 'temp'));
});

test('a work folder of a project no longer installed goes only once unchanged for 30 days', () => {
  const { runner, conf } = server();
  put(join(runner, '_work/ancien/f'), { mtime: NOW - 31 * DAY });
  touchDir(join(runner, '_work/ancien'), NOW - 31 * DAY);
  // A renamed project still in use: its folder changed yesterday.
  put(join(runner, '_work/renomme/f'), { mtime: NOW - DAY });
  touchDir(join(runner, '_work/renomme'), NOW - 40 * DAY);
  assert.deepEqual(removePaths(conf), [join(runner, '_work/ancien')]);
});

test('a busy runner keeps everything, a busy account keeps its browsers and bases', () => {
  const base = fresh();
  const home = join(base, 'home');
  const a = join(base, 'a');
  const b = join(base, 'b');
  for (const r of [a, b]) {
    put(join(r, '_work/_temp/old'));
    put(join(r, '_work/_tool/node/1.0.0/bin/node'));
    put(join(r, '_work/ancien/f'));
  }
  put(join(home, '.cache/ms-playwright/chromium-1/x'));
  put(join(home, '.cache/ms-playwright/chromium-2/x'));
  put(join(home, '.cache/grype/db/1/x'));
  put(join(home, '.cache/grype/db/2/x'));
  const conf = { home, runners: [{ dir: a, repo: 'prive' }, { dir: b, repo: 'prive' }], installedRepos: ['prive'] };
  const { candidates } = scan(conf);

  const one = plan({ ...plain, candidates, busy: new Set([a]) });
  assert.ok(!one.remove.some((c) => c.root === a));
  assert.ok(one.remove.some((c) => c.root === b));
  assert.ok(one.skipped.some((s) => s.root === a && s.reason === 'busy'));
  assert.ok(one.remove.some((c) => c.id === 'browsers') && one.remove.some((c) => c.id === 'grype'));

  const all = plan({ ...plain, candidates, busy: new Set([a, b]), accountBusy: true });
  assert.ok(!all.remove.some((c) => c.id === 'browsers' || c.id === 'grype'));
  assert.equal(all.remove.length, 0);
});

test('a place newer than the approved version is never removed', () => {
  const { runner, home, conf } = server();
  put(join(runner, '_work/_temp/old'));
  put(join(runner, '_work/ancien/f'));
  put(join(home, '.cache/grype/db/1/x'));
  put(join(home, '.cache/grype/db/2/x'));
  const { candidates } = scan(conf);
  assert.ok(candidates.length >= 3);
  const out = plan({ ...plain, candidates, approved: 0 });
  assert.deepEqual(out.remove, []);
  for (const c of candidates) assert.ok(out.skipped.some((s) => s.root === c.root && s.reason === 'not-approved'), c.path);
});

test('places on a noatime disk are not judged by age', () => {
  const { runner, home, conf } = server();
  put(join(runner, '_work/_tool/node/1.0.0/bin/node'));
  put(join(runner, '_work/_temp/old'));
  put(join(home, '.cache/grype/db/1/x'));
  put(join(home, '.cache/grype/db/2/x'));
  const out = plan({ ...plain, candidates: scan(conf).candidates, noatime: [dirname(runner), home] });
  assert.deepEqual(out.remove.map((c) => c.id), ['temp']);
  assert.ok(out.skipped.some((s) => s.root === runner && s.reason === 'noatime'));
});

test('nothing outside the closed list is ever listed', () => {
  const { runner, home, conf } = server();
  put(join(home, '.cache/other/x'));
  put(join(home, 'atlas/cache/x'));
  put(join(runner, '_diag/x.log'));
  const { candidates } = scan(conf);
  for (const c of candidates) {
    for (const p of [join(home, '.cache/other'), join(home, 'atlas'), join(runner, '_diag')]) assert.ok(!c.path.startsWith(p), c.path);
  }
  assert.deepEqual(candidates, []);
});

test('files of another account are never listed', () => {
  const { runner, conf } = server();
  put(join(runner, '_work/_temp/old'));
  assert.deepEqual(inventory(conf, { fs: realFs, uid: uid + 1 }).candidates, []);
});

test('links are never followed', () => {
  const { base, runner, home, conf } = server();
  const outside = join(base, 'owner');
  const files = [put(join(outside, 'tool/bin/node')), put(join(outside, 'pw/chromium-1/x')), put(join(outside, 'pw/chromium-2/x'))];
  mkdirSync(join(runner, '_work/_tool/node'), { recursive: true });
  symlinkSync(join(outside, 'tool'), join(runner, '_work/_tool/node/16.0.0'));
  symlinkSync(join(outside, 'pw'), join(home, '.cache/ms-playwright'));
  symlinkSync(outside, join(runner, '_work/_temp'));
  const before = files.map((f) => lstatSync(f));
  const { candidates } = scan(conf);
  assert.deepEqual(candidates, []);
  const out = removeAll(plan({ ...plain, candidates }).remove, { fs: realFs, uid, isBusy: () => false, mountPoints: [] });
  assert.deepEqual(out.removed, []);
  files.forEach((f, i) => assert.deepEqual(lstatSync(f), before[i]));
});

test('a link at the runner or work folder is not entered', () => {
  const base = fresh();
  const outside = join(base, 'owner');
  put(join(outside, '_work/_temp/old'));
  put(join(outside, 'w/_temp/old'));
  const linked = join(base, 'linked');
  symlinkSync(outside, linked);
  const real = join(base, 'real');
  mkdirSync(real);
  symlinkSync(join(outside, 'w'), join(real, '_work'));
  const conf = { home: join(base, 'nohome'), runners: [{ dir: linked, repo: 'prive' }, { dir: real, repo: 'prive' }], installedRepos: ['prive'] };
  assert.deepEqual(scan(conf).candidates, []);
});

test('a candidate swapped for a link before removal is not followed', () => {
  const { base, runner, conf } = server();
  const outside = join(base, 'owner');
  const precious = put(join(outside, 'precious'));
  put(join(runner, '_work/_temp/a/f'));
  put(join(runner, '_work/_temp/b/f'));
  touchDir(join(runner, '_work/_temp/a'), OLD);
  touchDir(join(runner, '_work/_temp/b'), OLD);
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove.sort((x, y) => x.path.localeCompare(y.path));
  assert.equal(list.length, 2);
  const swapped = list[0].path;
  renameSync(swapped, join(base, 'moved'));
  symlinkSync(outside, swapped);
  const before = lstatSync(precious);
  const out = removeAll(list, { fs: realFs, uid, isBusy: () => false, mountPoints: [] });
  assert.deepEqual(lstatSync(precious), before);
  assert.ok(out.errors.some((e) => e.path === swapped));
  assert.deepEqual(out.removed.map((r) => r.path), [list[1].path]);
  assert.ok(!existsSync(list[1].path));
});

// A fake /proc: each pid gets exe and cwd links (a missing one is left out).
function fakeProc(base, procs) {
  const proc = join(base, 'proc');
  for (const [pid, { exe, cwd }] of Object.entries(procs)) {
    mkdirSync(join(proc, pid), { recursive: true });
    if (exe) symlinkSync(exe, join(proc, pid, 'exe'));
    if (cwd) symlinkSync(cwd, join(proc, pid, 'cwd'));
  }
  return proc;
}

test('a unit a process of the account still runs from or works in is left whole', () => {
  const { base, runner, conf } = server();
  for (const v of ['1.0.0', '2.0.0', '3.0.0', '4.0.0']) put(join(runner, `_work/_tool/node/${v}/bin/node`));
  const tool = (v) => join(runner, `_work/_tool/node/${v}`);
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
  assert.equal(list.length, 4);
  const procDir = fakeProc(base, {
    10: { exe: `${tool('1.0.0')}/bin/node (deleted)`, cwd: '/' },
    11: { exe: '/usr/bin/bash', cwd: join(tool('2.0.0'), 'bin') },
    12: { exe: `${tool('3.0.0')}0/bin/node` },
  });
  mkdirSync(join(procDir, 'self'));
  const out = removeAll(list, { fs: realFs, uid, isBusy: () => false, mountPoints: [], procDir });
  assert.deepEqual(out.removed.map((r) => r.path).sort(), [tool('3.0.0'), tool('4.0.0')]);
  for (const v of ['1.0.0', '2.0.0']) {
    assert.ok(existsSync(join(tool(v), 'bin/node')), v);
    assert.ok(out.errors.some((e) => e.path === tool(v) && e.code === 'EBUSY'), v);
  }
});

test("another account's process does not keep a unit, and an unreadable list of processes keeps everything", () => {
  const { base, runner, conf } = server();
  put(join(runner, '_work/_tool/node/1.0.0/bin/node'));
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
  const procDir = fakeProc(base, { 20: { exe: join(runner, '_work/_tool/node/1.0.0/bin/node') } });
  const other = { ...realFs, lstatSync: (p, o) => (p === join(procDir, '20') ? { ...realFs.lstatSync(p, o), uid: uid + 1 } : realFs.lstatSync(p, o)) };
  const none = removeAll(list, { fs: realFs, uid, isBusy: () => false, mountPoints: [], procDir: join(base, 'missing') });
  assert.deepEqual(none.removed, []);
  assert.ok(none.errors.length > 0);
  const out = removeAll(list, { fs: other, uid, isBusy: () => false, mountPoints: [], procDir });
  assert.deepEqual(out.removed.map((r) => r.path), [join(runner, '_work/_tool/node/1.0.0')]);
});

test('a real process started from a unit keeps it', async () => {
  const { runner, conf } = server();
  const bin = join(runner, '_work/_tool/node/18.0.0/x64/bin');
  mkdirSync(bin, { recursive: true });
  realFs.copyFileSync(process.execPath, join(bin, 'node'));
  realFs.chmodSync(join(bin, 'node'), 0o755);
  const child = spawn(join(bin, 'node'), ['-e', 'process.stdout.write("up"); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    await new Promise((resolve) => child.stdout.once('data', resolve));
    for (const p of [join(bin, 'node'), bin]) utimesSync(p, sec(OLD), sec(OLD));
    const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
    assert.equal(list.length, 1);
    const out = removeAll(list, { fs: realFs, uid, isBusy: () => false, mountPoints: [] });
    assert.deepEqual(out.removed, []);
    assert.ok(existsSync(join(bin, 'node')));
  } finally {
    child.kill();
  }
});

test('a candidate whose parent became a link is not removed', () => {
  const { base, runner, conf } = server();
  put(join(runner, '_work/_tool/node/1.0.0/bin/node'));
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
  assert.equal(list.length, 1);
  const copy = join(base, 'copy');
  put(join(copy, '1.0.0/bin/node'));
  renameSync(join(runner, '_work/_tool/node'), join(base, 'moved'));
  symlinkSync(copy, join(runner, '_work/_tool/node'));
  const out = removeAll(list, { fs: realFs, uid, isBusy: () => false, mountPoints: [] });
  assert.deepEqual(out.removed, []);
  assert.equal(out.errors.length, 1);
  assert.ok(existsSync(join(copy, '1.0.0/bin/node')));
});

// A /tmp of its own for the cleanup of an account: the conf's tmpDir.
function withTmp() {
  const s = server();
  const tmp = join(s.base, 'tmp');
  mkdirSync(tmp);
  return { ...s, tmp, conf: { ...s.conf, tmpDir: tmp } };
}
const tmpPlain = { ...plain, approved: 2 };

test('the leftovers of tests in /tmp go once unchanged for 24 h, only the closed list', () => {
  const { tmp, conf } = withTmp();
  const old = { mtime: NOW - 25 * DAY / 24, atime: NOW - 25 * DAY / 24 };
  const young = { mtime: NOW - 23 * DAY / 24, atime: NOW - 23 * DAY / 24 };
  const gone = ['playwright_chromiumdev_profile-a1', 'playwright-artifacts-b2', 'pip-unpack-c3', 'tmpd4'];
  for (const n of gone) { put(join(tmp, n, 'f'), old); touchDir(join(tmp, n), old.mtime); }
  put(join(tmp, 'pytest-of-runner/pytest-12/f'), old);
  touchDir(join(tmp, 'pytest-of-runner/pytest-12'), old.mtime);
  put(join(tmp, 'pytest-of-runner/notpytest/f'), old);
  put(join(tmp, 'playwright-artifacts-young/f'), young);
  put(join(tmp, 'foo/f'), old);
  put(join(tmp, 'tmpfile.txt'), old);
  put(join(tmp, '.X11-unix/f'), old);
  const expected = [...gone.map((n) => join(tmp, n)), join(tmp, 'pytest-of-runner/pytest-12'), join(tmp, 'tmpfile.txt')].sort();
  assert.deepEqual(removePaths(conf, tmpPlain), expected);
  // Before the owner approved version 2, /tmp is only watched.
  assert.deepEqual(removePaths(conf, plain), []);
});

test('a busy runner does not keep the leftovers of /tmp, an open file does', () => {
  const { base, runner, tmp, conf } = withTmp();
  const old = { mtime: NOW - 2 * DAY, atime: NOW - 2 * DAY };
  put(join(tmp, 'tmpaa/f'), old);
  const held = put(join(tmp, 'tmpbb/f'), old);
  for (const n of ['tmpaa', 'tmpbb']) touchDir(join(tmp, n), old.mtime);
  const list = plan({ ...tmpPlain, busy: new Set([runner]), accountBusy: true, candidates: scan(conf).candidates }).remove;
  assert.deepEqual(list.map((c) => c.path).sort(), [join(tmp, 'tmpaa'), join(tmp, 'tmpbb')]);
  const procDir = fakeProc(base, { 30: { exe: '/usr/bin/node', cwd: '/' } });
  mkdirSync(join(procDir, '30', 'fd'));
  symlinkSync(held, join(procDir, '30', 'fd', '7'));
  const out = removeAll(list, { fs: realFs, uid, isBusy: () => true, isAccountBusy: () => true, mountPoints: [], procDir });
  assert.deepEqual(out.removed.map((r) => r.path), [join(tmp, 'tmpaa')]);
  assert.ok(existsSync(held));
  assert.ok(out.errors.some((e) => e.path === join(tmp, 'tmpbb') && e.code === 'EBUSY'));
});

test("another account's files, links and other disks in /tmp are never listed", () => {
  const { base, tmp, conf } = withTmp();
  const old = { mtime: NOW - 2 * DAY, atime: NOW - 2 * DAY };
  const outside = put(join(base, 'elsewhere/tmpzz/f'), old);
  symlinkSync(dirname(outside), join(tmp, 'tmplink'));
  put(join(tmp, 'tmpmine/f'), old);
  touchDir(join(tmp, 'tmpmine'), old.mtime);
  const other = {
    ...realFs,
    lstatSync: (p, o) => {
      const st = realFs.lstatSync(p, o);
      if (p === join(tmp, 'tmpmine')) return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { uid: uid + 1 });
      return st;
    },
  };
  assert.deepEqual(inventory(conf, { fs: other, uid }).candidates.filter((c) => c.id === 'tmp'), []);
  assert.deepEqual(scan(conf).candidates.filter((c) => c.id === 'tmp').map((c) => c.path), [join(tmp, 'tmpmine')]);
  assert.ok(existsSync(outside));
});

test('a runner that takes a job after the plan keeps its files', () => {
  const base = fresh();
  const a = join(base, 'a');
  const b = join(base, 'b');
  for (const r of [a, b]) { put(join(r, '_work/_temp/x')); put(join(r, '_work/_temp/y')); }
  const conf = { home: join(base, 'home'), runners: [{ dir: a, repo: 'prive' }, { dir: b, repo: 'prive' }], installedRepos: ['prive'] };
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
  assert.equal(list.length, 4);
  const asked = [];
  const out = removeAll(list, { fs: realFs, uid, isBusy: (r) => { asked.push(r); return r === a; }, mountPoints: [] });
  assert.deepEqual(asked.sort(), [a, b]);
  assert.ok(existsSync(join(a, '_work/_temp/x')) && existsSync(join(a, '_work/_temp/y')));
  assert.deepEqual(out.removed.map((r) => r.path).sort(), [join(b, '_work/_temp/x'), join(b, '_work/_temp/y')]);
});

test('an error on one file does not stop the pass', () => {
  const { runner, conf } = server();
  for (const n of ['a', 'b', 'c']) put(join(runner, '_work/_temp', n));
  const stuck = join(runner, '_work/_temp/b');
  const fs = { ...realFs, unlinkSync: (p) => { if (p === stuck) throw Object.assign(new Error('denied'), { code: 'EACCES' }); return realFs.unlinkSync(p); } };
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
  const out = removeAll(list, { fs, uid, isBusy: () => false, mountPoints: [] });
  assert.deepEqual(out.errors, [{ path: stuck, code: 'EACCES' }]);
  assert.deepEqual(out.removed.map((r) => r.path).sort(), [join(runner, '_work/_temp/a'), join(runner, '_work/_temp/c')]);
  assert.ok(out.removed.every((r) => r.id === 'temp' && r.bytes > 0));
});

test('approval is a whole number, never a string', () => {
  const { runner, conf } = server();
  put(join(runner, '_work/_temp/old'));
  const { candidates } = scan(conf);
  for (const approved of ['1', 1.5, null, undefined, NaN]) {
    const out = plan({ ...plain, candidates, approved });
    assert.deepEqual(out.remove, [], String(approved));
    assert.ok(out.skipped.some((s) => s.reason === 'not-approved'));
  }
});

test('a temp entry that is itself a link is never listed', () => {
  const { base, runner, conf } = server();
  const target = put(join(base, 'owner/precious'));
  mkdirSync(join(runner, '_work/_temp'), { recursive: true });
  symlinkSync(dirname(target), join(runner, '_work/_temp/dir-link'));
  symlinkSync(target, join(runner, '_work/_temp/file-link'));
  put(join(runner, '_work/_temp/real'));
  assert.deepEqual(scan(conf).candidates.map((c) => c.path), [join(runner, '_work/_temp/real')]);
});

// A real fs where one path reports another device (a disk mounted there).
function otherDevAt(path) {
  return { ...realFs, lstatSync: (p, o) => {
    const st = realFs.lstatSync(p, o);
    return p === path ? Object.create(st, { dev: { value: st.dev + 1 } }) : st;
  } };
}

test('removal never enters another disk and keeps it with its parents', () => {
  const { runner, conf } = server();
  const unitDir = join(runner, '_work/_tool/node/1.0.0');
  put(join(unitDir, 'bin/node'));
  put(join(unitDir, 'lib/a'));
  const mounted = join(unitDir, 'lib/mnt');
  const inside = put(join(mounted, 'data'));
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
  assert.equal(list.length, 1);
  const out = removeAll(list, { fs: otherDevAt(mounted), uid, isBusy: () => false, mountPoints: [] });
  assert.ok(existsSync(inside));
  assert.ok(!existsSync(join(unitDir, 'bin')) && !existsSync(join(unitDir, 'lib/a')));
  assert.ok(out.errors.some((e) => e.path === mounted && e.code === 'EXDEV'));
  const done = out.removed.find((r) => r.path === unitDir);
  assert.ok(!done || (done.partial === true && done.bytes < list[0].bytes));
});

test('a unit holding a mount point is left whole', () => {
  const { runner, conf } = server();
  const unitDir = join(runner, '_work/_tool/node/1.0.0');
  put(join(unitDir, 'bin/node'));
  put(join(unitDir, 'lib/x'));
  put(join(runner, '_work/_temp/old'));
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
  const out = removeAll(list, { fs: realFs, uid, isBusy: () => false, mountPoints: ['/', join(unitDir, 'lib')] });
  assert.ok(existsSync(join(unitDir, 'bin/node')) && existsSync(join(unitDir, 'lib/x')));
  assert.deepEqual(out.errors, [{ path: unitDir, code: 'EBUSY' }]);
  assert.deepEqual(out.removed.map((r) => r.path), [join(runner, '_work/_temp/old')]);
});

test('the room won is what was really removed', () => {
  const { runner, conf } = server();
  const unitDir = join(runner, '_work/_tool/node/1.0.0');
  put(join(unitDir, 'bin/node'), { size: 9000 });
  const file = put(join(unitDir, 'lib/x'), { size: 5000 });
  linkSync(file, join(runner, 'kept-link'));
  const expected = du(unitDir) - realFs.statSync(file).blocks * 512;
  const out = removeAll(plan({ ...plain, candidates: scan(conf).candidates }).remove, { fs: realFs, uid, isBusy: () => false, mountPoints: [] });
  assert.deepEqual(out.removed.map((r) => [r.path, r.bytes]), [[unitDir, expected]]);
  assert.ok(existsSync(join(runner, 'kept-link')));
});

test('a busy account keeps its browsers and bases at removal time', () => {
  const { runner, home, conf } = server();
  put(join(home, '.cache/grype/db/1/x'));
  put(join(home, '.cache/grype/db/2/x'));
  put(join(home, '.cache/ms-playwright/chromium-1/x'));
  put(join(home, '.cache/ms-playwright/chromium-2/x'));
  put(join(runner, '_work/_temp/old'));
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
  assert.equal(list.length, 3);
  let asked = 0;
  const out = removeAll(list, { fs: realFs, uid, isBusy: () => false, isAccountBusy: () => { asked += 1; return true; }, mountPoints: [] });
  assert.equal(asked, 1);
  assert.deepEqual(out.removed.map((r) => r.id), ['temp']);
  assert.ok(existsSync(join(home, '.cache/grype/db/1/x')) && existsSync(join(home, '.cache/ms-playwright/chromium-1/x')));
  assert.ok(out.skipped.some((s) => s.reason === 'busy' && s.root === join(home, '.cache/grype/db')));
});

test('sizes count each file once', () => {
  const { runner } = server();
  const unit = join(runner, '_work/_tool/node/1.0.0');
  const file = put(join(unit, 'bin/node'), { size: 8192 });
  linkSync(file, join(unit, 'node-again'));
  const once = du(unit);
  const m = measure(unit, { fs: realFs });
  assert.equal(m.bytes, once);
  assert.ok(m.bytes < once + realFs.statSync(file).blocks * 512);
  assert.ok(realFs.statSync(file).blocks * 512 >= 8192);
  assert.equal(m.uid, uid);
  assert.equal(m.dev, lstatSync(unit).dev);
});

test('the owner\'s duplicates are measured, never removed', () => {
  const home = join(fresh(), 'owner');
  const paths = [
    put(join(home, '.cache/ms-playwright/chromium-1100/chrome'), { size: 5000 }),
    put(join(home, '.cache/ms-playwright/chromium-1200/chrome')),
    put(join(home, '.cache/grype/db/4/vulnerability.db'), { size: 9000 }),
    put(join(home, '.cache/grype/db/5/vulnerability.db')),
  ];
  const deny = () => { throw new Error('read only'); };
  const readOnlyFs = { ...realFs, rmSync: deny, unlinkSync: deny, rmdirSync: deny, writeFileSync: deny, renameSync: deny };
  const before = paths.map((p) => lstatSync(p).mtimeMs);
  const out = ownerDuplicates(home, { fs: readOnlyFs });
  assert.equal(out.count, 2);
  assert.equal(out.bytes, du(join(home, '.cache/ms-playwright/chromium-1100')) + du(join(home, '.cache/grype/db/4')));
  assert.deepEqual(paths.map((p) => lstatSync(p).mtimeMs), before);
});

test('without the machine\'s mount points nothing is removed', () => {
  const { runner, conf } = server();
  put(join(runner, '_work/_temp/old'));
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
  assert.equal(list.length, 1);
  const out = removeAll(list, { fs: realFs, uid, isBusy: () => false });
  assert.deepEqual(out.removed, []);
  assert.ok(existsSync(join(runner, '_work/_temp/old')));
  assert.ok(out.errors.some((e) => e.path === list[0].path));
});

test('without an answer on the account, its browsers and bases stay', () => {
  const { home, conf } = server();
  put(join(home, '.cache/grype/db/1/x'));
  put(join(home, '.cache/grype/db/2/x'));
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
  assert.equal(list.length, 1);
  const out = removeAll(list, { fs: realFs, uid, isBusy: () => false, mountPoints: [] });
  assert.deepEqual(out.removed, []);
  assert.ok(existsSync(join(home, '.cache/grype/db/1/x')));
  assert.ok(out.skipped.some((s) => s.reason === 'busy'));
});

test('the errors of one unit are capped, with a count of the rest', () => {
  const { runner, conf } = server();
  const unitDir = join(runner, '_work/_tool/node/1.0.0');
  for (let i = 0; i < 25; i += 1) put(join(unitDir, `f${i}`));
  const fs = { ...realFs, unlinkSync: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } };
  const list = plan({ ...plain, candidates: scan(conf).candidates }).remove;
  const out = removeAll(list, { fs, uid, isBusy: () => false, mountPoints: [] });
  assert.equal(out.errors.filter((e) => e.code === 'EACCES').length, 20);
  const rest = out.errors.find((e) => e.code !== 'EACCES');
  assert.equal(rest.more, 5);
  assert.equal(out.errors.length, 21);
});

describe('tick', () => {
  const TODAY = '2026-12-10';
  const base0 = { now: NOW, hour: 3, today: TODAY, state: { lastNightly: TODAY, lowDone: false }, free: 50, approved: 1 };

  test('nothing runs without an approved list', () => {
    assert.equal(decideRun({ ...base0, approved: 0, free: 3, state: { lastNightly: null, lowDone: false } }).run, null);
    assert.equal(decideRun({ ...base0, approved: '1', free: 3, state: { lastNightly: null, lowDone: false } }).run, null);
  });

  test('under 15 % one pass per drop, never a loop', () => {
    assert.equal(CLEANUP_LOW, 15);
    let r = decideRun({ ...base0, free: 12 });
    assert.equal(r.run, 'low');
    assert.equal(r.state.lowDone, true);
    r = decideRun({ ...base0, free: 12, state: r.state });
    assert.equal(r.run, null);
    r = decideRun({ ...base0, free: 16, state: r.state });
    assert.equal(r.run, null);
    assert.equal(r.state.lowDone, false);
    r = decideRun({ ...base0, free: 12, state: r.state });
    assert.equal(r.run, 'low');
  });

  test('one night pass a day, from 2 o\'clock', () => {
    const y = { lastNightly: '2026-12-09', lowDone: false };
    assert.equal(decideRun({ ...base0, hour: 1, state: y }).run, null);
    const r = decideRun({ ...base0, hour: 2, state: y });
    assert.equal(r.run, 'nightly');
    assert.equal(r.state.lastNightly, TODAY);
    assert.equal(decideRun({ ...base0, hour: 2, state: r.state }).run, null);
    const both = decideRun({ ...base0, hour: 4, free: 5, state: y });
    assert.equal(both.run, 'low');
    assert.equal(both.state.lastNightly, TODAY);
  });

  test('the night pass runs only in the night window, a missed night waits for the next one', () => {
    assert.equal(NIGHT_END_HOUR, 6);
    const y = { lastNightly: '2026-12-09', lowDone: false };
    // Right after the owner's yes in the afternoon: nothing goes in daylight.
    assert.equal(decideRun({ ...base0, hour: 15, state: {} }).run, null);
    assert.equal(decideRun({ ...base0, hour: 15, state: {} }).state.lastNightly, null);
    assert.equal(decideRun({ ...base0, hour: 14, state: y }).run, null);
    assert.equal(decideRun({ ...base0, hour: 3, state: {} }).run, 'nightly');
    assert.equal(decideRun({ ...base0, hour: 5, state: y }).run, 'nightly');
    assert.equal(decideRun({ ...base0, hour: NIGHT_END_HOUR, state: y }).run, null);
    assert.equal(decideRun({ ...base0, hour: 23, state: y }).run, null);
    const r = decideRun({ ...base0, hour: 3, state: y });
    assert.equal(r.run, 'nightly');
    assert.equal(decideRun({ ...base0, hour: 4, state: r.state }).run, null);
    // The low pass keeps running at any hour, without taking the night pass.
    const low = decideRun({ ...base0, hour: 15, free: 10, state: y });
    assert.equal(low.run, 'low');
    assert.equal(low.state.lastNightly, '2026-12-09');
  });

  test('free percentage rounds like df', () => {
    assert.equal(freePercent({ blocks: 1000, bfree: 120, bavail: 100 }), 100 - Math.ceil(880 * 100 / 980));
  });

  test('a Runner.Worker of a runner\'s folder makes it busy, another folder\'s or another program\'s does not', () => {
    const base = fresh();
    const proc = join(base, 'proc');
    const a = join(base, 'r/a');
    const b = join(base, 'r/b');
    const task = (pid, comm, exe) => {
      mkdirSync(join(proc, pid), { recursive: true });
      writeFileSync(join(proc, pid, 'comm'), `${comm}\n`);
      symlinkSync(exe, join(proc, pid, 'exe'));
    };
    task('100', 'Runner.Worker', `${a}/bin/Runner.Worker (deleted)`);
    task('101', 'Runner.Worker', `${b}-other/bin/Runner.Worker`);
    task('102', 'node', `${b}/bin/node`);
    mkdirSync(join(proc, 'self'));
    assert.deepEqual([...busyRunners(proc, [a, b], { fs: realFs })], [a]);
    assert.deepEqual([...busyRunners(join(base, 'none'), [a, b], { fs: realFs })], []);
  });

  test('a job running on the shared runner software makes the runner busy', () => {
    const base = fresh();
    const proc = join(base, 'proc');
    const soft = join(base, 'software/2.330.0/bin');
    mkdirSync(soft, { recursive: true });
    const a = join(base, 'runner-a');
    const c = join(base, 'runner-c');
    mkdirSync(a);
    mkdirSync(c);
    symlinkSync(soft, join(a, 'bin'));
    mkdirSync(join(proc, '200'), { recursive: true });
    writeFileSync(join(proc, '200/comm'), 'Runner.Worker\n');
    symlinkSync(join(soft, 'Runner.Worker'), join(proc, '200/exe'));
    assert.deepEqual([...busyRunners(proc, [a, c], { fs: realFs, uid })], [a]);
  });

  test('an unreadable program of our own Runner.Worker counts every runner busy, a vanished one or another account\'s does not', () => {
    const base = fresh();
    const proc = join(base, 'proc');
    const a = join(base, 'r/a');
    const b = join(base, 'r/b');
    mkdirSync(join(proc, '300'), { recursive: true });
    writeFileSync(join(proc, '300/comm'), 'Runner.Worker\n');
    const failing = (code) => ({ ...realFs, readlinkSync: (p) => { if (p === join(proc, '300/exe')) throw Object.assign(new Error('x'), { code }); return realFs.readlinkSync(p); } });
    assert.deepEqual([...busyRunners(proc, [a, b], { fs: failing('EACCES'), uid })].sort(), [a, b]);
    assert.deepEqual([...busyRunners(proc, [a, b], { fs: failing('EACCES'), uid: uid + 1 })], []);
    assert.deepEqual([...busyRunners(proc, [a, b], { fs: failing('ENOENT'), uid })], []);
  });

  test('the machine is held only when flock says so', () => {
    const base = fresh();
    const lock = put(join(base, 'lock'));
    const calls = [];
    assert.equal(machineHeld(lock, { spawnSync: (...args) => { calls.push(args); return { status: 1 }; }, fs: realFs }), true);
    assert.equal(calls[0][0], 'flock');
    // The lock is opened read-only by the module and handed to flock as a descriptor, never by its path: flock would
    // open the path with O_CREAT, refused to another account in a sticky folder (fs.protected_regular).
    assert.ok(!calls[0][1].includes(lock), calls[0][1].join(' '));
    const fd = Number(calls[0][1].at(-1));
    assert.ok(Number.isInteger(fd), calls[0][1].join(' '));
    assert.equal(typeof calls[0][2].stdio[fd], 'number', 'a descriptor reaches flock');
    assert.equal(machineHeld(lock, { spawnSync: () => ({ status: 0 }), fs: realFs }), false);
    assert.equal(machineHeld(lock, { spawnSync: () => ({ status: null, error: Object.assign(new Error('x'), { code: 'ENOENT' }) }), fs: realFs }), false);
    assert.equal(machineHeld(join(base, 'missing'), { spawnSync: () => ({ status: 1 }), fs: realFs }), false);
  });

  test('a lock that is not a plain file is not a check pass, and flock is not even asked', () => {
    const base = fresh();
    const target = put(join(base, 'target'));
    symlinkSync(target, join(base, 'link'));
    mkdirSync(join(base, 'dir'));
    for (const p of [join(base, 'link'), join(base, 'dir')]) {
      let asked = false;
      assert.equal(machineHeld(p, { spawnSync: () => { asked = true; return { status: 1 }; }, fs: realFs }), false, p);
      assert.equal(asked, false, p);
    }
  });

  test('another account sees the lock held in a sticky folder with protected_regular (root only)', (t) => {
    if (process.getuid() !== 0) return t.skip('needs root');
    const prot = '/proc/sys/fs/protected_regular';
    let old;
    try { old = realFs.readFileSync(prot, 'utf8').trim(); realFs.writeFileSync(prot, '2'); } catch { return t.skip('protected_regular cannot be set'); }
    const run = (user, args) => spawnSync('runuser', ['-u', user, '--', ...args], { encoding: 'utf8', timeout: 30_000 });
    const users = ['nobody', 'nixbld1', 'daemon'].filter((u) => spawnSync('id', ['-u', u]).status === 0);
    if (users.length < 2 || spawnSync('flock', ['--version']).error || spawnSync('runuser', ['--help']).error) {
      realFs.writeFileSync(prot, old);
      return t.skip('needs flock, runuser and two accounts');
    }
    const dir = mkdtempSync(join(tmpdir(), 'sticky-'));
    realFs.chmodSync(dir, 0o1777);
    const mod = join(dir, 'sc.mjs');
    realFs.copyFileSync(new URL('../scripts/server-cleanup.mjs', import.meta.url), mod);
    realFs.chmodSync(mod, 0o644);
    const lock = join(dir, 'factory-machine.lock');
    const holder = spawn('runuser', ['-u', users[0], '--', 'bash', '-c', `umask 022; : > '${lock}'; exec flock '${lock}' bash -c 'echo held; sleep 60'`], { stdio: ['ignore', 'pipe', 'ignore'] });
    try {
      return new Promise((resolve, reject) => {
        holder.stdout.once('data', () => {
          try {
            const probe = `import { machineHeld } from '${mod}'; console.log(machineHeld('${lock}'))`;
            const r = run(users[1], [process.execPath, '--input-type=module', '-e', probe]);
            assert.equal(r.stdout.trim(), 'true', r.stderr);
            resolve();
          } catch (err) { reject(err); }
        });
      }).finally(() => { holder.kill(); realFs.writeFileSync(prot, old); });
    } catch (err) {
      holder.kill();
      realFs.writeFileSync(prot, old);
      throw err;
    }
  });

  test('only a busy lock counts as held: any other flock failure is not a check pass', () => {
    const lock = put(join(fresh(), 'lock'));
    // 66 is what flock answers for a file it cannot open; a killed flock has no status.
    for (const status of [66, 64, null]) assert.equal(machineHeld(lock, { spawnSync: () => ({ status }), fs: realFs }), false, String(status));
  });

  test('noatime mounts are found, escapes decoded', () => {
    const text = '/dev/sda1 / ext4 rw,relatime 0 0\n/dev/sdb1 /data ext4 rw,noatime 0 0\n/dev/sdc1 /mnt/my\\040disk ext4 rw,noatime 0 0\n';
    assert.deepEqual(noatimeMounts(text), ['/data', '/mnt/my disk']);
    assert.deepEqual(mountPaths(text), ['/', '/data', '/mnt/my disk']);
    assert.deepEqual(mountPaths('x /a\\011b\\012c\\134d y z\n'), ['/a\tb\nc\\d']);
  });

  // The account that runs the tests owns the trees given to main(); as root (main refuses uid 0) they are handed to
  // a stand-in account.
  const RUN_UID = uid === 0 ? 4242 : uid;
  function own(path) {
    if (uid !== 0) return;
    realFs.lchownSync(path, RUN_UID, RUN_UID);
    if (lstatSync(path).isDirectory()) for (const name of readdirSync(path)) own(join(path, name));
  }

  function bench({ approved = 1, mounts } = {}) {
    const s = server();
    const traceDir = join(s.base, 'trace');
    const procDir = join(s.base, 'proc');
    mkdirSync(traceDir);
    mkdirSync(procDir);
    const machineLock = put(join(s.base, 'machine.lock'));
    const mountsFile = join(s.base, 'mounts');
    writeFileSync(mountsFile, mounts ?? '/dev/sda1 / ext4 rw,relatime 0 0\n');
    const conf = { ...s.conf, account: 'factory-runner', approved, traceDir, disk: s.base, machineLock, procDir, mounts: mountsFile };
    const confPath = join(s.base, 'cleanup-code.json');
    writeFileSync(confPath, JSON.stringify(conf));
    const out = [];
    const deps = (extra = {}) => ({
      uid: RUN_UID, user: 'factory-runner', now: NOW, hour: 3, today: TODAY, fs: realFs,
      spawnSync: () => ({ status: 0 }), stdout: { write: (t) => { out.push(t); return true; } }, stderr: { write: () => true },
      statfs: () => ({ blocks: 1000, bfree: 500, bavail: 500 }), ...extra,
    });
    return { ...s, traceDir, confPath, conf, out, deps };
  }
  const lines = (dir) => realFs.readFileSync(join(dir, 'trace.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const oldTool = (runner) => put(join(runner, '_work/_tool/node/18.0.0/bin/node'), { atime: NOW - 30 * DAY });

  test('the tick refuses root and any account but its own', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    own(b.base);
    assert.equal(await main(['tick', b.confPath], b.deps({ uid: 0 })), 2);
    assert.deepEqual(readdirSync(b.traceDir), []);
    assert.equal(await main(['tick', b.confPath], b.deps({ user: 'someone' })), 2);
    assert.deepEqual(readdirSync(b.traceDir), []);
    assert.equal(await main(['dry-run', b.confPath], b.deps({ uid: 0 })), 2);
    assert.ok(existsSync(tool));
  });

  test('the night pass waits for a check pass to end', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    own(b.base);
    const calls = [];
    const held = (...args) => { calls.push(args); return { status: args[0] === 'flock' ? 1 : 0 }; };
    assert.equal(await main(['tick', b.confPath], b.deps({ spawnSync: held })), 0);
    assert.ok(calls.some((c) => c[0] === 'flock'));
    assert.ok(existsSync(tool));
    const state = existsSync(join(b.traceDir, 'state.json')) ? JSON.parse(realFs.readFileSync(join(b.traceDir, 'state.json'), 'utf8')) : {};
    assert.notEqual(state.lastNightly, TODAY);
    assert.equal(await main(['tick', b.confPath], b.deps()), 0);
    assert.ok(!existsSync(tool));
    assert.equal(JSON.parse(realFs.readFileSync(join(b.traceDir, 'state.json'), 'utf8')).lastNightly, TODAY);
  });

  test('a pass leaves its trace, even when nothing goes', async () => {
    const b = bench();
    oldTool(b.runner);
    own(b.base);
    assert.equal(await main(['tick', b.confPath], b.deps()), 0);
    assert.deepEqual(b.out, []);
    let last = lines(b.traceDir).at(-1);
    assert.equal(last.kind, 'nightly');
    assert.equal(last.removed[0].path, join(b.runner, '_work/_tool/node/18.0.0'));
    assert.ok(last.freed > 0);
    const lj = JSON.parse(realFs.readFileSync(join(b.traceDir, 'last.json'), 'utf8'));
    assert.deepEqual(lj, { at: Math.floor(NOW / 1000), freed: last.freed });
    assert.ok(Number.isInteger(lj.at) && Number.isInteger(lj.freed));

    const later = NOW + DAY;
    assert.equal(await main(['tick', b.confPath], b.deps({ now: later, today: '2026-12-11' })), 0);
    const all = lines(b.traceDir);
    assert.equal(all.length, 2);
    last = all.at(-1);
    assert.deepEqual(last.removed, []);
    assert.equal(last.freed, 0);
    assert.equal(JSON.parse(realFs.readFileSync(join(b.traceDir, 'last.json'), 'utf8')).freed, 0);
    assert.equal(lstatSync(join(b.traceDir, 'trace.jsonl')).mode & 0o777, 0o600);
    assert.equal(lstatSync(join(b.traceDir, 'last.json')).mode & 0o777, 0o644);
  });

  test('a low pass also waits for a check pass to end', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    own(b.base);
    const statfs = () => ({ blocks: 1000, bfree: 50, bavail: 50 });
    const held = (cmd) => ({ status: cmd === 'flock' ? 1 : 0 });
    assert.equal(await main(['tick', b.confPath], b.deps({ hour: 1, statfs, spawnSync: held })), 0);
    assert.ok(existsSync(tool));
    const st = existsSync(join(b.traceDir, 'state.json')) ? JSON.parse(realFs.readFileSync(join(b.traceDir, 'state.json'), 'utf8')) : {};
    assert.notEqual(st.lowDone, true);
    assert.equal(await main(['tick', b.confPath], b.deps({ hour: 1, statfs })), 0);
    assert.ok(!existsSync(tool));
    assert.equal(lines(b.traceDir).at(-1).kind, 'low');
  });

  test('a night pass put off by a check pass is noted once a day', async () => {
    const b = bench();
    oldTool(b.runner);
    own(b.base);
    const held = (cmd) => ({ status: cmd === 'flock' ? 1 : 0 });
    for (let i = 0; i < 3; i += 1) assert.equal(await main(['tick', b.confPath], b.deps({ spawnSync: held })), 0);
    const noted = lines(b.traceDir);
    assert.equal(noted.length, 1);
    assert.equal(noted[0].kind, 'deferred');
    assert.deepEqual(noted[0].removed, []);
    assert.ok(!existsSync(join(b.traceDir, 'last.json')));
    assert.equal(await main(['tick', b.confPath], b.deps({ spawnSync: held, today: '2026-12-11', now: NOW + DAY })), 0);
    assert.equal(lines(b.traceDir).length, 2);
  });

  test('a trace that cannot be written stops the pass before anything goes', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    own(b.base);
    realFs.rmSync(b.traceDir, { recursive: true });
    assert.notEqual(await main(['tick', b.confPath], b.deps()), 0);
    assert.ok(existsSync(tool));

    const c = bench();
    const tool2 = oldTool(c.runner);
    symlinkSync(join(c.base, 'elsewhere'), join(c.traceDir, 'trace.jsonl'));
    own(c.base);
    assert.notEqual(await main(['tick', c.confPath], c.deps()), 0);
    assert.ok(existsSync(tool2));
    assert.ok(!existsSync(join(c.base, 'elsewhere')));
    // The decided pass was saved first: the next tick does not run it again.
    assert.equal(await main(['tick', c.confPath], c.deps()), 0);
    assert.ok(existsSync(tool2));
  });

  test('the dry run prints its result even when its trace fails', async () => {
    const b = bench();
    oldTool(b.runner);
    own(b.base);
    realFs.rmSync(b.traceDir, { recursive: true });
    assert.notEqual(await main(['dry-run', b.confPath], b.deps()), 0);
    assert.equal(JSON.parse(b.out.join('')).locations.find((l) => l.id === 'tools').count, 1);
  });

  test('a tick with nothing due writes no pass', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    own(b.base);
    assert.equal(await main(['tick', b.confPath], b.deps({ hour: 1 })), 0);
    assert.ok(existsSync(tool));
    assert.ok(!existsSync(join(b.traceDir, 'trace.jsonl')));
  });

  test('a disk mounted noatime keeps its tools, and says why', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    own(b.base);
    writeFileSync(join(b.base, 'mounts'), `/dev/sda1 / ext4 rw,relatime 0 0\n/dev/sdb1 ${b.base} ext4 rw,noatime 0 0\n`);
    assert.equal(await main(['tick', b.confPath], b.deps()), 0);
    assert.ok(existsSync(tool));
    assert.ok(lines(b.traceDir).at(-1).skipped.some((s) => s.reason === 'noatime' && s.root === b.runner));
  });

  test('a mount point inside a unit keeps the unit', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    own(b.base);
    const unitDir = join(b.runner, '_work/_tool/node/18.0.0');
    writeFileSync(join(b.base, 'mounts'), `/dev/sda1 / ext4 rw 0 0\n/dev/sdb1 ${join(unitDir, 'bin')} ext4 rw 0 0\n`);
    assert.equal(await main(['tick', b.confPath], b.deps()), 0);
    assert.ok(existsSync(tool));
    assert.ok(lines(b.traceDir).at(-1).errors.some((e) => e.path === unitDir && e.code === 'EBUSY'));
  });

  test('the mounts of the service sandbox above the units (home, runner folder) keep nothing', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    own(b.base);
    const opts = 'rw,nosuid,nodev,relatime';
    writeFileSync(join(b.base, 'mounts'), `/dev/sda1 / ext4 ro,relatime 0 0\n/dev/sda1 ${dirname(b.home)} ext4 ro,${opts.slice(3)} 0 0\n/dev/sda1 ${b.home} ext4 ${opts} 0 0\n/dev/sda1 ${b.runner} ext4 ${opts} 0 0\ntmpfs /tmp tmpfs rw,nosuid,nodev 0 0\n`);
    assert.equal(await main(['tick', b.confPath], b.deps()), 0);
    assert.ok(!existsSync(tool));
    const last = lines(b.traceDir).at(-1);
    assert.deepEqual(last.errors, []);
    assert.ok(!last.skipped.some((x) => x.reason === 'noatime'), JSON.stringify(last.skipped));
    assert.ok(last.removed.some((r) => r.path === join(b.runner, '_work/_tool/node/18.0.0')));
  });

  test('an unreadable mount list removes nothing', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    own(b.base);
    realFs.rmSync(join(b.base, 'mounts'));
    assert.equal(await main(['tick', b.confPath], b.deps()), 0);
    assert.ok(existsSync(tool));
    assert.deepEqual(lines(b.traceDir).at(-1).removed, []);
  });

  test('a busy runner keeps its files through the tick', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    const pid = join(b.base, 'proc/321');
    mkdirSync(pid);
    writeFileSync(join(pid, 'comm'), 'Runner.Worker\n');
    symlinkSync(join(b.runner, 'bin/Runner.Worker'), join(pid, 'exe'));
    own(b.base);
    assert.equal(await main(['tick', b.confPath], b.deps()), 0);
    assert.ok(existsSync(tool));
    assert.ok(lines(b.traceDir).at(-1).skipped.some((s) => s.reason === 'busy' && s.root === b.runner));
  });

  test('under 15 % a low pass runs, once', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    own(b.base);
    const statfs = () => ({ blocks: 1000, bfree: 50, bavail: 50 });
    assert.equal(await main(['tick', b.confPath], b.deps({ hour: 1, statfs })), 0);
    assert.ok(!existsSync(tool));
    assert.equal(lines(b.traceDir).at(-1).kind, 'low');
    assert.equal(await main(['tick', b.confPath], b.deps({ hour: 1, statfs })), 0);
    assert.equal(lines(b.traceDir).length, 1);
  });

  test('a /tmp on its own disk counts: the lower free room starts a low pass', async () => {
    const b = bench({ approved: 2 });
    const tmp = join(b.base, 'tmp');
    put(join(tmp, 'tmpold/f'), { mtime: NOW - 2 * DAY, atime: NOW - 2 * DAY });
    touchDir(join(tmp, 'tmpold'), NOW - 2 * DAY);
    realFs.writeFileSync(b.confPath, JSON.stringify({ ...b.conf, approved: 2, tmpDir: tmp }));
    own(b.base);
    const statfs = (p) => (p === tmp ? { blocks: 1000, bfree: 10, bavail: 10 } : { blocks: 1000, bfree: 500, bavail: 500 });
    const realStat = realFs.statSync;
    const fs = { ...realFs, statSync: (p, o) => { const st = realStat(p, o); return p === tmp ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { dev: st.dev + 1 }) : st; } };
    assert.equal(await main(['tick', b.confPath], b.deps({ hour: 12, statfs, fs })), 0);
    assert.equal(lines(b.traceDir).at(-1).kind, 'low');
    assert.ok(!existsSync(join(tmp, 'tmpold')));
  });

  test('a /tmp on the disk of the runners is read once: its figure alone never starts a pass', async () => {
    const b = bench({ approved: 2 });
    const tmp = join(b.base, 'tmp');
    mkdirSync(tmp);
    realFs.writeFileSync(b.confPath, JSON.stringify({ ...b.conf, approved: 2, tmpDir: tmp }));
    own(b.base);
    const statfs = (p) => (p === tmp ? { blocks: 1000, bfree: 10, bavail: 10 } : { blocks: 1000, bfree: 500, bavail: 500 });
    assert.equal(await main(['tick', b.confPath], b.deps({ hour: 12, statfs })), 0);
    assert.ok(!existsSync(join(b.traceDir, 'trace.jsonl')));
  });

  test('the dry run lists the leftovers of /tmp, new in version 2', async () => {
    const b = bench({ approved: 1 });
    const tmp = join(b.base, 'tmp');
    put(join(tmp, 'playwright-artifacts-x/f'), { mtime: NOW - 2 * DAY, atime: NOW - 2 * DAY });
    touchDir(join(tmp, 'playwright-artifacts-x'), NOW - 2 * DAY);
    realFs.writeFileSync(b.confPath, JSON.stringify({ ...b.conf, tmpDir: tmp }));
    own(b.base);
    assert.equal(await main(['dry-run', b.confPath], b.deps()), 0);
    const by = Object.fromEntries(JSON.parse(b.out.join('')).locations.map((l) => [l.id, l]));
    assert.equal(by.tmp.count, 1);
    assert.equal(by.tmp.since, 2);
    assert.ok(by.tmp.bytes > 0);
  });

  test('the dry run removes nothing and lists by place', async () => {
    const b = bench({ approved: 0 });
    const tool = oldTool(b.runner);
    const pw = join(b.home, '.cache/ms-playwright');
    const browser = put(join(pw, 'chromium-1100/chrome'), { atime: NOW - 60 * DAY });
    put(join(pw, 'chromium-1200/chrome'), { atime: NOW - 60 * DAY });
    own(b.base);
    assert.equal(await main(['dry-run', b.confPath], b.deps()), 0);
    const res = JSON.parse(b.out.join(''));
    const by = Object.fromEntries(res.locations.map((l) => [l.id, l]));
    assert.equal(by.tools.count, 1);
    assert.equal(by.browsers.count, 1);
    assert.ok(by.tools.bytes > 0 && by.browsers.bytes > 0);
    assert.equal(res.total, res.locations.reduce((n, l) => n + l.bytes, 0));
    assert.equal(res.total, by.tools.bytes + by.browsers.bytes);
    for (const l of res.locations) assert.ok(typeof l.label === 'string' && Number.isInteger(l.since) && Array.isArray(l.items));
    assert.ok(Array.isArray(res.skipped));
    assert.ok(existsSync(tool) && existsSync(browser));
    assert.ok(!existsSync(join(b.traceDir, 'last.json')));
    assert.equal(lines(b.traceDir).at(-1).kind, 'dry');
  });

  test('measure-owner prints the duplicates and refuses root', async () => {
    const b = bench();
    put(join(b.home, '.cache/grype/db/4/vulnerability.db'), { size: 9000 });
    put(join(b.home, '.cache/grype/db/5/vulnerability.db'));
    assert.equal(await main(['measure-owner', b.home], b.deps()), 0);
    const res = JSON.parse(b.out.join(''));
    assert.equal(res.count, 1);
    assert.ok(res.bytes > 0);
    b.out.length = 0;
    assert.equal(await main(['measure-owner', b.home], b.deps({ uid: 0 })), 2);
    assert.deepEqual(b.out, []);
  });

  test('version prints the list version', async () => {
    const b = bench();
    assert.equal(await main(['version'], b.deps()), 0);
    assert.equal(b.out.join('').trim(), String(LIST_VERSION));
  });

  test('a broken settings file stops at once', async () => {
    const b = bench();
    const tool = oldTool(b.runner);
    own(b.base);
    writeFileSync(b.confPath, '{ not json');
    assert.equal(await main(['tick', b.confPath], b.deps()), 1);
    assert.equal(await main(['dry-run', b.confPath], b.deps()), 1);
    assert.ok(existsSync(tool));
    assert.deepEqual(readdirSync(b.traceDir), []);
  });
});
