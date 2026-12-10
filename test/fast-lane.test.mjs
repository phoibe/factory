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

const RULE4 = 'voie rapide : une demande avec un plan ne la prend jamais : lance `node .factory/scripts/journal-check.mjs lane exit files` et reprends le parcours habituel';
const PLAN_ALERT = 'Voie rapide : gardée alors que la demande a un plan (demande moyenne ou grande).';
test('the lock: a request with a plan never stays on the fast lane', () => {
  for (const name of ['writing-plans', 'subagent-driven-development']) {
    const plan = { t: '2026-12-01T10:00:10', kind: 'skill', name };
    const fixes = [
      { t: '2026-12-01T10:05', kind: 'agent', role: 'review', task: 'final-review', label: 'Relecture finale' },
      { t: '2026-12-01T10:10', kind: 'agent', role: 'code', task: 'review-fix', label: 'Correction' },
      shortCheck,
    ];
    const r = runs(build, plan, fast, ...proof, ...fixes);
    assert.deepEqual(hows(laneCheck(r, { small: true })), [RULE4]);
    assert.deepEqual(hows(laneCheck(r, { small: false })), [RULE4], 'one way out, not two');
    const { body, alerts } = summarize(r, { stages, small: true });
    assert.ok(alerts.includes(PLAN_ALERT));
    assert.doesNotMatch(body, /Voie rapide\*\* : oui/);
    assert.equal(laneLine(r), '**Voie rapide** : notée sur une demande avec un plan, à quitter');
    // Once left, the full review round is required after the short check.
    assert.deepEqual(hows(laneCheck(runs(build, plan, fast, ...proof, ...fixes, exit('files')), { small: true })), [RULE3]);
  }
  // A plan in a bug fix is not a build: nothing asked.
  assert.deepEqual(laneCheck(runs(bugfix, fast, { t: '2026-12-01T10:00:40', kind: 'skill', name: 'writing-plans' }), { small: true }), []);
});

test('leaving the fast lane in a later run still counts', () => {
  const later = { t: '2026-12-01T11:00', kind: 'run', stage: 'build' };
  const r = runs(build, fast, ...proof, later, exit('files', '2026-12-01T11:01'));
  assert.deepEqual(laneOf(r).exit, { reason: 'files', t: '2026-12-01T11:01' });
  assert.deepEqual(laneCheck(r, { small: false }), []);
});

test('the consumption page knows the short check', () => {
  assert.ok(KINDS.review.includes('short-check'));
  assert.equal(kindOf({ role: 'review', label: '[kind:short-check] Contrôle court', stage: 'bugfix' }), 'short-check');
  const review = TASK_TYPES.find((t) => t.id === 'review');
  assert.deepEqual(review.kinds.find((k) => k.id === 'short-check'), { id: 'short-check', name: 'contrôle court (voie rapide)' });
});

// Task 2: the `lane` command of journal-check.mjs, and the lock.
import { laneUpdate, report } from '../agent/scripts/journal-check.mjs';

const F1 = '.factory/journal/s1.jsonl';
const F2 = '.factory/journal/s2.jsonl';
const reader = (map) => (f) => map[f] ?? null;
const update = (text, args, extra = {}) => laneUpdate([F1, 'src/a.js', ...Object.keys(extra)], reader({ [F1]: text, ...extra }), args);

test('the pilot declares the fast lane with one command', () => {
  const res = update(j(build), ['lane', 'fast']);
  assert.equal(res.file, F1);
  assert.deepEqual(res.entry, { kind: 'lane', lane: 'fast' });
  assert.equal(res.done, 'Journal : voie rapide notée : committe `.factory/journal/`.');
  assert.deepEqual(update(j(build), ['lane', 'fast'], { [F2]: j(bugfix) }).file, F1, 'same start: the first one found');
  const newer = update(j(build), ['lane', 'fast'], { [F2]: j({ ...bugfix, t: '2026-12-01T11:00' }) });
  assert.equal(newer.file, F2);
});

