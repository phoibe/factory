import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve('scripts/dev-server.sh');
const STUBS = resolve('test/fixtures/fake-dev-server');

// Runs the dev-server script against a fake GitHub (runner list in runners.txt) and a fake server (stubs on PATH).
function run(args, { runners = '', fake, answers = [], env = {} } = {}) {
  fake ??= mkdtempSync(join(tmpdir(), 'dev-server-'));
  if (!existsSync(join(fake, 'runners.txt'))) writeFileSync(join(fake, 'runners.txt'), runners);
  writeFileSync(join(fake, 'log'), '');
  const fullEnv = { PATH: `${STUBS}:/usr/bin:/bin`, HOME: fake, FAKE: fake, DEV_SERVER_ROOT: join(fake, 'runners'), DEV_SERVER_SCAN: join(fake, 'elsewhere'), DEV_SERVER_SYSTEMD: join(fake, 'systemd'), DEV_SERVER_CACHE: join(fake, 'cache'), DEV_SERVER_LIB: join(fake, 'lib'), ...env };
  mkdirSync(join(fake, 'systemd'), { recursive: true });
  return new Promise((done) => {
    const child = execFile('bash', [SCRIPT, ...args], { env: fullEnv, encoding: 'utf8', timeout: 120_000 }, (err, out, stderr) => {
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
// by hand (no « .service » file from svc.sh in its folder), as on a server hardened by the owner.
function isolatedRunner(name, repo, { groups = 'gh-runner' } = {}) {
  const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
  const dir = join(fake, 'elsewhere', 'gh-runner', 'appli');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.runner'), `{\n  "agentName": "${name}",\n  "gitHubUrl": "https://github.com/${repo}"\n}\n`);
  writeFileSync(join(dir, '.owner'), 'gh-runner\n');
  writeFileSync(join(dir, 'svc.sh'), '#!/usr/bin/env bash\necho "svc.sh $* in $(basename "$PWD")" >> "$FAKE/log"\nexit 0\n', { mode: 0o755 });
  mkdirSync(join(fake, 'users'));
  writeFileSync(join(fake, 'users', 'gh-runner'), `${groups}\n`);
  mkdirSync(join(fake, 'systemd'), { recursive: true });
  writeFileSync(join(fake, 'systemd', `actions.runner.${repo.replace('/', '-')}.${name}.service`), `[Service]\nExecStart=${dir}/runsvc.sh\nUser=gh-runner\nWorkingDirectory=${dir}\n`);
  return { fake, env: { DEV_SERVER_SYSTEMD: join(fake, 'systemd'), FAKE_RUNNER_USER: groups.includes('docker') ? 'factory-runner' : 'gh-runner' } };
}

// Three runners made by this command (1, 2 and 3), as left by an install that went wrong once: runner 3 is a copy of
// runner 2 with its own name, service and GitHub entry. `busy` marks runner 3 as running a job.
async function threeRunners({ busy = false } = {}) {
  const first = await run(['phoibe/prive']);
  const runners = join(first.fake, 'runners');
  cpSync(join(runners, 'phoibe-prive-2'), join(runners, 'phoibe-prive-3'), { recursive: true });
  writeFileSync(join(runners, 'phoibe-prive-3', '.runner'), '{\n  "agentName": "devbox-prive-3",\n  "gitHubUrl": "https://github.com/phoibe/prive"\n}\n');
  writeFileSync(join(first.fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-3.service'), `[Service]\nExecStart=${runners}/phoibe-prive-3/runsvc.sh\nWorkingDirectory=${runners}/phoibe-prive-3\n`);
  writeFileSync(join(first.fake, 'runners.txt'), `${first.runners}333 devbox-prive-3 self-hosted,Linux,X64,factory-dev online${busy ? ' true' : ''}\n`);
  return first.fake;
}

const GB = 1024 * 1024; // in KB, as « df -Pk » counts
// A fake server folder whose disk has totalKb in all and availKb free (the fake df reads it).
function disk(totalKb, availKb, fake = mkdtempSync(join(tmpdir(), 'dev-server-'))) {
  writeFileSync(join(fake, 'df'), `${totalKb} ${availKb}\n`);
  return fake;
}
// What the script must keep free to add n runners (archive not cached yet): n × 700 MB + 250 MB + 5 % of the disk.
const required = (n, totalKb) => n * 700 * 1024 + 250 * 1024 + Math.ceil((totalKb * 5) / 100);
// The sizes in Go of the refusal message, in order (free, needed, missing).
const sizes = (out) => [...out.matchAll(/(\d+),(\d) Go/g)].map((m) => Number(`${m[1]}.${m[2]}`));
const markers = (fake) => (existsSync(join(fake, 'runners')) ? readdirSync(join(fake, 'runners')).filter((f) => f.startsWith('.installing-')) : []);
const lineOf = (runners, name) => runners.split('\n').find((l) => l.split(' ')[1] === name) ?? '';
// Runs bash code after loading the script's functions only (DEV_SERVER_TEST=1: main is not run), with the script's
// own shell options.
function sourced(code, env = {}) {
  const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
  writeFileSync(join(fake, 'log'), '');
  const fullEnv = { PATH: `${STUBS}:/usr/bin:/bin`, HOME: fake, FAKE: fake, DEV_SERVER_ROOT: join(fake, 'runners'), DEV_SERVER_SCAN: join(fake, 'elsewhere'), DEV_SERVER_SYSTEMD: join(fake, 'systemd'), DEV_SERVER_CACHE: join(fake, 'cache'), DEV_SERVER_LIB: join(fake, 'lib'), DEV_SERVER_TEST: '1', ...env };
  return new Promise((done) => {
    execFile('bash', ['-c', `source "$0"; ${code}`, SCRIPT], { env: fullEnv, encoding: 'utf8', timeout: 120_000 }, (err, out, stderr) => {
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

const names = (runners) => runners.trim().split('\n').map((l) => l.split(' ')[1]).sort();

const factoryDev = (runners) => runners.trim().split('\n').filter((l) => l && l.split(' ')[2].split(',').includes('factory-dev') && l.endsWith(' online'));

describe('dev-server.sh', { concurrency: true }, () => {
  test('a private project without runner gets 2 runners with the factory label, started on boot', async () => {
    const r = await run(['phoibe/prive']);
    assert.equal(r.code, 0, r.out);
    assert.equal(factoryDev(r.runners).length, 2, JSON.stringify(r.runners));
    assert.match(r.log, /config\.sh --unattended --url https:\/\/github\.com\/phoibe\/prive --token REGTOKEN --name devbox-prive-1 --labels factory-dev/);
    assert.match(r.log, /--name devbox-prive-2 /);
    for (const n of [1, 2]) {
      const unit = readFileSync(join(r.fake, 'systemd', `actions.runner.phoibe-prive.devbox-prive-${n}.service`), 'utf8');
      assert.match(unit, /^User=factory-runner$/m);
      assert.match(unit, new RegExp(`^ExecStart=.*/runners/phoibe-prive-${n}/runsvc\\.sh$`, 'm'));
      // The service's program is in place, or systemd fails to start it (203/EXEC).
      assert.ok(existsSync(join(r.fake, 'runners', `phoibe-prive-${n}`, 'runsvc.sh')));
    }
    assert.equal((r.log.match(/^systemctl enable --now actions\.runner\.phoibe-prive\.devbox-prive-\d\.service$/gm) || []).length, 2);
    assert.match(r.out, /2 runners prêts/);
  });

  test('with --leger, two light runners are added without the default labels, so no test suite lands on them', async () => {
    const r = await run(['phoibe/prive', '--leger']);
    assert.equal(r.code, 0, r.out);
    assert.equal(factoryDev(r.runners).length, 2, 'still the two main runners');
    assert.match(r.log, /config\.sh --unattended --url https:\/\/github\.com\/phoibe\/prive --token REGTOKEN --name devbox-prive-leger --no-default-labels --labels factory-leger --replace/);
    assert.match(r.runners, /^\d+ devbox-prive-leger factory-leger online$/m);
    assert.match(r.runners, /^\d+ devbox-prive-leger-2 factory-leger online$/m);
    assert.match(r.log, /--name devbox-prive-leger-2 --no-default-labels --labels factory-leger --replace/);
    const unit = readFileSync(join(r.fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-leger.service'), 'utf8');
    assert.match(unit, /^User=factory-runner$/m);
  });

  test('running --leger again keeps the light runner, never counted among the two nor relabelled', async () => {
    const first = await run(['phoibe/prive', '--leger']);
    const r = await run(['phoibe/prive', '--leger'], { fake: first.fake });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /^config\.sh /m);
    assert.doesNotMatch(r.log, /runners\/\d+\/labels/);
    assert.match(r.out, /Runner léger devbox-prive-leger déjà là/);
    assert.match(r.out, /Runner léger devbox-prive-leger-2 déjà là/);
    assert.equal(r.runners.trim().split('\n').length, 4);
  });

  test('a server that has the first light runner only gets the second one', async () => {
    const first = await run(['phoibe/prive', '--leger']);
    writeFileSync(join(first.fake, 'runners.txt'), first.runners.split('\n').filter((l) => !/leger-2 /.test(l)).join('\n'));
    rmSync(join(first.fake, 'runners', 'phoibe-prive-leger-2'), { recursive: true, force: true });
    const r = await run(['phoibe/prive', '--leger'], { fake: first.fake });
    assert.equal(r.code, 0, r.out);
    assert.equal((r.log.match(/^config\.sh /gm) || []).length, 1);
    assert.match(r.log, /--name devbox-prive-leger-2 /);
  });

  test('without --leger, no light runner', async () => {
    const r = await run(['phoibe/prive']);
    assert.doesNotMatch(r.runners, /leger/);
  });

  test('the jobs never run under the owner\'s own account: a dedicated user is created', async () => {
    const r = await run(['phoibe/prive']);
    assert.match(r.log, /useradd .*factory-runner/);
    assert.match(r.log, /sudo -u factory-runner .*config\.sh/);
  });

  test('each new runner gets the system libraries it needs', async () => {
    const r = await run(['phoibe/prive']);
    assert.equal((r.log.match(/^installdependencies\.sh$/gm) || []).length, 2);
  });

  test('the first time it installs the software of the browser checks', async () => {
    const r = await run(['phoibe/prive']);
    assert.match(r.log, /apt-get install -y/);
    assert.match(r.log, /npx -y playwright@1\.56\.1 install-deps chromium/);
  });

  test('a project that already has a runner on this server keeps it, gets the label, and only one more runner', async () => {
    const fake = handMadeRunner('ancien-runner', 'phoibe/prive');
    const r = await run(['phoibe/prive'], { fake, runners: '77 ancien-runner self-hosted,Linux,X64 online\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.runners, /^77 ancien-runner self-hosted,Linux,X64,factory-dev online$/m);
    assert.equal(r.runners.trim().split('\n').length, 2);
    assert.equal((r.log.match(/^config\.sh /gm) || []).length, 1);
    assert.match(r.out, /déjà là, je le garde/);
  });

  test('a runner online on another machine is neither labelled nor counted', async () => {
    const r = await run(['phoibe/prive'], { runners: '55 mac-de-pierre self-hosted,macOS,ARM64 online\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.runners, /^55 mac-de-pierre self-hosted,macOS,ARM64 online$/m);
    assert.match(r.out, /mac-de-pierre.*pas sur ce serveur/);
    assert.equal((r.log.match(/^config\.sh /gm) || []).length, 2);
  });

  test('a runner of another project with the same name is not taken for this one', async () => {
    const fake = handMadeRunner('devbox', 'phoibe/autre');
    const r = await run(['phoibe/prive'], { fake, runners: '66 devbox self-hosted,Linux,X64 offline\n' });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /svc\.sh install pierre in actions-runner/);
    assert.equal((r.log.match(/^config\.sh /gm) || []).length, 2);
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
    assert.match(r.log, /runuser -u factory-runner -- .*config\.sh/);
    assert.doesNotMatch(r.log, /^sudo /m);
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
    assert.match(again.log, /--name devbox-prive-2 /);
    assert.doesNotMatch(again.log, /devbox-prive-3/);
    assert.equal(factoryDev(again.runners).length, 2);
  });

  test('after a failure halfway, the next run finishes the same runners without drifting', async () => {
    const failed = await run(['phoibe/prive'], { env: { FAKE_CONFIG_FAILS: '1' } });
    assert.notEqual(failed.code, 0);
    const again = await run(['phoibe/prive'], { fake: failed.fake });
    assert.equal(again.code, 0, again.out);
    assert.match(again.log, /--name devbox-prive-1 /);
    assert.doesNotMatch(again.log, /devbox-prive-3/);
    assert.equal(factoryDev(again.runners).length, 2);
  });

  test('a download cut off midway does not block the next run', async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-'));
    writeFileSync(join(fake, 'curl-fails'), '');
    const failed = await run(['phoibe/prive'], { fake });
    assert.notEqual(failed.code, 0);
    const again = await run(['phoibe/prive'], { fake });
    assert.equal(again.code, 0, again.out);
    assert.equal(factoryDev(again.runners).length, 2);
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
    assert.equal((r.log.match(/^config\.sh /gm) || []).length, 2);
  });

  test('a runner installed by hand on this server is made to start with the server', async () => {
    const fake = handMadeRunner('ancien-runner', 'phoibe/prive');
    const r = await run(['phoibe/prive'], { fake, runners: '77 ancien-runner self-hosted,Linux,X64 offline\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(readFileSync(join(r.fake, 'systemd', 'actions.runner.phoibe-prive.ancien-runner.service'), 'utf8'), /^User=pierre$/m);
    assert.doesNotMatch(r.log, /\bsvc\.sh/);
    assert.equal((r.log.match(/^config\.sh /gm) || []).length, 1);
  });

  test('a runner with its own hand-written service keeps it: the administrator never runs svc.sh from its folder', async () => {
    const { fake, env } = isolatedRunner('pulsar-dev-prive', 'phoibe/prive');
    const r = await run(['phoibe/prive'], { fake, env, runners: '91 pulsar-dev-prive self-hosted,pulsar-dev online\n' });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /svc\.sh (install|start) in appli/);
    assert.match(r.log, /systemctl enable --now actions\.runner\.phoibe-prive\.pulsar-dev-prive\.service/);
    assert.match(r.out, /garde son démarrage automatique/);
    assert.match(r.runners, /^91 pulsar-dev-prive self-hosted,pulsar-dev,factory-dev online$/m);
    assert.equal((r.log.match(/^config\.sh /gm) || []).length, 1);
  });

  test('new runners join the isolated account already used on the server, not a second account', async () => {
    const { fake, env } = isolatedRunner('pulsar-dev-autre', 'phoibe/autre');
    const r = await run(['phoibe/prive'], { fake, env });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /useradd/);
    assert.match(r.log, /sudo -u gh-runner .*config\.sh/);
    assert.doesNotMatch(r.log, /factory-runner/);
    assert.match(readFileSync(join(r.fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service'), 'utf8'), /^User=gh-runner$/m);
    assert.match(r.out, /compte isolé déjà en place sur ce serveur : gh-runner/);
  });

  test('an existing account that can reach the administrator or Docker is not reused', async () => {
    const { fake, env } = isolatedRunner('pulsar-dev-autre', 'phoibe/autre', { groups: 'gh-runner docker' });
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
    assert.deepEqual(names(r.runners), ['devbox-prive-1', 'devbox-prive-2']);
    assert.equal(factoryDev(r.runners).length, 2);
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

  test('runners numbered 2 and 3 become 1 and 2: runner 1 is added first, then runner 3 removed', async () => {
    const fake = await threeRunners();
    rmSync(join(fake, 'runners', 'phoibe-prive-1'), { recursive: true });
    rmSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service'));
    const runners = readFileSync(join(fake, 'runners.txt'), 'utf8').replace(/^\d+ devbox-prive-1 (\S+) online$/m, '111 devbox-prive-1 $1 offline');
    writeFileSync(join(fake, 'runners.txt'), runners);
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(names(r.runners), ['devbox-prive-1', 'devbox-prive-2']);
    assert.ok(r.log.indexOf('--name devbox-prive-1 ') < r.log.indexOf('actions/runners/333'), 'the new runner comes before the old one goes');
    assert.match(r.log, /^systemctl disable --now actions\.runner\.phoibe-prive\.devbox-prive-3\.service$/m);
    assert.ok(!existsSync(join(fake, 'runners', 'phoibe-prive-3')));
    assert.ok(!existsSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-3.service')));
    assert.ok(existsSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service')));
    assert.match(r.out, /devbox-prive-3 retiré/);
  });

  test('a third runner beyond the two wanted is removed', async () => {
    const fake = await threeRunners();
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(names(r.runners), ['devbox-prive-1', 'devbox-prive-2']);
    assert.doesNotMatch(r.log, /^config\.sh /m);
    assert.ok(!existsSync(join(fake, 'runners', 'phoibe-prive-3')));
  });

  test('a runner to remove that is running a job is left alone until the next run', async () => {
    const fake = await threeRunners({ busy: true });
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.match(r.runners, /devbox-prive-3/);
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-prive-3')));
    assert.doesNotMatch(r.log, /DELETE|disable --now/);
    assert.match(r.out, /devbox-prive-3 occupé par une tâche/);
  });

  test('a hand-made runner is never removed, even with more runners than wanted', async () => {
    const fake = handMadeRunner('ancien-runner', 'phoibe/prive');
    const first = await run(['phoibe/prive'], { fake, runners: '77 ancien-runner self-hosted,Linux,X64,factory-dev online\n' });
    const again = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.match(again.runners, /ancien-runner/);
    assert.doesNotMatch(again.log, /DELETE/);
  });

  test('run from a real terminal, the runners already there are recognised and kept', { skip: !existsSync('/usr/bin/script') }, async () => {
    const first = await run(['phoibe/prive']);
    const fake = first.fake;
    writeFileSync(join(fake, 'log'), '');
    const env = { PATH: `${STUBS}:/usr/bin:/bin`, HOME: fake, FAKE: fake, DEV_SERVER_ROOT: join(fake, 'runners'), DEV_SERVER_SCAN: join(fake, 'elsewhere'), DEV_SERVER_SYSTEMD: join(fake, 'systemd'), DEV_SERVER_CACHE: join(fake, 'cache'), DEV_SERVER_LIB: join(fake, 'lib') };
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

  test('several runners to add are checked all at once: none is added when the room is short for the set', async () => {
    const total = 72 * GB;
    const avail = required(2, total) + 100 * 1024;
    assert.ok(avail < required(4, total));
    const r = await run(['phoibe/prive', '--leger'], { fake: disk(total, avail) });
    assert.notEqual(r.code, 0, r.out);
    assert.equal(sizes(r.out).length, 3, r.out);
    assert.doesNotMatch(r.log, /config\.sh|registration-token/);
  });

  test('with nothing to add, a full disk is never a reason to refuse', async () => {
    const first = await run(['phoibe/prive', '--leger']);
    disk(72 * GB, Math.floor(0.01 * 72 * GB), first.fake);
    const again = await run(['phoibe/prive', '--leger'], { fake: first.fake });
    assert.equal(again.code, 0, again.out);
    assert.equal(again.runners, first.runners);
    assert.doesNotMatch(again.log, /config\.sh|DELETE|disable --now/);
  });

  test('light runners offline on GitHub with no folder here are counted: they are installed again, so the room is checked for them', async () => {
    const first = await run(['phoibe/prive', '--leger']);
    for (const d of ['phoibe-prive-leger', 'phoibe-prive-leger-2']) rmSync(join(first.fake, 'runners', d), { recursive: true });
    writeFileSync(join(first.fake, 'runners.txt'), first.runners.replace(/^(\d+ devbox-prive-leger\S* factory-leger) online$/gm, '$1 offline'));
    // 72 GB, archive cached: two runners need 1.4 GB + 3.6 GB kept free = 5.0 GB; 4.0 GB free.
    disk(72 * GB, 4 * GB, first.fake);
    const r = await run(['phoibe/prive', '--leger'], { fake: first.fake });
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /Pas assez de place sur le serveur pour ajouter 2 runners/);
    assert.doesNotMatch(r.log, /config\.sh|registration-token/);
  });

  test('a runner of this server\'s name on GitHub only, beside one numbered above two: nothing to add, a full disk is no refusal', async () => {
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
    assert.equal(factoryDev(fit.runners).length, 2);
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
    assert.equal(factoryDev(again.runners).length, 2);
    assert.deepEqual(markers(again.fake), []);
  });

  test('a runner cut after its registration loses its service, folder and GitHub entry, then comes back; the others do not move', async () => {
    const first = await run(['phoibe/prive']);
    const fake = first.fake;
    const one = join(fake, 'runners', 'phoibe-prive-1');
    const unit1 = join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-1.service');
    const before = [readFileSync(join(one, '.runner')), readFileSync(join(one, 'runsvc.sh')), readFileSync(unit1), lineOf(first.runners, 'devbox-prive-1')];
    const id2 = lineOf(first.runners, 'devbox-prive-2').split(' ')[0];
    writeFileSync(join(fake, 'runners', '.installing-phoibe-prive-2'), 'phoibe/prive devbox-prive-2\n');
    writeFileSync(join(fake, 'runners.txt'), first.runners.replace(/(devbox-prive-2 \S+) online/, '$1 offline'));
    const r = await run(['phoibe/prive'], { fake });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /^systemctl disable --now actions\.runner\.phoibe-prive\.devbox-prive-2\.service$/m);
    assert.match(r.log, new RegExp(`^gh api -X DELETE repos/phoibe/prive/actions/runners/${id2}$`, 'm'));
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-prive-2', '.runner')), 'runner 2 installed again');
    assert.equal(factoryDev(r.runners).length, 2);
    assert.deepEqual(markers(fake), []);
    assert.deepEqual([readFileSync(join(one, '.runner')), readFileSync(join(one, 'runsvc.sh')), readFileSync(unit1), lineOf(r.runners, 'devbox-prive-1')], before);
    for (const line of r.log.split('\n').filter((l) => /rm |disable|DELETE/.test(l))) {
      assert.doesNotMatch(line, /devbox-prive-1\b|phoibe-prive-1\b/, line);
    }
  });

  test('a marker left beside a runner that is in fact online only loses the marker', async () => {
    const first = await run(['phoibe/prive']);
    writeFileSync(join(first.fake, 'runners', '.installing-phoibe-prive-2'), 'phoibe/prive devbox-prive-2\n');
    const r = await run(['phoibe/prive'], { fake: first.fake });
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.log, /DELETE|systemctl disable/);
    assert.ok(existsSync(join(r.fake, 'runners', 'phoibe-prive-2', '.runner')));
    assert.deepEqual(markers(r.fake), []);
    assert.equal(r.runners, first.runners);
  });

  test('a light runner cut before this version (no marker, no name, offline on GitHub) is removed and installed again', async () => {
    const first = await run(['phoibe/prive', '--leger']);
    rmSync(join(first.fake, 'runners', 'phoibe-prive-leger', '.runner'));
    const id = lineOf(first.runners, 'devbox-prive-leger').split(' ')[0];
    writeFileSync(join(first.fake, 'runners.txt'), first.runners.replace(/(devbox-prive-leger factory-leger) online/, '$1 offline'));
    const r = await run(['phoibe/prive', '--leger'], { fake: first.fake });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, new RegExp(`^gh api -X DELETE repos/phoibe/prive/actions/runners/${id}$`, 'm'));
    assert.match(r.log, /--name devbox-prive-leger --no-default-labels/);
    assert.match(r.runners, /^\d+ devbox-prive-leger factory-leger online$/m);
    assert.ok(existsSync(join(r.fake, 'runners', 'phoibe-prive-leger', '.runner')));
  });

  test('an offline light runner with no folder here is pruned on GitHub like a numbered one', async () => {
    const r = await run(['phoibe/prive', '--leger'], { runners: '121 devbox-prive-leger factory-leger offline\n' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.log, /^gh api -X DELETE repos\/phoibe\/prive\/actions\/runners\/121$/m);
    assert.match(r.runners, /^\d+ devbox-prive-leger factory-leger online$/m);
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
    const two = join(first.fake, 'runners', 'phoibe-prive-2');
    writeFileSync(join(two, '.runner'), '{\n  "agentName": "devbox-autre-9",\n  "gitHubUrl": "https://github.com/phoibe/autre"\n}\n');
    writeFileSync(join(first.fake, 'runners', '.installing-phoibe-prive-2'), 'phoibe/prive devbox-prive-2\n');
    writeFileSync(join(first.fake, 'runners.txt'), first.runners.replace(/(devbox-prive-2 \S+) online/, '$1 offline'));
    const r = await run(['phoibe/prive'], { fake: first.fake });
    assert.ok(existsSync(join(two, '.runner')), r.out);
    assert.doesNotMatch(r.log, /rm -rf \S*phoibe-prive-2$/m);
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
    if (folder === 'phoibe-prive-2') {
      rmSync(join(fake, 'runners', folder), { recursive: true });
      rmSync(join(fake, 'systemd', 'actions.runner.phoibe-prive.devbox-prive-2.service'));
      writeFileSync(join(fake, 'runners.txt'), first.runners.split('\n').filter((l) => !/ devbox-prive-2 /.test(l)).join('\n'));
    }
    mkdirSync(join(fake, 'runners', folder, 'bin'), { recursive: true });
    writeFileSync(join(fake, 'runners', folder, 'bin', 'Runner.Listener'), 'x');
    disk(72 * GB, 3 * GB, fake);
    return run(args, { fake });
  }

  for (const [what, folder, args] of [['numbered', 'phoibe-prive-2', ['phoibe/prive']], ['light', 'phoibe-prive-leger', ['phoibe/prive', '--leger']]]) {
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
    const r = await cutBeforeMarkers('phoibe-prive-2', ['phoibe/prive']);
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

  test('a runner beyond the two wanted that takes a job while the command runs is left alone', async () => {
    const fake = await threeRunners();
    // The job starts while the first free space reading is sent (the command waits for it).
    const hooks = join(fake, 'hooks');
    mkdirSync(hooks);
    writeFileSync(join(hooks, 'systemctl'), `#!/usr/bin/env bash\nif [ "$1" = start ] && [ "$2" = factory-dev-disk.service ]; then sed -i 's/^333 \\(.*\\) online$/333 \\1 online true/' "$FAKE/runners.txt"; fi\nexec ${STUBS}/systemctl "$@"\n`);
    chmodSync(join(hooks, 'systemctl'), 0o755);
    const r = await run(['phoibe/prive'], { fake, env: { PATH: `${hooks}:${STUBS}:/usr/bin:/bin` } });
    assert.equal(r.code, 0, r.out);
    assert.match(r.runners, /^333 devbox-prive-3 .* online true$/m);
    assert.ok(existsSync(join(fake, 'runners', 'phoibe-prive-3')));
    assert.doesNotMatch(r.log, /DELETE|disable --now/);
    assert.match(r.out, /devbox-prive-3 occupé par une tâche/);
  });

  test('a project named « X-leger » and project « X » never clean each other\'s half-installed runners', async () => {
    const first = await run(['phoibe/prive']);
    const fake = first.fake;
    const R = join(fake, 'runners');
    // Project « prive-leger »'s runner 1, install under way: its folder is the one « prive » would give a light runner 1.
    mkdirSync(join(R, 'phoibe-prive-leger-1', 'bin'), { recursive: true });
    writeFileSync(join(R, '.installing-phoibe-prive-leger-1'), 'phoibe/prive-leger devbox-prive-leger-1\n');
    // « prive »'s light runner 2, cut halfway: same folder and runner name as « prive-leger »'s runner 2.
    mkdirSync(join(R, 'phoibe-prive-leger-2', 'bin'), { recursive: true });
    writeFileSync(join(R, '.installing-phoibe-prive-leger-2'), 'phoibe/prive devbox-prive-leger-2\n');
    // Seen from « prive-leger » (its functions run directly: the fake GitHub only knows « prive »).
    const seen = await sourced(`REPO=phoibe/prive-leger; RUNNER_HOME=${R}; SCAN_DIRS=${join(fake, 'elsewhere')}; SYSTEMD_DIR=${join(fake, 'systemd')}; RUNNER_USER=factory-runner; RUNNER_LIST=''; PREFIX=devbox-prive-leger-; SLUG=phoibe-prive-leger; list_runners() { :; }; clean_half_installed`);
    assert.equal(seen.code, 0, seen.out);
    assert.ok(existsSync(join(R, 'phoibe-prive-leger-2', 'bin')), seen.out);
    assert.ok(existsSync(join(R, '.installing-phoibe-prive-leger-2')));
    assert.doesNotMatch(seen.out, /leger-2[^\n]*moitié/);
    assert.match(seen.out, /devbox-prive-leger-1[^\n]*moitié/, 'its own runner 1 does go');
    mkdirSync(join(R, 'phoibe-prive-leger-1', 'bin'), { recursive: true });
    writeFileSync(join(R, '.installing-phoibe-prive-leger-1'), 'phoibe/prive-leger devbox-prive-leger-1\n');
    // Seen from « prive »: its own light runner 2 goes, « prive-leger »'s runner 1 stays.
    const mine = await run(['phoibe/prive'], { fake });
    assert.equal(mine.code, 0, mine.out);
    assert.ok(existsSync(join(R, 'phoibe-prive-leger-1', 'bin')), mine.out);
    assert.ok(existsSync(join(R, '.installing-phoibe-prive-leger-1')));
    assert.doesNotMatch(mine.out, /prive-leger-1[^\n]*moitié/);
    assert.match(mine.out, /devbox-prive-leger-2[^\n]*moitié/);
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
    assert.deepEqual(Object.keys(body).sort(), ['at', 'free']);
    assert.ok(Number.isInteger(body.at));
  });

  test('a reading the reporter cannot understand is never published', async () => {
    const first = await run(['phoibe/prive']);
    assert.ok(existsSync(join(first.fake, 'lib', 'disk-report.sh')), 'the reporter was written');
    writeFileSync(join(first.fake, 'df'), 'abc 1x\n');
    const r = await runReporter(first.fake);
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.log, /variable set/);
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
    assert.equal(factoryDev(r.runners).length, 2);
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

  test('without a project name, it lists the private factory projects to pick from', async () => {
    const r = await run([], { answers: ['1'] });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /1\) prive/);
    assert.doesNotMatch(r.out, /\) autre/);
    assert.equal(factoryDev(r.runners).length, 2);
  });
});

test('the browser libraries installed on the server match the Playwright version of the factory', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.match(readFileSync(SCRIPT, 'utf8'), new RegExp(`^PLAYWRIGHT_VERSION=${pkg.devDependencies.playwright.replace(/\./g, '\\.')}$`, 'm'));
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

test('the French guide tells the machine is reserved for one pass at a time, and how to see who holds it', () => {
  const guide = readFileSync('docs/serveur-de-dev.md', 'utf8');
  const [owner, tech = ''] = guide.split('## Pour la technique');
  const at = owner.indexOf('## Un passage de contrôles à la fois');
  assert.ok(at > 0 && at < owner.indexOf('## Questions fréquentes'), 'the section comes before « Questions fréquentes »');
  const turn = owner.slice(at, owner.indexOf('## Questions fréquentes')).replace(/\s+/g, ' ');
  assert.match(turn, /Réserver le serveur de dev pendant les contrôles/);
  assert.match(turn, /Nuit des suites de branche/);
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
