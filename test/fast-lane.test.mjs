// Issue #680: the fast lane (« voie rapide ») of small requests and simple bugs, and its short check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJournal, summarize, laneOf, laneLine, laneCheck, LANE_EXITS } from '../scripts/lib/fabrication.mjs';
import { agentEntry } from '../agent/scripts/journal.mjs';
import { KINDS, kindOf } from '../agent/scripts/usage.mjs';
import { TASK_TYPES } from '../panel/consumption.mjs';

const j = (...entries) => entries.map((e) => JSON.stringify(e)).join('\n');
const stages = { plan: true, tdd: true, review: true, designPass: true };
const build = { t: '2026-12-01T10:00', kind: 'run', stage: 'build' };
const bugfix = { t: '2026-12-01T10:00', kind: 'run', stage: 'bugfix' };
const proof = [
  { t: '2026-12-01T10:01', kind: 'skill', name: 'test-driven-development' },
  { t: '2026-12-01T10:02', kind: 'test', cmd: 'npm test', ok: false },
  { t: '2026-12-01T10:03', kind: 'test', cmd: 'npm test', ok: true },
  { t: '2026-12-01T10:04', kind: 'skill', name: 'requesting-code-review' },
];
const fast = { t: '2026-12-01T10:00:30', kind: 'lane', lane: 'fast' };
const exit = (reason, t = '2026-12-01T10:30') => ({ t, kind: 'lane', lane: 'exit', reason });
const shortCheck = { t: '2026-12-01T10:20', kind: 'agent', role: 'review', task: 'short-check', label: 'Contrôle court' };
const round = { t: '2026-12-01T10:40', kind: 'agent', role: 'review', task: 'review-round', label: 'Tour 2' };
const runs = (...entries) => parseJournal([j(...entries)]);

const RULE1 = 'voie rapide : la modification touche plus de 3 fichiers de code : lance `node .factory/scripts/journal-check.mjs lane exit files` et reprends le parcours habituel';
const RULE2 = 'voie rapide : un sujet sensible ou les ordres de bourse ne la prennent jamais : lance `node .factory/scripts/journal-check.mjs lane exit sensitive` et reprends le parcours habituel';
const RULE3 = 'relecture après correction : un contrôle court ne suffit que sur la voie rapide : fais relire tout le changement par un sous-agent neuf (`[role:review] [kind:review-round] Tour <n>`)';
const hows = (list) => list.map((m) => m.how);

test('the journal keeps the kind of each sub-agent', () => {
  const agent = (description) => agentEntry({ tool_name: 'Agent', tool_input: { description } });
  const e = agent('[role:review] [kind:short-check] Contrôle court');
  assert.equal(e.task, 'short-check');
  assert.equal(e.label, 'Contrôle court');
  assert.equal(agent('[role:review] [kind:Review-Round] Tour 2').task, 'review-round');
  assert.equal('task' in agent('[role:code] Tâche 2'), false);
  assert.equal('task' in agent('Relecture [kind:x]'), false);
});

test('a small request on the fast lane says so in the PR journal', () => {
  const r = runs(build, fast, ...proof);
  assert.equal(laneLine(r), '**Voie rapide** : oui (petite demande), une relecture finale complète');
  const { body, alerts } = summarize(r, { stages, small: true });
  assert.match(body, /\*\*Voie rapide\*\* : oui \(petite demande\)/);
  assert.match(body, /\*\*Parcours\*\* : petite demande/);
  assert.ok(body.indexOf('**Parcours**') < body.indexOf('**Voie rapide**'));
  assert.deepEqual(alerts, []);
});

test('a simple bug too, and the short check is named once it ran', () => {
  assert.equal(laneLine(runs(bugfix, fast, shortCheck)), '**Voie rapide** : oui (bug simple), une relecture finale complète puis un contrôle court des corrections');
  assert.equal(laneOf(runs(bugfix, fast)).kind, 'bug');
  assert.equal(laneOf(runs(build, fast)).kind, 'small');
});

