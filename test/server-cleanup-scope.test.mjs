// Scope of issue #749 outside the files it changed: what else reads the free-space reading and status.json `disk`,
// and the machine reservation of the check passes (#740) that the cleanup waits for.
import { test } from 'node:test';
import { hub } from './cards.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, readdirSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDisk, diskStep } from '../scripts/lib/runners.mjs';
import { checkRunners } from '../scripts/runners.mjs';
import { diskBanner, diskCardNote, machineLine, diskOf } from '../panel/machine.mjs';
import { machineHeld, inventory, plan, removeAll, LIST_VERSION } from '../scripts/server-cleanup.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-12-10T12:00:00Z');
const at = Math.floor(NOW / 1000) - 60;
const OLD = JSON.stringify({ free: 4, at });
const NEW = JSON.stringify({ free: 4, at, cleanup: { at: at - 3600, freed: 5 * 1024 ** 3 } });

function store(files) {
  const writes = [];
  return { writes, read: async (p) => files[p] ?? null, write: async (p, json) => { writes.push([p, json]); files[p] = json; } };
}
const quiet = { owner: 'pierre', log: () => {}, now: () => NOW };

test('every reader of the free-space reading takes the new cleanup field and an old reading alike', async () => {
  // The check's reading: the same percentage with or without the cleanup.
  assert.equal(readDisk(NEW, NOW), 4);
  assert.equal(readDisk(OLD, NOW), 4);
  // The status written, its switch to GitHub's machines and the card that tells the owner do not depend on the cleanup.
  const prev = { key: 'missing', checkedAt: new Date(NOW - 3_600_000).toISOString(), disk: { free: 20, low: false, full: false }, projects: {} };
  const [a, b] = [hub('pierre'), hub('pierre')];
  const withC = await checkRunners({ keyApi: null, store: store({ 'status.json': structuredClone(prev) }), disk: NEW, cards: a.cards, ...quiet });
  const without = await checkRunners({ keyApi: null, store: store({ 'status.json': structuredClone(prev) }), disk: OLD, cards: b.cards, ...quiet });
  const { cleanup, ...rest } = withC.status.disk;
  const { cleanup: noCleanup, ...restWithout } = without.status.disk;
  assert.deepEqual(rest, restWithout);
  const { at: measured, ...decided } = rest;
  assert.equal(measured, JSON.parse(NEW).at * 1000);
  assert.deepEqual(decided, diskStep(prev.disk, 4));
  assert.equal(a.factory.messages.length, 1);
  assert.deepEqual(a.factory.messages, b.factory.messages);
  assert.deepEqual(cleanup, { at: (at - 3600) * 1000, freed: 5 * 1024 ** 3 });
  assert.equal(noCleanup, null);
  // No reading at all (the variable unset, a server not yet updated): unknown, as before.
  const none = await checkRunners({ keyApi: null, store: store({ 'status.json': structuredClone(prev) }), disk: undefined, cards: hub('pierre').cards, ...quiet });
  assert.equal(none.status.disk.free, null);
});

