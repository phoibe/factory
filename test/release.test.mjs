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
  for (const [card, why] of rest) assert.equal(atRest({ ...card, handedBack: true }), true, why);
  const busy = [
    [{ stage: 'build', issueLabels: ['factory:feature', 'factory:building', RUNNING] }, 'a build with no PR yet'],
    [{ stage: 'fix-checks', issueLabels: ['factory:feature', 'factory:building', RUNNING], prLabels: ['factory:fixing', RUNNING] }, 'a fix under way'],
    [{ stage: 'update-branch', issueLabels: null, prLabels: ['factory:fixing', RUNNING] }, 'a branch update not handed back'],
    [{ stage: 'build', issueLabels: ['factory:feature', 'factory:building', RUNNING], prLabels: [RUNNING] }, 'a PR at no step yet'],
    [{ stage: 'build', issueLabels: null, prLabels: null }, 'nothing could be read'],
  ];
  for (const [card, why] of busy) assert.equal(atRest({ ...card, handedBack: true }), false, why);
  // A Stop before the agent handed anything back since its lock: the card only looks at rest (review of #674).
  for (const [card, why] of rest.slice(1)) assert.equal(atRest({ ...card, handedBack: false }), false, `not handed back: ${why}`);
  assert.equal(atRest({ stage: 'question', issueLabels: [RUNNING], handedBack: false }), true, 'a question needs no hand-over');
});

test('runFrom reads the run of the session journal, with its stage', () => {
  const text = [JSON.stringify({ t: '1', kind: 'run', stage: 'update-branch', repo: 'o/r', issue: 562, pr: 570 }), '{bad', JSON.stringify({ t: '2', kind: 'skill', name: 'x' })].join('\n');
  assert.deepEqual(runFrom(text), { repo: 'o/r', stage: 'update-branch', issue: 562, pr: 570 });
  assert.equal(runFrom(JSON.stringify({ kind: 'skill' })), null);
  assert.equal(runFrom(''), null);
});

test('runFrom takes the last run of the journal, like the gate', () => {
  const text = [JSON.stringify({ t: '1', kind: 'run', stage: 'grilling', repo: 'o/r', issue: 5 }), JSON.stringify({ t: '2', kind: 'run', stage: 'spec', repo: 'o/r', issue: 5 })].join('\n');
  assert.equal(runFrom(text).stage, 'spec');
});

const at = (hhmm) => `2026-12-02T${hhmm}:00Z`;
const labeled = (name, hhmm) => ({ event: 'labeled', label: { name }, created_at: at(hhmm) });

// A fake `gh api`: cards by number ({ labels, events, comments }), open PRs; every DELETE recorded.
function fakeGh({ cards, pulls = [] }) {
  const calls = [];
  const card = (n) => (Array.isArray(cards[n]) ? { labels: cards[n] } : cards[n]);
  const gh = (args) => {
    calls.push(args);
    const path = args.find((a) => /^repos\//.test(a));
    if (args.includes('DELETE')) {
      const n = Number(/issues\/(\d+)\/labels/.exec(path)[1]);
      card(n).labels = card(n).labels.filter((l) => l !== RUNNING);
      return '';
    }
    let m = /issues\/(\d+)\/(events|comments)\?/.exec(path);
    if (m) {
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] || 1);
      return JSON.stringify(page === 1 ? (card(m[1])?.[m[2]] || []) : []);
    }
    m = /issues\/(\d+)$/.exec(path);
    if (m) {
      if (!cards[m[1]]) throw new Error('HTTP 404');
      return JSON.stringify({ number: Number(m[1]), labels: card(m[1]).labels.map((name) => ({ name })) });
    }
    if (/\/pulls\?/.test(path)) return JSON.stringify(pulls);
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  return { gh, calls, deleted: () => calls.filter((a) => a.includes('DELETE')).map((a) => Number(/issues\/(\d+)\//.exec(a.find((x) => /^repos\//.test(x)))[1])) };
}

// Issue #674 itself: the branch update handed the PR to its checks (10:08) after its lock (09:40).
const case674 = () => ({
  562: { labels: ['factory:feature', 'factory:building', RUNNING], events: [labeled('factory:building', '08:00'), labeled(RUNNING, '09:40')] },
  570: { labels: ['factory:acceptance', RUNNING], events: [labeled('factory:acceptance', '09:00'), labeled(RUNNING, '09:40'), labeled('factory:checks', '10:08'), labeled('factory:acceptance', '10:31')] },
});

test('releaseRun takes the lock off the issue and the PR once the card is at rest (issue #674)', () => {
  const f = fakeGh({ cards: case674() });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'update-branch', issue: 562, pr: 570 }, f.gh), [562, 570]);
  assert.deepEqual(f.deleted(), [562, 570]);
});

// Review of #674: a Stop is not always the end of the run (helpers at work in the background). Just after its launch,
// an agent's card can look at rest: the relay launches a fix on a remark without `factory:fixing`, and the questions
// or the spec are written while the issue is not building. Its lock stays until it handed something back.
test('releaseRun keeps the lock of an agent that has handed nothing back since its lock', () => {
  const remark = (step) => ({
    562: { labels: ['factory:feature', 'factory:building', RUNNING], events: [labeled(RUNNING, '09:40')] },
    570: { labels: [step, RUNNING], events: [labeled('factory:checks', '08:30'), labeled(step, '09:00'), labeled(RUNNING, '09:40')] },
  });
  for (const [stage, step] of [['acceptance-fix', 'factory:acceptance'], ['visual-fix', 'factory:visual-review']]) {
    const f = fakeGh({ cards: remark(step) });
    assert.deepEqual(releaseRun({ repo: 'o/r', stage, issue: 562, pr: 570 }, f.gh), [], stage);
    assert.deepEqual(f.deleted(), [], stage);
  }
  for (const stage of ['grilling', 'spec']) {
    const f = fakeGh({ cards: { 562: { labels: ['factory:feature', 'factory:grilling', RUNNING], events: [labeled('factory:grilling', '09:00'), labeled(RUNNING, '09:40')], comments: [{ body: 'Un ancien round <!-- factory-upstream stage=grilling model=m role=plan -->', created_at: at('09:10') }] } } });
    assert.deepEqual(releaseRun({ repo: 'o/r', stage, issue: 562, pr: null }, f.gh), [], stage);
    assert.deepEqual(f.deleted(), [], stage);
  }
});

