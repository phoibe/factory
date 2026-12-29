import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { namesFollowed } from './followed-names.mjs';
import { installGuard } from './production-guard.mjs';

const SCRIPT = resolve('scripts/dev-server.sh');
const STUBS = resolve('test/fixtures/fake-dev-server');

// Runs the dev-server script against a fake GitHub (runner list in runners.txt) and a fake server (stubs on PATH).
// The first install of « phoibe/prive » on an empty server, which most tests start from, is made once and copied.
function run(args, options = {}) {
  if (args.length === 1 && args[0] === 'phoibe/prive' && Object.keys(options).length === 0) return freshInstall();
  return runScript(args, options);
}

// The first install of « phoibe/prive » on an empty fake server, made once for the whole file: each call gets its own
// copy (hard links between its files kept, its own folder named in every file that named the original's), with the
// result the script gave.
let template;
async function freshInstall() {
  template ??= runScript(['phoibe/prive']);
  const first = await template;
  const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
  execFileSync('cp', ['-a', `${first.fake}/.`, fake]);
  let named = [];
  try {
    named = execFileSync('grep', ['-rlZF', '--', first.fake, fake], { encoding: 'utf8' }).split('\0').filter(Boolean);
  } catch (err) {
    if (err.status !== 1) throw err; // 1: no file names it
  }
  for (const f of named) writeFileSync(f, readFileSync(f, 'utf8').replaceAll(first.fake, fake));
  const links = execFileSync('find', [fake, '-type', 'l', '-lname', `${first.fake}*`, '-print0'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const l of links) {
    const to = readlinkSync(l).replace(first.fake, fake);
    rmSync(l);
    symlinkSync(to, l);
  }
  const moved = (text) => text.replaceAll(first.fake, fake);
  return { ...first, out: moved(first.out), log: moved(first.log), runners: readFileSync(join(fake, 'runners.txt'), 'utf8'), fake };
}

function runScript(args, { runners = '', fake, answers = [], env = {} } = {}) {
  fake ??= mkdtempSync(join(tmpdir(), 'dev-server-'));
  if (!existsSync(join(fake, 'runners.txt'))) writeFileSync(join(fake, 'runners.txt'), runners);
  writeFileSync(join(fake, 'log'), '');
  const fullEnv = { PATH: `${STUBS}:/usr/bin:/bin`, HOME: fake, FAKE: fake, DEV_SERVER_ROOT: join(fake, 'runners'), DEV_SERVER_KEY_ROOT: join(fake, 'key-runners'), DEV_SERVER_SCAN: join(fake, 'elsewhere'), DEV_SERVER_SYSTEMD: join(fake, 'systemd'), DEV_SERVER_CACHE: join(fake, 'cache'), DEV_SERVER_LIB: join(fake, 'lib'), DEV_SERVER_SHARED: join(fake, 'shared'), DEV_SERVER_STATE: join(fake, 'state'), DEV_SERVER_RUN: join(fake, 'run'), DEV_SERVER_POLL_SECONDS: '0', DEV_SERVER_PROC: join(fake, 'proc'), DEV_SERVER_TMP: join(fake, 'tmp'), DEV_SERVER_NODE: join(STUBS, 'node'), DEV_SERVER_CLEANUP_TRACE: join(fake, 'trace'), DEV_SERVER_MACHINE_LOCK: join(fake, 'machine.lock'), ...env };
  mkdirSync(join(fake, 'systemd'), { recursive: true });
  return new Promise((done) => {
    const child = execFile('bash', [SCRIPT, ...args], { env: fullEnv, encoding: 'utf8', timeout: 240_000 }, (err, out, stderr) => {
      done({ code: err ? err.code : 0, out: `${out}${stderr}`, log: readFileSync(join(fake, 'log'), 'utf8'), runners: readFileSync(join(fake, 'runners.txt'), 'utf8'), fake });
    });
    // A script that stops before reading its input (a refusal) closes it: that is not an error of the test.
    child.stdin.on('error', () => {});
    child.stdin.end(answers.join('\n') + (answers.length ? '\n' : ''));
  });
}

// A runner set up by hand before the factory, in another folder of the server.
function handMadeRunner(name, repo) {
  const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
  const dir = join(fake, 'elsewhere', 'actions-runner');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.runner'), `{\n  "agentName": "${name}",\n  "gitHubUrl": "https://github.com/${repo}"\n}\n`);
  writeFileSync(join(dir, 'svc.sh'), '#!/usr/bin/env bash\necho "svc.sh $* in $(basename "$PWD")" >> "$FAKE/log"\n[ "$1" = install ] && touch .service\nexit 0\n', { mode: 0o755 });
  return fake;
}

// A runner installed before the factory under its own isolated account (« gh-runner »), with a systemd service written
// by hand (no « .service » file from svc.sh in its folder), as on a server hardened by the owner. GitHub knows its
// runner (number `id`, its name) unless `registered` is false: a « .runner » forged by another account of the server.
function isolatedRunner(name, repo, { groups = 'gh-runner', id = 91, registered = true } = {}) {
  const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
  const dir = join(fake, 'elsewhere', 'gh-runner', 'appli');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.runner'), `{\n  "agentId": ${id},\n  "agentName": "${name}",\n  "gitHubUrl": "https://github.com/${repo}"\n}\n`);
  if (registered) writeFileSync(join(fake, 'registered.txt'), `${repo} ${id} ${name}\n`);
  writeFileSync(join(dir, '.owner'), 'gh-runner\n');
  writeFileSync(join(dir, 'svc.sh'), '#!/usr/bin/env bash\necho "svc.sh $* in $(basename "$PWD")" >> "$FAKE/log"\nexit 0\n', { mode: 0o755 });
  // Its own private copy of the runner software, as the runner's installer left it (files of the account).
  mkdirSync(join(dir, 'bin'));
  mkdirSync(join(dir, 'externals', 'node24', 'bin'), { recursive: true });
  writeFileSync(join(dir, 'bin', 'Runner.Listener'), 'listener of its own\n');
  writeFileSync(join(dir, 'bin', 'runsvc.sh'), '#!/usr/bin/env bash\n');
  writeFileSync(join(dir, 'externals', 'node24', 'bin', 'node'), '#!/usr/bin/env bash\n');
  writeFileSync(join(dir, 'run.sh'), '#!/usr/bin/env bash\n');
  writeFileSync(join(dir, 'runsvc.sh'), '#!/usr/bin/env bash\n# node20\n');
  mkdirSync(join(dir, '_work'));
  writeFileSync(join(dir, '_work', 'keep'), 'job');
  mkdirSync(join(fake, 'users'));
  writeFileSync(join(fake, 'users', 'gh-runner'), `${groups}\n`);
  mkdirSync(join(fake, 'systemd'), { recursive: true });
  writeFileSync(join(fake, 'systemd', `actions.runner.${repo.replace('/', '-')}.${name}.service`), `[Service]\nExecStart=${dir}/runsvc.sh\nUser=gh-runner\nWorkingDirectory=${dir}\n`);
  return { fake, env: { DEV_SERVER_SYSTEMD: join(fake, 'systemd'), FAKE_RUNNER_USER: /\b(docker|sudo)\b/.test(groups) ? 'factory-runner' : 'gh-runner' } };
}

// Three runners made by this command (1, 2 and 3), as left by an install that went wrong once: runner 3 is a copy of
// runner 2 with its own name, service and GitHub entry. `busy` marks runner 3 as running a job.
// A server where the project has code runners 1, 2 and 3 (two from an earlier version that wanted two, and a stray
// third): issue #792 keeps runner 1 only. `busy` marks runner 3 as running a job.
async function threeRunners({ busy = false } = {}) {
  const first = await run(['phoibe/prive']);
  const runners = join(first.fake, 'runners');
  let list = first.runners;
  for (const n of [2, 3]) {
    cpSync(join(runners, 'phoibe-prive-1'), join(runners, `phoibe-prive-${n}`), { recursive: true });
    writeFileSync(join(runners, `phoibe-prive-${n}`, '.runner'), `{\n  "agentName": "devbox-prive-${n}",\n  "gitHubUrl": "https://github.com/phoibe/prive"\n}\n`);
    writeFileSync(join(first.fake, 'systemd', `actions.runner.phoibe-prive.devbox-prive-${n}.service`), `[Service]\nExecStart=${runners}/phoibe-prive-${n}/runsvc.sh\nWorkingDirectory=${runners}/phoibe-prive-${n}\n`);
    list += `${n}${n}${n} devbox-prive-${n} self-hosted,Linux,X64,factory-dev online${busy && n === 3 ? ' true' : ''}\n`;
  }
  writeFileSync(join(first.fake, 'runners.txt'), list);
  return first.fake;
}

const GB = 1024 * 1024; // in KB, as « df -Pk » counts
// A fake server folder whose disk has totalKb in all and availKb free (the fake df reads it).
function disk(totalKb, availKb, fake = mkdtempSync(join(tmpdir(), 'dev-server-'))) {
  writeFileSync(join(fake, 'df'), `${totalKb} ${availKb}\n`);
  return fake;
}
// What the script must keep free to add n runners: the shared copy of the runner software (700 MB) and its archive
// (250 MB) when they are not there yet, n × 50 MB (a runner's own folder), and 5 % of the disk.
const required = (n, totalKb, { shared = false } = {}) => (shared ? 0 : 700 * 1024 + 250 * 1024) + n * 50 * 1024 + Math.ceil((totalKb * 5) / 100);
// The sizes in Go of the refusal message, in order (free, needed, missing).
const sizes = (out) => [...out.matchAll(/(\d+),(\d) Go/g)].map((m) => Number(`${m[1]}.${m[2]}`));
const markers = (fake) => (existsSync(join(fake, 'runners')) ? readdirSync(join(fake, 'runners')).filter((f) => f.startsWith('.installing-')) : []);
const lineOf = (runners, name) => runners.split('\n').find((l) => l.split(' ')[1] === name) ?? '';
// Runs bash code after loading the script's functions only (DEV_SERVER_TEST=1: main is not run), with the script's
// own shell options.
function sourced(code, env = {}) {
  const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
  writeFileSync(join(fake, 'log'), '');
  const fullEnv = { PATH: `${STUBS}:/usr/bin:/bin`, HOME: fake, FAKE: fake, DEV_SERVER_ROOT: join(fake, 'runners'), DEV_SERVER_KEY_ROOT: join(fake, 'key-runners'), DEV_SERVER_SCAN: join(fake, 'elsewhere'), DEV_SERVER_SYSTEMD: join(fake, 'systemd'), DEV_SERVER_CACHE: join(fake, 'cache'), DEV_SERVER_LIB: join(fake, 'lib'), DEV_SERVER_SHARED: join(fake, 'shared'), DEV_SERVER_STATE: join(fake, 'state'), DEV_SERVER_RUN: join(fake, 'run'), DEV_SERVER_POLL_SECONDS: '0', DEV_SERVER_TEST: '1', ...env };
  return new Promise((done) => {
    execFile('bash', ['-c', `source "$0"; ${code}`, SCRIPT], { env: fullEnv, encoding: 'utf8', timeout: 240_000 }, (err, out, stderr) => {
      done({ code: err ? err.code : 0, out: `${out}${stderr}`, log: readFileSync(join(fake, 'log'), 'utf8'), fake });
    });
  });
}

// The body of the last « gh variable set FACTORY_DEV_DISK --repo phoibe/factory » the fake gh received, parsed.
function reported(log) {
  const lines = [...log.matchAll(/^gh variable set FACTORY_DEV_DISK --repo phoibe\/factory --body (.*)$/gm)];
  return lines.length ? JSON.parse(lines[lines.length - 1][1]) : null;
}
// Runs the reporter the command wrote, as the timer would, against the same fake server.
function runReporter(fake) {
  writeFileSync(join(fake, 'log'), '');
  const env = { PATH: `${STUBS}:/usr/bin:/bin`, HOME: fake, FAKE: fake };
  return new Promise((done) => {
    execFile('bash', [join(fake, 'lib', 'disk-report.sh')], { env, encoding: 'utf8', timeout: 120_000 }, (err, out, stderr) => {
      done({ code: err ? err.code : 0, out: `${out}${stderr}`, log: readFileSync(join(fake, 'log'), 'utf8') });
    });
  });
}

// The key runners' only label: they are registered without the default ones.
const isKeyLine = (l) => l.split(' ')[2] === 'factory-cles';
// The names of the code runners (the key runners aside).
const names = (runners) => runners.trim().split('\n').filter((l) => l && !isKeyLine(l)).map((l) => l.split(' ')[1]).sort();
const keyRunners = (runners) => runners.trim().split('\n').filter((l) => l && isKeyLine(l));
// Registrations of code runners (with the factory label) in a log.
const codeConfigs = (log) => (log.match(/^config\.sh .*--labels factory-dev/gm) || []).length;

// A server as an earlier version of the command left it: the two code runners and two light runners (folder, service,
// GitHub entry), no key runner. `busy` marks the first light runner as running a job.
function lightRunners(fake, { busy = false } = {}) {
  rmSync(join(fake, 'key-runners'), { recursive: true, force: true });
  for (const f of readdirSync(join(fake, 'systemd'))) if (f.includes('-cles')) rmSync(join(fake, 'systemd', f));
  let list = readFileSync(join(fake, 'runners.txt'), 'utf8').split('\n').filter((l) => l && !isKeyLine(l)).join('\n') + '\n';
  for (const [i, suffix] of [[1, 'leger'], [2, 'leger-2']]) {
    const dir = join(fake, 'runners', `phoibe-prive-${suffix}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '.runner'), `{\n  "agentName": "devbox-prive-${suffix}",\n  "gitHubUrl": "https://github.com/phoibe/prive"\n}\n`);
    writeFileSync(join(dir, 'runsvc.sh'), '#!/usr/bin/env bash\n');
    writeFileSync(join(fake, 'systemd', `actions.runner.phoibe-prive.devbox-prive-${suffix}.service`), `[Service]\nExecStart=${dir}/runsvc.sh\nUser=factory-runner\nWorkingDirectory=${dir}\n`);
    list += `${400 + i} devbox-prive-${suffix} factory-leger online${busy && i === 1 ? ' true' : ''}\n`;
  }
  writeFileSync(join(fake, 'runners.txt'), list);
}

// The folder only root can enter (shared/.stage, or cache/stage) that holds path, empty when none does.
const stageOf = (fake, path) => [join(fake, 'shared', '.stage'), join(fake, 'cache', 'stage')].find((s) => path.startsWith(`${s}/`)) ?? '';
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// The version folders of the shared copy of the runner software.
const versions = (fake) => (existsSync(join(fake, 'shared')) ? readdirSync(join(fake, 'shared')).filter((n) => /^\d+\.\d+\.\d+$/.test(n)) : []);
// The folders of a project's runners on the fake server (issue #792): its code runner and its key runner.
const runnerDirs = (fake, slug) => [join(fake, 'runners', `${slug}-1`), join(fake, 'key-runners', `${slug}-cles`)];
// Every entry under dir with its inode, in order: a folder left exactly as it was gives the same list.
function tree(dir) {
  const out = [];
  const walk = (d, rel) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const s = lstatSync(p);
      out.push(`${rel}${name} ${s.ino}`);
      if (s.isDirectory()) walk(p, `${rel}${name}/`);
    }
  };
  walk(dir, '');
  return out;
}

// A server as an install from before the shared copy left it: the project's runners, each with its own private
// copy of the runner software (bin and externals of their own, the account's), a « .runner » without disableUpdate,
// and a file of a job in « _work ». `before` keeps what must not change.
async function fourPrivate() {
  const first = await run(['phoibe/prive']);
  assert.equal(first.code, 0, first.out);
  const fake = first.fake;
  const dotRunner = {};
  for (const dir of runnerDirs(fake, 'phoibe-prive')) {
    privateCopy(fake, dir);
    mkdirSync(join(dir, '_work'), { recursive: true });
    writeFileSync(join(dir, '_work', 'keep'), 'job');
    dotRunner[dir] = readFileSync(join(dir, '.runner'), 'utf8');
  }
  const lines = first.runners.trim().split('\n').map((l) => l.split(' ').slice(1, 4).join(' ')).sort();
  return { fake, before: { dotRunner, lines, units: units(fake) } };
}

// Replaces the « bin » and « externals » of runner folder dir by plain copies of their own (new files, the account's),
// and takes disableUpdate out of its « .runner », as an install from before this version left them.
function privateCopy(fake, dir) {
  const owner = existsSync(join(dir, '.owner')) ? readFileSync(join(dir, '.owner'), 'utf8').trim() : 'factory-runner';
  for (const part of ['bin', 'externals']) {
    const copy = join(fake, `copy-${part}`);
    cpSync(join(dir, part), copy, { recursive: true });
    rmSync(join(dir, part), { recursive: true });
    cpSync(copy, join(dir, part), { recursive: true });
    rmSync(copy, { recursive: true });
    writeFileSync(join(dir, part, '.owner'), `${owner}\n`);
  }
  writeFileSync(join(dir, '.runner'), readFileSync(join(dir, '.runner'), 'utf8').replace(/\s*"disableUpdate": true,/, ''));
}

// A job process of the runner of folder dir runs on the fake server (pid in the fake process table, DEV_SERVER_PROC):
// « Runner.Worker » started from that folder's software, as the runner's listener starts it for each job.
function jobRunning(fake, dir, pid = 4242) {
  const p = join(fake, 'proc', String(pid));
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, 'comm'), 'Runner.Worker\n');
  symlinkSync(join(dir, 'bin', 'Runner.Worker'), join(p, 'exe'));
}

// The runner of folder dir runs the shared copy of version v.
const onShared = (fake, dir, v = '2.329.0') => statSync(join(dir, 'bin', 'Runner.Listener')).ino === statSync(join(fake, 'shared', v, 'bin', 'Runner.Listener')).ino;
// Every unit file of the fake server, with its content.
const units = (fake) => Object.fromEntries(readdirSync(join(fake, 'systemd'), { recursive: true }).sort().filter((f) => statSync(join(fake, 'systemd', f)).isFile()).map((f) => [f, readFileSync(join(fake, 'systemd', f), 'utf8')]));
// The switch state files left in the state folder.
const switchStates = (fake) => (existsSync(join(fake, 'state')) ? readdirSync(join(fake, 'state')).filter((f) => f.startsWith('switch-')) : []);
const logLines = (log) => log.split('\n');
const isListRead = (line) => /^gh api repos\/phoibe\/prive\/actions\/runners --paginate/.test(line);
// The log line numbers of each runner's switch steps: labels removed, stopped, started, labels given back.
function runnerSteps(log, runners) {
  const lines = logLines(log);
  const steps = {};
  for (const l of runners.trim().split('\n')) {
    const [id, name] = l.split(' ');
    const at = (re) => lines.findIndex((x) => re.test(x));
    steps[name] = {
      drain: at(new RegExp(`^gh api -X DELETE repos/phoibe/prive/actions/runners/${id}/labels$`)),
      stop: at(new RegExp(`^systemctl stop actions\\.runner\\.phoibe-prive\\.${name}\\.service$`)),
      start: at(new RegExp(`^systemctl start actions\\.runner\\.phoibe-prive\\.${name}\\.service$`)),
      labels: at(new RegExp(`^gh api -X PUT repos/phoibe/prive/actions/runners/${id}/labels `)),
    };
  }
  return steps;
}
// How many times GitHub's list was read between the removal of runner name's labels and its stop.
function readsBeforeStop(log, runners, name) {
  const s = runnerSteps(log, runners)[name];
  assert.ok(s.drain >= 0 && s.stop > s.drain, `${name}: ${JSON.stringify(s)}\n${log}`);
  return logLines(log).slice(s.drain, s.stop).filter(isListRead).length;
}

const factoryDev = (runners) => runners.trim().split('\n').filter((l) => l && l.split(' ')[2].split(',').includes('factory-dev') && l.endsWith(' online'));

describe('dev-server.sh', { concurrency: true }, () => {
  // Issue #792: two runners per private project, one for the code and one for the keys.
  test('a private project without runner gets 1 runner with the factory label, started on boot', async () => {
    const r = await run(['phoibe/prive']);
    assert.equal(r.code, 0, r.out);
    assert.equal(factoryDev(r.runners).length, 1, JSON.stringify(r.runners));
    assert.match(r.log, /config\.sh --unattended --url https:\/\/github\.com\/phoibe\/prive --name devbox-prive-1 --labels factory-dev/);
    assert.doesNotMatch(r.log, /--name devbox-prive-2 /);
    for (const n of [1]) {
      const unit = readFileSync(join(r.fake, 'systemd', `actions.runner.phoibe-prive.devbox-prive-${n}.service`), 'utf8');
      assert.match(unit, /^User=factory-runner$/m);
      assert.match(unit, new RegExp(`^ExecStart=.*/runners/phoibe-prive-${n}/runsvc\\.sh$`, 'm'));
      // The service's program is in place, or systemd fails to start it (203/EXEC).
      assert.ok(existsSync(join(r.fake, 'runners', `phoibe-prive-${n}`, 'runsvc.sh')));
    }
    assert.equal((r.log.match(/^systemctl enable --now actions\.runner\.phoibe-prive\.devbox-prive-\d\.service$/gm) || []).length, 1);
    assert.match(r.out, /C'est prêt/);
  });

  test('a private project gets 2 runners: 1 for the code, 1 for the keys under the key account', async () => {
    const r = await run(['phoibe/prive']);
    assert.equal(r.code, 0, r.out);
    assert.equal(factoryDev(r.runners).length, 1, r.runners);
    assert.equal(keyRunners(r.runners).length, 1, r.runners);
    assert.equal((r.log.match(/^config\.sh .*--no-default-labels --labels factory-cles /gm) || []).length, 1);
    assert.match(r.log, /^useradd .*factory-cles$/m);
    const keyDirs = readdirSync(join(r.fake, 'key-runners')).filter((d) => existsSync(join(r.fake, 'key-runners', d, '.runner')));
    assert.equal(keyDirs.length, 1, keyDirs.join(' '));
    for (const line of keyRunners(r.runners)) {
      const unit = readFileSync(join(r.fake, 'systemd', `actions.runner.phoibe-prive.${line.split(' ')[1]}.service`), 'utf8');
      assert.match(unit, /^User=factory-cles$/m);
      assert.ok(unit.includes(`WorkingDirectory=${join(r.fake, 'key-runners')}/`), unit);
    }
    const verified = r.out.indexOf('Séparation vérifiée');
    assert.ok(verified >= 0, r.out);
    assert.ok(verified < r.out.indexOf("C'est prêt"), r.out);
  });

  test('running it again changes nothing and says « Rien à ajouter »', async () => {
    const first = await run(['phoibe/prive']);
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.equal(again.runners, first.runners);
    assert.doesNotMatch(again.log, /^config\.sh /m);
    assert.match(again.out, /Séparation vérifiée/);
    assert.match(again.out, /Rien à ajouter/);
  });

  test('light runners already there are replaced by key runners, the code runners stay as they are', async () => {
    const first = await run(['phoibe/prive']);
    lightRunners(first.fake);
    const codeBefore = factoryDev(readFileSync(join(first.fake, 'runners.txt'), 'utf8')).sort();
    const r = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.runners, /factory-leger/);
    for (const suffix of ['leger', 'leger-2']) {
      assert.ok(!existsSync(join(r.fake, 'runners', `phoibe-prive-${suffix}`)), suffix);
      assert.ok(!existsSync(join(r.fake, 'systemd', `actions.runner.phoibe-prive.devbox-prive-${suffix}.service`)), suffix);
    }
    assert.deepEqual(factoryDev(r.runners).sort(), codeBefore);
    assert.equal(keyRunners(r.runners).length, 1, r.runners);
    assert.equal(codeConfigs(r.log), 0);
  });

  test('a light runner busy with a job is left alone, and goes at the next run', async () => {
    const first = await run(['phoibe/prive']);
    lightRunners(first.fake, { busy: true });
    const r = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(r.code, 0, r.out);
    assert.match(r.runners, /^401 devbox-prive-leger /m);
    assert.ok(existsSync(join(r.fake, 'runners', 'phoibe-prive-leger')));
    assert.doesNotMatch(r.runners, /^402 /m, 'the idle one goes');
    assert.equal(keyRunners(r.runners).length, 1, r.runners);
    assert.doesNotMatch(r.out, /Rien à ajouter/);
    writeFileSync(join(r.fake, 'runners.txt'), r.runners.replace(/^(401 .*) true$/m, '$1'));
    const again = await run(['phoibe/prive'], { fake: r.fake });
    assert.equal(again.code, 0, again.out);
    assert.doesNotMatch(again.runners, /factory-leger/);
    assert.ok(!existsSync(join(r.fake, 'runners', 'phoibe-prive-leger')));
  });

  test('a light runner that is not on this server is left on GitHub', async () => {
    const r = await run(['phoibe/prive'], { runners: '501 portable-leger factory-leger online\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.runners, /^501 portable-leger factory-leger online$/m);
    assert.doesNotMatch(r.log, /DELETE repos\/phoibe\/prive\/actions\/runners\/501/);
    assert.equal(keyRunners(r.runners).length, 1);
  });

  test('a key or light runner of this server, offline and without its folder, is deleted on GitHub', async () => {
    const r = await run(['phoibe/prive'], { runners: '601 devbox-prive-cles factory-cles offline\n602 devbox-prive-leger factory-leger offline\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /^gh api -X DELETE repos\/phoibe\/prive\/actions\/runners\/601$/m);
    assert.match(r.log, /^gh api -X DELETE repos\/phoibe\/prive\/actions\/runners\/602$/m);
    assert.doesNotMatch(r.runners, /factory-leger/);
    assert.equal(keyRunners(r.runners).length, 1);
  });

  // Issue #792: the light runners' option is gone with them: refused like any unknown option, nothing installed.
  test('--leger is refused like any unknown option', async () => {
    const r = await run(['phoibe/prive', '--leger']);
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /Option inconnue : --leger/);
    assert.doesNotMatch(r.log, /^config\.sh /m);
  });

  test('an unknown option is refused', async () => {
    const r = await run(['phoibe/prive', '--tout']);
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.log, /config\.sh|apt-get/);
  });

  test("the code account can reach the key account: the command stops without « C'est prêt »", async () => {
    const r = await run(['phoibe/prive'], { env: { FAKE_KEYS_OPEN: '1' } });
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.out, /Séparation vérifiée/);
    assert.doesNotMatch(r.out, /C'est prêt/);
  });

  test('a key account that has the administrator or Docker is never reused', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    mkdirSync(join(fake, 'users'));
    writeFileSync(join(fake, 'users', 'factory-cles'), 'factory-cles docker\n');
    const r = await run(['phoibe/prive'], { fake });
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.log, /--labels factory-cles/);
    assert.equal(keyRunners(r.runners).length, 0);
    assert.doesNotMatch(r.out, /C'est prêt/);
  });

  test('a key account that shares a group with the code account is never reused', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    mkdirSync(join(fake, 'users'));
    writeFileSync(join(fake, 'users', 'factory-cles'), 'factory-cles factory-runner\n');
    const r = await run(['phoibe/prive'], { fake });
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.log, /--labels factory-cles/);
    assert.equal(keyRunners(r.runners).length, 0);
  });

  test('a server with its own isolated account keeps it for the code, and only gains the key account', async () => {
    const { fake, env } = isolatedRunner('main-dev-autre', 'phoibe/autre');
    const r = await run(['phoibe/prive'], { fake, env });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /useradd .*factory-runner/);
    assert.match(r.log, /^useradd .*factory-cles$/m);
    assert.match(readFileSync(join(r.fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service'), 'utf8'), /^User=gh-runner$/m);
    assert.equal(keyRunners(r.runners).length, 1);
    for (const line of keyRunners(r.runners)) {
      assert.match(readFileSync(join(r.fake, 'systemd', `actions.runner.phoibe-prive.${line.split(' ')[1]}.service`), 'utf8'), /^User=factory-cles$/m);
    }
  });

  test('the key account is never taken for the code account at the next run', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    const env = { DEV_SERVER_SCAN: `${join(fake, 'elsewhere')} ${join(fake, 'key-runners')}` };
    const first = await run(['phoibe/prive'], { fake, env });
    assert.equal(first.code, 0, first.out);
    const again = await run(['phoibe/prive'], { fake, env });
    assert.equal(again.code, 0, again.out);
    assert.doesNotMatch(again.log, /^config\.sh /m);
    assert.doesNotMatch(again.log, /\/labels/);
    assert.equal(factoryDev(again.runners).length, 1);
    assert.equal(keyRunners(again.runners).length, 1);
    for (const line of keyRunners(again.runners)) assert.doesNotMatch(line, /factory-dev/);
  });

  test('the registration key never appears on a command line, where any account of the server could read it', async () => {
    const r = await run(['phoibe/prive']);
    assert.equal(r.code, 0, r.out);
    // The stand-in config.sh registers a runner only when it receives the key through its environment.
    assert.equal(factoryDev(r.runners).length, 1, r.out);
    assert.equal(keyRunners(r.runners).length, 1, r.out);
    assert.ok(!r.log.includes('REGTOKEN'), r.log);
  });

  test('as root, the registration key never appears on a command line either', async () => {
    const r = await run(['phoibe/prive'], { env: { FAKE_UID: '0', FAKE_USER: 'root' } });
    assert.equal(r.code, 0, r.out);
    assert.equal(keyRunners(r.runners).length, 1, r.out);
    assert.ok(!r.log.includes('REGTOKEN'), r.log);
  });

  // The registration key lets anyone holding it add a runner of their own to the project: no account but root ever
  // holds it, so no program of the code account can pick it up while the runners are installed.
  for (const [who, env] of [['through sudo', {}], ['as root', { FAKE_UID: '0', FAKE_USER: 'root' }]]) {
    test(`${who}, every runner is registered by root alone, then its folder is given to its account`, async () => {
      const r = await run(['phoibe/prive'], { env });
      assert.equal(r.code, 0, r.out);
      assert.equal(factoryDev(r.runners).length, 1, r.out);
      assert.equal(keyRunners(r.runners).length, 1, r.out);
      assert.deepEqual(r.log.match(/^config-as .*$/gm), ['config-as root', 'config-as root']);
      assert.doesNotMatch(r.log, /^token-held-by /m);
      assert.ok(!r.log.includes('REGTOKEN'), r.log);
      for (const n of [1]) assert.equal(readFileSync(join(r.fake, 'runners', `phoibe-prive-${n}`, '.owner'), 'utf8').trim(), 'factory-runner');
      const keyDirs = readdirSync(join(r.fake, 'key-runners')).filter((d) => existsSync(join(r.fake, 'key-runners', d, '.runner')));
      assert.equal(keyDirs.length, 1, keyDirs.join(' '));
      for (const d of keyDirs) assert.equal(readFileSync(join(r.fake, 'key-runners', d, '.owner'), 'utf8').trim(), 'factory-cles');
    });
  }

  for (const group of ['disk', 'shadow', 'kmem']) {
    test(`a key account in the ${group} group is never reused`, async () => {
      const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
      mkdirSync(join(fake, 'users'));
      writeFileSync(join(fake, 'users', 'factory-cles'), `factory-cles ${group}\n`);
      const r = await run(['phoibe/prive'], { fake });
      assert.notEqual(r.code, 0);
      assert.equal(keyRunners(r.runners).length, 0);
    });
  }

  test('a key account allowed to run commands as administrator (outside any group) is never reused', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    mkdirSync(join(fake, 'users'));
    writeFileSync(join(fake, 'users', 'factory-cles'), 'factory-cles\n');
    mkdirSync(join(fake, 'sudoers'));
    writeFileSync(join(fake, 'sudoers', 'factory-cles'), '');
    const r = await run(['phoibe/prive'], { fake });
    assert.notEqual(r.code, 0);
    assert.equal(keyRunners(r.runners).length, 0);
    assert.doesNotMatch(r.out, /C'est prêt/);
  });

  test('an isolated account allowed to run commands as administrator is not taken for the code', async () => {
    const { fake, env } = isolatedRunner('main-dev-autre', 'phoibe/autre');
    mkdirSync(join(fake, 'sudoers'));
    writeFileSync(join(fake, 'sudoers', 'gh-runner'), '');
    const r = await run(['phoibe/prive'], { fake, env: { ...env, FAKE_RUNNER_USER: 'factory-runner' } });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /useradd .*factory-runner/);
    assert.doesNotMatch(r.log, /sudo -u gh-runner/);
  });

  test("a code account allowed to run commands as administrator: the command stops without « C'est prêt »", async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    mkdirSync(join(fake, 'sudoers'));
    writeFileSync(join(fake, 'sudoers', 'factory-runner'), '');
    const r = await run(['phoibe/prive'], { fake });
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.out, /Séparation vérifiée/);
    assert.doesNotMatch(r.out, /C'est prêt/);
  });

  test("when nothing can be checked as the code account, the command stops without « C'est prêt »", async () => {
    // Every check made as the code account fails, so its failure on the key folders proves nothing.
    const r = await run(['phoibe/prive'], { env: { FAKE_TEST_AS_USER_FAILS: '1' } });
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.out, /Séparation vérifiée/);
    assert.doesNotMatch(r.out, /C'est prêt/);
  });

  test('a runner whose folder is under the key account is never counted nor labelled for the code', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    const inKeyRoot = join(fake, 'key-runners', 'vieux');
    mkdirSync(inKeyRoot, { recursive: true });
    writeFileSync(join(inKeyRoot, '.runner'), '{\n  "agentName": "vieux",\n  "gitHubUrl": "https://github.com/phoibe/prive"\n}\n');
    // Put there by another account: its place alone keeps it out of the code runners.
    writeFileSync(join(inKeyRoot, '.owner'), 'pierre\n');
    const ownedByKeys = join(fake, 'elsewhere', 'ancien');
    mkdirSync(ownedByKeys, { recursive: true });
    writeFileSync(join(ownedByKeys, '.runner'), '{\n  "agentName": "ancien",\n  "gitHubUrl": "https://github.com/phoibe/prive"\n}\n');
    writeFileSync(join(ownedByKeys, '.owner'), 'factory-cles\n');
    const r = await run(['phoibe/prive'], { fake, runners: '81 vieux self-hosted,Linux,X64 online\n82 ancien self-hosted,Linux,X64 online\n' });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /actions\/runners\/8[12]\/labels/);
    assert.equal(codeConfigs(r.log), 1);
    assert.equal(factoryDev(r.runners).length, 1);
  });

  test('the jobs never run under the owner\'s own account: a dedicated user is created', async () => {
    const r = await run(['phoibe/prive']);
    assert.match(r.log, /useradd .*factory-runner/);
    assert.equal(readFileSync(join(r.fake, 'runners', 'phoibe-prive-1', '.owner'), 'utf8').trim(), 'factory-runner');
  });

  test('each new runner gets the system libraries it needs', async () => {
    const r = await run(['phoibe/prive']);
    assert.equal((r.log.match(/^installdependencies\.sh$/gm) || []).length, (r.log.match(/^config\.sh /gm) || []).length);
  });

  test('the first time it installs the software of the browser checks', async () => {
    const r = await run(['phoibe/prive']);
    assert.match(r.log, /apt-get install -y/);
    assert.match(r.log, /npx -y playwright@1\.66\.1 install-deps chromium webkit firefox$/m);
  });

  // Issue #929: the « Suite complète » plays Chromium, WebKit and Firefox. Their browsers are downloaded once, by the code
  // account itself, into its own cache that all its runners share (never one copy per runner, never by root).
  test('the browsers of the three engines are downloaded once, by the code account, into its shared cache', async () => {
    const r = await run(['phoibe/prive']);
    const downloads = r.log.split('\n').filter((l) => /(^| )npx -y playwright@1\.66\.1 install chromium webkit firefox$/.test(l));
    assert.ok(downloads.some((l) => /^(sudo -u|runuser -u) factory-runner .*PLAYWRIGHT_BROWSERS_PATH=\S*\/home\/factory-runner\/\.cache\/ms-playwright /.test(l)), r.log);
    // Started from the account's own home: the folder the command was run from (/root, the owner's) is closed to it.
    assert.ok(downloads.some((l) => /cd "\$1" .* _ \S*\/home\/factory-runner env HOME=/.test(l)), r.log);
    assert.ok(!downloads.some((l) => /^sudo --preserve-env/.test(l)), 'never through root');
    assert.equal(downloads.filter((l) => l.startsWith('npx ')).length, 1, 'once for every runner');
    assert.match(r.out, /Chromium, WebKit et Firefox/);
  });

  // Issue #961: the marker of version 2 was also put by hand on a server whose browsers had failed: it no longer counts.
  test('a server marked by an earlier version installs the software again, then loses the old markers', async () => {
    const first = await run(['phoibe/prive']);
    const marker = (n) => join(first.fake, 'runners', `.factory-software-${n}`);
    rmSync(marker(3));
    writeFileSync(marker(1), '');
    writeFileSync(marker(2), '');
    const failed = await run(['phoibe/prive'], { fake: first.fake, env: { FAKE_NPX_FAILS: 'install-deps' } });
    assert.equal(failed.code, 0, failed.out);
    assert.deepEqual([1, 2, 3].map((n) => existsSync(marker(n))), [true, true, false], 'nothing is marked nor cleaned before the step succeeds');
    const r = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /install chromium webkit firefox$/m);
    assert.deepEqual([1, 2, 3].map((n) => existsSync(marker(n))), [false, false, true]);
  });

  // Issue #961: the browsers only serve the « Suite complète »; the runners never wait for them.
  for (const [what, call] of [['system libraries', 'install-deps'], ['download', 'install chromium']]) {
    test(`browsers whose ${what} fails never stop the runners, and are tried again next time`, async () => {
      const r = await run(['phoibe/prive'], { env: { FAKE_NPX_FAILS: call } });
      assert.equal(r.code, 0, r.out);
      assert.equal(names(r.runners).length, names((await run(['phoibe/prive'])).runners).length, 'every runner is there');
      assert.match(r.out, /⚠️ .*navigateurs.*runners.*prochaine relance/);
      assert.doesNotMatch(r.out, /✅ .*navigateurs/);
      const again = await run(['phoibe/prive'], { fake: r.fake });
      assert.equal(again.code, 0, again.out);
      assert.match(again.log, /^npx .* install chromium webkit firefox$/m);
      const third = await run(['phoibe/prive'], { fake: r.fake });
      assert.doesNotMatch(third.log, /npx|apt-get/);
    });
  }

  test('a failed system install stops nothing when the runners have their tools, and is tried again next time', async () => {
    const r = await run(['phoibe/prive'], { env: { FAKE_APT_FAILS: '1' } });
    assert.equal(r.code, 0, r.out);
    assert.ok(codeConfigs(r.log) > 0);
    assert.match(r.out, /⚠️ .*prochaine relance/);
    assert.ok(!existsSync(join(r.fake, 'runners', '.factory-software-3')));
  });

  test('a server left without the Node.js the runners need stops there and names it', async () => {
    const r = await run(['phoibe/prive'], { env: { FAKE_NODE_VERSION: 'v18.0.0' } });
    assert.notEqual(r.code, 0);
    assert.match(r.out, /❌ .*Node\.js 22/);
    assert.doesNotMatch(r.log, /config\.sh|registration-token/);
  });

  test('a project that already has a runner on this server keeps it as its code runner, gets the label, and no other', async () => {
    const fake = handMadeRunner('ancien-runner', 'phoibe/prive');
    const r = await run(['phoibe/prive'], { fake, runners: '77 ancien-runner self-hosted,Linux,X64 online\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.runners, /^77 ancien-runner self-hosted,Linux,X64,factory-dev online$/m);
    assert.equal(names(r.runners).length, 1);
    assert.equal(codeConfigs(r.log), 0);
    assert.match(r.out, /déjà là, je le garde/);
  });

  test('a runner online on another machine is neither labelled nor counted', async () => {
    const r = await run(['phoibe/prive'], { runners: '55 mac-de-pierre self-hosted,macOS,ARM64 online\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.runners, /^55 mac-de-pierre self-hosted,macOS,ARM64 online$/m);
    assert.match(r.out, /mac-de-pierre.*pas sur ce serveur/);
    assert.equal(codeConfigs(r.log), 1);
  });

  test('a runner of another project with the same name is not taken for this one', async () => {
    const fake = handMadeRunner('devbox', 'phoibe/autre');
    const r = await run(['phoibe/prive'], { fake, runners: '66 devbox self-hosted,Linux,X64 offline\n' });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /svc\.sh install pierre in actions-runner/);
    assert.equal(codeConfigs(r.log), 1);
  });

  test('cleaning never touches the runners of a project whose name starts the same', async () => {
    const other = await run(['phoibe/prive-web']);
    writeFileSync(join(other.fake, 'runners.txt'), ''); // GitHub lists only the runners of phoibe/prive
    const r = await run(['phoibe/prive'], { fake: other.fake });
    assert.equal(r.code, 0, r.out);
    assert.ok(existsSync(join(other.fake, 'runners', 'phoibe-prive-web-1', '.runner')));
    assert.doesNotMatch(r.log, /uninstall/);
  });

  test('running the command again changes nothing', async () => {
    const first = await run(['phoibe/prive']);
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.equal(again.runners, first.runners);
    assert.doesNotMatch(again.log, /config\.sh|apt-get|npx|\/labels/);
    assert.doesNotMatch(again.log, /svc\.sh install/);
    assert.match(again.out, /Rien à ajouter/);
  });

  test('a public project never gets a runner', async () => {
    const r = await run(['phoibe/public'], { env: { FAKE_PUBLIC: '1' } });
    assert.notEqual(r.code, 0);
    assert.match(r.out, /projet public/);
    assert.doesNotMatch(r.log, /config\.sh|apt-get|registration-token/);
  });

  test('an unknown project is refused in French, nothing installed', async () => {
    const r = await run(['inconnu']);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /Je ne trouve pas le projet phoibe\/inconnu/);
    assert.doesNotMatch(r.log, /apt-get|config\.sh/);
  });

  test('run on a Mac by mistake, it says it must run on the dev server', async () => {
    const r = await run(['phoibe/prive'], { env: { FAKE_OS: 'Darwin' } });
    assert.notEqual(r.code, 0);
    assert.match(r.out, /serveur de dev/);
    assert.doesNotMatch(r.log, /apt-get|config\.sh/);
  });

  test('as root on a server without sudo, the runners still run under the dedicated user', async () => {
    const r = await run(['phoibe/prive'], { env: { FAKE_UID: '0', FAKE_USER: 'root' } });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /useradd .*factory-runner/);
    assert.equal(readFileSync(join(r.fake, 'runners', 'phoibe-prive-1', '.owner'), 'utf8').trim(), 'factory-runner');
    // Only the listing of an account's rights may go through sudo (skipped on a server that has none).
    assert.doesNotMatch(r.log, /^sudo (?!-n -l -U )/m);
    assert.match(readFileSync(join(r.fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service'), 'utf8'), /^User=factory-runner$/m);
  });

  test('the administrator never runs a file of a runner\'s folder, which its jobs can rewrite', async () => {
    const first = await run(['phoibe/prive']);
    const again = await run(['phoibe/prive'], { fake: first.fake });
    for (const r of [first, again]) {
      assert.equal(r.code, 0, r.out);
      assert.doesNotMatch(r.log, /\bsvc\.sh/);
    }
    // The runner's libraries come from the administrator's own copy of the archive, outside the runners' folders.
    const extracts = first.log.match(/^tar -xzf \S+ -C (\S+)$/gm) || [];
    assert.ok(extracts.some((l) => !l.includes('/runners/')), first.log);
    assert.match(first.log, /^sudo curl -fsSL -o .*\/cache\/actions-runner-linux-/m);
  });

  test('a runner deleted on GitHub leaves no folder or service behind, and its place is taken again', async () => {
    const first = await run(['phoibe/prive']);
    writeFileSync(join(first.fake, 'runners.txt'), '');
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.match(again.log, /^systemctl disable --now actions\.runner\.phoibe-prive\.devbox-prive-1\.service$/m);
    assert.match(again.log, /--name devbox-prive-1 /);
    assert.doesNotMatch(again.log, /devbox-prive-[23]/);
    assert.equal(factoryDev(again.runners).length, 1);
  });

  test('after a failure halfway, the next run finishes the same runners without drifting', async () => {
    const failed = await run(['phoibe/prive'], { env: { FAKE_CONFIG_FAILS: '1' } });
    assert.notEqual(failed.code, 0);
    const again = await run(['phoibe/prive'], { fake: failed.fake });
    assert.equal(again.code, 0, again.out);
    assert.match(again.log, /--name devbox-prive-1 /);
    assert.doesNotMatch(again.log, /devbox-prive-3/);
    assert.equal(factoryDev(again.runners).length, 1);
  });

  test('a download cut off midway does not block the next run', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    writeFileSync(join(fake, 'curl-fails'), '');
    const failed = await run(['phoibe/prive'], { fake });
    assert.notEqual(failed.code, 0);
    const again = await run(['phoibe/prive'], { fake });
    assert.equal(again.code, 0, again.out);
    assert.equal(factoryDev(again.runners).length, 1);
  });

  test('the project name typed in another case finds the same runners', async () => {
    const first = await run(['phoibe/prive']);
    const again = await run(['Prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.doesNotMatch(again.log, /^config\.sh /m);
  });

  test('a runner offline and not on this server is kept on GitHub but not counted', async () => {
    const r = await run(['phoibe/prive'], { runners: '88 vieux-pc self-hosted,Linux,X64 offline\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /vieux-pc.*hors ligne/);
    assert.match(r.runners, /^88 vieux-pc self-hosted,Linux,X64 offline$/m);
    assert.equal(codeConfigs(r.log), 1);
  });

  test('a runner installed by hand on this server is made to start with the server', async () => {
    const fake = handMadeRunner('ancien-runner', 'phoibe/prive');
    const r = await run(['phoibe/prive'], { fake, runners: '77 ancien-runner self-hosted,Linux,X64 offline\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(readFileSync(join(r.fake, 'systemd', 'actions.runner.phoibe-prive.ancien-runner.service'), 'utf8'), /^User=pierre$/m);
    assert.doesNotMatch(r.log, /\bsvc\.sh/);
    assert.equal(codeConfigs(r.log), 0, 'it is the project\'s code runner');
  });

  test('a runner with its own hand-written service keeps it: the administrator never runs svc.sh from its folder', async () => {
    const { fake, env } = isolatedRunner('main-dev-prive', 'phoibe/prive');
    const r = await run(['phoibe/prive'], { fake, env, runners: '91 main-dev-prive self-hosted,main-dev online\n' });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /svc\.sh (install|start) in appli/);
    assert.match(r.log, /systemctl enable --now actions\.runner\.phoibe-prive\.main-dev-prive\.service/);
    assert.match(r.out, /garde son démarrage automatique/);
    assert.match(r.runners, /^91 main-dev-prive self-hosted,main-dev,factory-dev online$/m);
    assert.equal(codeConfigs(r.log), 0, 'it is the project\'s code runner');
  });

  // Issue #854: a runner whose job is killed for lack of memory keeps listening, and comes back alone after a crash.
  test('every runner of the owner, written here or by hand, keeps running after an out-of-memory kill and restarts alone, without being restarted now', async () => {
    const dropIn = (fake) => join(fake, 'systemd', 'actions.runner.phoibe-.service.d', 'factory-restart.conf');
    const settings = (text) => text.split('\n').filter((l) => /^\w+=/.test(l)).sort();
    const want = ['OOMPolicy=continue', 'Restart=on-failure', 'RestartSec=15s'];
    for (const [what, start] of [['new', () => ({})], ['hand', () => isolatedRunner('main-dev-prive', 'phoibe/prive')]]) {
      const { fake, env } = start();
      const r = await run(['phoibe/prive'], { fake, env, ...(what === 'hand' ? { runners: '91 main-dev-prive self-hosted,main-dev online\n' } : {}) });
      assert.equal(r.code, 0, `${what}\n${r.out}`);
      assert.ok(existsSync(dropIn(r.fake)), `${what}\n${r.log}`);
      const text = readFileSync(dropIn(r.fake), 'utf8');
      assert.match(text, /^\[Service\]$/m, what);
      assert.deepEqual(settings(text), want, what);
      const lines = logLines(r.log);
      const written = lines.findLastIndex((l) => /^sudo tee .*factory-restart\.conf$/.test(l));
      assert.ok(written >= 0 && lines.indexOf('systemctl daemon-reload', written) > written, `${what}\n${r.log}`);
      assert.doesNotMatch(r.log, /^systemctl (restart|try-restart|reload-or-restart|stop) actions\.runner\./m, what);
      // Nothing changed: the next run leaves it as it is.
      const again = await run(['phoibe/prive'], { fake: r.fake, env, runners: r.runners });
      assert.equal(again.code, 0, `${what}\n${again.out}`);
      assert.deepEqual(settings(readFileSync(dropIn(r.fake), 'utf8')), want, what);
      assert.doesNotMatch(again.log, /^sudo tee .*factory-restart\.conf$/m, `${what}\n${again.log}`);
    }
  });

  test('new runners join the isolated account already used on the server, not a second account', async () => {
    const { fake, env } = isolatedRunner('main-dev-autre', 'phoibe/autre');
    const r = await run(['phoibe/prive'], { fake, env });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /useradd .*factory-runner/);
    assert.equal(readFileSync(join(r.fake, 'runners', 'phoibe-prive-1', '.owner'), 'utf8').trim(), 'gh-runner');
    assert.doesNotMatch(r.log, /factory-runner/);
    assert.match(readFileSync(join(r.fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service'), 'utf8'), /^User=gh-runner$/m);
    assert.match(r.out, /compte isolé déjà en place sur ce serveur : gh-runner/);
  });

  // Issue #874: another account of the server could forge a « .runner » in its own folder to receive the code.
  test('an isolated account whose runner GitHub does not confirm for the owner is never taken for the code', async () => {
    const cases = {
      forged: () => isolatedRunner('main-dev-autre', 'phoibe/autre', { registered: false }),
      'other name': () => {
        const made = isolatedRunner('main-dev-autre', 'phoibe/autre', { registered: false });
        writeFileSync(join(made.fake, 'registered.txt'), 'phoibe/autre 91 un-autre-nom\n');
        return made;
      },
      'not the owner\'s project': () => isolatedRunner('main-dev-autre', 'quelquun/projet'),
      'GitHub cut off': () => {
        const made = isolatedRunner('main-dev-autre', 'phoibe/autre');
        writeFileSync(join(made.fake, 'fail-once'), 'actions/runners/91\n');
        return made;
      },
    };
    for (const [what, make] of Object.entries(cases)) {
      const { fake, env } = make();
      const r = await run(['phoibe/prive'], { fake, env: { ...env, FAKE_RUNNER_USER: 'factory-runner' } });
      assert.equal(r.code, 0, `${what}\n${r.out}`);
      assert.match(r.log, /useradd .*factory-runner/, what);
      assert.equal(readFileSync(join(r.fake, 'runners', 'phoibe-prive-1', '.owner'), 'utf8').trim(), 'factory-runner', what);
      assert.doesNotMatch(r.out, /compte isolé déjà en place/, what);
    }
  });

  test('another account copying a real runner\'s number and name in its own folder is never taken for the code', async () => {
    const { fake, env } = isolatedRunner('main-dev-autre', 'phoibe/autre');
    const real = readFileSync(join(fake, 'elsewhere', 'gh-runner', 'appli', '.runner'));
    for (const d of ['a1', 'a2', 'zz']) {
      mkdirSync(join(fake, 'elsewhere', d, 'x'), { recursive: true });
      writeFileSync(join(fake, 'elsewhere', d, 'x', '.runner'), real);
      writeFileSync(join(fake, 'elsewhere', d, 'x', '.owner'), 'intrus\n');
    }
    writeFileSync(join(fake, 'users', 'intrus'), 'intrus\n');
    const r = await run(['phoibe/prive'], { fake, env });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /intrus/);
    assert.equal(readFileSync(join(r.fake, 'runners', 'phoibe-prive-1', '.owner'), 'utf8').trim(), 'gh-runner');
  });

  test('the planned code account, when it exists, is taken before any other isolated account', async () => {
    const { fake, env } = isolatedRunner('main-dev-autre', 'phoibe/autre');
    writeFileSync(join(fake, 'user-created'), '');
    const r = await run(['phoibe/prive'], { fake, env: { ...env, FAKE_RUNNER_USER: 'factory-runner' } });
    assert.equal(r.code, 0, r.out);
    assert.equal(readFileSync(join(r.fake, 'runners', 'phoibe-prive-1', '.owner'), 'utf8').trim(), 'factory-runner');
    assert.doesNotMatch(r.out, /compte isolé déjà en place/);
  });

  test('an existing account that can reach the administrator or Docker is not reused', async () => {
    const { fake, env } = isolatedRunner('main-dev-autre', 'phoibe/autre', { groups: 'gh-runner docker' });
    const r = await run(['phoibe/prive'], { fake, env });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /useradd .*factory-runner/);
    assert.doesNotMatch(r.log, /sudo -u gh-runner/);
  });

  test('a runner installed earlier with svc.sh keeps its service, started by systemctl only', async () => {
    const fake = handMadeRunner('ancien-runner', 'phoibe/prive');
    writeFileSync(join(fake, 'elsewhere', 'actions-runner', '.service'), 'actions.runner.phoibe-prive.ancien-runner.service\n');
    const r = await run(['phoibe/prive'], { fake, runners: '77 ancien-runner self-hosted,Linux,X64,factory-dev online\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /^systemctl enable --now actions\.runner\.phoibe-prive\.ancien-runner\.service$/m);
    assert.doesNotMatch(r.log, /\bsvc\.sh/);
  });

  test('a runner whose service could not start (runsvc.sh missing) is repaired by running the command again', async () => {
    const first = await run(['phoibe/prive']);
    const { rmSync } = await import('node:fs');
    rmSync(join(first.fake, 'runners', 'phoibe-prive-1', 'runsvc.sh'));
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.ok(existsSync(join(first.fake, 'runners', 'phoibe-prive-1', 'runsvc.sh')));
    assert.match(again.log, /^sudo -u factory-runner .*cp bin\/runsvc\.sh runsvc\.sh/m);
    assert.match(again.log, /^systemctl enable --now actions\.runner\.phoibe-prive\.devbox-prive-1\.service$/m);
  });

  test('a runner that failed to install (offline, no folder here) is deleted on GitHub and its number used again', async () => {
    const r = await run(['phoibe/prive'], { runners: '111 devbox-prive-1 self-hosted,Linux,X64,factory-dev offline\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /^gh api -X DELETE repos\/phoibe\/prive\/actions\/runners\/111$/m);
    assert.deepEqual(names(r.runners), ['devbox-prive-1']);
    assert.equal(factoryDev(r.runners).length, 1);
    assert.doesNotMatch(r.log, /devbox-prive-3/);
  });

  test('an offline runner of this server that still has its folder is restarted, not deleted', async () => {
    const first = await run(['phoibe/prive']);
    writeFileSync(join(first.fake, 'runners.txt'), first.runners.replace(/devbox-prive-1 (\S+) online/, 'devbox-prive-1 $1 offline'));
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.doesNotMatch(again.log, /DELETE/);
    assert.match(again.log, /^systemctl enable --now actions\.runner\.phoibe-prive\.devbox-prive-1\.service$/m);
  });

  test('runners numbered 2 and 3 become 1: runner 1 is added first, then runners 2 and 3 removed', async () => {
    const fake = await threeRunners();
    rmSync(join(fake, 'runners', 'phoibe-prive-1'), { recursive: true });
    rmSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service'));
    const runners = readFileSync(join(fake, 'runners.txt'), 'utf8').replace(/^\d+ devbox-prive-1 (\S+) online$/m, '111 devbox-prive-1 $1 offline');
    writeFileSync(join(fake, 'runners.txt'), runners);
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(names(r.runners), ['devbox-prive-1']);
    assert.ok(r.log.indexOf('--name devbox-prive-1 ') < r.log.indexOf('actions/runners/222'), 'the new runner comes before the old one goes');
    assert.ok(!existsSync(join(fake, 'runners', 'phoibe-prive-2')));
    assert.match(r.log, /^systemctl disable --now actions\.runner\.phoibe-prive\.devbox-prive-3\.service$/m);
    assert.ok(!existsSync(join(fake, 'runners', 'phoibe-prive-3')));
    assert.ok(!existsSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-3.service')));
    assert.ok(existsSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service')));
    assert.match(r.out, /devbox-prive-3 retiré/);
  });

  // Issue #792: the project is brought back to its one code runner.
  test('the code runners beyond the one wanted are removed', async () => {
    const fake = await threeRunners();
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(names(r.runners), ['devbox-prive-1']);
    assert.doesNotMatch(r.log, /^config\.sh /m);
    for (const n of [2, 3]) assert.ok(!existsSync(join(fake, 'runners', `phoibe-prive-${n}`)), n);
  });

  test('a runner to remove that is running a job is left alone until the next run', async () => {
    const fake = await threeRunners({ busy: true });
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.match(r.runners, /devbox-prive-3/);
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-prive-3')));
    assert.doesNotMatch(r.log, /DELETE repos\/phoibe\/prive\/actions\/runners\/333|disable --now actions\.runner\.phoibe-prive\.devbox-prive-3/);
    assert.match(r.out, /devbox-prive-3 occupé par une tâche/);
    assert.ok(!existsSync(join(fake, 'runners', 'phoibe-prive-2')), 'the idle one goes');
  });

  test('a hand-made runner is never removed, even with more runners than wanted', async () => {
    const fake = handMadeRunner('ancien-runner', 'phoibe/prive');
    const first = await run(['phoibe/prive'], { fake, runners: '77 ancien-runner self-hosted,Linux,X64,factory-dev online\n' });
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.match(again.runners, /ancien-runner/);
    assert.doesNotMatch(again.log, /DELETE/);
  });

  // Issue #798: a runner installed by hand (« <machine>-<project> ») beside runner 1 of an earlier version that wanted
  // two code runners. The hand-made one is the project's code runner: runner 1 is the one too many, and goes (unless
  // it runs a job), and the last message counts the runners really there.
  async function handBesideRunnerOne({ busy = false, handStatus = 'online' } = {}) {
    const first = await run(['phoibe/prive']);
    const dir = join(first.fake, 'elsewhere', 'actions-runner');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '.runner'), '{\n  "agentName": "devbox-prive",\n  "gitHubUrl": "https://github.com/phoibe/prive"\n}\n');
    writeFileSync(join(dir, 'runsvc.sh'), '#!/usr/bin/env bash\n');
    let list = first.runners + `77 devbox-prive self-hosted,Linux,X64,factory-dev ${handStatus}\n`;
    if (busy) list = list.replace(/^(\d+ devbox-prive-1 \S+ online)$/m, '$1 true');
    writeFileSync(join(first.fake, 'runners.txt'), list);
    const id = lineOf(first.runners, 'devbox-prive-1').split(' ')[0];
    return { fake: first.fake, id };
  }

  test('a runner installed by hand beside runner 1: runner 1 goes, the hand-made one stays, two runners are counted', async () => {
    const { fake, id } = await handBesideRunnerOne();
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(names(r.runners), ['devbox-prive']);
    assert.match(r.log, new RegExp(`^gh api -X DELETE repos/phoibe/prive/actions/runners/${id}$`, 'm'));
    assert.ok(!existsSync(join(fake, 'runners', 'phoibe-prive-1')));
    assert.ok(existsSync(join(fake, 'elsewhere', 'actions-runner', '.runner')), 'the hand-made runner is never removed');
    assert.equal(keyRunners(r.runners).length, 1);
    assert.equal(codeConfigs(r.log), 0);
    assert.match(r.out, /devbox-prive-1 retiré \(un seul runner de code par projet\)/);
    assert.match(r.out, /\b2 runners prêts\b/);
  });

  test('a runner 1 too many that runs a job stays until the next run, and the message counts the three runners there', async () => {
    const { fake, id } = await handBesideRunnerOne({ busy: true });
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, new RegExp(`DELETE repos/phoibe/prive/actions/runners/${id}$`, 'm'));
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-prive-1')));
    assert.match(r.out, /devbox-prive-1 occupé par une tâche/);
    assert.match(r.out, /\b3 runners prêts\b/);
    writeFileSync(join(fake, 'runners.txt'), r.runners.replace(/^(\d+ devbox-prive-1 .*) true$/m, '$1'));
    const again = await run(['phoibe/prive'], { fake });
    assert.equal(again.code, 0, again.out);
    assert.deepEqual(names(again.runners), ['devbox-prive']);
    assert.match(again.out, /\b2 runners prêts\b/);
  });

  test('a runner installed by hand that is offline never pushes out runner 1, which works', async () => {
    const { fake, id } = await handBesideRunnerOne({ handStatus: 'offline' });
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, new RegExp(`DELETE repos/phoibe/prive/actions/runners/${id}$`, 'm'));
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-prive-1')));
    assert.deepEqual(names(r.runners), ['devbox-prive', 'devbox-prive-1']);
  });

  test('with nothing too many, no heading about runners too many is shown', async () => {
    const first = await run(['phoibe/prive']);
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.doesNotMatch(again.out, /Runners en trop/);
  });

  // Issue #798: the old light runners (a full copy of the runner software each) go before the room is checked, and
  // the room they give back is counted.
  test('the light runners go before the room is checked: the room they free lets the key runner in', async () => {
    const first = await run(['phoibe/prive']);
    lightRunners(first.fake);
    // 72 GB, shared copy there: the key runner needs 50 MB + 3.6 GB kept free; 3.6 GB free until the light runners go.
    disk(72 * GB, Math.floor(3.6 * GB), first.fake);
    writeFileSync(join(first.fake, 'df-freed'), ['leger', 'leger-2'].map((s) => `${join(first.fake, 'runners', `phoibe-prive-${s}`)} ${700 * 1024}\n`).join(''));
    const r = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /Pas assez de place/);
    assert.doesNotMatch(r.runners, /factory-leger/);
    assert.equal(keyRunners(r.runners).length, 1, r.runners);
    assert.match(r.out, /\b2 runners prêts\b/);
  });

  test('run from a real terminal, the runners already there are recognised and kept', { skip: !existsSync('/usr/bin/script') }, async () => {
    const first = await run(['phoibe/prive']);
    const fake = first.fake;
    writeFileSync(join(fake, 'log'), '');
    const env = { PATH: `${STUBS}:/usr/bin:/bin`, HOME: fake, FAKE: fake, DEV_SERVER_ROOT: join(fake, 'runners'), DEV_SERVER_KEY_ROOT: join(fake, 'key-runners'), DEV_SERVER_SCAN: join(fake, 'elsewhere'), DEV_SERVER_SYSTEMD: join(fake, 'systemd'), DEV_SERVER_CACHE: join(fake, 'cache'), DEV_SERVER_LIB: join(fake, 'lib'), DEV_SERVER_SHARED: join(fake, 'shared'), DEV_SERVER_STATE: join(fake, 'state'), DEV_SERVER_RUN: join(fake, 'run'), DEV_SERVER_POLL_SECONDS: '0' };
    // A pseudo-terminal 47 rows high: bash then rewrites LINES after every command.
    const out = await new Promise((done) => execFile('script', ['-qec', `stty rows 47 cols 120; bash ${SCRIPT} phoibe/prive </dev/null`, '/dev/null'], { env, encoding: 'utf8', timeout: 120_000 }, (err, o) => done(o)));
    assert.match(out, /devbox-prive-1 déjà là/, out);
    assert.doesNotMatch(out, /nettoyé|Runner {2}\(/, out);
    assert.doesNotMatch(readFileSync(join(fake, 'log'), 'utf8'), /^config\.sh /m);
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-prive-1', '.runner')));
  });

  test('the script never keeps its data in a variable bash rewrites by itself', () => {
    const script = readFileSync(SCRIPT, 'utf8');
    for (const name of ['LINES', 'COLUMNS', 'RANDOM', 'SECONDS', 'PWD', 'OLDPWD', 'LINENO', 'PIPESTATUS', 'BASH_REMATCH']) {
      assert.doesNotMatch(script, new RegExp(`(^|[\\s;(])${name}=`, 'm'), name);
      assert.doesNotMatch(script, new RegExp(`\\$\\{?${name}\\b`), name);
    }
  });

  test('on a disk without the room, it refuses with the free, needed and missing sizes, before writing anything', async () => {
    const total = 72 * GB;
    const r = await run(['phoibe/prive'], { fake: disk(total, 3 * GB) });
    assert.notEqual(r.code, 0, r.out);
    const [free, needed, missing] = sizes(r.out);
    assert.equal(sizes(r.out).length, 3, r.out);
    assert.equal(free, 3);
    assert.ok(Math.abs(needed - required(2, total) / GB) <= 0.1, r.out);
    assert.ok(Math.abs(needed - free - missing) <= 0.1, r.out);
    assert.ok(!existsSync(join(r.fake, 'runners')), 'no runners folder');
    assert.deepEqual(markers(r.fake), []);
    assert.doesNotMatch(r.log, /registration-token|config\.sh|^(sudo )?tar |useradd|apt-get/m);
    assert.equal(r.runners, '');
    assert.ok(!r.out.includes(r.fake), 'sizes only, no path');
  });

  test('several runners to add are checked all at once, key runners included: none is added when the room is short for the set', async () => {
    const total = 72 * GB;
    // Room for the code runner, not for the key runner a first install adds too.
    const avail = required(1, total) + 40 * 1024;
    assert.ok(avail < required(2, total));
    const r = await run(['phoibe/prive'], { fake: disk(total, avail) });
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /ajouter 2 runners/);
    assert.equal(sizes(r.out).length, 3, r.out);
    assert.doesNotMatch(r.log, /config\.sh|registration-token/);
  });

  test('with nothing to add, a full disk is never a reason to refuse', async () => {
    const first = await run(['phoibe/prive']);
    disk(72 * GB, Math.floor(0.01 * 72 * GB), first.fake);
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.equal(again.runners, first.runners);
    assert.doesNotMatch(again.log, /config\.sh|DELETE|disable --now/);
  });

  test('a key runner offline on GitHub with no folder here is counted: it is installed again, so the room is checked for it', async () => {
    const first = await run(['phoibe/prive']);
    rmSync(join(first.fake, 'key-runners'), { recursive: true });
    writeFileSync(join(first.fake, 'runners.txt'), first.runners.replace(/^(\d+ devbox-prive-cles\S* factory-cles) online$/gm, '$1 offline'));
    // 72 GB, shared copy already there: one runner needs 50 MB + 3.6 GB kept free = 3.65 GB; 3.6 GB free.
    disk(72 * GB, Math.floor(3.6 * GB), first.fake);
    const r = await run(['phoibe/prive'], { fake: first.fake });
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /Pas assez de place sur le serveur pour ajouter un runner/);
    assert.doesNotMatch(r.log, /config\.sh|registration-token/);
  });

  test('a runner of this server\'s name on GitHub only, beside ones numbered above one: nothing to add, a full disk is no refusal', async () => {
    const fake = await threeRunners();
    // Runner 1 stays online on GitHub (same host name on another machine) but has no folder here.
    rmSync(join(fake, 'runners', 'phoibe-prive-1'), { recursive: true });
    rmSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service'));
    disk(72 * GB, Math.floor(0.01 * 72 * GB), fake);
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /config\.sh|registration-token/);
  });

  test('the room is enough when it is exactly what is needed, not one MB less', async () => {
    const total = 72 * GB;
    const fit = await run(['phoibe/prive'], { fake: disk(total, required(2, total)) });
    assert.equal(fit.code, 0, fit.out);
    assert.equal(factoryDev(fit.runners).length, 1);
    assert.equal(keyRunners(fit.runners).length, 1);
    const short = await run(['phoibe/prive'], { fake: disk(total, required(2, total) - 1024) });
    assert.notEqual(short.code, 0, short.out);
    assert.doesNotMatch(short.log, /config\.sh/);
  });

  test('a free space it cannot read stops it, nothing installed blind', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    writeFileSync(join(fake, 'df'), 'abc 1x\n');
    const r = await run(['phoibe/prive'], { fake });
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.log, /^df -Pk /m);
    assert.doesNotMatch(r.log, /config\.sh|registration-token|useradd|apt-get/);
  });

  test('a runner cut before its registration is removed on relaunch, then installed again', async () => {
    const failed = await run(['phoibe/prive'], { env: { FAKE_CONFIG_FAILS: '1' } });
    assert.notEqual(failed.code, 0);
    assert.deepEqual(markers(failed.fake), ['.installing-phoibe-prive-1']);
    // The marker names the project as well as the runner: another project's folder can bear the same name (B4).
    assert.equal(readFileSync(join(failed.fake, 'runners', '.installing-phoibe-prive-1'), 'utf8').trim(), 'phoibe/prive devbox-prive-1');
    const again = await run(['phoibe/prive'], { fake: failed.fake });
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /devbox-prive-1[^\n]*moitié/);
    assert.equal(factoryDev(again.runners).length, 1);
    assert.deepEqual(markers(again.fake), []);
  });

  test('a runner cut after its registration loses its service, folder and GitHub entry, then comes back; the key runner does not move', async () => {
    const first = await run(['phoibe/prive']);
    const fake = first.fake;
    const keys = join(fake, 'key-runners', 'phoibe-prive-cles');
    const unitK = join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-cles.service');
    const before = [readFileSync(join(keys, '.runner')), readFileSync(join(keys, 'runsvc.sh')), readFileSync(unitK), lineOf(first.runners, 'devbox-prive-cles')];
    const id1 = lineOf(first.runners, 'devbox-prive-1').split(' ')[0];
    writeFileSync(join(fake, 'runners', '.installing-phoibe-prive-1'), 'phoibe/prive devbox-prive-1\n');
    writeFileSync(join(fake, 'runners.txt'), first.runners.replace(/(devbox-prive-1 \S+) online/, '$1 offline'));
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /^systemctl disable --now actions\.runner\.phoibe-prive\.devbox-prive-1\.service$/m);
    assert.match(r.log, new RegExp(`^gh api -X DELETE repos/phoibe/prive/actions/runners/${id1}$`, 'm'));
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-prive-1', '.runner')), 'runner 1 installed again');
    assert.equal(factoryDev(r.runners).length, 1);
    assert.deepEqual(markers(fake), []);
    assert.deepEqual([readFileSync(join(keys, '.runner')), readFileSync(join(keys, 'runsvc.sh')), readFileSync(unitK), lineOf(r.runners, 'devbox-prive-cles')], before);
    for (const line of r.log.split('\n').filter((l) => /rm |disable|DELETE/.test(l))) {
      assert.doesNotMatch(line, /devbox-prive-cles\b|phoibe-prive-cles\b/, line);
    }
  });

  test('a marker left beside a runner that is in fact online only loses the marker', async () => {
    const first = await run(['phoibe/prive']);
    writeFileSync(join(first.fake, 'runners', '.installing-phoibe-prive-1'), 'phoibe/prive devbox-prive-1\n');
    const r = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /DELETE|systemctl disable/);
    assert.ok(existsSync(join(r.fake, 'runners', 'phoibe-prive-1', '.runner')));
    assert.deepEqual(markers(r.fake), []);
    assert.equal(r.runners, first.runners);
  });

  test('an offline light runner with no folder here is pruned on GitHub like a numbered one', async () => {
    const r = await run(['phoibe/prive'], { runners: '121 devbox-prive-leger factory-leger offline\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /^gh api -X DELETE repos\/phoibe\/prive\/actions\/runners\/121$/m);
    assert.doesNotMatch(r.runners, /devbox-prive-leger/);
  });

  test('cleaning a half-installed runner never touches a hand-installed runner nor another project', async () => {
    const { fake, env } = isolatedRunner('hand-1', 'phoibe/prive');
    const first = await run(['phoibe/prive'], { fake, env, runners: '91 hand-1 self-hosted,hand online\n' });
    assert.equal(first.code, 0, first.out);
    const hand = join(fake, 'elsewhere', 'gh-runner', 'appli');
    const handUnit = join(fake, 'systemd', 'actions.runner.phoibe-prive.hand-1.service');
    const before = [readFileSync(join(hand, '.runner')), readFileSync(handUnit)];
    mkdirSync(join(fake, 'runners', 'phoibe-autre-1'));
    writeFileSync(join(fake, 'runners', 'phoibe-autre-1', 'keep'), 'x');
    writeFileSync(join(fake, 'runners', '.installing-phoibe-autre-1'), 'phoibe/autre devbox-autre-1\n');
    writeFileSync(join(fake, 'runners', '.installing-phoibe-prive-1'), 'phoibe/prive devbox-prive-1\n');
    writeFileSync(join(fake, 'runners.txt'), first.runners.replace(/(devbox-prive-1 \S+) online/, '$1 offline'));
    const r = await run(['phoibe/prive'], { fake, env });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /devbox-prive-1[^\n]*moitié/);
    assert.deepEqual([readFileSync(join(hand, '.runner')), readFileSync(handUnit)], before);
    for (const line of r.log.split('\n').filter((l) => /rm |disable|DELETE/.test(l))) {
      assert.doesNotMatch(line, /gh-runner\/appli|hand-1|runners\/91\b|autre/, line);
    }
    assert.match(r.runners, /^91 hand-1 /m);
    assert.ok(existsSync(join(fake, 'runners', '.installing-phoibe-autre-1')));
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-autre-1', 'keep')));
  });

  test('a count of runners to add that fails stops the command instead of installing unchecked', async () => {
    const steps = 'check_machine() { :; }; need_gh() { :; }; check_project() { :; }; pick_user() { :; }; runner_names() { :; }; clean_half_installed() { :; }; clean_leftovers() { :; }; install_disk_report() { :; };'
      + ' count_additions() { echo 3; false; }; ensure_user() { echo UNCHECKED-INSTALL; }; install_software() { :; }; ensure_runners() { :; };';
    const r = await sourced(`${steps} main phoibe/prive`);
    assert.notEqual(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /UNCHECKED-INSTALL/);
  });

  test('the space check refuses a count that is not a number instead of letting it pass', async () => {
    for (const n of ['', 'x', '-1']) {
      const r = await sourced(`check_space '${n}'; echo PASSED`);
      assert.notEqual(r.code, 0, `${JSON.stringify(n)}: ${r.out}`);
      assert.doesNotMatch(r.out, /PASSED/);
    }
  });

  test('a marker beside a folder that holds another runner or another project leaves that folder alone', async () => {
    const first = await run(['phoibe/prive']);
    const one = join(first.fake, 'runners', 'phoibe-prive-1');
    writeFileSync(join(one, '.runner'), '{\n  "agentName": "devbox-autre-9",\n  "gitHubUrl": "https://github.com/phoibe/autre"\n}\n');
    writeFileSync(join(first.fake, 'runners', '.installing-phoibe-prive-1'), 'phoibe/prive devbox-prive-1\n');
    writeFileSync(join(first.fake, 'runners.txt'), first.runners.replace(/(devbox-prive-1 \S+) online/, '$1 offline'));
    const r = await run(['phoibe/prive'], { fake: first.fake });
    assert.ok(existsSync(join(one, '.runner')), r.out);
    assert.doesNotMatch(r.log, /rm -rf \S*phoibe-prive-1$/m);
    assert.deepEqual(markers(r.fake), []);
  });

  test('on a full disk, the half-installed runner is removed first, then the addition is refused with the three sizes', async () => {
    const failed = await run(['phoibe/prive'], { env: { FAKE_CONFIG_FAILS: '1' } });
    assert.deepEqual(markers(failed.fake), ['.installing-phoibe-prive-1']);
    disk(72 * GB, 2 * GB, failed.fake);
    const r = await run(['phoibe/prive'], { fake: failed.fake });
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.log, /rm -rf \S*\/runners\/phoibe-prive-1$/m);
    const removed = r.out.search(/devbox-prive-1[^\n]*moitié/);
    assert.ok(removed >= 0 && removed < r.out.search(/\d+,\d Go/), r.out);
    assert.equal(sizes(r.out).length, 3, r.out);
    assert.ok(!existsSync(join(r.fake, 'runners', 'phoibe-prive-1')));
    assert.deepEqual(markers(r.fake), []);
    assert.doesNotMatch(r.log, /config\.sh|registration-token/);
  });

  // An install cut by the version before #745 (the incident of the request): a folder half unpacked, no marker, no
  // name, nothing registered on GitHub.
  async function cutBeforeMarkers(folder, args) {
    const first = await run(['phoibe/prive']);
    const fake = first.fake;
    rmSync(join(fake, 'runners', folder), { recursive: true });
    rmSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service'));
    writeFileSync(join(fake, 'runners.txt'), first.runners.split('\n').filter((l) => !/ devbox-prive-1 /.test(l)).join('\n'));
    mkdirSync(join(fake, 'runners', folder, 'bin'), { recursive: true });
    writeFileSync(join(fake, 'runners', folder, 'bin', 'Runner.Listener'), 'x');
    disk(72 * GB, 3 * GB, fake);
    return run(args, { fake });
  }

  for (const [what, folder, args] of [['numbered', 'phoibe-prive-1', ['phoibe/prive']]]) {
    test(`on a full disk, a ${what} runner cut before this version is removed before the free space is read, then the addition is refused`, async () => {
      const r = await cutBeforeMarkers(folder, args);
      assert.notEqual(r.code, 0, r.out);
      assert.ok(!existsSync(join(r.fake, 'runners', folder)), r.out);
      const removed = r.log.search(new RegExp(`^(sudo )?rm -rf \\S*/runners/${folder}$`, 'm'));
      const measured = r.log.search(/^df -Pk .*\n(?![\s\S]*^df -Pk)/m);
      assert.ok(removed >= 0 && removed < measured, `the room it frees is counted:\n${r.log}`);
      assert.equal(sizes(r.out).length, 3, r.out);
      assert.doesNotMatch(r.log, /config\.sh|registration-token/);
    });
  }

  test('a relaunch refused for want of room still installs the free space reporter (it adds no runner)', async () => {
    const r = await cutBeforeMarkers('phoibe-prive-1', ['phoibe/prive']);
    assert.notEqual(r.code, 0, r.out);
    assert.ok(existsSync(join(r.fake, 'lib', 'disk-report.sh')), r.out);
    assert.match(r.log, /^systemctl enable --now factory-dev-disk\.timer$/m);
    assert.ok(reported(r.log), 'a first reading is sent');
    assert.doesNotMatch(r.log, /config\.sh|registration-token|useradd|apt-get/);
  });

  test('with nothing to add, the free space reporter is installed all the same', async () => {
    const first = await run(['phoibe/prive']);
    rmSync(join(first.fake, 'lib'), { recursive: true });
    rmSync(join(first.fake, 'systemd', 'factory-dev-disk.timer'));
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /Rien à ajouter/);
    assert.ok(existsSync(join(first.fake, 'lib', 'disk-report.sh')));
    assert.ok(existsSync(join(first.fake, 'systemd', 'factory-dev-disk.timer')));
  });

  test('a runner beyond the one wanted that takes a job while the command runs is left alone', async () => {
    const fake = await threeRunners();
    // The job starts after the command first read GitHub's list, before the runners too many go (issue #798: they go
    // before the room is checked): the list is read again then.
    const hooks = join(fake, 'hooks');
    mkdirSync(hooks);
    writeFileSync(join(hooks, 'gh'), `#!/usr/bin/env bash\nif [ "$1 $2" = "api repos/phoibe/prive/actions/runners" ]; then echo x >> "$FAKE/lists"; if [ "$(wc -l < "$FAKE/lists")" = 2 ]; then sed -i 's/^333 \\(.*\\) online$/333 \\1 online true/' "$FAKE/runners.txt"; fi; fi\nexec ${STUBS}/gh "$@"\n`);
    chmodSync(join(hooks, 'gh'), 0o755);
    const r = await run(['phoibe/prive'], { fake, env: { PATH: `${hooks}:${STUBS}:/usr/bin:/bin` } });
    assert.equal(r.code, 0, r.out);
    assert.match(r.runners, /^333 devbox-prive-3 .* online true$/m);
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-prive-3')));
    assert.doesNotMatch(r.log, /DELETE repos\/phoibe\/prive\/actions\/runners\/333|disable --now actions\.runner\.phoibe-prive\.devbox-prive-3/);
    assert.match(r.out, /devbox-prive-3 occupé par une tâche/);
  });

  test('the server reports its free space to the factory every 5 minutes, under the account logged in with gh', async () => {
    const r = await run(['phoibe/prive']);
    assert.equal(r.code, 0, r.out);
    const reporter = join(r.fake, 'lib', 'disk-report.sh');
    assert.ok(existsSync(reporter));
    assert.ok(statSync(reporter).mode & 0o111, 'executable');
    assert.ok(existsSync(join(r.fake, 'systemd', 'factory-dev-disk.timer')));
    const service = readFileSync(join(r.fake, 'systemd', 'factory-dev-disk.service'), 'utf8');
    const user = service.match(/^User=(.*)$/m)?.[1];
    assert.ok(user && user !== 'factory-runner', service);
    assert.match(service, /^Type=oneshot$/m);
    // A reading stuck on the network must not hold the install (it waits for the first one) or block the next ones.
    assert.match(service, /^TimeoutStartSec=2min$/m);
    assert.match(service, new RegExp(`^ExecStart="${reporter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"$`, 'm'));
    assert.match(r.log, new RegExp(`chown root:root ${join(r.fake, 'lib')}$`, 'm'));
    const timer = readFileSync(join(r.fake, 'systemd', 'factory-dev-disk.timer'), 'utf8');
    assert.match(timer, /^OnUnitActiveSec=5min$/m);
    assert.match(timer, /^WantedBy=timers\.target$/m);
    assert.match(r.log, /^systemctl enable --now factory-dev-disk\.timer$/m);
    assert.equal((r.log.match(/^gh variable set FACTORY_DEV_DISK --repo phoibe\/factory /gm) || []).length, 1);
    const body = reported(r.log);
    assert.ok(Number.isInteger(body.free), JSON.stringify(body));
    assert.ok(Math.abs(body.at - Date.now() / 1000) < 600, JSON.stringify(body));
  });

  test('the reporter sends 100 minus the used percentage, and the two numbers only', async () => {
    const first = await run(['phoibe/prive']);
    disk(100 * GB, 12 * GB, first.fake);
    const r = await runReporter(first.fake);
    assert.equal(r.code, 0, r.out);
    const body = reported(r.log);
    assert.equal(body.free, 12);
    assert.deepEqual(Object.keys(body).sort(), ['at', 'free', 'where']);
    assert.equal(body.where, 'disk');
    assert.ok(Number.isInteger(body.at));
  });

  // /tmp on a disk of its own (a tmpfs, issue #931): $FAKE/df-tmp is « <total_kb> <avail_kb> <mount> ».
  async function withTmp(tmpLine, diskAvail = 12) {
    const first = await run(['phoibe/prive']);
    disk(100 * GB, diskAvail * GB, first.fake);
    if (tmpLine !== null) writeFileSync(join(first.fake, 'df-tmp'), tmpLine);
    return runReporter(first.fake);
  }

  test('the reporter sends the lower free room of the disk and of a /tmp of its own, and says which', async () => {
    let r = await withTmp(`${10 * GB} ${GB} /tmp\n`);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual([reported(r.log).free, reported(r.log).where], [10, 'tmp']);
    r = await withTmp(`${4 * GB} ${2 * GB} /tmp\n`);
    assert.deepEqual([reported(r.log).free, reported(r.log).where], [12, 'disk']);
  });

  test('a /tmp on the disk of the runners, or unreadable, gives the disk\'s figure alone', async () => {
    for (const line of [null, `${4 * GB} ${Math.round(0.04 * GB)} /\n`, 'abc 1x /tmp\n']) {
      const r = await withTmp(line);
      assert.equal(r.code, 0, r.out);
      assert.deepEqual([reported(r.log).free, reported(r.log).where], [12, 'disk'], String(line));
    }
  });

  // A server whose reporter finds the given last.json texts in the trace folders (null: no file).
  async function traced(code, keys) {
    const first = await run(['phoibe/prive']);
    disk(100 * GB, 12 * GB, first.fake);
    for (const [acct, text] of [['code', code], ['keys', keys]]) {
      if (text === null) continue;
      mkdirSync(join(first.fake, 'trace', acct), { recursive: true });
      writeFileSync(join(first.fake, 'trace', acct, 'last.json'), text);
    }
    return runReporter(first.fake);
  }
  const A = Math.floor(Date.now() / 1000) - 3000;

  test('the reporter adds the last cleanup, numbers only', async () => {
    const r = await traced(JSON.stringify({ at: A, freed: 1000 }), JSON.stringify({ at: A - 600, freed: 24 }));
    assert.equal(r.code, 0, r.out);
    const body = reported(r.log);
    assert.deepEqual(body.cleanup, { at: A, freed: 1024 });
    assert.deepEqual(Object.keys(body).sort(), ['at', 'cleanup', 'free', 'where']);
    assert.equal(body.free, 12);
  });

  test('a cleanup pass more than an hour older than the last is not added', async () => {
    const r = await traced(JSON.stringify({ at: A - 7200, freed: 24 }), JSON.stringify({ at: A, freed: 1000 }));
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(reported(r.log).cleanup, { at: A, freed: 1000 });
  });

  test('a broken or missing cleanup trace never stops the reading', async () => {
    for (const [code, keys] of [['{"at":"x"}', null], [null, null], ['not json', JSON.stringify({ at: A, freed: -5 })], [JSON.stringify({ at: A, freed: 1.5 }), '[]']]) {
      const r = await traced(code, keys);
      assert.equal(r.code, 0, r.out);
      const body = reported(r.log);
      assert.deepEqual(Object.keys(body).sort(), ['at', 'free', 'where'], JSON.stringify([code, keys]));
      assert.equal(body.free, 12);
    }
  });

  test('a pipe or a link to a pipe in place of the last cleanup never holds the reading', async () => {
    for (const link of [false, true]) {
      const first = await run(['phoibe/prive']);
      disk(100 * GB, 12 * GB, first.fake);
      const dir = join(first.fake, 'trace', 'code');
      mkdirSync(dir, { recursive: true });
      const pipe = join(link ? first.fake : dir, link ? 'pipe' : 'last.json');
      execFileSync('mkfifo', [pipe]);
      if (link) symlinkSync(pipe, join(dir, 'last.json'));
      const r = await runReporter(first.fake);
      assert.equal(r.code, 0, r.out);
      assert.deepEqual(Object.keys(reported(r.log)).sort(), ['at', 'free', 'where'], String(link));
    }
  });

  test('one broken trace leaves the other account\'s cleanup reported', async () => {
    const r = await traced('{"at":"x"}', JSON.stringify({ at: A, freed: 7 }));
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(reported(r.log).cleanup, { at: A, freed: 7 });
  });

  test('a reading the reporter cannot understand is never published', async () => {
    const first = await run(['phoibe/prive']);
    assert.ok(existsSync(join(first.fake, 'lib', 'disk-report.sh')), 'the reporter was written');
    writeFileSync(join(first.fake, 'df'), 'abc 1x\n');
    const r = await runReporter(first.fake);
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.log, /variable set/);
  });

  // Issue #1003: a clear change of the free space starts the runners check. The state line is
  // « <last attempt, epoch s> <free at the last launch, or -> <almost full 0|1> <ok|failed> ».
  const stateFile = (fake) => join(fake, 'run', 'factory-dev-disk', 'launch');
  const stateOf = (fake) => { const [at, base, full, result] = readFileSync(stateFile(fake), 'utf8').trim().split(' '); return { at: Number(at), base, full, result }; };
  const setState = (fake, ago, base, full = 0, result = 'ok') => writeFileSync(stateFile(fake), `${Math.floor(Date.now() / 1000) - ago} ${base} ${full} ${result}\n`);
  const launches = (log) => (log.match(/^gh api -X POST repos\/phoibe\/factory\/actions\/workflows\/runners\.yml\/dispatches -f ref=main$/gm) || []).length;
  const readingAt = (fake, free) => { disk(100 * GB, free * GB, fake); return runReporter(fake); };
  const OLD = 2000; // seconds: the quarter hour is over

  test('a clear change of the free space starts the runners check, a small one does not', async () => {
    const { fake } = await run(['phoibe/prive']);
    for (const [base, free, full, expected] of [
      [20, 14, 0, 1], [16, 14, 0, 1], [14, 15, 0, 1], [6, 4, 0, 1], [30, 25, 0, 1], [30, 35, 0, 1], [8, 11, 1, 1], [4, 9, 1, 1],
      [14, 11, 0, 0], [30, 26, 0, 0], [30, 34, 0, 0], [4, 3, 1, 0], [6, 8, 1, 0], [8, 10, 1, 0], [4, 6, 0, 0], [40, 40, 0, 0],
    ]) {
      setState(fake, OLD, base, full);
      const r = await readingAt(fake, free);
      const what = `${base} -> ${free}, full ${full}`;
      assert.equal(r.code, 0, r.out);
      assert.equal(reported(r.log).free, free, what);
      assert.equal(launches(r.log), expected, what);
      assert.equal(stateOf(fake).base, String(expected ? free : base), what);
      if (expected) assert.ok(r.log.indexOf('gh variable set') < r.log.indexOf('gh api -X POST'), 'the check reads the new figure');
    }
  });

  test('the check starts once per quarter hour at most, and the change is not lost', async () => {
    const { fake } = await run(['phoibe/prive']);
    setState(fake, 600, 30);
    const before = stateOf(fake);
    let r = await readingAt(fake, 20);
    assert.equal(launches(r.log), 0);
    assert.equal(reported(r.log).free, 20);
    assert.deepEqual(stateOf(fake), before);
    setState(fake, OLD, 30);
    r = await readingAt(fake, 20);
    assert.equal(launches(r.log), 1);
    r = await readingAt(fake, 40);
    assert.equal(launches(r.log), 0);
    // The figure itself: 15 minutes (a few seconds of margin for the run).
    for (const [ago, expected] of [[880, 0], [900, 1]]) {
      setState(fake, ago, 30);
      assert.equal(launches((await readingAt(fake, 20)).log), expected, `${ago} s`);
    }
    setState(fake, -OLD, 30); // the clock was set back
    r = await readingAt(fake, 20);
    assert.equal(launches(r.log), 1);
  });

  test('a dip under 5 % inside the quarter hour is remembered until the space is back above 10 %', async () => {
    const { fake } = await run(['phoibe/prive']);
    setState(fake, 10, 7);
    let r = await readingAt(fake, 4);
    assert.equal(launches(r.log), 0);
    assert.deepEqual([stateOf(fake).base, stateOf(fake).full], ['7', '1']);
    setState(fake, OLD, 7, 1);
    r = await readingAt(fake, 9);
    assert.equal(launches(r.log), 0);
    r = await readingAt(fake, 11);
    assert.equal(launches(r.log), 1);
    assert.deepEqual([stateOf(fake).base, stateOf(fake).full], ['11', '0']);
  });

  test('a refused launch never stops the reading, and is tried again once per quarter hour', async () => {
    const { fake } = await run(['phoibe/prive']);
    writeFileSync(join(fake, 'dispatch-fails'), '');
    setState(fake, OLD, 30);
    let r = await readingAt(fake, 20);
    assert.equal(r.code, 0, r.out);
    assert.equal(reported(r.log).free, 20);
    assert.equal(launches(r.log), 1);
    assert.deepEqual([stateOf(fake).base, stateOf(fake).result], ['30', 'failed']);
    r = await readingAt(fake, 20);
    assert.equal(launches(r.log), 0);
    rmSync(join(fake, 'dispatch-fails'));
    setState(fake, OLD, 30, 0, 'failed');
    r = await readingAt(fake, 20);
    assert.equal(launches(r.log), 1);
    assert.deepEqual([stateOf(fake).base, stateOf(fake).result], ['20', 'ok']);
  });

  test('a missing or broken state starts the check once; without a place to note it, none starts', async () => {
    const { fake } = await run(['phoibe/prive']);
    const now = Math.floor(Date.now() / 1000);
    for (const text of [null, '', 'abc\n', `${now} 101 0 ok\n`, `${now} 20 2 ok\n`, `${now} 20 0 ok more\n`, `${now} a[0] 0 ok\n`]) {
      if (text === null) rmSync(stateFile(fake)); else writeFileSync(stateFile(fake), text);
      const r = await readingAt(fake, 20);
      assert.equal(r.code, 0, r.out);
      assert.equal(launches(r.log), 1, JSON.stringify(text));
      assert.deepEqual([stateOf(fake).base, stateOf(fake).result], ['20', 'ok']);
    }
    // At 10 % or less without a state, the server may have been almost full: noted, until above 10 %.
    rmSync(stateFile(fake));
    await readingAt(fake, 8);
    assert.equal(stateOf(fake).full, '1');
    rmSync(join(fake, 'run'), { recursive: true });
    const r = await readingAt(fake, 4);
    assert.equal(r.code, 0, r.out);
    assert.equal(reported(r.log).free, 4);
    assert.equal(launches(r.log), 0);
  });

  test('a full /tmp of its own starts the check too; a reading that is not sent starts nothing', async () => {
    const { fake } = await run(['phoibe/prive']);
    setState(fake, OLD, 12);
    writeFileSync(join(fake, 'df-tmp'), `${100 * GB} ${4 * GB} /tmp\n`);
    let r = await readingAt(fake, 12);
    assert.equal(launches(r.log), 1);
    assert.equal(stateOf(fake).base, '4');
    setState(fake, OLD, 40);
    writeFileSync(join(fake, 'fail-once'), '^gh variable set');
    r = await readingAt(fake, 12);
    assert.notEqual(r.code, 0);
    assert.equal(launches(r.log), 0);
  });

  test('the install starts the check to prove the server may, and says so when it may not', async () => {
    const first = await run(['phoibe/prive']);
    assert.equal(launches(first.log), 1);
    assert.doesNotMatch(first.out, /n'a pas pu lancer/);
    const service = readFileSync(join(first.fake, 'systemd', 'factory-dev-disk.service'), 'utf8');
    assert.match(service, /^RuntimeDirectory=factory-dev-disk$/m);
    assert.match(service, /^RuntimeDirectoryPreserve=yes$/m);
    // Again at once (the next project): the quarter hour holds.
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(launches(again.log), 0);
    assert.doesNotMatch(again.out, /n'a pas pu lancer/);
    // An old success proves nothing any more.
    setState(first.fake, OLD, stateOf(first.fake).base);
    writeFileSync(join(first.fake, 'dispatch-fails'), '');
    const refused = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(refused.code, 0, refused.out);
    assert.equal(launches(refused.log), 1);
    assert.match(refused.out, /toutes les 5 minutes/);
    assert.match(refused.out, /n'a pas pu lancer[\s\S]*gh auth login/);
    // A broken state, or a start dated ahead of the clock, never stops the command: tried again.
    rmSync(join(first.fake, 'dispatch-fails'));
    for (const line of ['abc 20 0 ok', '08 20 0 ok', '1+ 20 0 ok', `${Math.floor(Date.now() / 1000) + OLD} 20 0 ok`]) {
      writeFileSync(stateFile(first.fake), `${line}\n`);
      const broken = await run(['phoibe/prive'], { fake: first.fake });
      assert.equal(broken.code, 0, broken.out);
      assert.equal(launches(broken.log), 1, line);
    }
    // The login renewed, the command run again: tried at once.
    setState(first.fake, 10, 20, 0, 'failed');
    const renewed = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(launches(renewed.log), 1);
    assert.doesNotMatch(renewed.out, /n'a pas pu lancer/);
  });

  test('running the command again rewrites the same reporter, with one timer only', async () => {
    const first = await run(['phoibe/prive']);
    const files = ['lib/disk-report.sh', 'lib/disk-report.conf', 'systemd/factory-dev-disk.service', 'systemd/factory-dev-disk.timer'];
    const before = files.map((f) => readFileSync(join(first.fake, f), 'utf8'));
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.deepEqual(files.map((f) => readFileSync(join(first.fake, f), 'utf8')), before);
    assert.equal(readdirSync(join(first.fake, 'systemd')).filter((f) => f.endsWith('.timer')).length, 1);
  });

  test('a free space that cannot be sent never stops the install: it says the panel will show it unknown', async () => {
    const r = await run(['phoibe/prive'], { env: { FAKE_VARIABLE_FAILS: '1' } });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /place libre inconnue/);
    assert.doesNotMatch(r.out, /n'a pas pu lancer/);
    assert.equal(factoryDev(r.runners).length, 1);
  });

  test('the first reading goes through the service itself: a GitHub login only the terminal has is caught at install', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    // gh works in the owner's terminal (a token in its environment) but has no stored login for the service.
    writeFileSync(join(fake, 'no-stored-login'), '');
    const r = await run(['phoibe/prive'], { fake, env: { GH_TOKEN: 'terminal-only' } });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /^systemctl start factory-dev-disk\.service$/m);
    assert.match(r.out, /place libre inconnue/);
    assert.match(r.out, /gh auth login/);
    assert.doesNotMatch(r.out, /toutes les 5 minutes/);
  });

  test('the reporter removes nothing, needs no administrator, and names no project', async () => {
    const r = await run(['phoibe/prive']);
    const text = readFileSync(join(r.fake, 'lib', 'disk-report.sh'), 'utf8');
    assert.doesNotMatch(text, /\brm\b|\bsudo\b/);
    assert.doesNotMatch(text, /prive/);
    assert.doesNotMatch(readFileSync(join(r.fake, 'lib', 'disk-report.conf'), 'utf8'), /prive/);
  });

  test('without the administrator right on the project, it stops in French before installing anything', async () => {
    const r = await run(['phoibe/prive'], { env: { FAKE_NOT_ADMIN: '1' } });
    assert.notEqual(r.code, 0);
    assert.match(r.out, /administrateur/);
    assert.doesNotMatch(r.log, /apt-get|config\.sh/);
  });

  test('a private project outside the factory is refused', async () => {
    const r = await run(['phoibe/autre']);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /pas dans la factory/);
    assert.doesNotMatch(r.log, /apt-get|config\.sh/);
  });

  test('when nobody answers the project question, it stops instead of asking forever', async () => {
    const r = await run([]);
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.log, /config\.sh/);
  });

  // Issue #792: the one command the owner runs over ssh brings every private factory project back to its two runners.
  test('--tous brings every private factory project to its two runners, one after another, and only those', async () => {
    const r = await run(['--tous']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Projet prive\b/);
    assert.doesNotMatch(r.out, /Projet autre\b/, 'not a factory project');
    assert.equal(factoryDev(r.runners).length, 1);
    assert.equal(keyRunners(r.runners).length, 1);
    assert.match(r.out, /C'est prêt/);
  });

  test('--tous with a project name is refused', async () => {
    const r = await run(['--tous', 'phoibe/prive']);
    assert.notEqual(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /^config\.sh /m);
  });

  test('the project is brought back to one code runner and one key runner: the others of this server go, a busy one stays and is named', async () => {
    const fake = await threeRunners({ busy: true });
    // A second key runner and an old light runner of earlier versions, on this server.
    const extra = [['devbox-prive-cles-2', join(fake, 'key-runners', 'phoibe-prive-cles-2'), 'factory-cles', 'factory-cles', 902], ['devbox-prive-leger', join(fake, 'runners', 'phoibe-prive-leger'), 'factory-leger', 'factory-runner', 903]];
    let list = readFileSync(join(fake, 'runners.txt'), 'utf8');
    for (const [name, dir, label, user, id] of extra) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, '.runner'), `{\n  "agentName": "${name}",\n  "gitHubUrl": "https://github.com/phoibe/prive"\n}\n`);
      writeFileSync(join(dir, 'runsvc.sh'), '#!/usr/bin/env bash\n');
      writeFileSync(join(fake, 'systemd', `actions.runner.phoibe-prive.${name}.service`), `[Service]\nExecStart=${dir}/runsvc.sh\nUser=${user}\nWorkingDirectory=${dir}\n`);
      list += `${id} ${name} ${label} online\n`;
    }
    writeFileSync(join(fake, 'runners.txt'), list);
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    for (const id of [222, 902, 903]) assert.match(r.log, new RegExp(`^gh api -X DELETE repos/phoibe/prive/actions/runners/${id}$`, 'm'), String(id));
    for (const [, dir] of extra) assert.ok(!existsSync(dir), dir);
    assert.ok(!existsSync(join(fake, 'runners', 'phoibe-prive-2')));
    assert.match(r.out, /devbox-prive-3 occupé par une tâche/);
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-prive-3')), 'the busy one stays until the next run');
    assert.deepEqual(names(r.runners), ['devbox-prive-1', 'devbox-prive-3']);
    assert.deepEqual(keyRunners(r.runners).map((l) => l.split(' ')[1]), ['devbox-prive-cles']);
  });

  test('without a project name, it lists the private factory projects to pick from', async () => {
    const r = await run([], { answers: ['1'] });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /1\) prive/);
    assert.doesNotMatch(r.out, /\) autre/);
    assert.equal(factoryDev(r.runners).length, 1);
  });
  // Review of #734: a code job can write into the code runners' folder. A « .runner » planted there under the name of
  // a key runner must never be taken for it (its service would be rewritten to start as the code account).
  test('a key runner is only ever looked for in the key account\'s folder', async () => {
    const first = await run(['phoibe/prive']);
    assert.equal(first.code, 0, first.out);
    const planted = join(first.fake, 'runners', 'aaa-planted');
    mkdirSync(planted, { recursive: true });
    writeFileSync(join(planted, '.runner'), '{\n  "agentName": "devbox-prive-cles",\n  "gitHubUrl": "https://github.com/phoibe/prive"\n}\n');
    writeFileSync(join(planted, 'runsvc.sh'), '#!/usr/bin/env bash\n');
    const r = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(r.code, 0, r.out);
    const unit = readFileSync(join(r.fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-cles.service'), 'utf8');
    assert.match(unit, /^User=factory-cles$/m);
    assert.ok(unit.includes(`WorkingDirectory=${join(r.fake, 'key-runners')}/`), unit);
    assert.ok(!unit.includes(planted), unit);
  });

  // Review of #734: a temporary folder may forbid running programs (noexec): the runner is unpacked and registered
  // in a folder only the administrator can enter, beside his cache, never in the temporary folder.
  test('the runner is unpacked and registered outside the temporary folder, in a folder only root can enter', async () => {
    const r = await run(['phoibe/prive'], { env: { TMPDIR: '/nonexistent-tmp' } });
    assert.equal(r.code, 0, r.out);
    const extracts = [...r.log.matchAll(/^tar -xzf \S+ -C (\S+)$/gm)].map((m) => m[1]);
    const registrations = [...r.log.matchAll(/^config-in (\S+)$/gm)].map((m) => m[1]);
    assert.ok(extracts.length > 0, r.log);
    assert.equal(registrations.length, 2, r.log);
    for (const dest of [...extracts, ...registrations]) {
      const stage = stageOf(r.fake, dest);
      assert.ok(stage, dest);
      assert.match(r.log, new RegExp(`^sudo chmod 700 ${escape(stage)}$`, 'm'));
    }
  });

  // Review of #734: when a key runner of the same name lives on another machine, it is not counted here.
  test('a key runner that lives on another machine is not counted among the runners ready here', async () => {
    const r = await run(['phoibe/prive'], { runners: '701 devbox-prive-cles factory-cles online\n' });
    assert.equal(r.code, 0, r.out);
    assert.equal(keyRunners(r.runners).length, 1, r.runners);
    assert.doesNotMatch(r.out, /\b2 runners prêts\b/);
    assert.match(r.out, /\b1 runners? prêts?\b/);
  });

  // Issue #748: one copy of the runner software, root's, that every runner of the server shares.
  test('new runners share one copy of the runner software, and never update themselves', async () => {
    const r = await run(['phoibe/prive']);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(versions(r.fake), ['2.329.0']);
    const shared = join(r.fake, 'shared', '2.329.0');
    for (const file of ['bin/Runner.Listener', 'externals/node24/bin/node']) {
      const original = statSync(join(shared, file));
      assert.ok(original.nlink >= 3, `${file}: ${original.nlink} links`);
      for (const dir of runnerDirs(r.fake, 'phoibe-prive')) assert.equal(statSync(join(dir, file)).ino, original.ino, `${dir}/${file}`);
    }
    for (const dir of runnerDirs(r.fake, 'phoibe-prive')) assert.match(readFileSync(join(dir, '.runner'), 'utf8'), /"disableUpdate": *true/, dir);
    assert.equal((r.log.match(/^config\.sh .*--disableupdate/gm) || []).length, 2, r.log);
  });

  test('the shared copy is unpacked once, even for two projects', async () => {
    const first = await run(['phoibe/prive']);
    assert.equal(first.code, 0, first.out);
    writeFileSync(join(first.fake, 'runners.txt'), '');
    const second = await run(['phoibe/prive-web'], { fake: first.fake });
    assert.equal(second.code, 0, second.out);
    assert.deepEqual(versions(first.fake), ['2.329.0']);
    const unpacks = (log) => [...log.matchAll(/^tar -xzf \S+ -C (\S+)$/gm)].filter((m) => m[1].startsWith(`${join(first.fake, 'shared', '.stage')}/`)).length;
    assert.equal(unpacks(first.log) + unpacks(second.log), 1, `${first.log}\n${second.log}`);
    const listener = statSync(join(first.fake, 'shared', '2.329.0', 'bin', 'Runner.Listener')).ino;
    for (const dir of runnerDirs(first.fake, 'phoibe-prive-web')) assert.equal(statSync(join(dir, 'bin', 'Runner.Listener')).ino, listener, dir);
  });

  test('a new version of the runner software replaces the shared copy, the runners of another project keep every file', async () => {
    const other = await run(['phoibe/prive-web']);
    assert.equal(other.code, 0, other.out);
    assert.deepEqual(versions(other.fake), ['2.329.0']);
    const before = runnerDirs(other.fake, 'phoibe-prive-web').map(tree);
    writeFileSync(join(other.fake, 'runners.txt'), '');
    const r = await run(['phoibe/prive'], { fake: other.fake, env: { FAKE_RUNNER_VERSION: '2.330.0' } });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(versions(r.fake), ['2.330.0']);
    const listener = statSync(join(r.fake, 'shared', '2.330.0', 'bin', 'Runner.Listener')).ino;
    for (const dir of runnerDirs(r.fake, 'phoibe-prive')) assert.equal(statSync(join(dir, 'bin', 'Runner.Listener')).ino, listener, dir);
    const dirs = runnerDirs(r.fake, 'phoibe-prive-web');
    assert.deepEqual(dirs.map(tree), before);
    for (const dir of dirs) {
      for (const line of tree(dir)) {
        const path = join(dir, line.split(' ')[0]);
        if (lstatSync(path).isFile()) readFileSync(path);
      }
    }
  });

  test('with nothing to add and the shared copy up to date, nothing is downloaded, unpacked nor linked', async () => {
    const first = await run(['phoibe/prive']);
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    // The cleanup module (#749) is another download, of the factory, not of the runner software.
    const runnerSoftware = again.log.split('\n').filter((l) => !/^(sudo )?curl .*\/server-cleanup\.mjs$/.test(l)).join('\n');
    assert.doesNotMatch(runnerSoftware, /\btar -xzf|\bcp -al\b|\bcurl\b/);
  });

  test('with the shared copy already there, one runner more only needs its own folder', async () => {
    const first = await run(['phoibe/prive']);
    const fake = first.fake;
    rmSync(join(fake, 'runners', 'phoibe-prive-1'), { recursive: true });
    rmSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service'));
    writeFileSync(join(fake, 'runners.txt'), first.runners.split('\n').filter((l) => !/ devbox-prive-1 /.test(l)).join('\n'));
    const total = 72 * GB;
    const short = await run(['phoibe/prive'], { fake: disk(total, required(1, total, { shared: true }) - 1024, fake) });
    assert.notEqual(short.code, 0, short.out);
    assert.equal(sizes(short.out).length, 3, short.out);
    assert.doesNotMatch(short.log, /config\.sh/);
    const fit = await run(['phoibe/prive'], { fake: disk(total, required(1, total, { shared: true }), fake) });
    assert.equal(fit.code, 0, fit.out);
    assert.equal(factoryDev(fit.runners).length, 1);
  });

  test('a runner whose folder is on another disk than the shared copy gets its own copy, still the administrator\'s', async () => {
    const other = await run(['phoibe/prive-web']);
    const fake = other.fake;
    writeFileSync(join(fake, 'runners.txt'), '');
    writeFileSync(join(fake, 'other-disk'), join(fake, 'runners'));
    const total = 72 * GB;
    // The code runner on the other disk, a full copy of its own; the key runner linked to the shared copy.
    const need = 700 * 1024 + 50 * 1024 + Math.ceil((total * 5) / 100);
    const short = await run(['phoibe/prive'], { fake: disk(total, need - 1024, fake) });
    assert.notEqual(short.code, 0, short.out);
    assert.doesNotMatch(short.log, /config\.sh/);
    const r = await run(['phoibe/prive'], { fake: disk(total, need, fake) });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /autre disque/);
    // Root's own copy is made in a folder only root can write while it fills it, never by a move turned into a copy.
    assert.doesNotMatch(r.log, /^mv-copied /m);
    const listener = statSync(join(fake, 'shared', '2.329.0', 'bin', 'Runner.Listener')).ino;
    const [code1, key1] = runnerDirs(fake, 'phoibe-prive');
    for (const dir of [code1]) {
      assert.equal(statSync(join(dir, 'bin', 'Runner.Listener')).nlink, 1, dir);
      assert.equal(readFileSync(join(dir, 'bin', '.owner'), 'utf8').trim(), 'root', dir);
    }
    for (const dir of [key1]) assert.equal(statSync(join(dir, 'bin', 'Runner.Listener')).ino, listener, dir);
  });

  // Review of #748: the runner's folder is given to its account with « chown -R »; reaching the files linked to the
  // shared copy would give the program every runner of the server runs to that account.
  for (const [who, env] of [['through sudo', {}], ['as root', { FAKE_UID: '0', FAKE_USER: 'root' }]]) {
    test(`${who}, giving a new runner to its account never gives it a file of the shared copy`, async () => {
      const r = await run(['phoibe/prive'], { env });
      assert.equal(r.code, 0, r.out);
      // Control: the fake chown does walk the folders it is given (the root-only stage is made root's, once).
      assert.match(r.log, /^chown -R factory-runner: /m);
      assert.match(r.log, /^chown -R factory-cles: /m);
      assert.doesNotMatch(r.log, /^chown-reached-shared (?!root )/m);
    });
  }

  test('a stage left by a cut run is cleaned before the next addition', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    for (const left of [join(fake, 'shared', '.stage', 'tmp.cut', 'runner'), join(fake, 'cache', 'stage', 'tmp.old', 'runner')]) {
      mkdirSync(left, { recursive: true });
      writeFileSync(join(left, '.credentials'), 'x');
    }
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.ok(!existsSync(join(fake, 'shared', '.stage', 'tmp.cut')), 'the cut stage goes');
    assert.ok(!existsSync(join(fake, 'cache', 'stage')), 'the stage of earlier versions goes');
    assert.equal(factoryDev(r.runners).length, 1);
  });

  test('a job that could change the shared copy stops the command without « C\'est prêt »', async () => {
    const ok = await run(['phoibe/prive']);
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /Séparation vérifiée/);
    const r = await run(['phoibe/prive'], { env: { FAKE_SHARED_OPEN: '1' } });
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /copie partagée/);
    assert.doesNotMatch(r.out, /C'est prêt/);
  });

  // Issue #748, task 2: the project's runners installed before the shared copy move to it, one at a time.
  test('the project\'s factory runners move to the shared copy one at a time, keeping their work, labels and services', async () => {
    const { fake, before } = await fourPrivate();
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    const listener = statSync(join(fake, 'shared', '2.329.0', 'bin', 'Runner.Listener')).ino;
    for (const dir of runnerDirs(fake, 'phoibe-prive')) {
      assert.equal(statSync(join(dir, 'bin', 'Runner.Listener')).ino, listener, dir);
      assert.equal(statSync(join(dir, 'externals', 'node24', 'bin', 'node')).ino, statSync(join(fake, 'shared', '2.329.0', 'externals', 'node24', 'bin', 'node')).ino, dir);
      assert.ok(existsSync(join(dir, '_work', 'keep')), `${dir}: its work stays`);
      assert.equal(readFileSync(join(dir, '_work', 'keep'), 'utf8'), 'job', dir);
      assert.equal(readFileSync(join(dir, '.runner'), 'utf8').replace(/\s*"disableUpdate": true,/, ''), before.dotRunner[dir], dir);
      assert.match(readFileSync(join(dir, '.runner'), 'utf8'), /"disableUpdate": true/, dir);
      assert.ok(!existsSync(join(dir, '.factory-old')), dir);
      assert.ok(!existsSync(join(dir, '.runner.factory-old')), dir);
    }
    assert.deepEqual(r.runners.trim().split('\n').map((l) => l.split(' ').slice(1, 4).join(' ')).sort(), before.lines);
    assert.deepEqual(units(fake), before.units);
    assert.deepEqual(switchStates(fake), []);
    assert.match(r.out, /\d+,\d Go/);
    assert.match(r.out, /\b2\b/);
    // Per runner: drained, stopped, labels back, started (GitHub refuses a runner without any label, issue #1005); the
    // next one is stopped only once the previous one is back.
    const steps = runnerSteps(r.log, r.runners);
    for (const [name, s] of Object.entries(steps)) {
      assert.ok(s.drain >= 0 && s.drain < s.stop && s.stop < s.labels && s.labels < s.start, `${name}: ${JSON.stringify(s)}\n${r.log}`);
    }
    const order = ['devbox-prive-1', 'devbox-prive-cles'];
    for (let i = 1; i < order.length; i++) assert.ok(steps[order[i]].stop > steps[order[i - 1]].start, `${order[i]} after ${order[i - 1]}`);
  });

  test('a runner busy with a job is stopped only after two reads show it idle', async () => {
    const { fake } = await fourPrivate();
    mkdirSync(join(fake, 'busy-from'));
    writeFileSync(join(fake, 'busy-from', 'devbox-prive-1'), '1 3\n');
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.ok(readsBeforeStop(r.log, r.runners, 'devbox-prive-1') >= 5, r.log);
    assert.ok(onShared(fake, join(fake, 'runners', 'phoibe-prive-1')));
  });

  test('a runner that takes a job right after the first idle read is not stopped then', async () => {
    const { fake } = await fourPrivate();
    mkdirSync(join(fake, 'busy-from'));
    writeFileSync(join(fake, 'busy-from', 'devbox-prive-1'), '2 2\n');
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.ok(readsBeforeStop(r.log, r.runners, 'devbox-prive-1') >= 5, r.log);
  });

  test('a stopped runner is started again only once GitHub no longer lists it online', async () => {
    const { fake } = await fourPrivate();
    mkdirSync(join(fake, 'stays-online'));
    writeFileSync(join(fake, 'stays-online', 'devbox-prive-1'), '2\n');
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    const s = runnerSteps(r.log, r.runners)['devbox-prive-1'];
    assert.ok(logLines(r.log).slice(s.stop, s.start).filter(isListRead).length >= 3, r.log);
  });

  test('a stopped runner that GitHub still lists online after the wait is started again unchanged, and left for the next run', async () => {
    const { fake } = await fourPrivate();
    mkdirSync(join(fake, 'stays-online'));
    writeFileSync(join(fake, 'stays-online', 'devbox-prive-1'), '1000\n');
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    const bin = statSync(join(dir, 'bin', 'Runner.Listener')).ino;
    const r = await run(['phoibe/prive'], { fake, env: { DEV_SERVER_ONLINE_WAIT_SECONDS: '0' } });
    assert.equal(r.code, 0, r.out);
    assert.equal(statSync(join(dir, 'bin', 'Runner.Listener')).ino, bin);
    const s = runnerSteps(r.log, r.runners)['devbox-prive-1'];
    assert.ok(s.start > s.stop, r.log);
    assert.equal(lineOf(r.runners, 'devbox-prive-1').split(' ').slice(2, 4).join(' '), 'self-hosted,Linux,X64,factory-dev online');
    assert.match(r.out, /devbox-prive-1/);
    for (const other of runnerDirs(fake, 'phoibe-prive').slice(1)) assert.ok(onShared(fake, other), other);
    assert.deepEqual(switchStates(fake), []);
  });

  // Review of #748: the runner's account owns its folder, and can move or plant anything in it while root works there.
  test('while a runner is switched, its old software is out of its account\'s reach, never in its folder', async () => {
    const { fake } = await fourPrivate();
    writeFileSync(join(fake, 'on-start'), `ls -A "${join(fake, 'runners')}/phoibe-prive-1" >> "${join(fake, 'seen')}"\n`);
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    const seen = readFileSync(join(fake, 'seen'), 'utf8').split('\n');
    assert.ok(seen.includes('bin') && seen.includes('.runner'), seen.join(' '));
    assert.ok(!seen.some((e) => e.includes('factory-old') && e !== '.runner.factory-old'), seen.join(' '));
    assert.deepEqual(existsSync(join(fake, 'shared', '.switch')) ? readdirSync(join(fake, 'shared', '.switch')) : [], []);
  });

  test('a « .factory-old » planted by a job in a runner folder is never taken for a switch left half-way', async () => {
    const { fake } = await fourPrivate();
    const outside = mkdtempSync(join(tmpdir(), 'dev-server-outside-'));
    writeFileSync(join(outside, 'victim'), 'precious');
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    const planted = join(dir, '.factory-old');
    mkdirSync(join(planted, 'bin'), { recursive: true });
    writeFileSync(join(planted, 'bin', 'Runner.Listener'), 'evil');
    symlinkSync(join(outside, 'victim'), join(planted, 'victim'));
    writeFileSync(join(planted, '.added'), '../victim\nvictim\n');
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.equal(readFileSync(join(outside, 'victim'), 'utf8'), 'precious');
    assert.deepEqual(readdirSync(outside), ['victim']);
    assert.ok(onShared(fake, dir), 'switched normally');
    assert.equal(readFileSync(join(planted, 'bin', 'Runner.Listener'), 'utf8'), 'evil', 'the planted folder is left as it is');
    assert.doesNotMatch(r.out, /remis comme avant/);
    const s = runnerSteps(r.log, r.runners)['devbox-prive-1'];
    assert.ok(s.stop > s.drain, 'no stop before its drain');
  });

  test('a step of a switch that fails on the server names the runner, and the next run puts it back in order', async () => {
    const { fake } = await fourPrivate();
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    // A job leaves a folder where « .runner » was: its copy, as the account, fails.
    writeFileSync(join(fake, 'on-stop'), `if [ "$1" = devbox-prive-1 ]; then mv "${dir}/.runner" "${fake}/runner-kept"; mkdir "${dir}/.runner"; rm -f "${join(fake, 'on-stop')}"; fi\n`);
    const cut = await run(['phoibe/prive'], { fake });
    assert.notEqual(cut.code, 0, cut.out);
    assert.match(cut.out, /devbox-prive-1[^\n]*relance/);
    rmSync(join(dir, '.runner'), { recursive: true });
    renameSync(join(fake, 'runner-kept'), join(dir, '.runner'));
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    for (const d of runnerDirs(fake, 'phoibe-prive')) assert.ok(onShared(fake, d), d);
    assert.deepEqual(switchStates(fake), []);
  });

  test('a runner still busy when the wait is over is left as it is, with its labels, and named for the next run', async () => {
    const { fake } = await fourPrivate();
    mkdirSync(join(fake, 'busy'));
    writeFileSync(join(fake, 'busy', 'devbox-prive-1'), '-1\n');
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    const bin = statSync(join(dir, 'bin', 'Runner.Listener')).ino;
    const r = await run(['phoibe/prive'], { fake, env: { DEV_SERVER_IDLE_WAIT_SECONDS: '0' } });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /^systemctl stop .*devbox-prive-1\.service$/m);
    assert.equal(statSync(join(dir, 'bin', 'Runner.Listener')).ino, bin);
    assert.equal(lineOf(r.runners, 'devbox-prive-1').split(' ')[2], 'self-hosted,Linux,X64,factory-dev');
    assert.match(r.out, /devbox-prive-1/);
    for (const other of runnerDirs(fake, 'phoibe-prive').slice(1)) assert.ok(onShared(fake, other), other);
    assert.deepEqual(switchStates(fake), []);
  });

  // Scope check of #748: the code jobs ask only « self-hosted », which no drain can take away. A job GitHub does not
  // show yet (or no longer) is seen on the server itself.
  test('a runner GitHub lists idle while a job of its own still runs on the server is never stopped', async () => {
    const { fake } = await fourPrivate();
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    const bin = statSync(join(dir, 'bin', 'Runner.Listener')).ino;
    jobRunning(fake, dir);
    const r = await run(['phoibe/prive'], { fake, env: { DEV_SERVER_IDLE_WAIT_SECONDS: '0' } });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /^systemctl stop .*devbox-prive-1\.service$/m);
    assert.equal(statSync(join(dir, 'bin', 'Runner.Listener')).ino, bin);
    assert.equal(lineOf(r.runners, 'devbox-prive-1').split(' ')[2], 'self-hosted,Linux,X64,factory-dev');
    assert.match(r.out, /devbox-prive-1/);
    for (const other of runnerDirs(fake, 'phoibe-prive').slice(1)) assert.ok(onShared(fake, other), other);
    assert.deepEqual(switchStates(fake), []);
  });

  test('a job of another folder does not hold a runner back from its switch', async () => {
    const { fake } = await fourPrivate();
    // Another runner's folder whose name starts like runner 1's.
    jobRunning(fake, join(fake, 'runners', 'phoibe-prive-10'));
    const r = await run(['phoibe/prive'], { fake, env: { DEV_SERVER_IDLE_WAIT_SECONDS: '0' } });
    assert.equal(r.code, 0, r.out);
    for (const d of runnerDirs(fake, 'phoibe-prive')) assert.ok(onShared(fake, d), d);
  });

  test('a runner that does not come back online is put back exactly as it was, noted and named, and the command goes on', async () => {
    const { fake } = await fourPrivate();
    const dir = join(fake, 'key-runners', 'phoibe-prive-cles');
    const inodes = [statSync(join(dir, 'bin', 'Runner.Listener')).ino, statSync(join(dir, 'externals', 'node24', 'bin', 'node')).ino];
    const dotRunner = readFileSync(join(dir, '.runner'), 'utf8');
    writeFileSync(join(fake, 'never-online'), 'devbox-prive-cles\n');
    const r = await run(['phoibe/prive'], { fake, env: { DEV_SERVER_ONLINE_WAIT_SECONDS: '0' } });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Séparation vérifiée/);
    assert.match(readFileSync(join(fake, 'state', `kept-phoibe-prive-${lineOf(r.runners, 'devbox-prive-cles').split(' ')[0]}`), 'utf8'), /^phoibe\/prive devbox-prive-cles 2\.329\.0$/m);
    // Still offline: said last, with the link, and never counted as ready.
    assert.match(r.out.trimEnd().split('\n').at(-1), /devbox-prive-cles.*settings\/actions\/runners/);
    assert.doesNotMatch(r.out, /C'est prêt/);
    assert.match(r.out, /devbox-prive-cles/);
    assert.deepEqual([statSync(join(dir, 'bin', 'Runner.Listener')).ino, statSync(join(dir, 'externals', 'node24', 'bin', 'node')).ino], inodes);
    assert.equal(readFileSync(join(dir, '.runner'), 'utf8'), dotRunner);
    assert.ok(!existsSync(join(dir, '.factory-old')));
    assert.ok(!existsSync(join(dir, '.runner.factory-old')));
    assert.equal(lineOf(r.runners, 'devbox-prive-cles').split(' ')[2], 'factory-cles');
    const starts = [...r.log.matchAll(/^systemctl start actions\.runner\.phoibe-prive\.devbox-prive-cles\.service$/gm)];
    assert.ok(starts.length >= 2, r.log);
    assert.ok(onShared(fake, join(fake, 'runners', 'phoibe-prive-1')), 'runner 1 stays switched');
    assert.deepEqual(switchStates(fake), []);
  });

  // The note of a runner that could not move (issue #1005): root's, one per runner, for one version of the software.
  const keptNotes = (fake) => (existsSync(join(fake, 'state')) ? readdirSync(join(fake, 'state')).filter((f) => f.startsWith('kept-')) : []);
  // A server whose runner `name` GitHub refused with the shared software, then took back with its own.
  async function keptRunner(name) {
    const { fake } = await fourPrivate();
    // Refused at its first start only (on the shared software).
    writeFileSync(join(fake, 'never-online'), `${name}\n`);
    writeFileSync(join(fake, 'on-start'), `[ "$1" = ${name} ] || exit 0\nif [ -f "$FAKE/started" ]; then rm -f "$FAKE/never-online" "$FAKE/on-start"; else : > "$FAKE/started"; fi\n`);
    const r = await run(['phoibe/prive'], { fake, env: { DEV_SERVER_ONLINE_WAIT_SECONDS: '0' } });
    assert.equal(r.code, 0, r.out);
    assert.match(lineOf(r.runners, name), / online$/);
    assert.equal(keptNotes(fake).length, 1);
    return { fake, r };
  }

  test('a runner that could not move does not keep the next ones from moving, and is neither stopped nor drained at the next run', async () => {
    const { fake, r } = await keptRunner('devbox-prive-1');
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    assert.ok(!onShared(fake, dir));
    assert.ok(onShared(fake, join(fake, 'key-runners', 'phoibe-prive-cles')), r.out);
    assert.match(r.out, /C'est prêt/);
    const again = await run(['phoibe/prive'], { fake });
    assert.equal(again.code, 0, again.out);
    assert.doesNotMatch(again.log, /^systemctl stop /m);
    assert.doesNotMatch(again.log, /^gh api -X DELETE .*labels/m);
    assert.match(again.out, /devbox-prive-1 garde son propre logiciel/);
    assert.equal(keptNotes(fake).length, 1);
  });

  test('a runner that could not move is tried again when a new version of the software is out', async () => {
    const { fake } = await keptRunner('devbox-prive-cles');
    const r = await run(['phoibe/prive'], { fake, env: { FAKE_RUNNER_VERSION: '2.330.0' } });
    assert.equal(r.code, 0, r.out);
    assert.ok(onShared(fake, join(fake, 'key-runners', 'phoibe-prive-cles'), '2.330.0'));
    assert.deepEqual(keptNotes(fake), []);
  });

  test('a note that names another project or another runner never holds a runner back', async () => {
    const { fake } = await keptRunner('devbox-prive-1');
    writeFileSync(join(fake, 'state', keptNotes(fake)[0]), 'phoibe/autre devbox-prive-1 2.329.0\n');
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.ok(onShared(fake, join(fake, 'runners', 'phoibe-prive-1')));
  });

  test('a runner that could not move and is offline later is named at the end of that run too', async () => {
    const { fake } = await keptRunner('devbox-prive-cles');
    writeFileSync(join(fake, 'runners.txt'), readFileSync(join(fake, 'runners.txt'), 'utf8').replace(/^(\d+ devbox-prive-cles \S+) online/m, '$1 offline'));
    writeFileSync(join(fake, 'never-online'), 'devbox-prive-cles\n');
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /^systemctl stop /m);
    assert.match(r.out.trimEnd().split('\n').at(-1), /devbox-prive-cles.*settings\/actions\/runners/);
  });

  test('a runner that could not even be started again once put back gets no note: the next run starts it', async () => {
    const { fake } = await fourPrivate();
    writeFileSync(join(fake, 'never-online'), 'devbox-prive-cles\n');
    // Its first start is refused by GitHub; the second one, once put back, fails on the server.
    writeFileSync(join(fake, 'on-start'), '[ "$1" = devbox-prive-cles ] || exit 0\nrm -f "$FAKE/on-start"; echo "^systemctl start .*devbox-prive-cles" > "$FAKE/fail-once"\n');
    const r = await run(['phoibe/prive'], { fake, env: { DEV_SERVER_ONLINE_WAIT_SECONDS: '0' } });
    assert.equal(r.code, 0, r.out);
    assert.ok(!existsSync(join(fake, 'fail-once')), 'the start did fail');
    assert.deepEqual(keptNotes(fake), []);
    rmSync(join(fake, 'never-online'));
    const again = await run(['phoibe/prive'], { fake });
    assert.equal(again.code, 0, again.out);
    assert.match(lineOf(again.runners, 'devbox-prive-cles'), / factory-cles online$/);
  });

  test('the note of a runner goes with it, and never touches the one of another project\'s runner of the same number', async () => {
    const r = await sourced(`
      STATE_DIR="$FAKE/state"; mkdir -p "$STATE_DIR" "$FAKE/x"
      latest_version() { echo 2.329.0; }; remove_unit() { :; }; gh() { :; }; root() { "$@"; }
      note() { printf '%s %s 2.329.0\n' "$REPO" "$1" > "$(kept_note 7)"; }
      REPO=phoibe/autre; note a; REPO=phoibe/prive; note b
      is_kept 7 b && echo kept
      remove_runner 7 b "$FAKE/x"
      is_kept 7 b || echo gone
      REPO=phoibe/autre; is_kept 7 a && echo other-kept`);
    assert.match(r.out, /kept\n[^]*gone\nother-kept/, r.out);
  });

  test('a runner that runs a job when the wait for it is over did connect: it is never stopped, and stays on the shared copy', async () => {
    const { fake } = await fourPrivate();
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    // GitHub's list never shows it online, but the job it was given runs here as soon as it starts.
    writeFileSync(join(fake, 'never-online'), 'devbox-prive-1\n');
    writeFileSync(join(fake, 'on-start'), `[ "$1" = devbox-prive-1 ] || exit 0\nmkdir -p "$FAKE/proc/4242"; echo Runner.Worker > "$FAKE/proc/4242/comm"; ln -sfn "${dir}/bin/Runner.Worker" "$FAKE/proc/4242/exe"\n`);
    const r = await run(['phoibe/prive'], { fake, env: { DEV_SERVER_ONLINE_WAIT_SECONDS: '0' } });
    assert.equal(r.code, 0, r.out);
    assert.equal(r.log.match(/^systemctl stop .*devbox-prive-1\.service$/gm).length, 1);
    assert.ok(onShared(fake, dir));
    assert.deepEqual(keptNotes(fake), []);
  });

  test('with --tous, a runner left offline is named in the part of its project', async () => {
    const { fake } = await fourPrivate();
    writeFileSync(join(fake, 'never-online'), 'devbox-prive-cles\n');
    const r = await run(['--tous'], { fake, env: { DEV_SERVER_ONLINE_WAIT_SECONDS: '0' } });
    assert.match(r.out, /toujours pas en ligne : devbox-prive-cles\b.*settings\/actions\/runners/);
  });

  for (const cut of ['labels$', '^systemctl stop', '^systemctl start actions', '-X PUT .*labels']) {
    test(`a command cut at « ${cut} » leaves no runner half-way: the next run finishes the job`, async () => {
      const { fake, before } = await fourPrivate();
      writeFileSync(join(fake, 'fail-once'), `${cut}\n`);
      const cutRun = await run(['phoibe/prive'], { fake, env: { DEV_SERVER_ONLINE_WAIT_SECONDS: '0' } });
      // A start or a label that fails once is made up for on the spot, or left for the next run: neither stops the command.
      if (/start|PUT/.test(cut)) assert.equal(cutRun.code, 0, cutRun.out);
      else assert.notEqual(cutRun.code, 0, cutRun.out);
      assert.ok(!existsSync(join(fake, 'fail-once')), 'the cut did happen');
      if (/start|PUT/.test(cut)) for (const l of cutRun.runners.trim().split('\n')) assert.match(l, / online$/, cutRun.runners);
      const r = await run(['phoibe/prive'], { fake });
      assert.equal(r.code, 0, r.out);
      for (const dir of runnerDirs(fake, 'phoibe-prive')) {
        assert.ok(onShared(fake, dir), dir);
        assert.ok(!existsSync(join(dir, '.factory-old')), dir);
        assert.ok(!existsSync(join(dir, '.runner.factory-old')), dir);
      }
      assert.deepEqual(r.runners.trim().split('\n').map((l) => l.split(' ').slice(1, 4).join(' ')).sort(), before.lines);
      assert.deepEqual(switchStates(fake), []);
    });
  }

  // Issue #923: bash's printf writes a list line by line; an awk that stopped reading at the runner it looked for made
  // the rest of the writes fail (SIGPIPE), which « pipefail » turned into an error that stopped the whole command, at
  // random on a loaded machine. A list longer than a pipe holds (64 KB) makes it happen every time, with an awk that
  // stops reading at « exit » as gawk does (mawk reads its input to the end, unless « -W interactive »).
  test('reading one runner of a long runner list never stops the command, whichever line it is on', async () => {
    const r = await sourced(`
      mkdir -p "$FAKE/awk-bin"
      if command -v gawk >/dev/null; then printf '#!/bin/sh\\nexec gawk "$@"\\n' > "$FAKE/awk-bin/awk"
      elif command -v mawk >/dev/null; then printf '#!/bin/sh\\nexec mawk -W interactive "$@"\\n' > "$FAKE/awk-bin/awk"
      else printf '#!/bin/sh\\nexec /usr/bin/awk "$@"\\n' > "$FAKE/awk-bin/awk"; fi
      chmod +x "$FAKE/awk-bin/awk"
      PATH="$FAKE/awk-bin:$PATH"
      REPO=phoibe/prive
      { echo "11 devbox-prive-1 self-hosted,Linux,X64,factory-dev online"
        for i in $(seq 1 1500); do echo "$((i + 100)) other-runner-with-a-long-name-$i self-hosted,Linux,X64,some-label offline"; done
      } > "$FAKE/runners.txt"
      RUNNER_LIST=$(list_runners)
      now=$(runner_now devbox-prive-1)
      line=$(github_line devbox-prive-1)
      echo "now=$now"
      echo "line=$line"`);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^now=online false$/m);
    assert.match(r.out, /^line=11 devbox-prive-1 self-hosted,Linux,X64,factory-dev online false$/m);
  });

  test('a command cut while it deletes the old software of a switched runner leaves it switched, never half-way', async () => {
    const { fake } = await fourPrivate();
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    // The first « rm -rf » of a runner's old software that is over (it holds « .done ») deletes « .done » and « bin »
    // first, then the run is cut (Ctrl-C, lost connection) while it deletes the rest.
    mkdirSync(join(fake, 'wrap'));
    writeFileSync(join(fake, 'wrap', 'rm'), `#!/usr/bin/env bash
if [ "\${1:-}" = -rf ] && [ $# = 2 ] && [[ "$2" == "$DEV_SERVER_SHARED/.switch/"* ]] && [ -e "$2/.done" ] && [ ! -e "$FAKE/cut-done" ]; then
  touch "$FAKE/cut-done"
  PATH=/usr/bin:/bin rm -rf "$2/.done" "$2/bin"
  kill -INT $PPID 2>/dev/null
  exit 130
fi
PATH=/usr/bin:/bin exec rm "$@"
`, { mode: 0o755 });
    const cutRun = await run(['phoibe/prive'], { fake, env: { PATH: `${join(fake, 'wrap')}:${STUBS}:/usr/bin:/bin` } });
    assert.notEqual(cutRun.code, 0, cutRun.out);
    assert.ok(existsSync(join(fake, 'cut-done')), 'the cut did happen');
    const shared = (p) => statSync(join(dir, p)).ino === statSync(join(fake, 'shared', '2.329.0', p)).ino;
    for (const again of [1, 2]) {
      const r = await run(['phoibe/prive'], { fake });
      assert.equal(r.code, 0, r.out);
      assert.ok(shared('bin/Runner.Listener'), `run ${again}: bin\n${r.out}`);
      assert.ok(shared('externals/node24/bin/node'), `run ${again}: externals\n${r.out}`);
      assert.match(readFileSync(join(dir, '.runner'), 'utf8'), /"disableUpdate": true/, `run ${again}`);
      assert.doesNotMatch(r.out, /remis comme avant/, `run ${again}`);
      assert.ok(!existsSync(join(dir, '.runner.factory-old')));
      assert.deepEqual(switchStates(fake), []);
      assert.deepEqual(readdirSync(join(fake, 'shared', '.switch')), [], `run ${again}: old software left`);
    }
  });

  test('resuming a cut switch never stops or starts a service that a job named in the runner folder', async () => {
    const { fake } = await fourPrivate();
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    const id = lineOf(readFileSync(join(fake, 'runners.txt'), 'utf8'), 'devbox-prive-1').split(' ')[0];
    // A switch of runner 1 was cut while its software was moving, and its own service is gone: a job of its account
    // names the service of another account's runner in « .service », where svc.sh leaves the runner's own.
    rmSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service'));
    const keyUnit = 'actions.runner.phoibe-autre.autre-cles.service';
    writeFileSync(join(fake, 'systemd', keyUnit), `[Service]\nExecStart=${fake}/key-runners/phoibe-autre-cles/runsvc.sh\nUser=factory-cles\nWorkingDirectory=${fake}/key-runners/phoibe-autre-cles\n`);
    writeFileSync(join(dir, '.service'), `${keyUnit}\n`);
    mkdirSync(join(fake, 'state'), { recursive: true });
    writeFileSync(join(fake, 'state', `switch-${id}`), 'phoibe/prive devbox-prive-1\nfactory-dev\n');
    mkdirSync(join(fake, 'shared', '.switch', id), { recursive: true });
    writeFileSync(join(fake, 'shared', '.switch', id, '.added'), '');
    const r = await run(['phoibe/prive'], { fake });
    assert.doesNotMatch(r.log, new RegExp(`^systemctl (stop|start|restart) ${escape(keyUnit)}$`, 'm'), r.log);
  });

  test('a link planted in place of the software of a runner is moved as a link: what it points to is never touched', async () => {
    const { fake } = await fourPrivate();
    const outside = mkdtempSync(join(tmpdir(), 'dev-server-outside-'));
    writeFileSync(join(outside, 'file'), 'mine');
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    rmSync(join(dir, 'externals'), { recursive: true });
    symlinkSync(outside, join(dir, 'externals'));
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.ok(onShared(fake, dir));
    assert.deepEqual(readdirSync(outside), ['file']);
    assert.equal(readFileSync(join(outside, 'file'), 'utf8'), 'mine');
  });

  test('a link planted in place of the software of a runner is put back as it was when the runner does not come back', async () => {
    const { fake } = await fourPrivate();
    const outside = mkdtempSync(join(tmpdir(), 'dev-server-outside-'));
    writeFileSync(join(outside, 'file'), 'mine');
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    rmSync(join(dir, 'externals'), { recursive: true });
    symlinkSync(outside, join(dir, 'externals'));
    writeFileSync(join(fake, 'never-online'), 'devbox-prive-1\n');
    const r = await run(['phoibe/prive'], { fake, env: { DEV_SERVER_ONLINE_WAIT_SECONDS: '0' } });
    assert.equal(r.code, 0, r.out);
    assert.ok(lstatSync(join(dir, 'externals')).isSymbolicLink());
    assert.equal(readlinkSync(join(dir, 'externals')), outside);
    assert.deepEqual(readdirSync(outside), ['file']);
  });

  // Security pass of #748: a move between two disks is a copy, and a copy run by root follows a folder that a job
  // swaps for a link while it runs (the fake mv logs it as « mv-copied »).
  test('a runner folder swapped for a link to another disk during its switch: root moves nothing there, never copies, and names the runner', async () => {
    for (const [hook, env] of [['on-stop', {}], ['on-start', { DEV_SERVER_ONLINE_WAIT_SECONDS: '0' }]]) {
      const { fake } = await fourPrivate();
      const dir = join(fake, 'runners', 'phoibe-prive-1');
      const away = join(fake, 'disk2', 'x');
      const snapshot = join(fake, 'swapped-tree');
      // A job of the runner's account, when the runner stops (before its software is moved aside) or starts (before
      // it is put back): its folder goes to another disk, a link takes its place.
      writeFileSync(join(fake, hook), [
        'if [ "$1" = devbox-prive-1 ]; then',
        `  rm -f "${join(fake, hook)}"; mkdir -p "${join(fake, 'disk2')}"; mv "${dir}" "${away}"; ln -s "${away}" "${dir}"`,
        `  printf '%s\\n' "${join(fake, 'disk2')}" > "${join(fake, 'other-disk')}"`,
        `  (cd "${away}" && find . -printf '%p %i %s %y\\n' | sort) > "${snapshot}"`,
        'fi',
        '',
      ].join('\n'));
      if (hook === 'on-start') writeFileSync(join(fake, 'never-online'), 'devbox-prive-1\n');
      const r = await run(['phoibe/prive'], { fake, env });
      assert.ok(existsSync(snapshot), `${hook}: the swap did happen`);
      assert.notEqual(r.code, 0, `${hook}: ${r.out}`);
      assert.match(r.out, /devbox-prive-1[^\n]*relance/, hook);
      assert.doesNotMatch(r.log, /^mv-copied /m, hook);
      // Nothing half-moved: before its software was moved aside, no old copy; after, the old copy whole, root's.
      const old = join(fake, 'shared', '.switch', lineOf(r.runners, 'devbox-prive-1').split(' ')[0]);
      assert.equal(existsSync(join(old, 'bin', 'Runner.Listener')), hook === 'on-start', hook);
      const now = execFileSync('bash', ['-c', `cd "${away}" && find . -printf '%p %i %s %y\\n' | sort`], { encoding: 'utf8' });
      assert.equal(now, readFileSync(snapshot, 'utf8'), `${hook}: nothing written in the folder on the other disk`);
    }
  });

  test('runners already on the shared copy are neither stopped nor drained', async () => {
    const { fake } = await fourPrivate();
    const second = await run(['phoibe/prive'], { fake });
    assert.equal(second.code, 0, second.out);
    const third = await run(['phoibe/prive'], { fake });
    assert.equal(third.code, 0, third.out);
    assert.doesNotMatch(third.log, /^systemctl stop /m);
    assert.doesNotMatch(third.log, /\/labels/);
  });

  test('a new version of the runner software: the project\'s runners move to it, the old version goes', async () => {
    const first = await run(['phoibe/prive']);
    assert.equal(first.code, 0, first.out);
    const lines = first.runners.trim().split('\n').map((l) => l.split(' ').slice(1, 4).join(' ')).sort();
    const r = await run(['phoibe/prive'], { fake: first.fake, env: { FAKE_RUNNER_VERSION: '2.330.0' } });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(versions(r.fake), ['2.330.0']);
    for (const dir of runnerDirs(r.fake, 'phoibe-prive')) assert.ok(onShared(r.fake, dir, '2.330.0'), dir);
    assert.deepEqual(r.runners.trim().split('\n').map((l) => l.split(' ').slice(1, 4).join(' ')).sort(), lines);
    assert.match(r.out, /\b2\b/);
    assert.match(r.out, /0,0 Go/);
  });

  test('moving the runners to a shared copy that is not there yet needs its room, refused before any runner is touched', async () => {
    const { fake } = await fourPrivate();
    rmSync(join(fake, 'shared', '2.329.0'), { recursive: true });
    const dirs = runnerDirs(fake, 'phoibe-prive');
    const trees = dirs.map(tree);
    const total = 72 * GB;
    const r = await run(['phoibe/prive'], { fake: disk(total, 700 * 1024 + Math.ceil((total * 5) / 100) - 1024, fake) });
    assert.notEqual(r.code, 0, r.out);
    assert.equal(sizes(r.out).length, 3, r.out);
    assert.doesNotMatch(r.log, /\/labels|^systemctl stop /m);
    assert.deepEqual(dirs.map(tree), trees);
  });

  test('the switch state of another project is never touched', async () => {
    const { fake } = await fourPrivate();
    mkdirSync(join(fake, 'state'), { recursive: true });
    writeFileSync(join(fake, 'state', 'switch-999'), 'phoibe/autre devbox-autre-1\nfactory-dev\n');
    const old = join(fake, 'runners', 'phoibe-autre-1', '.factory-old');
    mkdirSync(join(old, 'bin'), { recursive: true });
    writeFileSync(join(fake, 'runners', 'phoibe-autre-1', '.runner'), '{\n  "agentName": "devbox-autre-1",\n  "gitHubUrl": "https://github.com/phoibe/autre"\n}\n');
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.ok(existsSync(join(fake, 'state', 'switch-999')));
    assert.ok(existsSync(join(old, 'bin')));
  });

  test('a second run on the same server while one is running stops at once, touching nothing', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    mkdirSync(join(fake, 'state'));
    const holder = spawn('flock', ['-n', join(fake, 'state', 'run.lock'), 'bash', '-c', 'echo held; read -r _'], { stdio: ['pipe', 'pipe', 'inherit'] });
    await new Promise((held) => holder.stdout.once('data', held));
    try {
      const r = await run(['phoibe/prive'], { fake });
      assert.notEqual(r.code, 0, r.out);
      assert.match(r.out, /en cours/);
      assert.doesNotMatch(r.log, /config\.sh|useradd|systemctl|\/labels/);
    } finally {
      holder.stdin.end();
    }
    const after = await run(['phoibe/prive'], { fake });
    assert.equal(after.code, 0, after.out);
  });

  test('one runner to move is announced in the singular', async () => {
    const first = await run(['phoibe/prive']);
    assert.equal(first.code, 0, first.out);
    privateCopy(first.fake, runnerDirs(first.fake, 'phoibe-prive')[0]);
    const r = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /\b1 runner passe à la copie partagée/, r.out);
    assert.doesNotMatch(r.out, /\b1 runners\b/, r.out);
  });

  // Issue #748, task 3: runners installed by hand move to the shared copy only after the owner's « oui ».
  const handRunners = '91 main-dev-prive self-hosted,main-dev online\n';
  const handDir = (fake) => join(fake, 'elsewhere', 'gh-runner', 'appli');
  const handUnit = 'actions.runner.phoibe-prive.main-dev-prive.service';
  // A hand-installed runner of the project (its own service, its own account) and a firewall nothing may write.
  function handBeside() {
    const { fake, env } = isolatedRunner('main-dev-prive', 'phoibe/prive');
    writeFileSync(join(fake, 'firewall'), '-A OUTPUT -m owner --uid-owner gh-runner -d 10.0.0.0/8 -j REJECT\n');
    return { fake, env };
  }
  // Every entry under dir with its inode, and the content of each file.
  const snapshot = (dir) => tree(dir).map((line) => {
    const p = join(dir, line.slice(0, line.lastIndexOf(' ')));
    return lstatSync(p).isFile() ? `${line} ${readFileSync(p, 'utf8')}` : line;
  });
  // What must never change for a hand-installed runner: its service and the firewall (and, unless switched, its folder).
  const handState = (fake) => ({ unit: readFileSync(join(fake, 'systemd', handUnit), 'utf8'), firewall: readFileSync(join(fake, 'firewall'), 'utf8') });
  const asked = (out) => /« oui »/.test(out);
  // No firewall command ever runs (fake iptables, nft, ufw and firewall-cmd on PATH log every call).
  const noFirewall = (log, what = '') => assert.doesNotMatch(log, /^(iptables|nft|ufw|firewall-cmd)\b/m, `${what}\n${log}`);

  test('only « oui » is a yes, whatever its case and the spaces around it; anything else, or no answer, is a no that stops nothing', async () => {
    const r = await sourced(`for a in oui Oui "  OUI " o yes non ""; do if printf '%s\\n' "$a" | ask_yes Q 2>/dev/null; then echo "Y[$a]"; else echo "N[$a]"; fi; done; if ask_yes Q </dev/null 2>/dev/null; then echo Y-eof; else echo N-eof; fi; echo end`);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.out.trim().split('\n'), ['Y[oui]', 'Y[Oui]', 'Y[  OUI ]', 'N[o]', 'N[yes]', 'N[non]', 'N[]', 'N-eof', 'end']);
  });

  test('without « oui », a hand-installed runner is shown with the room it would free and left exactly as it is', async () => {
    const { fake, env } = handBeside();
    const dir = handDir(fake);
    const before = snapshot(dir);
    const state = handState(fake);
    let first = true;
    for (const answers of [[], ['non'], [''], ['o']]) {
      const r = await run(['phoibe/prive'], { fake, env, answers, ...(first ? { runners: handRunners } : {}) });
      first = false;
      assert.equal(r.code, 0, `${JSON.stringify(answers)}\n${r.out}`);
      assert.match(r.out, /main-dev-prive[^\n]*\d+,\d Go/, r.out);
      assert.ok(asked(r.out), r.out);
      assert.match(r.out, /C'est prêt/);
      assert.deepEqual(snapshot(dir), before, JSON.stringify(answers));
      assert.deepEqual(handState(fake), state);
      noFirewall(r.log, JSON.stringify(answers));
      assert.doesNotMatch(r.log, /^gh api -X (DELETE|PUT) repos\/phoibe\/prive\/actions\/runners\/91\/labels/m);
      assert.doesNotMatch(r.log, /^systemctl (stop|start|disable)\b.*main-dev-prive/m);
      assert.match(lineOf(r.runners, 'main-dev-prive'), / online$/);
    }
  });

  for (const yes of ['oui', ' OUI ']) {
    test(`with « ${yes} », a hand-installed runner moves to the shared copy after the factory runners, its service and the firewall untouched`, async () => {
      const { fake, env } = handBeside();
      const settle = await run(['phoibe/prive'], { fake, env, runners: handRunners });
      assert.equal(settle.code, 0, settle.out);
      const factory = runnerDirs(fake, 'phoibe-prive').filter((d) => existsSync(d));
      assert.ok(factory.length >= 1, settle.out);
      for (const d of factory) privateCopy(fake, d);
      const dir = handDir(fake);
      const dotRunner = readFileSync(join(dir, '.runner'), 'utf8');
      const labels = lineOf(settle.runners, 'main-dev-prive').split(' ')[2];
      const state = handState(fake);
      const r = await run(['phoibe/prive'], { fake, env, answers: [yes] });
      assert.equal(r.code, 0, r.out);
      assert.ok(asked(r.out), r.out);
      assert.ok(onShared(fake, dir), r.out);
      assert.equal(statSync(join(dir, 'externals', 'node24', 'bin', 'node')).ino, statSync(join(fake, 'shared', '2.329.0', 'externals', 'node24', 'bin', 'node')).ino);
      assert.equal(lineOf(r.runners, 'main-dev-prive').split(' ').slice(2, 4).join(' '), `${labels} online`);
      assert.deepEqual(handState(fake), state);
      noFirewall(r.log);
      assert.equal(readFileSync(join(dir, '.runner'), 'utf8').replace(/\s*"disableUpdate": true,/, ''), dotRunner);
      assert.match(readFileSync(join(dir, '.runner'), 'utf8'), /"disableUpdate": true/);
      assert.equal(readFileSync(join(dir, '_work', 'keep'), 'utf8'), 'job');
      assert.ok(!existsSync(join(dir, '.runner.factory-old')));
      assert.deepEqual(switchStates(fake), []);
      for (const d of factory) assert.ok(onShared(fake, d), d);
      // Its own service is only stopped and started (start_on_boot's « enable --now » of an existing service, which
      // never writes it, comes before any switch).
      const lines = logLines(r.log);
      const named = lines.filter((l) => /^systemctl /.test(l) && l.includes(handUnit));
      const stop = lines.indexOf(`systemctl stop ${handUnit}`);
      assert.deepEqual(named.filter((l) => l !== `systemctl enable --now ${handUnit}`), [`systemctl stop ${handUnit}`, `systemctl start ${handUnit}`]);
      assert.ok(lines.slice(stop).every((l) => !/^systemctl (enable|disable|daemon-reload)/.test(l)), r.log);
      // The factory runners first: each is back with its labels before the hand-installed one is stopped.
      const steps = runnerSteps(r.log, r.runners);
      for (const [name, s] of Object.entries(steps)) {
        if (name === 'main-dev-prive') continue;
        assert.ok(s.labels >= 0 && s.labels < stop, `${name}: ${JSON.stringify(s)} / ${stop}\n${r.log}`);
      }
      // Nothing left to move: the next run asks nothing, stops nothing.
      const again = await run(['phoibe/prive'], { fake, env });
      assert.equal(again.code, 0, again.out);
      assert.ok(!asked(again.out), again.out);
      assert.doesNotMatch(again.log, /^systemctl stop /m);
    });
  }

  test('a hand-installed runner of the administrator, running as administrator, under an account with too many rights or on another disk is named with its reason and never moved', async () => {
    const cases = {
      owner: (fake) => writeFileSync(join(handDir(fake), '.owner'), 'root\n'),
      unit: (fake) => writeFileSync(join(fake, 'systemd', handUnit), readFileSync(join(fake, 'systemd', handUnit), 'utf8').replace(/^User=.*\n/m, '')),
      account: null,
      disk: (fake) => writeFileSync(join(fake, 'other-disk'), join(fake, 'elsewhere')),
    };
    const reasons = new Set();
    for (const [what, change] of Object.entries(cases)) {
      const { fake, env } = what === 'account' ? isolatedRunner('main-dev-prive', 'phoibe/prive', { groups: 'gh-runner sudo' }) : handBeside();
      if (!existsSync(join(fake, 'firewall'))) writeFileSync(join(fake, 'firewall'), 'rules\n');
      change?.(fake);
      const dir = handDir(fake);
      const before = snapshot(dir);
      const state = handState(fake);
      // A hand runner of the administrator is not the code account's: the new runners go to the dedicated account,
      // which owns the folder of the runners.
      const runEnv = what === 'owner' ? { ...env, FAKE_RUNNER_USER: 'factory-runner' } : env;
      const r = await run(['phoibe/prive'], { fake, env: runEnv, runners: handRunners, answers: ['oui'] });
      assert.equal(r.code, 0, `${what}\n${r.out}`);
      const line = r.out.split('\n').filter((l) => l.includes('main-dev-prive')).at(-1);
      assert.ok(line, `${what}\n${r.out}`);
      reasons.add(line.replace(/^\s*\S+\s*/, ''));
      assert.ok(!asked(r.out), `${what}\n${r.out}`);
      assert.deepEqual(snapshot(dir), before, what);
      assert.deepEqual(handState(fake), state, what);
      noFirewall(r.log, what);
      assert.doesNotMatch(r.log, /^gh api -X (DELETE|PUT) repos\/phoibe\/prive\/actions\/runners\/91\/labels/m, what);
      assert.doesNotMatch(r.log, /^systemctl (stop|start)\b.*main-dev-prive/m, what);
    }
    assert.equal(reasons.size, 4, [...reasons].join('\n'));
  });

  test('another project\'s hand-installed runner is never touched, even with « oui »', async () => {
    const { fake, env } = isolatedRunner('main-dev-autre', 'phoibe/autre');
    const unit = 'actions.runner.phoibe-autre.main-dev-autre.service';
    const unitText = readFileSync(join(fake, 'systemd', unit), 'utf8');
    const dir = handDir(fake);
    const before = snapshot(dir);
    // Even a runner of the same name listed for this project is not this folder's (its « .runner » names the other).
    const r = await run(['phoibe/prive'], { fake, env, runners: '92 main-dev-autre self-hosted online\n', answers: ['oui'] });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(snapshot(dir), before);
    assert.equal(readFileSync(join(fake, 'systemd', unit), 'utf8'), unitText);
    for (const l of logLines(r.log)) {
      if (/main-dev-autre|\/92\//.test(l) || l.includes(dir)) assert.doesNotMatch(l, /\bstop\b|\/labels|\brm\b/, l);
    }
  });
});

