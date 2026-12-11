// Issue #674: the end of an agent run takes off its lock (factory:running) by itself, at the Stop hook, instead of
// counting on the agent's memory. Only when the card is at rest: a Stop is not always the end of the run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { atRest, releaseRun, runFrom, agentReply, ROUND_MARKER } from '../agent/scripts/release.mjs';
import { say } from '../scripts/relay/shared.mjs';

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
    if (/\/pulls\?/.test(path)) return JSON.stringify(/[?&]page=(?:[2-9]|\d\d)/.test(path) ? [] : pulls); // then the empty page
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
    ['grilling', { 562: { labels: ['factory:feature', 'factory:grilling', RUNNING], events: [labeled('factory:grilling', '09:00'), labeled(RUNNING, '09:40')], comments: [{ body: 'Questions <!-- factory-upstream stage=grilling model=m role=plan -->', created_at: at('10:00'), user: { login: 'claude[bot]' } }] } }, null, [562]],
  ];
  for (const [stage, cards, pr, freed] of handed) {
    const f = fakeGh({ cards });
    assert.deepEqual(releaseRun({ repo: 'o/r', stage, issue: 562, pr }, f.gh), freed, stage);
  }
});

// Issue #788: every round of questions, spec and project sheet ends with the round marker; old rounds keep theirs.
const roundCard = (body) => ({ 562: { labels: ['factory:feature', 'factory:grilling', RUNNING], events: [labeled('factory:grilling', '09:00'), labeled(RUNNING, '09:40')],
  comments: [{ body, created_at: at('10:00'), user: { login: 'claude[bot]' } }] } });

test('a round ending with factory-round hands the card back', () => {
  const f = fakeGh({ cards: roundCard(`<!-- factory-agent -->\nQuestions\n${ROUND_MARKER}\n\n---\n_Généré par Claude Code_`) });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'grilling', issue: 562, pr: null }, f.gh), [562]);
  assert.equal(ROUND_MARKER, '<!-- factory-round -->');
});

test('an old round marker still hands the card back', () => {
  const f = fakeGh({ cards: roundCard('<!-- factory-agent -->\nQuestions\n<!-- factory-upstream stage=grilling model=m role=plan text=0123 -->') });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'grilling', issue: 562, pr: null }, f.gh), [562]);
});

test('a comment that only mentions the round marker in other words does not hand the card back', () => {
  const f = fakeGh({ cards: roundCard('<!-- factory-agent -->\nQuestions <!-- factory-rounds -->') });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'grilling', issue: 562, pr: null }, f.gh), []);
});

// Security pass #732: only a trusted author's round of questions hands the card back.
test("an outsider's comment with the questions marker does not free the lock", () => {
  for (const [user, marker] of [[{ login: 'stranger' }, '<!-- factory-upstream stage=grilling model=m role=plan -->'], [{ login: 'dependabot[bot]' }, '<!-- factory-upstream stage=grilling model=m role=plan -->'],
    [{ login: 'stranger' }, '<!-- factory-round -->']]) {
    const f = fakeGh({ cards: { 562: { labels: ['factory:feature', 'factory:grilling', RUNNING], events: [labeled('factory:grilling', '09:00'), labeled(RUNNING, '09:40')],
      comments: [{ body: `x ${marker}`, created_at: at('10:00'), user, author_association: 'NONE' }] } } });
    assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'grilling', issue: 562, pr: null }, f.gh), [], user.login);
    assert.deepEqual(f.deleted(), [], user.login);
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
    `  *issues/${n}/events*page=1) echo '${JSON.stringify(c.events || [])}' ;;`,
    `  *issues/${n}/comments*page=1) echo '${JSON.stringify(c.comments || [])}' ;;`,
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
  const ownTmp = mkdtempSync(join(tmpdir(), 'gate-release-tmp-')); // the gate's witness (#733) stays out of the shared temp dir
  const stop = () => spawnSync(process.execPath, [new URL('../agent/scripts/gate.mjs', import.meta.url).pathname], {
    input: JSON.stringify({ hook_event_name: 'Stop', session_id: session, cwd: dir }), encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: ownTmp, CLAUDE_PROJECT_DIR: dir, GIT_CEILING_DIRECTORIES: tmpdir() } });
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
  // A message of the owner can lead to a change on the PR (acceptance-fix.md) or only an answer: it ends the same way.
  steps.push('feedback.md');
  for (const f of steps) assert.match(readFileSync(new URL(f, dir), 'utf8'), /termine le run comme le dit AGENT\.md : en dernier, retire `factory:running`/, f);
});

