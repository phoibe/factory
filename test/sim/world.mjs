// The rehearsal's fake world: a small GitHub that behaves like the real one where the factory got burnt before
// (an action made with the workflow's own token starts no workflow, a PR's labels are issue labels, the issue
// list also lists PRs), the project's factory.yml filter, the relay jobs, a routine and a well-behaved agent.
// Scenarios in test/rehearsal.test.mjs drive the owner; the world runs everything else until it settles.
import { createRelay, eventFromPayload, retriedLater, RATE_LIMIT_STEP } from '../../scripts/relay.mjs';
import { markGitHubDown, isGitHubDown, RateLimited } from '../../scripts/lib/ratelimit.mjs';
import { L, AGENT_MARKER } from '../../scripts/lib/labels.mjs';
import { fromJobOutput } from '../../scripts/lib/job-output.mjs';
import { syncFingerprint } from '../../scripts/lib/fingerprint.mjs';
import { ROOT, turnStepName } from '../../scripts/relay/shared.mjs';
import { DISK_STEP } from '../../scripts/lib/stuck.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The factory's version the project is synced with, read from disk once (the long sweeps play thousands of ticks).
let synced = null;
const syncedFile = () => ({ content: Buffer.from(JSON.stringify({ fingerprint: (synced ||= syncFingerprint(ROOT)) })).toString('base64') });

export const OWNER = 'phoibe';
const MIN = 60_000;

// The `if:` of the project's factory.yml (checked against the file itself by the rehearsal).
export const FILTER = {
  issueLabeled: [L.feature, L.bug, L.project, L.question, L.audit, L.stack, L.kept, L.blocked, L.uiPolish],
  prLabeled: [L.checks],
  unlabeled: [L.running, L.building],
};

function passes(eventName, p) {
  if (eventName === 'issues' && p.action === 'labeled' && !FILTER.issueLabeled.includes(p.label.name)) return false;
  if (eventName === 'pull_request' && p.action === 'labeled' && !FILTER.prLabeled.includes(p.label.name)) return false;
  if ((eventName === 'issues' || eventName === 'pull_request') && p.action === 'unlabeled' && !FILTER.unlabeled.includes(p.label.name)) return false;
  if (eventName === 'issue_comment' && (p.comment.body || '').includes(AGENT_MARKER)) return false;
  return true;
}

