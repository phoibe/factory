import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelIntervals, history, typicalOf, remaining, groupOf, finishedCount, HISTORY, estimate, etaText, humanMinutes, DEFAULT_MINUTES, parseEstimate, rangeText, BUILD_DEFAULTS, kindText, kindParts, situationStart } from '../panel/eta.mjs';

const T0 = Date.parse('2026-11-03T18:00:00Z');
const at = (min) => new Date(T0 + min * 60_000).toISOString();
const ev = (number, event, label, min) => ({ issue: { number }, event, label: { name: label }, created_at: at(min) });
const NONE = new Map(); // no history at all
// One finished stay of `len` agent minutes in `col`, starting at minute `start`.
const stay = (number, col, start, len) => [ev(number, 'labeled', col, start), ev(number, 'labeled', 'factory:running', start),
  ev(number, 'unlabeled', 'factory:running', start + len), ev(number, 'unlabeled', col, start + len + 1)];
const BUILDING = ['factory:feature', 'factory:building', 'factory:running'];
const buildCard = (number, labels = BUILDING) => ({ number, labels, column: 'building' });

test('labelIntervals pairs labeled/unlabeled and leaves the current one open', () => {
  const evs = [ev(1, 'labeled', 'factory:running', 0), ev(1, 'unlabeled', 'factory:running', 5), ev(1, 'labeled', 'factory:running', 20)];
  const iv = labelIntervals(evs, 1, 'factory:running', T0 + 30 * 60_000);
  assert.equal(iv.length, 2);
  assert.equal(iv[1].open, true);
});

// Issue #770, criterion 6: starting values are the measured durations.
test('defaults match the measured durations', () => {
  assert.equal(DEFAULT_MINUTES.grilling, 2);
  assert.equal(DEFAULT_MINUTES.spec, 1);
  assert.equal(DEFAULT_MINUTES.checks, 5);
  assert.equal(DEFAULT_MINUTES.visual, 9);
  assert.equal(DEFAULT_MINUTES.building, 25);
});

// Issue #788: two sizes only.
test('the build defaults know two sizes, small then large', () => {
  assert.deepEqual(BUILD_DEFAULTS, { small: 20, large: 45 });
});

test('no history: a large build announces about 45 min, a small one about 20', () => {
  const evs = [ev(3, 'labeled', 'factory:building', 0), ev(3, 'labeled', 'factory:running', 0)];
  const big = estimate(buildCard(3), evs, NONE, T0, { size: 'large', min: 40, max: 80, at: T0 });
  assert.equal(big.next, BUILD_DEFAULTS.large);
  const small = estimate(buildCard(3), evs, NONE, T0, { size: 'small', min: 20, max: 40, at: T0 });
  assert.equal(small.next, BUILD_DEFAULTS.small);
  // An old « medium » estimate is read as a large one.
  const old = estimate(buildCard(3), evs, NONE, T0, { size: 'medium', min: 40, max: 80, at: T0 });
  assert.equal(old.next, BUILD_DEFAULTS.large);
});

test('no history and no size: a build announces about 25 min, questions about 2, checks about 5', () => {
  const evs = [ev(3, 'labeled', 'factory:building', 0), ev(3, 'labeled', 'factory:running', 0)];
  const plain = estimate(buildCard(3), evs, NONE, T0, null, {});
  assert.ok(plain.next >= 20 && plain.next <= 30, String(plain.next));
  const q = estimate({ number: 4, labels: ['factory:feature', 'factory:grilling', 'factory:running'], column: 'grilling' },
    [ev(4, 'labeled', 'factory:grilling', 0), ev(4, 'labeled', 'factory:running', 0)], NONE, T0);
  assert.ok(q.next <= 3 && q.next >= 1, String(q.next));
  const ch = estimate({ number: 5, labels: ['factory:checks'], column: 'checks', pull_request: {} }, [ev(5, 'labeled', 'factory:checks', 0)], NONE, T0);
  assert.ok(ch.next >= 4 && ch.next <= 6, String(ch.next));
});

// Criterion 3.
test('the top of a range is never more than twice its bottom', () => {
  for (const typical of [2, 5, 12, 25, 45, 90, 200]) {
    for (let done = 0; done <= 300; done += 3) {
      for (const spread of [0.15, 1 / 3]) {
        for (const samples of [[], [10, 20, 30, 40, 60]]) {
          const r = remaining({ done, typical, spread, samples });
          assert.ok(r.high <= 2 * r.low, `${typical}/${done}/${spread}: ${r.low}-${r.high}`);
          assert.ok(r.low >= 1 && r.low <= r.high, `${typical}/${done}: ${r.low}-${r.high}`);
          for (const phase of ['plan', 'ecriture', 'relecture', 'captures']) {
            const p = remaining({ done, typical, spread, samples, phase, sincePhase: done / 2 });
            assert.ok(p.high <= 2 * p.low && p.low >= 1, `${phase} ${typical}/${done}: ${p.low}-${p.high}`);
          }
        }
      }
    }
  }
  const c = { body: '<!-- factory-agent -->\n<!-- factory-estimate size=medium min=10 max=50 -->', created_at: at(0) };
  assert.equal(parseEstimate([c]).max, 20);
});

