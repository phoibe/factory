// The stuck-card detector's rules (issue #792), pure; the relay does the I/O (scripts/relay/stuck.mjs). A card that does
// not wait for the owner and has not moved for STUCK_MS is stuck: the factory tries the one repair that fits (relaunch a
// stopped agent, redo a merge or the answer to the owner's last message, release a stale lock), once per step. Still
// unmoved RED_AFTER_MS later, the card goes red on the board with its reason, and the owner gets one ntfy alert.
// The reasons and the board line live in panel/stuck.mjs, shared with the panel.
import { L } from './labels.mjs';

export { STUCK_STATE, STUCK_REASONS, stuckLine } from '../../panel/stuck.mjs';

// The automatic repairs the engine keeps (scripts/relay/stuck.mjs, repairOf), counted by the engine's ceiling
// (issue #801): a new one is a new mechanism, which waits for the owner's « ok ».
export const REPAIRS = ['R1 relaunch the stopped agent', 'R2 finish a merged card', 'R3 release a stale lock'];

export const STUCK_MS = 60 * 60_000;
export const RED_AFTER_MS = 15 * 60_000;
// On the repairs' own comments: they are no move of the card.
export const STUCK_MARKER = '<!-- factory-stuck -->';
// The lock of a relaunched agent counts as work for this long before its first sign of life.
export const ALIVE_START_MS = 20 * 60_000;
export const DISK_STEP = 'Disk space (dev server)';

// The labels a card waits for the owner with. A spec published without validation (auto-go) starts by itself.
const OWNER = [L.blocked, L.visualReview, L.acceptance, L.awaitingProd, L.grilling];
// Left to their own mechanism: the queue, a resumed card waiting for a place, a launch retried by the factory.
const WAITING = [L.queued, L.resumeQueued, L.relaunch];
// The lock and the messages written while it is held: they say an agent may work, never that the card moved.
const NOT_A_STEP = new Set([L.running, L.pending, L.relaunch]);

// What a card waits for: 'owner' (never stuck), 'wait' (another mechanism holds it), 'idle' (never started), 'answer'
// (the owner spoke last on a card waiting for him: the relay owes him the next step), 'agent', 'checks', 'merge' or
// 'release'. `merged`: its PR is merged while the card is still open; `started`: a request with no step label whose
// thread shows it was started (a card left by the old engine).
export function cardPhase({ issueLabels = [], prLabels = [], hasPr = false, merged = false, started = false, ownerSpokeLast = false }) {
  const all = [...issueLabels, ...prLabels];
  if (WAITING.some((l) => all.includes(l))) return 'wait';
  // Closing asked by the agent, its run's end lost: replayed like a run's end (the drop, or the owner's message).
  if (all.includes(L.close) && !all.includes(L.running)) return 'answer';
  if (merged) return 'merge';
  const waits = OWNER.some((l) => all.includes(l)) || (all.includes(L.specReview) && !all.includes(L.autoGo));
  if (waits && !all.includes(L.running)) return ownerSpokeLast ? 'answer' : 'owner';
  if (issueLabels.includes(L.production)) return 'release';
  if (prLabels.includes(L.checks)) return 'checks';
  if (all.includes(L.running) || all.includes(L.fixing) || all.includes(L.building) || all.includes(L.specReview) || hasPr || started) return 'agent';
  return 'idle';
}

// The step a card is at: its labels (the lock and the waiting messages aside), its PR and the PR's head, and for a card
// waiting for the owner the number of messages (a new message is a move: the owner may have answered).
export function stepSig({ issueLabels = [], prLabels = [], pr = null, head = null, comments = null }) {
  const step = (labels) => [...new Set(labels)].filter((l) => !NOT_A_STEP.has(l)).sort().join(',');
  return [step(issueLabels), pr ? `#${pr}@${head || ''}:${step(prLabels)}` : '', comments == null ? '' : `c${comments}`].join('|');
}

// One heartbeat of a card's clock. `entry`: its state ({ sig, since, repaired?, red?, reason?, told? }); `lastMove`:
// the latest move seen on GitHub (a trusted message, a sign of life, a commit; 0 when not read); `busy`: a job or an
// agent works for it; `canRepair`: a repair fits its phase. Returns the new entry and what to do: 'none', 'repair' or
// 'red'. The alert's `told` is kept for the step: one alert per card and step.
export function stuckStep(entry, { sig, now, lastMove = 0, busy = false, canRepair = false }) {
  if (!entry || entry.sig !== sig) return { entry: { sig, since: now }, action: 'none' };
  let e = { ...entry };
  if (lastMove > e.since) e.since = lastMove;
  if (busy || now - e.since < STUCK_MS) {
    if (e.red) { const { red, reason, ...rest } = e; e = rest; }
    return { entry: e, action: 'none' };
  }
  if (e.red) return { entry: e, action: 'none' };
  if (!e.repaired) {
    e.repaired = now;
    return { entry: e, action: canRepair ? 'repair' : 'none' };
  }
  if (now - e.repaired < RED_AFTER_MS) return { entry: e, action: 'none' };
  return { entry: { ...e, red: true }, action: 'red' };
}

// Why checks stopped, from their latest jobs (Actions API shape) and annotations: 'denied', 'disk', 'not-started',
// 'server' or 'no-result'.
export function jobCause({ jobs, annotations = [] }) {
  const list = Array.isArray(jobs) ? jobs : [];
  const notes = (annotations || []).map((a) => String(a?.message || ''));
  const noted = (re) => notes.some((m) => re.test(m));
  // « refus » only at the start of a word: « ECONNREFUSED » is a network failure, not a right GitHub refused.
  if (noted(/Resource not accessible|\brefus|permission/i)) return 'denied';
  if (list.some((j) => (j.steps || []).some((st) => st.name === DISK_STEP && st.conclusion === 'failure'))
    || noted(/No space left on device|ENOSPC/)) return 'disk';
  if (!list.length) return 'not-started';
  const lostRunner = (j) => (j.labels || []).includes('self-hosted') && ['failure', 'cancelled'].includes(j.conclusion)
    && !(j.steps || []).some((st) => st.conclusion === 'success');
  if (list.some(lostRunner) || noted(/lost communication with the server|runner .*(offline|shutdown)/i)) return 'server';
  return 'no-result';
}

// The phone alert of a red card.
export const stuckAlertText = (project, n, minutes, reason) => `${project} : la carte n° ${n} est bloquée depuis ${minutes} (${reason}). Écrivez « réessaie » sur la carte.`;
