// Part of the relay engine (scripts/relay.mjs): frozen machine stages (issue #754). A stage announced on a card while
// nothing runs for it (no job running nor queued) and nothing happened for FROZEN_MS is started again by the guard,
// FROZEN_MAX_TRIES times per PR head, with its state in an invisible note on the PR (lib/frozen.mjs decides).
// Its functions reach the other parts through the shared context `ctx` built by createRelay.
import { L, CHECKS_FAILED_MARKER, UPDATE_BRANCH_MARKER } from '../lib/labels.mjs';
import { isRateLimited } from '../lib/ratelimit.mjs';
import { isLostTurn } from '../lib/lock.mjs';
import { trustedCard, trustedAuthor } from '../lib/trust.mjs';
import { sendAlert } from '../lib/notify.mjs';
import { readOutage } from '../lib/outage.mjs';
import { readWatch, writeWatch, watchStep } from '../lib/watch.mjs';
import { readFrozen, writeFrozen, frozenStep, frozenCause, blockedText, outageAlertText, FROZEN_MAX_TRIES, FROZEN_MS, FROZEN_BLOCKED_MARKER } from '../lib/frozen.mjs';
import { PROJECT_WORKFLOW, turnStepName, prIssue, names, inPlace, say, linkedIssue, branchIssue, updateMark } from './shared.mjs';

// The stage each kind of frozen note stands for, as the card's block message names it.
const STAGE_NAMES = {
  checks: 'Contrôles automatiques',
  preview: "Vérification de l'aperçu",
  production: 'Vérification du site en ligne',
  launch: "Lancement de l'agent",
};
// What a frozen stage's block takes off the PR, and off its issue (the PR's step, and for a launch its lock).
const BLOCK_REMOVES = { checks: { pr: [L.checks, L.fixing], issue: [] }, launch: { pr: [L.fixing, L.running], issue: [L.running] } };
// The PR's step labels a preview check's block takes off, saved in its note for « réessaie ».
export const PREVIEW_STEPS = [L.checks, L.fixing, L.visualReview];
// The factory's state (lib/github.mjs getState) that remembers the outages already rung on the owner's phone.
export const ALERTS_STATE = 'frozen-alerts';

