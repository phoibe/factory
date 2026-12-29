import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { retryable, retryPass, flakyLabels, verdict, summary } from '../scripts/checks.mjs';
import { fromJobOutput } from '../scripts/lib/job-output.mjs';

test('only a red check that runs something is retried', () => {
  assert.deepEqual(retryable([
    { label: 'Fiche stack', status: 'fail' },
    { label: 'Tests', status: 'fail', run: ['x'] },
    { label: 'Lint', status: 'missing' },
    { label: 'Build', status: 'elsewhere', run: ['x'] },
    { label: 'Types', status: 'pass', run: ['x'] },
  ]), [1]);
});

test('green on the retry is unstable, red again stays red', () => {
  const results = [
    { label: 'Fiche stack', status: 'fail' },
    { label: 'Tests', status: 'fail', run: ['t'] },
    { label: 'Types', status: 'pass', run: ['y'] },
    { label: 'Build', status: 'fail', run: ['b'] },
  ];
  const calls = [];
  const out = retryPass(results, (r) => { calls.push(r.label); return r.label === 'Tests' ? 'pass' : 'fail'; });
  assert.deepEqual(calls, ['Tests', 'Build']);
  assert.deepEqual(out.map((r) => r.status), ['fail', 'flaky', 'pass', 'fail']);
  assert.equal(results[1].status, 'fail', 'the first pass is not changed in place');
  assert.deepEqual(flakyLabels(out), ['Tests']);
});

test('an unstable check does not turn the checks red', () => {
  assert.equal(verdict([{ status: 'flaky' }, { status: 'pass' }]), 'pass');
  assert.equal(verdict([{ status: 'flaky' }, { status: 'fail' }]), 'fail');
});

test('the table says « instable », neither ✅ nor ❌', () => {
  const s = summary([{ label: 'Tests', status: 'flaky' }]);
  assert.match(s, /\| Tests \| 🔁 instable/);
  assert.doesNotMatch(s, /[✅❌]/);
});

const script = new URL('../scripts/checks.mjs', import.meta.url).pathname;
// A project whose only enabled check is `npm test`, with the given script.
function project(testScript) {
  const dir = mkdtempSync(join(tmpdir(), 'checks-retry-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'p', private: true, scripts: { test: testScript } }));
  const only = { typecheck: false, lint: false, test: true, build: false, a11y: false, e2e: false, audit: false };
  writeFileSync(join(dir, 'rules.json'), JSON.stringify({ checks: only }));
  return dir;
}
function run(dir, extra, tag) {
  const out = join(dir, `${tag}-output.txt`);
  const sum = join(dir, `${tag}-summary.md`);
  writeFileSync(out, '');
  writeFileSync(sum, '');
  const r = spawnSync(process.execPath, [script, dir, '--config', join(dir, 'rules.json'), ...extra], { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: sum, GITHUB_OUTPUT: out } });
  return { status: r.status, output: readFileSync(out, 'utf8'), summary: readFileSync(sum, 'utf8'), log: r.stdout + r.stderr };
}
const failsOnce = `node -e "const f=require('fs');if(f.existsSync('ran-once'))process.exit(0);f.writeFileSync('ran-once','');process.exit(1)"`;
const flakyLine = (output) => output.split('\n').find((l) => l.startsWith('flaky='));

test('command line: a test red once then green ends green, with the unstable check named', () => {
  const dir = project(failsOnce);
  const results = join(dir, 'results.json');
  const first = run(dir, ['--results', results], 'first');
  assert.equal(first.status, 0, first.log);
  assert.match(first.output, /^retry=true$/m);
  assert.match(first.output, /^done=true$/m);
  assert.equal(first.summary, '');
  assert.ok(JSON.parse(readFileSync(results, 'utf8')).results.some((r) => r.label === 'Tests' && r.status === 'fail' && r.run));
  const second = run(dir, ['--retry', results], 'second');
  assert.equal(second.status, 0, second.log);
  assert.match(second.log, /::group::Tests \(relance\)/);
  assert.deepEqual(JSON.parse(fromJobOutput(flakyLine(second.output).slice('flaky='.length))), ['Tests']);
  assert.match(second.output, /^done=true$/m);
  assert.match(second.summary, /instable/);
});

test('command line: red twice stays red', () => {
  const dir = project('exit 1');
  const results = join(dir, 'results.json');
  const first = run(dir, ['--results', results], 'first');
  assert.equal(first.status, 0, first.log);
  assert.match(first.output, /^retry=true$/m);
  const second = run(dir, ['--retry', results], 'second');
  assert.equal(second.status, 1);
  assert.equal(flakyLine(second.output), undefined);
  assert.match(second.summary, /❌/);
});

// Security pass #990: the results wait in a file the tested code can reach, so a red verdict of the factory's own search
// (no command to run again) is final at once: it never waits for the re-run.
test('command line: a red verdict that has no command to run again ends the first pass red, even beside a red test', () => {
  const dir = project(failsOnce);
  writeFileSync(join(dir, 'CLAUDE.md'), 'ligne\n'.repeat(2000));
  const first = run(dir, ['--results', join(dir, 'results.json')], 'first');
  assert.equal(first.status, 1, first.log);
  assert.doesNotMatch(first.output, /retry=true/);
});

test('command line: without --results nothing is retried', () => {
  const dir = project(failsOnce);
  const plain = run(dir, [], 'plain');
  assert.equal(plain.status, 1);
  assert.doesNotMatch(plain.output, /retry=true/);
  assert.match(plain.summary, /❌/);
});

test('the checks job backstop never goes past the 360 minutes GitHub allows a job', async () => {
  const { checksJobMinutes, checksTimeoutMs } = await import('../scripts/relay/shared.mjs');
  assert.equal(checksJobMinutes(30), 70);
  assert.equal(checksJobMinutes(180), 360);
  // A job GitHub killed at its limit is read as the time limit, not as a run replaced by a newer one.
  for (const minutes of [5, 30, 175, 180]) assert.ok(checksTimeoutMs(minutes) < checksJobMinutes(minutes) * 60_000);
  assert.ok(checksTimeoutMs(180) <= 360 * 60_000 - 60_000);
});

// Issue #740: on the dev server the job also waits for the machine before its passes, never counted in the passes' own
// limits: its backstop adds that wait. Issue #792: the line has no limit of its own, so the backstop is a day.
test('the checks job backstop on the dev server adds the wait for the machine', async () => {
  const { checksWaitJobMinutes, MACHINE_LINE_MINUTES } = await import('../scripts/relay/shared.mjs');
  assert.equal(MACHINE_LINE_MINUTES, 1440);
  assert.equal(checksWaitJobMinutes(30), 1520);
  assert.equal(checksWaitJobMinutes(180), 1810);
});
