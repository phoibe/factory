import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TURN_STEP, KEY_LABEL, ALIGN_MARKER, DECIDED_MARKER, ALIGN_PAYLOAD, ALIGN_TITLE,
  eligibleRun, jobVerdict, unqueuedSuites, suiteWarning, alignCard,
} from '../scripts/lib/machine-suites.mjs';
import { TURN_STEP as PANEL_TURN_STEP } from '../panel/turn.mjs';
import { KEY_LABEL as RUNNERS_KEY_LABEL } from '../scripts/lib/runners.mjs';
import { SHARED } from '../scripts/stamp-panel.mjs';

const opts = { defaultBranch: 'main', nonTest: [] };
let nextId = 1;
const run = (over = {}) => ({ id: nextId++, name: 'Tests', path: '.github/workflows/tests.yml', event: 'push', head_branch: 'main', ...over });
const onServer = (steps = []) => ({ labels: ['self-hosted'], runner_name: 'dev-1', steps });
const onGitHub = (steps = []) => ({ labels: ['ubuntu-latest'], runner_name: 'GitHub Actions 2', steps });
const turn = { name: TURN_STEP, conclusion: 'success' };
const jobsFrom = (map) => async (id) => map.get(id) ?? [];

test('une suite de main sans son tour est signalée, nommée par son workflow et sa branche', async () => {
  const r = run();
  const found = await unqueuedSuites([r], jobsFrom(new Map([[r.id, [onServer([{ name: 'Run tests', conclusion: 'success' }])]]])), opts);
  assert.deepEqual(found, [{ name: 'Tests', file: 'tests.yml', branch: 'main' }]);
  assert.equal(suiteWarning(found[0]), 'Les tests « Tests » de main de ce projet prennent le serveur sans attendre leur tour');
});

test('une suite qui a attendu son tour n\'est plus signalée', async () => {
  const newer = run();
  const older = run();
  const jobs = new Map([[newer.id, [onServer([turn, { name: 'Run tests', conclusion: 'success' }])]], [older.id, [onServer()]]]);
  assert.deepEqual(await unqueuedSuites([newer, older], jobsFrom(jobs), opts), []);
  assert.equal(jobVerdict(onServer([{ name: `${TURN_STEP} (PR #3)`, conclusion: 'success' }])), 'turn');
  assert.equal(jobVerdict(onServer([{ name: TURN_STEP, conclusion: 'skipped' }])), 'no-turn');
  // One job of the run without its turn is enough.
  const mixed = run();
  assert.equal((await unqueuedSuites([mixed], jobsFrom(new Map([[mixed.id, [onServer([turn]), onServer()]]])), opts)).length, 1);
});

test('ce qui ne teste rien, les PR, les workflows de la factory et les machines des clés ne sont jamais signalés', async () => {
  const runs = [
    run({ name: 'Deploy', path: '.github/workflows/deploy.yml' }),
    run({ event: 'pull_request' }),
    run({ name: 'Factory', path: '.github/workflows/factory.yml' }),
    run({ name: 'Factory sync', path: '.github/workflows/factory-sync.yml' }),
    run({ name: 'Keys', path: '.github/workflows/keys.yml' }),
  ];
  const jobs = new Map(runs.map((r) => [r.id, [onServer()]]));
  jobs.set(runs[4].id, [{ labels: ['Self-Hosted', KEY_LABEL], runner_name: 'keys-1', steps: [] }]);
  assert.deepEqual(await unqueuedSuites(runs, jobsFrom(jobs), { defaultBranch: 'main', nonTest: ['deploy.yml'] }), []);
  assert.equal(eligibleRun(runs[0], { defaultBranch: 'main', nonTest: ['deploy.yml'] }), false);
  assert.equal(eligibleRun(runs[1], opts), false);
  assert.equal(eligibleRun(runs[2], opts), false);
  assert.equal(eligibleRun(run({ path: 'dynamic/pages/pages-build-deployment' }), opts), false);
  assert.equal(jobVerdict({ labels: ['self-hosted', KEY_LABEL], runner_name: 'k', steps: [] }), null);
  assert.equal(jobVerdict({ labels: ['SELF-HOSTED'], runner_name: 'k', steps: [] }), 'no-turn');
  assert.equal(jobVerdict({ labels: ['self-hosted'], runner_name: null, steps: [] }), null);
});

