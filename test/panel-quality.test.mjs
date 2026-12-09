// Issue #711: the « Qualité » block of the « Consommation » page, week by week: review rounds per delivered request
// (end notes), bugs opened, « Pièges connus » rules whose error came back (hunt PR marker).
process.env.TZ = 'Europe/Paris';
import test from 'node:test';
import assert from 'node:assert/strict';
import { QUALITY_WEEKS, ENOUGH_WEEKS, weekStarts, noteRounds, deliveries, returnedRules, bugsOpened, qualityRows, fmtRounds } from '../panel/quality.mjs';

const now = new Date(2026, 11, 9, 12); // a Wednesday; the current week starts Monday 7 Dec
const day = (d, h = 12) => new Date(2026, 11, d, h);
const daysAgo = (n) => { const d = new Date(now); d.setDate(d.getDate() - n); return d; };

function checkWeeks(starts) {
  assert.equal(starts.length, QUALITY_WEEKS);
  for (const s of starts) { assert.equal(s.getDay(), 1); assert.equal(s.getHours(), 0); assert.equal(s.getMinutes(), 0); }
  assert.equal(new Set(starts.map((s) => s.getTime())).size, QUALITY_WEEKS);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] < starts[i - 1], 'newest first');
}

test('the window is the 8 Mondays 00:00 ending with the current week, newest first', () => {
  assert.equal(QUALITY_WEEKS, 8);
  assert.equal(ENOUGH_WEEKS, 4);
  const starts = weekStarts(now);
  checkWeeks(starts);
  assert.equal(starts[0].getTime(), new Date(2026, 11, 7).getTime());
  assert.equal(starts[7].getTime(), new Date(2026, 9, 19).getTime());
});

test('a window crossing a clock change still starts each week on Monday 00:00', () => {
  const starts = weekStarts(new Date(2026, 10, 4, 12));
  checkWeeks(starts);
  assert.equal(starts[0].getTime(), new Date(2026, 10, 2).getTime());
  assert.ok(starts.some((s) => s.getTime() === new Date(2026, 9, 19).getTime()));
  assert.ok(starts.some((s) => s.getTime() === new Date(2026, 9, 26).getTime()));
});

test('the rounds of an end note; anything that is not an end note gives null', () => {
  assert.equal(noteRounds('# Note de fin de demande #708\n\n- Relecture : 3 tours. Corrigé à sa demande : x'), 3);
  assert.equal(noteRounds('# Note de fin de demande #708\n\n- Relecture : 1 tour.'), 1);
  assert.equal(noteRounds('# Note de fin de demande #9\n\n- Rien à signaler.'), 1);
  assert.equal(noteRounds('# Autre chose\n- Relecture : 4 tours'), null);
  assert.equal(noteRounds(''), null);
  assert.equal(noteRounds(null), null);
});

const pr = (ref, merged, extra = {}) => ({ merged_at: merged && merged.toISOString(), head: { ref, repo: { full_name: 'o/r' } }, ...extra });

test('a delivered request is a merged claude/issue-<n> PR of the repository, once per issue at its first merge', () => {
  const out = deliveries([
    pr('claude/issue-12-export', day(3)),
    pr('claude/issue-12-fix', day(8)),
    pr('claude/issue-13-x', null),
    { ...pr('claude/issue-14-x', day(3)), head: { ref: 'claude/issue-14-x', repo: { full_name: 'x/r' } } },
    { ...pr('claude/issue-15-x', day(3)), head: { ref: 'claude/issue-15-x', repo: null } },
    ...['hunt', 'review', 'ui', 'stack', 'foundation', 'adoption', 'revision'].map((s) => pr(`claude/issue-5-${s}`, day(3))),
    pr('claude/docs-7', day(3)),
    pr('feature/x', day(3)),
    pr('claude/issue-6-ui-bouton', day(4)),
  ], 'o/r');
  assert.deepEqual(out.map((d) => d.issue).sort((a, b) => a - b), [6, 12]);
  assert.equal(out.find((d) => d.issue === 12).at.getTime(), day(3).getTime());
});