test('leaving it needs a known reason', () => {
  const res = update(j(build, fast), ['lane', 'exit', 'cause']);
  assert.equal(res.file, F1);
  assert.deepEqual(res.entry, { kind: 'lane', lane: 'exit', reason: 'cause' });
  assert.equal(res.done, "Journal : sortie de la voie rapide notée (la cause du bug n'est pas celle de l'analyse) : committe `.factory/journal/`.");
  const unknown = 'Voie rapide : raison inconnue. Raisons : files, cause, sensitive, short-check.';
  assert.deepEqual(update(j(build, fast), ['lane', 'exit', 'bored']), { error: unknown });
  assert.deepEqual(update(j(build, fast), ['lane', 'exit']), { error: unknown });
});

test('the fast lane is only noted for a build or a bugfix that has a journal', () => {
  assert.deepEqual(laneUpdate(['src/a.js'], () => null, ['lane', 'fast']), { error: 'Voie rapide : aucun journal pour ce run, rien de noté.' });
  assert.deepEqual(update(j({ ...build, stage: 'audit' }), ['lane', 'fast']), { error: 'Voie rapide : seulement pour une construction ou une correction de bug.' });
});

test('the fast lane is noted once and never taken again once left', () => {
  assert.deepEqual(update(j(build, fast), ['lane', 'fast']), { done: 'Journal : voie rapide déjà notée.' });
  assert.deepEqual(update(j(build, fast, exit('files')), ['lane', 'fast']), { error: 'Voie rapide : déjà quittée, elle ne se reprend pas.' });
});

test('the fast lane is not noted once a plan is written', () => {
  const error = { error: 'Voie rapide : cette demande a un plan, elle ne prend pas la voie rapide.' };
  for (const name of ['writing-plans', 'subagent-driven-development']) {
    assert.deepEqual(update(j(build, { t: '2026-12-01T10:00:10', kind: 'skill', name }), ['lane', 'fast']), error);
  }
});

test('leaving a fast lane that is not there writes nothing', () => {
  const none = { error: "Voie rapide : cette demande n'y est pas, rien de noté." };
  assert.deepEqual(update(j(build), ['lane', 'exit', 'files']), none);
  assert.deepEqual(update(j(build, fast, exit('files')), ['lane', 'exit', 'sensitive']), none);
});

test('any other call is not a lane command', () => {
  assert.equal(update(j(build), []), null);
  assert.equal(update(j(build), ['--verbose']), null);
  const usage = { error: 'Usage : journal-check.mjs lane fast | lane exit <files|cause|sensitive|short-check>' };
  assert.deepEqual(update(j(build), ['lane']), usage);
  assert.deepEqual(update(j(build), ['lane', 'slow']), usage);
});

test('the journal check lists the fast-lane steps', () => {
  const journal = j(bugfix, fast, { t: '2026-12-01T10:01', kind: 'skill', name: 'systematic-debugging' },
    { t: '2026-12-01T10:02', kind: 'test', cmd: 'npm test', ok: false }, { t: '2026-12-01T10:03', kind: 'test', cmd: 'npm test', ok: true },
    { t: '2026-12-01T10:04', kind: 'skill', name: 'requesting-code-review' });
  const opts = { stage: 'bugfix', current: journal };
  const four = [F1, 'src/a.js', 'src/b.js', 'src/c.js', 'src/d.js'];
  assert.match(report(four, () => journal, stages, opts), /lane exit files/);
  assert.equal(report([...four.slice(0, 3), 'docs/notes/7.md'], () => journal, stages, opts), 'Journal : rien ne manque ✅');
});

