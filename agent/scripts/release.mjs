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

const RUNNING = 'factory:running';
// The PR steps where no agent works: the checks run, the owner looks at the captures or tries the feature.
const PR_AT_REST = ['factory:checks', 'factory:visual-review', 'factory:acceptance'];

// The labels by which an agent hands its card back: to the checks, to the owner (a question, a spec), or to the close.
const HAND_BACK = ['factory:checks', 'factory:blocked', 'factory:spec-review', 'factory:close'];
// A round of questions keeps its label: it is handed back by its comment, ended by the upstream proof (upstream.mjs).
const UPSTREAM = /<!-- factory-upstream stage=/;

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

// Every item of a list on GitHub (events, comments), or null when it could not be read.
function listOf(gh, path) {
  try {
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const items = JSON.parse(gh(['api', `${path}?per_page=100&page=${page}`]) || '[]');
      if (!Array.isArray(items)) return null;
      all.push(...items);
      if (items.length < 100) break;
    }
    return all;
  } catch { return null; }
}

// Did the agent hand its card back since its lock was taken (the latest `labeled factory:running` on the issue or the
// PR)? Yes when, since then, a hand-back label was put on one of them, or a round of questions was published on the
// issue. Like the relay's own hand-over (scripts/relay/state.mjs, prHandedOver). Unknown: no.
export function handedBack(gh, repo, issue, pr) {
  const cards = [issue, pr].filter(Boolean);
  const events = cards.map((n) => listOf(gh, `repos/${repo}/issues/${n}/events`));
  if (events.some((e) => e === null)) return false;
  const time = (e) => Date.parse(e.created_at);
  const labeled = events.flat().filter((e) => e?.event === 'labeled');
  const start = Math.max(...labeled.filter((e) => e.label?.name === RUNNING).map(time));
  if (!Number.isFinite(start)) return false;
  if (labeled.some((e) => HAND_BACK.includes(e.label?.name) && time(e) >= start)) return true;
  if (!issue) return false;
  return (listOf(gh, `repos/${repo}/issues/${issue}/comments`) || []).some((c) => UPSTREAM.test(c?.body || '') && time(c) >= start);
}

const labelsOf = (gh, repo, n) => {
  try { return (JSON.parse(gh(['api', `repos/${repo}/issues/${n}`]) || '{}').labels || []).map((l) => (typeof l === 'string' ? l : l.name)); } catch { return null; }
};

// The open PR that delivers this issue (its branch or its « Closes #n »), not from a fork, or null.
function prOf(gh, repo, issue) {
  try {
    const pulls = JSON.parse(gh(['api', `repos/${repo}/pulls?state=open&per_page=100`]) || '[]');
    const own = pulls.find((p) => p.head?.repo?.full_name === repo && (new RegExp(`^claude/issue-${issue}-`).test(p.head?.ref || '') || new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\\s+#${issue}\\b`, 'i').test(p.body || '')));
    return own?.number ?? null;
  } catch { return null; }
}

// Takes `factory:running` off the run's issue and PR when the card is at rest. Returns the cards released.
// `gh` is the agent's own GitHub access (REST only, see AGENT.md).
export function releaseRun(run, gh = defaultGh) {
  if (!run?.repo) return [];
  const pr = run.pr || (run.issue ? prOf(gh, run.repo, run.issue) : null);
  const issueLabels = run.issue ? labelsOf(gh, run.repo, run.issue) : null;
  const prLabels = pr ? labelsOf(gh, run.repo, pr) : null;
  if (!atRest({ stage: run.stage, issueLabels, prLabels, handedBack: run.stage !== 'question' && handedBack(gh, run.repo, run.issue, pr) })) return [];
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

function defaultGh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] });
}

// Called by the Stop hook with the session's journal.
export function releaseAtStop(journalFile, gh = defaultGh) {
  try { return releaseRun(runFrom(readFileSync(journalFile, 'utf8')), gh); } catch { return []; }
}