test('leaving the fast lane is written with its reason', () => {
  for (const [reason, text] of Object.entries(LANE_EXITS)) {
    const r = runs(build, fast, exit(reason));
    assert.deepEqual(laneOf(r).exit, { reason, t: '2026-12-01T10:30' });
    assert.equal(laneLine(r), `**Voie rapide** : quittée (${text}), parcours habituel repris`);
    // Once left, never re-entered.
    assert.equal(laneLine(runs(build, fast, exit(reason), { t: '2026-12-01T10:50', kind: 'lane', lane: 'fast' })), laneLine(r));
  }
  assert.equal(laneOf(runs(build, fast, exit('bored'))).exit, null);
  assert.equal(laneOf(runs(build, exit('files', '2026-12-01T10:00:10'), fast)).exit, null);
});

test('without a declaration the journal says nothing about the fast lane', () => {
  const old = [
    runs(build, { t: '2026-12-01T10:00:10', kind: 'skill', name: 'writing-plans' }, ...proof),
    runs(bugfix, { t: '2026-12-01T10:00:10', kind: 'skill', name: 'systematic-debugging' }, ...proof),
    runs(build, { t: '2026-12-01T10:05', kind: 'agent', role: 'review', model: null, effort: null, label: 'Relecture' }, ...proof),
    runs({ t: '2026-12-01T10:00', kind: 'run', stage: 'audit' }, fast),
  ];
  for (const r of old) {
    assert.equal(laneOf(r), null);
    assert.equal(laneLine(r), null);
    assert.doesNotMatch(summarize(r, { stages }).body, /Voie rapide/);
    assert.deepEqual(laneCheck(r, { small: false }), []);
  }
});

test('the lock: more than 3 code files leaves the fast lane', () => {
  assert.deepEqual(hows(laneCheck(runs(build, fast), { small: false })), [RULE1]);
  assert.deepEqual(laneCheck(runs(build, fast), { small: true }), []);
  assert.deepEqual(laneCheck(runs(build, fast, exit('files')), { small: false }), []);
  const { alerts } = summarize(runs(build, fast, ...proof), { stages, small: false });
  assert.ok(alerts.includes('Voie rapide : la modification touche plus de 3 fichiers de code, sans que la voie rapide ait été quittée.'));
});

test('the lock: a sensitive subject never stays on the fast lane', () => {
  const sensitive = [
    { t: '2026-12-01T10:10', kind: 'agent', role: 'review', task: 'scope-check', label: 'Vérification' },
    { t: '2026-12-01T10:10', kind: 'agent', role: 'review', task: 'security', label: 'Sécurité' },
    { t: '2026-12-01T10:10', kind: 'skill', name: 'security-review' },
  ];
  for (const e of sensitive) {
    assert.deepEqual(hows(laneCheck(runs(build, fast, e), { small: true })), [RULE2]);
    assert.deepEqual(laneCheck(runs(build, fast, e, exit('sensitive')), { small: true }), []);
  }
  const { alerts } = summarize(runs(build, fast, ...proof, sensitive[2]), { stages, small: true });
  assert.ok(alerts.includes('Voie rapide : gardée alors que le changement touche à un sujet sensible.'));
});

test('the lock: a short check outside the fast lane does not replace a full review', () => {
  const plan = { t: '2026-12-01T10:00:10', kind: 'skill', name: 'writing-plans' };
  assert.deepEqual(hows(laneCheck(runs(build, plan, shortCheck), { small: false })), [RULE3]);
  assert.deepEqual(hows(laneCheck(runs(build, fast, shortCheck, exit('short-check')), { small: true })), [RULE3]);
  assert.deepEqual(laneCheck(runs(build, fast, shortCheck, exit('short-check'), round), { small: true }), []);
  assert.deepEqual(laneCheck(runs(build, fast, shortCheck), { small: true }), []);
  const { alerts } = summarize(runs(build, plan, ...proof, shortCheck), { stages });
  assert.ok(alerts.includes("Relecture : les corrections n'ont eu qu'un contrôle court, hors voie rapide."));
});

test('the consumption page knows the short check', () => {
  assert.ok(KINDS.review.includes('short-check'));
  assert.equal(kindOf({ role: 'review', label: '[kind:short-check] Contrôle court', stage: 'bugfix' }), 'short-check');
  const review = TASK_TYPES.find((t) => t.id === 'review');
  assert.deepEqual(review.kinds.find((k) => k.id === 'short-check'), { id: 'short-check', name: 'contrôle court (voie rapide)' });
});
