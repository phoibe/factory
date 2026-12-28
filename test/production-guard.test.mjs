import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FINGERPRINT, PRODUCTION_SCRIPT, installGuard, read, through } from './production-guard.mjs';

// Issue #976: on the production server, a project's key only delivers that project.
const key = (c) => `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${c.repeat(43)}`;
const KEY = key('P'), OTHER = key('Q');
const server = (keys) => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-prod-'));
  if (keys !== undefined) { mkdirSync(join(dir, '.ssh')); writeFileSync(join(dir, '.ssh', 'authorized_keys'), keys); }
  return dir;
};
const keys = (dir) => read(join(dir, '.ssh', 'authorized_keys'));
const list = (dir) => read(join(dir, '.factory', 'garde-fou.liste'));
const files = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile()).sort();
const state = (dir) => files(dir).map((f) => `${f}\n${read(join(dir, f))}`);
const LINE = `restrict,command="~/.factory/garde-fou 4242" ${KEY} factory-ml-4242`;

test('the first install adds the guard, its list and one line behind the guard; a second run changes nothing', () => {
  const dir = server();
  const r = installGuard(dir, { key: KEY });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(files(dir), ['.factory/garde-fou', '.factory/garde-fou.liste', '.ssh/authorized_keys']);
  assert.equal(keys(dir), `${LINE}\n`);
  assert.equal(statSync(join(dir, '.factory', 'garde-fou')).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, '.ssh', 'authorized_keys')).mode & 0o077, 0);
  const before = state(dir);
  assert.equal(installGuard(dir, { key: KEY }).code, 0);
  assert.deepEqual(state(dir), before);
});

test('the guard lets through the exact deliveries of its project and nothing else', () => {
  const dir = server();
  const [mine, theirs] = ['mine', 'theirs'].map((n) => { const p = join(dir, n); execFileSync('git', ['init', '-q', '--bare', `${p}.git`]); writeFileSync(`${p}-version`, `version ${n}\n`); return { repository: `${p}.git`, versionFile: `${p}-version` }; });
  assert.equal(installGuard(dir, { key: KEY, ...mine }).code, 0);
  assert.equal(installGuard(dir, { id: 7, key: OTHER, ...theirs }).code, 0);
  assert.equal(through(dir, KEY, `cat ${mine.versionFile}`).out, 'version mine\n');
  assert.equal(through(dir, OTHER, `cat ${theirs.versionFile}`).out, 'version theirs\n');
  assert.equal(through(dir, KEY, `git-upload-pack '${mine.repository}'`, '0000').code, 0);
  for (const command of [null, '', 'id', 'sh', 'touch hacked', `cat ${mine.versionFile} /etc/passwd`, `cat  ${mine.versionFile}`, `cat ${mine.versionFile}; touch hacked`, `cat ${mine.versionFile}\ntouch hacked`,
    `cat ${theirs.versionFile}`, `git-upload-pack '${theirs.repository}'`, `git-receive-pack '${theirs.repository}'`, `git-receive-pack '${mine.repository}' x`, `git-receive-pack --help '${mine.repository}'`, 'cat *']) {
    const r = through(dir, KEY, command, '0000');
    assert.equal(r.code, 42, String(command));
    assert.equal(r.out, '', String(command));
  }
  assert.ok(!files(dir).includes('hacked'));
});

test('a real push goes through the guard to its own repository, and to no other', () => {
  const dir = server();
  const work = mkdtempSync(join(tmpdir(), 'factory-work-'));
  const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: work, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, GIT_SSH: join(work, 'ssh') } });
  for (const n of ['mine', 'theirs']) execFileSync('git', ['init', '-q', '--bare', join(dir, `${n}.git`)]);
  assert.equal(installGuard(dir, { key: KEY, repository: `${dir}/mine.git`, versionFile: `${dir}/v` }).code, 0);
  writeFileSync(join(work, 'ssh'), `#!/bin/bash\n[ "$1" != -G ] || exit 1\nSSH_ORIGINAL_COMMAND="\${!#}" exec sh -c '~/.factory/garde-fou 4242'\n`, { mode: 0o755 });
  git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'x');
  const pushed = git('push', `deploy@prod.example:${dir}/mine.git`, 'HEAD:refs/heads/main');
  assert.equal(pushed.status, 0, pushed.stderr);
  assert.match(git('ls-remote', `deploy@prod.example:${dir}/mine.git`).stdout, /refs\/heads\/main/);
  assert.notEqual(git('push', `deploy@prod.example:${dir}/theirs.git`, 'HEAD:refs/heads/main').status, 0);
});

test('a free session of the same key is replaced, never doubled; the dated copy holds the old content', () => {
  const old = `restrict,pty ${KEY} factory-ml-4242\nssh-rsa AAAAowner pierre`; // no line break at its end
  const dir = server(old);
  assert.equal(installGuard(dir, { key: KEY }).code, 0);
  assert.equal(keys(dir), `ssh-rsa AAAAowner pierre\n${LINE}\n`);
  const copies = files(dir).filter((f) => /authorized_keys\..*\d{8}/.test(f));
  assert.equal(copies.length, 1);
  assert.equal(read(join(dir, copies[0])), old);
  // Another version file: the list changes, after its own copy.
  const listed = list(dir);
  assert.equal(installGuard(dir, { key: KEY, versionFile: '/srv/autre' }).code, 0);
  assert.equal(list(dir), '4242 /srv/mon-appli.git /srv/autre\n');
  assert.equal(read(join(dir, files(dir).find((f) => /liste\..*\d{8}/.test(f)))), listed);
});

