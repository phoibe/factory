// The top plan gauges (issue #651): what each gauge shows from the automatic reading (gauges.json on factory-runners).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GAUGES_FILE, RENEW_KEY_URL, READ_EVERY, AGE_SHOWN, GAUGE_NAMES, parseGauges, needsReading, ageText, resetText, gaugeView, statusSentence,
} from '../panel/gauges.mjs';

const MIN = 60_000;
const H = 60 * MIN;
// The page's non-breaking spaces read as plain ones, to compare with the spec's copy.
const plain = (s) => (typeof s === 'string' ? s.replace(/ /g, ' ') : s);
const view = (key, live, now) => Object.fromEntries(Object.entries(gaugeView(key, live, now)).map(([k, v]) => [k, plain(v)]));
// Monday 7 December 2026, 9:00 local time; « now » is Monday 30 November, 10:00.
const MONDAY_9 = new Date(2026, 11, 7, 9, 0).toISOString();
const THURSDAY_1830 = new Date(2026, 11, 3, 18, 30).toISOString();
const NOW = new Date(2026, 10, 30, 10, 0);
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString();
function live({ all = 0.43, fable = 0.12, readAgo = 2 * MIN, error = null, gaugeAgo = readAgo, reset = MONDAY_9 } = {}) {
  const at = ago(readAgo);
  const g = (used) => (used == null ? null : { used, reset, at: ago(gaugeAgo) });
  return { v: 1, at, error, all: g(all), fable: g(fable) };
}

test('the file, the timings and the names', () => {
  assert.equal(GAUGES_FILE, 'gauges.json');
  assert.equal(READ_EVERY, 600_000);
  assert.equal(AGE_SHOWN, 900_000);
  assert.deepEqual(GAUGE_NAMES, { all: 'Tous moteurs', fable: 'Fable' });
});

test('a fresh gauge shows its rounded percent and its reset, with nothing grey', () => {
  const v = view('all', live(), NOW);
  assert.deepEqual({ state: v.state, stale: v.stale, level: v.level, percent: v.percent, text: v.text, reset: v.reset, age: v.age, label: v.label },
    { state: 'fresh', stale: false, level: 'normal', percent: 43, text: '43 %', reset: 'lun. 9 h', age: '', label: 'Tous moteurs : 43 %, remise à zéro lundi à 9 h' });
  assert.equal(v.fill, 0.43);
  assert.equal(gaugeView('all', live(), NOW).text, '43 %', 'the percent never leaves its number alone');
  assert.equal(view('fable', live(), NOW).label, 'Fable : 12 %, remise à zéro lundi à 9 h');
});

test('orange from 80 %, red and full from 100 % with the real number', () => {
  assert.equal(gaugeView('all', live({ all: 0.85 }), NOW).level, 'high');
  assert.equal(gaugeView('all', live({ all: 0.80 }), NOW).level, 'high');
  assert.equal(gaugeView('all', live({ all: 0.79 }), NOW).level, 'normal');
  const full = view('all', live({ all: 1.04 }), NOW);
  assert.deepEqual([full.level, full.percent, full.fill, full.text], ['full', 104, 1, '104 %']);
  assert.equal(gaugeView('all', live({ all: 0.425 }), NOW).percent, 43);
});

test('before the very first reading both gauges are empty and say « relevé en cours… »', () => {
  for (const [key, name] of [['all', 'Tous moteurs'], ['fable', 'Fable']]) {
    const v = view(key, null, NOW);
    assert.deepEqual([v.state, v.level, v.fill, v.text, v.label, v.percent], ['pending', 'empty', 0, 'relevé en cours…', `${name} : relevé en cours…`, null]);
  }
  const v = view('fable', live({ fable: null, error: 'missing' }), NOW);
  assert.deepEqual([v.state, v.text, v.level], ['unavailable', 'indisponible', 'empty']);
});

test('a reading older than 15 minutes shows its age, in the label too', () => {
  const old = view('all', live({ readAgo: 20 * MIN }), NOW);
  assert.equal(old.age, 'il y a 20 min');
  assert.equal(old.label, 'Tous moteurs : 43 %, remise à zéro lundi à 9 h, relevé il y a 20 min');
  assert.equal(view('all', live({ readAgo: 14 * MIN }), NOW).age, '');
});

test('a stale gauge keeps its number, in grey, with its age', () => {
  const refused = view('all', live({ all: 0.95, error: 'refused', readAgo: 1 * MIN, gaugeAgo: 3 * H + MIN }), NOW);
  assert.deepEqual([refused.stale, refused.level, refused.percent, refused.age], [true, 'stale', 95, 'il y a 3 h']);
  const l = live({ error: 'missing' });
  l.fable.at = ago(2 * H);
  assert.equal(gaugeView('all', l, NOW).stale, false);
  assert.equal(gaugeView('fable', l, NOW).stale, true);
  assert.equal(gaugeView('fable', l, NOW).level, 'stale');
});