// Criterion 4.
test('under 10 min, one figure', () => {
  let seen = 0;
  for (const typical of [2, 5, 12, 25, 45]) {
    for (let done = 0; done <= 60; done += 1) {
      const r = remaining({ done, typical, spread: 1 / 3 });
      if (r.overrun || r.next >= 10) continue;
      seen++;
      assert.equal(r.low, r.high, `${typical}/${done}`);
      assert.equal(r.next, r.low);
    }
  }
  assert.ok(seen > 10);
});

// Criterion 1.
test('the remaining time goes down as work goes on', () => {
  const nexts = [0, 5, 10, 15].map((done) => remaining({ done, typical: 25, spread: 1 / 3 }).next);
  for (let i = 1; i < nexts.length; i++) assert.ok(nexts[i] < nexts[i - 1], nexts.join(' '));
  // The same on a card, from the clock alone.
  const evs = [ev(3, 'labeled', 'factory:building', 0), ev(3, 'labeled', 'factory:running', 0)];
  const cards = [0, 5, 10, 15].map((m) => estimate(buildCard(3), evs, NONE, T0 + m * 60_000).next);
  for (let i = 1; i < cards.length; i++) assert.ok(cards[i] < cards[i - 1], cards.join(' '));
});

// Criterion 2.
test('after an overrun, a real figure of at least 5 min', () => {
  const a = remaining({ done: 40, typical: 25, spread: 1 / 3 });
  assert.deepEqual([a.overrun, a.next, a.low, a.high], [true, 10, 10, 10]);
  assert.equal(remaining({ done: 300, typical: 25, spread: 1 / 3 }).next, 75);
  const b = remaining({ done: 45, typical: 30, spread: 1 / 3, samples: [50, 60, 70] });
  assert.deepEqual([b.overrun, b.next], [true, 15]);
  assert.ok(remaining({ done: 34, typical: 30, spread: 1 / 3, samples: [50, 60, 70] }).next >= 5);
  const late = remaining({ done: 34, typical: 25, spread: 1 / 3 });
  assert.equal(late.overrun, true);
  assert.ok(late.next >= 5);
  assert.ok(remaining({ done: 69, typical: 30, spread: 1 / 3, samples: [50, 60, 70] }).next >= 5);
});

// Criterion 5.
test('relecture brings the estimate down clearly', () => {
  const review = remaining({ done: 10, typical: 25, spread: 1 / 3, phase: 'relecture', sincePhase: 0 });
  const writing = remaining({ done: 10, typical: 25, spread: 1 / 3, phase: 'ecriture', sincePhase: 5 });
  assert.ok(review.next < writing.next - 3, `${review.next} vs ${writing.next}`);
  // An unknown phase changes nothing.
  assert.deepEqual(remaining({ done: 10, typical: 25, spread: 1 / 3, phase: 'zzz' }), remaining({ done: 10, typical: 25, spread: 1 / 3 }));
});

// Review of #770: once the time spent reaches the typical one, the card says it takes longer, instead of staying on
// « environ 1 min » until the top of the range; and it never goes back up to an ordinary range.
test('a build past its typical time does not sit on one minute left', () => {
  const states = [];
  for (let m = 0; m <= 60; m++) {
    const evs = [ev(5, 'labeled', 'factory:building', -m), ev(5, 'labeled', 'factory:running', -m)];
    states.push(estimate(buildCard(5), evs, NONE, T0, { size: 'large', min: 20, max: 40, at: T0 - m * 60_000 }));
  }
  assert.ok(states.filter((e) => !e.overrun && e.next <= 1).length <= 2, states.map((e) => `${e.overrun ? '+' : ''}${e.next}`).join(' '));
  const first = states.findIndex((e) => e.overrun);
  assert.ok(first > 0 && states.slice(first).every((e) => e.overrun && e.next >= 5));
});

test('in relecture, the time left never jumps back up when the phase runs long', () => {
  const seen = [];
  for (let s = 0; s <= 30; s++) seen.push(remaining({ done: 10 + s, typical: 25, spread: 1 / 3, phase: 'relecture', sincePhase: s }));
  const text = seen.map((r) => `${r.overrun ? '+' : ''}${r.next}`).join(' ');
  const first = seen.findIndex((r) => r.overrun);
  assert.ok(first > 0, text);
  for (let i = 1; i < first; i++) assert.ok(seen[i].next <= seen[i - 1].next, text);
  assert.ok(seen.slice(first).every((r) => r.overrun && r.next >= 5), text);
});

test('groupOf sets general reviews, hunts, UI polish and stack sheets apart', () => {
  assert.equal(groupOf(['factory:feature']), 'request');
  assert.equal(groupOf(['factory:bug', 'factory:building']), 'request');
  assert.equal(groupOf([]), 'request');
  assert.equal(groupOf(['factory:audit']), 'audit');
  assert.equal(groupOf(['factory:hunt']), 'hunt');
  assert.equal(groupOf(['factory:ui-polish']), 'ui-polish');
  assert.equal(groupOf(['factory:stack']), 'stack');
});

