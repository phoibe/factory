// Issue #674: the end of an agent run takes off its lock (factory:running) by itself, at the Stop hook, instead of
// counting on the agent's memory. Only when the card is at rest: a Stop is not always the end of the run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { atRest, releaseRun, runFrom } from '../agent/scripts/release.mjs';

const RUNNING = 'factory:running';

test('atRest: the card waits for the owner or for the checks, with no agent at work', () => {
  const rest = [
    [{ stage: 'question', issueLabels: ['factory:feature', 'factory:building', RUNNING] }, 'a question is always one answer'],
    [{ stage: 'update-branch', issueLabels: ['factory:feature', 'factory:building', RUNNING], prLabels: ['factory:acceptance', RUNNING] }, 'issue #674: PR in recette'],
    [{ stage: 'build', issueLabels: ['factory:feature', 'factory:building'], prLabels: ['factory:checks', RUNNING] }, 'PR handed to its checks'],
    [{ stage: 'build', issueLabels: ['factory:feature', 'factory:building'], prLabels: ['factory:visual-review'] }, 'captures to look at'],
    [{ stage: 'build', issueLabels: ['factory:feature', 'factory:building', 'factory:blocked', RUNNING] }, 'blocked on a question'],
    [{ stage: 'feedback', issueLabels: ['factory:feature', 'factory:close', RUNNING] }, 'asks the factory to close'],
    [{ stage: 'grilling', issueLabels: ['factory:feature', 'factory:grilling', RUNNING] }, 'questions published'],
    [{ stage: 'spec', issueLabels: ['factory:feature', 'factory:spec-review', RUNNING] }, 'spec published'],
  ];
  for (const [card, why] of rest) assert.equal(atRest(card), true, why);
  const busy = [
    [{ stage: 'build', issueLabels: ['factory:feature', 'factory:building', RUNNING] }, 'a build with no PR yet'],
    [{ stage: 'fix-checks', issueLabels: ['factory:feature', 'factory:building', RUNNING], prLabels: ['factory:fixing', RUNNING] }, 'a fix under way'],
    [{ stage: 'update-branch', issueLabels: null, prLabels: ['factory:fixing', RUNNING] }, 'a branch update not handed back'],
    [{ stage: 'build', issueLabels: ['factory:feature', 'factory:building', RUNNING], prLabels: [RUNNING] }, 'a PR at no step yet'],
    [{ stage: 'build', issueLabels: null, prLabels: null }, 'nothing could be read'],
  ];
  for (const [card, why] of busy) assert.equal(atRest(card), false, why);
});

test('runFrom reads the run of the session journal, with its stage', () => {
  const text = [JSON.stringify({ t: '1', kind: 'run', stage: 'update-branch', repo: 'o/r', issue: 562, pr: 570 }), '{bad', JSON.stringify({ t: '2', kind: 'skill', name: 'x' })].join('\n');
  assert.deepEqual(runFrom(text), { repo: 'o/r', stage: 'update-branch', issue: 562, pr: 570 });
  assert.equal(runFrom(JSON.stringify({ kind: 'skill' })), null);
  assert.equal(runFrom(''), null);
});

// A fake `gh api`: cards by number, open PRs; every DELETE recorded.
function fakeGh({ cards, pulls = [] }) {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    const path = args.find((a) => /^repos\//.test(a));
    if (args.includes('DELETE')) {
      const n = Number(/issues\/(\d+)\/labels/.exec(path)[1]);
      cards[n] = cards[n].filter((l) => l !== RUNNING);
      return '';
    }
    let m = /issues\/(\d+)$/.exec(path);
    if (m) {
      if (!cards[m[1]]) throw new Error('HTTP 404');
      return JSON.stringify({ number: Number(m[1]), labels: cards[m[1]].map((name) => ({ name })) });
    }
    if (/\/pulls\?/.test(path)) return JSON.stringify(pulls);
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  return { gh, calls, deleted: () => calls.filter((a) => a.includes('DELETE')).map((a) => Number(/issues\/(\d+)\//.exec(a.find((x) => /^repos\//.test(x)))[1])) };
}

test('releaseRun takes the lock off the issue and the PR once the card is at rest (issue #674)', () => {
  const f = fakeGh({ cards: { 562: ['factory:feature', 'factory:building', RUNNING], 570: ['factory:acceptance', RUNNING] } });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'update-branch', issue: 562, pr: 570 }, f.gh), [562, 570]);
  assert.deepEqual(f.deleted(), [562, 570]);
});

test('releaseRun finds the PR of a build run on its own, and keeps the lock of a run still at work', () => {
  const pulls = [{ number: 9, body: 'Closes #3', head: { ref: 'claude/issue-3-x' } }, { number: 12, body: 'Closes #4', head: { ref: 'claude/issue-4-y' } }];
  const handed = fakeGh({ cards: { 4: ['factory:feature', 'factory:building', RUNNING], 12: ['factory:checks'] }, pulls });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'build', issue: 4, pr: null }, handed.gh), [4]);
  const busy = fakeGh({ cards: { 4: ['factory:feature', 'factory:building', RUNNING] }, pulls: [] });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'build', issue: 4, pr: null }, busy.gh), []);
  assert.deepEqual(busy.deleted(), []);
});