test('after the announced reset the gauge shows 0 %, grey and aged when stale', () => {
  const past = ago(MIN);
  const v = view('all', live({ reset: past }), NOW);
  assert.deepEqual([v.state, v.percent, v.text, v.reset, v.label], ['reset', 0, '0 %', '', 'Tous moteurs : 0 %, remise à zéro passée']);
  const stale = view('all', live({ reset: past, error: 'refused', readAgo: MIN, gaugeAgo: 3 * H }), NOW);
  assert.deepEqual([stale.state, stale.level, stale.percent, stale.age, stale.reset], ['reset', 'stale', 0, 'il y a 3 h', '']);
});

test('reset and age texts', () => {
  assert.equal(plain(resetText(THURSDAY_1830)), 'jeu. 18 h 30');
  assert.equal(plain(resetText(THURSDAY_1830, true)), 'jeudi à 18 h 30');
  assert.equal(plain(resetText(new Date(2026, 11, 7, 9, 5).toISOString())), 'lun. 9 h 05');
  // The tight form, beside a bar on a phone: no space around « h ».
  assert.equal(plain(resetText(THURSDAY_1830, 'tight')), 'jeu. 18h30');
  assert.equal(plain(resetText(MONDAY_9, 'tight')), 'lun. 9h');
  assert.equal(plain(view('all', live(), NOW).resetTight), 'lun. 9h');
  assert.equal(view('all', live({ reset: ago(MIN) }), NOW).resetTight, '');
  assert.equal(ageText(30_000), 'à l\'instant');
  assert.equal(plain(ageText(5 * MIN)), 'il y a 5 min');
  assert.equal(plain(ageText(2 * H + 10 * MIN)), 'il y a 2 h');
  assert.equal(plain(ageText(3 * 864e5)), 'il y a 3 j');
});

test('a reading is asked when the last one is 10 minutes old, at most once per 10 minutes by this tab', () => {
  const now = NOW.getTime();
  assert.equal(needsReading(null, now, null), true);
  assert.equal(needsReading(live({ readAgo: 9 * MIN }), now, null), false);
  assert.equal(needsReading(live({ readAgo: 10 * MIN }), now, null), true);
  // A browser clock far ahead makes every reading look old: the tab still asks only once per 10 minutes.
  assert.equal(needsReading(live({ readAgo: 2 * H }), now, now - 3 * MIN), false);
  assert.equal(needsReading(null, now, now - 3 * MIN), false);
  assert.equal(needsReading(live({ readAgo: 2 * H }), now, now - 10 * MIN), true);
});

test('an unreadable file is no reading; a broken gauge is dropped alone', () => {
  assert.equal(parseGauges('{ not json'), null);
  assert.equal(parseGauges({}), null);
  assert.equal(parseGauges({ at: 'x' }), null);
  assert.equal(parseGauges(null), null);
  const l = live();
  assert.deepEqual(parseGauges(JSON.stringify(l)), l);
  const broken = parseGauges({ ...l, all: { ...l.all, used: 'a' } });
  assert.equal(broken.all, null);
  assert.deepEqual(broken.fable, l.fable);
  assert.equal(parseGauges({ ...l, fable: { ...l.fable, reset: 'nope' } }).fable, null);
  assert.equal(parseGauges({ ...l, all: { ...l.all, used: -1 } }).all, null);
  assert.equal(parseGauges({ ...l, error: 'weird' }).error, 'missing');
  assert.equal(parseGauges({ ...l, error: 'refused' }).error, 'refused');
});

test('the status sentence of « Consommation » says what happens and what to do, with a link to renew a refused key', () => {
  const refused = statusSentence(live({ error: 'refused', readAgo: MIN, gaugeAgo: 3 * H }), NOW);
  assert.equal(refused.tone, 'warn');
  assert.equal(plain(refused.text), 'Claude a refusé la clé d\'abonnement de la factory (dernier relevé il y a 3 h).');
  assert.deepEqual(refused.link, { text: 'Renouveler la clé', href: RENEW_KEY_URL });
  assert.match(RENEW_KEY_URL, /^https:\/\/github\.com\/phoibe\/factory#/);
  const missing = statusSentence(live({ error: 'missing', readAgo: MIN, gaugeAgo: 3 * H }), NOW);
  assert.equal(missing.tone, 'muted');
  assert.equal(plain(missing.text), 'Claude n\'a pas donné les pourcentages au dernier relevé (il y a 3 h) : rien à faire, la factory réessaie toute seule.');
  assert.equal(missing.link, null);
  const never = statusSentence(live({ all: null, fable: null, error: 'refused' }), NOW);
  assert.equal(plain(never.text), 'Claude a refusé la clé d\'abonnement de la factory.');
  const neverMissing = statusSentence(live({ all: null, fable: null, error: 'missing' }), NOW);
  assert.equal(plain(neverMissing.text), 'Claude n\'a pas donné les pourcentages au dernier relevé : rien à faire, la factory réessaie toute seule.');
  assert.equal(statusSentence(live(), NOW), null);
  assert.equal(statusSentence(null, NOW), null);
});
