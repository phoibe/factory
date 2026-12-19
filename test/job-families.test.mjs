// Issue #734: a job that holds a key (a factory secret, or a right to change the project) never runs on a runner
// that runs a project's code; the jobs that run a project's code never hold a key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { familyProblems, isCodeJob, isKeyJob, workflowJobs, CODE_VAR, KEYS_VAR, DEPLOY_VAR, DEPLOY_RUNS_ON } from '../scripts/lib/job-families.mjs';

const dir = new URL('../.github/workflows/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.yml'));
const read = (file) => readFileSync(new URL(file, dir), 'utf8');
const rules = (text) => familyProblems(text).map(({ job, rule }) => `${job}:${rule}`).sort();

// A workflow of one job, from its runs-on line and the rest of its body (6-space indented lines).
const oneJob = (runsOn, body) => `name: x\non:\n  workflow_call:\njobs:\n  j:\n    runs-on: ${runsOn}\n${body}`;
const readOnly = '    permissions:\n      contents: read\n    steps:\n      - run: echo hi\n';
const withSecret = '    permissions:\n      contents: read\n    steps:\n      - run: echo hi\n        env:\n          T: ${{ secrets.FACTORY_ROUTINE_TOKEN }}\n';
const runsChecks = '    permissions:\n      contents: read\n    steps:\n      - run: node .factory-src/scripts/checks.mjs .\n';

test('the two runner variables are named once', () => {
  assert.equal(CODE_VAR, 'FACTORY_RUNS_ON');
  assert.equal(KEYS_VAR, 'FACTORY_RUNS_ON_KEYS');
});

test('the old organisation is refused', () => {
  const old = `name: x
on:
  workflow_call:
jobs:
  decide:
    runs-on: \${{ vars.FACTORY_RUNS_ON_LIGHT && fromJSON(vars.FACTORY_RUNS_ON_LIGHT) || vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04' }}
    permissions:
      contents: read
    steps:
      - run: node relay.mjs
        env:
          FACTORY_ROUTINE_TOKEN: \${{ secrets.FACTORY_ROUTINE_TOKEN }}
  sync:
    runs-on: \${{ vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-latest' }}
    permissions:
      contents: write
    steps:
      - run: node sync.mjs
  agent:
    runs-on: \${{ vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04' }}
    permissions:
      contents: read
    steps:
      - uses: anthropics/claude-code-action@v1
        with:
          claude_code_oauth_token: \${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
`;
  assert.deepEqual(rules(old), ['agent:key-on-code-runner', 'decide:key-on-code-runner', 'sync:key-on-code-runner']);
});

test("the factory's workflows are accepted", () => {
  assert.ok(files.includes('relay.yml') && files.includes('sync.yml'));
  for (const file of files) assert.deepEqual(familyProblems(read(file)), [], file);
});

test('a key job may run on the key runners or on GitHub, nowhere else', () => {
  for (const runsOn of [
    'ubuntu-24.04',
    'ubuntu-latest',
    "${{ vars.FACTORY_RUNS_ON_KEYS && fromJSON(vars.FACTORY_RUNS_ON_KEYS) || 'ubuntu-24.04' }}",
    "${{ vars.FACTORY_RUNS_ON_KEYS && fromJSON(vars.FACTORY_RUNS_ON_KEYS) || 'ubuntu-latest' }}",
  ]) assert.deepEqual(rules(oneJob(runsOn, withSecret)), [], runsOn);
});

test('a key job on self-hosted labels, a matrix or another variable is refused', () => {
  for (const runsOn of [
    'self-hosted',
    '[self-hosted, factory-dev]',
    '${{ matrix.os }}',
    "${{ vars.OTHER && fromJSON(vars.OTHER) || 'ubuntu-24.04' }}",
    "${{ vars.FACTORY_RUNS_ON_KEYS && fromJSON(vars.FACTORY_RUNS_ON_KEYS) || vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04' }}",
  ]) assert.deepEqual(rules(oneJob(runsOn, withSecret)), ['j:key-on-code-runner'], runsOn);
  // The list form of runs-on, on lines of its own.
  assert.deepEqual(rules(oneJob('\n      - self-hosted\n      - factory-dev', withSecret)), ['j:key-on-code-runner']);
});

