// The end of the agent's run takes off its lock (issue #674). The agent is told to remove `factory:running` as the very
// last action of its run (AGENT.md), but a run that forgets it left its card « Un agent travaille » while it waited for
// the owner. Called by the Stop hook (gate.mjs) when it lets the agent stop: the lock goes when the card is at rest.
// A Stop is not always the end of the run (the agent may wait for helpers working in the background), so the lock is
// kept while the card is still at a working step (a build with no PR handed over yet, a fix under way), and until the
// agent has handed something back since its lock was taken: just after its launch, a fix on a remark (the PR still in
// recette or at its captures) or questions being written (an issue not building) only look at rest.
// Every failure is silent: the relay still frees a lock left behind (scripts/relay/state.mjs).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { argsJson, trusted, writerCheck, writersOnly } from './specs.mjs';

const RUNNING = 'factory:running';
// The PR steps where no agent works: the checks run, the owner looks at the captures or tries the feature.
const PR_AT_REST = ['factory:checks', 'factory:visual-review', 'factory:acceptance'];

// The labels by which an agent hands its card back: to the checks, to the owner (a question, a spec), or to the close.
const HAND_BACK = ['factory:checks', 'factory:blocked', 'factory:spec-review', 'factory:close'];
// A round of questions keeps its label: it is handed back by its comment, ended by the round marker (issue #788). A
// project not synced yet still ends its rounds with the old upstream proof line: both count.
export const ROUND_MARKER = '<!-- factory-round -->';
const ROUND = /<!-- factory-(round -->|upstream stage=)/;
// The PR steps where the owner has the turn (captures, recette), and the labels that mark a PR's step.
const OWNER_TURN = ['factory:visual-review', 'factory:acceptance'];
const STEPS = [...PR_AT_REST, 'factory:fixing', 'factory:blocked'];
// The whole Stop hook stays under this, however slow GitHub is: every gh call gets what is left of it.
export const BUDGET_MS = 20_000;

// The agent's own message to the owner: a comment that starts with the factory's marker, but not the relay's « Dernier
// lancement » note, nor a relay message (signed with the footer of scripts/relay/shared.mjs, say()), nor an estimate,
// which is published at the start of a run, before any work.
export function agentReply(c) {
  const body = String(c?.body || '');
  return body.includes('<!-- factory-agent -->') && !body.includes('<!-- factory-session -->')
    && !body.includes('_Message automatique de la software factory_') && !body.includes('<!-- factory-estimate ');
}

// Is the card at rest? `issueLabels` / `prLabels`: the labels read on GitHub, or null when there is no such card or
// it could not be read. `handedBack`: the agent handed the card back since its lock was taken (handedBack below).
export function atRest({ stage, issueLabels = null, prLabels = null, handedBack = false }) {
  if (stage === 'question') return true; // one answer in the chat, nothing else
  if (!handedBack) return false;
  if (prLabels && !prLabels.includes('factory:fixing') && PR_AT_REST.some((l) => prLabels.includes(l))) return true;
  if (issueLabels && ['factory:blocked', 'factory:close'].some((l) => issueLabels.includes(l))) return true;
  // Questions, a spec: the issue is not building. A build keeps its lock until its PR is handed over.
  if (issueLabels && !issueLabels.includes('factory:building')) return true;
  return false;
}

// The run this session works on, with its stage, from the last `run` entry of its journal (as gate.mjs), or null.
export function runFrom(journalText) {
  let run = null;
  for (const line of String(journalText || '').split('\n')) {
    try {
      const e = JSON.parse(line);
      if (e?.kind === 'run' && e.repo && (e.issue || e.pr)) run = { repo: e.repo, stage: e.stage ?? null, issue: e.issue ?? null, pr: e.pr ?? null };
    } catch { /* not a line */ }
  }
  return run;
}

// Every item of a list on GitHub (events, comments), or null when it could not be read, or not to its end (more than
// 10 pages: the latest items, the ones that count, would be missing).
function listOf(gh, path) {
  try {
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const items = JSON.parse(gh(['api', `${path}?per_page=100&page=${page}`]) || '[]');
      if (!Array.isArray(items)) return null;
      all.push(...items);
      if (items.length < 100) return all;
    }
    return null;
  } catch { return null; }
}

