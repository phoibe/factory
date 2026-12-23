// Part of the relay engine (scripts/relay.mjs): the stuck-card detector (issue #792), run by the guard at each
// heartbeat. It replaces the frozen stages, the lost reports, the outage retries and the other per-case repairs: a card
// that does not wait for the owner and has not moved for an hour gets the one repair that fits (relaunch a stopped
// agent, answer the owner's last message or redo the merge that followed it, release a stale lock, finish a merged
// card); still unmoved 15 minutes later it is red on the board with its reason, and the owner gets one ntfy alert.
// The clocks live in the factory state `stuck` (lib/github.mjs getState), never on the cards: a write there would be a move.
// Its functions reach the other parts through the shared context `ctx` built by createRelay.
import { L, AGENT_MARKER, SESSION_MARKER, CHECKS_FAILED_MARKER, UPDATE_BRANCH_MARKER, buildStage, isIdea } from '../lib/labels.mjs';
import { isRateLimited, isGitHubDown } from '../lib/ratelimit.mjs';
import { isLostTurn } from '../lib/lock.mjs';
import { trustedCard, trustedAuthor } from '../lib/trust.mjs';
import { sendAlert, NOTIFIED_MARKER } from '../lib/notify.mjs';
import { aliveAt } from '../../agent/scripts/alive.mjs';
import { readRelaunch } from '../lib/relaunch.mjs';
import { cardPhase, stepSig, stuckStep, jobCause, stuckAlertText, STUCK_STATE, STUCK_REASONS, STUCK_MARKER, ALIVE_START_MS, STUCK_MS, RED_AFTER_MS } from '../lib/stuck.mjs';
import { humanMinutes } from '../../panel/eta.mjs';
import { isDocsBranch } from '../lib/decide.mjs';
import { PROJECT_WORKFLOW, ALIVE_MINUTES, prIssue, names, ownerOf, say, updateMark, inPlace, labelTrusted } from './shared.mjs';