// `chaos` (test/relay-chaos.test.mjs): the relay's runs are kept like GitHub Actions keeps them (a run stopped by
// GitHub is re-run by the tick, a lost report is found from the checks' job), and `chaos.failCall: k` makes the k-th
// GitHub call of the relay fail once, like an outage the client's retries did not outlast. `hunt`: the project knows
// the hunt stage and its counter (a factory state, lib/github.mjs getState) starts at `hunt.count`.
// `lost(pr, attempt)` (issue #754): how GitHub loses the `attempt`-th checks pass a decision asked for on a PR: null
// (not lost), 'no-run' (no job at all, no report), 'vanished' (a checks job cancelled on the dev server before any
// step, no report), 'queued' (a checks job still queued for a runner, no step yet, in a run that stays open) or
// 'report-failed' (the checks job failed on its disk step, the dev server's disk being full, and the report job failed
// too: nothing reported).
// `ntfy`: the project has a phone-alert topic (NTFY_TOPIC); the alerts sent land in `alerts`. Off by default: the
// alerts for waiting cards read more and write a comment on each card.
export function createWorld({ config, agent = {}, previews = false, spy = (gh) => gh, checks = () => 'success', previewResult = { result: 'passed', detail: 'ok' }, chaos = null, hunt = null, lost = () => null, ntfy = false } = {}) {
  let now = Date.parse('2026-11-04T08:00:00Z');
  let seq = 0;
  let num = 0; // issue and PR numbers
  let tip = 0; // the target branch's tip: each merge moves it
  const tipSha = () => `main${tip}`;
  const history = []; // the target's commits: history[k] made main<k+1> ({ message, files, parents })
  let paused = false; // agent runs wait (the owner writes while an agent works)
  const items = new Map(); // issues and PRs share their numbers, like on GitHub
  const events = []; // webhooks waiting for a relay run
  const fires = []; // every agent run the routine received
  const previewChecks = []; // previews the factory opened before the recette
  const liveChecks = []; // live sites the factory opened after a merge
  const pendingRuns = []; // agent runs not played yet
  const log = [];
  const calls = []; // with `chaos`: every GitHub call of the relay, in order ({ index, method, arg })
  const runs = []; // the relay's workflow runs, as GitHub Actions lists them (every run with `chaos`; else the lost ones)
  const jobRuns = new Map(); // the checks and report jobs of each commit (gh.checkRuns, gh.commitJobs)
  const alerts = []; // phone alerts sent to ntfy
  const checksAsked = new Map(); // checks passes asked for, per PR (for `lost`)
  const committed = new Map(); // when each PR commit was made (gh.getCommit)
  // The factory's states. The simulated project was brought to the contract long ago (issue #794: its card, opened once,
  // is tested in test/relay-contract.test.mjs), so its heartbeats open no contract card.
  const refs = { 'contract-3': { card: 0, started: true }, ...(hunt ? { hunt: { count: hunt.count, last: '2026-11-01T00:00:00Z' } } : {}) };
  const iso = () => new Date(now).toISOString();
  const get = (n) => items.get(Number(n));
  const asIssue = (i) => ({
    number: i.number, title: i.title, body: i.body, state: i.open ? 'open' : 'closed', created_at: i.created_at, updated_at: i.updated_at,
    labels: i.labels.map((name) => ({ name })), ...(i.pr ? { pull_request: { merged_at: i.merged_at || null } } : {}),
    user: i.user, author_association: i.author_association,
  });
  const asPr = (i) => ({
    ...asIssue(i), head: { ref: i.branch, sha: i.sha, ...(i.fork ? { repo: { full_name: i.fork } } : {}) }, merged_at: i.merged_at || null, mergeable_state: i.dirty ? 'dirty' : 'clean', mergeable: !i.dirty,
    state: i.open ? 'open' : 'closed',
  });
  // Who each actor is on GitHub: the agent works with the owner's account, a stranger has no rights on the repository.
  // A triager is a member of the organisation who can only triage (issue #872): GitHub says he cannot write.
  const ACTORS = { bot: ['github-actions[bot]', 'CONTRIBUTOR'], stranger: ['stranger', 'NONE'], triager: ['sorter', 'MEMBER'] };
  const loginOf = (actor) => (ACTORS[actor] || [OWNER])[0];
  const associationOf = (actor) => (ACTORS[actor] || [OWNER, 'OWNER'])[1];
  const sender = (actor) => ({ login: loginOf(actor) });
  // The factory's heartbeat (wake.yml, issue #792): a `{"tick":true}` dispatch, the only regular wake-up.
  const heartbeat = () => ({ eventName: 'workflow_dispatch', p: { inputs: { payload: JSON.stringify({ tick: true }) }, repository, sender: sender('bot') } });
  const repository = { owner: { login: OWNER } };
  // Webhooks: none for the workflow's own token, like GitHub.
  const emit = (actor, eventName, payload) => {
    if (actor === 'bot') return;
    const p = { ...payload, repository, sender: sender(actor) };
    if (passes(eventName, p)) events.push({ eventName, p });
  };
  const touch = (i) => { i.updated_at = iso(); };
  const itemPayload = (i) => (i.pr ? { pull_request: asPr(i) } : { issue: asIssue(i) });
  const eventName = (i) => (i.pr ? 'pull_request' : 'issues');

  function addLabels(actor, n, labels) {
    const i = get(n);
    for (const l of labels) {
      if (i.labels.includes(l)) continue;
      i.labels.push(l);
      i.events.push({ event: 'labeled', label: { name: l }, actor: sender(actor), created_at: iso() });
      touch(i);
      emit(actor, eventName(i), { action: 'labeled', label: { name: l }, ...itemPayload(i) });
    }
  }
  function removeLabel(actor, n, l) {
    const i = get(n);
    if (!i || !i.labels.includes(l)) return;
    i.labels = i.labels.filter((x) => x !== l);
    i.events.push({ event: 'unlabeled', label: { name: l }, actor: sender(actor), created_at: iso() });
    touch(i);
    emit(actor, eventName(i), { action: 'unlabeled', label: { name: l }, ...itemPayload(i) });
  }
  function comment(actor, n, body) {
    const i = get(n);
    const c = { id: ++seq * 1000, body, user: { login: loginOf(actor) }, author_association: associationOf(actor), created_at: iso() };
    i.comments.push(c);
    touch(i);
    emit(actor, 'issue_comment', { action: 'created', comment: c, issue: asIssue(i) });
    return c;
  }
  function openIssue(actor, { title, body = '', labels = [] }) {
    const n = ++num;
    const i = { number: n, title, body, labels: [...labels], open: true, comments: [], created_at: iso(), updated_at: iso(),
      events: labels.map((l) => ({ event: 'labeled', label: { name: l }, actor: sender(actor), created_at: iso() })),
      user: { login: loginOf(actor) }, author_association: associationOf(actor) };
    items.set(n, i);
    emit(actor, 'issues', { action: 'opened', issue: asIssue(i) });
    // An issue form with labels also sends « labeled », which the relay must not start twice.
    for (const l of labels) emit(actor, 'issues', { action: 'labeled', label: { name: l }, issue: asIssue(i) });
    return n;
  }
  function openPr(actor, { issue, files }) {
    const n = ++num;
    const i = {
      number: n, pr: true, title: `PR for #${issue}`, body: `Résumé\n\nCloses #${issue}`, labels: [], open: true, comments: [], events: [],
      branch: `claude/issue-${issue}-work`, sha: `sha${n}a`, files, created_at: iso(), updated_at: iso(),
      user: { login: loginOf(actor) }, author_association: associationOf(actor),
    };
    items.set(n, i);
    committed.set(i.sha, iso());
    emit(actor, 'pull_request', { action: 'opened', pull_request: asPr(i) });
    return n;
  }
  function push(actor, n, files = []) {
    const i = get(n);
    i.sha = `sha${n}${++seq}`;
    committed.set(i.sha, iso());
    touch(i);
    i.files.push(...files);
    i.dirty = false;
    emit(actor, 'pull_request', { action: 'synchronize', pull_request: asPr(i) });
  }

  // The GitHub client the relay uses: every write is made with the workflow's token.
  const gh = {
    getIssue: async (n) => get(n) && asIssue(get(n)),
    getPr: async (n) => get(n)?.pr && asPr(get(n)),
    getRepo: async () => ({ default_branch: 'main' }),
    // A git commit (git/commits): when it was made. An unknown one, like GitHub, is an error.
    getCommit: async (sha) => {
      if (!committed.has(sha)) throw new Error(`GET git/commits/${sha} -> 404`);
      return { sha, committer: { date: committed.get(sha) } };
    },
    getBranch: async () => ({ object: { sha: tipSha() } }),
    updateIssue: async (n, { body }) => { const i = get(n); if (body !== undefined) i.body = body; touch(i); },
    listIssues: async ({ labels, direction }) => {
      const list = [...items.values()].filter((i) => i.open && (!labels || i.labels.includes(labels))).map(asIssue);
      return direction === 'asc' ? list.sort((a, b) => a.number - b.number) : list;
    },
    listPulls: async () => [...items.values()].filter((i) => i.pr && i.open).map(asPr),
    listOpenIssues: async () => [...items.values()].filter((i) => i.open).sort((a, b) => b.number - a.number).map(asIssue),
    listClosedPulls: async () => [...items.values()].filter((i) => i.pr && !i.open).map(asPr),
    listComments: async (n) => get(n)?.comments || [],
    listEvents: async (n) => get(n)?.events || [],
    // Only the owner and the factory may write in the simulated project.
    isWriter: async () => false,
    listReviews: async () => [],
    react: async () => {},
    dispatch: async (wf, ref, inputs) => {
      // A dispatch is the one thing the workflow token may start.
      if (wf === 'factory.yml') events.push({ eventName: 'workflow_dispatch', p: { inputs, repository, sender: sender('bot') } });
    },
    comment: async (n, body) => comment('bot', n, body),
    updateComment: async (id, body) => { for (const i of items.values()) for (const c of i.comments) if (c.id === id) c.body = body; },
    addLabels: async (n, labels) => addLabels('bot', n, labels),
    removeLabel: async (n, l) => removeLabel('bot', n, l),
    closeIssue: async (n) => { const i = get(n); i.open = false; i.closed_at = iso(); touch(i); },
    merge: async (n, sha) => {
      const i = get(n);
      if (sha && sha !== i.sha) throw new Error('Head branch was modified');
      if (i.dirty) throw new Error('Pull Request is not mergeable');
      i.open = false;
      i.merged_at = iso();
      history.push({ message: `${i.title} (#${i.number})`, files: (i.files || []).map((f) => f.path), parents: 1 });
      tip += 1;
      // Merging moves main: the other open PRs touching the same files fall into conflict.
      for (const other of items.values()) if (other.pr && other.open && other.conflictsWith === n) other.dirty = true;
    },
    // What changed on the target between two of its commits (issue #779), as GitHub's compare answers it.
    compareAll: async (base, head) => {
      const at = (sha) => (/^main\d+$/.test(sha) ? Number(sha.slice(4)) : NaN);
      const [k, j] = [at(base), at(head)];
      if (!(k >= 0 && k <= tip && j >= 0 && j <= tip)) return null;
      const list = history.slice(Math.min(k, j), Math.max(k, j));
      return {
        status: j > k ? 'ahead' : j < k ? 'behind' : 'identical',
        total_commits: j > k ? list.length : 0,
        commits: j > k ? list.map((c, x) => ({ sha: `main${k + x + 1}`, commit: { message: c.message }, parents: Array.from({ length: c.parents }, () => ({})) })) : [],
        files: [...new Set(list.flatMap((c) => c.files))].map((filename) => ({ filename, status: 'modified' })),
      };
    },
    listPrFiles: async (n) => (get(n)?.files || []).map((f) => ({ filename: f.path, status: 'added', patch: '' })),
    getContent: async (path) => {
      if (path === '.factory/AGENT.md') return { content: '' }; // the project is installed
      for (const i of items.values()) for (const f of i.files || []) if (f.path === path) return { content: Buffer.from(f.content).toString('base64') };
      return null;
    },
    deployments: async () => (previews ? [{ id: 1 }] : []),
    recentDeployments: async () => (previews ? [{ id: 1, environment: 'Preview' }] : []),
    deploymentStatuses: async () => [{ state: 'success', environment_url: 'https://preview.example' }],
    // The Actions API's runs not completed, the jobs of a run, the jobs of a commit and a job's annotations.
    openRuns: async () => runs.filter(isOpen).map(({ id, status, head_sha }) => ({ id, status: status || 'in_progress', head_sha })),
    runJobs: async (id) => runs.find((r) => r.id === id)?.jobs || [],
    commitJobs: async (sha) => jobRuns.get(sha) || [],
    runsSince: async (wf, since) => runs.filter((r) => !isOpen(r) && Date.parse(r.created_at || 0) >= Date.parse(since)).map(({ id, status, conclusion, event, head_sha, created_at }) => ({ id, status: status || 'completed', conclusion, event, head_sha, created_at })),
    jobAnnotations: async () => [],
    getJob: async (id) => [...jobRuns.values()].flat().find((j) => j.id === id) || null,
    checkRuns: async (sha) => jobRuns.get(sha) || [],
    // The factory's states (lib/github.mjs getState): the guard's last pass, the phone alerts of a common outage
    // (issue #754), the hunt counter.
    getState: async (name) => refs[name] ?? null,
    setState: async (name, value) => { if (value) refs[name] = value; else delete refs[name]; },
    ...(chaos ? {
      failedRuns: async () => runs.filter((r) => r.conclusion === 'failure').map(({ id, event, created_at, updated_at, run_attempt }) => ({ id, event, created_at, updated_at, run_attempt })),
      // Re-runs the run's failed jobs, as GitHub does: a failed decision plays again on the very same event; a later
      // job (a report, a preview) plays again alone, with what the jobs before it gave.
      rerunFailed: async (id) => {
        const run = runs.find((r) => r.id === id);
        run.conclusion = null;
        run.run_attempt += 1;
        run.updated_at = iso();
        events.push(run.again?.length ? { again: run } : { ...run.event_, run });
      },
    } : {}),
    ...(hunt ? {
      createIssue: async (title, body, labels) => ({ number: openIssue('bot', { title, body, labels }) }),
      paginate: async (path) => {
        const q = new URLSearchParams(path.split('?')[1]);
        return [...items.values()].filter((i) => !i.pr && (q.get('state') === 'closed') === !i.open && i.labels.includes(q.get('labels')))
          .map((i) => ({ ...asIssue(i), closed_at: i.closed_at || null, state_reason: i.open ? null : 'completed' }));
      },
    } : {}),
  };
  if (hunt) {
    // The project knows the hunt stage and already has its stack sheet (no other card opens by itself).
    const getContent = gh.getContent;
    gh.getContent = async (path) => (['.factory/stages/hunt.md', 'STACK.md'].includes(path) ? { content: '' } : getContent(path));
  }
  if (chaos) {
    // The project is synced with this factory: no sync started at every tick.
    const getContent = gh.getContent;
    gh.getContent = async (path) => (path === '.factory/synced.json' ? syncedFile() : getContent(path));
  }
  // Chaos: the k-th call throws once, before GitHub did anything, the way the real client throws an outage (502).
  let callCount = 0;
  const brief = (a) => (typeof a === 'object' ? JSON.stringify(a)?.slice(0, 60) : String(a));
  const withChaos = (client) => (!chaos ? client : new Proxy(client, {
    get(target, key) {
      const fn = target[key];
      if (typeof fn !== 'function') return fn;
      return (...args) => {
        const index = ++callCount;
        calls.push({ index, method: String(key), arg: args.length ? brief(args[0]) : '' });
        if (index === chaos.failCall) {
          // `chaos.rate`: the call meets GitHub's rate limit instead of an outage (review #813).
          if (chaos.rate) return Promise.reject(new RateLimited(120_000));
          const e = Object.assign(new Error(`${String(key)} -> 502 Bad Gateway (injected)`), { status: 502 });
          return Promise.reject(markGitHubDown(e));
        }
        return fn(...args);
      };
    },
  }));

  const fetchImpl = async (url, init) => {
    if (String(url).startsWith('https://ntfy.sh')) { alerts.push(JSON.parse(init.body)); return { ok: true, json: async () => ({}), text: async () => '' }; }
    const payload = JSON.parse(JSON.parse(init.body).text.split('\n\n').slice(1).join('\n\n'));
    fires.push(payload);
    pendingRuns.push(payload);
    return { ok: true, json: async () => ({ claude_code_session_url: `https://claude.ai/code/s${fires.length}` }), text: async () => '' };
  };
  const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/routine/fire', FACTORY_ROUTINE_TOKEN: 'tok', ...(ntfy ? { NTFY_TOPIC: 'topic' } : {}) };
  // Each relay run is a job with its own GitHub client: `spy` may wrap it (issue #491 counts its reads).
  const relayFor = () => createRelay({ gh: spy(withChaos(gh)), repo: 'phoibe/app', config, env, fetchImpl, now: () => now, log: (m) => log.push(m), sleep: async () => {} });

  // With `chaos`, a job that throws ends like in relay.yml: stopped by GitHub on a command that has RATE_LIMIT_STEP
  // (scripts/relay.mjs retriedLater), else failed for good. Without it, any error stops the rehearsal.
  async function job(run, name, command, fn) {
    if (!chaos) return fn();
    try { return await fn(); } catch (e) {
      const later = retriedLater(command, e);
      if (name !== 'decide') (run.again ||= []).push({ name, command, fn });
      run.jobs.push({ name, status: 'completed', conclusion: 'failure', steps: [{ name: later ? RATE_LIMIT_STEP : 'Run relay', conclusion: 'failure' }] });
      run.conclusion = 'failure';
      log.push(`job ${name} (${command}) failed: ${e.message}${later ? ' (re-run by the tick)' : ''}`);
      if (!isGitHubDown(e) && !e?.rateLimited) run.codeError = e; // an outage or a rate limit is not a code error
      return undefined;
    }
  }
  const jobRun = (sha, entry) => {
    const job = { id: ++seq, status: 'completed', started_at: iso(), completed_at: iso(), ...entry };
    jobRuns.set(sha, [...(jobRuns.get(sha) || []), job]);
    return job;
  };
  // A run GitHub still shows as under way: an explicit status, else one whose jobs have not all ended (chaos's runs).
  const isOpen = (r) => (r.status ? r.status !== 'completed' : r.conclusion === null && (r.jobs || []).length > 0);

  // One relay workflow run: the decide job, then the checks and report jobs when it asks for them.
  async function relayRun(ev) {
    if (ev.again) {
      const run = ev.again;
      const failed = run.again;
      run.again = [];
      run.jobs = [];
      for (const j of failed) await job(run, j.name, j.command, j.fn);
      if (run.conclusion === null) run.conclusion = 'success';
      return;
    }
    const { eventName: name, p } = ev;
    let run = ev.run;
    if (chaos && !run) runs.push(run = { id: runs.length + 1, event: name, event_: { eventName: name, p }, created_at: iso(), updated_at: iso(), run_attempt: 1, jobs: [] });
    if (run) { run.jobs = []; run.conclusion = null; run.again = []; }
    const decided = await job(run, 'decide', 'decide', () => relayFor().handle(eventFromPayload(name, p, now), { ownerLogin: OWNER }));
    if (!decided) return;
    const { outputs } = decided;
    // A run that asks for no checks still lists its checks and report jobs, skipped, with no step (like GitHub): a
    // tick every 5 minutes, and every event. Kept as an ended run (a PR event's on the PR's commit, else on main's).
    if (outputs.checks !== 'true') {
      const skipped = (job) => ({ id: ++seq, name: job, status: 'completed', conclusion: 'skipped', started_at: iso(), completed_at: iso(), steps: [] });
      runs.push({ id: runs.length + 1, status: 'completed', conclusion: 'success', event: name, head_sha: name === 'pull_request' ? p.pull_request?.head?.sha : tipSha(), created_at: iso(), jobs: [skipped('checks'), skipped('report')] });
    }
    if (outputs.checks === 'true') {
      const pr = get(outputs.pr);
      const attempt = (checksAsked.get(pr.number) || 0) + 1;
      checksAsked.set(pr.number, attempt);
      const gone = pr.dirty ? null : lost(pr.number, attempt);
      // A run started by a PR event hangs on the PR's commit; a dispatched one (`checksFor`) on the default branch's.
      // Only the lost passes are put there: the checks and report jobs that ran stay on the PR's commit, where
      // reportLost looks for a lost report (gh.checkRuns), so that the chaos passages keep their replay.
      const onCommit = name === 'workflow_dispatch' ? tipSha() : pr.sha;
      if (gone === 'vanished') {
        const lostJob = jobRun(onCommit, { name: 'checks', conclusion: 'cancelled', labels: ['self-hosted'], steps: [] });
        runs.push({ id: runs.length + 1, status: 'completed', conclusion: 'cancelled', event: name, head_sha: onCommit, created_at: iso(), jobs: [lostJob] });
      }
      if (gone === 'report-failed') {
        // Every step of a job is listed, the skipped ones too: the PR's « Machine turn » step after the disk step.
        const steps = [{ name: 'Set up job', conclusion: 'success' }, { name: DISK_STEP, conclusion: 'failure' }, { name: turnStepName(pr.number), conclusion: 'skipped' }];
        const failed = jobRun(onCommit, { name: 'checks', conclusion: 'failure', labels: ['self-hosted'], steps });
        const report = jobRun(onCommit, { name: 'report', conclusion: 'failure', steps: [{ name: 'Set up job', conclusion: 'success' }, { name: 'Run actions/checkout@v4', conclusion: 'failure' }] });
        runs.push({ id: runs.length + 1, status: 'completed', conclusion: 'failure', event: name, head_sha: onCommit, created_at: iso(), jobs: [failed, report] });
      }
      if (gone === 'queued') runs.push({ id: runs.length + 1, status: 'queued', head_sha: tipSha(), jobs: [{ id: ++seq, name: 'checks', status: 'queued', conclusion: null, labels: ['self-hosted'], steps: [] }] });
      const result = pr.dirty || gone ? null : checks(pr); // GitHub starts no checks on a conflicted PR
      if (result) jobRun(pr.sha, { name: 'checks', conclusion: result });
      // The checks ran on the PR mixed with the target's tip of that moment (relay.yml, step « mix »).
      if (result) {
        const sha = pr.sha;
        const done = await job(run, 'report', 'report', async () => { await relayFor().report({ result, pr: pr.number, sha, started: Math.floor(now / 1000), now, base: tipSha() }); return true; });
        jobRun(sha, { name: 'report', conclusion: done ? 'success' : 'failure' });
      }
    }
    // The preview job: the factory opens the preview (smoke.mjs), then the report goes on with its result.
    if (outputs.preview) {
      const check = JSON.parse(fromJobOutput(outputs.preview));
      previewChecks.push(check);
      // It first waits for the preview (outside the queue lock), then opens it.
      await job(run, 'preview', 'preview-report', async () => {
        const url = await relayFor().previewWait(check);
        const res = url ? (typeof previewResult === 'function' ? previewResult(check) : previewResult) : { result: 'skipped' };
        await relayFor().report({ result: 'success', pr: check.pr, sha: check.sha, now, preview: { ...res, url } });
      });
    }
    if (outputs.production) liveChecks.push(JSON.parse(fromJobOutput(outputs.production)));
    // The « GitHub Actions » engine (issue #735): the agent job of this same run, at the level decide chose, then the
    // release job with what decide noted of the card's PRs and whether the agent job failed.
    // While agents are paused, the agent job and the release wait together (an owner writes during the run).
    if (outputs.agent === 'true') {
      const payload = JSON.parse(fromJobOutput(outputs.payload));
      fires.push({ ...payload, level: outputs.agentLevel });
      let heads = null;
      try { heads = outputs.heads ? JSON.parse(outputs.heads) : null; } catch { heads = null; }
      const agentJob = async () => {
        // At the Répondre level the agent writes nothing on GitHub: its answer is posted by the answer-save job.
        const answer = { text: null };
        const res = await playRun(payload, { level: outputs.agentLevel, answer });
        if (!['build', 'prepare'].includes(outputs.agentLevel)) {
          const dir = mkdtempSync(join(tmpdir(), 'sim-answer-'));
          if (answer.text !== null) writeFileSync(join(dir, 'answer.md'), answer.text);
          await job(run, 'answer-save', 'answer-save', () => relayFor().answerSave({ dir, issue: Number(payload.issue) }));
          rmSync(dir, { recursive: true, force: true });
        }
        await job(run, 'release', 'release', () => relayFor().release(payload, { heads, agentFailed: res === 'fail' }));
        await relayFor().refill();
      };
      if (paused) pendingRuns.push(agentJob); else await agentJob();
    }
    if (run && run.conclusion === null) run.conclusion = 'success';
  }

  const journal = (stage, skills, tests = []) => ({
    path: `.factory/journal/${stage}-${++seq}.jsonl`,
    content: [{ t: iso(), kind: 'run', stage }, ...skills.map((name) => ({ t: iso(), kind: 'skill', name })),
      ...tests.map((ok) => ({ t: iso(), kind: 'test', cmd: 'npm test', ok }))].map((e) => JSON.stringify(e)).join('\n'),
  });
  const SKILLS = {
    build: ['writing-plans', 'test-driven-development', 'requesting-code-review'],
    bugfix: ['systematic-debugging', 'requesting-code-review'],
    foundation: ['requesting-code-review'],
    audit: ['impeccable', 'requesting-code-review'],
    hunt: [], // not gated by the skills check
    resume: ['requesting-code-review'], // a card resumed where it was (issue #792)
  };

  // A well-behaved agent, as AGENT.md describes it. `agent[stage]` replaces a stage's behaviour in a scenario.
  const prOf = (issue) => [...items.values()].find((i) => i.pr && i.open && i.body.includes(`Closes #${issue}`))?.number;
  // Who the agent writes as: the owner's account on Cloud Claude, the workflow's token on the « GitHub Actions » engine
  // (issue #735), whose writes start no workflow.
  const AG = config?.runner === 'github-actions' ? 'bot' : 'agent';
  const behaviours = {
    grilling: (r) => { comment(AG, r.issue, `${AGENT_MARKER}\n<!-- factory-spec -->\nSpec`); removeLabel(AG, r.issue, L.grilling); addLabels(AG, r.issue, [L.specReview]); },
    spec: (r) => behaviours.grilling(r),
    build: (r) => {
      const ui = Boolean(agent.ui);
      const files = [journal(r.stage, [...SKILLS[r.stage], ...(ui ? ['impeccable'] : [])], [false, true]), { path: ui ? 'src/App.tsx' : 'src/app.js', content: 'x' }];
      const pr = prOf(r.issue) || openPr(AG, { issue: r.issue, files });
      if (agent.conflicts) get(pr).conflictsWith = agent.conflicts(r.issue, pr);
      if (ui) {
        comment(AG, pr, `${AGENT_MARKER}\nCaptures https://x/claude/factory-assets/a.png`);
        // The checks run while the owner looks at the captures.
        addLabels(AG, pr, agent.serialChecks ? [L.visualReview] : [L.visualReview, L.checks]);
      } else addLabels(AG, pr, [L.checks]);
      comment(AG, r.issue, `${AGENT_MARKER}\nPR #${pr}`);
    },
    bugfix: (r) => behaviours.build(r),
    foundation: (r) => behaviours.build(r),
    audit: (r) => behaviours.build(r),
    hunt: (r) => behaviours.build(r), // its protections come as one PR
    resume: (r) => (r.pr ? behaviours['fix-checks'](r) : behaviours.build(r)),
    feedback: (r, { answer, as }) => (answer ? answer(`${AGENT_MARKER}\nRéponse`) : comment(as, r.pr || r.issue, `${AGENT_MARKER}\nRéponse`)),
    'visual-fix': (r) => { push(AG, r.pr); comment(AG, r.pr, `${AGENT_MARKER}\nNouvelles captures https://x/claude/factory-assets/b.png`); if (!agent.serialChecks) addLabels(AG, r.pr, [L.checks]); },
    'acceptance-fix': (r) => { push(AG, r.pr); addLabels(AG, r.pr, [L.checks]); },
    'fix-checks': (r) => { push(AG, r.pr); addLabels(AG, r.pr, [L.checks]); },
    'update-branch': (r) => { removeLabel(AG, r.pr, L.fixing); push(AG, r.pr); addLabels(AG, r.pr, [L.checks]); },
    question: (r, { answer, as }) => (answer ? answer(`${AGENT_MARKER}\nRéponse`) : comment(as, r.issue, `${AGENT_MARKER}\nRéponse`)),
  };

  // `level`: the rights level of a run of the « GitHub Actions » engine. At the Répondre level (issue #735, review) the
  // job's token can write nothing: every write is refused like GitHub does (403), and the agent's answer goes to
  // `answer.text`, posted by the factory's answer-save job.
  async function playRun(r, { level = null, answer = null } = {}) {
    const b = agent[r.stage] ?? behaviours[r.stage];
    const readOnly = Boolean(level) && !['build', 'prepare'].includes(level);
    const refuse = () => { throw Object.assign(new Error('Resource not accessible by integration'), { status: 403 }); };
    const writes = readOnly
      ? { comment: refuse, addLabels: refuse, removeLabel: refuse, push: refuse, openPr: refuse, answer: (text) => { answer.text = text; } }
      : { comment, addLabels, removeLabel, push, openPr, answer: null };
    let res;
    try {
      res = typeof b === 'function' ? await b(r, { ...writes, get, behaviours, as: AG }) : b;
    } catch (e) {
      if (!readOnly || e.status !== 403) throw e;
      res = 'fail'; // a refusal the agent did not handle: its job fails
    }
    // The session vanished, or its job failed (« fail »): no label is ever removed.
    if (res === 'die' || res === 'fail') return res;
    // Last action of every run: release the lock (AGENT.md); refused at the Répondre level, the release job does it.
    if (readOnly) return res;
    for (const n of [r.issue, r.pr].filter(Boolean)) removeLabel(AG, n, L.running);
  }

  // Runs relays and agents until nothing moves. An agent run plays only once the relay run that fired it is over.
  async function settle(max = 400) {
    for (let k = 0; k < max; k++) {
      now += 1000;
      if (events.length) { await relayRun(events.shift()); continue; }
      if (pendingRuns.length && !paused) { const next = pendingRuns.shift(); await (typeof next === 'function' ? next() : playRun(next)); continue; }
      return;
    }
    throw new Error(`the factory never settles (loop?)\n${log.slice(-30).join('\n')}`);
  }

  return {
    get now() { return now; },
    items, fires, log, get, previewChecks, liveChecks, calls, runs, refs, alerts,
    owner: {
      openIssue: async (o) => { const n = openIssue('owner', o); await settle(); return n; },
      say: async (n, text) => { comment('owner', n, text); await settle(); },
      sayNoSettle: (n, text) => comment('owner', n, text),
      // « Garder » on the board: the panel adds the kept label with the owner's token.
      keep: async (n) => { addLabels('owner', n, [L.kept]); await settle(); },
      label: async (n, l) => { addLabels('owner', n, [l]); await settle(); },
    },
    // A member of the organisation who can only triage: he adds labels like anyone who can write.
    triager: {
      label: async (n, l) => { addLabels('triager', n, [l]); await settle(); },
    },
    // Someone with no rights on a public project, opening an issue through a form (labelled by the form).
    stranger: {
      openIssue: async (o) => { const n = openIssue('stranger', o); await settle(); return n; },
      say: async (n, text) => { comment('stranger', n, text); await settle(); },
    },
    // Time passes: the factory's 5-minute heartbeat (wake.yml's tick dispatch) runs at each step.
    wait: async (minutes) => {
      for (let m = 0; m < minutes; m += 5) {
        now += 5 * MIN;
        events.push(heartbeat());
        await settle();
      }
    },
    // One wake-up of the guard (the heartbeat's `{"tick":true}` dispatch), not played yet: `settle` plays it.
    tick: () => { events.push(heartbeat()); },
    // Time passes with no tick at all: GitHub's schedule runs only a few times a day (issue #674).
    idle: (minutes) => { now += minutes * MIN; },
    // An idea the agent files during a build or a general review: it waits for the owner's sorting.
    agentIdea: async (o) => { const n = openIssue('agent', { ...o, body: `${AGENT_MARKER}\n${o.body || ''}` }); await settle(); return n; },
    settle,
    // A commit pushed straight onto the target (a factory sync by default), then the world runs.
    land: async (files, message = 'chore(factory): sync skills and agent instructions') => {
      history.push({ message, files: [...files], parents: 1 });
      tip += 1;
      await settle();
    },
    // Agents started from now on wait until `resume` (to write while an agent works).
    pauseAgents: () => { paused = true; },
    resumeAgents: async () => { paused = false; await settle(); },
    prOf: (issue) => [...items.values()].find((i) => i.pr && i.body.includes(`Closes #${issue}`))?.number,
    labels: (n) => [...get(n).labels],
    stages: () => fires.map((f) => f.stage),
  };
}

// What must hold once the dust settles, whatever the scenario: nothing left half-way.
export function healthProblems(world) {
  const out = [];
  for (const i of world.items.values()) {
    const tag = `${i.pr ? 'PR' : 'issue'} #${i.number}`;
    if (i.labels.includes(L.running)) out.push(`${tag} still says an agent is working`);
    if (i.labels.includes(L.pending)) out.push(`${tag} has a message nobody handled`);
    if (i.pr && i.open) out.push(`${tag} is still open`);
    if (!i.pr && i.open && !i.labels.includes(L.question)) out.push(`${tag} is still open (${i.labels.join(', ')})`);
  }
  return out;
}