// Criterion 8.
test('a review is only compared with reviews', () => {
  const evs = [...stay(1, 'factory:building', 0, 10), ...stay(2, 'factory:building', 0, 10),
    ...stay(3, 'factory:building', 0, 90), ...stay(4, 'factory:building', 0, 90)];
  const h = history(evs, T0 + 500 * 60_000, { sizes: { 1: 'large', 2: 'large' }, groups: { 3: 'audit', 4: 'audit' } });
  assert.equal(typicalOf(h, 'audit', 'building').minutes, 90);
  assert.equal(typicalOf(h, 'request', 'building', 'large').minutes, 10);
  assert.equal(typicalOf(h, 'request', 'building').minutes, 10); // unknown size: every size of its own group
  // An audit with no history of its own and an agent range of 60 to 120: its own range, not the build defaults.
  const audit = { number: 9, labels: ['factory:audit', 'factory:building', 'factory:running'], column: 'building' };
  const e = estimate(audit, [ev(9, 'labeled', 'factory:building', 0), ev(9, 'labeled', 'factory:running', 0)], NONE, T0, { size: 'large', min: 60, max: 120, at: T0 });
  assert.equal(e.next, 90);
  // Without any range, never the features' history: the default without a size.
  const own = estimate(audit, [ev(9, 'labeled', 'factory:building', 0), ev(9, 'labeled', 'factory:running', 0)], h, T0);
  assert.equal(own.next, 90);
  assert.equal(typicalOf(new Map(), 'hunt', 'building').minutes, DEFAULT_MINUTES.building);
  const hunt = estimate({ ...audit, labels: ['factory:hunt', 'factory:building', 'factory:running'] },
    [ev(9, 'labeled', 'factory:building', 0), ev(9, 'labeled', 'factory:running', 0)], h, T0);
  assert.equal(hunt.next, DEFAULT_MINUTES.building);
});

// Review of #770: the size an own-kind agent posts (a general review says « large ») must not hide its past work,
// which the board records without a size.
test('a review that posted its size is still compared with past reviews', () => {
  const evs = [...stay(1, 'factory:building', 0, 30), ...stay(2, 'factory:building', 100, 30)];
  const h = history(evs, T0 + 500 * 60_000, { groups: { 1: 'audit', 2: 'audit' } });
  const t = typicalOf(h, 'audit', 'building', 'large');
  assert.equal(t.minutes, 30);
  assert.equal(t.samples.length, 2);
  const audit = { number: 9, labels: ['factory:audit', 'factory:building', 'factory:running'], column: 'building' };
  const now = T0 + 601 * 60_000;
  const e = estimate(audit, [ev(9, 'labeled', 'factory:building', 600), ev(9, 'labeled', 'factory:running', 600)], h, now,
    { size: 'large', min: 60, max: 120, at: now - 30_000 });
  assert.ok(e.nextHigh < 45, `${e.nextLow}-${e.nextHigh}`);
  // Past reviews feed the figure after an overrun too: they lasted 30 min, so at 45 min it is the 5-min floor.
  const late = T0 + 645 * 60_000;
  const o = estimate(audit, [ev(9, 'labeled', 'factory:building', 600), ev(9, 'labeled', 'factory:running', 600)], h, late,
    { size: 'large', min: 60, max: 120, at: T0 + 600 * 60_000 });
  assert.equal(o.overrun, true);
});

test('history keeps the 50 newest stays', () => {
  assert.equal(HISTORY, 50);
  const evs = [];
  for (let i = 0; i < 10; i++) evs.push(...stay(100 + i, 'factory:building', i * 200, 100));
  for (let i = 0; i < 50; i++) evs.push(...stay(200 + i, 'factory:building', 5000 + i * 30, 20));
  const h = history(evs, T0 + 10_000 * 60_000, {});
  assert.equal(typicalOf(h, 'request', 'building').minutes, 20);
  assert.equal(typicalOf(h, 'request', 'building').samples.length, 50);
});

test('history counts only the first run of a build, and every step of a feature', () => {
  const evs = [];
  for (const [n, len] of [[1, 30], [2, 50]]) {
    evs.push(ev(n, 'labeled', 'factory:building', 0), ev(n, 'labeled', 'factory:running', 0), ev(n, 'unlabeled', 'factory:running', len),
      ev(n, 'labeled', 'factory:running', 100), ev(n, 'unlabeled', 'factory:running', 110), ev(n, 'unlabeled', 'factory:building', 200));
    evs.push(...stay(n, 'factory:grilling', 300, n * 4));
  }
  const h = history(evs, T0 + 600 * 60_000, {});
  assert.equal(typicalOf(h, 'request', 'building').minutes, 40); // the later run is a PR fix
  assert.equal(typicalOf(h, 'request', 'grilling').minutes, 6);
  assert.equal(typicalOf(h, 'request', 'spec').minutes, DEFAULT_MINUTES.spec); // no sample: the default
  assert.equal(typicalOf(h, 'request', 'building', 'large').minutes, BUILD_DEFAULTS.large); // no size recorded for them
});

test('typicalOf: a single sample is not enough; the spread follows the samples, within bounds', () => {
  const one = history(stay(1, 'factory:building', 0, 12), T0 + 100 * 60_000, { sizes: { 1: 'small' } });
  assert.equal(typicalOf(one, 'request', 'building', 'small').minutes, BUILD_DEFAULTS.small);
  assert.equal(typicalOf(one, 'request', 'building', 'small').spread, 1 / 3);
  const tight = new Map([['request:checks:', [10, 10, 10, 10, 10]]]);
  assert.equal(typicalOf(tight, 'request', 'checks').spread, 0.15);
  const wide = new Map([['request:checks:', [1, 5, 10, 40, 90]]]);
  assert.equal(typicalOf(wide, 'request', 'checks').spread, 1 / 3);
  const mid = new Map([['request:checks:', [6, 8, 10, 12, 14, 16]]]);
  const s = typicalOf(mid, 'request', 'checks').spread;
  assert.ok(s > 0.15 && s < 1 / 3, String(s));
});

