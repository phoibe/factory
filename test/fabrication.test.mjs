import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJournal, summarize, routeLine, uiChanged, guardLine, FABRICATION_MARKER, FAMILIES, changelogExpected, changelogDone } from '../scripts/lib/fabrication.mjs';
import { MODEL_FAMILIES } from '../scripts/lib/models.mjs';

const j = (...entries) => entries.map((e) => JSON.stringify(e)).join('\n');
const stages = { plan: true, tdd: true, review: true, designPass: true };

test('a clean build run has no alert and proves TDD', () => {
  const runs = parseJournal([j(
    { t: '2026-11-03T10:00', kind: 'run', stage: 'build' },
    { t: '2026-11-03T10:01', kind: 'skill', name: 'superpowers:writing-plans' },
    { t: '2026-11-03T10:02', kind: 'skill', name: 'superpowers:test-driven-development' },
    { t: '2026-11-03T10:03', kind: 'test', cmd: 'npm test', ok: false },
    { t: '2026-11-03T10:04', kind: 'test', cmd: 'npm test', ok: true },
    { t: '2026-11-03T10:05', kind: 'skill', name: 'superpowers:requesting-code-review' },
  )]);
  const { body, alerts } = summarize(runs, { stages, ui: false });
  assert.deepEqual(alerts, []);
  assert.ok(body.startsWith(FABRICATION_MARKER));
  assert.match(body, /Preuve TDD\*\* : oui/);
  assert.match(body, /`superpowers:test-driven-development`/);
});

test('missing skills, missing TDD proof and missing design pass raise alerts', () => {
  const runs = parseJournal([j(
    { t: '1', kind: 'run', stage: 'build' },
    { t: '2', kind: 'skill', name: 'test-driven-development' },
    { t: '3', kind: 'test', cmd: 'npm test', ok: true },
  )]);
  const { alerts } = summarize(runs, { stages, ui: true });
  assert.equal(alerts.length, 4); // plan, TDD proof, review, design
  assert.ok(alerts.some((a) => a.includes('pas de preuve TDD')));
  assert.ok(alerts.some((a) => a.includes('`impeccable`')));
});

test('disabled stages are not expected', () => {
  const runs = parseJournal([j({ t: '1', kind: 'run', stage: 'build' })]);
  assert.deepEqual(summarize(runs, { stages: { plan: false, tdd: false, review: false, designPass: false } }).alerts, []);
});

test('no journal at all is a discreet note, not an alert (no red card)', () => {
  const { alerts, body } = summarize([], { stages });
  assert.equal(alerts.length, 0);
  assert.match(body, /Pas de journal de construction/);
});

test('uiChanged ignores tests', () => {
  assert.equal(uiChanged(['src/app/page.tsx']), true);
  assert.equal(uiChanged(['src/app/page.test.tsx', 'src/lib/streak.ts']), false);
});

test('a general review must show the design pass and the code review, whatever the toggles', async () => {
  const { expectations } = await import('../scripts/lib/fabrication.mjs');
  assert.deepEqual(expectations('audit', { designPass: false, review: false }, false).map((e) => e.skill), ['impeccable', 'requesting-code-review']);
});

test('a cache-busting ?v=N bump is not a visual change (no design pass expected)', () => {
  const bump = { filename: 'panel/index.html', patch: '@@ -1 +1 @@\n-  <script type="module" src="app.mjs?v=16"></script>\n+  <script type="module" src="app.mjs?v=17"></script>' };
  assert.equal(uiChanged([bump, { filename: 'panel/app.mjs', patch: '+x' }]), false);
  assert.equal(uiChanged([{ filename: 'panel/index.html', patch: '-<p>a</p>\n+<p>b</p>' }]), true);
  assert.equal(uiChanged(['panel/index.html']), true);
});