test('a copy that fails changes nothing', () => {
  const dir = server(`restrict,pty ${KEY} factory-ml-4242\n`);
  // Its « cat » fails: the copy cannot be made.
  const bin = mkdtempSync(join(tmpdir(), 'factory-bin-'));
  writeFileSync(join(bin, 'cat'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const r = installGuard(dir, { key: KEY, env: { PATH: `${bin}:${join(import.meta.dirname, 'fixtures/fake-production')}:/usr/bin:/bin` } });
  assert.equal(r.code, 45, r.out);
  assert.equal(keys(dir), `restrict,pty ${KEY} factory-ml-4242\n`);
  assert.equal(list(dir), '');
});

test('an administrator account is refused, nothing written', () => {
  for (const env of [{ FAKE_PROD_UID: '0' }, { FAKE_PROD_GROUPS: 'deploy sudo' }, { FAKE_PROD_GROUPS: 'deploy docker lxd' }, { FAKE_PROD_SUDO: '0' }]) {
    const dir = server();
    const r = installGuard(dir, { key: KEY, env });
    assert.equal(r.code, 41, JSON.stringify(env));
    assert.match(r.out, /administrateur/);
    assert.deepEqual(files(dir), []);
  }
});

test('a Docker account is accepted behind the guard, and the owner is told', () => {
  const dir = server();
  const r = installGuard(dir, { key: KEY, env: { FAKE_PROD_GROUPS: 'deploy docker' } });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Docker/);
  assert.equal(keys(dir), `${LINE}\n`);
  assert.doesNotMatch(installGuard(server(), { key: KEY }).out, /Docker/);
});

test('a fingerprint other than the one read on the server itself stops everything', () => {
  const dir = server();
  for (const env of [{ FAKE_PROD_FINGERPRINT: 'SHA256:une-autre' }, { FAKE_PROD_FINGERPRINT: `${FINGERPRINT}x` }]) assert.equal(installGuard(dir, { key: KEY, env }).code, 43);
  assert.deepEqual(files(dir), []);
});

test('a paste cut before its end, or a fingerprint that cannot be read on the server, adds nothing', () => {
  const bin = mkdtempSync(join(tmpdir(), 'factory-bin-'));
  writeFileSync(join(bin, 'ssh-keygen'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const env = { PATH: `${bin}:${join(import.meta.dirname, 'fixtures/fake-production')}:/usr/bin:/bin` };
  for (const options of [{ fingerprint: '' }, { env }, { fingerprint: '', env }, { versionFile: '' }]) {
    const dir = server();
    assert.equal(installGuard(dir, { key: KEY, ...options }).code, 43, JSON.stringify(options));
    assert.deepEqual(files(dir), []);
  }
});

test('a guard of another shape is left alone, and the owner is shown what to add to it', () => {
  const byLine = server(), byFile = server(), inPlace = server();
  mkdirSync(join(byLine, '.ssh')); writeFileSync(join(byLine, '.ssh', 'authorized_keys'), `restrict,command="git-shell -c x" ${OTHER} autre\n`);
  mkdirSync(join(byFile, '.ssh')); mkdirSync(join(byFile, 'bin'));
  writeFileSync(join(byFile, 'bin', 'garde'), '#!/bin/sh\ncase $SSH_ORIGINAL_COMMAND in git-receive-pack*) ;; esac\n');
  writeFileSync(join(byFile, '.ssh', 'authorized_keys'), `restrict,command="${byFile}/bin/garde" ${OTHER} autre`); // no line break at its end
  mkdirSync(join(inPlace, '.factory')); writeFileSync(join(inPlace, '.factory', 'garde-fou'), '#!/bin/sh\n');
  for (const dir of [byLine, byFile, inPlace]) {
    const before = state(dir);
    const r = installGuard(dir, { key: KEY });
    assert.equal(r.code, 44, r.out);
    assert.deepEqual(state(dir), before);
    for (const shown of [`git-receive-pack '/srv/mon-appli.git'`, `git-upload-pack '/srv/mon-appli.git'`, 'cat /srv/mon-appli/VERSION', KEY]) assert.ok(r.out.includes(shown), shown);
  }
});

test('a forced command that is no guard (a backup) does not stop the install', () => {
  const dir = server(`restrict,command="borg serve" ${OTHER} sauvegarde\n`);
  assert.equal(installGuard(dir, { key: KEY }).code, 0);
  assert.equal(keys(dir), `restrict,command="borg serve" ${OTHER} sauvegarde\n${LINE}\n`);
});

test('the repository of another project of the list is refused', () => {
  const dir = server();
  installGuard(dir, { id: 7, key: OTHER });
  const before = state(dir);
  assert.equal(installGuard(dir, { key: KEY, versionFile: '/srv/x' }).code, 46);
  assert.deepEqual(state(dir), before);
});

test('the script can be pasted between two single quotes', () => {
  assert.ok(PRODUCTION_SCRIPT.length > 500);
  assert.ok(!PRODUCTION_SCRIPT.includes("'"));
});

test('a folder where nothing can be written ends as a failure', { skip: process.getuid() === 0 && 'root writes everywhere' }, () => {
  const dir = server();
  chmodSync(dir, 0o500);
  assert.equal(installGuard(dir, { key: KEY }).code, 45);
});