test('finishedCount counts closed requests, not changes', () => {
  const closed = (number, pr) => ({ issue: { number, ...(pr ? { pull_request: {} } : {}) }, event: 'closed', created_at: at(0) });
  assert.equal(finishedCount([closed(1), closed(1), closed(2), closed(3, true), ev(4, 'labeled', 'factory:building', 0)]), 2);
  assert.equal(finishedCount([]), 0);
});

// Criterion 7.
test('a « spec » card waiting for the owner, large, no history: about 60 min after it', () => {
  const e = estimate({ number: 4, labels: ['factory:feature', 'factory:spec'], column: 'spec' }, [ev(4, 'labeled', 'factory:spec', 0)], NONE, T0 + 5 * 60_000, { size: 'large', min: 40, max: 80, at: T0 });
  assert.equal(e.status, 'yours');
  const ahead = BUILD_DEFAULTS.large + DEFAULT_MINUTES.visual + DEFAULT_MINUTES.checks + DEFAULT_MINUTES.acceptance;
  assert.ok(e.total >= ahead - 2 && e.total <= ahead + 4, String(e.total));
});

test('an item waiting for the owner never guesses the owner time', () => {
  const evs = [ev(4, 'labeled', 'factory:visual-review', 0)];
  const e = estimate({ number: 4, labels: ['factory:visual-review'], column: 'visual', pull_request: {} }, evs, NONE, T0 + 5 * 60_000);
  assert.deepEqual([e.status, e.next, e.endAt, e.total], ['yours', null, null, DEFAULT_MINUTES.checks + DEFAULT_MINUTES.acceptance]);
  assert.match(etaText(e), /^Attend votre réponse depuis 5 min · ensuite ~7 min/);
});

test('the phase counts only on a running build, from its current run', () => {
  const evs = [ev(9, 'labeled', 'factory:building', 0), ev(9, 'labeled', 'factory:running', 0), ev(9, 'unlabeled', 'factory:running', 5), ev(9, 'labeled', 'factory:running', 20)];
  const now = T0 + 30 * 60_000;
  const plain = estimate(buildCard(9), evs, NONE, now);
  const fresh = estimate(buildCard(9), evs, NONE, now, null, { phase: { phase: 'relecture', at: T0 + 25 * 60_000 } });
  assert.equal(fresh.phase, 'relecture');
  assert.ok(fresh.next < plain.next, `${fresh.next} vs ${plain.next}`);
  // A note left by the previous run: not shown, not used.
  const stale = estimate(buildCard(9), evs, NONE, now, null, { phase: { phase: 'relecture', at: T0 + 3 * 60_000 } });
  assert.equal(stale.phase, null);
  assert.equal(stale.next, plain.next);
  // A card that is not running, or not in building, shows none.
  assert.equal(estimate({ number: 9, labels: ['factory:building'], column: 'building' }, evs, NONE, now, null, { phase: { phase: 'plan', at: T0 + 25 * 60_000 } }).phase ?? null, null);
  const checks = estimate({ number: 9, labels: ['factory:checks', 'factory:running'], column: 'checks', pull_request: {} }, [ev(9, 'labeled', 'factory:checks', 0), ev(9, 'labeled', 'factory:running', 0)], NONE, now, null, { phase: { phase: 'plan', at: T0 + 25 * 60_000 } });
  assert.equal(checks.phase ?? null, null);
  assert.equal(plain.phase, null);
});

test('a running build estimates its remaining time and the whole remaining flow', () => {
  const evs = [ev(3, 'labeled', 'factory:building', 0), ev(3, 'labeled', 'factory:running', 0)];
  const e = estimate(buildCard(3), evs, NONE, T0 + 5 * 60_000);
  assert.equal(e.status, 'working');
  assert.equal(e.since, 5);
  assert.equal(e.next, DEFAULT_MINUTES.building - 5);
  assert.ok(e.nextLow < e.next && e.nextHigh > e.next && e.nextHigh <= 2 * e.nextLow);
  const ahead = DEFAULT_MINUTES.visual + DEFAULT_MINUTES.checks + DEFAULT_MINUTES.acceptance;
  assert.equal(e.total, e.next + ahead);
  assert.equal(e.endAt, T0 + (5 + e.total) * 60_000);
});

test('bugs skip grilling and spec, queued items only say they wait for a slot, overruns are admitted', () => {
  const bug = estimate(buildCard(5, ['factory:bug', 'factory:building', 'factory:running']),
    [ev(5, 'labeled', 'factory:building', 0), ev(5, 'labeled', 'factory:running', 0)], NONE, T0 + 90 * 60_000);
  assert.equal(bug.overrun, true);
  assert.ok(bug.next >= 5 && bug.nextLow === bug.next && bug.nextHigh === bug.next);
  assert.equal(estimate({ number: 6, labels: ['factory:queued'], column: 'queued' }, [], NONE, T0).status, 'queued');
});