// The jobs of each machine stage, by name: « checks », or « <caller> / checks » from a reusable workflow.
export const FAMILIES = {
  checks: ['decide', 'checks', 'report'],
  preview: ['preview-wait', 'preview-open', 'preview'],
  production: ['production-open', 'production-smoke', 'production-step', 'production'],
  launch: ['agent-answer', 'agent-prepare', 'agent-build', 'release'],
};
const named = (name) => (j) => new RegExp(`(^|/ )${name}$`).test(j?.name || '');
const inFamily = (kind) => (j) => FAMILIES[kind].some((name) => named(name)(j));
const open = (j) => j?.status !== 'completed';
// Whether a job may be this PR's. Only the checks job names its PR (its « Machine turn (PR #n) » step): one that names
// another PR is not this one's. Any other job (no step yet, queued for a runner; preview-*, production-*, report, an
// agent job) says nothing of its card: it may be this one's, so it counts as this card's (final review of #754: a
// preview or live-site check that runs longer than 10 minutes was started again, then blocked while it ran).
const PR_STEP = /\(PR #(\d+)\)$/;
const mayBeFor = (j, pr) => {
  const marks = (j.steps || []).map((s) => PR_STEP.exec(s.name || '')).filter(Boolean);
  return !marks.length || marks.some((m) => Number(m[1]) === Number(pr));
};
// How far back the cause of a frozen stage is looked for in the runs dispatched on the default branch.
export const CAUSE_WINDOW_MS = 2 * 60 * 60_000;
// A launch run as a Claude routine is taken for never started only this long after its lock (review of #754).
export const ROUTINE_LAUNCH_MS = 2 * FROZEN_MS;

export function frozenPart(ctx) {
  const { gh, repo, env, now, log, sleep, fetchImpl } = ctx;
  const fromFork = (...a) => ctx.fromFork(...a);
  const liveLabels = (...a) => ctx.liveLabels(...a);

  // The open runs of the project's factory workflow with their jobs, read once per guard pass (`pass`). The run doing
  // this very pass is left out: its decide job is this one.
  function openRunJobs(pass) {
    pass.runs ||= (async () => {
      if (!gh.openRuns || !gh.runJobs) throw new Error('the Actions API is not available');
      const self = String(env?.GITHUB_RUN_ID || '');
      const runs = (await gh.openRuns(PROJECT_WORKFLOW)).filter((r) => String(r.id) !== self);
      const out = [];
      for (const run of runs) out.push({ run, jobs: (await gh.runJobs(run.id)) || [] });
      return out;
    })();
    return pass.runs;
  }

  // Whether something of this stage may still be under way for the PR: (a) a job of the stage on the PR's commit not
  // completed; (b) an open run whose decide job is not completed (or not listed yet: it may be this PR's), or whose job
  // of the stage is not completed and may be this PR's (mayBeFor). A list that cannot be read counts as running: never
  // relaunch on a failed read (the opposite of checksRunning, on purpose).
  async function stageRunning(kind, { pr, sha }, pass = {}) {
    try {
      if (!gh.commitJobs) return true;
      if (((await gh.commitJobs(sha)) || []).some((j) => inFamily(kind)(j) && open(j))) return true;
      for (const { jobs } of await openRunJobs(pass)) {
        if (!jobs.length || jobs.some((j) => named('decide')(j) && open(j))) return true;
        if (jobs.some((j) => inFamily(kind)(j) && open(j) && mayBeFor(j, pr))) return true;
      }
      return false;
    } catch (e) {
      if (isRateLimited(e) || isLostTurn(e)) throw e;
      log(`guard: runs of #${pr} not read (${e.message}): counted as running`);
      return true;
    }
  }

  // The stage's jobs of this PR in the runs that ended since `since` and do not hang on its commit: a pass dispatched
  // on the default branch (`checksFor` from the end of an agent run, a delivery, this guard's relaunches) hangs on
  // main's commit. Such a job is the PR's when it carries its « Machine turn » step, or when it has no step at all
  // (lost before starting: its PR is unknown, and whatever lost it, a dead dev server, lost the PR's too).
  // GitHub's schedule never asks for checks: its runs are not read (a tick every 5 minutes). Never further back than
  // CAUSE_WINDOW_MS: a pass lost earlier is not what froze the stage, and a card frozen for days would read every run.
  async function dispatchedJobs(kind, { pr, sha, since }) {
    if (!gh.runsSince || !gh.runJobs) return [];
    const turn = turnStepName(pr);
    const out = [];
    const from = Math.max(since, now() - CAUSE_WINDOW_MS);
    for (const run of (await gh.runsSince(PROJECT_WORKFLOW, new Date(from).toISOString())) || []) {
      if (run.head_sha === sha || run.event === 'schedule') continue; // on the commit: already read with its jobs
      for (const j of (await gh.runJobs(run.id)) || []) {
        if (inFamily(kind)(j) && (!(j.steps || []).length || j.steps.some((s) => s.name === turn))) out.push(j);
      }
    }
    return out;
  }

  // Why the stage froze, from its latest jobs (one per name: on the PR's commit, or dispatched for it since `since`)
  // and their annotations (refused on a private project without the « checks » right: then none). An unreadable list
  // gives what could be read.
  async function causeOf(kind, { pr, sha, since }) {
    const onCommit = ((await gh.commitJobs?.(sha).catch(() => null)) || []).filter(inFamily(kind));
    const dispatched = await dispatchedJobs(kind, { pr, sha, since }).catch((e) => { if (isRateLimited(e) || isLostTurn(e)) throw e; return []; });
    // A skipped job never ran: every run that asks for no checks lists its checks job so (a tick, any event).
    const jobs = [...onCommit, ...dispatched].filter((j) => j.conclusion !== 'skipped');
    const latest = new Map();
    for (const j of jobs) {
      const key = String(j.name || '').replace(/^.*\/ /, '');
      const had = latest.get(key);
      if (!had || Date.parse(j.started_at || 0) > Date.parse(had.started_at || 0) || (Date.parse(j.started_at || 0) === Date.parse(had.started_at || 0) && Number(j.id) > Number(had.id))) latest.set(key, j);
    }
    const last = [...latest.values()];
    const annotations = [];
    for (const j of last.filter((x) => ['failure', 'cancelled'].includes(x.conclusion))) {
      annotations.push(...((await gh.jobAnnotations?.(j.id).catch(() => null)) || []));
    }
    return frozenCause({ jobs: last, annotations });
  }

  // A stage that gave any result is no longer frozen: the card's line goes. Returns the PR as written. The checks'
  // note, and an agent launch's not blocked (checks that report: the agent did its work). A blocked launch belongs to
  // its card's « réessaie ».
  // The checks' count on this commit is kept until the report's outcome is written (dropReported, once the report
  // ended): a report that stops after this (the merge answers 502) must not give its stage 3 fresh tries each time
  // (final review of #754: relaunched every 10 minutes, without end). The note is only marked `reported` (no line, no
  // cause: it rings nothing). Checks blocked by the guard that report after all: their block is over (labels first,
  // the note last, so a failed call leaves what the next replay finds again).
  // `outage`: the report is a passing outage, not a result: a frozen block stays as it is (its « réessaie » restarts
  // the checks; without factory:checks retryOutages would never take the card, final review round 2).
  async function clearFrozen(pr, { outage = false } = {}) {
    const st = readFrozen(pr?.body);
    if (!st || (st.kind && st.kind !== 'checks' && !(st.kind === 'launch' && !st.blocked))) return pr;
    if (st.blocked && (outage || st.sha !== pr.head?.sha)) return pr;
    let next = null;
    if ((st.kind || 'checks') === 'checks' && st.blocked) {
      const issue = prIssue(pr);
      for (const k of [issue, pr.number].filter(Boolean)) await gh.removeLabel(k, L.blocked);
      log(`checks of #${pr.number} reported after their frozen block: the block is over`);
    } else if ((st.kind || 'checks') === 'checks' && st.sha === pr.head?.sha && Number(st.tries) >= 1) {
      if (st.reported) return pr;
      next = { kind: 'checks', sha: st.sha, tries: st.tries, at: st.at, reported: true };
    }
    const body = writeFrozen(pr.body, next);
    await gh.updateIssue(pr.number, { body });
    return { ...pr, body };
  }
  // Once the report ended (its outcome written), the count it kept goes.
  async function dropReported(n) {
    const pr = await gh.getPr(n);
    if (readFrozen(pr?.body)?.reported) await gh.updateIssue(n, { body: writeFrozen(pr.body, null) });
  }

  // The checks stage of one PR (label factory:checks): started again when frozen.
  async function frozenChecks(item, pass) {
    const n = item.number;
    const pr = await gh.getPr(n);
    if (!pr || pr.state !== 'open' || fromFork(pr)) return;
    const issue = prIssue(pr);
    const sha = pr.head?.sha;
    // A block whose writes did not all go through (a GitHub call failed): finished from what GitHub shows.
    let noted = readFrozen(pr.body);
    // Another stage's note (an agent launch): its block is its own while it is being written; otherwise it counts
    // nothing for the checks. Once told, the blocked label holds the checks (below): with it gone (an answer other than
    // « réessaie », the label put back by hand) the block is over and the checks follow their own rule again.
    if (noted?.kind && noted.kind !== 'checks') {
      if (noted.blocked && noted.sha === sha && !noted.told) return;
      noted = null;
    }
    if (noted?.blocked && noted.sha === sha && !noted.told) return finishBlock(pr, issue, noted, pass);
    const labels = await liveLabels(n);
    if (!labels.includes(L.checks)) return;
    // A « réessaie » whose last write (the note) did not go through: the card is no longer blocked, its stage waits on
    // its checks again. The note goes, and the stage gets 3 fresh tries (events.mjs, frozen-retry).
    if (noted?.blocked && noted.told && noted.sha === sha && !labels.includes(L.blocked) && !(issue && (await liveLabels(issue)).includes(L.blocked))) {
      pr.body = writeFrozen(pr.body, null);
      await gh.updateIssue(n, { body: pr.body });
      pass.notes?.delete(n);
      log(`guard: checks of #${n} no longer blocked: its frozen note cleared`);
      noted = null;
    }
    const held = [L.running, L.relaunch, L.blocked];
    if (held.some((l) => labels.includes(l))) return;
    if (issue && (await liveLabels(issue)).some((l) => held.includes(l))) return;
    // A PR in conflict gets no checks at all: unstickConflicts owns it.
    if (pr.mergeable_state === 'dirty') return;
    // A recognised passing outage has its own schedule (retryOutages), and its block its own « réessaie ».
    const outage = readOutage(pr.body);
    if (outage?.sha === sha && (outage.next || outage.blocked)) return;
    // Green checks whose preview is being checked keep factory:checks: that is the preview stage, not this one.
    const watch = readWatch(pr.body);
    if (watch?.kind === 'preview' && watch.sha === sha) return;
    const running = await stageRunning('checks', { pr: n, sha }, pass);
    const lastEventAt = Date.parse(pr.updated_at || '') || 0;
    const { action, state } = frozenStep(noted, { sha, now: now(), running, lastEventAt });
    if (action === 'wait' || action === 'blocked') return;
    // The passes of this stage since a little before its last move (or its last relaunch).
    const since = Math.min(lastEventAt, noted?.sha === sha && Number(noted.at) ? Number(noted.at) : Infinity) - FROZEN_MS;
    if (action === 'block') return blockFrozen({ pr, issue }, { ...state, kind: 'checks' }, await causeOf('checks', { pr: n, sha, since }), pass);
    let body = pr.body;
    let note = { ...state, kind: 'checks' };
    if (action === 'retry') {
      note = { ...note, cause: await causeOf('checks', { pr: n, sha, since }) };
      body = writeFrozen(body, note);
      // Written before the dispatch (started: false): a failed dispatch is made again next pass without a try more.
      await gh.updateIssue(n, { body });
      pass.notes?.set(n, note);
    }
    if (action !== 'confirm') {
      const ref = (await gh.getRepo())?.default_branch || 'main';
      await gh.dispatch(PROJECT_WORKFLOW, ref, { payload: JSON.stringify({ checksFor: n }) });
    }
    const started = writeFrozen(body, { ...note, started: true });
    // Past the dispatch, the write is tried again in place: a replay would dispatch twice.
    await inPlace({ sleep, log }, `frozen note of #${n}`, () => gh.updateIssue(n, { body: started }));
    pass.notes?.set(n, { ...note, started: true });
    if (action === 'retry') log(`guard: checks of #${n} frozen, started again (try ${note.tries} of ${FROZEN_MAX_TRIES})`);
    else if (action === 'redo') log(`guard: checks of #${n}: its relaunch was not dispatched, made again`);
  }

  // The launch an agent's lock on the PR stands for, from the factory's message that went with it (posted once the
  // agent was started, so after its lock): a branch update for this commit, or a fix of red checks (with the run to
  // read). Only these two: any other agent on a PR is left to its own rules. Null when none goes with this lock.
  async function lockedLaunch(n, sha, start) {
    const owner = String(repo || '').split('/')[0];
    const said = ((await gh.listComments(n)) || []).filter((c) => trustedAuthor(c, owner) && Date.parse(c.created_at || 0) >= start - 60_000
      && ((c.body || '').includes(CHECKS_FAILED_MARKER) || ((c.body || '').includes(UPDATE_BRANCH_MARKER) && (c.body || '').includes(updateMark(sha)))));
    const last = said.at(-1);
    if (!last) return null;
    if ((last.body || '').includes(UPDATE_BRANCH_MARKER)) return { stage: 'update-branch', extra: {} };
    const run = /actions\/runs\/(\d+)/.exec(last.body || '');
    return { stage: 'fix-checks', extra: { checksRun: run ? Number(run[1]) : null } };
  }

  // Whether the PR's head was committed since the lock was taken: the agent worked. Unknown counts as yes (never a
  // second agent on a read that failed).
  async function committedSince(sha, start) {
    try {
      const commit = await gh.getCommit?.(sha);
      const at = Date.parse(commit?.committer?.date || commit?.author?.date || '');
      return !Number.isFinite(at) || at >= start;
    } catch (e) {
      if (isRateLimited(e) || isLostTurn(e)) throw e;
      log(`guard: commit of #${sha} not read (${e.message}): counted as new`);
      return true;
    }
  }

  // How long a launch's lock waits for a sign of life. A Claude routine's first beat may come up to BEAT_MINUTES late
  // (a beat that failed is made again at its next tool call, agent/scripts/alive.mjs): twice the rule's 10 minutes.
  // On the « GitHub Actions » engine its open job says it runs (stageRunning): the rule's 10 minutes.
  const launchWait = () => (ctx.config?.runner === 'github-actions' ? FROZEN_MS : ROUTINE_LAUNCH_MS);

  // Why an agent launch froze. On the « GitHub Actions » engine, from its jobs like any stage. Run as a Claude routine,
  // the routine took the call (fireAgent throws otherwise): the task stopped with no result, nothing GitHub did.
  async function launchCause(pr, sha, since) {
    if (ctx.config?.runner !== 'github-actions') return 'no-result';
    return causeOf('launch', { pr, sha, since });
  }

  // An agent launch announced on a PR (factory:fixing and factory:running) that never started (issue #754): its lock
  // is FROZEN_MS old, the agent gave no sign of life and made no commit since, and no job of a launch runs. Started
  // again like the other stages (3 tries per commit, then the card is blocked). Never during the plan limit pause: no
  // try is counted then, and the card is never blocked for it. An agent stopped mid-work keeps its own rule
  // (relaunchIdle, releaseStaleLocks).
  async function frozenLaunch(item, pass) {
    const n = item.number;
    const pr = await gh.getPr(n);
    if (!pr || pr.state !== 'open' || fromFork(pr)) return;
    const issue = prIssue(pr);
    const sha = pr.head?.sha;
    let noted = readFrozen(pr.body);
    if (noted && noted.kind !== 'launch') noted = null; // another stage's note
    if (noted && noted.sha !== sha) noted = null;
    if (noted?.blocked && !noted.told) return finishBlock(pr, issue, noted, pass);
    const labels = await liveLabels(n);
    const issueLabels = issue ? await liveLabels(issue) : [];
    if (noted?.blocked) {
      // Still blocked: the owner's « réessaie » starts it.
      if (labels.includes(L.blocked) || issueLabels.includes(L.blocked)) return;
      // A « réessaie » whose last write (the note) did not go through: 3 fresh tries.
      pr.body = writeFrozen(pr.body, null);
      await gh.updateIssue(n, { body: pr.body });
      pass.notes?.delete(n);
      log(`guard: agent launch of #${n} no longer blocked: its frozen note cleared`);
      noted = null;
    }
    // A relaunch noted but not made (its launch stopped on a rate limit), or refused for good (fireAgent threw): the
    // lock is off already, the next passes still owe it a try, then the block (final review of #754).
    const owed = noted && !noted.blocked && (noted.started === false || noted.refused);
    if (!labels.includes(L.fixing) || !(labels.includes(L.running) || owed)) return;
    const held = [L.relaunch, L.blocked];
    if (held.some((l) => labels.includes(l) || issueLabels.includes(l))) return;
    pass.pause ||= ctx.planPause();
    if ((await pass.pause).active) return;
    const start = (await ctx.lockStart(n)) ?? (owed ? Number(noted.at) || null : null);
    if (start === null || now() - start < launchWait()) return;
    if (await ctx.lastAlive([n, issue], start)) return;
    if (await committedSince(sha, start)) return;
    const which = noted?.stage ? { stage: noted.stage, extra: noted.extra || {} } : await lockedLaunch(n, sha, start);
    if (!which) return;
    // A relaunch noted but not confirmed, whose lock was taken since: it started (here, or saved and started by
    // retryLaunches).
    const relaunched = noted?.started === false && labels.includes(L.running) && start >= Number(noted.at);
    const running = relaunched || (await stageRunning('launch', { pr: n, sha }, pass));
    const { action, state } = frozenStep(noted, { sha, now: now(), running, lastEventAt: start });
    if (action === 'wait' || action === 'blocked') return;
    const since = start - FROZEN_MS;
    const { refused, ...kept } = state;
    let note = { ...kept, kind: 'launch', stage: which.stage, extra: which.extra };
    if (action === 'block') return blockFrozen({ pr, issue }, note, await launchCause(n, sha, since), pass);
    let body = pr.body;
    if (action === 'retry') {
      note = { ...note, cause: await launchCause(n, sha, since) };
      body = writeFrozen(body, note);
      // Written before the launch (started: false): a launch that fails is made again next pass without a try more.
      await gh.updateIssue(n, { body });
      pass.notes?.set(n, note);
    }
    if (action !== 'confirm') {
      // The lock goes first: the launch takes it again, and a launch saved for later (retryLaunches) holds none.
      // The issue's first, the PR's last: until the PR's goes, a failed call leaves the card as this pass found it
      // (fixing and running on the PR), and the next pass makes the relaunch again (redo).
      for (const k of [issue, n].filter(Boolean)) await gh.removeLabel(k, L.running);
      let started;
      try {
        started = await ctx.launch({ stage: which.stage, issue, pr: n, extra: { ...which.extra, relaunch: true }, quiet: true });
      } catch (e) {
        // Refused for a reason that does not pass by itself (the routine's 4xx, its secrets gone, the factory not
        // installed): no agent, no lock. The try is spent; the next passes try again, then block the card with its
        // message. A rate limit or a lost turn leaves the note unconfirmed: the relaunch is made again, no try more.
        if (isRateLimited(e) || isLostTurn(e)) throw e;
        await gh.updateIssue(n, { body: writeFrozen(body, { ...note, started: true, refused: true }) });
        pass.notes?.set(n, { ...note, started: true, refused: true });
        return log(`guard: agent launch of #${n} refused (${e.message}): try ${note.tries} of ${FROZEN_MAX_TRIES} spent`);
      }
      // Saved for a passing failure, or held: retryLaunches owns it from here (the card carries factory:relaunch).
      if (!started) return log(`guard: agent launch of #${n} not started again now: left to its saved relaunch`);
    }
    const confirmed = writeFrozen(body, { ...note, started: true });
    // The agent is started: the write is tried again in place, never a second agent.
    await inPlace({ sleep, log }, `frozen note of #${n}`, () => gh.updateIssue(n, { body: confirmed }));
    pass.notes?.set(n, { ...note, started: true });
    if (action === 'retry') log(`guard: agent launch of #${n} (${which.stage}) never started, started again (try ${note.tries} of ${FROZEN_MAX_TRIES})`);
    else if (action === 'redo') log(`guard: agent launch of #${n}: its relaunch was not made, made again`);
  }

  // A preview or live-site check the factory waits for (its watch note, lib/watch.mjs): the frozen rule, as for the
  // other stages (issue #754). `item`: the PR (preview) or the release request (live site) carrying the note;
  // `target`: the card blocked when it gives up; `pr`: the PR named in its message (none for a release);
  // `steps`: the PR's step labels taken off with the block and given back by « réessaie »; `payload`: what is
  // dispatched to check again, never a deployment. Called by retryLostChecks (watch.mjs) once its guards passed.
  async function frozenWatch({ item, st, target, pr = null, steps = [], payload, running: runningOn }, pass = {}) {
    const n = item.number;
    const kind = st.kind;
    let body = item.body;
    const running = await stageRunning(kind, runningOn, pass);
    const lastEventAt = Date.parse(item.updated_at || '') || 0;
    const { action, state } = watchStep(st, { now: now(), running, lastEventAt });
    if (action === 'wait' || action === 'blocked') return;
    const since = Math.min(lastEventAt, Number(st.at) || Infinity) - FROZEN_MS;
    if (action === 'block') {
      const { started, ...rest } = state;
      const cause = await causeOf(kind, { ...runningOn, since });
      const note = { ...rest, blocked: true, cause, blockedAt: now(), labels: steps };
      body = writeWatch(body, note);
      await gh.updateIssue(n, { body });
      log(`guard: ${kind} check of #${n} frozen after ${note.tries} tries: blocked (${cause})`);
      return finishWatchBlock({ ...item, body }, note, { target, pr });
    }
    let note = state;
    if (action === 'retry') {
      note = { ...note, cause: await causeOf(kind, { ...runningOn, since }) };
      body = writeWatch(body, note);
      // Written before the dispatch (started: false): a failed dispatch is made again next pass without a try more.
      await gh.updateIssue(n, { body });
    }
    if (action !== 'confirm') {
      const ref = (await gh.getRepo())?.default_branch || 'main';
      await gh.dispatch(PROJECT_WORKFLOW, ref, { payload: JSON.stringify(payload) });
    }
    // Past the dispatch, the write is tried again in place: a replay would dispatch twice.
    await inPlace({ sleep, log }, `watch note of #${n}`, () => gh.updateIssue(n, { body: writeWatch(body, { ...note, started: true }) }));
    if (action === 'retry') log(`guard: ${kind} check of #${n} never reported, started again (try ${note.tries} of ${FROZEN_MAX_TRIES})`);
    else if (action === 'redo') log(`guard: ${kind} check of #${n}: its relaunch was not dispatched, made again`);
  }
  // The writes of a check's block after its note, each found again from GitHub by the next pass if one fails.
  async function finishWatchBlock(item, note, { target, pr = null }) {
    const n = item.number;
    for (const l of note.labels || []) await gh.removeLabel(n, l);
    if (!(await blockTold(target, note.blockedAt))) {
      await gh.comment(target, `${FROZEN_BLOCKED_MARKER}\n${say(blockedText(STAGE_NAMES[note.kind], pr, note.cause))}`);
    }
    await gh.addLabels(target, [L.blocked]);
    await inPlace({ sleep, log }, `watch note of #${n}`, () => gh.updateIssue(n, { body: writeWatch(item.body, { ...note, told: true }) }));
  }

  // One pass over the trusted open PRs: each machine stage that froze is started again. One card that fails never
  // stops the others (logged, looked at again next pass); a rate limit or a lost turn ends the pass.
  async function frozenStages(ownerLogin) {
    const owner = ownerLogin || String(repo || '').split('/')[0];
    const pass = {};
    const listed = await gh.listPulls?.().catch((e) => { if (isRateLimited(e) || isLostTurn(e)) throw e; log(`guard: open PRs not read (${e.message})`); return null; });
    // Unread, the outages are left as they are: an empty list would end them and ring them again next pass.
    if (!listed) return;
    const prs = listed.filter((p) => !fromFork(p) && trustedCard(p, owner));
    pass.notes = new Map(prs.map((p) => [p.number, readFrozen(p.body)]).filter(([, note]) => note));
    for (const p of prs) {
      // A card whose block was not finished may have lost its step's labels already: it is looked at too.
      const note = pass.notes.get(p.number);
      const labels = names(p.labels);
      const unfinished = note?.blocked && !note.told;
      // A launch relaunch owed (not made, or refused) has no lock any more: looked at all the same.
      const owed = note?.kind === 'launch' && !note.blocked && (note.started === false || note.refused) && note.sha === p.head?.sha;
      const fixing = labels.includes(L.fixing) && (labels.includes(L.running) || owed);
      let part = null;
      // A blocked agent launch is looked at again only once its PR is fixed again (« réessaie »), or to finish its block.
      // Its PR back on its checks (the block over without « réessaie »): the checks follow their own rule.
      if (note?.kind === 'launch' && note.blocked) part = unfinished || fixing ? frozenLaunch : labels.includes(L.checks) ? frozenChecks : null;
      else if (labels.includes(L.checks) || (unfinished && (note.kind || 'checks') === 'checks')) part = frozenChecks;
      else if (fixing) part = frozenLaunch;
      if (!part) continue;
      try { await part(p, pass); } catch (e) {
        if (isRateLimited(e) || isLostTurn(e)) throw e;
        log(`guard: frozen ${part === frozenLaunch ? 'agent launch' : 'checks'} of #${p.number}: ${e.message}`);
      }
    }
    await alertOutages(prs, pass);
  }

  // The guard gives up on a frozen stage: the note says so first (blocked, with its cause), then the card is blocked
  // like a long outage blocks it, and the owner is told why on the card. Each write after the note is found again from
  // GitHub by the next pass if one fails (finishBlock), never made twice.
  async function blockFrozen({ pr, issue }, state, cause, pass = {}) {
    const { started, ...rest } = state;
    const note = { ...rest, blocked: true, cause, blockedAt: now() };
    const body = writeFrozen(pr.body, note);
    await gh.updateIssue(pr.number, { body });
    pass.notes?.set(pr.number, note);
    log(`guard: ${note.kind === 'launch' ? 'agent launch' : 'checks'} of #${pr.number} frozen after ${note.tries} tries: blocked (${cause})`);
    return finishBlock({ ...pr, body }, issue, note, pass);
  }
  async function finishBlock(pr, issue, note, pass = {}) {
    const n = pr.number;
    const target = issue || n;
    const removes = BLOCK_REMOVES[note.kind] || BLOCK_REMOVES.checks;
    for (const l of removes.pr) await gh.removeLabel(n, l);
    if (issue) for (const l of removes.issue) await gh.removeLabel(issue, l);
    // The message goes before the blocked label: a card blocked without it would ring the owner's phone as a card of
    // its own (notifyWaiting skips a card whose latest factory message is this one). Posted once per block: one already
    // there (a write after it failed) is not posted again.
    if (!(await blockTold(target, note.blockedAt))) {
      await gh.comment(target, `${FROZEN_BLOCKED_MARKER}\n${say(blockedText(STAGE_NAMES[note.kind] || STAGE_NAMES.checks, n, note.cause))}`);
    }
    await gh.addLabels(target, [L.blocked]);
    const told = { ...note, told: true };
    // Past the message, tried again in place; if it still fails, the next pass finds the message and posts nothing.
    await inPlace({ sleep, log }, `frozen note of #${n}`, () => gh.updateIssue(n, { body: writeFrozen(pr.body, told) }));
    pass.notes?.set(n, told);
  }
  async function blockTold(n, since) {
    const at = Number(since) || 0;
    const owner = String(repo || '').split('/')[0];
    const comments = (gh.listCommentsSince ? await gh.listCommentsSince(n, new Date(at).toISOString()) : await gh.listComments(n)) || [];
    return comments.some((c) => trustedAuthor(c, owner) && (c.body || '').includes(FROZEN_BLOCKED_MARKER) && Date.parse(c.created_at || 0) >= at);
  }

  // One phone alert per outage (issue #754): the cards blocked by a frozen stage are grouped by cause, and a cause not
  // rung yet rings once, counting its blocked cards and the ones being started again for the same cause. Once no card
  // is blocked for a cause any more, the outage is over: the next one rings again. The message names the project: it
  // goes to the owner's phone only, never on a card nor in a file.
  async function alertOutages(prs, pass) {
    const topic = (env?.NTFY_TOPIC || '').trim();
    if (!topic || !gh.getState || !gh.setState) return;
    try {
      const open = new Map(prs.map((p) => [p.number, p]));
      // Each card's note on its current commit, with the card the alert opens: the frozen notes of the PRs, their
      // preview checks (watch notes), and the release requests' live-site checks.
      const owner = String(repo || '').split('/')[0];
      const current = [...(pass.notes || new Map())].filter(([n, note]) => note && open.get(n)?.head?.sha === note.sha)
        .map(([n, note]) => [prIssue(open.get(n)) || n, note]);
      for (const p of prs) {
        const watch = readWatch(p.body);
        if (watch?.kind === 'preview' && watch.sha === p.head?.sha) current.push([prIssue(p) || p.number, watch]);
      }
      const releases = await gh.listIssues({ labels: L.production }).catch((e) => { if (isRateLimited(e) || isLostTurn(e)) throw e; return null; });
      // Unread, the outages are left as they are: a list missing would end them and ring them again next pass.
      if (!releases) return;
      for (const r of releases) {
        const watch = !r.pull_request && trustedCard(r, owner) ? readWatch(r.body) : null;
        if (watch?.kind === 'production') current.push([r.number, watch]);
      }
      const blocked = new Map();
      for (const [n, note] of current) if (note.blocked && note.cause) blocked.set(note.cause, [...(blocked.get(note.cause) || []), n]);
      const saved = (await gh.getState(ALERTS_STATE)) || {};
      const state = { ...saved };
      for (const cause of Object.keys(state)) if (!blocked.has(cause)) delete state[cause];
      const rung = [...blocked].filter(([cause]) => !state[cause]);
      for (const [cause] of rung) state[cause] = { since: now() };
      if (JSON.stringify(state) === JSON.stringify(saved)) return;
      // A phone alert is not a GitHub write: the turn is asked explicitly, and the alert is noted before it goes (a run
      // stopped in between must not ring twice).
      if (rung.length) gh.assertTurn?.();
      const save = () => gh.setState(ALERTS_STATE, Object.keys(state).length ? state : null);
      await save();
      const project = String(repo || '').split('/')[1] || repo;
      let missed = false;
      for (const [cause, cards] of rung) {
        const retried = current.filter(([, note]) => !note.blocked && Number(note.tries) >= 1 && note.cause === cause).length;
        const click = `https://github.com/${repo}/issues/${cards[0]}`;
        if (await sendAlert({ topic, message: outageAlertText(project, cause, cards.length + retried), click, fetchImpl })) {
          log(`guard: outage alert sent (${cause}, ${cards.length + retried} cards)`);
          continue;
        }
        log(`guard: outage alert not sent (${cause}): tried again next pass`);
        delete state[cause];
        missed = true;
      }
      if (missed) await save();
    } catch (e) {
      if (isRateLimited(e) || isLostTurn(e)) throw e;
      log(`guard: outage alerts: ${e.message}`);
    }
  }

  // The card's open PR whose frozen stage is blocked, for the owner's « réessaie » (issue #754), or null. Never a PR
  // from a fork nor one of an author the factory does not trust: anyone can write that note in a description.
  // Also a preview check blocked on the PR (its watch note, on its current commit), and a release request whose
  // live-site check is blocked (the request itself, `pr` null).
  async function frozenBlocked(ev) {
    const owner = String(repo || '').split('/')[0];
    if (ev.kind === 'issue') {
      const card = await gh.getIssue(ev.number);
      const watch = card && card.state !== 'closed' && !card.pull_request && trustedCard(card, owner) ? readWatch(card.body) : null;
      if (watch?.kind === 'production' && watch.blocked) return { pr: null, issue: ev.number, kind: 'production' };
    }
    const prs = ev.kind === 'pr'
      ? [await gh.getPr(ev.number)]
      : ((await gh.listPulls?.()) || []).filter((p) => linkedIssue(p.body) === ev.number || branchIssue(p) === ev.number);
    const usable = prs.filter((p) => p && p.state !== 'closed' && !fromFork(p) && trustedCard(p, owner));
    const pr = usable.find((p) => readFrozen(p.body)?.blocked);
    if (pr) return { pr: pr.number, issue: prIssue(pr), kind: readFrozen(pr.body).kind || 'checks' };
    const previewed = usable.find((p) => { const w = readWatch(p.body); return w?.kind === 'preview' && w.blocked && w.sha === p.head?.sha; });
    return previewed ? { pr: previewed.number, issue: prIssue(previewed), kind: 'preview' } : null;
  }

  // « réessaie » on a card whose preview or live-site check is blocked (issue #754): the check only starts again, with
  // 3 tries, never a deployment nor a checks pass. The PR's step labels come back first, the blocked labels go next
  // (until then a re-run decision makes this same retry); past that, the writes are tried again in place, and a note
  // left blocked on a card no longer blocked is turned by the guard into 3 fresh tries (retryLostChecks). The check is
  // dispatched only once its fresh note (started: false) is written: the guard makes the dispatch again otherwise.
  async function watchRetry(action, n) {
    const holder = action.kind === 'preview' ? action.pr : action.issue;
    const item = action.kind === 'preview' ? await gh.getPr(holder) : await gh.getIssue(holder);
    const st = readWatch(item?.body);
    if (!st?.blocked) return log(`frozen retry: #${holder} has no blocked check any more`);
    if (st.labels?.length) await gh.addLabels(holder, st.labels);
    for (const k of new Set([holder, n, action.issue].filter(Boolean))) await gh.removeLabel(k, L.blocked);
    const { blocked, told, cause, blockedAt, labels, started, ...rest } = st;
    const fresh = { ...rest, tries: 0, at: now(), started: false };
    let noted = false;
    await inPlace({ sleep, log }, `watch note of #${holder}`, async () => { await gh.updateIssue(holder, { body: writeWatch(item.body, fresh) }); noted = true; });
    if (noted) {
      const payload = action.kind === 'preview' ? { previewCheck: { pr: action.pr, sha: st.sha } } : { prodCheck: st.check };
      const ref = (await gh.getRepo().catch(() => null))?.default_branch || 'main';
      let sent = false;
      await inPlace({ sleep, log }, `${action.kind} check of #${holder} started again`, async () => { await gh.dispatch(PROJECT_WORKFLOW, ref, { payload: JSON.stringify(payload) }); sent = true; });
      if (sent) await inPlace({ sleep, log }, `watch note of #${holder}`, () => gh.updateIssue(holder, { body: writeWatch(item.body, { ...fresh, started: true }) }));
    }
    await inPlace({ sleep, log }, `#${n} frozen retry told`, () => gh.comment(n, say("C'est noté : je relance l'étape, avec de nouveau 3 essais.")));
  }

  // « réessaie » on a card whose agent launch never started (issue #754): the same agent is started again, with 3
  // tries. Until it starts, a re-run decision makes this same retry; once started, its card moves in place
  // (afterLaunch), and a note left blocked on a card no longer blocked is cleared by the guard (frozen.mjs).
  async function launchRetry(action, n) {
    const pr = await gh.getPr(action.pr);
    const st = readFrozen(pr?.body);
    if (!st?.blocked || !st.stage) return log(`frozen retry: PR #${action.pr} has no blocked launch any more`);
    const target = action.issue || action.pr;
    const started = await ctx.launch({ stage: st.stage, issue: action.issue, pr: action.pr, extra: { ...(st.extra || {}), relaunch: true }, quiet: true, owner: true, then: {
      labels: [{ n: action.pr, add: [L.fixing] }, ...[...new Set([target, action.pr, n])].map((k) => ({ n: k, remove: [L.blocked] }))],
      comments: [{ n, body: say("C'est noté : je relance l'étape, avec de nouveau 3 essais.") }],
    } });
    if (!started) return log(`frozen retry: the agent of PR #${action.pr} is saved for later`);
    await inPlace({ sleep, log }, `frozen note of #${action.pr}`, async () => {
      const fresh = await gh.getPr(action.pr);
      await gh.updateIssue(action.pr, { body: writeFrozen(fresh?.body ?? pr.body, null) });
    });
  }

  return { frozenStages, stageRunning, clearFrozen, dropReported, openRunJobs, dispatchedJobs, causeOf, frozenChecks, frozenLaunch, frozenWatch, finishWatchBlock, blockFrozen, finishBlock, blockTold, alertOutages, frozenBlocked, watchRetry, launchRetry, lockedLaunch, committedSince, launchCause, launchWait };
}
