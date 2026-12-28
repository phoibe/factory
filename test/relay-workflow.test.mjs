// The relay workflow's jobs, read from the file itself (issue #212).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TURN_STEP } from '../panel/turn.mjs';
import { DISK_STEP } from '../scripts/lib/stuck.mjs';

const yml = readFileSync(new URL('../.github/workflows/relay.yml', import.meta.url), 'utf8');
// The text of one top-level job (two-space indented key) up to the next one.
const job = (name, text = yml) => {
  const m = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n|(?![\\s\\S]))`, 'm').exec(text);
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

// Issue #271 then #734: a private project's jobs run on its dev server when the factory set the variable of their
// family, else on GitHub; the fallback agent always runs on GitHub.
const families = (image) => ({
  keys: `runs-on: \${{ vars.FACTORY_RUNS_ON_KEYS && fromJSON(vars.FACTORY_RUNS_ON_KEYS) || '${image}' }}`,
  code: `runs-on: \${{ vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || '${image}' }}`,
  // Issue #868: the « Déployer » command, on the project's own deploy account.
  deploy: `runs-on: \${{ vars.FACTORY_RUNS_ON_DEPLOY && fromJSON(vars.FACTORY_RUNS_ON_DEPLOY) || '${image}' }}`,
  hosted: `runs-on: ${image}`,
});

test('every job of the project workflows runs on the machine of its family', () => {
  for (const [file, image] of [['relay.yml', 'ubuntu-24.04'], ['sync.yml', 'ubuntu-latest']]) {
    const text = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8');
    const lines = text.split('\n').filter((l) => /^\s+runs-on:/.test(l));
    assert.ok(lines.length > 0, file);
    const allowed = Object.values(families(image));
    for (const l of lines) assert.ok(allowed.includes(l.trim()), `${file}: ${l.trim()}`);
  }
});

// The short jobs hold the keys: they run on the key runners, never on the runners that run the project's code.
test('the short relay jobs and the sync run on the key runners only', () => {
  const runsOn = (name, text) => `runs-on: ${/\n    runs-on: ([^\n]+)/.exec(job(name, text))[1]}`;
  for (const name of ['decide', 'relaunch-soon', 'release', 'report', 'preview-wait', 'preview', 'production-step', 'production']) {
    assert.equal(runsOn(name), families('ubuntu-24.04').keys, name);
    assert.doesNotMatch(runsOn(name), /vars\.FACTORY_RUNS_ON\b(?!_)/, name);
  }
  const sync = readFileSync(new URL('../.github/workflows/sync.yml', import.meta.url), 'utf8');
  assert.equal(runsOn('sync', sync), families('ubuntu-latest').keys);
  assert.doesNotMatch(runsOn('sync', sync), /vars\.FACTORY_RUNS_ON\b(?!_)/);
});

// Issue #706: each pass of the checks (first run, then the one retry) has the project's limit (checksMinutes, 30 by
// default); the job's own limit is only a backstop for both (2 × checksMinutes + 10).
test('each pass of the checks may run as long as the project allows, the job is a backstop', () => {
  const checks = job('checks');
  const stepLimit = /timeout-minutes: \$\{\{ fromJSON\(needs\.decide\.outputs\.checksMinutes \|\| '30'\) \}\}/;
  for (const id of ['run', 'retry']) {
    const step = checks.slice(checks.indexOf(`- id: ${id}\n`));
    assert.match(step.slice(0, step.indexOf('\n      - ', 1)), stepLimit, id);
  }
  // On the dev server, with the machine reserved, the job also holds the wait for the machine (issue #740).
  assert.match(checks, /^    timeout-minutes: \$\{\{ fromJSON\(vars\.FACTORY_RUNS_ON && needs\.decide\.outputs\.reserveMachine != 'false' && needs\.decide\.outputs\.checksWaitJobMinutes \|\| needs\.decide\.outputs\.checksJobMinutes \|\| '70'\) \}\}/m);
  assert.match(yml, /checksMinutes: \$\{\{ steps\.relay\.outputs\.checksMinutes \}\}/);
  for (const name of ['checksJobMinutes', 'checksWaitJobMinutes', 'reserveMachine']) {
    assert.match(job('decide'), new RegExp(`${name}: \\$\\{\\{ steps\\.relay\\.outputs\\.${name} \\}\\}`), name);
  }
});

// Issue #740: the panel and the tick find the wait for the machine by this step's name.
test('the machine turn step carries the name the panel reads', () => {
  const turn = step('turn');
  const name = /\n\s+name: '([^'\n]+)'/.exec(turn)?.[1];
  assert.ok(name, 'a quoted name');
  assert.ok(name.startsWith(TURN_STEP), name);
  assert.equal(name, `${TURN_STEP} (PR #\${{ needs.decide.outputs.pr }})`);
  // Only the PR's number: a private project's name is never written in the step (its name, its script) nor printed.
  assert.doesNotMatch(turn, /github\.repository|echo|printf/);
});