// Issue #708: a repeated-error hunt card skips grilling and spec, like a bug.
test('a repeated-error hunt card skips grilling and spec in its estimate', () => {
  // Seen from the questions column, a feature still has the spec ahead; a card that skips both does not.
  const at = (labels) => estimate({ number: 7, labels: [...labels, 'factory:running'], column: 'grilling' },
    [ev(7, 'labeled', 'factory:grilling', 0), ev(7, 'labeled', 'factory:running', 0)], NONE, T0 + 1 * 60_000);
  assert.notDeepEqual(at(['factory:feature']), at(['factory:bug']));
  assert.equal(at(['factory:hunt']).total, at(['factory:bug']).total);
});

test('etaText and humanMinutes read naturally', () => {
  assert.equal(humanMinutes(45), '45 min');
  assert.equal(humanMinutes(65), '1 h 05');
  assert.equal(humanMinutes(120), '2 h');
  const text = etaText({ status: 'working', since: 3, nextLow: 10, nextHigh: 16, next: 13, total: 50, endAt: T0 });
  assert.equal(text, "entre 10 et 16 min avant l'étape suivante (hors vos réponses)");
  const over = etaText({ status: 'working', overrun: true, next: 15, nextLow: 15, nextHigh: 15 });
  assert.match(over, /^Plus long que prévu · encore environ 15 min/);
  assert.doesNotMatch(over, /nouvelle estimation/);
});

const c = (body, min) => ({ body: body.includes('factory-estimate') ? '<!-- factory-agent -->\n' + body : body, created_at: at(min) });
const tag = (size, lo, hi) => `<!-- factory-agent -->\n<!-- factory-estimate size=${size} min=${lo} max=${hi} -->\nEstimation`;

test('parseEstimate keeps the latest valid estimate, ignores junk, fixes inverted or absurd ranges', () => {
  assert.equal(parseEstimate([c('hello', 0)]), null);
  assert.equal(parseEstimate([c('<!-- factory-estimate size=huge min=1 max=2 -->', 0)]), null);
  const latest = parseEstimate([c(tag('small', 10, 20), 0), c(tag('large', 60, 90), 30), c('merci', 40)]);
  assert.deepEqual([latest.size, latest.min, latest.max, latest.at], ['large', 60, 90, T0 + 30 * 60_000]);
  const swapped = parseEstimate([c(tag('large', 40, 20), 0)]);
  assert.deepEqual([swapped.min, swapped.max], [20, 40]);
  const wide = parseEstimate([c(tag('large', 5, 180), 0)]);
  assert.equal(wide.max, 10);
  assert.equal(parseEstimate([c(tag('small', 0, 0), 0)]).min, 1);
});

test('the agent range is the starting point, brought down by the measured history', () => {
  const evs = [ev(7, 'labeled', 'factory:building', 0), ev(7, 'labeled', 'factory:running', 0)];
  // No history: a feature's range is capped by the default of its size.
  const e = estimate(buildCard(7), evs, NONE, T0, { size: 'small', min: 20, max: 40, at: T0 });
  assert.equal(e.next, BUILD_DEFAULTS.small);
  const low = estimate(buildCard(7), evs, NONE, T0, { size: 'large', min: 10, max: 14, at: T0 });
  assert.equal(low.next, 12);
  // Builds of this size really take about 15 min; the agent announced 30 to 70.
  const h = history([...stay(1, 'factory:building', 0, 14), ...stay(2, 'factory:building', 0, 16)], T0, { sizes: { 1: 'small', 2: 'small' } });
  const capped = estimate(buildCard(7), evs, h, T0, { size: 'small', min: 30, max: 70, at: T0 });
  assert.ok(capped.next <= 16, String(capped.next));
});

test('an estimate older than the current build is ignored', () => {
  const evs = [ev(9, 'labeled', 'factory:building', 10), ev(9, 'labeled', 'factory:running', 10)];
  // Its size still picks the comparable builds, its range counts for nothing.
  const stale = estimate(buildCard(9), evs, NONE, T0 + 12 * 60_000, { size: 'large', min: 1, max: 2, at: T0 });
  const other = estimate(buildCard(9), evs, NONE, T0 + 12 * 60_000, { size: 'large', min: 200, max: 400, at: T0 });
  assert.deepEqual([stale.nextLow, stale.nextHigh], [other.nextLow, other.nextHigh]);
});

test('with no label history the elapsed time comes from the estimate date, never NaN', () => {
  const e = estimate(buildCard(11), [], NONE, T0 + 90 * 60_000, { size: 'small', min: 20, max: 40, at: T0 });
  assert.equal(e.overrun, true);
  assert.ok(Number.isFinite(e.next) && e.next >= 5);
  const none = estimate(buildCard(11), [], NONE, T0 + 90 * 60_000);
  assert.ok(Number.isFinite(none.next) && none.next >= 1 && none.overrun === false);
  // An estimate dated after now does not make the time negative.
  const ahead = estimate(buildCard(11), [], NONE, T0, { size: 'small', min: 20, max: 40, at: T0 + 60_000 });
  assert.ok(Number.isFinite(ahead.next) && ahead.next >= 1);
});