// Review of #674 (round 2): a fix on a remark that pushes nothing leaves the PR in recette with its labels untouched
// (acceptance-fix.md, step 4), and an answer to the owner on a building issue whose PR is in recette changes no step
// (feedback.md). Neither puts a hand-back label: the agent's reply since its lock is the hand-back.
const answer = (hhmm, login = 'claude[bot]', body = '<!-- factory-agent -->\nVoici les liens pour brancher votre hébergeur.') => ({ user: { login }, body, created_at: at(hhmm) });
const remark = ({ step = 'factory:acceptance', prComments = [], prEvents = [] } = {}) => ({
  562: { labels: ['factory:feature', 'factory:building', RUNNING], events: [labeled(RUNNING, '09:40')] },
  570: { labels: [step, RUNNING], events: [labeled('factory:checks', '08:30'), labeled(step, '09:00'), labeled(RUNNING, '09:40'), ...prEvents], comments: prComments },
});

test('releaseRun frees a fix on a remark that answered without code (acceptance-fix step 4, visual-fix)', () => {
  for (const [stage, step] of [['acceptance-fix', 'factory:acceptance'], ['visual-fix', 'factory:visual-review']]) {
    const f = fakeGh({ cards: remark({ step, prComments: [answer('09:55')] }) });
    assert.deepEqual(releaseRun({ repo: 'o/r', stage, issue: 562, pr: 570 }, f.gh), [562, 570], stage);
  }
});

test('releaseRun frees an answer to the owner on a building issue whose PR is in recette (feedback)', () => {
  const pulls = [{ number: 570, body: 'Closes #562', head: { ref: 'claude/issue-562-x', repo: { full_name: 'o/r' } } }];
  const cards = {
    562: { labels: ['factory:feature', 'factory:building', RUNNING], events: [labeled(RUNNING, '09:40')], comments: [answer('09:50', 'o', '<!-- factory-agent -->\nOui, le bouton reste en bas.')] },
    570: { labels: ['factory:acceptance'], events: [labeled('factory:checks', '08:00'), labeled('factory:acceptance', '09:00')] },
  };
  const f = fakeGh({ cards, pulls });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'feedback', issue: 562, pr: null }, f.gh), [562]);
});

test('a reply is no hand-back while the agent may still be at work', () => {
  const keep = {
    'only an estimate': remark({ prComments: [answer('09:55', 'claude[bot]', '<!-- factory-agent -->\n<!-- factory-estimate size=small min=5 max=20 -->\nPetite correction.')] }),
    'a message of the relay': remark({ prComments: [answer('09:55', 'github-actions[bot]', say('Votre message attend la fin du run.'))] }),
    'the session note': remark({ prComments: [answer('09:55', 'github-actions[bot]', '<!-- factory-session -->\n<!-- factory-agent -->\nDernier lancement')] }),
    'a reply before the lock': remark({ prComments: [answer('09:30')] }),
    'a reply by a stranger': remark({ prComments: [answer('09:55', 'stranger')] }),
    'the recette label taken off since the lock': remark({ prComments: [answer('09:55')], prEvents: [{ event: 'unlabeled', label: { name: 'factory:acceptance' }, created_at: at('09:58') }] }),
  };
  for (const [name, cards] of Object.entries(keep)) {
    const f = fakeGh({ cards });
    assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'acceptance-fix', issue: 562, pr: 570 }, f.gh), [], name);
  }
  // A build with no PR handed back yet: an intermediate message never frees its issue.
  const build = fakeGh({ cards: { 562: { labels: ['factory:feature', 'factory:building', RUNNING], events: [labeled(RUNNING, '09:40')], comments: [answer('09:50')] } } });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'build', issue: 562, pr: null }, build.gh), []);
  assert.equal(agentReply({ body: say('x') }), false, 'the relay signs its messages with the footer of say()');
});

test('the Stop hook frees a fix on a remark that answered without code', () => {
  // One line: the fake gh is a shell script, whose echo would turn a \\n into a new line.
  const h = hookDir({ stage: 'acceptance-fix', cards: remark({ prComments: [answer('09:55', 'claude[bot]', '<!-- factory-agent --> Voici les liens.')] }) });
  assert.equal(h.stop().status, 0);
  assert.match(h.calls(), /DELETE repos\/o\/r\/issues\/570\/labels\/factory:running/);
});

