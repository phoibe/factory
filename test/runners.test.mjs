import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSettings, onlineRunners, registeredRunners, decideMachine, decideKeys, runsOnValue, stuckJobs, labelStuckJobs, secureAlert, alertsFor, repoKey, DEFAULT_LABELS, KEY_LABEL, KEYS_VAR, LEGACY_LIGHT_LABEL, LEGACY_LIGHT_VAR } from '../scripts/lib/runners.mjs';

const runner = (status, labels) => ({ status, labels: labels.map((name) => ({ name })) });

test('settings default to the dev server with the self-hosted label', () => {
  const night = { from: 22, to: 7 };
  assert.deepEqual(readSettings(null), { machine: 'dev-server', labels: DEFAULT_LABELS, night });
  assert.deepEqual(readSettings({ machine: 'github', labels: ['self-hosted', 'factory'] }), { machine: 'github', labels: ['self-hosted', 'factory'], night });
  assert.deepEqual(readSettings({ machine: 'moon', labels: [] }), { machine: 'dev-server', labels: DEFAULT_LABELS, night });
});

test('the night defaults to 22-7 and a wrong one falls back', () => {
  assert.deepEqual(readSettings({}).night, { from: 22, to: 7 });
  assert.deepEqual(readSettings({ night: { from: 23, to: 6 } }).night, { from: 23, to: 6 });
  assert.deepEqual(readSettings({ night: { from: 0, to: 23 } }).night, { from: 0, to: 23 });
  for (const bad of [{ from: 24, to: 7 }, { from: 7, to: 7 }, '22', { from: -1, to: 7 }, { from: 22.5, to: 7 }, { from: '22', to: '7' }, null]) {
    assert.deepEqual(readSettings({ night: bad }).night, { from: 22, to: 7 }, JSON.stringify(bad));
  }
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
  assert.equal(LEGACY_LIGHT_LABEL, 'factory-leger');
  assert.equal(LEGACY_LIGHT_VAR, 'FACTORY_RUNS_ON_LIGHT');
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
