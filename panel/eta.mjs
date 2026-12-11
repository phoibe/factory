// Time estimates for the board (pure, tested in test/panel-eta.test.mjs).
// Only agent and machine time is estimated: the owner's own answer time is never guessed.
import { COLUMNS } from './lib.mjs';

const MIN = 60_000;
const RUNNING = 'factory:running';
// Order of the steps a feature goes through. Bugs skip the first two.
export const FLOW = ['grilling', 'spec', 'building', 'visual', 'checks', 'acceptance'];
// Starting values (minutes of agent or machine work per step) until the project has its own history (issue #770:
// the durations measured on the factory, rounded).
export const DEFAULT_MINUTES = { grilling: 2, spec: 1, building: 25, visual: 9, checks: 5, acceptance: 2, blocked: 5 };
// Starting building times per request size (minutes), until the project has its own history (issue #788: two sizes).
// Without a size, DEFAULT_MINUTES.building.
export const BUILD_DEFAULTS = { small: 20, large: 45 };
// The history keeps the last 50 finished stays of each comparison group, whatever their age.
export const HISTORY = 50;
const SIZES = Object.keys(BUILD_DEFAULTS);
// A size as the board reads it: an estimate posted before issue #788 may say « medium », now a large request.
const sizeOf = (size) => (size === 'medium' ? 'large' : size);
const labelOf = (col) => COLUMNS.find((c) => c.id === col)?.label;

// [{start, end}] in ms while `label` was on item `number`, from repository issue events (any order).
export function labelIntervals(events, number, label, now) {
  const evs = events
    .filter((e) => e.issue?.number === number && e.label?.name === label && (e.event === 'labeled' || e.event === 'unlabeled'))
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const out = [];
  let start = null;
  for (const e of evs) {
    const t = Date.parse(e.created_at);
    if (e.event === 'labeled' && start === null) start = t;
    if (e.event === 'unlabeled' && start !== null) { out.push({ start, end: t }); start = null; }
  }
  if (start !== null) out.push({ start, end: now, open: true });
  return out;
}