test('une branche de travail n\'est pas une suite de branche, une suite à heure fixe en est une', async () => {
  const work = run({ head_branch: 'feature/x' });
  const nightly = run({ event: 'schedule', head_branch: 'feature/x', name: 'Nightly', path: '.github/workflows/nightly.yml' });
  const preprod = run({ head_branch: 'preprod' });
  assert.equal(eligibleRun(work, opts), false);
  assert.equal(eligibleRun(nightly, opts), true);
  assert.equal(eligibleRun(preprod, opts), true);
  assert.equal(eligibleRun(run({ head_branch: 'trunk' }), { defaultBranch: 'trunk', nonTest: [] }), true);
  for (const event of ['workflow_dispatch', 'repository_dispatch', 'workflow_run']) assert.equal(eligibleRun(run({ event }), opts), true, event);
  const all = [work, nightly, preprod];
  const found = await unqueuedSuites(all, jobsFrom(new Map(all.map((r) => [r.id, [onServer()]]))), opts);
  assert.deepEqual(found, [{ name: 'Nightly', file: 'nightly.yml', branch: 'feature/x' }, { name: 'Tests', file: 'tests.yml', branch: 'preprod' }]);
});

test('une suite passée sur les machines GitHub ne décide pas : la précédente sur le serveur compte', async () => {
  const newest = run();
  const older = run();
  const flagged = await unqueuedSuites([newest, older], jobsFrom(new Map([[newest.id, [onGitHub()]], [older.id, [onServer()]]])), opts);
  assert.deepEqual(flagged, [{ name: 'Tests', file: 'tests.yml', branch: 'main' }]);
  const a = run();
  const b = run();
  const fine = await unqueuedSuites([a, b], jobsFrom(new Map([[a.id, [onGitHub()]], [b.id, [onServer([turn])]]])), opts);
  assert.deepEqual(fine, []);
});

test('au plus trois lancements lus par suite', async () => {
  const runs = Array.from({ length: 6 }, () => run());
  const other = Array.from({ length: 5 }, () => run({ head_branch: 'preprod' }));
  const calls = [];
  const found = await unqueuedSuites([...runs, ...other], async (id) => { calls.push(id); return [onGitHub()]; }, opts);
  assert.deepEqual(found, []);
  assert.deepEqual(calls, [...runs.slice(0, 3), ...other.slice(0, 3)].map((r) => r.id));
});

test('seule une demande d\'un auteur de confiance compte comme correction demandée', () => {
  const body = `Texte\n\n${ALIGN_MARKER}\n${DECIDED_MARKER}`;
  const outsider = { number: 1, state: 'open', body, user: { login: 'mallory' }, author_association: 'NONE' };
  const owner = { number: 2, state: 'open', body, user: { login: 'Alice' }, author_association: 'OWNER' };
  const bot = { number: 3, state: 'open', body, user: { login: 'github-actions[bot]' }, author_association: 'NONE' };
  const closed = { number: 4, state: 'closed', body, user: { login: 'alice' }, author_association: 'OWNER' };
  const unmarked = { number: 5, state: 'open', body: 'Autre chose', user: { login: 'alice' }, author_association: 'OWNER' };
  assert.equal(alignCard([outsider], 'alice'), null);
  assert.equal(alignCard([outsider, closed, unmarked, owner, bot], 'alice')?.number, 2);
  assert.equal(alignCard([outsider, bot], 'alice')?.number, 3);
  assert.equal(alignCard([], 'alice'), null);
  assert.equal(alignCard(undefined, 'alice'), null);
});

test('les constantes restent celles du panneau et du serveur', () => {
  assert.equal(TURN_STEP, PANEL_TURN_STEP);
  assert.equal(KEY_LABEL, RUNNERS_KEY_LABEL);
  assert.equal(ALIGN_MARKER, '<!-- factory-machine-suites -->');
  assert.equal(DECIDED_MARKER, '<!-- factory-decided -->');
  assert.equal(ALIGN_PAYLOAD, '{"alignSuites":true}');
  assert.equal(ALIGN_TITLE, 'Faire attendre leur tour aux suites de tests sur le serveur de dev');
});

test('le module part avec le panneau', () => {
  assert.ok(SHARED.includes('scripts/lib/machine-suites.mjs'));
});
