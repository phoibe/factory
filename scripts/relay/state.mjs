// Part of the relay engine (scripts/relay.mjs): the state of one relay run (outputs, comment cache, places in use, card locks).
// Its functions reach the other parts through the shared context `ctx` built by createRelay.
import { L, AGENT_MARKER, SESSION_MARKER, ROUND_RE } from '../lib/labels.mjs';
import { trustedAuthor } from '../lib/trust.mjs';
import { NOTIFIED_MARKER } from '../lib/notify.mjs';
import { SHOTS_BRANCH, LOCK_MINUTES, ALIVE_MINUTES, LOCK_MAX_MINUTES, HANDOVER_MINUTES, prIssue, names } from './shared.mjs';
import { aliveAt } from '../../agent/scripts/alive.mjs';
import { agentReply } from '../../agent/scripts/release.mjs';
import { readRelaunch } from '../lib/relaunch.mjs';

// The PR steps where no agent works: the checks run, the owner looks at the captures or tries the feature.
const PR_HANDOVER = [L.checks, L.visualReview, L.acceptance];
// The PR steps where the owner has the turn, and the labels that mark a PR's step.
const OWNER_TURN = [L.visualReview, L.acceptance];
const PR_STEPS = [...PR_HANDOVER, L.fixing, L.blocked];
// The relay's moves of a PR whose checks passed: off the checks (or the captures), to the captures or the recette.
const relayMove = (e) => (e.event === 'unlabeled' && [L.checks, L.visualReview].includes(e.label?.name)) || (e.event === 'labeled' && OWNER_TURN.includes(e.label?.name));