test('a build paused and resumed counts every run of its current stay', () => {
  const evs = [ev(9, 'labeled', 'factory:building', 0), ev(9, 'labeled', 'factory:running', 0), ev(9, 'unlabeled', 'factory:running', 10),
    ev(9, 'labeled', 'factory:running', 100)];
  const e = estimate(buildCard(9), evs, NONE, T0 + 105 * 60_000);
  assert.equal(e.next, DEFAULT_MINUTES.building - 15);
});

test('checks do not count the wait for the machine as work', () => {
  const evs = [ev(9, 'labeled', 'factory:checks', 0)];
  const item = { number: 9, labels: ['factory:checks'], column: 'checks', pull_request: {} };
  const waited = estimate(item, evs, NONE, T0 + 42 * 60_000, null, { turnAt: T0 + 40 * 60_000 });
  assert.equal(waited.overrun, false);
  assert.equal(waited.next, DEFAULT_MINUTES.checks - 2);
  assert.equal(estimate(item, evs, NONE, T0 + 42 * 60_000).overrun, true);
});

test('rangeText stays readable', () => {
  assert.equal(rangeText(20, 40), 'entre 20 et 40 min');
  assert.equal(rangeText(50, 80), 'entre 50 min et 1 h 20');
  assert.equal(rangeText(5, 5), 'environ 5 min');
});

test('rangeText says "moins de" when the low end is gone, so the ratio never looks absurd', () => {
  assert.equal(rangeText(0, 31), 'moins de 31 min');
  assert.equal(rangeText(1, 25), 'moins de 25 min');
});

test('parseEstimate only trusts the agent\'s own comments and caps absurd minutes', () => {
  assert.equal(parseEstimate([{ body: '<!-- factory-estimate size=small min=10 max=20 -->', created_at: at(0) }]), null); // not posted by the agent
  const big = parseEstimate([c(tag('large', 5000, 9000), 0)]);
  assert.ok(big.max <= 480 && big.min <= big.max);
});

// Real order of events: the relay adds « running » a few seconds before « building » (#209, 2026-11-06).
const sec = (number, event, label, s) => ({ issue: { number }, event, label: { name: label }, created_at: new Date(T0 + s * 1000).toISOString() });

test('a run started seconds before the building label still counts, so the card does not freeze at the start', () => {
  const evs = [sec(9, 'labeled', 'factory:running', 0), sec(9, 'labeled', 'factory:building', 3)];
  const item = { number: 9, labels: ['factory:audit', 'factory:building', 'factory:running'], column: 'building' };
  const early = estimate(item, evs, NONE, T0 + 2 * 60_000);
  const later = estimate(item, evs, NONE, T0 + 12 * 60_000);
  assert.ok(later.nextHigh < early.nextHigh, `${early.nextHigh} -> ${later.nextHigh}`);
  assert.equal(estimate(item, evs, NONE, T0 + 40 * 60_000).overrun, true);
});

test('the build history counts the run that started just before the building label', () => {
  const evs = [];
  for (const [n, len] of [[1, 20], [2, 30]]) {
    evs.push(sec(n, 'labeled', 'factory:running', 0), sec(n, 'labeled', 'factory:building', 3), sec(n, 'unlabeled', 'factory:running', len * 60),
      sec(n, 'labeled', 'factory:running', 100 * 60), sec(n, 'unlabeled', 'factory:running', 101 * 60), sec(n, 'unlabeled', 'factory:building', 200 * 60));
  }
  assert.equal(Math.round(typicalOf(history(evs, T0 + 300 * 60_000, { sizes: { 1: 'small', 2: 'small' } }), 'request', 'building', 'small').minutes), 25);
});

// Issue #381: the card names the request's size as soon as the agent has estimated it.
// Issue #788: two sizes; a card estimated before keeps a word.
test('kindText says grosse demande for large and for an old medium', () => {
  assert.equal(kindText('Bug', false, 12, 'large'), 'Bug · grosse demande #12');
  assert.equal(kindText('Fonctionnalité', false, 12, 'medium'), 'Fonctionnalité · grosse demande #12');
  assert.deepEqual(kindParts('Fonctionnalité', false, 12, 'medium'), ['Fonctionnalité · ', { size: 'grosse demande' }, ' #12']);
});

test('an old « medium » estimate is read as large', () => {
  assert.equal(parseEstimate([c(tag('medium', 20, 40), 0)]).size, 'large');
});

test('kindText names the size of a request, never of a PR', () => {
  assert.equal(kindText('Fonctionnalité', false, 12, 'small'), 'Fonctionnalité · petite demande #12');
  assert.equal(kindText('Fonctionnalité', false, 12, undefined), 'Fonctionnalité · demande #12');
  assert.equal(kindText('Fonctionnalité', false, 12, 'huge'), 'Fonctionnalité · demande #12');
  assert.equal(kindText('Fonctionnalité', true, 13, 'small'), 'Fonctionnalité · modification #13');
  assert.equal(kindText('Review générale', false, 14, 'large'), 'Review générale · demande #14');
});

test('kindParts sets the size apart so the card can show it as a tag', () => {
  assert.deepEqual(kindParts('Fonctionnalité', false, 12, 'small'), ['Fonctionnalité · ', { size: 'petite demande' }, ' #12']);
  assert.deepEqual(kindParts('Fonctionnalité', true, 13, 'small'), ['Fonctionnalité · modification #13']);
  assert.deepEqual(kindParts('Bug', false, 14, undefined), ['Bug · demande #14']);
});