// Did the agent hand its card back since its lock was taken (the latest `labeled factory:running` on the issue or the
// PR)? Yes when, since then, a hand-back label was put on one of them, or a round of questions was published on the
// issue. Like the relay's own hand-over (scripts/relay/state.mjs, prHandedOver). Unknown: no.
// Review of #674: two ends of a run put no label. A fix on a remark that pushes nothing (a question, a setting on the
// owner's side) leaves the PR in recette or at its captures, labels untouched (acceptance-fix.md, step 4), and an answer
// to the owner on a building issue whose PR is in recette changes no step (feedback.md). There, the agent's reply since
// the lock is its hand-back, only while the PR waits for the owner and no step label of the PR moved since the lock.
// A build never ends this way: its PR is not at the owner's turn, so its intermediate messages free nothing.
// Review of #674 (round 3): a run started on a message of the owner (`feedback`, feedback.md) ends with its answer,
// whatever the step of its cards: the PR may be at its checks, then moved to the recette by the relay, or there is no
// PR (a plain issue, a spec to validate). Its reply since the lock is its hand-back; atRest still keeps a PR being fixed.
// `prLabels`: the PR's labels as read on GitHub, or null. `stage`: the run's stage.
export function handedBack(gh, repo, issue, pr, prLabels = null, stage = null) {
  const cards = [issue, pr].filter(Boolean);
  const events = cards.map((n) => listOf(gh, `repos/${repo}/issues/${n}/events`));
  if (events.some((e) => e === null)) return false;
  const time = (e) => Date.parse(e.created_at);
  const isLock = (e) => e?.event === 'labeled' && e.label?.name === RUNNING;
  const start = Math.max(...events.flat().filter(isLock).map(time));
  if (!Number.isFinite(start)) return false;
  // What happened on each card since the lock: after that card's own latest lock in its list (GitHub keeps the order,
  // the time only counts the second), and not before the latest lock of the run.
  const since = events.map((list) => list.slice(list.findLastIndex(isLock) + 1).filter((e) => time(e) >= start));
  if (since.flat().some((e) => e?.event === 'labeled' && HAND_BACK.includes(e.label?.name))) return true;
  const owner = String(repo).split('/')[0];
  // Issue #738: a read-only member of an organisation's project is an outsider; one permission check for the whole call.
  const check = writerCheck(argsJson(gh), repo);
  const comments = (n) => writersOnly(listOf(gh, `repos/${repo}/issues/${n}/comments`) || [], owner, check);
  const replied = () => cards.some((n) => comments(n).some((c) => agentReply(c) && trusted(c, owner) && time(c) >= start));
  if (stage === 'feedback' && replied()) return true;
  if (pr && prLabels && !prLabels.includes('factory:fixing') && !prLabels.includes('factory:blocked') && !prLabels.includes('factory:checks')
    && OWNER_TURN.some((l) => prLabels.includes(l))) {
    const prSince = since[cards.indexOf(pr)];
    const moved = prSince.some((e) => ['labeled', 'unlabeled'].includes(e?.event) && STEPS.includes(e.label?.name));
    if (!moved && replied()) return true;
  }
  if (!issue) return false;
  // Security pass #732: only a trusted author's marker counts, anyone can post one on a public project.
  return comments(issue).some((c) => trusted(c, owner) && ROUND.test(c?.body || '') && time(c) >= start);
}

const labelsOf = (gh, repo, n) => {
  try { return (JSON.parse(gh(['api', `repos/${repo}/issues/${n}`]) || '{}').labels || []).map((l) => (typeof l === 'string' ? l : l.name)); } catch { return null; }
};

// The open PR that delivers this issue (its branch or its « Closes #n »), not from a fork, or null.
function prOf(gh, repo, issue) {
  try {
    const pulls = JSON.parse(gh(['api', `repos/${repo}/pulls?state=open&per_page=100`]) || '[]'); // one page: the factory keeps a few PRs open at once (maxParallel)
    const own = pulls.find((p) => p.head?.repo?.full_name === repo && (new RegExp(`^claude/issue-${issue}-`).test(p.head?.ref || '') || new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\\s+#${issue}\\b`, 'i').test(p.body || '')));
    return own?.number ?? null;
  } catch { return null; }
}

// Every call gets what is left of the budget as its time limit; once it is spent, the calls fail (the lock stays, the
// relay frees it).
function budgeted(gh, now, budget) {
  const end = now() + budget;
  return (args) => {
    const left = end - now();
    if (left <= 0) throw new Error('budget spent');
    return gh(args, { timeout: left });
  };
}

// Takes `factory:running` off the run's issue and PR when the card is at rest. Returns the cards released.
// `gh` is the agent's own GitHub access (REST only, see AGENT.md), called with the time it may take.
export function releaseRun(run, rawGh = defaultGh, { now = Date.now, budget = BUDGET_MS } = {}) {
  if (!run?.repo) return [];
  const gh = budgeted(rawGh, now, budget);
  const pr = run.pr || (run.issue ? prOf(gh, run.repo, run.issue) : null);
  const issueLabels = run.issue ? labelsOf(gh, run.repo, run.issue) : null;
  const prLabels = pr ? labelsOf(gh, run.repo, pr) : null;
  if (!atRest({ stage: run.stage, issueLabels, prLabels, handedBack: run.stage !== 'question' && handedBack(gh, run.repo, run.issue, pr, prLabels, run.stage) })) return [];
  const released = [];
  for (const [n, labels] of [[run.issue, issueLabels], [pr, prLabels]]) {
    if (!n || !labels?.includes(RUNNING)) continue;
    try {
      gh(['api', '-X', 'DELETE', `repos/${run.repo}/issues/${n}/labels/${RUNNING}`]);
      released.push(n);
    } catch { /* 404: already gone; any other failure: the relay frees it */ }
  }
  return released;
}

function defaultGh(args, { timeout = BUDGET_MS } = {}) {
  return execFileSync('gh', args, { encoding: 'utf8', timeout: Math.min(timeout, 15_000), stdio: ['ignore', 'pipe', 'ignore'] });
}

// Called by the Stop hook with the session's journal.
export function releaseAtStop(journalFile, gh = defaultGh) {
  try { return releaseRun(runFrom(readFileSync(journalFile, 'utf8')), gh); } catch { return []; }
}
