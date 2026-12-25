import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSettings, onlineRunners, registeredRunners, decideMachine, decideKeys, runsOnValue, stuckJobs, labelStuckJobs, secureAlert, alertsFor, repoKey, readDisk, readDiskWhere, readCleanup, diskStep, diskAlerts, decideDeploy, DEPLOY_LABEL, DEPLOY_VAR, DEFAULT_LABELS, KEY_LABEL, KEYS_VAR, DISK_VAR, DISK_FRESH_MS, DISK_LOW, DISK_FULL, DISK_BACK } from '../scripts/lib/runners.mjs';

const runner = (status, labels) => ({ status, labels: labels.map((name) => ({ name })) });

test('settings default to the dev server with the self-hosted label', () => {
  assert.deepEqual(readSettings(null), { machine: 'dev-server', labels: DEFAULT_LABELS });
  assert.deepEqual(readSettings({ machine: 'github', labels: ['self-hosted', 'factory'] }), { machine: 'github', labels: ['self-hosted', 'factory'] });
  assert.deepEqual(readSettings({ machine: 'moon', labels: [] }), { machine: 'dev-server', labels: DEFAULT_LABELS });
  // Issue #792: the night of the branch suites is gone; an old saved one is ignored.
  assert.deepEqual(readSettings({ machine: 'github', night: { from: 23, to: 6 } }), { machine: 'github', labels: DEFAULT_LABELS });
});

test('only online runners carrying every label count, labels compared without case', () => {
  const runners = [runner('online', ['Self-Hosted', 'Linux']), runner('offline', ['self-hosted']), runner('online', ['linux'])];
  assert.equal(onlineRunners(runners, ['self-hosted']), 1);
  assert.equal(onlineRunners(runners, ['self-hosted', 'factory']), 0);
  assert.equal(onlineRunners([], ['self-hosted']), 0);
});

test('a public project always runs on GitHub', () => {
  assert.deepEqual(decideMachine({ isPrivate: false, project: 'dev-server', general: 'dev-server', key: 'ok', online: 2 }), { machine: 'github', reason: 'public' });
});

test('the project setting wins over the general one', () => {
  assert.deepEqual(decideMachine({ isPrivate: true, project: 'github', general: 'dev-server', key: 'ok', online: 2 }), { machine: 'github', reason: 'setting' });
  assert.deepEqual(decideMachine({ isPrivate: true, project: 'default', general: 'github', key: 'ok', online: 2 }), { machine: 'github', reason: 'setting' });
  assert.equal(decideMachine({ isPrivate: true, project: 'dev-server', general: 'github', key: 'ok', online: 1 }).machine, 'dev-server');
});

test('without the key, or with the server offline, a private project runs on GitHub', () => {
  assert.deepEqual(decideMachine({ isPrivate: true, project: 'default', general: 'dev-server', key: 'missing', online: 2 }), { machine: 'github', reason: 'no-key' });
  assert.deepEqual(decideMachine({ isPrivate: true, project: 'default', general: 'dev-server', key: 'ok', online: 0 }), { machine: 'github', reason: 'offline' });
  assert.deepEqual(decideMachine({ isPrivate: true, project: 'default', general: 'dev-server', key: 'ok', online: 1 }), { machine: 'dev-server', reason: 'online' });
});

test('the runs-on value is the labels as JSON', () => {
  assert.equal(runsOnValue(['self-hosted', 'linux']), '["self-hosted","linux"]');
});

test('stuck jobs are the unfinished ones waiting for a self-hosted runner', () => {
  const jobs = [
    { id: 1, status: 'queued', labels: ['self-hosted'] },
    { id: 2, status: 'in_progress', labels: ['Self-Hosted', 'linux'] },
    { id: 3, status: 'queued', labels: ['ubuntu-24.04'] },
    { id: 4, status: 'completed', labels: ['self-hosted'] },
    { id: 5, status: 'waiting', labels: ['self-hosted'] },
  ];
  assert.deepEqual(stuckJobs(jobs).map((j) => j.id), [1, 2, 5]);
  assert.deepEqual(stuckJobs([{ id: 6, status: 'queued', labels: ['Factory', 'linux'] }, { id: 7, status: 'queued', labels: ['linux'] }], ['factory', 'linux']).map((j) => j.id), [6]);
});