test('a small change (3 source files or fewer) needs no written plan; a bigger one does', async () => {
  const { expectations, smallChange } = await import('../scripts/lib/fabrication.mjs');
  assert.equal(smallChange(['src/a.js', 'src/b.js', 'test/a.test.js', 'docs/plans/x.md', '.factory/journal/s.jsonl', 'package-lock.json']), true);
  assert.equal(smallChange(['src/a.js', 'src/b.js', 'src/c.js', 'src/d.js']), false);
  const skills = (small) => expectations('build', {}, false, { small }).map((e) => e.skill);
  assert.ok(!skills(true).includes('writing-plans'));
  assert.ok(skills(false).includes('writing-plans'));
  assert.ok(skills(true).includes('test-driven-development'));
});

// Issue #381: the PR shows the route the request followed, from the journal (not declared by the agent).
const buildRun = (...skills) => parseJournal([j(
  { t: '2026-11-13T10:00', kind: 'run', stage: 'build' },
  ...skills.map((name, i) => ({ t: `2026-11-13T10:0${i + 1}`, kind: 'skill', name })),
)]);

test('the route says grosse demande when a plan was written', () => {
  for (const runs of [buildRun('superpowers:writing-plans', 'test-driven-development'), buildRun('writing-plans', 'superpowers:subagent-driven-development')]) {
    assert.equal(routeLine(runs, { small: true }), '**Parcours** : grosse demande, avec un plan écrit');
  }
});

test('a big build without a plan claims no plan', () => {
  assert.equal(routeLine(buildRun('test-driven-development'), { small: false }), '**Parcours** : sans plan écrit');
});

test('a small build shows the light route', () => {
  const runs = buildRun('test-driven-development');
  assert.equal(routeLine(runs, { small: true }), '**Parcours** : petite demande, sans plan');
  assert.match(summarize(runs, { stages, small: true }).body, /\*\*Parcours\*\* : petite demande/);
});

test('a PR without a build run has no route line', () => {
  const runs = parseJournal([j({ t: '2026-11-13T10:00', kind: 'run', stage: 'fix-checks' })]);
  assert.equal(routeLine(runs, { small: true }), null);
  assert.doesNotMatch(summarize(runs, { stages, small: true }).body, /Parcours/);
});

test('an « Amélioration UI » run must show the design pass, whatever the toggles (issue #462)', async () => {
  const { expectations } = await import('../scripts/lib/fabrication.mjs');
  assert.deepEqual(expectations('ui-polish', { designPass: false }, false).map((e) => e.skill), ['impeccable']);
});

test('a petite retouche needs no design pass; the latest declaration wins (issue #679)', async () => {
  const { designScope, missingSkills } = await import('../scripts/lib/fabrication.mjs');
  const base = [{ t: '1', kind: 'run', stage: 'bugfix' }, { t: '2', kind: 'skill', name: 'systematic-debugging' }, { t: '3', kind: 'skill', name: 'requesting-code-review' }];
  const retouche = parseJournal([j(...base, { t: '4', kind: 'design', scope: 'retouche' })]);
  assert.equal(designScope(retouche), 'retouche');
  assert.deepEqual(missingSkills(retouche, { stages, ui: true }), []);
  assert.ok(!summarize(retouche, { stages, ui: true }).missing.includes('impeccable'));
  // no declaration: demanded as today
  assert.deepEqual(missingSkills(parseJournal([j(...base)]), { stages, ui: true }).map((m) => m.skill), ['impeccable']);
  // the owner contests in a later run
  const later = parseJournal([j(...base, { t: '4', kind: 'design', scope: 'retouche' }), j({ t: '5', kind: 'run', stage: 'visual-fix' }, { t: '6', kind: 'design', scope: 'critique' })]);
  assert.equal(designScope(later), 'critique');
  assert.deepEqual(missingSkills(later, { stages, ui: true }).map((m) => m.skill), ['impeccable']);
  // an unknown scope is ignored
  assert.equal(designScope(parseJournal([j(...base, { t: '4', kind: 'design', scope: 'nimporte' })])), null);
});

test('general review and « Amélioration UI » keep their design pass even with a retouche entry (issue #679)', async () => {
  const { missingSkills } = await import('../scripts/lib/fabrication.mjs');
  for (const stage of ['audit', 'ui-polish']) {
    const runs = parseJournal([j({ t: '1', kind: 'run', stage }, { t: '2', kind: 'design', scope: 'retouche' })]);
    assert.ok(missingSkills(runs, { stages, ui: true }).some((m) => m.skill === 'impeccable'), stage);
  }
});