test('the reservation gets no token', () => {
  const steps = job('checks').split('\n      - ');
  const turn = steps.filter((s) => /machine-turn\.mjs (reserve|release)/.test(s));
  assert.equal(turn.length, 2, 'the reservation and the release');
  for (const text of turn) assert.doesNotMatch(text, /GH_TOKEN|github\.token|secrets\./, text);
});

test('a pass that ended without saying so hit its limit: the job says « timedout »', () => {
  const checks = job('checks');
  assert.match(checks, /timedout: \$\{\{ steps\.limit\.outputs\.timedout \}\}/);
  const limit = checks.slice(checks.indexOf('- id: limit\n'));
  assert.match(limit, /if: always\(\) && \(\(steps\.run\.outcome != 'skipped' && steps\.run\.outputs\.done != 'true'\) \|\| \(steps\.retry\.outcome != 'skipped' && steps\.retry\.outputs\.done != 'true'\)\)/);
  assert.match(limit, /run: echo "timedout=true" >> "\$GITHUB_OUTPUT"/);
});

// The text of one step of the checks job, from its `- id:` line to the next step.
const step = (id) => {
  const checks = job('checks');
  const at = checks.indexOf(`- id: ${id}\n`);
  assert.ok(at > 0, `step ${id}`);
  const end = checks.indexOf('\n      - ', at + 1);
  return checks.slice(at, end < 0 ? undefined : end);
};

