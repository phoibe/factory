// Passing outages (network, GitHub) are not code failures (issue #213). Pure helpers: the relay does the I/O.
const MIN = 60_000;
const HOUR = 60 * MIN;

// Clear signs that a download or a GitHub call did not get an answer. Anything else is treated as the code's fault:
// a fix too many is better than a real problem ignored (owner's rule).
const NETWORK = [
  /\bE(CONNRESET|TIMEDOUT|CONNREFUSED|CONNABORTED|AI_AGAIN|NOTFOUND|NETUNREACH|HOSTUNREACH|PIPE)\b/,
  /\bERR_SOCKET_TIMEOUT\b/, /socket hang up/i, /network (timeout|aborted|error)/i, /getaddrinfo/i,
  /\bcode E5\d\d\b/, /\b50[234]\b[^\n]*(Bad Gateway|Service Unavailable|Gateway Time-?out)/i,
  /\b(Bad Gateway|Service Unavailable|Gateway Time-?out)\b/i, /Download failed/i, /request to https?:\/\/\S+ failed/i,
];
export const isNetworkFailure = (text) => NETWORK.some((re) => re.test(String(text || '')));

// The retry state of a PR's checks, kept invisible at the end of the PR's description.
export const OUTAGE_MARKER = '<!-- factory-outage';
const OUTAGE_RE = /\n*<!-- factory-outage (\{.*?\}) -->/s;
export function readOutage(body) {
  const m = OUTAGE_RE.exec(String(body || ''));
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
export function writeOutage(body, state) {
  const clean = String(body || '').replace(OUTAGE_RE, '');
  return state ? `${clean}\n\n${OUTAGE_MARKER} ${JSON.stringify(state)} -->` : clean;
}

// Issue #792: one silent replay about 2 minutes later; then the stuck-card detector takes the card.
export const OUTAGE_RETRY_MS = 2 * MIN;
// A check the project says can only run on its own machine (exit code CANT_RUN_HERE), on a GitHub machine while that
// machine is away (heavy projects, 2026-11-10): an outage too, told in its own words.
export const CANT_RUN_HERE = 75;

// The owner's « réessaie » on a blocked or red card.
export const isRetry = (text) => /\b(r[ée]essa(ie|yer?|yez)|relance[rz]?|retry)\b/i.test(String(text || '').normalize('NFC'));

// A project's update to the factory's version: retries spaced out (5 min, 30 min, 2 h, then daily) and one alert after
// a day of failures for the same version. `state`: { fingerprint, since, tries, last, alerted }.
export const SYNC_DELAYS_MS = [5 * MIN, 30 * MIN, 2 * HOUR, 24 * HOUR];
export const SYNC_ALERT_MS = 24 * HOUR;
export function syncStep(state, { mine, theirs, now }) {
  if (theirs === mine) return { state: null, dispatch: false, alert: false, changed: Boolean(state) };
  if (!state || state.fingerprint !== mine) {
    return { state: { fingerprint: mine, since: now, tries: 1, last: now }, dispatch: true, alert: false, changed: true };
  }
  const wait = SYNC_DELAYS_MS[Math.min(state.tries - 1, SYNC_DELAYS_MS.length - 1)];
  const dispatch = now - state.last >= wait;
  const alert = !state.alerted && now - state.since >= SYNC_ALERT_MS;
  const next = { ...state, ...(dispatch ? { tries: state.tries + 1, last: now } : {}), ...(alert ? { alerted: true } : {}) };
  return { state: next, dispatch, alert, changed: dispatch || alert };
}
