// An agent launch that failed for a passing reason (issue #383): what to start again and when, kept invisible at the
// end of the card's description. Shared by the relay (scripts/lib/relaunch.mjs) and the panel (« Relance prévue à »).
export const RELAUNCH_MARKER = '<!-- factory-relaunch';
const RE = /\n*<!-- factory-relaunch (\{.*?\}) -->/s;

export function readRelaunch(body) {
  const m = RE.exec(String(body || ''));
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

// `<` and `>` are escaped: the saved follow-up messages carry hidden comments of their own, whose `-->` would end
// this one.
export function writeRelaunch(body, state) {
  const clean = String(body || '').replace(RE, '');
  if (!state) return clean;
  const json = JSON.stringify(state).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return `${clean}\n\n${RELAUNCH_MARKER} ${json} -->`;
}

// Once its time has passed (the tick runs late), the relaunch is imminent: a time in the past would read as forgotten.
export function relaunchLine(state, timeZone, now = Date.now()) {
  if (!state?.next) return null;
  if (now >= state.next) return 'Relance imminente';
  const time = new Date(state.next).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) });
  return `Relance prévue à ${time}`;
}

// Times of a plan limit (issue #633): hour without a leading zero (« 18:00 », « 9:00 »). `timeZone` absent: the
// browser's own zone (panel); the relay passes 'Europe/Paris'.
const zoned = (timeZone) => (timeZone ? { timeZone } : {});
export function clockText(ms, timeZone) {
  return new Date(ms).toLocaleTimeString('fr-FR', { hour: 'numeric', minute: '2-digit', ...zoned(timeZone) });
}

// The calendar day of a moment in a zone, as a day number (for counting days between two moments).
function dayNumber(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', ...zoned(timeZone) }).formatToParts(new Date(ms));
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return Date.UTC(get('year'), get('month') - 1, get('day')) / 86_400_000;
}

// « à 18:00 » the same day, « lundi à 9:00 » within the next 6 days, « lundi 7 décembre à 9:00 » further. Every
// space is a non-breaking one (U+00A0): the line wraps before the group, never inside it (no « à » left alone).
const NBSP = '\u00a0';
export function atText(until, now, timeZone) {
  const days = dayNumber(until, timeZone) - dayNumber(now, timeZone);
  const time = `à${NBSP}${clockText(until, timeZone)}`;
  if (days <= 0) return time;
  const day = new Date(until).toLocaleDateString('fr-FR', days <= 6 ? { weekday: 'long', ...zoned(timeZone) } : { weekday: 'long', day: 'numeric', month: 'long', ...zoned(timeZone) });
  return `${day.replace(/ /g, NBSP)}${NBSP}${time}`;
}

// The card mention of a card set aside for a plan limit; null for any other card.
export function planLimitLine(state, timeZone, now = Date.now()) {
  const limit = state?.planLimit;
  if (!limit) return null;
  const head = 'Limite du forfait atteinte · ';
  // Unknown end: only the first card waits for your answer; the others start again with it.
  if (limit.until == null) return `${head}${limit.first === false ? 'reprendra avec les autres' : 'attend votre réponse'}`;
  if (now >= limit.until) return `${head}reprise imminente`;
  return `${head}reprise prévue ${atText(limit.until, now, timeZone)}`;
}