// Review remarks of #674: lists cut short, the same second, a gh that hangs.
test('releaseRun keeps the lock when the label history is longer than it reads', () => {
  // 1,050 events: the lock and the checks on the first page, a newer lock on the 11th page, which is never read.
  const events = [labeled(RUNNING, '07:00'), labeled('factory:checks', '07:30'), ...Array.from({ length: 998 }, () => labeled('x', '08:00')), labeled(RUNNING, '09:40'), ...Array.from({ length: 49 }, () => labeled('x', '09:41'))];
  const f = fakeGh({ cards: { 570: ['factory:checks', RUNNING] } });
  const gh = (args) => {
    const m = /issues\/570\/events\?.*page=(\d+)/.exec(args.find((a) => /^repos\//.test(a)));
    return m ? JSON.stringify(events.slice((m[1] - 1) * 100, m[1] * 100)) : f.gh(args);
  };
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'fix-checks', issue: null, pr: 570 }, gh), []);
  assert.deepEqual(f.deleted(), []);
});

test('releaseRun reads the label history in order: a hand-back in the same second as the new lock is older', () => {
  const f = fakeGh({ cards: { 570: { labels: ['factory:checks', RUNNING], events: [labeled(RUNNING, '09:00'), labeled('factory:checks', '09:40'), labeled(RUNNING, '09:40')] } } });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'fix-checks', issue: null, pr: 570 }, f.gh), []);
});

test('releaseRun gives every gh call what is left of a short budget, and stops once it is spent', () => {
  const f = fakeGh({ cards: case674() });
  let t = 0;
  const timeouts = [];
  const gh = (args, opts) => { timeouts.push(opts?.timeout); t += 8_000; return f.gh(args); };
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'update-branch', issue: 562, pr: 570 }, gh, { now: () => t }), []);
  assert.ok(timeouts.every((ms) => ms > 0 && ms <= 20_000), JSON.stringify(timeouts));
  assert.ok(timeouts.length <= 3, JSON.stringify(timeouts));
  assert.deepEqual(f.deleted(), []);
});

// Review of #674 (round 3): a run started on a message of the owner (feedback.md) ends with its answer, whatever the
// step of the PR (at its checks, then moved to the recette by the relay) or of the issue (a plain issue, a spec to
// validate). Its reply since its lock is its hand-back. Without a reply (only an estimate), the lock stays.
test('releaseRun frees a run on a message of the owner once it answered, whatever the step of the card', () => {
  const pulls = [{ number: 570, body: 'Closes #562', head: { ref: 'claude/issue-562-x', repo: { full_name: 'o/r' } } }];
  const building = (comments) => ({ labels: ['factory:feature', 'factory:building', RUNNING], events: [labeled('factory:building', '08:00'), labeled(RUNNING, '09:40')], comments });
  const atChecks = [labeled('factory:checks', '09:30')];
  const thenRecette = [...atChecks, { event: 'unlabeled', label: { name: 'factory:checks' }, created_at: at('10:00') }, labeled('factory:acceptance', '10:00')];
  const cases = {
    'PR at its checks': [{ 562: building([answer('09:50')]), 570: { labels: ['factory:checks'], events: atChecks } }, pulls],
    'PR moved to the recette by the relay': [{ 562: building([answer('09:50')]), 570: { labels: ['factory:acceptance'], events: thenRecette } }, pulls],
    'a plain issue': [{ 562: { labels: ['factory:feature', RUNNING], events: [labeled(RUNNING, '09:40')], comments: [answer('09:50')] } }, []],
    'a spec to validate': [{ 562: { labels: ['factory:feature', 'factory:spec-review', RUNNING], events: [labeled('factory:spec-review', '09:00'), labeled(RUNNING, '09:40')], comments: [answer('09:50')] } }, []],
  };
  for (const [name, [cards, list]] of Object.entries(cases)) {
    const f = fakeGh({ cards, pulls: list });
    assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'feedback', issue: 562, pr: null }, f.gh), [562], name);
  }
  const keep = {
    'no answer yet': [],
    'only an estimate': [answer('09:45', 'claude[bot]', '<!-- factory-agent -->\n<!-- factory-estimate size=small min=5 max=20 -->\nPetite question.')],
    'an answer before the lock': [answer('09:30')],
  };
  for (const [name, comments] of Object.entries(keep)) {
    const f = fakeGh({ cards: { 562: { labels: ['factory:feature', RUNNING], events: [labeled(RUNNING, '09:40')], comments } } });
    assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'feedback', issue: 562, pr: null }, f.gh), [], name);
  }
  // A PR being fixed is no rest, even after an answer.
  const fixing = fakeGh({ cards: { 562: building([answer('09:50')]), 570: { labels: ['factory:fixing', RUNNING], events: [labeled('factory:fixing', '09:45')] } }, pulls });
  assert.deepEqual(releaseRun({ repo: 'o/r', stage: 'feedback', issue: 562, pr: null }, fixing.gh), []);
});
