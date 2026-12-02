// The end of the agent's run takes off its lock (issue #674). The agent is told to remove `factory:running` as the very
// last action of its run (AGENT.md), but a run that forgets it left its card « Un agent travaille » while it waited for
// the owner. Called by the Stop hook (gate.mjs) when it lets the agent stop: the lock goes when the card is at rest.
// A Stop is not always the end of the run (the agent may wait for helpers working in the background), so the lock is
// kept while the card is still at a working step: a build with no PR handed over yet, a fix under way.
// Every failure is silent: the relay still frees a lock left behind (scripts/relay/state.mjs).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const RUNNING = 'factory:running';
// The PR steps where no agent works: the checks run, the owner looks at the captures or tries the feature.
const PR_AT_REST = ['factory:checks', 'factory:visual-review', 'factory:acceptance'];

// Is the card at rest? `issueLabels` / `prLabels`: the labels read on GitHub, or null when there is no such card or
// it could not be read.
export function atRest({ stage, issueLabels = null, prLabels = null }) {
  if (stage === 'question') return true; // one answer in the chat, nothing else
  if (prLabels && !prLabels.includes('factory:fixing') && PR_AT_REST.some((l) => prLabels.includes(l))) return true;
  if (issueLabels && ['factory:blocked', 'factory:close'].some((l) => issueLabels.includes(l))) return true;
  // Questions, a spec: the issue is not building. A build keeps its lock until its PR is handed over.
  if (issueLabels && !issueLabels.includes('factory:building')) return true;
  return false;
}

// The run this session works on, with its stage, from the first `run` entry of its journal, or null.
export function runFrom(journalText) {
  for (const line of String(journalText || '').split('\n')) {
    try {
      const e = JSON.parse(line);
      if (e?.kind === 'run' && e.repo && (e.issue || e.pr)) return { repo: e.repo, stage: e.stage ?? null, issue: e.issue ?? null, pr: e.pr ?? null };
    } catch { /* not a line */ }
  }
  return null;
}

const labelsOf = (gh, repo, n) => {
  try { return (JSON.parse(gh(['api', `repos/${repo}/issues/${n}`]) || '{}').labels || []).map((l) => (typeof l === 'string' ? l : l.name)); } catch { return null; }
};

// The open PR that delivers this issue (its branch or its « Closes #n »), or null.
function prOf(gh, repo, issue) {
  try {
    const pulls = JSON.parse(gh(['api', `repos/${repo}/pulls?state=open&per_page=100`]) || '[]');
    const own = pulls.find((p) => new RegExp(`^claude/issue-${issue}-`).test(p.head?.ref || '') || new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\\s+#${issue}\\b`, 'i').test(p.body || ''));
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
  if (!atRest({ stage: run.stage, issueLabels, prLabels })) return [];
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
