// The traversal of a delivered request (issue #801, GLOSSARY « Traversée »): from its first `factory:queued` or
// `factory:building` label to the merge of its PR, without the time its card waited for the owner (captures to validate,
// recette, blocked: issue #1009); the machine's queue counts. Issue #903: split in four stages whose sum is the
// traversal: the queue, the checks (dev server wait included), the merge (from the last end of the checks, all green)
// and the build (the rest). Pure, shared with the relay (scripts/relay/traversal.mjs), which records each one in the
// factory state `traversal`; the board shows the mean of the latest TRAVERSAL_KEEP (panel/suite.mjs).
export const TRAVERSAL_STATE = 'traversal';
export const TRAVERSAL_KEEP = 20;
export const TRAVERSAL_GOAL_MIN = 30;

const QUEUED = 'factory:queued';
const CHECKS = 'factory:checks';
const OWNER_WAITS = ['factory:visual-review', 'factory:acceptance', 'factory:blocked'];
export const STAGES = [['queue', "File d'attente"], ['build', 'Construction'], ['checks', 'Contrôles'], ['merge', 'Fusion']];
const time = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null; };

// `events`: the label events of the request and of its PR (GitHub's issue events: { event, label: { name }, created_at }).
// Milliseconds per stage; null when the request was never built or has no merge time. The owner's waits are one union.
function stageMs({ events = [], mergedAt }) {
  const end = time(mergedAt);
  const sorted = (events || []).filter((e) => time(e?.created_at) !== null && e?.label?.name)
    .sort((a, b) => time(a.created_at) - time(b.created_at));
  const start = sorted.find((e) => e.event === 'labeled' && [QUEUED, 'factory:building'].includes(e.label.name));
  if (end === null || !start) return null;
  const from = time(start.created_at);
  const at = (e) => Math.min(Math.max(time(e.created_at), from), end);
  const offs = sorted.filter((e) => e.event === 'unlabeled' && e.label.name === CHECKS).map(at);
  const green = offs.length ? Math.max(...offs) : null;
  const on = new Set();
  const ms = { queue: 0, build: 0, checks: 0, merge: 0 };
  const stageAt = (t) => (OWNER_WAITS.some((l) => on.has(l)) ? null : on.has(QUEUED) ? 'queue' : on.has(CHECKS) ? 'checks'
    : green !== null && t >= green ? 'merge' : 'build');
  let last = from;
  const add = (t) => { const s = stageAt(last); if (s && t > last) ms[s] += t - last; last = Math.max(last, t); };
  for (const e of sorted) { add(at(e)); if (e.event === 'labeled') on.add(e.label.name); else if (e.event === 'unlabeled') on.delete(e.label.name); }
  add(end);
  return ms;
}

const toMin = (ms) => Math.round(ms / 60_000);
// Minutes in all, and per stage ({ queue, build, checks, merge }), rounded; null like stageMs.
export const traversalMinutes = (request) => { const ms = stageMs(request); return ms && toMin(Object.values(ms).reduce((a, b) => a + b, 0)); };
export const traversalStages = (request) => { const ms = stageMs(request); return ms && Object.fromEntries(STAGES.map(([k]) => [k, toMin(ms[k])])); };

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
  return { text: `Traversée : ${minutes(mean)} · objectif < ${TRAVERSAL_GOAL_MIN}\u00a0min`, tone: mean < TRAVERSAL_GOAL_MIN ? 'ok' : 'warn' };
}

// Issue #903: the board's « Détail », one line per stage with its mean over the entries recorded with their stages,
// longest first; null when none has them.
export function stageLines(state) {
  const all = (state?.entries || []).filter((e) => e?.stages);
  if (!all.length) return null;
  const mean = (k) => Math.round(all.reduce((a, e) => a + (Number(e.stages[k]) || 0), 0) / all.length);
  return STAGES.map(([k, name]) => ({ name, mean: mean(k) })).sort((a, b) => b.mean - a.mean)
    .map(({ name, mean: m }) => ({ name, text: `${name}\u00a0· ${minutes(m).replace(/ /g, '\u00a0')}` }));
}
