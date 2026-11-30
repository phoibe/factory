// The top plan gauges (issue #651): « Tous moteurs » and « Fable », the weekly percentages Claude gives with its answers,
// read by a GitHub machine (scripts/gauges.mjs, .github/workflows/gauges.yml) into gauges.json on factory-runners.
// Pure module: no DOM, shared with the script that writes the file.
//
// live = { v: 1, at: ISO, error: null|'refused'|'missing',
//          all: { used, reset: ISO, at: ISO }|null, fable: { used, reset: ISO, at: ISO }|null }
// `at`: start of the last attempt (the throttle); each gauge's `at`: the last attempt that gave it. A gauge is stale when
// the last attempt failed and did not give it.

export const GAUGES_FILE = 'gauges.json';
// Where a refused subscription key is renewed: the README's setup section (CLAUDE_CODE_OAUTH_TOKEN).
export const RENEW_KEY_URL = 'https://github.com/phoibe/factory#mise-en-route-de-la-factory-elle-même-une-seule-fois';
export const READ_EVERY = 600_000; // at most one reading per 10 minutes
export const AGE_SHOWN = 900_000; // a reading older than 15 minutes shows its age
export const GAUGE_NAMES = { all: 'Tous moteurs', fable: 'Fable' };
const ERRORS = [null, 'refused', 'missing'];

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NB = ' '; // the page's non-breaking spaces: a number never leaves its unit, nor a sentence its « : »
const colon = (text) => text.replace(/ :/g, `${NB}:`);

const validDate = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));
const gaugeFrom = (g) => (g && typeof g.used === 'number' && Number.isFinite(g.used) && g.used >= 0 && validDate(g.reset) && validDate(g.at)
  ? { used: g.used, reset: g.reset, at: g.at } : null);

// The stored reading, or null when there is none worth showing (missing, truncated, hand-edited).
export function parseGauges(raw) {
  let data = raw;
  if (typeof raw === 'string') { try { data = JSON.parse(raw); } catch { return null; } }
  if (!data || typeof data !== 'object' || !validDate(data.at)) return null;
  return { v: 1, at: data.at, error: ERRORS.includes(data.error) ? data.error : 'missing', all: gaugeFrom(data.all), fable: gaugeFrom(data.fable) };
}

// A new reading is asked when the last one is 10 minutes old, and this tab did not ask itself in the last 10 minutes
// (a browser clock ahead of GitHub's would otherwise ask at every tick).
export const needsReading = (live, now, askedAt) => (!live || now - Date.parse(live.at) >= READ_EVERY) && (askedAt == null || now - askedAt >= READ_EVERY);

export function ageText(ms) {
  if (ms < MIN) return 'à l\'instant';
  if (ms < HOUR) return `il y a ${Math.floor(ms / MIN)}${NB}min`;
  if (ms < DAY) return `il y a ${Math.floor(ms / HOUR)}${NB}h`;
  return `il y a ${Math.floor(ms / DAY)}${NB}j`;
}

// « lun. 9 h » / « lundi à 9 h » (form 'long', or true) / « lun. 9h » (form 'tight', beside a bar on a phone), « 18 h 30 »
// when the minutes are not 0, in the browser's local time.
export function resetText(iso, form = 'short') {
  const long = form === true || form === 'long';
  const d = new Date(iso);
  const day = d.toLocaleDateString('fr-FR', { weekday: long ? 'long' : 'short' });
  const min = d.getMinutes();
  const sp = form === 'tight' ? '' : NB;
  const hour = `${d.getHours()}${sp}h${min ? `${sp}${String(min).padStart(2, '0')}` : ''}`;
  return long ? `${day} à ${hour}` : `${day} ${hour}`;
}

const stale = (live, g) => live.error !== null && g.at !== live.at;

export function gaugeView(key, live, now) {
  const name = GAUGE_NAMES[key];
  const g = live?.[key];
  if (!g) {
    const text = live && live.error !== null ? 'indisponible' : 'relevé en cours…';
    return { state: live && live.error !== null ? 'unavailable' : 'pending', stale: false, level: 'empty', percent: null, fill: 0, text, reset: '', resetTight: '', age: '', label: colon(`${name} : ${text}`) };
  }
  const t = now.getTime();
  const old = stale(live, g);
  const past = Date.parse(g.reset) <= t;
  const percent = past ? 0 : Math.round(g.used * 100);
  const level = old ? 'stale' : percent >= 100 ? 'full' : percent >= 80 ? 'high' : 'normal';
  const ageMs = t - Date.parse(g.at);
  const age = ageMs > AGE_SHOWN || old ? ageText(Math.max(0, ageMs)) : '';
  const text = `${percent}${NB}%`;
  const label = colon(`${name} : ${text}, remise à zéro ${past ? 'passée' : resetText(g.reset, true)}${age ? `, relevé ${age}` : ''}`);
  return { state: past ? 'reset' : 'fresh', stale: old, level, percent, fill: Math.min(percent, 100) / 100, text, reset: past ? '' : resetText(g.reset), resetTight: past ? '' : resetText(g.reset, 'tight'), age, label };
}

// The sentence under the « Consommation » title when the gauges no longer update (what happens and what to do), or
// null, with the link to renew a refused key. The age is the oldest stale gauge's, left out when no gauge was ever given.
export function statusSentence(live, now) {
  if (!live || live.error === null) return null;
  const ages = ['all', 'fable'].map((k) => live[k]).filter((g) => g && stale(live, g)).map((g) => now.getTime() - Date.parse(g.at));
  const age = ages.length ? ageText(Math.max(0, ...ages)) : '';
  if (live.error === 'refused') {
    return { text: `Claude a refusé la clé d'abonnement de la factory${age ? ` (dernier relevé ${age})` : ''}.`, tone: 'warn', link: { text: 'Renouveler la clé', href: RENEW_KEY_URL } };
  }
  return { text: `Claude n'a pas donné les pourcentages au dernier relevé${age ? ` (${age})` : ''} : rien à faire, la factory réessaie toute seule.`, tone: 'muted', link: null };
}