test('releaseRun is silent when GitHub fails', () => {
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'question', issue: 4 }, () => { throw new Error('gh: not found'); }), []);
  assert.deepEqual(releaseRun(null, () => ''), []);
});

// The Stop hook itself (gate.mjs), with a `gh` on the PATH that logs its calls.
function hookDir({ stage, built = false }) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-release-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const log = join(dir, 'gh.log');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$@" >> "${log}"
case "$*" in
  *DELETE*) exit 0 ;;
  *issues/562) echo '{"number":562,"labels":[{"name":"factory:feature"},{"name":"factory:building"},{"name":"factory:running"}]}' ;;
  *issues/570) echo '{"number":570,"labels":[{"name":"factory:acceptance"},{"name":"factory:running"}]}' ;;
  *) echo '[]' ;;
esac
`);
  chmodSync(join(bin, 'gh'), 0o755);
  const session = `s${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  mkdirSync(join(dir, '.factory/journal'), { recursive: true });
  writeFileSync(join(dir, '.factory/journal', `${session}.jsonl`), `${JSON.stringify({ t: '1', kind: 'run', stage, repo: 'o/r', issue: 562, pr: 570 })}\n`);
  if (built) {
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
    git('init', '-q');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'base');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    writeFileSync(join(dir, 'page.tsx'), 'export {};\n');
  }
  const stop = () => spawnSync(process.execPath, [new URL('../agent/scripts/gate.mjs', import.meta.url).pathname], {
    input: JSON.stringify({ hook_event_name: 'Stop', session_id: session, cwd: dir }), encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: dir, GIT_CEILING_DIRECTORIES: tmpdir() } });
  const calls = () => { try { return readFileSync(log, 'utf8'); } catch { return ''; } };
  return { stop, calls };
}

test('the Stop hook takes off the lock of a run whose card is at rest (issue #674)', () => {
  const h = hookDir({ stage: 'update-branch' });
  const res = h.stop();
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '');
  assert.match(h.calls(), /DELETE repos\/o\/r\/issues\/562\/labels\/factory:running/);
  assert.match(h.calls(), /DELETE repos\/o\/r\/issues\/570\/labels\/factory:running/);
});

test('a Stop sent back by the journal lock takes nothing off', () => {
  const h = hookDir({ stage: 'build', built: true });
  const res = h.stop();
  assert.equal(JSON.parse(res.stdout || '{}').decision, 'block', res.stdout + res.stderr);
  assert.doesNotMatch(h.calls(), /DELETE/);
});

// Issue #674, the other steps exposed to the same oversight: every run that hands its PR back to the checks (a build,
// a fix, a branch update…) is reminded, at its end, to take off its lock. screenshots.md and stack.md are parts of
// another step, whose own text ends the run.
test('every step that hands a PR to its checks ends by taking off factory:running', () => {
  const dir = new URL('../agent/stages/', import.meta.url);
  const parts = ['screenshots.md', 'stack.md'];
  const steps = readdirSync(dir).filter((f) => f.endsWith('.md') && !parts.includes(f) && readFileSync(new URL(f, dir), 'utf8').includes('`factory:checks`'));
  assert.ok(steps.length >= 10, steps.join(', '));
  for (const f of steps) assert.match(readFileSync(new URL(f, dir), 'utf8'), /termine le run comme le dit AGENT\.md : en dernier, retire `factory:running`/, f);
});
