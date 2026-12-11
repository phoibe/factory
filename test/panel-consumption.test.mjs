// Issue #628: the « Consommation » page sums the runs' token use per task type, model, effort and kind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TASK_TYPES, EFFORT_NAMES, taskType, aggregate, costBetween, engineLabel, fmtDollars, fmtTokens, fmtShare, fmtAverage } from '../panel/consumption.mjs';
import { MODEL_ROLES } from '../scripts/lib/models.mjs';

// Fake prices: 1 $ per million tokens of any kind; Fable 10 $; claude-opus-5-6 has no price.
const cost = (t, model) => {
  if (model === 'claude-opus-5-6') return null;
  const n = t.input + t.cw5 + t.cw1 + t.cacheRead + t.output;
  return (model.startsWith('claude-fable-') ? 10 : 1) * n / 1e6;
};
const all = { from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-12-01T00:00:00Z'), size: 'all', cost };
const task = (type, model, effort = 'high', kind = 'other') => ({ type, kind, model, effort });
// One use line with all its tokens as output.
const use = (hour, i, model, output) => [hour, i, model, 0, 0, 0, 0, output];

// Issue #788: two task types, the two model roles, in the order of the settings; the agent that pilots is « Exécuter ».
test('two task types, Réfléchir then Exécuter, each kind with a French name', () => {
  assert.deepEqual(TASK_TYPES.map((t) => t.id), ['think', 'execute']);
  assert.deepEqual(TASK_TYPES.map((t) => t.name), ['Réfléchir', 'Exécuter']);
  for (const role of MODEL_ROLES) assert.equal(TASK_TYPES.find((t) => t.id === role.id).name, role.name);
  assert.deepEqual(TASK_TYPES[0].kinds.map((k) => k.id), ['plan', 'final-review', 'review-round', 'scope-check', 'security', 'audit', 'questions', 'other']);
  assert.deepEqual(TASK_TYPES[1].kinds.map((k) => k.id), ['questions', 'build', 'fixes', 'design-critique', 'audit', 'research', 'screenshots', 'other']);
  for (const t of TASK_TYPES) for (const k of t.kinds) assert.ok(k.name, `${t.id}/${k.id}`);
  // Design critique of #788: the owner reads the kinds in plain French, without the factory's English or slang.
  for (const t of TASK_TYPES) for (const k of t.kinds) assert.doesNotMatch(k.name, /\b(review|chasse|UI|spec)\b|avant ce changement/i, `${t.id}/${k.id}`);
  assert.deepEqual(EFFORT_NAMES, { low: 'faible', medium: 'moyen', high: 'élevé', xhigh: 'très élevé' });
});

test('taskType maps the old types and kinds onto the two roles', () => {
  for (const type of ['plan', 'review', 'audit', 'think']) assert.equal(taskType({ type, kind: 'other' }).type, 'think', type);
  for (const type of ['code', 'simple', 'pilot', 'execute']) assert.equal(taskType({ type, kind: 'other' }).type, 'execute', type);
  assert.deepEqual(taskType({ type: 'review', kind: 'short-check' }), { type: 'think', kind: 'review-round' });
  assert.deepEqual(taskType({ type: 'audit', kind: 'parts' }), { type: 'think', kind: 'audit' });
  assert.deepEqual(taskType({ type: 'audit', kind: 'history' }), { type: 'think', kind: 'audit' });
  assert.deepEqual(taskType({ type: 'plan', kind: 'bug' }), { type: 'think', kind: 'questions' });
  assert.deepEqual(taskType({ type: 'plan', kind: 'framing' }), { type: 'think', kind: 'questions' });
  assert.deepEqual(taskType({ type: 'code', kind: 'task-review' }), { type: 'execute', kind: 'build' });
  for (const kind of ['review-fix', 'owner-fix', 'checks-fix']) assert.deepEqual(taskType({ type: 'code', kind }), { type: 'execute', kind: 'fixes' }, kind);
  assert.deepEqual(taskType({ type: 'pilot', kind: 'questions' }), { type: 'execute', kind: 'questions' });
  assert.deepEqual(taskType({ type: 'simple', kind: 'research' }), { type: 'execute', kind: 'research' });
  assert.deepEqual(taskType({ type: 'review', kind: 'nope' }), { type: 'think', kind: 'other' }, 'an unknown kind is « autres »');
  assert.deepEqual(taskType({ type: 'execute', kind: 'final-review' }), { type: 'execute', kind: 'other' }, 'a kind of the other role is « autres »');
});

test('old records land under Réfléchir and Exécuter', () => {
  const at = '2026-11-10T12:00:00Z', hour = '2026-11-10T10';
  const types = [['plan', 'plan'], ['review', 'final-review'], ['audit', 'parts'], ['code', 'build'], ['simple', 'research'], ['pilot', 'build']];
  const runs = types.map(([type, kind]) => ({ at, size: 'medium', economy: true,
    tasks: [task(type, 'claude-opus-5-5', 'high', kind)], use: [use(hour, 0, 'claude-opus-5-5', 1e6)] }));
  const { rows, total } = aggregate(runs, all);
  assert.equal(total.tokens, 6e6, 'no record is dropped');
  assert.deepEqual(rows.map((r) => [r.type, r.tasks]), [['think', 3], ['execute', 3]]);
  assert.deepEqual(rows[0].kinds.map((k) => k.kind), ['plan', 'final-review', 'audit']);
  assert.deepEqual(rows[1].kinds.map((k) => [k.kind, k.tasks]), [['build', 2], ['research', 1]]);
});

test('Réfléchir on Fable and on Opus give two rows, most expensive first, with their kinds', () => {
  const runs = [
    { at: '2026-11-10T12:00:00Z', size: 'small', tasks: [task('think', 'claude-fable-5-2', 'high', 'final-review'), task('think', 'claude-fable-5-2', 'high', 'review-round')],
      use: [use('2026-11-10T10', 0, 'claude-fable-5-2', 1e6), use('2026-11-10T10', 1, 'claude-fable-5-2', 2e6)] },
    { at: '2026-11-12T12:00:00Z', size: 'small', tasks: [task('think', 'claude-opus-5-5-20261101', 'high', 'final-review')],
      use: [use('2026-11-12T10', 0, 'claude-opus-5-5-20261101', 3e6)] },
  ];
  const { rows, total } = aggregate(runs, all);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => [r.family, r.version, r.showVersion, r.effort, r.tasks, r.tokens, r.dollars]),
    [['Fable', '5.2', false, 'high', 2, 3e6, 30], ['Opus', '5.5', false, 'high', 1, 3e6, 3]]);
  assert.deepEqual(rows[0].kinds, [
    { kind: 'final-review', name: 'relecture finale', tasks: 1, tokens: 1e6, dollars: 10 },
    { kind: 'review-round', name: TASK_TYPES[0].kinds.find((k) => k.id === 'review-round').name, tasks: 1, tokens: 2e6, dollars: 20 },
  ]);
  assert.equal(rows[0].fableDollars, 30);
  assert.equal(rows[1].fableDollars, 0);
  assert.deepEqual(total, { tasks: 3, tokens: 6e6, dollars: 33, fableDollars: 30 });
  assert.equal(engineLabel(rows[0]), 'Fable · élevé');
});