test('the rules that came back are read from the marker of the merged PRs', () => {
  const body = (n) => `Résumé\n<!-- factory-rules-returned n=${n} -->`;
  assert.deepEqual(returnedRules([{ merged_at: day(3).toISOString(), body: body(2) }]), [{ at: day(3), count: 2 }]);
  assert.deepEqual(returnedRules([{ merged_at: day(3).toISOString(), body: body(0) }]).map((r) => r.count), [0]);
  assert.deepEqual(returnedRules([
    { merged_at: day(3).toISOString(), body: 'rien' },
    { merged_at: day(3).toISOString(), body: null },
    { merged_at: null, body: body(4) },
  ]), []);
});

test('a PR read twice (the list moved between two page reads) counts its returned rules once', () => {
  const hunt = { number: 20, merged_at: day(3).toISOString(), body: 'Résumé\n<!-- factory-rules-returned n=2 -->' };
  assert.deepEqual(returnedRules([hunt, { ...hunt }]).map((r) => r.count), [2]);
  const other = { ...hunt, number: 21 };
  assert.equal(returnedRules([hunt, other]).length, 2);
});

test('a bug counts when a project member opened it and it was not set aside', () => {
  const bug = (extra = {}) => ({ created_at: day(3).toISOString(), author_association: 'OWNER', labels: [{ name: 'factory:bug' }], body: 'x', ...extra });
  assert.equal(bugsOpened([bug()]).length, 1);
  assert.equal(bugsOpened([bug({ labels: ['factory:bug'], author_association: 'MEMBER' })]).length, 1);
  assert.equal(bugsOpened([bug({ author_association: 'COLLABORATOR' })])[0].getTime(), day(3).getTime());
  assert.equal(bugsOpened([bug({ author_association: 'NONE' }), bug({ author_association: 'CONTRIBUTOR' })]).length, 0);
  assert.equal(bugsOpened([bug({ pull_request: { url: 'x' } })]).length, 0);
  for (const label of ['factory:duplicate', 'factory:obsolete', 'factory:already-done']) {
    assert.equal(bugsOpened([bug({ labels: [{ name: 'factory:bug' }, { name: label }] })]).length, 0, label);
  }
  assert.equal(bugsOpened([bug({ body: '<!-- factory-agent -->\nidée' })]).length, 0);
  assert.equal(bugsOpened([bug({ body: '<!-- factory-agent -->\nidée', labels: [{ name: 'factory:bug' }, { name: 'factory:kept' }] })]).length, 1);
});

const project = (p = {}) => ({ deliveries: [], bugs: [], rules: [], ...p });
const del = (at, rounds, issue = 1) => ({ issue, at, rounds });

test('one project: the weekly figures, empty weeks stay empty', () => {
  const { rows, delivered, enough } = qualityRows([project({
    deliveries: [del(day(8), 1), del(day(9, 9), 2), del(day(7, 1), null), del(daysAgo(14), null), del(daysAgo(70), 5), del(new Date(2026, 11, 15), 5)],
    bugs: [daysAgo(21), daysAgo(80), new Date(2026, 11, 16)],
    rules: [{ at: daysAgo(28), count: 0 }, { at: daysAgo(90), count: 3 }],
  })], now);
  assert.equal(rows.length, QUALITY_WEEKS);
  assert.equal(rows[0].start.getTime(), new Date(2026, 11, 7).getTime());
  assert.equal(rows[0].rounds, 1.5);
  assert.equal(rows[0].bugs, 0);
  assert.deepEqual([rows[1].rounds, rows[1].bugs, rows[1].rules], [null, null, null]);
  assert.equal(rows[2].rounds, null);
  assert.equal(rows[2].bugs, 0);
  assert.equal(rows[3].bugs, 1);
  assert.equal(rows[4].rules, 0);
  assert.equal(rows[0].rules, null);
  assert.ok(rows.every((r) => r.rounds !== 5));
  assert.equal(delivered, true);
  assert.equal(enough, false);
});

test('nothing delivered: delivered is false and every row is empty; a delivery without a note still counts as delivered', () => {
  const none = qualityRows([], now);
  assert.equal(none.delivered, false);
  assert.ok(none.rows.every((r) => r.rounds === null && r.bugs === null && r.rules === null));
  assert.equal(qualityRows([project({ deliveries: [del(day(8), null)] })], now).delivered, true);
});