test('a change card also names the request it delivers (issue #714)', () => {
  assert.equal(kindText('Bug', true, 625, undefined, 622), 'Bug · modification #625 · demande #622');
  assert.deepEqual(kindParts('Bug', true, 625, undefined, 622), ['Bug · modification #625 · demande #622']);
});

test('a change that delivers no request keeps its line as before', () => {
  assert.equal(kindText('Bug', true, 625, undefined, null), 'Bug · modification #625');
  assert.equal(kindText('Bug', true, 625, undefined), 'Bug · modification #625');
  assert.deepEqual(kindParts('Bug', true, 625, 'small', null), ['Bug · modification #625']);
});

test('a request card ignores the delivered request and keeps its size', () => {
  assert.equal(kindText('Bug', false, 12, 'small', 622), 'Bug · petite demande #12');
  assert.deepEqual(kindParts('Bug', false, 12, 'small', 622), ['Bug · ', { size: 'petite demande' }, ' #12']);
  assert.equal(kindText('Bug', false, 12, undefined, 622), 'Bug · demande #12');
});

test('humanMinutes never shows « 60 » minutes: it rounds before splitting hours', () => {
  assert.equal(humanMinutes(119.6), '2 h');
  assert.equal(humanMinutes(59.6), '1 h');
  assert.equal(humanMinutes(90.4), '1 h 30');
});

// Issue #722: « depuis … » counts from the moment the card entered its current situation.
const sinceOf = (column, labels, evs, nowMin, marks) => estimate({ number: 9, labels, column }, evs, NONE, T0 + nowMin * 60_000, null, marks).since;
const mark = (min) => T0 + min * 60_000;

test('since restarts at each resumption', () => {
  const evs = [ev(9, 'labeled', 'factory:building', 0), ev(9, 'labeled', 'factory:running', 0), ev(9, 'unlabeled', 'factory:running', 20),
    ev(9, 'labeled', 'factory:blocked', 20), ev(9, 'unlabeled', 'factory:blocked', 158), ev(9, 'labeled', 'factory:running', 159)];
  const e = estimate({ number: 9, labels: ['factory:feature', 'factory:building', 'factory:running'], column: 'building' }, evs, NONE, T0 + 209 * 60_000);
  assert.equal(e.since, 50);
});

test('since of an agent that resumed after an answer', () => {
  const evs = [ev(9, 'labeled', 'factory:grilling', 0), ev(9, 'labeled', 'factory:running', 0), ev(9, 'unlabeled', 'factory:running', 5), ev(9, 'labeled', 'factory:running', 297)];
  assert.equal(sinceOf('grilling', ['factory:grilling', 'factory:running'], evs, 300), 3);
});

test("since of a card waiting for the owner counts from the agent's last message", () => {
  const evs = [ev(9, 'labeled', 'factory:grilling', 0), ev(9, 'labeled', 'factory:running', 0), ev(9, 'unlabeled', 'factory:running', 5),
    ev(9, 'labeled', 'factory:running', 280), ev(9, 'unlabeled', 'factory:running', 289)];
  assert.equal(sinceOf('grilling', ['factory:grilling'], evs, 300, { handedBackAt: mark(290) }), 10);
  assert.equal(sinceOf('grilling', ['factory:grilling'], evs, 300), 11);
});

test("a column entry later than the agent's last message wins", () => {
  const evs = [ev(9, 'labeled', 'factory:acceptance', 100)];
  const e = estimate({ number: 9, labels: ['factory:acceptance'], column: 'acceptance', pull_request: {} }, evs, NONE, T0 + 105 * 60_000, null, { handedBackAt: mark(40) });
  assert.equal(e.since, 5);
});

test("since out of the queue counts from the agent's start", () => {
  const evs = [ev(9, 'labeled', 'factory:queued', 0), ev(9, 'unlabeled', 'factory:queued', 120), ev(9, 'labeled', 'factory:building', 120), ev(9, 'labeled', 'factory:running', 121)];
  assert.equal(sinceOf('building', ['factory:building', 'factory:running'], evs, 123), 2);
  assert.equal(sinceOf('queued', ['factory:queued'], [ev(9, 'labeled', 'factory:queued', 0)], 60), 60);
});

test('checks count from their start', () => {
  const evs = [ev(9, 'labeled', 'factory:running', 45), ev(9, 'labeled', 'factory:checks', 50), ev(9, 'unlabeled', 'factory:running', 52)];
  assert.equal(estimate({ number: 9, labels: ['factory:checks'], column: 'checks', pull_request: {} }, evs, NONE, T0 + 60 * 60_000).since, 10);
});

test('a card waiting for another request counts from its wait', () => {
  const evs = [ev(9, 'labeled', 'factory:building', 0), ev(9, 'labeled', 'factory:running', 0), ev(9, 'unlabeled', 'factory:running', 20), ev(9, 'labeled', 'factory:blocked', 20)];
  assert.equal(sinceOf('blocked', ['factory:building', 'factory:blocked'], evs, 158), 138);
});

