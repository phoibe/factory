#!/usr/bin/env node
// Limite du forfait atteinte (issue #633). Claude refuses a model because the owner's plan is full: the run stops at
// once, its card is set aside, and the whole factory pauses until the announced end time.
//
// This module holds the pure rules: recognising the refusal (Claude's wording is not a contract, so several known
// shapes are matched), reading its end time, the factory-wide pause kept in the hub file (`pause.json` on branch
// `claude/factory-pause` of phoibe/factory), and the hidden note written on the card's « Dernier lancement » comment.

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
export const UNKNOWN_PAUSE_MS = 86_400_000;

const FAMILIES = new Set(['fable', 'opus', 'sonnet', 'haiku']);
const SHAPES = [
  /\b(?:hit|reached) your (?:(5-hour|weekly|session|daily|fable|opus|sonnet|haiku)\s+)?(?:usage\s+)?limit\b/i,
  /\busage limit reached\b/i,
  /\b(5-hour|weekly|fable|opus|sonnet|haiku) limit reached\b/i,
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const EPOCH = /\|(\d{10})\b/;
const RELATIVE = /\bresets in (\d+)\s*(h|hours?|min|minutes?)\b/i;
const ISO = /\bresets\s+(?:at\s+)?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)/i;
const CLOCK = /\bresets\s+(?:at\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2}),\s*(?:(\d{4}),\s*)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b(?:\s*\(([^)]+)\))?/i;

// The zone, or UTC when absent or unknown to this Node.
function zoneOf(name) {
  const zone = String(name || '').trim();
  if (!zone) return 'UTC';
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return zone; } catch { return 'UTC'; }
}

// The wall clock of `t` in `zone`, as {y, mo (0-based), d, h, mi}.
function wallOf(t, zone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(t));
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  return { y: get('year'), mo: get('month') - 1, d: get('day'), h: get('hour'), mi: get('minute'), s: get('second') };
}

// The zone's offset at `t`, in ms (wall clock read as UTC, minus `t`).
function offsetAt(t, zone) {
  const w = wallOf(t, zone);
  return Date.UTC(w.y, w.mo, w.d, w.h, w.mi, w.s) - Math.floor(t / 1000) * 1000;
}

// A wall time in a zone, as epoch ms: guess with Date.UTC, subtract the offset, correct once.
function epochOf(y, mo, d, h, mi, zone) {
  const guess = Date.UTC(y, mo, d, h, mi);
  const first = guess - offsetAt(guess, zone);
  return guess - offsetAt(first, zone);
}

function clockUntil(m, now) {
  const [, mon, day, year, hour, minute, ampm, zoneName] = m;
  const zone = zoneOf(zoneName);
  let h = Number(hour) % 12;
  if (ampm.toLowerCase() === 'pm') h += 12;
  const mi = Number(minute || 0);
  if (h > 23 || mi > 59) return null;
  if (mon) {
    const mo = MONTHS.indexOf(mon.toLowerCase());
    if (mo < 0) return null;
    if (year) return epochOf(Number(year), mo, Number(day), h, mi, zone);
    const y = wallOf(now, zone).y;
    for (const candidate of [y - 1, y, y + 1]) {
      const t = epochOf(candidate, mo, Number(day), h, mi, zone);
      if (t >= now - DAY) return t;
    }
    return null;
  }
  const today = wallOf(now, zone);
  const t = epochOf(today.y, today.mo, today.d, h, mi, zone);
  return t >= now - MIN ? t : epochOf(today.y, today.mo, today.d + 1, h, mi, zone);
}

// The announced end of a refusal, in epoch ms, or null.
function untilOf(text, now) {
  let m = EPOCH.exec(text);
  if (m) return Number(m[1]) * 1000;
  m = RELATIVE.exec(text);
  if (m) return now + Number(m[1]) * (m[2].toLowerCase().startsWith('h') ? 60 * MIN : MIN);
  m = ISO.exec(text);
  if (m) {
    const t = Date.parse(m[1]);
    if (Number.isFinite(t)) return t;
  }
  m = CLOCK.exec(text);
  if (m) {
    const t = clockUntil(m, now);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

// A plan limit read from Claude's refusal text, or null when the text is something else.
export function planLimitOf(text, now) {
  const s = String(text ?? '');
  for (const shape of SHAPES) {
    const m = shape.exec(s);
    if (!m) continue;
    const word = (m[1] || '').toLowerCase();
    const family = FAMILIES.has(word) ? word : null;
    return { scope: family ? 'model' : 'all', family, until: untilOf(s, now) };
  }
  return null;
}

// The StopFailure hook's input: Claude Code says `rate_limit`, the refused model is the pilot's own.
export function fromHook(input, now) {
  if (input?.error !== 'rate_limit') return null;
  const limit = planLimitOf(`${input.error_details ?? ''} ${input.last_assistant_message ?? ''}`, now)
    || { scope: 'all', family: null, until: null };
  return limit.scope === 'model' ? { ...limit, scope: 'pilot' } : limit;
}

// Whether a pause still holds: until its end, or UNKNOWN_PAUSE_MS after it started when the end is unknown.
export function pauseActive(p, now) {
  if (!p || p.endedAt) return false;
  return p.until != null ? now < p.until : now - Date.parse(p.since) < UNKNOWN_PAUSE_MS;
}

// Records a refusal in the hub. The first card of a pause is the one that rings the owner.
export function claimPause(hub, limit, card, now) {
  if (pauseActive(hub, now)) {
    const later = hub.until != null && limit?.until != null && limit.until > hub.until;
    return { hub: later ? { ...hub, until: limit.until } : hub, changed: later, first: false, firstCard: hub.first };
  }
  const first = { repo: card.repo, issue: card.issue };
  const fresh = {
    v: 1, since: new Date(now).toISOString(), until: limit?.until ?? null,
    scope: limit?.scope ?? 'all', family: limit?.family ?? null, first,
  };
  return { hub: fresh, changed: true, first: true, firstCard: first };
}

// Ends the pause that started at `since` (a later pause is left alone).
export function endPause(hub, since, now) {
  if (!hub || hub.since !== since || hub.endedAt) return { hub, changed: false };
  return { hub: { ...hub, endedAt: new Date(now).toISOString() }, changed: true };
}

// The hidden note on the card's « Dernier lancement » comment.
export const PLAN_LIMIT_NOTE = '<!-- factory-plan-limit';
const NOTE = /\n*<!-- factory-plan-limit (\{.*?\}) -->/s;

// The comment with its plan-limit note set (one note, replaced in place). `<` and `>` are escaped as in
// writeRelaunch, so the JSON never ends the hidden comment.
export function markPlanLimit(body, note) {
  const text = String(body || '');
  const json = JSON.stringify(note).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  const line = `\n${PLAN_LIMIT_NOTE} ${json} -->`;
  return NOTE.test(text) ? text.replace(NOTE, () => line) : `${text}${line}`;
}

export function readPlanLimitNote(body) {
  const m = NOTE.exec(String(body || ''));
  if (!m) return null;
  try {
    const note = JSON.parse(m[1]);
    return note && typeof note === 'object' ? note : null;
  } catch { return null; }
}
