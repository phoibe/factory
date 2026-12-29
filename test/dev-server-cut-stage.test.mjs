// Issue #748 scope check: a code runner's install cut after its registration, while its folder still waits in the
// shared copy's stage, must be redone in its own folder even when the stage is under a scanned folder (/home, as by
// default: DEV_SERVER_SHARED=/home/factory-runner-software and DEV_SERVER_SCAN=/home /root /opt). Nothing under the
// shared copy's folder is ever taken for a runner, and a stage left by a cut run goes at the start of every run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve('scripts/dev-server.sh');
const STUBS = resolve('test/fixtures/fake-dev-server');

function run(fake, env) {
  writeFileSync(join(fake, 'log'), '');
  const fullEnv = { PATH: `${join(fake, 'wrap')}:${STUBS}:/usr/bin:/bin`, HOME: fake, FAKE: fake, DEV_SERVER_ROOT: join(fake, 'runners'), DEV_SERVER_KEY_ROOT: join(fake, 'key-runners'), DEV_SERVER_SYSTEMD: join(fake, 'systemd'), DEV_SERVER_CACHE: join(fake, 'cache'), DEV_SERVER_LIB: join(fake, 'lib'), DEV_SERVER_STATE: join(fake, 'state'), DEV_SERVER_RUN: join(fake, 'run'), DEV_SERVER_POLL_SECONDS: '0', DEV_SERVER_PROC: join(fake, 'proc'), ...env };
  return new Promise((done) => {
    const child = execFile('bash', [SCRIPT, 'phoibe/prive'], { env: fullEnv, encoding: 'utf8', timeout: 240_000 }, (err, out, stderr) => {
      done({ code: err ? err.code : 0, out: `${out}${stderr}` });
    });
    child.stdin.end('');
  });
}

for (const [title, scanned] of [['shared copy outside the scanned folders (control)', false], ['shared copy under a scanned folder (/home, the default)', true]]) {
  test(`a code runner added alone and cut between its registration and its move into place is put back in its own folder: ${title}`, async () => {
    const fake = mkdtempSync(join(tmpdir(), 'dev-server-cut-'));
    writeFileSync(join(fake, 'runners.txt'), '');
    mkdirSync(join(fake, 'systemd'), { recursive: true });
    mkdirSync(join(fake, 'elsewhere'), { recursive: true });
    mkdirSync(join(fake, 'home'), { recursive: true });
    // The final move of add_runner (one rename of <stage>/runner to phoibe-prive-1, from the folder of the runners)
    // fails once: the run stops there, as a Ctrl-C or a lost connection at that moment would stop it.
    mkdirSync(join(fake, 'wrap'));
    writeFileSync(join(fake, 'wrap', 'perl'), `#!/usr/bin/env bash\nif [ -f "$FAKE/cut" ] && [ "$3" = -- ] && [[ "$4" == */.stage/*/runner ]] && [ "$5" = phoibe-prive-1 ]; then rm -f "$FAKE/cut"; exit 1; fi\nexec /usr/bin/perl "$@"\n`, { mode: 0o755 });
    const shared = scanned ? join(fake, 'home', 'factory-runner-software') : join(fake, 'shared');
    const env = { DEV_SERVER_SHARED: shared, DEV_SERVER_SCAN: `${join(fake, 'elsewhere')} ${join(fake, 'home')}` };
    const install = await run(fake, env);
    assert.equal(install.code, 0, install.out);
    // Runner 1 is gone (folder, service, GitHub entry): the relaunch adds it alone, and is cut at its final move.
    rmSync(join(fake, 'runners', 'phoibe-prive-1'), { recursive: true });
    for (const f of readdirSync(join(fake, 'systemd'))) if (f.endsWith('-prive-1.service')) rmSync(join(fake, 'systemd', f));
    writeFileSync(join(fake, 'runners.txt'), readFileSync(join(fake, 'runners.txt'), 'utf8').split('\n').filter((l) => !/ \S+-prive-1 /.test(l)).join('\n'));
    writeFileSync(join(fake, 'cut'), '');
    const first = await run(fake, env);
    assert.notEqual(first.code, 0, first.out);
    assert.ok(!existsSync(join(fake, 'cut')), 'the cut did happen');
    // Registered on GitHub but never started: GitHub lists it offline.
    writeFileSync(join(fake, 'runners.txt'), readFileSync(join(fake, 'runners.txt'), 'utf8').replace(/^(\d+ \S+-prive-1 \S+) online/m, '$1 offline'));
    const second = await run(fake, env);
    assert.equal(second.code, 0, second.out);
    const dir = join(fake, 'runners', 'phoibe-prive-1');
    const units = readdirSync(join(fake, 'systemd')).filter((f) => f.endsWith('-prive-1.service')).map((f) => readFileSync(join(fake, 'systemd', f), 'utf8'));
    assert.ok(existsSync(join(dir, '.runner')), `runner 1 has no folder of its own after the relaunch\n${second.out}\nunits: ${units.join('\n')}`);
    assert.ok(units.every((u) => !u.includes('/.stage/')), `runner 1's service starts it from the shared copy's stage (root's only)\n${units.join('\n')}\n${second.out}`);
  });
}

test('a stage left by a cut run is cleaned by the next run, even one that adds nothing', async () => {
  const fake = mkdtempSync(join(tmpdir(), 'dev-server-cut-'));
  writeFileSync(join(fake, 'runners.txt'), '');
  mkdirSync(join(fake, 'systemd'), { recursive: true });
  mkdirSync(join(fake, 'home'), { recursive: true });
  const shared = join(fake, 'home', 'factory-runner-software');
  const env = { DEV_SERVER_SHARED: shared, DEV_SERVER_SCAN: join(fake, 'home') };
  const install = await run(fake, env);
  assert.equal(install.code, 0, install.out);
  const left = join(shared, '.stage', 'tmp.cut', 'runner');
  mkdirSync(left, { recursive: true });
  writeFileSync(join(left, '.runner'), '{}');
  const again = await run(fake, env);
  assert.equal(again.code, 0, again.out);
  assert.ok(!existsSync(join(shared, '.stage')), `the stage left by a cut run is still there\n${again.out}`);
});
