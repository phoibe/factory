// The production server's side of a deployment (issue #976): the real script of scripts/factory.sh and the real guard it
// installs, run in a folder that stands for the home of the production account.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const FINGERPRINT = 'SHA256:empreinte-de-test';
export const PRODUCTION_SCRIPT = execFileSync('bash', ['-c', `FACTORY_SH_TEST=1 . ${resolve('scripts/factory.sh')}; printf %s "$PRODUCTION_SCRIPT"`], { encoding: 'utf8' });
const PATH = `${resolve('test/fixtures/fake-production')}:/usr/bin:/bin`;

/** Runs the script the owner's « oui » runs: { code, out }. */
export function installGuard(dir, { id = 4242, key, repository = '/srv/mon-appli.git', versionFile = '/srv/mon-appli/VERSION', fingerprint = FINGERPRINT, env = {} }) {
  const r = spawnSync('sh', ['-c', PRODUCTION_SCRIPT, 'factory', String(id), key.split(' ')[1], repository, versionFile, fingerprint], { encoding: 'utf8', env: { HOME: dir, PATH, ...env } });
  return { code: r.status, out: r.stdout + r.stderr };
}

/** What sshd does for a key: runs the forced command of its line, the client's command in SSH_ORIGINAL_COMMAND. */
export function through(dir, key, command, input = '') {
  const line = readFileSync(join(dir, '.ssh', 'authorized_keys'), 'utf8').split('\n').find((l) => l.includes(key));
  const forced = line.match(/^restrict,command="([^"]*)" /)[1];
  const r = spawnSync('sh', ['-c', forced], { cwd: dir, input, encoding: 'utf8', env: { HOME: dir, PATH, ...(command === null ? {} : { SSH_ORIGINAL_COMMAND: command }) } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

export const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '');