// Agent or machine minutes spent in one finished stay in a column.
function workIn(col, stay, runs) {
  if (col === 'checks') return (stay.end - stay.start) / MIN; // checks run on Actions, without the running label
  // A run that began just before the stay counts too: the relay adds « running » a few seconds before the column label.
  const inside = runs.filter((r) => r.end > stay.start && r.start < stay.end);
  const used = col === 'building' ? inside.slice(0, 1) : inside; // later runs on a built issue are PR fixes
  return used.reduce((s, r) => s + (Math.min(r.end, stay.end) - Math.max(r.start, stay.start)) / MIN, 0);
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

// Comparison groups (issue #770): features and bugs are compared together (by size in « building »); a general review,
// a hunt for repeated errors, a UI polish or a stack sheet only with its own kind.
const OWN_GROUPS = ['audit', 'hunt', 'ui-polish', 'stack'];
export const groupOf = (labels) => OWN_GROUPS.find((g) => (labels || []).includes(`factory:${g}`)) ?? 'request';

// How many requests (not changes) the events show finished: the board reads older events until it has enough.
export function finishedCount(events) {
  return new Set(events.filter((e) => e.event === 'closed' && e.issue?.number && !e.issue.pull_request).map((e) => e.issue.number)).size;
}

// Minutes of work of each finished stay, by `${group}:${col}:${size}` (size only in « building », '' when unknown),
// newest 50 per key. `sizes` maps issue number -> size, `groups` issue number -> group (default 'request').
export function history(events, now, { sizes = {}, groups = {} } = {}) {
  const numbers = [...new Set(events.map((e) => e.issue?.number).filter(Boolean))];
  const found = new Map();
  for (const n of numbers) {
    const runs = labelIntervals(events, n, RUNNING, now);
    const group = groups[n] ?? 'request';
    for (const col of FLOW) {
      for (const stay of labelIntervals(events, n, labelOf(col), now)) {
        if (stay.open) continue;
        const w = workIn(col, stay, runs);
        if (!(w > 0)) continue;
        const key = `${group}:${col}:${col === 'building' && SIZES.includes(sizeOf(sizes[n])) ? sizeOf(sizes[n]) : ''}`;
        if (!found.has(key)) found.set(key, []);
        found.get(key).push({ end: stay.end, w });
      }
    }
  }
  return new Map([...found].map(([k, xs]) => [k, xs.sort((a, b) => a.end - b.end).slice(-HISTORY).map((x) => x.w)]));
}

// Nearest-rank quantile of sorted numbers.
const quantile = (sorted, p) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
const SPREAD_MIN = 0.15;
const SPREAD_MAX = 1 / 3;

// The typical minutes of a step for a group: the median of its finished stays once there are 2 or more, else the
// starting value. `spread` is how far apart the stays were (half the interquartile range over the median), within
// [0.15, 1/3] from 4 stays on, else 1/3. In « building » without a known size, every size of the group counts. Only
// requests are compared by size: a review, a hunt… is compared with all its own kind (the board records no size for them).
export function typicalOf(hist, group, col, size = null) {
  size = group === 'request' ? sizeOf(size) : null;
  const samples = col === 'building' && !SIZES.includes(size)
    ? [...hist].filter(([k]) => k.startsWith(`${group}:building:`)).flatMap(([, xs]) => xs)
    : hist.get(`${group}:${col}:${col === 'building' ? size : ''}`) || [];
  const fallback = col === 'building' ? (SIZES.includes(size) ? BUILD_DEFAULTS[size] : DEFAULT_MINUTES.building) : DEFAULT_MINUTES[col] ?? DEFAULT_MINUTES.blocked;
  const minutes = samples.length >= 2 ? median(samples) : fallback;
  let spread = SPREAD_MAX;
  if (samples.length >= 4) {
    const s = [...samples].sort((a, b) => a - b);
    spread = Math.min(SPREAD_MAX, Math.max(SPREAD_MIN, (quantile(s, 0.75) - quantile(s, 0.25)) / (2 * median(s))));
  }
  return { minutes, spread, samples };
}

// Share of a build still ahead when the agent enters each phase (issue #770).
const PHASE_LEFT = { plan: 0.9, ecriture: 0.75, relecture: 0.3, captures: 0.15 };

// Remaining minutes of a step, `done` minutes into it. `samples` are the stays of comparable requests: those that
// lasted longer than `done` tell how much more it took them. Under 10 min, one figure; the top of a range is at most
// twice its bottom; past the expected end (`overrun`), one figure of at least 5 min. The expected end is the top of
// the range, or earlier when nothing is left of the typical time (or of the agent's phase): the card then says it
// takes longer rather than staying on « environ 1 min », and never goes back up to an ordinary range.
export function remaining({ done, typical, spread, samples = [], phase = null, sincePhase = 0 }) {
  const left = samples.filter((s) => s > done).map((s) => s - done);
  let mid = left.length >= 2 ? median(left) : typical - done;
  let spent = mid <= 0;
  if (PHASE_LEFT[phase] !== undefined) {
    const p = typical * PHASE_LEFT[phase] - sincePhase;
    if (p > 0) mid = Math.min(mid, p);
    else spent = true;
  }
  const overrun = spent || done >= typical * (1 + spread);
  if (overrun) {
    const next = Math.max(5, Math.round(left.length >= 2 ? median(left) : done / 4));
    return { overrun, next, low: next, high: next };
  }
  mid = Math.max(1, mid);
  if (mid < 10) {
    const next = Math.max(1, Math.round(mid));
    return { overrun, next, low: next, high: next };
  }
  const w = (mid * spread * mid) / (mid + done);
  let low = Math.round(mid - w);
  const high = Math.max(low + 1, Math.round(mid + w));
  if (high > 2 * low) low = Math.ceil(high / 2);
  return { overrun, next: Math.round(mid), low, high };
}

const MARKER = /<!--\s*factory-estimate\s+size=(\w+)\s+min=(\d+)\s+max=(\d+)\s*-->/;

// The agent's latest estimate from an issue's comments: {size, min, max, at} or null.
// Made sane: min >= 1, min <= max, max at most twice min.
export function parseEstimate(comments) {
  let best = null;
  for (const c of comments || []) {
    if (!(c.body || '').includes('<!-- factory-agent -->') || c.body.includes('<!-- factory-notified -->')) continue; // only the agent's own comments
    const m = MARKER.exec(c.body || '');
    if (!m || !SIZES.includes(sizeOf(m[1]))) continue;
    const at = Date.parse(c.created_at);
    if (!Number.isFinite(at) || (best && at < best.at)) continue;
    const lo = Math.min(480, Math.max(1, Math.min(+m[2], +m[3])));
    const hi = Math.min(480, Math.max(1, Math.max(+m[2], +m[3])));
    best = { size: sizeOf(m[1]), min: lo, max: Math.min(hi, lo * 2), at };
  }
  return best;
}

// Issue #722: when the card entered its current situation (ms), or null. « depuis … » counts from there and restarts at
// each resumption: a release from its column stay; a running card from the start of its open run; checks and queue
// from their column stay; any other card from the latest of its column stay, the end of its last run, its pause
// (`pausedAt`) and, in a column that waits for the owner, the agent's last message (`handedBackAt`). Marks missing, not
// finite or ahead are ignored.
// Issue #740: in checks, the end of the pass's machine turn (`turnAt`), when later than the column stay, replaces it.
export function situationStart(item, events, now, { handedBackAt = null, pausedAt = null, turnAt = null } = {}) {
  const col = item.column;
  const stay = labelIntervals(events, item.number, labelOf(col), now).at(-1);
  if (col === 'release') return stay?.start ?? null; // a release keeps its own time (out of issue #722)
  const runs = labelIntervals(events, item.number, RUNNING, now);
  if (item.labels.includes(RUNNING)) {
    const open = runs.findLast((r) => r.open);
    return open ? open.start : stay?.start ?? null;
  }
  if (col === 'checks' && stay && typeof turnAt === 'number' && Number.isFinite(turnAt) && turnAt <= now && turnAt > stay.start) return turnAt;
  if (col === 'checks' || col === 'queued') return stay?.start ?? null;
  const lastRun = runs.findLast((r) => !r.open);
  const yours = COLUMNS.find((c) => c.id === col)?.yours;
  // A lock freed late (the relay's handover) after the agent already handed back within that run is not news.
  const handedInRun = yours && typeof handedBackAt === 'number' && lastRun && lastRun.start <= handedBackAt && handedBackAt <= lastRun.end;
  const lastEnd = handedInRun ? null : lastRun?.end;
  const times = [stay?.start, lastEnd, pausedAt, yours ? handedBackAt : null]
    .filter((t) => typeof t === 'number' && Number.isFinite(t) && t <= now);
  return times.length ? Math.max(...times) : null;
}

// What a card shows about time. `item` has number, labels, column and pull_request (truthy for a PR).
// `hist` is the history of finished stays (see history). `agent` is the agent's estimate for this issue (see
// parseEstimate): its size picks the comparable builds, its range is the starting point of a build it was posted for.
// `marks` ({ handedBackAt, pausedAt, turnAt }) tell when the card's situation began, see situationStart; `marks.phase`
// ({ phase, at }) is where the agent stands in its build (issue #770), used only during the current run of a build.
export function estimate(item, events, hist, now, agent = null, marks = {}) {
  const col = item.column;
  const stay = labelIntervals(events, item.number, labelOf(col), now).at(-1);
  const start = situationStart(item, events, now, marks);
  const since = start === null ? null : Math.max(0, Math.round((now - start) / MIN));
  const running = item.labels.includes(RUNNING);
  const isBug = ['factory:bug', 'factory:audit', 'factory:ui-polish', 'factory:stack', 'factory:hunt'].some((l) => item.labels.includes(l)); // no questions, no spec
  if (col === 'queued') return { since, status: 'queued' };
  const group = groupOf(item.labels);
  const typical = (c) => typicalOf(hist, group, c, c === 'building' ? agent?.size ?? null : null);
  const yours = COLUMNS.find((c) => c.id === col)?.yours && !running;
  const flow = FLOW.filter((c) => !(isBug && (c === 'grilling' || c === 'spec')));
  const idx = flow.indexOf(col);
  const later = idx >= 0 ? flow.slice(idx + 1) : [];
  // For an issue still in "building", the PR steps are all ahead.
  const ahead = later.reduce((s, c) => s + typical(c).minutes, 0);
  const aheadLow = Math.round(ahead * 0.8);
  const aheadHigh = Math.round(ahead * 1.3);
  if (yours) {
    return { since, status: 'yours', next: null, total: Math.round(ahead), totalLow: aheadLow, totalHigh: aheadHigh, endAt: null };
  }
  const runs = labelIntervals(events, item.number, RUNNING, now);
  const planned = col === 'building' && agent && (!stay || agent.at >= stay.start) ? agent : null;
  // Work already done in the current stay, over all its runs; the checks count from their pass (not the machine wait).
  let done = 0;
  if (stay && col === 'checks') {
    const turnAt = marks.turnAt;
    const from = typeof turnAt === 'number' && Number.isFinite(turnAt) && turnAt <= now && turnAt > stay.start ? turnAt : stay.start;
    done = (now - from) / MIN;
  } else if (stay) {
    done = runs.reduce((t, r) => t + Math.max(0, Math.min(r.end, now) - Math.max(r.start, stay.start)), 0) / MIN;
  } else if (runs.length) {
    done = runs.reduce((t, r) => t + Math.max(0, Math.min(r.end, now) - r.start), 0) / MIN;
  } else if (planned) {
    done = (now - planned.at) / MIN; // label history too old to be loaded
  }
  done = Number.isFinite(done) ? Math.max(0, done) : 0;
  const base = typical(col);
  let minutes = base.minutes;
  let samples = base.samples;
  if (planned) {
    // The agent's range is the starting point, brought down by the measured history when shorter (agents
    // overestimate). With no history of its own, a review, a hunt… keeps its range: the build defaults are features'.
    const midpoint = (planned.min + planned.max) / 2;
    minutes = base.samples.length < 2 && group !== 'request' ? midpoint : Math.min(midpoint, base.minutes);
    // A range shorter than the history: the comparable builds, brought to its scale, keep telling how the time goes.
    if (base.samples.length >= 2 && minutes < base.minutes) samples = base.samples.map((x) => (x * minutes) / base.minutes);
  }
  // The agent's phase, only while it works on the build, and only if signalled during its current run.
  const openRun = runs.findLast((r) => r.open);
  const ph = marks.phase;
  const phase = col === 'building' && running && openRun && ph && PHASE_LEFT[ph.phase] !== undefined && Number.isFinite(ph.at) && ph.at >= openRun.start && ph.at <= now
    ? ph : null;
  const r = remaining({ done, typical: minutes, spread: base.spread, samples, phase: phase?.phase ?? null, sincePhase: phase ? (now - phase.at) / MIN : 0 });
  const total = Math.round(r.next + ahead);
  return {
    since,
    status: 'working',
    overrun: r.overrun,
    next: r.next,
    nextLow: r.low,
    nextHigh: r.high,
    total,
    totalLow: r.low + aheadLow,
    totalHigh: r.high + aheadHigh,
    endAt: now + total * MIN,
    phase: phase?.phase ?? null,
  };
}

// « entre 20 et 40 min », « entre 50 min et 1 h 20 », « environ 5 min ».
export function rangeText(low, high) {
  if (Math.round(low) <= 1 && Math.round(high) > 2) return `moins de ${humanMinutes(high)}`;
  if (Math.round(low) === Math.round(high)) return `environ ${humanMinutes(low)}`;
  if (high < 60) return `entre ${Math.round(low)} et ${Math.round(high)} min`;
  return `entre ${humanMinutes(low)} et ${humanMinutes(high)}`;
}

// Short French text for a duration in minutes.
export function humanMinutes(minutes) {
  const m = Math.round(minutes);
  if (m < 60) return `${Math.max(1, m)} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${String(r).padStart(2, '0')}` : `${h} h`;
}

// One line about time, e.g. « entre 20 et 40 min avant l'étape suivante (hors vos réponses) ».
export function etaText(e) {
  const since = e.since !== null && e.since !== undefined ? ` depuis ${humanMinutes(e.since)}` : '';
  if (e.status === 'queued') return `En file${since} : démarre dès qu'une place se libère`;
  if (e.status === 'yours') return `Attend votre réponse${since} · ensuite ~${humanMinutes(e.total)} de travail jusqu'à la fin`;
  if (e.overrun) return `Plus long que prévu · encore environ ${humanMinutes(e.next)} (hors vos réponses)`;
  return `${rangeText(e.nextLow, e.nextHigh)} avant l'étape suivante (hors vos réponses)`;
}

// The card's first line, e.g. « Fonctionnalité · petite demande #12 » (issue #381). The size comes from the agent's
// estimate (see parseEstimate); a PR carries none of its own, and a general review keeps its own route (no size).
const SIZE_WORDS = { small: 'petite demande', large: 'grosse demande' };
const SIZED = ['Fonctionnalité', 'Bug'];
export function kindText(kind, isPr, number, size, issue) {
  return kindParts(kind, isPr, number, size, issue).map((p) => (typeof p === 'string' ? p : p.size)).join('');
}

// The same line in pieces, the size apart ({ size }) so the card shows it as a tag that stands out (issue #381:
// in plain grey text the owner could not spot it). A change also names the request it delivers, « · demande #622 »
// (issue #714), so the owner finds a request by its number; a request card ignores `issue`.
export function kindParts(kind, isPr, number, size, issue) {
  const sized = !isPr && SIZED.includes(kind) && SIZE_WORDS[sizeOf(size)];
  if (sized) return [`${kind} · `, { size: sized }, ` #${number}`];
  const delivered = isPr && issue ? ` · demande #${issue}` : '';
  return [`${kind} · ${isPr ? 'modification' : 'demande'} #${number}${delivered}`];
}