export function statePart(ctx) {
  const { gh, repo, now } = ctx;
  const takesPlace = (...a) => ctx.takesPlace(...a);
  const waitingLaunches = (...a) => ctx.waitingLaunches(...a);

  const outputs = {};
  const liveLabels = async (n) => names((await gh.getIssue(n))?.labels);
  // The captures table, posted by the agent or the factory: a stranger who names the branch shows nothing (issue #339).
  const postedCaptures = (c) => (c?.body || '').includes(SHOTS_BRANCH) && trustedAuthor(c, String(repo || '').split('/')[0]);
  // A PR whose branch lives in another repository: anyone can open one and write what they like in it.
  const fromFork = (p) => Boolean(p?.head && 'repo' in p.head && p.head.repo?.full_name !== repo);

  // `freed`: an issue whose build just ended. GitHub's issue list can still show its old label for a few
  // seconds, which used to keep its place taken until the next regular tick.
  // A place is taken only while the agent builds: once the card's PR is open (checks, captures, recette), the
  // next card can start (owner's rule). A blocked card has given up its place too, until the owner answers.
  const woken = new Set(); // blocked cards resumed during this relay run (afterLaunch)
  // Cards the event being handled just locked (fireAgent): GitHub's event list can still miss the new `labeled` event,
  // and the end-of-event pass over stale locks (issue #674) must never take the old one for the agent just launched.
  // Emptied when the next event starts (events.mjs, handle).
  const lockedNow = new Set();
  ctx.dequeues = 0; // queue checks made during this relay run (see refilling)
  // A blocked card's comments, read once per relay run while the card does not change (its `updated_at` moves with
  // every new comment): the queue is checked several times per run, and the alerts read the same cards.
  const commentCache = new Map();
  async function cardComments(item) {
    const hit = commentCache.get(item.number);
    if (hit && item.updated_at && hit.at === item.updated_at) return hit.comments;
    const comments = (await gh.listComments(item.number)) || [];
    commentCache.set(item.number, { at: item.updated_at, comments });
    return comments;
  }

  // `self`: the card an event is about; its own waiting launch must not count against it (a second « go »).
  // The numbers of the cards that hold a place (named in the log, #955); `inFlight`: how many.
  async function placeHolders(freed = null, self = null) {
    const open = await gh.listIssues({ labels: L.building });
    const withPr = new Set(((await gh.listPulls?.().catch(() => null)) || []).filter((p) => !fromFork(p)).map(prIssue).filter(Boolean));
    // A card woken by this run counts even when GitHub's list still shows it blocked, and so does a build set aside for
    // the plan limit (issue #633): it keeps its place for the end of the pause.
    const keepsPlace = (i) => { const s = readRelaunch(i.body); return Boolean(s?.planLimit && (s.place || s.planLimit.place)); };
    const building = (open || []).filter((i) => !i.pull_request && i.number !== freed && !withPr.has(i.number) && (woken.has(i.number) || !names(i.labels).includes(L.blocked) || keepsPlace(i)));
    // A « go » whose launch waits for its relaunch (issue #383) holds its place too.
    const waiting = (await waitingLaunches()).filter(({ item, saved }) => ![freed, self].includes(item.number) && takesPlace(saved) && !names(item.labels).includes(L.building));
    return [...building, ...waiting.map(({ item }) => item)].map((i) => i.number);
  }
  const inFlight = async (...a) => (await placeHolders(...a)).length;

  async function lockStart(number) {
    const events = (await gh.listEvents(number)) || [];
    const last = events.filter((e) => e.event === 'labeled' && e.label?.name === L.running).pop();
    return last ? Date.parse(last.created_at) : null;
  }

  async function lockFresh(number, labels) {
    if (!labels.includes(L.running)) return false;
    if (lockedNow.has(number)) return true;
    const start = await lockStart(number);
    if (start === null) return false;
    const age = now() - start;
    if (age >= HANDOVER_MINUTES * 60_000 && (await handedOver(number, labels, start))) return false;
    if (age < LOCK_MINUTES * 60_000) return true;
    if (age >= LOCK_MAX_MINUTES * 60_000) return false;
    return (await signOfLife(number, start)) !== null;
  }

  // The agent's last sign of life on the card since its lock was taken, while recent, or null (agent/scripts/alive.mjs).
  // Only the factory's own « Dernier lancement » comment counts: nobody else can edit it.
  async function signOfLife(number, start) {
    const owner = String(repo || '').split('/')[0];
    const note = ((await gh.listComments(number)) || []).find((c) => (c.body || '').includes(SESSION_MARKER) && trustedAuthor(c, owner));
    const at = aliveAt(note?.body);
    return at !== null && at >= start && now() - at < ALIVE_MINUTES * 60_000 ? at : null;
  }

  // Issue #658: the agent has handed the card over to the owner and stopped, but left its lock behind. True when the
  // card waits for the owner (questions, spec to validate, blocked; never a build that is not blocked, nor a spec
  // published without validation (auto-go), whose build starts on its own: a second agent would be launched on it),
  // the agent's last word since the lock was taken is its message for him (for questions and a spec, a published
  // round: it ends with the round marker, or the upstream proof line of a project not synced yet, which the early
  // estimate does not carry), and nothing has moved since
  // for HANDOVER_MINUTES, neither a comment nor a sign of life.
  // Issue #674: the same for a PR the agent handed back to its checks (then captures or recette), and for the building
  // issue of such a PR (the lock taken on both cards by one run).
  // Review of #674 (round 3): a blocked PR keeps its recette or captures label (resume.md): it follows the rule of #658.
  async function handedOver(number, labels, start) {
    if (!labels.includes(L.blocked) && PR_HANDOVER.some((l) => labels.includes(l))) return prHandedOver(number, labels, start);
    if (labels.includes(L.building) && !labels.includes(L.blocked)) return issueHandedOver(number, start);
    const waits = labels.includes(L.blocked) || (!labels.includes(L.building) && !labels.includes(L.autoGo) && [L.grilling, L.specReview].some((l) => labels.includes(l)));
    if (!waits) return false;
    const owner = String(repo || '').split('/')[0];
    const comments = ((await gh.listComments(number)) || []).filter((c) => trustedAuthor(c, owner));
    const last = comments.filter((c) => (c.body || '').includes(AGENT_MARKER) && !(c.body || '').includes(SESSION_MARKER) && !c.body.includes(NOTIFIED_MARKER) && Date.parse(c.created_at) >= start).pop();
    if (!last) return false;
    if (!labels.includes(L.blocked) && !ROUND_RE.test(last.body)) return false;
    const alive = aliveAt(comments.find((c) => (c.body || '').includes(SESSION_MARKER))?.body);
    const moved = Math.max(Date.parse(last.created_at), alive !== null && alive >= start ? alive : 0);
    return now() - moved >= HANDOVER_MINUTES * 60_000;
  }

  // The agent's last sign of life on these cards since `start` (ms), or 0.
  async function lastAlive(numbers, start) {
    const owner = String(repo || '').split('/')[0];
    let last = 0;
    for (const n of numbers.filter(Boolean)) {
      const note = ((await gh.listComments(n)) || []).find((c) => (c.body || '').includes(SESSION_MARKER) && trustedAuthor(c, owner));
      const at = aliveAt(note?.body);
      if (at !== null && at >= start) last = Math.max(last, at);
    }
    return last;
  }

  // A PR the agent put back on its checks since its lock was taken (the end of a build, a fix, a branch update), at a
  // step where no agent works (checks, captures, recette; never `fixing`), and nothing has moved since for
  // HANDOVER_MINUTES (no sign of life on the PR nor on its issue). An agent started on a remark (captures, recette)
  // keeps its lock: the step's label predates it, and it never put the checks label since.
  // Review of #674: unless it answered the owner without code (acceptance-fix.md step 4, feedback.md): the PR is still
  // at the owner's turn, no step label of the PR moved since the lock, and the agent's reply (release.mjs, agentReply:
  // not the relay's own messages, nor an estimate) on the PR or its issue is its last word.
  // Review of #674 (round 3): what happened since the lock is read after the PR's own latest lock in its history
  // (GitHub dates events to the second: a label put in the same second, before the lock, is older than the run), and
  // the relay's own moves of the PR (checks passed: off the checks, to the captures or the recette) are not the agent
  // starting work again: an answer given while the PR was at its checks still hands the card back.
  async function prHandedOver(number, labels, start) {
    if (labels.includes(L.fixing) || labels.includes(L.blocked)) return false;
    const events = (await gh.listEvents(number)) || [];
    const since = events.slice(events.findLastIndex((e) => e.event === 'labeled' && e.label?.name === L.running) + 1).filter((e) => Date.parse(e.created_at) >= start);
    const handed = since.filter((e) => e.event === 'labeled' && e.label?.name === L.checks).map((e) => Date.parse(e.created_at)).pop();
    const pr = await gh.getPr?.(number).catch(() => null);
    const issue = pr && !fromFork(pr) ? prIssue(pr) : null;
    let word = handed;
    if (word === undefined) {
      if (labels.includes(L.checks) || !OWNER_TURN.some((l) => labels.includes(l))) return false;
      if (since.some((e) => ['labeled', 'unlabeled'].includes(e.event) && PR_STEPS.includes(e.label?.name) && !relayMove(e))) return false;
      word = await lastReply([number, issue], start);
      if (word === undefined) return false;
    }
    const moved = Math.max(word, await lastAlive([number, issue], start));
    return now() - moved >= HANDOVER_MINUTES * 60_000;
  }

  // The time of the agent's latest reply on these cards since `start` (ms), or undefined.
  async function lastReply(numbers, start) {
    const owner = String(repo || '').split('/')[0];
    let last;
    for (const n of numbers.filter(Boolean)) {
      for (const c of (await gh.listComments(n)) || []) {
        const t = Date.parse(c.created_at);
        if (agentReply(c) && trustedAuthor(c, owner) && t >= start && !(t <= last)) last = t;
      }
    }
    return last;
  }

  // The building issue of a PR handed over (issue #674): the run locked both, the issue is free with its PR. Only a
  // PR handed over since the issue's own lock was taken: an agent started later on the issue keeps it.
  async function issueHandedOver(number, start) {
    const pulls = ((await gh.listPulls?.().catch(() => null)) || []).filter((p) => !fromFork(p) && prIssue(p) === number);
    for (const p of pulls) {
      const labels = await liveLabels(p.number);
      if (PR_HANDOVER.some((l) => labels.includes(l)) && (await prHandedOver(p.number, labels, start))) return true;
    }
    return false;
  }

  return { outputs, liveLabels, postedCaptures, fromFork, woken, commentCache, cardComments, placeHolders, inFlight, lockedNow, lockStart, lockFresh, signOfLife, handedOver, lastAlive, lastReply, prHandedOver, issueHandedOver };
}