test('two versions of one family show their version', () => {
  const runs = [{ at: '2026-11-10T12:00:00Z', size: null, tasks: [task('code', 'claude-opus-5-5'), task('code', 'claude-opus-5-6'), task('code', 'claude-sonnet-5-5', null)],
    use: [use('2026-11-10T10', 0, 'claude-opus-5-5', 1e6), use('2026-11-10T10', 1, 'claude-opus-5-6', 1e6), use('2026-11-10T10', 2, 'claude-sonnet-5-5', 1e6)] }];
  const { rows } = aggregate(runs, all);
  assert.deepEqual(rows.map((r) => [r.family, r.showVersion]), [['Opus', true], ['Sonnet', false], ['Opus', true]]);
  assert.equal(engineLabel(rows[0]), 'Opus 5.5 · élevé');
  assert.equal(engineLabel(rows[1]), 'Sonnet');
});

test('the size filter: Petites, Grosses; a medium record counts as Grosses', () => {
  const runs = [
    { at: '2026-11-10T12:00:00Z', size: 'small', tasks: [task('code', 'claude-opus-5-5')], use: [use('2026-11-10T10', 0, 'claude-opus-5-5', 1e6)] },
    { at: '2026-11-10T12:00:00Z', size: null, tasks: [task('code', 'claude-opus-5-5')], use: [use('2026-11-10T10', 0, 'claude-opus-5-5', 2e6)] },
    { at: '2026-11-10T12:00:00Z', size: 'large', tasks: [task('code', 'claude-opus-5-5')], use: [use('2026-11-10T10', 0, 'claude-opus-5-5', 4e6)] },
    { at: '2026-11-10T12:00:00Z', size: 'medium', tasks: [task('code', 'claude-opus-5-5')], use: [use('2026-11-10T10', 0, 'claude-opus-5-5', 8e6)] },
  ];
  assert.equal(aggregate(runs, { ...all, size: 'small' }).total.tokens, 1e6);
  assert.equal(aggregate(runs, { ...all, size: 'large' }).total.tokens, 12e6);
  assert.equal(aggregate(runs, { ...all, size: 'all' }).total.tokens, 15e6);
  assert.equal(aggregate(runs, { ...all, size: 'all' }).total.tasks, 4);
  assert.equal(aggregate(runs, { ...all, size: 'medium' }).total.tokens, 0, 'no medium size any more');
});