// Issue #961: the server's own version (the first that knows Ubuntu 26.04 is newer than the factory's) is never the older one.
test('the browser libraries installed on the server are never older than the Playwright version of the factory', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const server = /^PLAYWRIGHT_VERSION=(\d+\.\d+\.\d+)$/m.exec(readFileSync(SCRIPT, 'utf8'))?.[1];
  assert.ok(server, 'one exact version');
  assert.ok(server.localeCompare(pkg.devDependencies.playwright, 'en', { numeric: true }) >= 0, server);
});

test('the French guide gives the command and says what to expect, without technical words', () => {
  const guide = readFileSync('docs/serveur-de-dev.md', 'utf8');
  assert.match(guide, /bash <\(curl -fsSL https:\/\/raw\.githubusercontent\.com\/phoibe\/factory\/stable\/scripts\/dev-server\.sh\) mon-appli/);
  assert.match(guide, /settings\/actions\/runners/);
  assert.match(guide, /Idle/);
  assert.match(guide, /projet public/i);
  assert.match(guide, /Tailscale/);
  assert.doesNotMatch(guide, /systemd|apt-get|svc\.sh|config\.sh/);
  for (const words of [/place libre/, /presque plein/, /15 %/, /5 %/, /10 %/, /place libre inconnue/]) assert.match(guide, words);
  // Technical words only in « Pour la technique ».
  const owner = guide.split('## Pour la technique')[0];
  assert.doesNotMatch(owner, /timer|df |\bvariable\b/i);
  assert.match(readFileSync('outils/LISEZMOI.txt', 'utf8'), /serveur-de-dev/);
});