test('the checks run on the change mixed with its target branch', () => {
  const checks = job('checks');
  assert.match(checks.slice(0, checks.indexOf('id: head')), /fetch-depth: 0/);
  // A shallow fetch in the full clone would cut its history at the stack sheet's merge base.
  assert.doesNotMatch(checks, /fetch -q --depth/);
  const mix = step('mix');
  assert.match(mix, /name: Mix with the current version/);
  assert.match(mix, /pulls\/\$PR" --jq \.base\.ref/);
  assert.match(mix, /git update-ref refs\/factory\/head HEAD[\s\S]*git -c user\.name=factory[^\n]* merge /);
  assert.match(mix, /PR: \$\{\{ needs\.decide\.outputs\.pr \}\}/);
  const run = mix.slice(mix.indexOf('run: |'));
  assert.doesNotMatch(run, /\$\{\{/);
  // `sha` is the PR's own head, and the stack sheet's merge base is taken before the mix.
  assert.ok(checks.indexOf('id: head') < checks.indexOf('- id: mix'));
  assert.ok(checks.indexOf('Merge base for the stack sheet check') < checks.indexOf('- id: mix'));
  assert.ok(checks.indexOf('- id: mix') < checks.indexOf('repository: phoibe/factory'));
  assert.match(step('run'), /--base refs\/factory\/base --head refs\/factory\/head/);
  assert.match(checks, /base: \$\{\{ steps\.mix\.outputs\.base \}\}/);
  assert.match(checks, /conflict: \$\{\{ steps\.mix\.outputs\.conflict \}\}/);
});

test('a red check is re-run once in its own step', () => {
  assert.match(step('run'), /--results "\$RUNNER_TEMP\/checks\.json"/);
  const retry = step('retry');
  assert.match(retry, /name: Re-run the red checks once/);
  assert.match(retry, /if: steps\.run\.outputs\.retry == 'true'/);
  assert.match(retry, /run: node \.factory-src\/scripts\/checks\.mjs \. --retry "\$RUNNER_TEMP\/checks\.json"/);
  const checks = job('checks');
  assert.ok(checks.indexOf('- id: run\n') < checks.indexOf('- id: retry\n'));
  assert.match(checks, /flaky: \$\{\{ steps\.retry\.outputs\.flaky \}\}/);
  assert.match(checks, /transient: \$\{\{ [^\n]*steps\.run\.outputs\.transient \|\| steps\.retry\.outputs\.transient \|\| steps\.outage\.outputs\.transient \}\}/);
});

// Review focus 5: a failure before the checks start stays an outage; a red retry or a conflicting mix never is.
test('a conflict or a red retry is never taken for an outage', () => {
  const outage = step('outage');
  assert.match(outage, /if: failure\(\) && steps\.run\.outcome == 'skipped' && steps\.mix\.outputs\.conflict != 'true'/);
});

// Issue #726: a right the workflow lacks (403 « Resource not accessible by integration ») is not a passing outage:
// the outage step says « denied » then, and stays « true » otherwise. Run for real, with the mix's output fed in.
test('a refused right is told apart from an outage', () => {
  const outage = step('outage');
  const env = /\n\s+([A-Z_]+): \$\{\{ steps\.mix\.outputs\.denied \}\}/.exec(outage);
  assert.ok(env, 'the mix\'s denied output reaches the outage step through env');
  const run = outage.slice(outage.indexOf('run:'));
  assert.doesNotMatch(run, /\$\{\{/);
  const script = run.startsWith('run: |') ? run.split('\n').slice(1).map((l) => l.replace(/^ {10}/, '')).join('\n') : run.slice('run: '.length);
  const dir = mkdtempSync(join(tmpdir(), 'outage-'));
  try {
    const transient = (denied) => {
      const out = join(dir, `out-${denied || 'none'}`);
      writeFileSync(out, '');
      const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: out, [env[1]]: denied } });
      assert.equal(r.status, 0, r.stderr);
      return /^transient=(.*)$/m.exec(readFileSync(out, 'utf8'))?.[1];
    };
    assert.equal(transient('true'), 'denied');
    assert.equal(transient(''), 'true');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Issue #726: every `gh api` call of a job needs the matching right in that job's permissions, else GitHub answers 403
// on a private repository. The jobs are read from the workflow text; a call that is not understood is a problem too,
// so a new form of call can never slip past unchecked.
// One `gh api` call, from the words after `gh api` up to the end of the shell command: its path and whether it writes.
// Options may come before or after the path, with their value (`-X POST`, `--method=PATCH`, `-H …`, `--jq …`).
const ghApiValued = new Set(['-X', '--method', '-H', '--header', '-f', '--raw-field', '-F', '--field', '-q', '--jq', '-t', '--template', '--input', '-p', '--preview', '--hostname', '--cache']);
const ghApiSends = new Set(['-f', '--raw-field', '-F', '--field', '--input']);
function ghApiCall(rest) {
  const words = [];
  for (const m of rest.matchAll(/"[^"]*"|'[^']*'|[^\s"']+/g)) {
    if (/^(\)|\||&&|;|\\|\d?>.*)$/.test(m[0])) break;
    words.push(m[0].replace(/^(["'])(.*)\1$/, '$2'));
  }
  let path, method, sends = false;
  for (let i = 0; i < words.length; i++) {
    const [opt, inline] = words[i].startsWith('--') ? words[i].split(/=(.*)/s) : [words[i]];
    if (!opt.startsWith('-')) { if (path === undefined) path = opt; continue; }
    if (ghApiSends.has(opt)) sends = true;
    if (!ghApiValued.has(opt)) continue;
    const value = inline ?? words[++i];
    if (opt === '-X' || opt === '--method') method = String(value).toUpperCase();
  }
  const m = /^\/?repos\/(?:\$GITHUB_REPOSITORY|\$\{\{ github\.repository \}\}|[^/\s]+\/[^/\s]+)\/(.+)$/.exec(path || '');
  return m && { path: m[1], writes: (method || (sends ? 'POST' : 'GET')) !== 'GET' };
}

function ghApiProblems(text) {
  const rights = [[/^pulls\b/, 'pull-requests'], [/^issues\b/, 'issues'], [/^(contents|compare|commits|git)\b/, 'contents'], [/^deployments\b/, 'deployments'], [/^actions\b/, 'actions']];
  const names = [...text.slice(text.search(/^jobs:\n/m)).matchAll(/^  ([a-z][\w-]*):\n/gm)].map((m) => m[1]);
  const problems = [];
  let calls = 0;
  for (const name of names) {
    const body = job(name, text);
    const perms = /\n    permissions:\n((?: {6}[^\n]*\n)+)/.exec(body)?.[1] || '';
    // Every occurrence counts: one that is not understood is a problem, never skipped.
    for (const m of body.matchAll(/\bgh api\b([^\n]*)/g)) {
      calls++;
      const call = ghApiCall(m[1]);
      if (!call) { problems.push(`${name}: gh api call not understood:${m[1]}`); continue; }
      const right = rights.find(([re]) => re.test(call.path))?.[1];
      if (!right) { problems.push(`${name}: unknown API path ${call.path}`); continue; }
      const level = call.writes ? 'write' : '(read|write)';
      if (!new RegExp(`^ {6}${right}: ${level}\\b`, 'm').test(perms)) problems.push(`${name}: ${call.path} needs ${right}: ${call.writes ? 'write' : 'read'}`);
    }
  }
  return { calls, problems };
}

test('every gh api call of a relay job has the matching right in the job\'s permissions', () => {
  const { calls, problems } = ghApiProblems(yml);
  assert.deepEqual(problems, []);
  assert.ok(calls >= 3, `only ${calls} gh api calls found`);
});

// The check itself, on altered copies of the workflow (the real file is never touched).
const withLineAfter = (anchor, line) => {
  assert.ok(yml.includes(anchor), anchor);
  return yml.replace(anchor, `${anchor}\n          ${line}`);
};
const headAnchor = '          echo "started=$(date +%s)" >> "$GITHUB_OUTPUT"';

test('the gh api check sees a call written with options that take a value or with a leading slash', () => {
  for (const call of ['gh api -X POST "repos/$GITHUB_REPOSITORY/deployments"', 'gh api "/repos/$GITHUB_REPOSITORY/deployments"', 'gh api --method GET -H "Accept: x" repos/$GITHUB_REPOSITORY/deployments --jq .']) {
    assert.notDeepEqual(ghApiProblems(withLineAfter(headAnchor, call)).problems, [], call);
  }
});

test('the gh api check fails on a call it does not understand', () => {
  assert.notDeepEqual(ghApiProblems(withLineAfter(headAnchor, 'gh api graphql -f query=x')).problems, []);
});

test('the gh api check asks for write on a call that changes something', () => {
  // The checks job may read pull requests; it may not write them.
  for (const call of ['gh api -X PATCH "repos/$GITHUB_REPOSITORY/pulls/1"', 'gh api --method=DELETE "repos/$GITHUB_REPOSITORY/pulls/1"', 'gh api "repos/$GITHUB_REPOSITORY/pulls/1" -f title=x']) {
    assert.notDeepEqual(ghApiProblems(withLineAfter(headAnchor, call)).problems, [], call);
  }
  assert.deepEqual(ghApiProblems(withLineAfter(headAnchor, 'gh api -X GET "repos/$GITHUB_REPOSITORY/pulls/1" --jq .title')).problems, []);
});

test('the gh api check fails when the checks job loses its right to read pull requests', () => {
  const line = /\n {6}pull-requests: read[^\n]*/.exec(job('checks'))?.[0];
  assert.ok(line, 'the checks job reads pull requests');
  const at = yml.indexOf(line, yml.indexOf('\n  checks:\n'));
  const altered = yml.slice(0, at) + yml.slice(at + line.length);
  assert.ok(ghApiProblems(altered).problems.some((p) => p.startsWith('checks: ')));
});

test('the report job receives what the checks found', () => {
  const report = job('report');
  assert.match(report, /--flaky "\$FLAKY" --timed-out "\$TIMEDOUT" --base "\$BASE" --conflict "\$CONFLICT"/);
  for (const [env, out] of [['FLAKY', 'flaky'], ['TIMEDOUT', 'timedout'], ['BASE', 'base'], ['CONFLICT', 'conflict']]) {
    assert.match(report, new RegExp(`${env}: \\$\\{\\{ needs\\.checks\\.outputs\\.${out} \\}\\}`), env);
  }
  const checks = job('checks');
  const perms = checks.slice(checks.indexOf('permissions:'), checks.indexOf('outputs:'));
  assert.match(perms, /contents: read/);
  // It reads the PR (gh api …/pulls/$PR): a private repository refuses that without this (factory#726).
  assert.match(perms, /pull-requests: read/);
  assert.doesNotMatch(perms, /write/);
});

test('the stack sheet check starts from the PR\'s own base branch, not the default branch', () => {
  const checks = job('checks');
  const step = checks.slice(checks.indexOf('Merge base for the stack sheet check'));
  assert.match(step, /pulls\/\$PR" --jq \.base\.ref/);
  assert.doesNotMatch(step.slice(0, step.indexOf('uses: actions/checkout')), /\.default_branch/);
  assert.match(step, /PR: \$\{\{ needs\.decide\.outputs\.pr \}\}/);
  const run = step.slice(step.indexOf('run: |'), step.indexOf('\n      - '));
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
  for (const name of ['agent-answer', 'agent-prepare', 'agent-build']) {
    const agent = job(name);
    assert.doesNotMatch(agent, /\$\{\{ needs\.decide\.outputs\.payload \}\}\n\s+Lis/, `${name}: the prompt must not use the raw job output`);
    assert.match(agent, /id: payload\n\s+shell: bash[\s\S]*?PAYLOAD: \$\{\{ needs\.decide\.outputs\.payload \}\}/, name);
    assert.match(agent, /\$\{\{ steps\.payload\.outputs\.json \}\}/, name);
  }
});

// Review point (#706): the mix script itself, run in real git repositories with a stub `gh`. The PR's own head must
// stay reachable as refs/factory/head once the target is merged in (else the stack sheet check silently skips), and
// a conflict says so instead of failing like an outage.
const mixScript = () => {
  const mix = step('mix');
  const lines = mix.slice(mix.indexOf('run: |') + 'run: |'.length).split('\n').slice(1);
  return lines.map((l) => l.replace(/^ {10}/, '')).join('\n');
};
function mixWorld({ conflicting, gh = '#!/bin/sh\necho main\n' }) {
  const dir = mkdtempSync(join(tmpdir(), 'mix-'));
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8' }).trim();
  const origin = join(dir, 'origin');
  mkdirSync(origin);
  git(origin, 'init', '-q');
  writeFileSync(join(origin, 'a.txt'), 'start\n');
  git(origin, 'add', '.');
  git(origin, 'commit', '-qm', 'start');
  git(origin, 'checkout', '-qb', 'feature');
  writeFileSync(join(origin, conflicting ? 'a.txt' : 'b.txt'), 'feature\n');
  git(origin, 'add', '.');
  git(origin, 'commit', '-qm', 'feature');
  git(origin, 'checkout', '-q', 'main');
  writeFileSync(join(origin, 'a.txt'), 'other change\n');
  git(origin, 'commit', '-qam', 'other change merged meanwhile');
  const work = join(dir, 'work');
  git(dir, 'clone', '-q', origin, work);
  git(work, 'checkout', '-q', 'origin/feature');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), gh, { mode: 0o755 });
  const out = join(dir, 'out.txt');
  writeFileSync(out, '');
  const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', mixScript()], { cwd: work, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: out, RUNNER_TEMP: dir, GITHUB_REPOSITORY: 'o/r', PR: '4', GIT_CONFIG_NOSYSTEM: '1' } });
  return { dir, r, outputs: readFileSync(out, 'utf8'), head: git(origin, 'rev-parse', 'feature'), main: git(origin, 'rev-parse', 'main'), git: (...a) => git(work, ...a) };
}

test('the mix keeps the PR\'s own head as refs/factory/head and records the target commit it mixed', () => {
  const w = mixWorld({ conflicting: false });
  try {
    assert.equal(w.r.status, 0, w.r.stderr);
    assert.equal(w.git('rev-parse', 'refs/factory/head'), w.head);
    assert.match(w.outputs, new RegExp(`^base=${w.main}$`, 'm'));
    assert.doesNotMatch(w.outputs, /conflict=/);
    // The working tree is the mix: both parents are in it.
    assert.equal(w.git('rev-list', '--parents', '-n', '1', 'HEAD').split(' ').slice(1).sort().join(' '), [w.head, w.main].sort().join(' '));
  } finally { rmSync(w.dir, { recursive: true, force: true }); }
});

test('a mix in conflict says so and fails, the PR\'s head still kept', () => {
  const w = mixWorld({ conflicting: true });
  try {
    assert.equal(w.r.status, 1);
    assert.match(w.outputs, /^conflict=true$/m);
    assert.match(w.r.stdout, /::error::La modification est en conflit avec la version du moment/);
    assert.equal(w.git('rev-parse', 'refs/factory/head'), w.head);
  } finally { rmSync(w.dir, { recursive: true, force: true }); }
});

// Issue #726: the workflow lacking a right is said as such (output denied), never like a passing outage.
test('a mix refused by GitHub for lack of rights fails and says « denied »', () => {
  const w = mixWorld({ conflicting: false, gh: '#!/bin/sh\necho "gh: Resource not accessible by integration (HTTP 403)" >&2\nexit 1\n' });
  try {
    assert.equal(w.r.status, 1);
    assert.match(w.outputs, /^denied=true$/m);
    assert.doesNotMatch(w.outputs, /conflict=/);
  } finally { rmSync(w.dir, { recursive: true, force: true }); }
});

test('a mix that fails on the network or a rate limit is not « denied »', () => {
  for (const err of ['error connecting to api.github.com', 'gh: Server Error (HTTP 502)', 'gh: API rate limit exceeded (HTTP 403)']) {
    const w = mixWorld({ conflicting: false, gh: `#!/bin/sh\necho "${err}" >&2\nexit 1\n` });
    try {
      assert.notEqual(w.r.status, 0, err);
      assert.doesNotMatch(w.outputs, /denied=/, err);
      assert.doesNotMatch(w.outputs, /conflict=/, err);
    } finally { rmSync(w.dir, { recursive: true, force: true }); }
  }
});

// Issue #754: on the dev server, a checks job first makes sure its disk has room. A full disk then fails this step,
// which the relay reads as « le disque du serveur de dev est plein » (lib/stuck.mjs), never as red checks.
test('the checks job first checks the dev server has 1 GB free, on the dev server only', () => {
  const steps = job('checks').split('\n    steps:\n')[1].split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const first = steps.split('\n      - ')[0].replace(/^\s*- /, '');
  assert.equal(/name: '?([^'\n]+?)'?\n/.exec(first)?.[1], DISK_STEP, first);
  assert.match(first, /if: runner\.environment == 'self-hosted'\n/);
  assert.match(first, /df -Pk \. \| awk 'NR==2 \{ exit \(\$4 < 1048576\) \}'/);
  assert.doesNotMatch(first, /uses:|secrets\.|github\.token/);
});

// Issue #980: GitHub refuses to start a project's run (startup_failure) when its factory.yml passes by name a secret
// that relay.yml does not declare, or misses a required one. A secret accepted once stays accepted: only add here.
const ACCEPTED_SECRETS = ['FACTORY_ROUTINE_URL', 'FACTORY_ROUTINE_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'NTFY_TOPIC'];

test('every secret the relay ever accepted is still accepted, and none is required', () => {
  const block = /^    secrets:\n((?:(?: {5,}.*)?\n)*)/m.exec(yml);
  assert.ok(block, 'on.workflow_call.secrets');
  const declared = [...block[1].matchAll(/^      ([A-Za-z_]\w*):/gm)].map((m) => m[1]);
  assert.deepEqual([...declared].sort(), [...ACCEPTED_SECRETS].sort());
  const optional = block[1].match(/^        required: false$/gm) ?? [];
  assert.equal(optional.length, declared.length, 'a required secret stops every project that does not have it');
});

test('the retired ntfy secret is accepted but never read', () => {
  assert.doesNotMatch(yml, /secrets\.NTFY_TOPIC|secrets\[/);
});
