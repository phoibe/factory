// Part of the relay engine (scripts/relay.mjs): frozen machine stages (issue #754). A stage announced on a card while
// nothing runs for it (no job running nor queued) and nothing happened for FROZEN_MS is started again by the guard,
// FROZEN_MAX_TRIES times per PR head, with its state in an invisible note on the PR (lib/frozen.mjs decides).
// Its functions reach the other parts through the shared context `ctx` built by createRelay.
import { L } from '../lib/labels.mjs';
import { isRateLimited } from '../lib/ratelimit.mjs';
import { isLostTurn } from '../lib/lock.mjs';
import { trustedCard, trustedAuthor } from '../lib/trust.mjs';
import { sendAlert } from '../lib/notify.mjs';
import { readOutage } from '../lib/outage.mjs';
import { readWatch } from '../lib/watch.mjs';
import { readFrozen, writeFrozen, frozenStep, frozenCause, blockedText, outageAlertText, FROZEN_MAX_TRIES, FROZEN_MS, FROZEN_BLOCKED_MARKER } from '../lib/frozen.mjs';
import { PROJECT_WORKFLOW, turnStepName, prIssue, names, inPlace, say, linkedIssue, branchIssue } from './shared.mjs';

// The stage each kind of frozen note stands for, as the card's block message names it.
const STAGE_NAMES = { checks: 'Contrôles automatiques' };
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
// How far back the cause of a frozen stage is looked for in the runs dispatched on the default branch.
export const CAUSE_WINDOW_MS = 2 * 60 * 60_000;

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
  // of the stage is not completed and carries this PR's « Machine turn » step or has no step yet (queued for a runner:
  // its PR is unknown, so it counts). A list that cannot be read counts as running: never relaunch on a failed read
  // (the opposite of checksRunning, on purpose).
  async function stageRunning(kind, { pr, sha }, pass = {}) {
    try {
      if (!gh.commitJobs) return true;
      if (((await gh.commitJobs(sha)) || []).some((j) => inFamily(kind)(j) && open(j))) return true;
      const turn = turnStepName(pr);
      for (const { jobs } of await openRunJobs(pass)) {
        if (!jobs.length || jobs.some((j) => named('decide')(j) && open(j))) return true;
        if (jobs.some((j) => inFamily(kind)(j) && open(j) && (!(j.steps || []).length || j.steps.some((s) => s.name === turn)))) return true;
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

  // A stage that gave any result is no longer frozen: its note goes (and the card's line with it). Returns the PR as
  // written. Only the checks' note: another kind belongs to its own stage.
  async function clearFrozen(pr) {
    const st = readFrozen(pr?.body);
    if (!st || (st.kind && st.kind !== 'checks')) return pr;
    const body = writeFrozen(pr.body, null);
    await gh.updateIssue(pr.number, { body });
    return { ...pr, body };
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
      // A card whose block was not finished may have lost factory:checks already: it is looked at too.
      const note = pass.notes.get(p.number);
      if (!names(p.labels).includes(L.checks) && !(note?.blocked && !note.told)) continue;
      try { await frozenChecks(p, pass); } catch (e) {
        if (isRateLimited(e) || isLostTurn(e)) throw e;
        log(`guard: frozen checks of #${p.number}: ${e.message}`);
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
    log(`guard: checks of #${pr.number} frozen after ${note.tries} tries: blocked (${cause})`);
    return finishBlock({ ...pr, body }, issue, note, pass);
  }
  async function finishBlock(pr, issue, note, pass = {}) {
    const n = pr.number;
    const target = issue || n;
    await gh.removeLabel(n, L.checks);
    await gh.removeLabel(n, L.fixing);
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
      const current = [...(pass.notes || new Map())].filter(([n, note]) => note && open.get(n)?.head?.sha === note.sha);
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
        const first = open.get(cards[0]);
        const click = `https://github.com/${repo}/issues/${prIssue(first) || first.number}`;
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
  async function frozenBlocked(ev) {
    const owner = String(repo || '').split('/')[0];
    const prs = ev.kind === 'pr'
      ? [await gh.getPr(ev.number)]
      : ((await gh.listPulls?.()) || []).filter((p) => linkedIssue(p.body) === ev.number || branchIssue(p) === ev.number);
    const pr = prs.find((p) => p && p.state !== 'closed' && !fromFork(p) && trustedCard(p, owner) && readFrozen(p.body)?.blocked);
    return pr ? { pr: pr.number, issue: prIssue(pr), kind: readFrozen(pr.body).kind || 'checks' } : null;
  }

  return { frozenStages, stageRunning, clearFrozen, openRunJobs, dispatchedJobs, causeOf, frozenChecks, blockFrozen, finishBlock, blockTold, alertOutages, frozenBlocked };
}
