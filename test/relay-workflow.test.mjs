// The relay workflow's jobs, read from the file itself (issue #212).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const yml = readFileSync(new URL('../.github/workflows/relay.yml', import.meta.url), 'utf8');
// The text of one top-level job (two-space indented key) up to the next one.
const job = (name) => {
  const m = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n|(?![\\s\\S]))`, 'm').exec(yml);
  assert.ok(m, `job ${name}`);
  return m[1];
};

test('new check results never cut a merge in progress: they wait for it, then are handled', () => {
  const report = job('report');
  assert.match(report, /concurrency:[\s\S]*?cancel-in-progress: false/);
  assert.doesNotMatch(report, /cancel-in-progress: true/);
});

test('the preview job waits for the preview outside the queue lock, then opens it only if there is one', () => {
  // Waiting and opening run in read-only jobs; the report runs in the job that writes.
  const wait = job('preview-wait');
  assert.match(wait, /relay\.mjs preview-url/);
  assert.match(wait, /url: \$\{\{ steps\.wait\.outputs\.url \}\}/);
  assert.doesNotMatch(wait, /: write/);
  assert.doesNotMatch(wait, /smoke\.mjs/);
  const open = job('preview-open');
  assert.match(open, /needs: \[decide, preview-wait\]/);
  assert.match(open, /if: needs\.preview-wait\.outputs\.url != ''/);
  assert.match(open, /smoke\.mjs --url "\$PREVIEW_URL"/);
  assert.match(open, /PREVIEW_URL: \$\{\{ needs\.preview-wait\.outputs\.url \}\}/);
  assert.doesNotMatch(open, /: write/);
  const preview = job('preview');
  assert.match(preview, /needs: \[decide, preview-wait, preview-open\]/);
  assert.match(preview, /preview-report[^\n]*--url "\$PREVIEW_URL"/);
  assert.match(preview, /PREVIEW_URL: \$\{\{ needs\.preview-wait\.outputs\.url \}\}/);
});

// Issue #271: a private project's jobs run on its dev server when the factory set FACTORY_RUNS_ON, else on GitHub.
test('every job of the project workflows runs on the machine the factory chose for the project', () => {
  for (const [file, image] of [['relay.yml', 'ubuntu-24.04'], ['sync.yml', 'ubuntu-latest']]) {
    const text = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8');
    const lines = text.split('\n').filter((l) => /^\s+runs-on:/.test(l));
    assert.ok(lines.length > 0, file);
    const main = `runs-on: \${{ vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || '${image}' }}`;
    const light = `runs-on: \${{ vars.FACTORY_RUNS_ON_LIGHT && fromJSON(vars.FACTORY_RUNS_ON_LIGHT) || vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || '${image}' }}`;
    for (const l of lines) assert.ok([main, light].includes(l.trim()), `${file}: ${l.trim()}`);
  }
});

// The short jobs go to the light runner when the project has one, never behind a test suite; the long ones never do.
test('only the short relay jobs may run on the light runner', () => {
  const runsOn = (name) => /\n    runs-on: ([^\n]+)/.exec(job(name))[1];
  for (const name of ['decide', 'relaunch-soon', 'release', 'report', 'preview-wait', 'preview', 'production-step', 'production']) {
    assert.match(runsOn(name), /^\$\{\{ vars\.FACTORY_RUNS_ON_LIGHT && fromJSON\(vars\.FACTORY_RUNS_ON_LIGHT\) \|\| vars\.FACTORY_RUNS_ON/, name);
  }
  for (const name of ['agent', 'checks', 'preview-open', 'production-open', 'production-smoke']) {
    assert.doesNotMatch(runsOn(name), /FACTORY_RUNS_ON_LIGHT/, name);
  }
});

test('the checks may run as long as the project allows (checksMinutes, 30 by default)', () => {
  const job = yml.slice(yml.indexOf('\n  checks:'), yml.indexOf('\n  report:'));
  assert.match(job, /timeout-minutes: \$\{\{ fromJSON\(needs\.decide\.outputs\.checksMinutes \|\| '30'\) \}\}/);
  assert.match(yml, /checksMinutes: \$\{\{ steps\.relay\.outputs\.checksMinutes \}\}/);
});

test('the stack sheet check starts from the PR\'s own base branch, not the default branch', () => {
  const checks = job('checks');
  const step = checks.slice(checks.indexOf('Merge base for the stack sheet check'));
  assert.match(step, /pulls\/\$PR" --jq \.base\.ref/);
  assert.doesNotMatch(step.slice(0, step.indexOf('uses: actions/checkout')), /\.default_branch/);
  assert.match(step, /PR: \$\{\{ needs\.decide\.outputs\.pr \}\}/);
  const run = step.slice(step.indexOf('run: |'), step.indexOf('uses: actions/checkout'));
  assert.doesNotMatch(run, /\$\{\{/);
});

// Issue #384: the jobs that run a relay command under the queue lock may write it (a ref of the repository) and wait
// for it (up to 13 min, scripts/lib/lock.mjs) without being cut by their own time limit.
test('every job that takes the queue lock can write it and wait for it', () => {
  for (const name of ['decide', 'release', 'report', 'preview', 'production']) {
    const text = job(name);
    assert.match(text, /^\s+contents: write\b/m, `${name}: contents: write`);
    assert.ok(Number(/timeout-minutes: (\d+)/.exec(text)?.[1]) >= 15, `${name}: timeout`);
  }
  assert.match(job('release'), /FACTORY_ROUTINE_URL: \$\{\{ secrets\.FACTORY_ROUTINE_URL \}\}/);
});

test('the agent run description travels in hex between jobs and is read back before use', () => {
  const agent = job('agent');
  assert.doesNotMatch(agent, /\$\{\{ needs\.decide\.outputs\.payload \}\}\n\s+Lis/, 'the prompt must not use the raw job output');
  assert.match(agent, /id: payload\n\s+shell: bash[\s\S]*?PAYLOAD: \$\{\{ needs\.decide\.outputs\.payload \}\}/);
  assert.match(agent, /\$\{\{ steps\.payload\.outputs\.json \}\}/);
});
