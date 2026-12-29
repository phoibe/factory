import { test } from 'node:test';
import assert from 'node:assert/strict';
import { machineLine, repoKey } from '../panel/machine.mjs';

const status = (projects, key = 'ok') => ({ key, projects });
const base = { isPrivate: true, general: 'dev-server', project: 'default', hash: 'h' };

test('a public project always says GitHub', () => {
  assert.match(machineLine({ ...base, isPrivate: false, status: status({}) }).text, /Projet public.*machines GitHub/);
});

test('a project set to GitHub says so, whatever the server', () => {
  assert.match(machineLine({ ...base, project: 'github', status: status({ h: { reason: 'online' } }) }).text, /machines GitHub, comme demandé/);
  assert.match(machineLine({ ...base, general: 'github', status: null }).text, /machines GitHub, comme demandé/);
});

test('never checked yet', () => {
  assert.equal(machineLine({ ...base, status: null }).text, 'Serveur de dev : pas encore vérifié, machines GitHub en attendant.');
});

test('without the key, the panel says the key is missing', () => {
  const l = machineLine({ ...base, status: status({}, 'missing') });
  assert.equal(l.text, "Serveur de dev : clé d'accès manquante. Les tâches tournent sur les machines GitHub.");
  assert.equal(l.tone, 'warn');
  const refused = machineLine({ ...base, status: status({}, 'refused') });
  assert.match(refused.text, /clé d'accès manquante/);
  assert.match(refused.text, /Plus de secours automatique/);
});

test('online, offline with GitHub as backup', () => {
  assert.deepEqual(machineLine({ ...base, status: status({ h: { reason: 'online' } }) }), { text: 'Serveur de dev : en ligne, place libre inconnue.', tone: 'ok' });
  assert.deepEqual(machineLine({ ...base, status: status({ h: { reason: 'offline' } }) }), { text: 'Serveur de dev : hors ligne, GitHub en secours.', tone: 'warn' });
});

test('a switch that failed says it is retried', () => {
  assert.match(machineLine({ ...base, status: status({ h: { reason: 'online', error: true } }) }).text, /pas pu se faire.*prochain contrôle/);
});

test('a setting changed since the last check is applied at the next one', () => {
  assert.match(machineLine({ ...base, status: status({ h: { reason: 'setting' } }) }).text, /15 minutes au plus/);
  assert.match(machineLine({ ...base, status: status({}) }).text, /15 minutes au plus/);
});

test('the hash is the one the factory writes', async () => {
  const { repoKey: fromScripts } = await import('../scripts/lib/runners.mjs');
  assert.equal(await repoKey(123), await fromScripts('123'));
});

test('no key while the project was left on the server: the backup is off', () => {
  assert.match(machineLine({ ...base, status: status({ h: { machine: 'dev-server', reason: 'online', stale: true } }, 'missing') }).text, /Plus de secours automatique/);
});

// ---- Issue #504: a private project the dev server's key does not see ----------------------------------------------
import { forgottenProjects, runnerAlertText, RUNNER_KEYS_URL } from '../panel/machine.mjs';

const NOW = Date.parse('2026-11-19T12:00:00Z');
const checked = (projects, extra = {}) => ({ key: 'ok', checkedAt: '2026-11-19T11:50:00Z', projects, ...extra });
const p = (name, extra = {}) => ({ name, hash: `h-${name}`, isPrivate: true, created: '2026-11-01T00:00:00Z', project: 'default', ...extra });

test('a private project on the dev server, missing from a check made after its creation, is forgotten', () => {
  assert.deepEqual(forgottenProjects({ status: checked({ 'h-seen': { reason: 'online' } }), general: 'dev-server', projects: [p('seen'), p('atlas')], now: NOW }), ['atlas']);
});

test('public projects and projects set to GitHub are never forgotten', () => {
  const projects = [p('pub', { isPrivate: false }), p('gh', { project: 'github' }), p('all-gh')];
  assert.deepEqual(forgottenProjects({ status: checked({}), general: 'dev-server', projects: projects.slice(0, 2), now: NOW }), []);
  assert.deepEqual(forgottenProjects({ status: checked({}), general: 'github', projects: [projects[2]], now: NOW }), []);
  assert.deepEqual(forgottenProjects({ status: checked({}), general: 'github', projects: [p('own', { project: 'dev-server' })], now: NOW }), ['own']);
});

test('a project created after the last check is not forgotten yet', () => {
  assert.deepEqual(forgottenProjects({ status: checked({}), general: 'dev-server', projects: [p('new', { created: '2026-11-19T11:55:00Z' })], now: NOW }), []);
  assert.deepEqual(forgottenProjects({ status: checked({}), general: 'dev-server', projects: [p('unknown', { created: null })], now: NOW }), []);
});

test('no recent check, no check at all, or a key problem: the usual alerts speak instead', () => {
  const projects = [p('atlas')];
  assert.deepEqual(forgottenProjects({ status: checked({}, { checkedAt: '2026-11-19T08:00:00Z' }), general: 'dev-server', projects, now: NOW }), []);
  assert.deepEqual(forgottenProjects({ status: { key: 'ok', projects: {} }, general: 'dev-server', projects, now: NOW }), []);
  assert.deepEqual(forgottenProjects({ status: null, general: 'dev-server', projects, now: NOW }), []);
  assert.deepEqual(forgottenProjects({ status: checked({}, { key: 'refused' }), general: 'dev-server', projects, now: NOW }), []);
});

test('the banner names every forgotten project', () => {
  assert.equal(runnerAlertText(['atlas']), "atlas n'est pas vu par le serveur de dev\u00a0: ses tâches consomment vos minutes GitHub.");
  assert.equal(runnerAlertText(['a', 'b', 'c']), "a, b et c ne sont pas vus par le serveur de dev\u00a0: leurs tâches consomment vos minutes GitHub.");
  assert.equal(RUNNER_KEYS_URL, 'https://github.com/settings/personal-access-tokens');
});

test('the settings line warns instead of « pris en compte au prochain contrôle » once a later check missed the project', () => {
  const line = machineLine({ ...base, status: checked({}), created: '2026-11-01T00:00:00Z', now: NOW });
  assert.equal(line.tone, 'warn');
  assert.equal(line.keys, true);
  assert.equal(line.text, "Ce projet n'est pas vu par le serveur de dev\u00a0: ses tâches consomment vos minutes GitHub.");
  const fresh = machineLine({ ...base, status: checked({}), created: '2026-11-19T11:55:00Z', now: NOW });
  assert.match(fresh.text, /pris en compte au prochain contrôle/);
});

test('an unknown machine value follows the general setting, like the dev server check (review of #504)', () => {
  assert.deepEqual(forgottenProjects({ status: checked({}), general: 'github', projects: [p('typo', { project: 'Github' })], now: NOW }), []);
  assert.match(machineLine({ ...base, project: 'Github', general: 'github', status: checked({}), created: '2026-11-01T00:00:00Z', now: NOW }).text, /comme demandé/);
});

// Review #556, finding 1: GitHub lets the browser keep `contents` answers 60 s, and the PUT does not invalidate the
// GET (`?ref=` differs): a cached read gives an old sha, so a second save fails and a reopened page shows old values.
test('the runner files are read past the browser cache, a failed read told apart from a missing file', async () => {
  const { readRunnersFile } = await import('../panel/machine.mjs');
  const calls = [];
  const answer = (value) => async (url, init) => { calls.push([url, init]); if (value instanceof Error) throw value; return value; };
  const b64 = (s) => Buffer.from(s).toString('base64');
  const file = await readRunnersFile(answer({ content: b64('{"machine":"github"}'), sha: 's1' }), 'settings.json');
  assert.deepEqual(file, { json: { machine: 'github' }, sha: 's1', unreadable: false });
  assert.deepEqual(calls[0], ['/repos/phoibe/factory/contents/settings.json?ref=factory-runners', { cache: 'no-store' }]);
  const missing = Object.assign(new Error('nope'), { status: 404 });
  assert.deepEqual(await readRunnersFile(answer(missing), 'status.json'), { json: null, sha: null, unreadable: false });
  const down = Object.assign(new Error('down'), { status: 502 });
  assert.deepEqual(await readRunnersFile(answer(down), 'status.json'), { json: null, sha: null, unreadable: true });
  assert.deepEqual(await readRunnersFile(answer({ content: b64('{oops'), sha: 's2' }), 'settings.json'), { json: null, sha: 's2', unreadable: true });
  assert.deepEqual(await readRunnersFile(answer(null), 'settings.json'), { json: null, sha: null, unreadable: false });
  assert.equal(calls.length, 5);
  assert.ok(calls.every(([, init]) => init.cache === 'no-store'));
});

// ---- Issue #745: the dev server's free space ---------------------------------------------------------------------------
import { diskOf, diskBanner, diskCardNote, cleanupText, CARD_FULL } from '../panel/machine.mjs';

const at = (disk, extra = {}) => ({ key: 'ok', checkedAt: '2026-11-19T11:50:00Z', ...(disk === undefined ? {} : { disk }), projects: {}, ...extra });

test('the banner gives the figure under 15 %, « presque plein » under 5 %', () => {
  assert.equal(diskBanner(at({ free: 12, low: true, full: false }), NOW), 'Serveur de dev : 12 % de place libre.');
  assert.equal(diskBanner(at({ free: 4, low: true, full: true }), NOW), 'Serveur de dev presque plein : 4 % de place libre. Les tâches passent sur les machines GitHub.');
  // Back to 7 %: still « presque plein » until above 10 % (the check keeps `full`).
  assert.equal(diskBanner(at({ free: 7, low: true, full: true }), NOW), 'Serveur de dev presque plein : 7 % de place libre. Les tâches passent sur les machines GitHub.');
  assert.equal(diskBanner(at({ free: null, low: true, full: true }), NOW), 'Serveur de dev presque plein : place libre inconnue. Les tâches passent sur les machines GitHub.');
});

// Issue #1003: the time of the measure, in Paris.
test('the banner gives the time of the measure, only when it is known', () => {
  const said = (d) => diskBanner(at({ low: true, full: false, free: 8, ...d }), NOW);
  const time = (iso) => said({ at: Date.parse(iso) });
  assert.equal(time('2026-12-29T11:32:00Z'), 'Serveur de dev : 8 % de place libre à\u00a012\u00a0h\u00a032.');
  assert.equal(said({ free: 3, full: true, at: Date.parse('2026-12-29T11:32:00Z') }), 'Serveur de dev presque plein : 3 % de place libre à\u00a012\u00a0h\u00a032. Les tâches passent sur les machines GitHub.');
  assert.match(time('2026-07-01T05:05:00Z'), /à\u00a07\u00a0h\u00a005\.$/);
  assert.match(time('2026-12-29T23:05:00Z'), /à\u00a00\u00a0h\u00a005\.$/);
  for (const bad of [undefined, null, '1', NaN, 1e20]) assert.equal(said({ at: bad }), 'Serveur de dev : 8 % de place libre.');
  assert.equal(said({ free: null, full: true, at: NOW }), 'Serveur de dev presque plein : place libre inconnue. Les tâches passent sur les machines GitHub.');
  assert.match(said({ at: NOW, cleanup: { at: NOW, freed: 0 } }), /\d\d\. Dernier ménage/);
  const line = machineLine({ ...base, status: at({ free: 42, low: false, full: false, at: NOW }, { projects: { h: { reason: 'online' } } }), now: NOW });
  assert.equal(line.text, 'Serveur de dev : en ligne, 42 % de place libre.');
});

test('no banner above 15 %, without a reading, or from an old check', () => {
  assert.equal(diskBanner(at({ free: 22, low: false, full: false }), NOW), null);
  assert.equal(diskBanner(at(undefined), NOW), null);
  assert.equal(diskBanner(at({ free: null, low: true, full: false }), NOW), null);
  assert.equal(diskBanner(at({ free: 12, low: true, full: false }, { checkedAt: '2026-11-19T09:00:00Z' }), NOW), null);
  assert.equal(diskBanner(null, NOW), null);
  assert.deepEqual(diskOf(at({ free: 12, low: true, full: false }, { checkedAt: '2026-11-19T09:00:00Z' }), NOW), { free: null, low: false, full: false, cleanup: null });
  assert.deepEqual(diskOf(at({ free: 12, low: true, full: false }), NOW), { free: 12, low: true, full: false, cleanup: null });
});

test('the card mention only for a project sent to GitHub because the server is almost full', () => {
  const s = (reason, extra) => at({ free: 4, low: true, full: true }, { projects: { h: { machine: reason === 'online' ? 'dev-server' : 'github', reason } }, ...extra });
  assert.equal(CARD_FULL, 'serveur de dev presque plein : contrôles sur les machines GitHub');
  assert.equal(diskCardNote(s('full'), 'h', NOW), CARD_FULL);
  assert.equal(diskCardNote(s('online'), 'h', NOW), null);
  assert.equal(diskCardNote(s('offline'), 'h', NOW), null);
  assert.equal(diskCardNote(s('full'), 'other', NOW), null);
  assert.equal(diskCardNote(s('full', { checkedAt: '2026-11-19T09:00:00Z' }), 'h', NOW), null);
  assert.equal(diskCardNote(null, 'h', NOW), null);
});

test('the settings line carries the free space', () => {
  const line = (disk, reason) => machineLine({ ...base, status: at(disk, { projects: { h: { reason } } }), now: NOW });
  assert.match(line({ free: 42, low: false, full: false }, 'online').text, /42 % de place libre/);
  assert.equal(line({ free: 42, low: false, full: false }, 'online').tone, 'ok');
  assert.match(line(undefined, 'online').text, /place libre inconnue/);
  const full = line({ free: 4, low: true, full: true }, 'full');
  assert.equal(full.text, 'Serveur de dev presque plein : 4 % de place libre, GitHub en secours.');
  assert.equal(full.tone, 'warn');
  assert.match(line({ free: null, low: true, full: true }, 'full').text, /presque plein : place libre inconnue/);
});

// ---- Issue #749: the date and room of the dev server's last cleanup --------------------------------------------------
test('the settings line and the banner give the date and room of the last cleanup', () => {
  const cleanup = { at: Date.parse('2026-12-09T03:10:00Z'), freed: Math.round(1.2 * 1024 ** 3) };
  const line = (disk) => machineLine({ ...base, status: at(disk, { projects: { h: { reason: 'online' } } }), now: NOW });
  const online = line({ free: 42, low: false, full: false, cleanup }).text;
  for (const re of [/42 % de place libre/, /\b9\b/, /1,2 Go/]) assert.match(online, re);
  const banner = diskBanner(at({ free: 12, low: true, full: false, cleanup }), NOW);
  for (const re of [/12 %/, /\b9\b/, /1,2 Go/]) assert.match(banner, re);
  const fullBanner = diskBanner(at({ free: 4, low: true, full: true, cleanup }), NOW);
  for (const re of [/4 %/, /\b9\b/, /1,2 Go/]) assert.match(fullBanner, re);
  const fullLine = machineLine({ ...base, status: at({ free: 4, low: true, full: true, cleanup }, { projects: { h: { reason: 'full' } } }), now: NOW }).text;
  for (const re of [/4 %/, /\b9\b/, /1,2 Go/]) assert.match(fullLine, re);
  assert.match(line({ free: 42, low: false, full: false, cleanup: { ...cleanup, freed: 300 * 1024 ** 2 } }).text, /300 Mo/);
  // Nothing removed: the date stays, with no « 0 Mo ».
  const nothing = line({ free: 42, low: false, full: false, cleanup: { ...cleanup, freed: 0 } }).text;
  assert.match(nothing, /\b9\b/);
  assert.doesNotMatch(nothing, /\b0 Mo|Go/);
  // Without a cleanup (or a broken one), today's texts.
  assert.equal(line({ free: 42, low: false, full: false, cleanup: null }).text, 'Serveur de dev : en ligne, 42 % de place libre.');
  assert.equal(line({ free: 42, low: false, full: false, cleanup: { at: 'x', freed: 3 } }).text, 'Serveur de dev : en ligne, 42 % de place libre.');
  assert.equal(diskBanner(at({ free: 12, low: true, full: false, cleanup: null }), NOW), 'Serveur de dev : 12 % de place libre.');
  // The cleanup alone never makes a banner.
  assert.equal(diskBanner(at({ free: 42, low: false, full: false, cleanup }), NOW), null);
});

test('the cleanup date is the Paris day', () => {
  // 23:30 UTC on 9 December is already 10 December in Paris.
  const late = cleanupText({ at: Date.parse('2026-12-09T23:30:00Z'), freed: 2 * 1024 ** 3 });
  assert.match(late, /\b10\b/);
  assert.match(late, /2,0 Go/);
  assert.equal(cleanupText(null), null);
});

test('a cleanup with a broken date or room is not shown, and 1024 Mo reads as 1,0 Go', () => {
  const day = Date.parse('2026-12-09T03:10:00Z');
  for (const bad of [{ at: 1e20, freed: 10 }, { at: day + 0.5, freed: 10 }, { at: day, freed: 10.5 }, { at: day, freed: -1 }, { at: NaN, freed: 1 }, { at: day }]) {
    assert.equal(cleanupText(bad), null, JSON.stringify(bad));
    const text = machineLine({ ...base, status: at({ free: 42, low: false, full: false, cleanup: bad }, { projects: { h: { reason: 'online' } } }), now: NOW }).text;
    assert.doesNotMatch(text, /Invalid|ménage/, JSON.stringify(bad));
  }
  assert.match(cleanupText({ at: day, freed: 1024 * 1024 ** 2 - 1000 }), /1,0 Go/);
  assert.doesNotMatch(cleanupText({ at: day, freed: 1024 * 1024 ** 2 - 1000 }), /Mo/);
  assert.match(cleanupText({ at: day, freed: 1023 * 1024 ** 2 }), /1023 Mo/);
});

test('an old status shows no cleanup', () => {
  const cleanup = { at: Date.parse('2026-11-19T03:10:00Z'), freed: 1024 ** 3 };
  assert.equal(diskOf(at({ free: 12, low: true, full: false, cleanup }, { checkedAt: '2026-11-19T09:00:00Z' }), NOW).cleanup, null);
  assert.deepEqual(diskOf(at({ free: 12, low: true, full: false, cleanup }), NOW).cleanup, cleanup);
});

// ---- Issue #734: a private project on the server without key runners is « à sécuriser » ------------------------------
import { SECURE_TEXT, installCommand } from '../panel/machine.mjs';

test('a private project on the server without key runners is to secure', () => {
  assert.equal(SECURE_TEXT, "À sécuriser : relancez la commande d'installation sur le serveur");
  for (const reason of ['online', 'offline']) {
    const l = machineLine({ ...base, status: status({ h: { reason, machine: 'dev-server', toSecure: true } }) });
    assert.equal(l.secure, true);
    assert.equal(l.text, SECURE_TEXT);
    assert.equal(l.tone, 'warn');
  }
});

test('once its key runners are seen, the line is « Serveur de dev : en ligne. » again', () => {
  const l = machineLine({ ...base, status: status({ h: { reason: 'online', machine: 'dev-server', keys: true } }) });
  assert.equal(l.text, 'Serveur de dev : en ligne, place libre inconnue.');
  assert.ok(!l.secure);
});

test('a public project, a project set to GitHub, and a project the check never saw are never to secure', () => {
  const stale = status({ h: { reason: 'online', toSecure: true } });
  assert.ok(!machineLine({ ...base, isPrivate: false, status: stale }).secure);
  assert.ok(!machineLine({ ...base, project: 'github', status: stale }).secure);
  assert.ok(!machineLine({ ...base, general: 'github', status: stale }).secure);
  assert.ok(!machineLine({ ...base, status: null }).secure);
  assert.ok(!machineLine({ ...base, status: status({}) }).secure);
});

test('a lost key speaks first', () => {
  const l = machineLine({ ...base, status: status({ h: { reason: 'online', machine: 'dev-server', toSecure: true } }, 'refused') });
  assert.ok(!l.secure);
  assert.notEqual(l.text, SECURE_TEXT);
  assert.equal(l.tone, 'warn');
});

test('the command is the install command filled in for the project', () => {
  const cmd = installCommand('phoibe/mon-appli');
  assert.ok(cmd.endsWith('dev-server.sh) phoibe/mon-appli'));
  assert.ok(!cmd.includes('--leger'));
});


test('a public project whose runners are still on the dev server gets a warning with the steps (issue #866)', () => {
  const l = machineLine({ ...base, isPrivate: false, status: status({ h: { reason: 'public', exposed: true } }) });
  assert.equal(l.tone, 'warn');
  assert.match(l.text, /runners/);
  assert.match(l.text, /Settings/);
  assert.equal(machineLine({ ...base, isPrivate: false, status: status({ h: { reason: 'public' } }) }).tone, 'muted');
});

test('a private project meant for the server without any runner shows the install command (issue #866)', () => {
  const l = machineLine({ ...base, status: status({ h: { reason: 'offline', install: true } }) });
  assert.equal(l.secure, true);
  assert.equal(l.tone, 'warn');
});

// ---- Issue #958: the deploy runner of a project that deploys itself ------------------------------------------------
import { deployRunnerState, deployAlert, deployCardLine } from '../panel/machine.mjs';

const deploying = (over = {}) => deployRunnerState({ status: checked({ h: { reason: 'online', deploy: 'missing' } }), hash: 'h', isPrivate: true, project: 'default', deploy: './deploy.sh', now: NOW, ...over });

test('the deploy runner state follows the last check', () => {
  for (const state of ['online', 'offline', 'missing']) assert.equal(deploying({ status: checked({ h: { deploy: state } }) }), state);
});

test('a project whose deploys never wait for the server has no deploy runner state', () => {
  assert.equal(deploying({ isPrivate: false }), null);
  assert.equal(deploying({ project: 'github' }), null);
  assert.equal(deploying({ status: checked({ h: {} }, { general: 'github' }) }), null);
  assert.equal(deploying({ deploy: undefined }), null);
  assert.equal(deploying({ deploy: '  ' }), null);
});

test('without a recent check, a working key or a reading, the deploy runner is unknown, never absent', () => {
  const h = { deploy: 'missing' };
  for (const status of [null, {}, checked({ h }, { checkedAt: '2026-11-19T09:00:00Z' }), checked({ h }, { key: 'refused' }), checked({}), checked({ h: {} }), checked({ h: { deploy: 'x' } })]) {
    assert.equal(deploying({ status }), 'unknown', JSON.stringify(status));
  }
});

test('the panel warns only about a deploy runner known to be missing or off, and tells them apart', () => {
  for (const state of [null, 'online', 'unknown']) assert.equal(deployAlert(state), null);
  assert.notEqual(deployAlert('missing').help, deployAlert('offline').help);
  assert.equal(deployAlert('missing').text, deployAlert('offline').text);
});

test('the release card gives the command when the runner is absent, asks to look when unknown, and is silent when connected', () => {
  const cmd = installCommand('pierre/app');
  for (const state of [null, 'online']) assert.equal(deployCardLine(state, 'pierre/app'), '');
  for (const state of ['missing', 'offline']) assert.ok(deployCardLine(state, 'pierre/app').includes(cmd));
  assert.notEqual(deployCardLine('missing', 'pierre/app'), deployCardLine('offline', 'pierre/app'));
  assert.ok(deployCardLine('unknown', 'pierre/app'));
  assert.ok(!deployCardLine('unknown', 'pierre/app').includes(cmd));
});