test('a paused card counts from its pause', () => {
  const evs = [ev(9, 'labeled', 'factory:building', 0), ev(9, 'labeled', 'factory:running', 0), ev(9, 'unlabeled', 'factory:running', 29)];
  assert.equal(sinceOf('building', ['factory:building'], evs, 45, { pausedAt: mark(30) }), 15);
});

test('not started yet', () => {
  assert.equal(sinceOf('building', ['factory:building'], [ev(9, 'labeled', 'factory:building', 10)], 14), 4);
});

test('running without a known run falls back to the stay', () => {
  assert.equal(sinceOf('building', ['factory:building', 'factory:running'], [ev(9, 'labeled', 'factory:building', 0)], 15), 15);
  assert.equal(sinceOf('building', ['factory:building', 'factory:running'], [], 15), null);
  assert.equal(situationStart({ number: 9, labels: ['factory:building'], column: 'building' }, [], T0), null);
});

test('a quiet agent', () => {
  // Issue #674: the board strips « running » from a quiet agent while its run is still open.
  const evs = [ev(9, 'labeled', 'factory:grilling', 0), ev(9, 'labeled', 'factory:running', 0)];
  assert.equal(sinceOf('grilling', ['factory:grilling'], evs, 400, { handedBackAt: mark(30) }), 370);
});

test('marks in the future or not finite are ignored', () => {
  const evs = [ev(9, 'labeled', 'factory:grilling', 0), ev(9, 'labeled', 'factory:running', 0), ev(9, 'unlabeled', 'factory:running', 5)];
  assert.equal(sinceOf('grilling', ['factory:grilling'], evs, 60, { handedBackAt: mark(120), pausedAt: NaN }), sinceOf('grilling', ['factory:grilling'], evs, 60));
  assert.equal(sinceOf('grilling', ['factory:grilling'], evs, 60, { handedBackAt: mark(120), pausedAt: NaN }), 55);
});

test('a release card keeps counting from its column stay, even while running', () => {
  // Spec #722: « Mise en production » is out of scope.
  const evs = [ev(9, 'labeled', 'factory:production', 0), ev(9, 'labeled', 'factory:running', 30)];
  assert.equal(sinceOf('release', ['factory:production', 'factory:running'], evs, 40), 40);
});

test('a lock freed after the agent handed back does not restart « depuis »', () => {
  // The agent asks its question at 10 but leaves « running » on; the relay frees the lock at 60.
  const evs = [ev(9, 'labeled', 'factory:grilling', 0), ev(9, 'labeled', 'factory:running', 0), ev(9, 'unlabeled', 'factory:running', 60)];
  assert.equal(sinceOf('grilling', ['factory:grilling'], evs, 65, { handedBackAt: mark(10) }), 55);
  // A run that ended without a newer agent message still counts.
  const later = [...evs, ev(9, 'labeled', 'factory:running', 70), ev(9, 'unlabeled', 'factory:running', 80)];
  assert.equal(sinceOf('grilling', ['factory:grilling'], later, 90, { handedBackAt: mark(10) }), 10);
});

test('the time of a card in checks restarts when its pass starts', () => {
  // Issue #740: the wait for the machine is not part of the checks; the pass starts at the end of the turn step.
  const evs = [ev(9, 'labeled', 'factory:checks', 0)];
  assert.equal(sinceOf('checks', ['factory:checks'], evs, 50, { turnAt: mark(47) }), 3);
  assert.equal(sinceOf('checks', ['factory:checks'], evs, 50), 50);
  assert.equal(sinceOf('checks', ['factory:checks'], evs, 50, { turnAt: mark(60) }), 50); // ahead: ignored
  assert.equal(sinceOf('checks', ['factory:checks'], evs, 50, { turnAt: NaN }), 50);
  const again = [ev(9, 'labeled', 'factory:checks', 0), ev(9, 'unlabeled', 'factory:checks', 10), ev(9, 'labeled', 'factory:checks', 40)];
  assert.equal(sinceOf('checks', ['factory:checks'], again, 50, { turnAt: mark(5) }), 10); // older than the stay: ignored
});

// Spec #770: the agent's range is the starting point when the history of its size is longer; the board then keeps it.
test('an agent range shorter than the history is the starting point, and the time still goes down', () => {
  const evs = [];
  for (const [n, len] of [[1, 50], [2, 60], [3, 70], [4, 65]]) evs.push(...stay(n, 'factory:building', 0, len));
  const h = history(evs, T0 + 100 * 60_000, { sizes: { 1: 'large', 2: 'large', 3: 'large', 4: 'large' } });
  const card = [ev(7, 'labeled', 'factory:building', 200), ev(7, 'labeled', 'factory:running', 200)];
  const plan = { size: 'large', min: 20, max: 40, at: T0 + 200 * 60_000 };
  const at = (m) => estimate(buildCard(7), card, h, T0 + (200 + m) * 60_000, plan);
  assert.ok(at(0).next >= 25 && at(0).next <= 35, String(at(0).next));
  assert.ok(at(10).next < at(0).next && at(20).next < at(10).next, `${at(0).next} ${at(10).next} ${at(20).next}`);
  // Without the agent's range, the history of its size.
  const none = estimate(buildCard(7), card, h, T0 + 200 * 60_000, { ...plan, at: T0 });
  assert.ok(none.next >= 55, String(none.next));
});