test('an hour bucket half inside the period counts half; a task with no tokens in the period does not count', () => {
  const runs = [{ at: '2026-11-10T12:00:00Z', size: null, tasks: [task('code', 'claude-opus-5-5'), task('plan', 'claude-opus-5-5')],
    use: [use('2026-11-10T10', 0, 'claude-opus-5-5', 1e6), use('2026-11-09T08', 1, 'claude-opus-5-5', 1e6)] }];
  const { rows, total } = aggregate(runs, { ...all, from: new Date('2026-11-10T10:30:00Z') });
  assert.deepEqual(rows.map((r) => [r.type, r.tasks, r.tokens, r.dollars]), [['execute', 1, 5e5, 0.5]]);
  assert.equal(total.tasks, 1);
  assert.equal(costBetween(runs, new Date('2026-11-10T10:30:00Z'), new Date('2026-11-10T10:45:00Z'), { cost }), 0.25);
});

test('an unpriced model keeps its tokens and has no dollars; costBetween ignores it', () => {
  const runs = [{ at: '2026-11-10T12:00:00Z', size: null, tasks: [task('code', 'claude-opus-5-6'), task('review', 'claude-fable-5-2')],
    use: [use('2026-11-10T10', 0, 'claude-opus-5-6', 1e6), use('2026-11-10T10', 1, 'claude-fable-5-2', 1e6)] }];
  const { rows, total } = aggregate(runs, all);
  assert.deepEqual(rows.map((r) => [r.type, r.tokens, r.dollars]), [['think', 1e6, 10], ['execute', 1e6, null]]);
  assert.equal(rows[1].kinds[0].dollars, null);
  assert.equal(total.dollars, null);
  assert.equal(total.fableDollars, 10);
  assert.equal(costBetween(runs, all.from, all.to, { cost }), 10);
});

test('fableDollars only counts claude-fable-* tokens, even inside a task of another model', () => {
  const runs = [{ at: '2026-11-10T12:00:00Z', size: null, tasks: [task('pilot', 'claude-opus-5-5', 'medium', 'build')],
    use: [use('2026-11-10T10', 0, 'claude-opus-5-5', 3e6), use('2026-11-10T10', 0, 'claude-fable-5-2', 1e5)] }];
  const { rows } = aggregate(runs, all);
  assert.equal(rows[0].dollars, 4);
  assert.equal(rows[0].fableDollars, 1);
  assert.equal(costBetween(runs, all.from, all.to, { cost, fableOnly: true }), 1);
  assert.equal(costBetween(runs, all.from, all.to, { cost }), 4);
});