test('the panel reads an old status (no cleanup) exactly as before #749, and its card mention ignores the cleanup', () => {
  const checkedAt = new Date(NOW - 60_000).toISOString();
  const H = 'h1';
  const old = (disk, reason) => ({ key: 'ok', checkedAt, disk, projects: { [H]: { machine: reason === 'online' ? 'dev-server' : 'github', reason } } });
  const line = (s) => machineLine({ status: s, hash: H, isPrivate: true, general: 'dev-server', project: 'default', now: NOW }).text;
  // Texts of origin/main (#745), unchanged for a status without `cleanup`.
  assert.equal(diskBanner(old({ free: null, low: true, full: true }, 'full'), NOW), 'Serveur de dev presque plein : place libre inconnue. Les tâches passent sur les machines GitHub.');
  assert.equal(diskBanner(old({ free: 12, low: true, full: false }, 'online'), NOW), 'Serveur de dev : 12 % de place libre.');
  assert.equal(diskBanner(old({ free: 40, low: false, full: false }, 'online'), NOW), null);
  assert.equal(line(old({ free: 42, low: false, full: false }, 'online')), 'Serveur de dev : en ligne, 42 % de place libre.');
  assert.equal(line(old({ free: 3, low: true, full: true }, 'full')), 'Serveur de dev presque plein : 3 % de place libre, GitHub en secours.');
  // A cleanup changes neither the card mention nor the free/low/full the panel decides on.
  const cleaned = (d, r) => old({ ...d, cleanup: { at: NOW - 86_400_000, freed: 1024 ** 3 } }, r);
  for (const [d, r] of [[{ free: 3, low: true, full: true }, 'full'], [{ free: 42, low: false, full: false }, 'online']]) {
    assert.equal(diskCardNote(cleaned(d, r), H, NOW), diskCardNote(old(d, r), H, NOW));
    const { cleanup, ...a } = diskOf(cleaned(d, r), NOW);
    const { cleanup: none, ...b } = diskOf(old(d, r), NOW);
    assert.deepEqual(a, b);
    assert.equal(none, null);
  }
  // A cleanup field another version might write (strings, negative, broken) is dropped, never shown.
  for (const bad of ['x', { at: 'x', freed: 1 }, { at: NOW, freed: -1 }, { at: 1e20, freed: 1 }, null]) {
    assert.equal(diskBanner(old({ free: 12, low: true, full: false, cleanup: bad }, 'online'), NOW), 'Serveur de dev : 12 % de place libre.');
  }
});

test('the cleanup waits on the very lock a check pass takes with machine-turn.mjs, and its probe never keeps it', async () => {
  // Same default path on both sides.
  const sh = readFileSync(join(ROOT, 'scripts/dev-server.sh'), 'utf8');
  const turn = readFileSync(join(ROOT, 'agent/scripts/machine-turn.mjs'), 'utf8');
  const shLock = /MACHINE_LOCK=\$\{DEV_SERVER_MACHINE_LOCK:-([^}]+)\}/.exec(sh)?.[1];
  const turnLock = /const DEFAULT_LOCK = '([^']+)'/.exec(turn)?.[1];
  assert.ok(shLock && shLock === turnLock, `${shLock} vs ${turnLock}`);
  if (spawnSync('flock', ['--version']).error) return;
  const dir = mkdtempSync(join(tmpdir(), 'turn-'));
  const lock = join(dir, 'factory-machine.lock');
  const out = join(dir, 'out');
  writeFileSync(out, '');
  const envFile = join(dir, 'env');
  const env = { ...process.env, RUNNER_ENVIRONMENT: 'self-hosted', FACTORY_MACHINE_LOCK: lock, FACTORY_MACHINE_POLL_MS: '50', GITHUB_OUTPUT: out, GITHUB_ENV: envFile, FACTORY_MACHINE_RESERVED: '' };
  // release finds its holder from what reserve wrote in GITHUB_ENV, as the job's next step would.
  const holderEnv = () => ({ ...env, FACTORY_MACHINE_HOLDER: /FACTORY_MACHINE_HOLDER=(\d+)/.exec(readFileSync(envFile, 'utf8'))?.[1] ?? '' });
  assert.equal(machineHeld(lock), false, 'no check pass yet');
  // A real reservation, as a check pass makes it.
  execFileSync(process.execPath, [join(ROOT, 'agent/scripts/machine-turn.mjs'), 'reserve', '--kind', 'pr', '--label', 't', '--hold-min', '1'], { env, stdio: 'ignore', timeout: 30_000 });
  try {
    assert.equal(machineHeld(lock), true, 'the reservation is seen');
  } finally {
    execFileSync(process.execPath, [join(ROOT, 'agent/scripts/machine-turn.mjs'), 'release'], { env: holderEnv(), stdio: 'ignore', timeout: 60_000 });
  }
  // Released: free; and after many probes a check pass still gets the machine.
  for (let i = 0; i < 5; i += 1) assert.equal(machineHeld(lock), false);
  writeFileSync(envFile, '');
  const p = spawn(process.execPath, [join(ROOT, 'agent/scripts/machine-turn.mjs'), 'reserve', '--kind', 'pr', '--label', 't2', '--hold-min', '1'], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i += 1) machineHeld(lock);
  const code = await new Promise((r) => p.on('exit', r));
  assert.equal(code, 0, 'the check pass got the machine despite the probes');
  assert.equal(machineHeld(lock), true);
  execFileSync(process.execPath, [join(ROOT, 'agent/scripts/machine-turn.mjs'), 'release'], { env: holderEnv(), stdio: 'ignore', timeout: 60_000 });
  assert.equal(machineHeld(lock), false);
});