test('the names shared with the workflows and the install command', () => {
  assert.equal(KEY_LABEL, 'factory-cles');
  assert.equal(KEYS_VAR, 'FACTORY_RUNS_ON_KEYS');
});

test('registered runners count whatever their status', () => {
  const runners = [runner('online', ['self-hosted']), runner('offline', ['Self-Hosted']), runner('online', ['factory-cles'])];
  assert.equal(registeredRunners(runners, ['self-hosted']), 2);
  assert.equal(registeredRunners(runners, ['factory-cles']), 1);
  assert.equal(registeredRunners(undefined, ['self-hosted']), 0);
});

test('the key jobs go to the key runners only for a private project on the server with its key runners online', () => {
  const base = { isPrivate: true, project: 'default', general: 'dev-server', key: 'ok', codeRegistered: 1, keysRegistered: 1, keysOnline: 1 };
  const none = { onServer: false, toSecure: false };
  assert.deepEqual(decideKeys({ ...base, isPrivate: false }), none, 'public');
  assert.deepEqual(decideKeys({ ...base, project: 'github' }), none, 'project set to GitHub');
  assert.deepEqual(decideKeys({ ...base, project: 'default', general: 'github' }), none, 'general setting on GitHub');
  assert.deepEqual(decideKeys({ ...base, key: 'missing' }), none, 'no key');
  assert.deepEqual(decideKeys({ ...base, codeRegistered: 0, keysRegistered: 0, keysOnline: 0 }), none, 'never installed');
  assert.deepEqual(decideKeys({ ...base, keysRegistered: 0, keysOnline: 0 }), { onServer: false, toSecure: true }, 'installed without key runners');
  assert.deepEqual(decideKeys({ ...base, keysOnline: 0 }), none, 'key runners offline');
  assert.deepEqual(decideKeys(base), { onServer: true, toSecure: false }, 'key runners online');
});

test('the jobs waiting on a label are the unfinished ones asking for it', () => {
  const jobs = [
    { id: 1, status: 'queued', labels: ['factory-cles'] },
    { id: 2, status: 'queued', labels: ['self-hosted'] },
    { id: 3, status: 'completed', labels: ['factory-cles'] },
    { id: 4, status: 'in_progress', labels: ['Factory-Cles'] },
    { id: 5, status: 'queued', labels: ['factory-leger'] },
  ];
  assert.deepEqual(labelStuckJobs(jobs, 'factory-cles').map((j) => j.id), [1, 4]);
  assert.deepEqual(labelStuckJobs(jobs, 'factory-leger').map((j) => j.id), [5]);
});

test('the code family going down never takes the jobs waiting on a key or light runner', () => {
  const jobs = [
    { id: 1, status: 'queued', labels: ['factory-cles'] },
    { id: 2, status: 'queued', labels: ['self-hosted'] },
    { id: 3, status: 'queued', labels: ['factory-leger'] },
  ];
  assert.deepEqual(stuckJobs(jobs).map((j) => j.id), [2]);
});

test('the « à sécuriser » notification: only with a project to secure, and only once', () => {
  const secure = { projects: { a: { keys: false, toSecure: true } } };
  const fine = { projects: { a: { keys: true } } };
  assert.equal(secureAlert(null, fine), null);
  assert.equal(secureAlert({ projects: {} }, fine), null);
  assert.equal(typeof secureAlert(null, secure), 'string');
  assert.equal(typeof secureAlert({ projects: {} }, secure), 'string');
  assert.equal(secureAlert({ secureNotified: true, projects: {} }, secure), null);
});

test('alerts only on a switch between online and offline, never at the first check', () => {
  const p = (reason) => ({ name: 'mon-projet', reason });
  assert.deepEqual(alertsFor(null, { key: 'ok', projects: { a: p('offline') } }), []);
  assert.deepEqual(alertsFor({ key: 'ok', projects: { a: p('online') } }, { key: 'ok', projects: { a: p('online') } }), []);
  const down = alertsFor({ key: 'ok', projects: { a: p('online') } }, { key: 'ok', projects: { a: p('offline') } });
  assert.equal(down.length, 1);
  assert.match(down[0], /mon-projet/);
  assert.match(down[0], /hors ligne/);
  assert.match(down[0], /GitHub/);
  const up = alertsFor({ key: 'ok', projects: { a: p('offline') } }, { key: 'ok', projects: { a: p('online') } });
  assert.match(up[0], /de nouveau en ligne/);
  // A project switched by its setting is not an outage.
  assert.deepEqual(alertsFor({ key: 'ok', projects: { a: p('online') } }, { key: 'ok', projects: { a: p('setting') } }), []);
});

