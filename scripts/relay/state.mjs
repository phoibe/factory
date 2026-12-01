// Part of the relay engine (scripts/relay.mjs): the state of one relay run (outputs, comment cache, places in use, card locks).
// Its functions reach the other parts through the shared context `ctx` built by createRelay.
import { L, AGENT_MARKER, SESSION_MARKER } from '../lib/labels.mjs';
import { trustedAuthor } from '../lib/trust.mjs';
import { SHOTS_BRANCH, LOCK_MINUTES, ALIVE_MINUTES, LOCK_MAX_MINUTES, HANDOVER_MINUTES, prIssue, names } from './shared.mjs';
import { aliveAt } from '../../agent/scripts/alive.mjs';
import { readRelaunch } from '../lib/relaunch.mjs';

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
  const woken = new Set(); // cards wakeWaiters resumed during this relay run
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
  async function inFlight(freed = null, self = null) {
    const open = await gh.listIssues({ labels: L.building });
    const withPr = new Set(((await gh.listPulls?.().catch(() => null)) || []).filter((p) => !fromFork(p)).map(prIssue).filter(Boolean));
    // A card woken by this run counts even when GitHub's list still shows it blocked, and so does a build set aside for
    // the plan limit (issue #633): it keeps its place for the end of the pause.
    const keepsPlace = (i) => { const s = readRelaunch(i.body); return Boolean(s?.planLimit && (s.place || s.planLimit.place)); };
    const building = (open || []).filter((i) => !i.pull_request && i.number !== freed && !withPr.has(i.number) && (woken.has(i.number) || !names(i.labels).includes(L.blocked) || keepsPlace(i))).length;
    // A « go » whose launch waits for its relaunch (issue #383) holds its place too.
    const waiting = (await waitingLaunches()).filter(({ item, saved }) => ![freed, self].includes(item.number) && takesPlace(saved) && !names(item.labels).includes(L.building)).length;
    return building + waiting;
  }

  async function lockStart(number) {
    const events = (await gh.listEvents(number)) || [];
    const last = events.filter((e) => e.event === 'labeled' && e.label?.name === L.running).pop();
    return last ? Date.parse(last.created_at) : null;
  }

  async function lockFresh(number, labels) {
    if (!labels.includes(L.running)) return false;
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
  // round: it ends with the upstream proof line, which the early estimate does not carry), and nothing has moved since
  // for HANDOVER_MINUTES, neither a comment nor a sign of life.
  async function handedOver(number, labels, start) {
    const waits = labels.includes(L.blocked) || (!labels.includes(L.building) && !labels.includes(L.autoGo) && [L.grilling, L.specReview].some((l) => labels.includes(l)));
    if (!waits) return false;
    const owner = String(repo || '').split('/')[0];
    const comments = ((await gh.listComments(number)) || []).filter((c) => trustedAuthor(c, owner));
    const last = comments.filter((c) => (c.body || '').includes(AGENT_MARKER) && !(c.body || '').includes(SESSION_MARKER) && Date.parse(c.created_at) >= start).pop();
    if (!last) return false;
    if (!labels.includes(L.blocked) && !/<!-- factory-upstream stage=/.test(last.body)) return false;
    const alive = aliveAt(comments.find((c) => (c.body || '').includes(SESSION_MARKER))?.body);
    const moved = Math.max(Date.parse(last.created_at), alive !== null && alive >= start ? alive : 0);
    return now() - moved >= HANDOVER_MINUTES * 60_000;
  }


  return { outputs, liveLabels, postedCaptures, fromFork, woken, commentCache, cardComments, inFlight, lockStart, lockFresh, signOfLife, handedOver };
}
