// The traversal of a delivered request (issue #801, GLOSSARY « Traversée »): from its first `factory:building` label to
// the merge of its PR, without the time its card waited for the owner (captures to validate, recette); the machine's
// queue counts. Pure, shared with the relay (scripts/relay/traversal.mjs), which records each one in the factory state
// `traversal`; the board shows the mean of the latest TRAVERSAL_KEEP (panel/suite.mjs).
export const TRAVERSAL_STATE = 'traversal';
export const TRAVERSAL_KEEP = 20;
export const TRAVERSAL_GOAL_MIN = 30;

const START = 'factory:building';
const OWNER_WAITS = ['factory:visual-review', 'factory:acceptance'];
const time = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null; };

// `events`: the label events of the request and of its PR (GitHub's issue events: { event, label: { name }, created_at }).
// Minutes, rounded; null when the request was never built or has no merge time.
export function traversalMinutes({ events = [], mergedAt }) {
  const end = time(mergedAt);
  const sorted = (events || []).filter((e) => time(e?.created_at) !== null && e?.label?.name)
    .sort((a, b) => time(a.created_at) - time(b.created_at));
  const start = sorted.find((e) => e.event === 'labeled' && e.label.name === START);
  if (end === null || !start) return null;
  const from = time(start.created_at);
  // The owner's waits, as one union: a card can wait for captures and for its recette at once.
  const on = new Set();
  let waitFrom = null, waited = 0;
  for (const e of sorted) {
    const t = Math.min(Math.max(time(e.created_at), from), end);
    if (!OWNER_WAITS.includes(e.label.name)) continue;
    if (e.event === 'labeled') { if (!on.size) waitFrom = t; on.add(e.label.name); }
    else if (e.event === 'unlabeled' && on.delete(e.label.name) && !on.size) waited += t - waitFrom;
  }
  if (on.size) waited += end - Math.min(waitFrom, end);
  return Math.max(0, Math.round((end - from - waited) / 60_000));
}

// The state with one more delivered request: each request once (its latest merge), the latest TRAVERSAL_KEEP by merge.
export function addTraversal(state, entry) {
  const entries = (state?.entries || []).filter((e) => e.issue !== entry.issue);
  entries.push(entry);
  entries.sort((a, b) => (time(a.mergedAt) ?? 0) - (time(b.mergedAt) ?? 0));
  return { entries: entries.slice(-TRAVERSAL_KEEP) };
}

export function meanTraversal(state) {
  const all = (state?.entries || []).map((e) => Number(e.minutes)).filter(Number.isFinite);
  return all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length) : null;
}

const minutes = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`);

// The board's line, or null without a delivered request.
export function traversalLine(state) {
  const mean = meanTraversal(state);
  if (mean === null) return null;
  return { text: `Traversée moyenne : ${minutes(mean)} · objectif < ${TRAVERSAL_GOAL_MIN}\u00a0min`, tone: mean < TRAVERSAL_GOAL_MIN ? 'ok' : 'warn' };
}