test('releaseRun frees the lock of an agent that handed the card back since its lock', () => {
  const handed = [
    ['acceptance-fix', { 562: { labels: ['factory:feature', 'factory:building', RUNNING], events: [labeled(RUNNING, '09:40')] }, 570: { labels: ['factory:checks', RUNNING], events: [labeled(RUNNING, '09:40'), labeled('factory:checks', '10:00')] } }, 570, [562, 570]],
    ['build', { 562: { labels: ['factory:feature', 'factory:building', 'factory:blocked', RUNNING], events: [labeled(RUNNING, '09:40'), labeled('factory:blocked', '10:00')] } }, null, [562]],
    ['spec', { 562: { labels: ['factory:feature', 'factory:spec-review', RUNNING], events: [labeled(RUNNING, '09:40'), labeled('factory:spec-review', '10:00')] } }, null, [562]],
    ['grilling', { 562: { labels: ['factory:feature', 'factory:grilling', RUNNING], events: [labeled('factory:grilling', '09:00'), labeled(RUNNING, '09:40')], comments: [{ body: 'Questions <!-- factory-upstream stage=grilling model=m role=plan -->', created_at: at('10:00') }] } }, null, [562]],
  ];
  for (const [stage, cards, pr, freed] of handed) {
    const f = fakeGh({ cards });
    assert.deepEqual(releaseRun({ repo: 'o/r', stage, issue: 562, pr }, f.gh), freed, stage);
  }
});

test('releaseRun finds the PR of a build run on its own, and keeps the lock of a run still at work', () => {
  const pulls = [{ number: 9, body: 'Closes #3', head: { ref: 'claude/issue-3-x', repo: { full_name: 'o/r' } } }, { number: 12, body: 'Closes #4', head: { ref: 'claude/issue-4-y', repo: { full_name: 'o/r' } } }];
  const handed = fakeGh({ cards: { 4: { labels: ['factory:feature', 'factory:building', RUNNING], events: [labeled(RUNNING, '09:40')] }, 12: { labels: ['factory:checks'], events: [labeled('factory:checks', '10:00')] } }, pulls });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'build', issue: 4, pr: null }, handed.gh), [4]);
  const busy = fakeGh({ cards: { 4: { labels: ['factory:feature', 'factory:building', RUNNING], events: [labeled(RUNNING, '09:40')] } }, pulls: [] });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'build', issue: 4, pr: null }, busy.gh), []);
  assert.deepEqual(busy.deleted(), []);
});

test('releaseRun ignores a PR opened from a fork', () => {
  const pulls = [{ number: 12, body: 'Closes #4', head: { ref: 'claude/issue-4-y', repo: { full_name: 'someone/r' } } }];
  const f = fakeGh({ cards: { 4: { labels: ['factory:feature', 'factory:building', RUNNING], events: [labeled(RUNNING, '09:40')] }, 12: { labels: ['factory:checks'], events: [labeled('factory:checks', '10:00')] } }, pulls });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'build', issue: 4, pr: null }, f.gh), []);
});

test('releaseRun is silent when GitHub fails', () => {
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'question', issue: 4 }, () => { throw new Error('gh: not found'); }), []);
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'update-branch', issue: 562, pr: 570 }, () => { throw new Error('gh: not found'); }), []);
  assert.deepEqual(releaseRun(null, () => ''), []);
});

// The Stop hook itself (gate.mjs), with a `gh` on the PATH that logs its calls and serves these cards.
function hookDir({ stage, built = false, cards = case674() }) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-release-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const log = join(dir, 'gh.log');
  const routes = Object.entries(cards).flatMap(([n, c]) => [
    `  *issues/${n}/events*page=1*) echo '${JSON.stringify(c.events || [])}' ;;`,
    `  *issues/${n}/comments*page=1*) echo '${JSON.stringify(c.comments || [])}' ;;`,
    `  *issues/${n}) echo '${JSON.stringify({ number: Number(n), labels: c.labels.map((name) => ({ name })) })}' ;;`,
  ]);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$@" >> "${log}"
case "$*" in
  *DELETE*) exit 0 ;;
${routes.join('\n')}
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

// Review of #674: an intermediate Stop, just after the launch, takes nothing off.
test('an intermediate Stop of a fix on a remark or of the questions keeps the lock', () => {
  const fresh = (prStep) => ({
    562: { labels: ['factory:feature', prStep ? 'factory:building' : 'factory:grilling', RUNNING], events: [labeled(RUNNING, '09:40')] },
    ...(prStep ? { 570: { labels: [prStep, RUNNING], events: [labeled('factory:checks', '08:30'), labeled(prStep, '09:00'), labeled(RUNNING, '09:40')] } } : {}),
  });
  for (const [stage, prStep] of [['acceptance-fix', 'factory:acceptance'], ['visual-fix', 'factory:visual-review'], ['grilling', null], ['spec', null]]) {
    const h = hookDir({ stage, cards: fresh(prStep) });
    const res = h.stop();
    assert.equal(res.status, 0, stage);
    assert.doesNotMatch(h.calls(), /DELETE/, stage);
  }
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