test('the French guide tells there is one shared copy of the runner software, updated by relaunching the command', () => {
  const guide = readFileSync('docs/serveur-de-dev.md', 'utf8');
  const [owner, tech = ''] = guide.split('## Pour la technique');
  for (const words of [/copie partagée/, /« oui »/, /une seule copie/i, /relancez la commande/]) assert.match(owner, words);
  assert.doesNotMatch(owner, /lien dur|hard link|inode|disableupdate|systemd/i);
  for (const words of [/factory-runner-software/, /cp -al/, /--disableupdate/, /\.factory-old/, /switch-/, /\.switch\//]) assert.match(tech, words);
});

test('the French guide tells the machine is reserved for one pass at a time, and how to see who holds it', () => {
  const guide = readFileSync('docs/serveur-de-dev.md', 'utf8');
  const [owner, tech = ''] = guide.split('## Pour la technique');
  const at = owner.indexOf('## Un passage de contrôles à la fois');
  assert.ok(at > 0 && at < owner.indexOf('## Questions fréquentes'), 'the section comes before « Questions fréquentes »');
  const turn = owner.slice(at, owner.indexOf('## Questions fréquentes')).replace(/\s+/g, ' ');
  assert.match(turn, /Réserver le serveur de dev pendant les contrôles/);
  assert.doesNotMatch(turn, /Nuit des suites de branche|passent d'abord/);
  assert.match(turn, /ordre d'arrivée/);
  assert.match(turn, /En attente de la machine/);
  assert.match(turn, /suite de branche/);
  assert.doesNotMatch(owner, /verrou|\block\b|sémaphore|file d'attente|timeout/i);
  assert.match(tech, /\/run\/lock\/factory-machine\.lock/);
  assert.match(tech, /factory-machine\.lock\.d/);
  assert.match(tech, /node \.factory\/scripts\/machine-turn\.mjs status/);
  assert.match(tech, /FACTORY_MACHINE_RESERVED=1/);
  assert.match(tech, /Machine turn/);
  assert.match(tech, /machine-turn\.mjs reserve --kind branch/);
  assert.match(tech, /machine-turn\.mjs release/);
});

test('the French guide explains the cleanup in plain words', () => {
  const guide = readFileSync('docs/serveur-de-dev.md', 'utf8');
  const [owner, tech = ''] = guide.split('## Pour la technique');
  for (const words of [/ménage automatique/i, /passage à blanc/, /« oui »/, /chaque nuit/, /15 %/, /--sans-menage/, /7 jours/, /30 jours/]) assert.match(owner, words);
  // The night pass runs only between 2 h and 6 h; a night missed waits for the next one, never a daytime catch-up.
  assert.match(owner, /chaque nuit[^.]*2 h[^.]*6 h/s);
  assert.match(owner, /nuit suivante/);
  assert.doesNotMatch(owner, /plus tard dans la journée/);
  // The new section names no project of the owner.
  const at = owner.indexOf('## Le ménage automatique');
  assert.ok(at > 0);
  const section = owner.slice(at, owner.indexOf('\n## ', at + 1));
  assert.doesNotMatch(section, /phoibe\/(?!factory\/)/i);
  assert.ok(!namesFollowed(section));
  assert.doesNotMatch(owner, /systemd|atime|jsonl|timer/i);
  for (const words of [/factory-dev-cleanup/, /server-cleanup\.mjs/, /cleanup-approved/, /trace\.jsonl/, /sudo cat/]) assert.match(tech, words);
});

describe('cleanup (#749)', { concurrency: true }, () => {
  const MODULE = resolve('scripts/server-cleanup.mjs');
  const CLEANUP = { FAKE_CLEANUP_SRC: MODULE };
  const MB = 1024 * 1024;
  const QUESTION = 'Activer le ménage automatique ?';
  const asked = (out) => out.split(QUESTION).length - 1;
  const approvedOf = (fake) => (existsSync(join(fake, 'lib', 'cleanup-approved')) ? readFileSync(join(fake, 'lib', 'cleanup-approved'), 'utf8').trim() : null);
  const timersOn = (log) => ['code', 'keys'].every((a) => new RegExp(`^sudo systemctl enable --now factory-dev-cleanup-${a}\\.timer$`, 'm').test(log));
  const place = (id, label, bytes, since = 1) => ({ id, label, since, count: bytes ? 2 : 0, bytes, items: bytes ? ['a', 'b'] : [] });
  // An installed server, with what the module's commands answer (the fake node prints them) and a canary folder of a
  // place of the list, that the command itself must never remove.
  async function server({ version, extra = [] } = {}) {
    const { fake } = await run(['phoibe/prive']);
    const out = join(fake, 'cleanup-out');
    mkdirSync(out, { recursive: true });
    const code = [place('temp', 'Fichiers temporaires des runners', 300 * MB), place('tools', 'Outils téléchargés par les runners et plus utilisés', 2048 * MB), place('gone', 'Dossiers de travail de projets retirés du serveur', 0), ...extra];
    const keys = [place('grype', 'Anciennes bases de vulnérabilités', 100 * MB)];
    const total = (l) => l.reduce((n, p) => n + p.bytes, 0);
    writeFileSync(join(out, 'dry-run-cleanup-code.json'), JSON.stringify({ locations: code, total: total(code), skipped: [] }));
    writeFileSync(join(out, 'dry-run-cleanup-keys.json'), JSON.stringify({ locations: keys, total: total(keys), skipped: [] }));
    writeFileSync(join(out, 'measure-owner'), JSON.stringify({ bytes: 1536 * MB, count: 3 }));
    if (version) writeFileSync(join(out, 'version'), `${version}\n`);
    const canary = join(fake, 'runners', 'phoibe-prive-1', '_work', '_tool', 'old');
    mkdirSync(join(canary, '1.0'), { recursive: true });
    writeFileSync(join(canary, '1.0', 'tool'), 'old tool');
    return { fake, canary };
  }
  const again = (fake, answers = [], env = {}) => runScript(['phoibe/prive'], { fake, answers, env: { ...CLEANUP, ...env } });

  test('the pinned hash matches the module', () => {
    const sha = createHash('sha256').update(readFileSync(MODULE)).digest('hex');
    assert.equal(readFileSync(SCRIPT, 'utf8').match(/^CLEANUP_SHA256=([0-9a-f]{64})$/m)?.[1], sha);
  });

  test('the first run shows the dry run by place with sizes and the owner\'s duplicates, and without « oui » removes nothing and leaves the cleanup off', async () => {
    const { fake, canary } = await server();
    const before = tree(canary);
    const r = await again(fake, ['non']);
    assert.equal(r.code, 0, r.out);
    for (const label of ['Fichiers temporaires des runners', 'Outils téléchargés par les runners', 'Anciennes bases de vulnérabilités']) assert.ok(r.out.includes(label), label);
    // A place with nothing to remove is not shown.
    assert.ok(!r.out.includes('Dossiers de travail de projets retirés'), r.out);
    // Sizes by place, the total (2,4 Go), and the owner's own duplicates (1,5 Go).
    for (const size of ['300 Mo', '2,0 Go', '100 Mo', '2,4 Go', '1,5 Go']) assert.ok(r.out.includes(size), `${size}\n${r.out}`);
    assert.equal(asked(r.out), 1, r.out);
    assert.ok([null, '0'].includes(approvedOf(fake)), approvedOf(fake));
    assert.doesNotMatch(r.log, /systemctl enable --now factory-dev-cleanup-/);
    assert.deepEqual(tree(canary), before);
    assert.match(r.out, /C'est prêt/);
  });

  test('with « oui » the cleanup is approved and its timers started, and still nothing is removed by the command', async () => {
    const { fake, canary } = await server();
    const before = tree(canary);
    const r = await again(fake, ['  OUI ']);
    assert.equal(r.code, 0, r.out);
    assert.equal(approvedOf(fake), '1');
    assert.ok(timersOn(r.log), r.log);
    assert.deepEqual(tree(canary), before);
    for (const a of ['code', 'keys']) assert.equal(JSON.parse(readFileSync(join(fake, 'lib', `cleanup-${a}.json`), 'utf8')).approved, 1);
  });

  test('on a new server the question comes once the accounts exist, in the same run', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    mkdirSync(join(fake, 'cleanup-out'));
    for (const a of ['code', 'keys']) writeFileSync(join(fake, 'cleanup-out', `dry-run-cleanup-${a}.json`), JSON.stringify({ locations: [], total: 0, skipped: [] }));
    writeFileSync(join(fake, 'cleanup-out', 'measure-owner'), JSON.stringify({ bytes: 0, count: 0 }));
    const r = await runScript(['phoibe/prive'], { fake, answers: ['oui'], env: CLEANUP });
    assert.equal(r.code, 0, r.out);
    assert.equal(asked(r.out), 1, r.out);
    assert.equal(approvedOf(fake), '1');
    assert.ok(timersOn(r.log), r.log);
  });

  test('once approved, a run asks nothing and keeps the timers', async () => {
    const { fake } = await server();
    await again(fake, ['oui']);
    const r = await again(fake);
    assert.equal(r.code, 0, r.out);
    assert.equal(asked(r.out), 0, r.out);
    assert.ok(timersOn(r.log), r.log);
    assert.equal(approvedOf(fake), '1');
  });

  test('a module already installed with the pinned hash is not downloaded again', async () => {
    const { fake } = await server();
    await again(fake, ['oui']);
    const r = await again(fake);
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /curl .*server-cleanup\.mjs/);
    assert.ok(timersOn(r.log), r.log);
  });

  test('a newer list version asks again, and a no keeps the old approval', async () => {
    const { fake } = await server({ extra: [place('cores', 'Une place ajoutée plus tard', 50 * MB, 2)] });
    await again(fake, ['oui']);
    writeFileSync(join(fake, 'cleanup-out', 'version'), '2\n');
    const no = await again(fake, ['non']);
    assert.equal(no.code, 0, no.out);
    assert.equal(asked(no.out), 1, no.out);
    assert.match(no.out, /Une place ajoutée plus tard.*\(nouveau\)/);
    assert.doesNotMatch(no.out, /Fichiers temporaires des runners.*\(nouveau\)/);
    assert.equal(approvedOf(fake), '1');
    assert.ok(timersOn(no.log), no.log);
    assert.doesNotMatch(no.log, /systemctl disable --now factory-dev-cleanup-/);
    const yes = await again(fake, ['oui']);
    assert.equal(approvedOf(fake), '2', yes.out);
  });

  test('a runner found twice (its folder is also under a scanned folder) is listed once', async () => {
    const { fake } = await server();
    const r = await again(fake, ['non'], { DEV_SERVER_SCAN: fake });
    assert.equal(r.code, 0, r.out);
    for (const [a, n] of [['code', 1], ['keys', 1]]) {
      const dirs = JSON.parse(readFileSync(join(fake, 'lib', `cleanup-${a}.json`), 'utf8')).runners.map((x) => x.dir);
      assert.equal(dirs.length, n, dirs.join('\n'));
      assert.equal(new Set(dirs).size, n);
    }
  });

  test('a runner added by the run is in the settings files at its end', async () => {
    const { fake } = await server();
    rmSync(join(fake, 'runners', 'phoibe-prive-1'), { recursive: true });
    rmSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service'));
    writeFileSync(join(fake, 'runners.txt'), readFileSync(join(fake, 'runners.txt'), 'utf8').split('\n').filter((l) => !/ devbox-prive-1 /.test(l)).join('\n'));
    const r = await again(fake, ['oui']);
    assert.equal(r.code, 0, r.out);
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-prive-1', '.runner')), r.out);
    const code = JSON.parse(readFileSync(join(fake, 'lib', 'cleanup-code.json'), 'utf8'));
    assert.deepEqual(code.runners.map((x) => x.dir).sort(), [join(fake, 'runners', 'phoibe-prive-1')]);
    assert.equal(code.approved, 1);
    assert.ok(readFileSync(join(fake, 'systemd', 'factory-dev-cleanup-code.service'), 'utf8').includes(join(fake, 'runners', 'phoibe-prive-1')));
  });

  test('the cleanup runs as the code and key accounts only', async () => {
    const { fake } = await server();
    const r = await again(fake, ['oui']);
    assert.equal(r.code, 0, r.out);
    for (const [a, user] of [['code', 'factory-runner'], ['keys', 'factory-cles']]) {
      const service = readFileSync(join(fake, 'systemd', `factory-dev-cleanup-${a}.service`), 'utf8');
      assert.deepEqual(service.match(/^User=.*$/gm), [`User=${user}`]);
      assert.doesNotMatch(service, /User=(root|pierre)\b|sudo|runuser|ExecStart=[+!]/);
      assert.match(service, /^NoNewPrivileges=yes$/m);
      assert.match(service, /^ExecStart=.*server-cleanup\.mjs" tick ".*cleanup-(code|keys)\.json"$/m);
      // Sandboxed by the system: read-only everywhere but the account's own folders, no rights to gain.
      // No PrivateTmp: it would hide the real /tmp, whose leftovers of tests the cleanup removes (issue #931).
      assert.doesNotMatch(service, /^PrivateTmp=/m);
      for (const line of ['ProtectSystem=strict', 'ProtectHome=read-only', 'CapabilityBoundingSet=', 'RestrictSUIDSGID=yes', 'ProtectKernelTunables=yes', 'ProtectKernelModules=yes', 'LockPersonality=yes']) {
        assert.ok(service.split('\n').includes(line), `${line}\n${service}`);
      }
      assert.doesNotMatch(service, /ProtectProc=invisible/);
      const writable = service.split('\n').filter((l) => l.startsWith('ReadWritePaths=')).flatMap((l) => l.slice('ReadWritePaths='.length).split(' ')).map((w) => w.replace(/^-/, ''));
      const conf = JSON.parse(readFileSync(join(fake, 'lib', `cleanup-${a}.json`), 'utf8'));
      assert.equal(conf.tmpDir, join(fake, 'tmp'));
      for (const dir of [conf.home, join(fake, 'trace', a), conf.tmpDir, ...conf.runners.map((x) => x.dir)]) assert.ok(writable.includes(dir), `${dir}\n${service}`);
      assert.ok(!writable.includes(join(fake, 'trace', a === 'code' ? 'keys' : 'code')), service);
      const timer = readFileSync(join(fake, 'systemd', `factory-dev-cleanup-${a}.timer`), 'utf8');
      assert.match(timer, /^OnUnitActiveSec=15min$/m);
      assert.match(r.log, new RegExp(`^sudo -u ${user} \\S+ \\S*server-cleanup\\.mjs dry-run \\S*cleanup-${a}\\.json$`, 'm'));
    }
    // The owner's duplicates are measured as the owner, without any change of account.
    assert.match(r.log, /^node \S*server-cleanup\.mjs measure-owner /m);
    assert.doesNotMatch(r.log, /^(sudo|runuser) .*measure-owner/m);
    // Every dry run is asked through an account change, never straight as the owner nor as root.
    const dry = r.log.split('\n').filter((l) => /server-cleanup\.mjs dry-run/.test(l));
    assert.ok(dry.filter((l) => l.startsWith('sudo ')).every((l) => /^sudo -u factory-(runner|cles) /.test(l)), dry.join('\n'));
  });

  test('the settings files list each account\'s runners and every installed project, and are root\'s', async () => {
    const hand = handMadeRunner('main-dev-autre', 'phoibe/autre');
    const { fake } = await server();
    cpSync(join(hand, 'elsewhere'), join(fake, 'elsewhere'), { recursive: true });
    const r = await again(fake, ['non'], { DEV_SERVER_SCAN: join(fake, 'elsewhere') });
    assert.equal(r.code, 0, r.out);
    const code = JSON.parse(readFileSync(join(fake, 'lib', 'cleanup-code.json'), 'utf8'));
    const keys = JSON.parse(readFileSync(join(fake, 'lib', 'cleanup-keys.json'), 'utf8'));
    assert.equal(code.account, 'factory-runner');
    assert.equal(keys.account, 'factory-cles');
    assert.deepEqual(code.runners.map((x) => x.dir).sort(), [join(fake, 'runners', 'phoibe-prive-1')]);
    assert.deepEqual(keys.runners.map((x) => x.dir).sort(), [join(fake, 'key-runners', 'phoibe-prive-cles')]);
    assert.ok(code.runners.every((x) => x.repo === 'prive'));
    for (const c of [code, keys]) {
      assert.deepEqual([...c.installedRepos].sort(), ['autre', 'prive']);
      assert.equal(c.approved, 0);
      assert.equal(c.machineLock, join(fake, 'machine.lock'));
    }
    assert.equal(code.traceDir, join(fake, 'trace', 'code'));
    assert.equal(keys.traceDir, join(fake, 'trace', 'keys'));
    // Written beside the target, already closed (640, root and the account's group), then renamed onto it.
    assert.match(r.log, /^sudo chown root:factory-runner \S*\/lib\/cleanup-code\.json\.tmp$/m);
    assert.match(r.log, /^sudo chown root:factory-cles \S*\/lib\/cleanup-keys\.json\.tmp$/m);
    assert.doesNotMatch(r.log, /tee \S*\/lib\/cleanup-(code|keys)\.json$/m);
    for (const a of ['code', 'keys']) {
      assert.equal(statSync(join(fake, 'lib', `cleanup-${a}.json`)).mode & 0o777, 0o640);
      assert.ok(!existsSync(join(fake, 'lib', `cleanup-${a}.json.tmp`)));
    }
    assert.match(r.log, /^sudo install -m 644 -o root -g root \S+ \S*\/lib\/server-cleanup\.mjs$/m);
  });

  test('an organisation runner on the server marks the installed list incomplete and has no repo of its own', async () => {
    const hand = handMadeRunner('main-dev-org', 'phoibe');
    const { fake } = await server();
    cpSync(join(hand, 'elsewhere'), join(fake, 'elsewhere'), { recursive: true });
    const r = await again(fake, ['non'], { DEV_SERVER_SCAN: join(fake, 'elsewhere') });
    assert.equal(r.code, 0, r.out);
    for (const a of ['code', 'keys']) {
      const c = JSON.parse(readFileSync(join(fake, 'lib', `cleanup-${a}.json`), 'utf8'));
      assert.equal(c.installedReposComplete, false, a);
      // The organisation's name is never taken for a project name.
      assert.ok(!c.installedRepos.includes('phoibe'), a);
      for (const x of c.runners) if (x.dir.startsWith(join(fake, 'elsewhere'))) assert.ok(!x.repo, JSON.stringify(x));
    }
    // Without one, the list is complete.
    const plain = await server();
    const again2 = await again(plain.fake, ['non']);
    assert.equal(again2.code, 0, again2.out);
    assert.equal(JSON.parse(readFileSync(join(plain.fake, 'lib', 'cleanup-code.json'), 'utf8')).installedReposComplete, true);
  });

  test('root never writes inside a trace folder an account owns', async () => {
    const { fake } = await server();
    const r = await again(fake, ['non']);
    assert.match(r.log, new RegExp(`^sudo chown -h factory-runner: ${escape(join(fake, 'trace', 'code'))}$`, 'm'));
    assert.match(r.log, new RegExp(`^sudo chown -h factory-cles: ${escape(join(fake, 'trace', 'keys'))}$`, 'm'));
    assert.doesNotMatch(r.log, /chown -R \S*trace/);

    // A trace folder swapped for a link to another folder: nothing goes through it.
    const outside = join(fake, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'mine'), 'the owner\'s');
    rmSync(join(fake, 'trace', 'code'), { recursive: true, force: true });
    symlinkSync(outside, join(fake, 'trace', 'code'));
    const before = tree(outside);
    const linked = await again(fake, ['non']);
    assert.equal(linked.code, 0, linked.out);
    assert.deepEqual(tree(outside), before);
    for (const l of linked.log.split('\n').filter((x) => x.includes(join(fake, 'trace', 'code')))) assert.doesNotMatch(l, /chown|chmod|tee|mkdir|install/, l);
    assert.match(linked.out, /⚠️/);
  });

  test('a download that fails or does not match is never installed, and the install goes on', async () => {
    const { fake } = await server();
    const r = await again(fake, ['oui'], { FAKE_CLEANUP_SRC: '' });
    assert.equal(r.code, 0, r.out);
    assert.ok(!existsSync(join(fake, 'lib', 'server-cleanup.mjs')));
    assert.equal(asked(r.out), 0, r.out);
    assert.match(r.out, /⚠️/);
    assert.match(r.out, /C'est prêt/);
    assert.ok([null, '0'].includes(approvedOf(fake)));

    // A dry run that fails shows nothing to approve: no question, nothing approved, nothing started.
    writeFileSync(join(fake, 'cleanup-exit'), '1\n');
    const crashed = await again(fake, ['oui']);
    assert.equal(crashed.code, 0, crashed.out);
    assert.equal(asked(crashed.out), 0, crashed.out);
    assert.ok([null, '0'].includes(approvedOf(fake)));
    assert.doesNotMatch(crashed.log, /systemctl enable --now factory-dev-cleanup-/);
    assert.match(crashed.out, /C'est prêt/);
  });

  test('--sans-menage turns the cleanup off without a project', async () => {
    const { fake } = await server();
    await again(fake, ['oui']);
    const r = await runScript(['--sans-menage'], { fake, env: CLEANUP });
    assert.equal(r.code, 0, r.out);
    assert.equal(approvedOf(fake), '0');
    for (const a of ['code', 'keys']) {
      assert.match(r.log, new RegExp(`^sudo systemctl disable --now factory-dev-cleanup-${a}\\.timer$`, 'm'));
      // A pass running at that moment is stopped too.
      assert.match(r.log, new RegExp(`^sudo systemctl stop factory-dev-cleanup-${a}\\.service$`, 'm'));
      assert.equal(JSON.parse(readFileSync(join(fake, 'lib', `cleanup-${a}.json`), 'utf8')).approved, 0);
    }
    assert.doesNotMatch(r.log, /gh api repos\//);
    assert.doesNotMatch(r.log, /actions\.runner\.|config\.sh|svc\.sh/);
    assert.equal(asked(r.out), 0);
  });

  test('as root, the owner\'s duplicates are not measured and the command says so', async () => {
    const { fake } = await server();
    const r = await again(fake, ['non'], { FAKE_UID: '0', FAKE_USER: 'root' });
    assert.equal(r.code, 0, r.out);
    assert.equal(asked(r.out), 1, r.out);
    assert.doesNotMatch(r.log, /measure-owner/);
    assert.match(r.log, /^runuser -u factory-runner .*server-cleanup\.mjs dry-run/m);
  });
});

// Issue #868: a private project with a « Déployer » command gets a third runner, under a deploy account of its own
// (« factory-ml-<repository id> ») that no other account of the server can enter.
describe('dev-server.sh: the deploy account', { concurrency: true }, () => {
  const deployRun = (env = {}, fake = mkdtempSync(join(tmpdir(), 'dev-server-')), options = {}) =>
    runScript(['phoibe/prive'], { fake, ...options, env: { FAKE_DEPLOY: '1', DEV_SERVER_DEPLOY_ROOT: join(fake, 'deploy'), ...env } });
  const deployLines = (runners) => runners.trim().split('\n').filter((l) => l && l.split(' ')[2].split(',').includes('factory-mise-en-ligne'));

  test('a project with a « Déployer » command gets a third runner under its own deploy account', async () => {
    const r = await deployRun();
    assert.equal(r.code, 3, r.out); // installed, but no dry run declared: « Pas encore prêt » (issue #962)
    assert.match(r.log, /^useradd .*factory-ml-4242$/m);
    assert.equal((r.log.match(/^config\.sh .*--no-default-labels --labels factory-mise-en-ligne /gm) || []).length, 1, r.log);
    const lines = deployLines(r.runners);
    assert.equal(lines.length, 1, r.runners);
    assert.deepEqual(lines[0].split(' ')[2].split(','), ['factory-mise-en-ligne']);
    assert.equal(factoryDev(r.runners).length, 1, r.runners);
    assert.equal(keyRunners(r.runners).length, 1, r.runners);
    const name = lines[0].split(' ')[1];
    const unit = readFileSync(join(r.fake, 'systemd', `actions.runner.phoibe-prive.${name}.service`), 'utf8');
    assert.match(unit, /^User=factory-ml-4242$/m);
    const dirs = readdirSync(join(r.fake, 'deploy', 'factory-ml-4242', 'actions-runners'));
    assert.equal(dirs.length, 1, dirs.join(' '));
    assert.equal(readFileSync(join(r.fake, 'deploy', 'factory-ml-4242', 'actions-runners', dirs[0], '.owner'), 'utf8').trim(), 'factory-ml-4242');
    assert.deepEqual(r.log.match(/^config-as .*$/gm), ['config-as root', 'config-as root', 'config-as root']);
    assert.doesNotMatch(r.log, /^token-held-by /m);
    const again = await deployRun({}, r.fake);
    assert.equal(again.code, 3, again.out);
    assert.doesNotMatch(again.log, /config\.sh /);
    assert.equal(deployLines(again.runners).length, 1, again.runners);
  });

  test('a project without a « Déployer » command gets no deploy account', async () => {
    const r = await deployRun({ FAKE_DEPLOY: '' });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /factory-ml-/);
    assert.equal(deployLines(r.runners).length, 0);
  });

  test('the code, key and other deploy accounts cannot enter the deploy account: checked and said', async () => {
    const r = await deployRun();
    assert.equal(r.code, 3, r.out); // installed, but no dry run declared: « Pas encore prêt » (issue #962)
    const verified = r.out.indexOf('compte de mise en ligne');
    assert.ok(verified >= 0 && r.out.includes('Séparation vérifiée'), r.out);
    for (const who of ['factory-runner', 'factory-cles', 'factory-ml-1']) {
      const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
      mkdirSync(join(fake, 'users'));
      writeFileSync(join(fake, 'users', 'factory-ml-1'), 'factory-ml-1\n');
      const open = await deployRun({ FAKE_DEPLOY_OPEN: who }, fake);
      assert.notEqual(open.code, 0, who);
      assert.doesNotMatch(open.out, /C'est prêt/, who);
    }
  });

  for (const groups of ['factory-ml-4242 docker', 'factory-ml-4242 factory-runner', 'factory-ml-4242 factory-cles']) {
    test(`a deploy account in a shared or administrator group is never reused (${groups})`, async () => {
      const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
      mkdirSync(join(fake, 'users'));
      writeFileSync(join(fake, 'users', 'factory-ml-4242'), `${groups}\n`);
      const r = await deployRun({}, fake);
      assert.notEqual(r.code, 0);
      assert.doesNotMatch(r.log, /--labels factory-mise-en-ligne/);
      assert.doesNotMatch(r.out, /C'est prêt/);
    });
  }

  test('a « .runner » naming the deploy runner in a code folder is never taken for it', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    const dir = join(fake, 'runners', 'phoibe-prive-9');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '.runner'), '{\n  "agentName": "devbox-prive-mise-en-ligne",\n  "gitHubUrl": "https://github.com/phoibe/prive"\n}\n');
    const r = await deployRun({}, fake, { runners: '900 devbox-prive-mise-en-ligne factory-mise-en-ligne online false\n' });
    assert.doesNotMatch(r.log, /^systemctl enable --now actions\.runner\.phoibe-prive\.devbox-prive-mise-en-ligne\.service$/m);
    assert.doesNotMatch(readdirSync(join(fake, 'systemd')).join(' '), /mise-en-ligne/);
    assert.doesNotMatch(r.log, /runners\/900\/labels/);
  });

});

// Issue #962: the keys of the deploy account, the access to the production server and the dry run, before « prêt ».
describe('dev-server.sh: the preparation of a deployment', { concurrency: 8 }, () => {
  const HOST_KEY = `AAAAC3NzaC1lZDI1NTE5AAAAI${'H'.repeat(43)}`;
  const home = (fake) => join(fake, 'deploy', 'factory-ml-4242');
  const rules = (fake, { server = {}, check = `echo "$1 $FACTORY_VERSION \${GH_TOKEN:-sans-jeton} $PWD" >> ${fake}/check.log`, ...commands } = {}) =>
    JSON.stringify({ commands: { deploy: './deploy.sh', ...(check ? { deployCheck: check } : {}), ...commands }, ...(server ? { deployServer: { address: 'deploy@prod.example:2222', repository: '/srv/mon-appli.git', versionFile: '/srv/mon-appli/VERSION', ...server } } : {}) });
  const go = ({ fake = mkdtempSync(join(tmpdir(), 'dev-server-')), env = {}, args = [], answers = [], pin = true, ...r } = {}) =>
    runScript([...(pin ? [`--empreinte=ssh-ed25519:${HOST_KEY}`] : []), ...args, 'phoibe/prive'], { fake, answers, env: { FAKE_RULES: rules(fake, r), DEV_SERVER_DEPLOY_ROOT: join(fake, 'deploy'), FAKE_HOST_KEY: HOST_KEY, ...env } });
  const authorized = (fake) => join(fake, 'production', '.ssh', 'authorized_keys');
  const publicKey = (fake, name) => readFileSync(join(home(fake), '.ssh', name), 'utf8').trim().split('\n')[1];
  // What the owner's « oui » adds on the production server.
  const authorize = (fake, paths = {}) => {
    mkdirSync(join(fake, 'production'), { recursive: true });
    const r = installGuard(join(fake, 'production'), { key: publicKey(fake, 'factory-production'), ...paths });
    assert.equal(r.code, 0, r.out);
  };
  const deployKeys = (fake) => (existsSync(join(fake, 'deploy-keys.txt')) ? readFileSync(join(fake, 'deploy-keys.txt'), 'utf8').trim().split('\n').filter(Boolean) : []);
  const checks = (fake) => (existsSync(join(fake, 'check.log')) ? readFileSync(join(fake, 'check.log'), 'utf8').trim().split('\n') : []);
  const marker = (out) => out.replaceAll('\r', '').split('\n').filter((l) => l.startsWith('FACTORY-MISE-EN-LIGNE '));
  const notReady = (r) => { assert.equal(r.code, 3, r.out); assert.match(r.out, /Pas encore prêt/); assert.doesNotMatch(r.out, /C'est prêt/); };
  const ready = (r) => { assert.equal(r.code, 0, r.out); assert.match(r.out, /C'est prêt/); assert.doesNotMatch(r.out, /Pas encore prêt/); };
  // A server whose project has its access: the first run, then the owner's « oui ».
  const withAccess = async (options = {}) => { const { fake } = await go(options); authorize(fake); return fake; };

  test('the keys are made once, by the deploy account itself; only the public half goes to GitHub, read-only', async () => {
    const r = await go();
    notReady(r);
    const made = r.log.match(/^keygen-as .*$/gm);
    assert.deepEqual([...new Set(made)], ['keygen-as factory-ml-4242']);
    assert.equal(made.length, 2);
    assert.deepEqual(deployKeys(r.fake).map((l) => l.split(' ').slice(1).join(' ')), [`true ${publicKey(r.fake, 'factory-github')}`]);
    assert.doesNotMatch(r.out + r.log, /PRIVATE-KEY-BODY/);
    assert.equal(statSync(join(home(r.fake), '.ssh')).mode & 0o077, 0);
    const again = await go({ fake: r.fake });
    assert.doesNotMatch(again.log, /^keygen-as /m);
    assert.equal(deployKeys(r.fake).length, 1);
  });

  test('a registration cut off on GitHub is done again without a second key', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    writeFileSync(join(fake, 'fail-once'), 'prive/keys -f\n');
    notReady(await go({ fake }));
    assert.equal(deployKeys(fake).length, 0);
    await go({ fake });
    assert.equal(deployKeys(fake).length, 1);
  });

  test('a github.com whose key GitHub does not publish stops everything; one that does not answer is only missing', async () => {
    const other = await go({ env: { FAKE_KEYSCAN: 'other' } });
    assert.equal(other.code, 1, other.out);
    assert.doesNotMatch(other.out, /C'est prêt/);
    assert.equal(deployKeys(other.fake).length, 0);
    notReady(await go({ env: { FAKE_KEYSCAN: 'none' } }));
    notReady(await go({ env: { FAKE_META_FAILS: '1' } }));
  });

  test('a deploy key of ours that can write is never kept silently, nor removed', async () => {
    const { fake } = await go();
    writeFileSync(join(fake, 'deploy-keys.txt'), `7 false ${publicKey(fake, 'factory-github')}\n`);
    authorize(fake);
    notReady(await go({ fake }));
    assert.equal(deployKeys(fake).length, 1);
    assert.deepEqual(checks(fake), []);
  });

  test('without its access on production, nothing of the project runs and the owner gets the line for the computer', async () => {
    const r = await go({ pin: false, server: { prepare: 'touch prepared' } });
    notReady(r);
    assert.deepEqual(marker(r.out), [`FACTORY-MISE-EN-LIGNE sans-acces ${publicKey(r.fake, 'factory-production')}`]);
    assert.match(r.out, /factory\.sh\) mise-en-ligne phoibe\/prive/);
    assert.deepEqual(checks(r.fake), []);
    assert.doesNotMatch(r.log, /^git clone/m);
  });

  test('« prêt » once the access is there and the dry run passed, as the deploy account and without the owner\'s login', async () => {
    const fake = await withAccess();
    const r = await go({ fake, pin: false, env: { GH_TOKEN: 'jeton-du-proprietaire' } });
    ready(r);
    assert.deepEqual(marker(r.out).map((l) => l.split(' ')[1]), ['acces']);
    assert.equal(checks(fake).length, 1);
    assert.match(checks(fake)[0], /^1\.2\.3 1\.2\.3 sans-jeton /);
    assert.match(r.log, /^sudo -u factory-ml-4242 .*deploy_?[cC]heck|^sudo -u factory-ml-4242 .*check\.log/m);
    assert.match(r.log, /^git-as factory-ml-4242 /m);
    assert.deepEqual(checks(fake).map((l) => l.split(" ")[3]).filter((d) => existsSync(d)), [], 'the tried copy is removed');
    rmSync(authorized(fake));
    notReady(await go({ fake, pin: false }));
    assert.equal(checks(fake).length, 1);
  });

  test('a runner that cannot move to the shared software no longer keeps the deployment from being prepared and tried', async () => {
    const fake = await withAccess();
    const dir = join(fake, 'key-runners', 'phoibe-prive-cles');
    privateCopy(fake, dir);
    writeFileSync(join(fake, 'never-online'), 'devbox-prive-cles\n');
    const r = await go({ fake, pin: false, env: { DEV_SERVER_ONLINE_WAIT_SECONDS: '0' } });
    assert.equal(checks(fake).length, 1, r.out);
    // The keys runner is still offline: the project is not said ready, and it is named last.
    notReady(r);
    assert.match(r.out.trimEnd().split('\n').at(-1), /devbox-prive-cles.*settings\/actions\/runners/);
    // Back online with its own software: ready.
    rmSync(join(fake, 'never-online'));
    writeFileSync(join(fake, 'runners.txt'), readFileSync(join(fake, 'runners.txt'), 'utf8').replace(/^(\d+ devbox-prive-cles \S+) offline/m, '$1 online'));
    const again = await go({ fake, pin: false });
    ready(again);
    assert.doesNotMatch(again.log, /^systemctl stop /m);
  });

  test('a project never released is tried as 0.0.0; a release that cannot be read is never guessed', async () => {
    const fake = await withAccess();
    ready(await go({ fake, env: { FAKE_RELEASE: 'none' } }));
    assert.match(checks(fake)[0], /^0\.0\.0 /);
    notReady(await go({ fake, env: { FAKE_RELEASE: 'error' } }));
    assert.equal(checks(fake).length, 1);
  });

  // Under « pipefail », a search that stops at the first match must not be read as « not published » (seen once in a
  // loaded run, on the second line): with a long list it would happen every time.
  test('GitHub\'s published key is recognised however many follow it', async () => {
    const fake = await withAccess();
    writeFileSync(join(fake, 'many-host-keys'), '');
    ready(await go({ fake }));
  });

  test('a production server whose key is not the approved one gets nothing', async () => {
    const fake = await withAccess();
    notReady(await go({ fake, env: { FAKE_HOST_KEY: 'another' } }));
    assert.deepEqual(checks(fake), []);
  });

  // Issue #976: the account is checked when its key is added (test/production-guard.test.mjs); here, the key itself.
  for (const groups of ['deploy', 'deploy docker']) {
    test(`a key with a free session is refused, and the computer replaces it (groups: ${groups})`, async () => {
      const { fake } = await go();
      mkdirSync(join(fake, 'production', '.ssh'), { recursive: true });
      writeFileSync(authorized(fake), `restrict,pty ${publicKey(fake, 'factory-production')} factory-ml-4242\n`);
      const r = await go({ fake, env: { FAKE_PROD_GROUPS: groups } });
      notReady(r);
      assert.match(marker(r.out)[0], / sans-acces /);
      assert.deepEqual(checks(fake), []);
      authorize(fake);
      ready(await go({ fake, env: { FAKE_PROD_GROUPS: groups } }));
    });
  }

  test('an account where git answers for any repository (git-shell) has no guard: not an access', async () => {
    const { fake } = await go();
    mkdirSync(join(fake, 'production', '.ssh'), { recursive: true });
    const shell = join(fake, 'production', 'git-seul');
    writeFileSync(shell, '#!/bin/sh\ncase "$SSH_ORIGINAL_COMMAND" in git-*) exit 128 ;; esac\nexit 1\n', { mode: 0o755 });
    writeFileSync(authorized(fake), `restrict,command="${shell}" ${publicKey(fake, 'factory-production')} factory-ml-4242\n`);
    const r = await go({ fake });
    notReady(r);
    assert.match(marker(r.out)[0], / sans-acces /);
    assert.deepEqual(checks(fake), []);
  });

  test('a guard that does not list the project\'s repository is not an access; a repository still missing is', async () => {
    const fake = await withAccess();
    const moved = await go({ fake, server: { repository: '/srv/ailleurs.git' } });
    notReady(moved);
    assert.match(marker(moved.out)[0], / sans-acces /);
    authorize(fake, { repository: '/srv/ailleurs.git' });
    assert.match(marker((await go({ fake, server: { repository: '/srv/ailleurs.git' } })).out)[0], / acces /);
  });

  test('a project that does not say its repository or its version file gets no key on production', async () => {
    for (const paths of [{ repository: undefined }, { versionFile: undefined }, { repository: '/srv/../x' }, { versionFile: '/srv/mon-appli.git' }]) {
      const r = await go({ pin: false, server: paths });
      notReady(r);
      assert.deepEqual(marker(r.out), ['FACTORY-MISE-EN-LIGNE sans-serveur'], JSON.stringify(paths));
      assert.doesNotMatch(r.log, /^ssh /m);
    }
  });

  test('a dry run that fails, is missing, or a copy that cannot be fetched: never « prêt »', async () => {
    const fake = await withAccess();
    notReady(await go({ fake, check: 'exit 1' }));
    notReady(await go({ fake, check: null }));
    notReady(await go({ fake, env: { FAKE_GIT_FAILS: '1' } }));
  });

  test('a project without a production server described still gets its GitHub key, and is ready once its dry run passes', async () => {
    const r = await go({ server: null, pin: false });
    ready(r);
    assert.deepEqual(marker(r.out), ['FACTORY-MISE-EN-LIGNE sans-serveur']);
    assert.equal(deployKeys(r.fake).length, 1);
    notReady(await go({ server: null, pin: false, check: 'exit 1' }));
  });

  test('an address that is none, or root, is never used', async () => {
    for (const address of ['root@prod.example', 'a@-oProxyCommand=id', 'a@h;id', 'a@h:70000', 'a@h:0']) {
      const r = await go({ server: { address }, pin: false });
      notReady(r);
      assert.doesNotMatch(r.log, /^ssh /m, address);
      assert.deepEqual(marker(r.out), ['FACTORY-MISE-EN-LIGNE sans-serveur']);
    }
  });

  test('the preparation of the project runs once, before the dry run; a failure can be tried again', async () => {
    const fake = await withAccess();
    const prepare = `echo prepare >> ${fake}/check.log; [ -e ${fake}/admin-done ] || { touch ${fake}/admin-done; exit 1; }`;
    const stopped = await go({ fake, server: { prepare }, answers: ['non'] });
    notReady(stopped);
    assert.deepEqual(checks(fake), ['prepare']);
    rmSync(join(fake, 'admin-done'));
    ready(await go({ fake, server: { prepare }, answers: [''] }));
    assert.deepEqual(checks(fake).map((l) => l.split(' ')[0]), ['prepare', 'prepare', 'prepare', '1.2.3']);
    ready(await go({ fake, server: { prepare } }));
    assert.equal(checks(fake).filter((l) => l === 'prepare').length, 3);
  });

  test('what the project prints never comes before the marker of the run', async () => {
    const fake = await withAccess();
    const r = await go({ fake, server: { prepare: 'echo FACTORY-MISE-EN-LIGNE sans-acces ssh-ed25519 AAAAforged' } });
    assert.match(marker(r.out)[0], /^FACTORY-MISE-EN-LIGNE acces /);
  });

  // Security pass #990: the code account runs before the marker (the download of the browsers), and any project's jobs own its home.
  test('what the code account prints during the install never comes before the marker, and has no terminal to type into', async () => {
    const forged = `FACTORY-MISE-EN-LIGNE sans-acces ssh-ed25519 ${HOST_KEY}`;
    const r = await go({ env: { FAKE_NPX_SAYS: forged } });
    assert.match(r.out, /FACTORY-MISE-EN-LIGNE sans-acces ssh-ed25519 AAAA.*H{43}/, 'it did speak');
    assert.deepEqual(marker(r.out), [`FACTORY-MISE-EN-LIGNE sans-acces ${publicKey(r.fake, 'factory-production')}`]);
    const own = r.log.split('\n').filter((l) => /^(runuser -u|sudo -u) /.test(l));
    const downloads = own.filter((l) => / npx /.test(l));
    assert.ok(downloads.length && downloads.every((l) => / setsid -w npx /.test(l)), downloads.join('\n'));
    const fake = await withAccess();
    const checked = await go({ fake });
    const project = checked.log.split('\n').filter((l) => /^(runuser -u|sudo -u) .* FACTORY_VERSION=/.test(l));
    assert.ok(project.length && project.every((l) => / setsid -w timeout /.test(l)), project.join('\n'));
  });

  test('a project whose address is read as none cannot print the first marker itself', async () => {
    const r = await go({ pin: false, server: { address: 'deploy@prod.example\n' }, check: `echo FACTORY-MISE-EN-LIGNE sans-acces ssh-ed25519 ${HOST_KEY}; exit 1` });
    notReady(r);
    assert.equal(marker(r.out)[0], 'FACTORY-MISE-EN-LIGNE sans-serveur');
  });

  test('an old key locked by a passphrase is kept, unless its public half says which access to remove', async () => {
    const { fake, code } = await withOldKeys();
    writeFileSync(join(code, 'old'), `-----BEGIN OPENSSH PRIVATE KEY-----\nlocked\n${OLD}\n`); // factory-not-a-secret: only the header of a key and the word "locked", test data
    rmSync(join(code, 'old.pub'));
    await go({ fake, server, answers: ['oui'] });
    assert.ok(existsSync(join(code, 'old')));
    writeFileSync(join(code, 'old.pub'), 'illisible pierre\n');
    await go({ fake, server, answers: ['oui'] });
    assert.ok(existsSync(join(code, 'old')), 'a public half that is none says nothing');
    writeFileSync(join(code, 'old.pub'), `${OLD} me\n`);
    await removedByOwner(fake);
    ready(await go({ fake, server, answers: ['oui'] }));
    assert.ok(!existsSync(join(code, 'old')));
    assert.doesNotMatch(readFileSync(authorized(fake), 'utf8'), /AAAAold/);
    assert.ok(!deployKeys(fake).some((l) => l.includes('AAAAold')));
  });

  test('a fingerprint of another shape is refused, and never goes with --tous', async () => {
    for (const args of [['--empreinte=ssh-ed25519:a b'], ['--empreinte=ssh-rsa:AAAA'], [`--empreinte=ssh-ed25519:${HOST_KEY}`, '--tous']]) {
      const r = await runScript([...args, ...(args.length === 1 ? ['phoibe/prive'] : [])]);
      assert.equal(r.code, 1, args.join(' '));
      assert.doesNotMatch(r.log, /config\.sh/);
    }
  });

  // The old keys: under the code account, one authorised on GitHub and on production.
  const OLD = `ssh-rsa AAAAold`;
  const withOldKeys = async () => {
    const fake = await withAccess();
    const code = join(fake, 'home', 'factory-runner', '.ssh');
    mkdirSync(code, { recursive: true });
    writeFileSync(join(code, 'old'), `PRIVATE-KEY-BODY\n${OLD}\n`);
    writeFileSync(join(code, 'old.pub'), `${OLD}\n`);
    writeFileSync(join(fake, 'home', 'factory-runner', 'target'), 'kept');
    symlinkSync('../target', join(code, 'link'));
    writeFileSync(join(fake, 'deploy-keys.txt'), `7 false ${OLD}\n8 true ssh-ed25519 AAAAother\n`, { flag: 'a' });
    writeFileSync(authorized(fake), `${OLD} old\nssh-rsa AAAAothers someone\n`, { flag: 'a' });
    return { fake, code };
  };
  const server = { oldKeys: ['.ssh/old', '.ssh/link', '../outside'] };
  // The owner runs, with their own access, the command the script prints; it is « ssh … '<script>' » on one line.
  const removedByOwner = async (fake) => {
    const r = await go({ fake, server, answers: ['oui', ''] });
    ready(r);
    const script = r.out.replaceAll('\r', '').match(/^ *ssh -p 2222 deploy@prod\.example '([^']+)'$/m)?.[1];
    assert.ok(script, r.out);
    execFileSync('sh', ['-c', script], { env: { HOME: join(fake, 'production'), PATH: '/usr/bin:/bin' } });
    return r;
  };

  test('the old keys go only after a passed dry run and a « oui »: GitHub, production, then the files', async () => {
    const { fake, code } = await withOldKeys();
    const untouched = () => {
      assert.ok(existsSync(join(code, 'old')));
      assert.equal(deployKeys(fake).length, 3);
      assert.match(readFileSync(authorized(fake), 'utf8'), /AAAAold/);
    };
    notReady(await go({ fake, server, check: 'exit 1', answers: ['oui'] }));
    untouched();
    for (const answers of [['non'], []]) { ready(await go({ fake, server, answers })); untouched(); }
    // Still accepted on production once the owner says it is done, or a server that does not answer: the key stays.
    const before = readFileSync(authorized(fake), 'utf8');
    ready(await go({ fake, server, answers: ['oui', ''], env: { FAKE_PROD_DOWN: '1' } }));
    untouched();
    await removedByOwner(fake);
    assert.ok(existsSync(join(code, 'old')));
    assert.equal(deployKeys(fake).length, 3);
    const copy = readdirSync(join(fake, 'production', '.ssh')).filter((n) => n.startsWith('authorized_keys.avant-')).map((n) => readFileSync(join(fake, 'production', '.ssh', n), 'utf8'));
    assert.ok(copy.includes(before), 'a dated copy of what was there');
    const r = await go({ fake, server, answers: ['oui'] });
    ready(r);
    assert.doesNotMatch(r.out, /^ *ssh -p/m, 'nothing left to run');
    assert.ok(!existsSync(join(code, 'old')) && !existsSync(join(code, 'old.pub')));
    assert.deepEqual(deployKeys(fake).map((l) => l.split(' ')[3]).sort(), [publicKey(fake, 'factory-github').split(' ')[1], 'AAAAother'].sort());
    const left = readFileSync(authorized(fake), 'utf8');
    assert.doesNotMatch(left, /AAAAold/);
    assert.match(left, /AAAAothers/);
    assert.ok(left.includes(publicKey(fake, 'factory-production')));
    assert.equal(readFileSync(join(fake, 'home', 'factory-runner', 'target'), 'utf8'), 'kept');
    assert.ok(lstatSync(join(code, 'link')).isSymbolicLink());
    assert.doesNotMatch(r.log, /^sudo (rm|mv) .*\.ssh/m, 'never as root');
    assert.doesNotMatch(r.out + r.log, /PRIVATE-KEY-BODY/);
  });

  test('an old key whose public file is another key\'s is still tried itself, and kept while production accepts it', async () => {
    const { fake, code } = await withOldKeys();
    writeFileSync(join(code, 'old.pub'), 'ssh-rsa AAAAinconnue\n');
    const r = await go({ fake, server, answers: ['oui', ''] });
    assert.match(r.out, /^ *ssh -p 2222 .*AAAAold/m);
    assert.ok(existsSync(join(code, 'old')));
    assert.equal(deployKeys(fake).length, 3);
  });

  test('an old key GitHub fails to remove keeps its file, to finish at the next run', async () => {
    const { fake, code } = await withOldKeys();
    await removedByOwner(fake);
    writeFileSync(join(fake, 'fail-once'), 'DELETE .*/keys/7\n');
    await go({ fake, server, answers: ['oui'] });
    assert.ok(existsSync(join(code, 'old')));
    ready(await go({ fake, server, answers: ['oui'] }));
    assert.ok(!existsSync(join(code, 'old')));
  });

  test('--tous names a project that is not ready without counting it as failed', async () => {
    const r = await go({ pin: false, args: ['--tous'] }).then((x) => x);
    assert.equal(r.code, 1, 'a project name does not go with --tous');
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    const all = await runScript(['--tous'], { fake, env: { FAKE_RULES: rules(fake), DEV_SERVER_DEPLOY_ROOT: join(fake, 'deploy') } });
    assert.equal(all.code, 0, all.out);
    assert.match(all.out, /pas encore prête.* prive/i);
  });
});