test('no runs: no rows and a zero total', () => {
  assert.deepEqual(aggregate([], all), { rows: [], total: { tasks: 0, tokens: 0, dollars: 0, fableDollars: 0 } });
});

test('dollars: whole from 10, cents below unless they round to ,00, unknown price', () => {
  assert.equal(fmtDollars(58.4), '58 $');
  assert.equal(fmtDollars(1234.2), '1 234 $');
  assert.equal(fmtDollars(4.1), '4,10 $');
  assert.equal(fmtDollars(0.6), '0,60 $');
  assert.equal(fmtDollars(0.04), '0,04 $');
  assert.equal(fmtDollars(6), '6 $');
  assert.equal(fmtDollars(5.999), '6 $');
  assert.equal(fmtDollars(9.996), '10 $');
  assert.equal(fmtDollars(0), '0 $');
  assert.equal(fmtDollars(null), 'tarif inconnu');
});

test('tokens: millions above a million, all digits below', () => {
  assert.equal(fmtTokens(41.3e6), '41 M de tokens');
  assert.equal(fmtTokens(1.23e6), '1,2 M de tokens');
  assert.equal(fmtTokens(2e6), '2 M de tokens');
  assert.equal(fmtTokens(850000), '850 000 tokens');
  assert.equal(fmtTokens(1), '1 token');
});

test('shares: always « ≈ » except zero', () => {
  assert.equal(fmtShare(0), '0 %');
  assert.equal(fmtShare(0.04), '< 0,1 %');
  assert.equal(fmtShare(0.62), '≈ 0,6 %');
  assert.equal(fmtShare(1.6), '≈ 1,6 %');
  assert.equal(fmtShare(9), '≈ 9 %');
  assert.equal(fmtShare(12.6), '≈ 13 %');
});

test('average: too few measures under 5 tasks', () => {
  assert.equal(fmtAverage(10, 4), 'trop peu de mesures');
  assert.equal(fmtAverage(57.4, 14), '4,10 $');
  assert.equal(fmtAverage(null, 14), 'tarif inconnu');
});

test('every kind id the runs record (agent/scripts/usage.mjs) lands on a named kind of the page', async () => {
  const { KINDS } = await import('../agent/scripts/usage.mjs');
  for (const [type, ids] of Object.entries(KINDS)) {
    for (const id of ids) {
      const t = taskType({ type, kind: id });
      const named = TASK_TYPES.find((x) => x.id === t.type)?.kinds || [];
      assert.ok(named.some((k) => k.id === t.kind && k.name), `${type}/${id}`);
      if (id !== 'other') assert.notEqual(t.kind, 'other', `${type}/${id} keeps a kind of its own`);
    }
  }
});

test('no economy filter: a run with economy on or off counts the same', () => {
  const at = '2026-11-10T12:00:00Z', hour = '2026-11-10T12';
  const runs = [
    { at, size: 'small', economy: true, tasks: [task('review', 'claude-opus-5-5', 'medium')], use: [use(hour, 0, 'claude-opus-5-5', 1e6)] },
    { at, size: 'small', economy: false, tasks: [task('review', 'claude-opus-5-5')], use: [use(hour, 0, 'claude-opus-5-5', 2e6)] },
    { at, size: 'large', tasks: [task('review', 'claude-opus-5-5')], use: [use(hour, 0, 'claude-opus-5-5', 4e6)] },
  ];
  for (const economy of ['on', 'off', 'all']) assert.equal(aggregate(runs, { ...all, economy }).total.tokens, 7e6, economy);
});

test('a very high effort reads « très élevé »', () => {
  assert.equal(engineLabel({ family: 'Opus', effort: 'xhigh' }), 'Opus · très élevé');
});