test('a hunt run is named in the summary and has a journal (issue #708)', () => {
  const runs = parseJournal([j({ t: '2026-12-09T10:00', kind: 'run', stage: 'hunt' })]);
  const { body, alerts } = summarize(runs, { stages, ui: false });
  assert.match(body, /\*\*Chasse aux erreurs répétées\*\*/);
  assert.doesNotMatch(body, /Pas de journal de construction/);
  assert.deepEqual(alerts, []);
});

// Issue #731: the merge guard's refusals, read from the journal.
const guardRun = (...files) => [
  { t: '2026-12-09T10:00', kind: 'run', stage: 'build' },
  ...files.map((f, i) => ({ t: `2026-12-09T10:0${i + 1}`, kind: 'merge-guard', checks: ['files'], files: f })),
];

test('a merge guard that gave way after its refusals raises an alert naming the files', () => {
  const runs = parseJournal([j(...guardRun(['a.js'], ['b.js'], ['a.js', 'b.js']))]);
  const { alerts, body } = summarize(runs, { stages });
  const alert = alerts.find((a) => a.includes('a.js') && a.includes('b.js'));
  assert.ok(alert);
  assert.ok(body.indexOf(alert) > body.indexOf('Alertes'));
});

test('a single merge guard refusal is shown, without an alert', () => {
  const runs = parseJournal([j(...guardRun(['shared.js']))]);
  const { alerts, body } = summarize(runs, { stages });
  assert.ok(!alerts.some((a) => a.includes('shared.js')));
  const line = guardLine(runs);
  assert.ok(line.includes('shared.js'));
  assert.ok(body.includes(line));
});

test('without merge guard entries nothing about it is shown', () => {
  const plain = parseJournal([j(guardRun()[0])]);
  const other = parseJournal([j(guardRun()[0], { t: '2026-12-09T10:05', kind: 'unrelated' })]);
  assert.equal(guardLine(plain), null);
  assert.equal(summarize(plain, { stages }).body, summarize(other, { stages }).body);
});

test('FAMILIES equals the display names of MODEL_FAMILIES', () => {
  assert.deepEqual([...FAMILIES].sort(), MODEL_FAMILIES.map((f) => f.name).sort());
});

test('summarize alerts a missing changelog entry and missing captures, and says nothing when unknown (null)', () => {
  const runs = parseJournal([j({ t: '1', kind: 'run', stage: 'build' }, { t: '2', kind: 'skill', name: 'requesting-code-review' })]);
  const quiet = { stages: { plan: false, tdd: false, review: true, designPass: false }, ui: true };
  const missing = summarize(runs, { ...quiet, changelog: false, captures: false });
  assert.ok(missing.alerts.some((a) => /journal des changements/i.test(a)));
  assert.ok(missing.alerts.some((a) => /captures/i.test(a)));
  const done = summarize(runs, { ...quiet, changelog: true, captures: true });
  assert.deepEqual(done.alerts, []);
  const unknown = summarize(runs, { ...quiet, changelog: null, captures: null });
  assert.deepEqual(unknown.alerts, []);
  assert.doesNotMatch(unknown.body, /journal des changements|captures/i);
});

test('a changelog entry is expected only where the project keeps a CHANGELOG, and counts in either place', () => {
  assert.equal(changelogExpected(() => null), false);
  assert.equal(changelogExpected((f) => (f === 'CHANGELOG.md' ? '# x' : null)), true);
  assert.equal(changelogExpected((f) => (f === 'docs/CHANGELOG.md' ? '# x' : null)), true);
  for (const f of ['CHANGELOG.md', 'docs/CHANGELOG.md', 'changelog.d/12.md', 'docs/changelog.d/12.md']) assert.equal(changelogDone(['src/a.js', f]), true, f);
  assert.equal(changelogDone(['src/a.js', 'docs/changelog.d/README.txt', 'other/changelog.d/1.md']), false);
});