// Task 3: the stage texts.
import { readFileSync, readdirSync } from 'node:fs';
const read = (f) => readFileSync(new URL(`../agent/${f}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const from = (text, start, end) => { const i = text.indexOf(start); assert.ok(i >= 0, start); const k = end ? text.indexOf(end, i + start.length) : -1; return text.slice(i, k < 0 ? undefined : k); };
const has = (text, parts) => { for (const p of parts) assert.ok(text.includes(p), p); };

test('AGENT.md: the short check is a kind of the review role, and the size paragraph names the fast lane', () => {
  const raw = readFileSync(new URL('../agent/AGENT.md', import.meta.url), 'utf8');
  const kinds = raw.split('\n').find((l) => l.trim().startsWith('| `review` |'));
  assert.ok(kinds.includes('`short-check` (contrôle court de la voie rapide)'));
  const role = raw.split('\n').find((l) => l.startsWith('| `review`'));
  assert.match(role, /relecture finale du code avant la PR, vérification de portée, revue de sécurité, synthèse d'une review générale et relecture de ses corrections/);
  assert.match(role, /contrôle court/);
  has(from(read('AGENT.md'), "**Taille d'une demande.**", '**Si le propriétaire'), ['voie rapide', 'stages/build.md']);
});

test('build.md: a small request takes the fast lane, declared before the code is written', () => {
  const build = read('stages/build.md');
  has(from(build, '- **petite** :', '- **moyenne**'), ['voie rapide', 'node .factory/scripts/journal-check.mjs lane fast', 'factory-build-note',
    'tels quels', 'jamais', 'sujet sensible', 'ordres de bourse']);
});

test('build.md: after the final review, one short check of the fixes, then out of the fast lane if it finds a proven problem', () => {
  const build = read('stages/build.md');
  has(from(build, '5. **Revue de code**', '5 bis.'), ['[role:review] [kind:short-check]', 'un seul contrôle court', 'lane exit short-check', 'en comptant celui déjà fait']);
});

test('build.md: the three other ways out', () => {
  const small = from(read('stages/build.md'), '- **petite** :', '- **moyenne**');
  has(small, ['lane exit files', 'size=medium', 'lane exit sensitive', '4 ter', '5 bis']);
});

// Issue #770: the board keeps the remaining time itself; the agent republishes an estimate only when the size changes.
test('build.md: only a size change republishes an estimate', () => {
  const small = from(read('stages/build.md'), '- **petite** :', '- **moyenne**');
  has(small, ['lane exit files', 'size=medium']);
  for (const f of readdirSync(new URL('../agent/stages/', import.meta.url)).filter((n) => n.endsWith('.md'))) {
    const text = read(`stages/${f}`);
    assert.doesNotMatch(text, /dépasses le haut de ta fourchette/, f);
    assert.ok(!text.includes('Quelle que soit la raison de la sortie'), f);
  }
  assert.doesNotMatch(from(read('stages/build.md'), 'lane exit short-check', 'Passe design'), /nouvelle estimation/);
  const step0 = from(read('stages/build.md'), '0. **Estimation de durée.**', '0 bis.');
  assert.ok(step0.includes('2 fois') && !step0.includes('2,5 fois'), step0);
});

test('bugfix.md: the analysis says whether the bug is simple, and a simple bug takes the fast lane', () => {
  const bug = read('stages/bugfix.md');
  has(from(bug, '1. **Analyse**', ' 2. Branche'), ['bug simple', 'cause claire', '3 fichiers de code au plus', 'lane fast']);
  has(from(bug, ' 2. Branche', '2 bis.'), ['tels quels', 'lane exit cause', 'lane exit files']);
  has(from(bug, '2 bis.', ' 3. Revue'), ['lane exit sensitive']);
  has(from(bug, ' 3. Revue', '3 bis.'), ['[kind:short-check]']);
});

test('code-review.md: the short check re-reads only the fixes, once, with the same proof rule', () => {
  const guide = read('stages/code-review.md');
  const tours = guide.indexOf('## Les tours');
  const section = guide.indexOf('## Voie rapide : le contrôle court');
  assert.ok(tours >= 0 && section > tours && section < guide.indexOf('## Dans la PR'));
  has(from(guide, '## Voie rapide : le contrôle court', '## Dans la PR'), ['ne relit que les corrections', 'une seule fois', 'prouvé',
    'models.review.effort', 'lane exit short-check', '{{maxLoops}}']);
});

test('spec.md: a small spec carries a hidden note for the implementer', () => {
  has(read('stages/spec.md'), ['<!-- factory-build-note', 'Fichiers :', 'Vérifications :', 'le propriétaire ne la voit pas']);
});
