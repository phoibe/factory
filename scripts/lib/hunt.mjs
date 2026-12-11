// The repeated-error hunt's counter (issue #708, docs/plans/issue-708.md): a hunt card opens by itself every
// HUNT_EVERY delivered requests. Pure: the relay (scripts/relay/hunt.mjs) reads GitHub and keeps the state.
import { L, closeReason } from './labels.mjs';

export const HUNT_EVERY = 50;

const NOT_DELIVERIES = [L.audit, L.uiPolish, L.stack, L.hunt, L.project];
const labelNames = (labels) => (labels || []).map((l) => (typeof l === 'string' ? l : l?.name));

// A delivered request: a feature or a bug, never a review générale, a UI improvement, a stack sheet, a hunt or the framing.
export function isDelivery(labels) {
  const ls = labelNames(labels);
  return (ls.includes(L.feature) || ls.includes(L.bug)) && !NOT_DELIVERIES.some((l) => ls.includes(l));
}

const time = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null; };

// One tick of the counter. `merged`: the merged PRs seen this tick ({ mergedAt, delivery }); those merged at or before
// `last` were already looked at (a late comment brings an old PR back in the list) and add nothing. `busy`: a hunt or
// a review générale is open, which holds the count at 0 (it restarts after each one). `last` becomes the newest merge seen.
export function huntStep(state, { merged = [], busy = false } = {}) {
  const count = Number(state?.count) || 0;
  const last = state?.last ?? null;
  const since = time(last);
  const fresh = merged.filter((m) => time(m.mergedAt) !== null && (since === null || time(m.mergedAt) > since));
  const newest = fresh.reduce((a, m) => (a === null || time(m.mergedAt) > time(a) ? m.mergedAt : a), last);
  const next = { count: busy ? 0 : count + fresh.filter((m) => m.delivery).length, last: newest };
  const changed = next.count !== count || next.last !== last;
  return { state: changed ? next : { count, last }, due: !busy && next.count >= HUNT_EVERY, changed };
}

// The first count, when the project has no counter yet: its completed feature and bug requests (each once, even in
// both lists), without a close reason, closed after `since` (the latest closed hunt) when there is one.
export function countHistory(issues, since) {
  const after = time(since);
  const seen = new Set();
  for (const i of issues || []) {
    if (!i || i.pull_request || seen.has(i.number)) continue;
    if (i.state_reason !== 'completed' || closeReason(labelNames(i.labels)) || !isDelivery(i.labels)) continue;
    if (after !== null && !(time(i.closed_at) > after)) continue;
    seen.add(i.number);
  }
  return seen.size;
}