test('a job without a permissions block counts as a key job', () => {
  assert.equal(isKeyJob('    steps:\n      - run: echo hi\n'), true);
  assert.deepEqual(rules(oneJob('self-hosted', '    steps:\n      - run: echo hi\n')), ['j:key-on-code-runner']);
});

test('a read-only job without secrets is not a key job', () => {
  assert.equal(isKeyJob(readOnly), false);
  assert.deepEqual(rules(oneJob('self-hosted', readOnly)), []);
});

test('any write right makes a key job, the identity token included', () => {
  for (const right of ['contents: write', 'issues: write', 'id-token: write', 'actions: write']) {
    assert.equal(isKeyJob(`    permissions:\n      ${right}\n    steps:\n      - run: echo hi\n`), true, right);
  }
  assert.equal(isKeyJob('    permissions: write-all\n    steps:\n      - run: echo hi\n'), true);
});

test("a code job never reads the key runners' variable, and never holds a key or a write right", () => {
  const keysRunner = "${{ vars.FACTORY_RUNS_ON_KEYS && fromJSON(vars.FACTORY_RUNS_ON_KEYS) || 'ubuntu-24.04' }}";
  const codeRunner = "${{ vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04' }}";
  assert.equal(isCodeJob(runsChecks), true);
  assert.deepEqual(rules(oneJob(keysRunner, runsChecks)), ['j:code-on-key-runner']);
  assert.deepEqual(rules(oneJob(codeRunner, runsChecks)), []);
  const smokeWithKey = '    permissions:\n      contents: write\n    steps:\n      - run: node .factory-src/scripts/smoke.mjs --url x\n';
  assert.deepEqual(rules(oneJob('ubuntu-24.04', smokeWithKey)), ['j:code-with-keys']);
  const checksWithSecret = `${runsChecks}        env:\n          T: \${{ secrets.NTFY_TOPIC }}\n`;
  assert.deepEqual(rules(oneJob('ubuntu-24.04', checksWithSecret)), ['j:code-with-keys']);
});

test('jobs that only call another workflow are not runner jobs', () => {
  const text = 'name: x\non: push\njobs:\n  sync:\n    uses: phoibe/factory/.github/workflows/sync.yml@main\n    secrets: inherit\n';
  assert.deepEqual(workflowJobs(text), []);
});

test('the fallback agent always runs on GitHub\'s machines', () => {
  // One job per rights level (issue #735).
  for (const name of ['agent-answer', 'agent-prepare', 'agent-build']) {
    const agent = workflowJobs(read('relay.yml')).find((j) => j.name === name);
    assert.ok(agent, name);
    assert.equal(agent.runsOn, 'ubuntu-24.04', name);
  }
});

test("no workflow reads the light runners' variable any more", () => {
  for (const file of files) assert.doesNotMatch(read(file), /FACTORY_RUNS_ON_LIGHT/, file);
});

test('the jobs that run project code are the code jobs', () => {
  const jobs = workflowJobs(read('relay.yml'));
  const code = jobs.filter((j) => isCodeJob(j.body));
  assert.deepEqual(code.map((j) => j.name).sort(), ['checks', 'deploy', 'preview-open', 'production-smoke', 'suite']);
  for (const j of code) {
    if (j.name === 'deploy') continue; // on its own deploy runner (issue #868)
    assert.match(j.runsOn, /\bvars\.FACTORY_RUNS_ON\b(?!_)/, j.name);
    assert.doesNotMatch(j.runsOn, /FACTORY_RUNS_ON_/, j.name);
  }
});

// Review of #734: every way a job can reach a secret makes it a key job, not only `secrets.NAME`.
test('a job that reaches the secrets in any written form is a key job', () => {
  const codeRunner = "${{ vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04' }}";
  const env = (value) => `${readOnly}        env:\n          T: ${value}\n`;
  for (const value of ["${{ secrets['FACTORY_ROUTINE_TOKEN'] }}", '${{ toJSON(secrets) }}', '${{secrets.X}}', "${{ format('{0}', secrets.X) }}"]) {
    assert.deepEqual(rules(oneJob(codeRunner, env(value))), ['j:key-on-code-runner'], value);
  }
});