// The kinds of request a card is made of: an issue without one is no factory card.
const KINDS = [L.feature, L.bug, L.project, L.audit, L.stack, L.hunt, L.uiPolish];
export const STEP_LABELS = [L.building, L.running, L.fixing, L.specReview, L.grilling, L.checks, L.production, L.autoGo, L.close, L.pending];
// The jobs a card may be waiting on, by name: « checks », or « <caller> / checks » from a reusable workflow.
const named = (name) => (j) => new RegExp(`(^|/ )${name}$`).test(j?.name || '');
const open = (j) => j?.status !== 'completed';
// Whether a job may be this PR's: only the checks job names its PR (its « Machine turn (PR #n) » step); any other job
// says nothing of its card, so it may be this one's.
const PR_STEP = /\(PR #(\d+)\)$/;
const mayBeFor = (j, pr) => {
  const marks = (j.steps || []).map((s) => PR_STEP.exec(s.name || '')).filter(Boolean);
  return !pr || !marks.length || marks.some((m) => Number(m[1]) === Number(pr));
};

// The project's owner, from « owner/name ».
// The agent's last sign of life on the card (its « Dernier lancement » note, by a trusted author only), or null.
const aliveOf = (comments, owner) => aliveAt(comments.find((c) => (c.body || '').includes(SESSION_MARKER) && trustedAuthor(c, owner))?.body);

export function stuckPart(ctx) {
  const { gh, repo, env, now, log, fetchImpl, sleep } = ctx;
  const fromFork = (...a) => ctx.fromFork(...a);
  const lockStart = (...a) => ctx.lockStart(...a);
  const launch = (...a) => ctx.launch(...a);
  const handle = (...a) => ctx.handle(...a);
  const closeMerged = (...a) => ctx.closeMerged(...a);

  // The open runs of the project's factory workflow with their jobs, read once per heartbeat; the run doing this very
  // pass is left out. Unreadable: null (every card counts as busy, never red on a read that failed).
  async function openRunJobs(pass) {
    pass.runs ||= (async () => {
      if (!gh.openRuns || !gh.runJobs) return [];
      const self = String(env?.GITHUB_RUN_ID || '');
      const out = [];
      for (const run of (await gh.openRuns(PROJECT_WORKFLOW)) || []) {
        if (String(run.id) !== self) out.push((await gh.runJobs(run.id)) || []);
      }
      return out;
    })().catch((e) => { if (isRateLimited(e) || isLostTurn(e)) throw e; log(`stuck: runs not read (${e.message})`); return null; });
    return pass.runs;
  }

  // Whether something works for the card now: a run deciding or a job that may be its own, a job open on its PR's head,
  // or its agent (a lock under ALIVE_START_MS, or a sign of life under ALIVE_MINUTES). Unknown is busy.
  async function busy(card, comments, pass) {
    const runs = await openRunJobs(pass);
    if (runs === null) return true;
    for (const jobs of runs) {
      if (!jobs.length || jobs.some((j) => named('decide')(j) && open(j))) return true;
      if (jobs.some((j) => open(j) && mayBeFor(j, card.pr?.number))) return true;
    }
    if (card.pr?.head?.sha && gh.commitJobs) {
      try { if (((await gh.commitJobs(card.pr.head.sha)) || []).some(open)) return true; } catch (e) { if (isRateLimited(e) || isLostTurn(e)) throw e; return true; }
    }
    if (card.labels.includes(L.running)) {
      const start = await lockStart(card.lockOn);
      if (start !== null && now() - start < ALIVE_START_MS) return true;
      const alive = aliveOf(comments, ownerOf(repo));
      if (alive !== null && (start === null || alive >= start) && now() - alive < ALIVE_MINUTES * 60_000) return true;
    }
    return false;
  }

  // The latest move GitHub shows: a message by a trusted author (the repairs' own and the alerts' notes aside), the
  // agent's sign of life, the PR's head commit.
  async function lastMove(card, comments) {
    let at = 0;
    for (const c of comments) {
      if (!trustedAuthor(c, ownerOf(repo))) continue;
      const body = c.body || '';
      if (body.includes(STUCK_MARKER) || body.includes(NOTIFIED_MARKER) || body.includes(SESSION_MARKER)) continue;
      at = Math.max(at, Date.parse(c.created_at || '') || 0);
    }
    at = Math.max(at, aliveOf(comments, ownerOf(repo)) || 0);
    if (card.pr?.head?.sha && gh.getCommit) {
      const commit = await gh.getCommit(card.pr.head.sha).catch((e) => { if (isRateLimited(e) || isLostTurn(e)) throw e; return null; });
      at = Math.max(at, Date.parse(commit?.committer?.date || commit?.author?.date || '') || 0);
    }
    return at;
  }

  async function threadOf(card) {
    const out = [];
    for (const n of [card.issue?.number, card.pr?.number].filter(Boolean)) out.push(...((await gh.listComments(n)) || []));
    return out.sort((a, b) => Date.parse(a.created_at || 0) - Date.parse(b.created_at || 0));
  }

  // The owner spoke last: his latest message is newer than the factory's latest one.
  function ownerSpokeLast(comments) {
    const trusted = comments.filter((c) => trustedAuthor(c, ownerOf(repo)) && !(c.body || '').includes(NOTIFIED_MARKER) && !(c.body || '').includes(SESSION_MARKER));
    const last = trusted.at(-1);
    return Boolean(last && !(last.body || '').includes(AGENT_MARKER) && last.user?.login === ownerOf(repo));
  }

  // The stage an agent stopped mid-work is relaunched with: a PR's fix (red checks or a branch update), the card's build
  // (or its foundation), or else « resume », which reads the thread and goes on.
  function relaunchStage(card, comments) {
    const pr = card.pr;
    if (pr && card.prLabels.includes(L.fixing)) {
      const said = comments.filter((c) => trustedAuthor(c, ownerOf(repo)) && ((c.body || '').includes(CHECKS_FAILED_MARKER) || ((c.body || '').includes(UPDATE_BRANCH_MARKER) && (c.body || '').includes(updateMark(pr.head?.sha)))));
      const last = said.at(-1);
      if (last && (last.body || '').includes(UPDATE_BRANCH_MARKER)) return { stage: 'update-branch', extra: {} };
      if (last) { const run = /actions\/runs\/(\d+)/.exec(last.body || ''); return { stage: 'fix-checks', extra: { checksRun: run ? Number(run[1]) : null } }; }
    }
    if (!pr && card.issueLabels.includes(L.building)) return { stage: card.issueLabels.includes(L.project) ? 'foundation' : buildStage(card.issueLabels), extra: {} };
    return { stage: 'resume', extra: {} };
  }

  // The repair that fits the card's phase (REPAIRS of scripts/lib/stuck.mjs), or null: R3 (a stale lock released, the end of the run replayed, which also
  // answers the owner's last message), R1 (the stopped agent relaunched where it was), R2 (a merged card finished).
  function repairOf(card, phase) {
    const n = card.lockOn;
    const replay = async (ownerLogin) => {
      if (card.labels.includes(L.running)) for (const k of [card.issue?.number, card.pr?.number].filter(Boolean)) await gh.removeLabel(k, L.running);
      await handle({ kind: 'replay', event: 'issues', action: 'unlabeled', removedLabel: L.running, number: n, labels: [] }, { ownerLogin });
      log(`stuck: #${n} replayed (${phase})`);
    };
    if (phase === 'merge') return async () => { await closeMerged([card.pr]); log(`stuck: #${n} merged card finished`); };
    if (phase === 'answer') return replay;
    if (phase === 'agent') {
      // Messages written while the dead agent held its lock: its run's end is replayed, which answers them.
      if (card.labels.includes(L.pending)) return replay;
      return async (_ownerLogin, comments) => {
        // The stopped agent's stale lock goes first (R3), then it is relaunched where it was (R1).
        if (card.labels.includes(L.running)) for (const k of [card.issue?.number, card.pr?.number].filter(Boolean)) await gh.removeLabel(k, L.running);
        const { stage, extra } = relaunchStage(card, comments);
        const target = card.issue?.number || card.pr.number;
        const started = await launch({ stage, issue: target, pr: card.pr?.number || null, extra: { ...extra, relaunch: true }, quiet: true, then: {
          ...(card.issue && !card.issueLabels.includes(L.building) && stage === 'resume' ? { labels: [{ n: target, add: [L.building] }] } : {}),
          comments: [{ n: target, body: `${STUCK_MARKER}\n${say("L'agent s'était arrêté sans finir : je le relance là où il en était. Rien à faire de votre côté.")}` }],
        } });
        log(`stuck: #${target} ${started ? 'relaunched' : 'relaunch not started'} (${stage})`);
      };
    }
    return null;
  }

  // Why a red card is stuck, in one word of STUCK_REASONS.
  async function reasonOf(card, phase) {
    if (phase !== 'checks') return { agent: 'agent', answer: 'answer', merge: 'merge', release: 'release' }[phase] || 'agent';
    try {
      const jobs = ((await gh.commitJobs?.(card.pr.head.sha)) || []).filter((j) => named('checks')(j) && j.conclusion !== 'skipped');
      const annotations = [];
      for (const j of jobs.filter((x) => ['failure', 'cancelled'].includes(x.conclusion))) annotations.push(...((await gh.jobAnnotations?.(j.id).catch(() => null)) || []));
      return jobCause({ jobs, annotations });
    } catch (e) { if (isRateLimited(e) || isLostTurn(e)) throw e; return 'github'; }
  }

  // The cards: each open trusted request with its PR (by the PR's link to it), and each PR with no request of its own.
  async function cardsOf(closed) {
    const issues = ((await gh.listOpenIssues?.()) || []).filter((i) => !i.pull_request && trustedCard(i, ownerOf(repo)));
    const pulls = ((await gh.listPulls?.()) || []).filter((p) => !fromFork(p) && trustedCard(p, ownerOf(repo)));
    const byIssue = new Map(issues.map((i) => [i.number, { issue: i, pr: null }]));
    const cards = [...byIssue.values()];
    for (const p of pulls) {
      if (isDocsBranch(p.head?.ref)) continue; // documents (issue #907): merged by their checks, never a card
      const n = prIssue(p);
      if (n && byIssue.has(n)) byIssue.get(n).pr = byIssue.get(n).pr || p;
      else if (!n) cards.push({ issue: null, pr: p });
    }
    // A PR merged while its request stayed open (its closing event lost): the merge repair finishes it.
    for (const p of closed || []) {
      const n = prIssue(p);
      if (p.merged_at && n && byIssue.has(n) && !byIssue.get(n).pr) { byIssue.get(n).pr = p; byIssue.get(n).merged = true; }
    }
    // A « relaunch » label with no saved launch (a lost body edit, a launch cleared by hand) holds nothing: not a wait.
    const held = (item) => names(item?.labels).filter((l) => l !== L.relaunch || readRelaunch(item.body));
    return cards.map((c) => ({ ...c, issueLabels: held(c.issue), prLabels: held(c.pr), labels: [...held(c.issue), ...held(c.pr)], key: String(c.issue?.number || c.pr.number), lockOn: c.issue?.number || c.pr.number }));
  }

  async function alert(card, entry) {
    const topic = (env.NTFY_TOPIC || '').trim();
    if (!topic) return true;
    const project = repo.split('/')[1] || repo;
    const n = card.issue?.number || card.pr.number;
    const minutes = humanMinutes((now() - entry.since) / 60_000);
    const url = card.issue?.html_url || card.pr?.html_url || `https://github.com/${repo}/issues/${n}`;
    return sendAlert({ topic, message: stuckAlertText(project, n, minutes, STUCK_REASONS[entry.reason] || STUCK_REASONS.agent), click: url, fetchImpl });
  }

  // One heartbeat of the detector. The state is written once at the end when it changed; an alert is noted (and the
  // state written) before it is sent, so a run stopped in between never rings twice.
  async function watchStuck(ownerLogin, closed = []) {
    if (!gh.getState || !gh.setState) return;
    const before = (await gh.getState(STUCK_STATE)) || {};
    const state = {};
    const pass = {};
    for (let card of await cardsOf(closed)) {
      try {
        const base = { issueLabels: card.issueLabels, prLabels: card.prLabels, hasPr: Boolean(card.pr), merged: Boolean(card.merged) };
        const phase0 = cardPhase(base);
        if (phase0 === 'wait') continue;
        const request = card.issue ? KINDS.some((l) => card.issueLabels.includes(l)) && !isIdea(card.issue) && !card.issueLabels.includes(L.noPick) : false;
        if (phase0 === 'idle' && !request) continue;
        const quiet = ['owner', 'idle'].includes(phase0);
        const sig = stepSig({ issueLabels: card.issueLabels, prLabels: card.prLabels, pr: card.pr?.number, head: card.pr?.head?.sha });
        let entry = before[card.key];
        const raw = (Number(card.issue?.comments) || 0) + (Number(card.pr?.comments) || 0); // raw count: only says when to read the thread again
        if (!entry || entry.sig !== sig) { state[card.key] = { sig, since: now(), ...(quiet ? { raw } : {}), ...(card.pr ? { pr: card.pr.number } : {}) }; continue; }
        // A card waiting for the owner moves when a message is written: GitHub's count of its messages (anyone's) only
        // says when to read them again; only a new message by a trusted author restarts its clock (an outsider's never).
        let comments = null;
        if (quiet && entry.raw !== raw) {
          comments = await threadOf(card);
          const trusted = comments.filter((c) => trustedAuthor(c, ownerOf(repo))).length;
          entry = entry.trusted === trusted ? { ...entry, raw } : { sig, since: now(), raw, trusted, ...(card.pr ? { pr: card.pr.number } : {}) };
          if (entry.since === now()) { state[card.key] = entry; continue; }
        }
        if (now() - entry.since < STUCK_MS && !entry.red) { state[card.key] = entry; continue; }
        comments ||= await threadOf(card);
        // A card waiting for the owner, or never started, is never stuck, unless the thread says otherwise (read once
        // per step): the owner spoke last (his message is owed an answer), or a request was started and lost its labels.
        let phase = phase0;
        if (quiet) {
          phase = entry.quietPhase || cardPhase({ ...base, ownerSpokeLast: ownerSpokeLast(comments), started: phase0 === 'idle' && comments.some((c) => (c.body || '').includes(SESSION_MARKER) && trustedAuthor(c, ownerOf(repo))) });
          entry = { ...entry, quietPhase: phase };
          if (['owner', 'idle'].includes(phase)) { state[card.key] = entry; continue; }
        }
        // Step labels (STEP_LABELS) last added by someone who cannot write are set aside, the card judged without them (#872).
        if (phase !== 'merge' && entry.stepsOf !== card.labels.join()) entry = { ...entry, stepsOf: card.labels.join(), untrusted: await Promise.all([[card.issue, card.issueLabels], [card.pr, card.prLabels]].map(async ([i, ls]) => (await Promise.all(ls.filter((l) => STEP_LABELS.includes(l)).map(async (l) => ((await labelTrusted(gh, repo, i.number, l)) ? null : l)))).filter(Boolean))) };
        if (phase !== 'merge' && entry.untrusted.flat().length) {
          const [issueLabels, prLabels] = [card.issueLabels, card.prLabels].map((ls, k) => ls.filter((l) => !entry.untrusted[k].includes(l)));
          card = { ...card, issueLabels, prLabels, labels: [...issueLabels, ...prLabels] }; phase = cardPhase({ ...base, issueLabels, prLabels });
          if (['wait', 'owner', 'idle'].includes(phase)) { state[card.key] = entry; continue; }
        }
        entry = { ...entry, phase };
        const repair = repairOf(card, phase);
        const step = stuckStep(entry, { sig, now: now(), lastMove: await lastMove(card, comments), busy: await busy(card, comments, pass), canRepair: Boolean(repair) });
        entry = step.entry;
        if (step.action === 'repair') {
          try { await repair(ownerLogin, comments); } catch (e) {
            if (isRateLimited(e) || isLostTurn(e)) throw e;
            log(`stuck: repair of #${card.key} failed (${String(e.message || e).slice(0, 80)})`);
            if (isGitHubDown(e)) entry = { ...entry, reason: 'github' };
          }
        }
        if (step.action === 'red') {
          entry = { ...entry, reason: entry.reason || await reasonOf(card, phase) };
          log(`stuck: #${card.key} red (${entry.reason})`);
        }
        // Its one alert, at the heartbeat it turns red, or at a later one when the send failed.
        if (entry.red) {
          if (!entry.told) {
            gh.assertTurn?.();
            entry = { ...entry, told: true };
            state[card.key] = entry;
            await gh.setState(STUCK_STATE, { ...before, ...state });
            if (!(await alert(card, entry))) { entry = { ...entry, told: false }; log(`stuck: alert of #${card.key} not sent`); }
          }
        }
        state[card.key] = entry;
      } catch (e) {
        if (isRateLimited(e) || isLostTurn(e)) throw e;
        log(`stuck: #${card.key} not looked at (${String(e.message || e).slice(0, 80)})`);
        if (before[card.key]) state[card.key] = before[card.key];
      }
    }
    if (JSON.stringify(state) !== JSON.stringify(before)) await gh.setState(STUCK_STATE, Object.keys(state).length ? state : null);
  }

  // The owner's « réessaie » on a red card (or one already seen stuck, a heartbeat that could not read GitHub having
  // put its red off): its step is started again (the checks, or the repair that fits), and its clock starts afresh;
  // its alert stays told (one per card and step). Returns whether the card was such a card.
  async function stuckRetry(n, ownerLogin) {
    if (!gh.getState || !gh.setState) return false;
    const state = (await gh.getState(STUCK_STATE)) || {};
    // Seen stuck: red, or repaired RED_AFTER_MS ago (a heartbeat that could not read GitHub put its red off).
    const seen = (e) => e?.red || (e?.repaired && now() - e.repaired >= RED_AFTER_MS);
    const key = Object.keys(state).find((k) => seen(state[k]) && (k === String(n) || Number(state[k].pr) === Number(n)));
    if (!key) return false;
    // The merged PRs too: a merged card's repair is its merge's end, never a new build.
    const closed = (await gh.listClosedPulls?.().catch(() => null)) || [];
    const card = (await cardsOf(closed)).find((c) => c.key === key);
    const entry = state[key];
    const fresh = { ...entry, since: now() };
    for (const f of ['red', 'reason', 'repaired', 'quietPhase']) delete fresh[f];
    // The step first, the clock last: a run GitHub stops half-way is re-run and finds the card still red (it starts
    // the step again: a second checks pass cancels the first). Past the step, the write is tried again in place.
    const phase = card ? entry.phase || cardPhase({ issueLabels: card.issueLabels, prLabels: card.prLabels, hasPr: Boolean(card.pr), merged: Boolean(card.merged) }) : null;
    if (phase === 'checks') {
      await gh.addLabels(card.pr.number, [L.checks]);
      const ref = (await gh.getRepo())?.default_branch || 'main';
      await gh.dispatch(PROJECT_WORKFLOW, ref, { payload: JSON.stringify({ checksFor: card.pr.number }) });
    } else if (phase === 'release') {
      await ctx.releaseToProduction(card.issue.number);
    } else if (phase) {
      const repair = repairOf(card, phase === 'owner' || phase === 'idle' ? 'agent' : phase);
      if (repair) await repair(ownerLogin, await threadOf(card));
    }
    await inPlace({ sleep, log }, `stuck clock of #${key}`, () => gh.setState(STUCK_STATE, { ...state, [key]: fresh }));
    if (card) await inPlace({ sleep, log }, `#${key} retry told`, () => gh.comment(card.lockOn, say("C'est noté : je relance l'étape.")));
    log(`stuck: #${key} retried by the owner (${phase})`);
    return true;
  }

  return { watchStuck, stuckRetry, openRunJobs, busy, lastMove, threadOf, ownerSpokeLast, relaunchStage, repairOf, reasonOf, cardsOf, alert };
}