test('a key that stops working is announced once', () => {
  const lost = alertsFor({ key: 'ok', projects: {} }, { key: 'refused', projects: {} });
  assert.equal(lost.length, 1);
  assert.match(lost[0], /clé d'accès/);
  assert.deepEqual(alertsFor({ key: 'refused', projects: {} }, { key: 'refused', projects: {} }), []);
  assert.deepEqual(alertsFor(null, { key: 'missing', projects: {} }), []);
});

test('a key about to expire is announced once', () => {
  const now = Date.parse('2026-11-06T00:00:00Z');
  const soon = alertsFor({ key: 'ok', projects: {} }, { key: 'ok', keyExpires: '2026-11-10T00:00:00Z', projects: {} }, now);
  assert.equal(soon.length, 1);
  assert.match(soon[0], /expire/);
  assert.deepEqual(alertsFor({ key: 'ok', keyExpires: '2026-11-10T00:00:00Z', expiryAlerted: true, projects: {} }, { key: 'ok', keyExpires: '2026-11-10T00:00:00Z', projects: {} }, now), []);
  assert.deepEqual(alertsFor({ key: 'ok', projects: {} }, { key: 'ok', keyExpires: '2027-11-10T00:00:00Z', projects: {} }, now), []);
});

test('a project is known by a hash, never by its name', async () => {
  const k = await repoKey('pierre/secret');
  assert.match(k, /^[0-9a-f]{16}$/);
  assert.equal(k, await repoKey('pierre/secret'));
  assert.notEqual(k, await repoKey('pierre/other'));
});

// The free space of the dev server (#745): the reading the server leaves in FACTORY_DEV_DISK, then the decision.
const NOW_DISK = Date.parse('2026-11-06T12:00:00Z');
const reading = (free, ageMs = 0) => JSON.stringify({ free, at: (NOW_DISK - ageMs) / 1000 });

test('the free-space thresholds are those of the spec', () => {
  assert.deepEqual([DISK_VAR, DISK_FRESH_MS, DISK_LOW, DISK_FULL, DISK_BACK], ['FACTORY_DEV_DISK', 30 * 60_000, 15, 5, 10]);
});

test('a fresh reading gives the free space, anything else is unknown', () => {
  assert.equal(readDisk(reading(12), NOW_DISK), 12);
  assert.equal(readDisk(reading(0), NOW_DISK), 0);
  assert.equal(readDisk(reading(100, 29 * 60_000), NOW_DISK), 100);
  assert.equal(readDisk(reading(12, 31 * 60_000), NOW_DISK), null, 'older than 30 minutes');
  assert.equal(readDisk(reading(12, -10 * 60_000), NOW_DISK), null, 'from the future');
  const bad = ['', undefined, '12', 'null', '[]', '{', JSON.stringify({ free: '12', at: NOW_DISK / 1000 }), reading(140), reading(-1), reading(12.5), JSON.stringify({ free: 12 }), JSON.stringify({ free: 12, at: 'now' })];
  for (const raw of bad) assert.equal(readDisk(raw, NOW_DISK), null, String(raw));
});

// The last cleanup the server leaves in FACTORY_DEV_DISK (#749): seconds there, milliseconds in status.json.
test('a cleanup reading gives its date and room, a broken one nothing', () => {
  const A = Math.floor(NOW_DISK / 1000) - 3 * 3600;
  const E = Math.floor(NOW_DISK / 1000);
  const withCleanup = (cleanup) => JSON.stringify({ free: 40, at: E, cleanup });
  assert.deepEqual(readCleanup(`{"free":40,"at":${E},"cleanup":{"at":${A},"freed":1288490188}}`, NOW_DISK), { at: A * 1000, freed: 1288490188 });
  assert.deepEqual(readCleanup(withCleanup({ at: A, freed: 0 }), NOW_DISK), { at: A * 1000, freed: 0 });
  assert.equal(readCleanup(JSON.stringify({ free: 40, at: E }), NOW_DISK), null, 'no cleanup');
  assert.equal(readCleanup(withCleanup({ at: A, freed: -1 }), NOW_DISK), null, 'negative');
  assert.equal(readCleanup(withCleanup({ at: A, freed: 1.5 }), NOW_DISK), null, 'not an integer');
  assert.equal(readCleanup(withCleanup({ at: 'x', freed: 10 }), NOW_DISK), null, 'date not a number');
  assert.equal(readCleanup(withCleanup({ at: E + 600, freed: 10 }), NOW_DISK), null, '10 minutes ahead');
  assert.equal(readCleanup(withCleanup({ at: A }), NOW_DISK), null, 'no room');
  assert.equal(readCleanup(withCleanup(null), NOW_DISK), null, 'null');
  for (const raw of ['{', '', undefined, 'null', '[]']) assert.equal(readCleanup(raw, NOW_DISK), null, String(raw));
});

test('low under 15 %, full under 5 % until back above 10 %', () => {
  const seq = [[22, false, false], [12, true, false], [4, true, true], [7, true, true], [10, true, true], [11, true, false], [15, false, false]];
  let prev;
  for (const [free, low, full] of seq) {
    const next = diskStep(prev, free);
    assert.deepEqual(next, { free, low, full, where: 'disk' }, `at ${free} %`);
    prev = next;
  }
});

test('an unknown reading keeps the last decision, in either direction', () => {
  assert.deepEqual(diskStep({ free: 4, low: true, full: true, where: 'tmp' }, null), { free: null, low: true, full: true, where: 'tmp' });
  assert.deepEqual(diskStep(undefined, null), { free: null, low: false, full: false, where: 'disk' });
  assert.deepEqual(diskStep({ free: 22, low: false, full: false }, null), { free: null, low: false, full: false, where: 'disk' });
});

test('one space alert per crossing, with the owner\'s wording', () => {
  const d = (free, prev) => diskStep(prev, free);
  const step = (a, b) => { const p = d(a); return diskAlerts(p, d(b, p)); };
  const fullAlert = 'Serveur de dev presque plein (4 % de place libre sur le disque) : les tâches passent sur les machines GitHub.';
  assert.deepEqual(step(22, 12), ['Serveur de dev : il reste 12 % de place libre sur le disque.']);
  assert.deepEqual(step(22, 4), [fullAlert]);
  assert.deepEqual(step(12, 4), [fullAlert]);
  const full = d(4);
  assert.deepEqual(diskAlerts(full, d(7, full)), []);
  assert.deepEqual(step(7, 12), []);
  assert.deepEqual(step(12, 13), []);
  assert.deepEqual(step(12, 22), ['Serveur de dev : la place est revenue (22 % de place libre).']);
  assert.deepEqual(diskAlerts(full, d(22, full)), ['Serveur de dev : la place est revenue (22 % de place libre).']);
  assert.deepEqual(diskAlerts(full, d(null, full)), []);
  assert.deepEqual(diskAlerts(d(22), d(null, d(22))), []);
  const lowUnknown = d(null, d(12));
  assert.deepEqual(diskAlerts(lowUnknown, d(12, lowUnknown)), []);
  assert.deepEqual(diskAlerts(undefined, d(22)), []);
});

// Issue #931: the reading says which is low, the disk of the runners or a /tmp of its own; an older reading is the disk.
test('the reading says whether /tmp or the disk is low, and the alert names it', () => {
  const raw = (where) => JSON.stringify({ free: 12, at: NOW_DISK / 1000, ...(where === undefined ? {} : { where }) });
  assert.equal(readDiskWhere(raw('tmp')), 'tmp');
  for (const w of ['disk', undefined, 'TMP', 3, '/tmp']) assert.equal(readDiskWhere(raw(w)), 'disk', String(w));
  for (const bad of ['', undefined, '{', 'null']) assert.equal(readDiskWhere(bad), 'disk', String(bad));
  const tmp = (free, prev) => diskStep(prev, free, 'tmp');
  assert.equal(tmp(12).where, 'tmp');
  const [low] = diskAlerts(tmp(22), tmp(12, tmp(22)));
  assert.match(low, /12 %/);
  assert.match(low, /\/tmp/);
  assert.doesNotMatch(low, /disque/);
  const [full] = diskAlerts(tmp(22), tmp(4, tmp(22)));
  assert.match(full, /\/tmp/);
  const [disk] = diskAlerts(diskStep(undefined, 22), diskStep(diskStep(undefined, 22), 12));
  assert.match(disk, /disque/);
  assert.doesNotMatch(disk, /\/tmp/);
});

test('a full server sends a private project to GitHub, but offline wins', () => {
  const base = { isPrivate: true, project: 'default', general: 'dev-server', key: 'ok', online: 2, full: true };
  assert.deepEqual(decideMachine(base), { machine: 'github', reason: 'full' });
  assert.deepEqual(decideMachine({ ...base, online: 0 }), { machine: 'github', reason: 'offline' });
  assert.deepEqual(decideMachine({ ...base, isPrivate: false }), { machine: 'github', reason: 'public' });
  assert.deepEqual(decideMachine({ ...base, project: 'github' }), { machine: 'github', reason: 'setting' });
  assert.deepEqual(decideMachine({ ...base, key: 'missing' }), { machine: 'github', reason: 'no-key' });
  assert.deepEqual(decideMachine({ ...base, full: false }), { machine: 'dev-server', reason: 'online' });
});

test('from full to offline the « hors ligne » alert is sent; between online and full, none', () => {
  const p = (reason) => ({ name: 'mon-projet', reason });
  const down = alertsFor({ key: 'ok', projects: { a: p('full') } }, { key: 'ok', projects: { a: p('offline') } });
  assert.equal(down.length, 1);
  assert.match(down[0], /hors ligne/);
  assert.deepEqual(alertsFor({ key: 'ok', projects: { a: p('online') } }, { key: 'ok', projects: { a: p('full') } }), []);
  assert.deepEqual(alertsFor({ key: 'ok', projects: { a: p('full') } }, { key: 'ok', projects: { a: p('online') } }), []);
});

test('an outage carried through almost full ends with « de nouveau en ligne », and is not announced twice', () => {
  const p = (reason, outage) => ({ name: 'mon-projet', reason, ...(outage ? { outage } : {}) });
  const st = (x) => ({ key: 'ok', projects: { a: x } });
  assert.deepEqual(alertsFor(st(p('offline', true)), st(p('full', true))), []);
  const up = alertsFor(st(p('full', true)), st(p('online')));
  assert.equal(up.length, 1);
  assert.match(up[0], /de nouveau en ligne/);
  assert.deepEqual(alertsFor(st(p('full', true)), st(p('offline', true))), []);
});

// Issue #868: the « Déployer » command waits for the project's own deploy runner, decided by the setting only.
test('a deploy waits for its own runner: decided by the setting only', () => {
  assert.equal(DEPLOY_LABEL, 'factory-mise-en-ligne');
  assert.equal(DEPLOY_VAR, 'FACTORY_RUNS_ON_DEPLOY');
  assert.equal(decideDeploy({ isPrivate: true, project: 'default', general: 'dev-server' }), true);
  assert.equal(decideDeploy({ isPrivate: true, project: 'dev-server', general: 'github' }), true);
  assert.equal(decideDeploy({ isPrivate: false, project: 'default', general: 'dev-server' }), false);
  assert.equal(decideDeploy({ isPrivate: true, project: 'github', general: 'dev-server' }), false);
  assert.equal(decideDeploy({ isPrivate: true, project: 'default', general: 'github' }), false);
});

test('a job waiting for the deploy runner is never stuck', () => {
  assert.deepEqual(stuckJobs([{ status: 'queued', labels: ['factory-mise-en-ligne'] }]), []);
  assert.deepEqual(stuckJobs([{ status: 'queued', labels: ['factory-mise-en-ligne', 'self-hosted'] }]), []);
  assert.deepEqual(stuckJobs([{ status: 'queued', labels: ['factory-mise-en-ligne', 'factory-dev'] }], ['factory-dev']), []);
});