test('enough weeks once 4 weeks have a rounds value', () => {
  const weeks = (n) => project({ deliveries: Array.from({ length: n }, (_, i) => del(daysAgo(7 * i), 1, i)) });
  assert.equal(qualityRows([weeks(3)], now).enough, false);
  assert.equal(qualityRows([weeks(4)], now).enough, true);
});

test('all projects: the mean is over every noted delivery, bugs and rules add up', () => {
  const { rows } = qualityRows([
    project({ deliveries: [del(day(8), 1)], bugs: [day(8)], rules: [{ at: day(8), count: 1 }] }),
    project({ deliveries: [del(day(8), 2), del(day(8), 3)], bugs: [day(8), day(9, 8)], rules: [{ at: day(8), count: 2 }] }),
  ], now);
  assert.equal(rows[0].rounds, 2);
  assert.equal(rows[0].bugs, 3);
  assert.equal(rows[0].rules, 3);
});

test('the average is printed with one decimal and a comma', () => {
  assert.equal(fmtRounds(1.5), '1,5');
  assert.equal(fmtRounds(2), '2');
  assert.equal(fmtRounds(4 / 3), '1,3');
});

test('the summary over 8 weeks: mean rounds over every noted delivery, bugs and rules added up', () => {
  const { total } = qualityRows([
    project({ deliveries: [del(day(8), 1), del(daysAgo(14), 4), del(daysAgo(14), null), del(daysAgo(70), 9)], bugs: [day(8), daysAgo(21)], rules: [{ at: daysAgo(28), count: 2 }] }),
    project({ deliveries: [del(daysAgo(7), 1)], rules: [{ at: day(8), count: 1 }, { at: daysAgo(90), count: 5 }] }),
  ], now);
  assert.equal(total.rounds, 2); // (1 + 4 + 1) / 3, not a mean of the weekly means
  assert.equal(total.bugs, 2);
  assert.equal(total.rules, 3);
});

test('the summary has no figure where nothing was measured', () => {
  const { total } = qualityRows([project({ deliveries: [del(day(8), null)] })], now);
  assert.deepEqual([total.rounds, total.bugs, total.rules], [null, 0, null]);
});

test('a week with no delivery, no bug and no hunt is idle', () => {
  const { rows } = qualityRows([project({ deliveries: [del(day(8), null)], bugs: [daysAgo(7)], rules: [{ at: daysAgo(14), count: 0 }] })], now);
  assert.deepEqual(rows.slice(0, 4).map((r) => r.idle), [false, false, false, true]);
});

// A project whose closed PRs could not all be read back to the window start (too many of them): the weeks that start
// before the oldest PR read are not known, so they are not shown at all (neither idle nor empty).
test('weeks before what was read are not shown, and the summary covers only the shown weeks', () => {
  const coveredFrom = daysAgo(17); // Sunday 22 Nov: the week of 16 Nov is partly read, the week of 23 Nov fully
  const { rows, total, delivered } = qualityRows([project({
    coveredFrom,
    deliveries: [del(day(8), 2), del(daysAgo(14), 4), del(daysAgo(18), 9), del(daysAgo(40), 9)],
    bugs: [daysAgo(30)],
  })], now);
  assert.deepEqual(rows.map((r) => r.start.getTime()), weekStarts(now).slice(0, 3).map((s) => s.getTime()));
  assert.ok(rows.every((r) => r.start >= coveredFrom));
  assert.equal(total.rounds, 3); // (2 + 4) / 2: nothing from the weeks not shown
  assert.equal(total.bugs, 0);
  assert.equal(delivered, true);
});

test('all projects: the weeks shown start at the latest point every project was read from', () => {
  const { rows } = qualityRows([
    project({ coveredFrom: daysAgo(30), deliveries: [del(day(8), 1)] }),
    project({ coveredFrom: daysAgo(5), deliveries: [del(daysAgo(7), 1)] }),
    project({ deliveries: [del(daysAgo(14), 1)] }),
  ], now);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].start.getTime(), weekStarts(now)[0].getTime());
});

test('a project read back to the window start shows the 8 weeks', () => {
  assert.equal(qualityRows([project({ coveredFrom: null, deliveries: [del(day(8), 1)] })], now).rows.length, QUALITY_WEEKS);
  assert.equal(qualityRows([project({ coveredFrom: weekStarts(now).at(-1), deliveries: [del(day(8), 1)] })], now).rows.length, QUALITY_WEEKS);
});
