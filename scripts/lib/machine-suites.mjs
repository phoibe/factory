// A project's own test suites that take the dev server without waiting their turn (issue #783). Pure and shared by the
// relay and the panel (copied next to it by SHARED in scripts/stamp-panel.mjs), so both flag the same suites.
import { trustedCard } from './trust.mjs';

// Held equal to panel/turn.mjs and scripts/lib/runners.mjs by test/machine-suites.test.mjs (the panel cannot import
// runners.mjs, which is not shipped with it).
export const TURN_STEP = 'Machine turn';
export const KEY_LABEL = 'factory-cles';
// The alignment card: found again by its note, starts alone (decision 9), and is asked for by the panel's dispatch.
export const ALIGN_MARKER = '<!-- factory-machine-suites -->';
export const DECIDED_MARKER = '<!-- factory-decided -->';
export const ALIGN_PAYLOAD = '{"alignSuites":true}';
export const ALIGN_TITLE = 'Faire attendre leur tour aux suites de tests sur le serveur de dev';

const EVENTS = ['push', 'schedule', 'workflow_dispatch', 'repository_dispatch', 'workflow_run'];
const WORKFLOWS_DIR = '.github/workflows/';
// The factory's own workflows take their turn their own way.
const FACTORY_FILES = ['factory.yml', 'factory-sync.yml'];
// Runs read per workflow and branch, newest first, before giving up on a suite (runs on GitHub's machines decide nothing).
const READ_PER_SUITE = 3;
// Runs asked per workflow and filter: a few more than READ_PER_SUITE, for the runs of other events on the same branch.
const RUNS_PER_READ = 20;

// `.github/workflows/tests.yml` (GitHub may add `@ref`) → `tests.yml`, or null for anything outside the folder.
function fileOf(path) {
  const p = String(path ?? '').split('@')[0];
  if (!p.startsWith(WORKFLOWS_DIR)) return null;
  const file = p.slice(WORKFLOWS_DIR.length);
  return file && !file.includes('/') ? file : null;
}

// A run of a branch suite: started by a push, a schedule or by hand, from a workflow of the project that tests, on the
// main, preprod or default branch (any branch for a schedule).
export function eligibleRun(run, { defaultBranch, nonTest = [] } = {}) {
  if (!run || !EVENTS.includes(run.event)) return false;
  const file = fileOf(run.path);
  if (!file || FACTORY_FILES.includes(file) || nonTest.includes(file)) return false;
  if (run.event === 'schedule') return true;
  return ['main', 'preprod', defaultBranch].includes(run.head_branch);
}

// 'turn' when a job on the dev server waited its turn, 'no-turn' when it took the server without, null when it did not
// run on the server (GitHub's machines, the key runners, not started).
export function jobVerdict(job) {
  const labels = (Array.isArray(job?.labels) ? job.labels : []).map((l) => String(l).toLowerCase());
  if (!labels.includes('self-hosted') || labels.includes(KEY_LABEL) || !job.runner_name) return null;
  const steps = Array.isArray(job.steps) ? job.steps : [];
  const took = steps.some((s) => typeof s?.name === 'string' && s.name.startsWith(TURN_STEP) && s.conclusion !== 'skipped');
  return took ? 'turn' : 'no-turn';
}

// The runs that can show a suite, newest first, each once. `get(path)` reads `/repos/<project>/<path>` (the relay's
// client or the panel's api). Read per workflow of the project that may test, and per branch (main, preprod, the
// default one) and schedule: the factory's own frequent runs (factory.yml on main every 5 minutes and on each event)
// fill the project's newest runs and would push a suite's out of them. The workflows are read until an empty page.
export async function suiteRuns(get, { defaultBranch, nonTest = [] } = {}) {
  const workflows = [];
  let total = null;
  for (let page = 1; ; page++) {
    const data = await get(`actions/workflows?per_page=100&page=${page}`);
    if (Number.isFinite(data?.total_count)) total = data.total_count;
    const list = Array.isArray(data?.workflows) ? data.workflows : [];
    if (!list.length) break;
    workflows.push(...list);
  }
  if (total !== null && workflows.length < total) throw new Error(`workflows: ${workflows.length} of ${total} read`);
  const runs = new Map();
  const filters = [...new Set(['main', 'preprod', defaultBranch].filter(Boolean))].map((b) => `branch=${encodeURIComponent(b)}`).concat('event=schedule');
  for (const w of workflows) {
    const file = fileOf(w?.path);
    if (!file || FACTORY_FILES.includes(file) || nonTest.includes(file) || !Number.isInteger(w.id)) continue;
    if (w.state && w.state !== 'active') continue; // a disabled workflow takes the server no more
    for (const filter of filters) {
      const data = await get(`actions/workflows/${w.id}/runs?${filter}&exclude_pull_requests=true&per_page=${RUNS_PER_READ}`); // one page: only the newest READ_PER_SUITE runs of a suite on a branch count
      for (const r of Array.isArray(data?.workflow_runs) ? data.workflow_runs : []) if (r?.id != null) runs.set(r.id, r);
    }
  }
  const at = (r) => Date.parse(r.created_at || '') || 0;
  return [...runs.values()].sort((a, b) => (at(b) - at(a)) || (Number(b.id) - Number(a.id)));
}

// The suites whose newest run on the server had a job without its turn: [{ name, file, branch }], in the order of the
// runs (newest first). `jobsOf(runId)` gives the jobs of a run; at most READ_PER_SUITE runs are read per suite.
export async function unqueuedSuites(runs, jobsOf, { defaultBranch, nonTest = [] } = {}) {
  const suites = new Map();
  for (const run of Array.isArray(runs) ? runs : []) {
    if (!eligibleRun(run, { defaultBranch, nonTest })) continue;
    const file = /** @type {string} */ (fileOf(run.path));
    const key = `${file}\n${run.head_branch}`;
    if (!suites.has(key)) suites.set(key, { name: run.name || file, file, branch: run.head_branch, runs: [] });
    suites.get(key).runs.push(run);
  }
  const found = [];
  for (const suite of suites.values()) {
    for (const run of suite.runs.slice(0, READ_PER_SUITE)) {
      const verdicts = (await jobsOf(run.id) ?? []).map(jobVerdict).filter(Boolean);
      if (!verdicts.length) continue;
      if (verdicts.includes('no-turn')) found.push({ name: suite.name, file: suite.file, branch: suite.branch });
      break;
    }
  }
  return found;
}

export const suiteWarning = ({ name, branch }) => `Les tests « ${name} » de ${branch} de ce projet prennent le serveur sans attendre leur tour`;

// The open alignment card of the project, by a trusted author only (anyone can write the note in a public issue).
export function alignCard(issues, owner) {
  for (const issue of Array.isArray(issues) ? issues : []) {
    if (issue?.state !== 'open' || issue.pull_request) continue;
    if (!String(issue.body ?? '').includes(ALIGN_MARKER)) continue;
    if (trustedCard(issue, owner)) return issue;
  }
  return null;
}