test('a secret in the env of the whole workflow makes every job a key job', () => {
  const codeRunner = "${{ vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04' }}";
  const text = `name: x\non: push\nenv:\n  T: \${{ secrets.X }}\njobs:\n  a:\n    runs-on: ${codeRunner}\n${readOnly}  b:\n    runs-on: ubuntu-24.04\n${readOnly}`;
  assert.deepEqual(rules(text), ['a:key-on-code-runner']);
});

test('declaring the secrets a reusable workflow receives does not make its jobs key jobs', () => {
  const text = `name: x\non:\n  workflow_call:\n    secrets:\n      X:\n        required: true\njobs:\n  j:\n    runs-on: self-hosted\n${readOnly}`;
  assert.deepEqual(rules(text), []);
});

test('a workflow whose jobs cannot be read is reported, not passed', () => {
  const fourSpaces = `name: x\non: push\njobs:\n    j:\n        runs-on: self-hosted\n        steps:\n            - run: echo \${{ secrets.X }}\n`;
  assert.deepEqual(rules(fourSpaces), ['*:unread-jobs']);
  // One job read, one not: still reported.
  const mixed = `name: x\non: push\njobs:\n  a:\n    runs-on: ubuntu-24.04\n${readOnly}  b:\n     runs-on: self-hosted\n${readOnly}`;
  assert.deepEqual(rules(mixed), ['*:unread-jobs']);
});

// Review round 2 of #734: the names of the expression contexts ignore case on GitHub.
test('the secrets are recognised whatever the case of their name', () => {
  const codeRunner = "${{ vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04' }}";
  for (const value of ['${{ SECRETS.X }}', "${{ Secrets['X'] }}", '${{ toJSON(SeCrEtS) }}']) {
    assert.deepEqual(rules(oneJob(codeRunner, `${readOnly}        env:\n          T: ${value}\n`)), ['j:key-on-code-runner'], value);
    const wide = `name: x\non: push\nenv:\n  T: ${value}\njobs:\n  j:\n    runs-on: ${codeRunner}\n${readOnly}`;
    assert.deepEqual(rules(wide), ['j:key-on-code-runner'], `workflow env ${value}`);
  }
});

test('a runs-on key written another way is still counted, so the job is never passed unread', () => {
  for (const key of ['"runs-on":', "'runs-on':", 'runs-on :']) {
    const text = `name: x\non: push\njobs:\n  j:\n    ${key} self-hosted\n${readOnly}`;
    assert.deepEqual(rules(text), ['*:unread-jobs'], key);
  }
});

// Issue #868: the project's « Déployer » command holds its deploy credentials, on its own deploy account of the server.
const deployBody = '    permissions:\n      contents: read\n    steps:\n      - run: node .factory-src/scripts/deploy-version.mjs\n';

test('the deploy command runs only on its deploy runner, never on a code or key runner nor plain GitHub', () => {
  assert.equal(DEPLOY_VAR, 'FACTORY_RUNS_ON_DEPLOY');
  assert.deepEqual(rules(oneJob(DEPLOY_RUNS_ON, deployBody)), []);
  const codeRunner = "${{ vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04' }}";
  const keysRunner = "${{ vars.FACTORY_RUNS_ON_KEYS && fromJSON(vars.FACTORY_RUNS_ON_KEYS) || 'ubuntu-24.04' }}";
  const mixed = "${{ vars.FACTORY_RUNS_ON_DEPLOY && fromJSON(vars.FACTORY_RUNS_ON_DEPLOY) || vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04' }}";
  for (const runsOn of [codeRunner, keysRunner, 'ubuntu-24.04', 'self-hosted', mixed]) {
    assert.ok(rules(oneJob(runsOn, deployBody)).includes('j:deploy-runner'), runsOn);
  }
});

test('no other job may ask for the deploy runner', () => {
  assert.deepEqual(rules(oneJob(DEPLOY_RUNS_ON, runsChecks)), ['j:deploy-runner']);
  assert.deepEqual(rules(oneJob(DEPLOY_RUNS_ON, readOnly)), ['j:deploy-runner']);
});

test('relay.yml sends its deploy job to the deploy runner', () => {
  const deploy = workflowJobs(read('relay.yml')).find((j) => j.name === 'deploy');
  assert.equal(deploy.runsOn, DEPLOY_RUNS_ON);
});