test('the shared copy of the runner software (#748) and what runner links lead to are never removed', () => {
  const base = mkdtempSync(join(tmpdir(), 'scope-'));
  const uid = process.getuid();
  const shared = join(base, 'factory-runner-software', 'v1');
  mkdirSync(join(shared, 'bin'), { recursive: true });
  mkdirSync(join(shared, 'externals', 'node20'), { recursive: true });
  writeFileSync(join(shared, 'bin', 'Runner.Listener'), 'x');
  // A switched runner: bin and externals are links to the shared copy; its _work holds old things of the list.
  const r = join(base, 'home', 'runner', 'phoibe-prive-1');
  mkdirSync(join(r, '_work', '_tool', 'node', '16.0.0'), { recursive: true });
  mkdirSync(join(r, '_work', '_temp'), { recursive: true });
  mkdirSync(join(r, '_work', 'ancien'), { recursive: true });
  writeFileSync(join(r, '_work', '_tool', 'node', '16.0.0', 'node'), 'x');
  writeFileSync(join(r, '_work', '_temp', 'f'), 'x');
  symlinkSync(join(shared, 'bin'), join(r, 'bin'));
  symlinkSync(join(shared, 'externals'), join(r, 'externals'));
  // A job left links in its folders pointing to the shared copy.
  symlinkSync(join(shared, 'bin'), join(r, '_work', '_temp', 'to-shared'));
  symlinkSync(shared, join(r, '_work', 'ancien', 'to-shared'));
  const old = (p) => execFileSync('touch', ['-h', '-a', '-m', '-d', '2020-01-01', p]);
  for (const p of ['_work/_tool/node/16.0.0/node', '_work/_tool/node/16.0.0', '_work/_temp/f', '_work/_temp/to-shared', '_work/_temp', '_work/ancien/to-shared', '_work/ancien']) old(join(r, p));
  const before = execFileSync('find', [shared, '-printf', '%p %s %T@\n'], { encoding: 'utf8' });
  const found = inventory({ runners: [{ dir: r, repo: 'prive' }], installedRepos: ['prive'], home: join(base, 'home', 'runner') }, { uid });
  assert.ok(found.candidates.every((c) => !c.path.startsWith(join(base, 'factory-runner-software'))));
  const planned = plan({ candidates: found.candidates, now: Date.now(), approved: LIST_VERSION });
  const ids = planned.remove.map((c) => c.id).sort();
  // The temp entry that is a link to the shared copy is not even a candidate.
  assert.deepEqual(ids, ['gone', 'temp', 'tools']);
  const out = removeAll(planned.remove, { uid, isBusy: () => false, isAccountBusy: () => false, mountPoints: ['/'] });
  assert.deepEqual(out.errors, []);
  assert.equal(execFileSync('find', [shared, '-printf', '%p %s %T@\n'], { encoding: 'utf8' }), before, 'the shared copy is untouched');
  assert.ok(lstatSync(join(r, 'bin')).isSymbolicLink() && lstatSync(join(r, 'externals')).isSymbolicLink(), 'the runner keeps its links');
  assert.ok(!existsSync(join(r, '_work', 'ancien')));
  assert.deepEqual(readdirSync(join(r, '_work', '_temp')), ['to-shared']);
});
