// Issue #735 (ADR 0054): the fallback agent (claude-code-action in a workflow of the factory) runs in one of three jobs
// whose rights are fixed, one per level, never with `id-token` nor `actions: write`, with the workflow's own token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { workflowJobs } from '../scripts/lib/job-families.mjs';
import { RATE_LIMIT_STEP } from '../scripts/relay.mjs';

const dir = new URL('../.github/workflows/', import.meta.url);
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
const read = (f) => readFileSync(new URL(f, dir), 'utf8').replace(/\r\n/g, '\n');
const relay = workflowJobs(read('relay.yml'));
const job = (name) => {
  const j = relay.find((x) => x.name === name);
  assert.ok(j, `job ${name}`);
  return j.body;
};
const LEVEL_JOBS = ['agent-answer', 'agent-prepare', 'agent-build'];

// The job-level `permissions:` map, or null when the job has none (it would inherit the caller's).
function perms(body) {
  const m = /^ {4}permissions:[ \t]*(.*)\n((?: {6}.*\n?)*)/m.exec(body);
  if (!m) return null;
  if (m[1].replace(/#.*$/, '').trim()) return { '*': m[1].replace(/#.*$/, '').trim() };
  return Object.fromEntries(m[2].split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'))
    .map((l) => /^\s+([\w-]+):\s*([\w-]+)/.exec(l)).filter(Boolean).map((x) => [x[1], x[2]]));
}

// What is wrong with a job that runs the agent.
function agentJobProblems(name, body) {
  const problems = [];
  const p = perms(body);
  if (!p) problems.push('no job-level permissions');
  else {
    if (p['*']) problems.push(`permissions: ${p['*']}`);
    if ('id-token' in p) problems.push('id-token');
    if (p.actions === 'write') problems.push('actions: write');
  }
  if (!/^\s+github_token: \$\{\{ github\.token \}\}$/m.test(body)) problems.push('no github_token');
  if (!LEVEL_JOBS.includes(name)) problems.push(`job name ${name}`);
  return problems;
}

test('every job that runs the agent has fixed rights, no id-token, no actions: write, the workflow token', () => {
  let seen = 0;
  for (const f of files) {
    for (const j of workflowJobs(read(f))) {
      if (!/anthropics\/claude-code-action@/.test(j.body)) continue;
      seen += 1;
      assert.deepEqual(agentJobProblems(j.name, j.body), [], `${f}: ${j.name}`);
    }
  }
  assert.equal(seen, 3);
});

test('no job that reads the Claude key may ask for an id-token', () => {
  for (const f of files) {
    for (const j of workflowJobs(read(f))) {
      if (/CLAUDE_CODE_OAUTH_TOKEN/.test(j.body)) assert.doesNotMatch(j.body, /id-token/, `${f}: ${j.name}`);
    }
  }
});

test('the old single agent job is refused by the same rules', () => {
  const old = `    needs: decide
    if: needs.decide.outputs.agent == 'true'
    runs-on: ubuntu-24.04
    timeout-minutes: 120
    permissions:
      contents: write
      issues: write
      pull-requests: write
      id-token: write
      actions: read
    steps:
      - uses: anthropics/claude-code-action@d305b0f28abc435c6c13fb5a49abec683fbfc74f # v1
        with:
          claude_code_oauth_token: \${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
`;
  const problems = agentJobProblems('agent', old);
  assert.ok(problems.includes('id-token'));
  assert.ok(problems.includes('no github_token'));
  assert.ok(problems.includes('job name agent'));
  assert.ok(agentJobProblems('agent-build', old.replace(/ {4}permissions:\n(?: {6}.*\n)+/, '')).includes('no job-level permissions'));
  assert.ok(agentJobProblems('agent-build', old.replace('actions: read', 'actions: write')).includes('actions: write'));
  assert.ok(agentJobProblems('agent-build', old.replace(/ {4}permissions:\n(?: {6}.*\n)+/, '    permissions: write-all\n')).includes('permissions: write-all'));
});

test('each level has exactly its rights', () => {
  assert.deepEqual(perms(job('agent-answer')), { contents: 'read', issues: 'read', 'pull-requests': 'read' });
  assert.deepEqual(perms(job('agent-prepare')), { contents: 'read', issues: 'write', 'pull-requests': 'read' });
  assert.deepEqual(perms(job('agent-build')), { contents: 'write', issues: 'write', 'pull-requests': 'write', actions: 'read' });
});

// Review of #735: one label put by a deceived answer agent (issues: write) was enough to start a build.
test('answer level: no write right at all', () => {
  const p = perms(job('agent-answer'));
  assert.ok(p && Object.keys(p).length > 0);
  for (const [k, v] of Object.entries(p)) assert.ok(['read', 'none'].includes(v), `${k}: ${v}`);
});

const cond = (name) => /^ {4}if: (.*)$/m.exec(job(name))?.[1];
test('one agent job runs for each decided level, the lowest for an unknown one', () => {
  assert.equal(cond('agent-build'), "needs.decide.outputs.agent == 'true' && needs.decide.outputs.agentLevel == 'build'");
  assert.equal(cond('agent-prepare'), "needs.decide.outputs.agent == 'true' && needs.decide.outputs.agentLevel == 'prepare'");
  assert.equal(cond('agent-answer'), "needs.decide.outputs.agent == 'true' && needs.decide.outputs.agentLevel != 'build' && needs.decide.outputs.agentLevel != 'prepare'");
  // The three conditions, read as what they compare: exactly one holds for each value.
  const holds = (c, level) => c.split(' && ').slice(1).every((part) => {
    const [, op, v] = /agentLevel (==|!=) '(\w+)'/.exec(part);
    return op === '==' ? level === v : level !== v;
  });
  for (const level of ['', 'answer', 'prepare', 'build', 'zzz']) {
    assert.equal(LEVEL_JOBS.filter((n) => holds(cond(n), level)).length, 1, level);
  }
  assert.match(read('relay.yml'), /^ {6}agentLevel: \$\{\{ steps\.relay\.outputs\.agentLevel \}\}$/m);
});

const LEVEL_LINE = /^ {12}Niveau de droits de ce run : .*\n/m;
const SAVE_STEPS = /\n {6}# The documents of this run[\s\S]*$/;
const ANSWER_STEPS = /\n {6}# The answer of this run[\s\S]*$/;
test('the three agent jobs run the same steps but for their level line and the save of the documents', () => {
  // The comments above the next job (two-space indent) are part of a job's text: taken out first.
  const steps = (name) => job(name).slice(job(name).indexOf('    steps:')).replace(/^ {2}#.*\n?/gm, '').replace(LEVEL_LINE, '').replace(SAVE_STEPS, '\n').replace(ANSWER_STEPS, '\n').trimEnd();
  assert.equal(steps('agent-answer'), steps('agent-build'));
  assert.equal(steps('agent-prepare'), steps('agent-build'));
  for (const name of LEVEL_JOBS) {
    assert.match(job(name), LEVEL_LINE, name);
    assert.match(LEVEL_LINE.exec(job(name))[0], /n'essaie aucun autre chemin/, name);
    assert.equal(/^ {4}runs-on: (.*)$/m.exec(job(name))[1], 'ubuntu-24.04');
  }
  assert.doesNotMatch(job('agent-answer'), SAVE_STEPS);
  assert.doesNotMatch(job('agent-build'), SAVE_STEPS);
  assert.doesNotMatch(job('agent-prepare'), ANSWER_STEPS);
  assert.doesNotMatch(job('agent-build'), ANSWER_STEPS);
});

test('the prepare job bundles the documents branches but runs no factory script', () => {
  const prep = job('agent-prepare');
  assert.match(prep, SAVE_STEPS);
  assert.doesNotMatch(prep, /\.factory-src/);
  assert.match(prep, /git bundle create/);
  assert.match(prep, /claude\/docs-\$issue/);
  assert.match(prep, /claude\/issue-\$issue-stack/);
  assert.match(prep, /actions\/upload-artifact@[0-9a-f]{40} # v\d/);
});

test('the save of the documents is a key job the agent never touches', () => {
  const save = job('docs-save');
  assert.doesNotMatch(save, /claude-code-action/);
  assert.doesNotMatch(save, /CLAUDE_CODE_OAUTH_TOKEN/);
  for (const checkout of save.split('- uses: ').filter((s) => s.startsWith('actions/checkout@'))) {
    assert.match(checkout, /repository: phoibe\/factory/);
  }
  assert.match(save, /needs: \[decide, agent-prepare\]/);
  assert.equal(cond('docs-save'), "always() && needs.decide.outputs.agent == 'true' && needs.decide.outputs.agentLevel == 'prepare'");
  assert.match(save, /node \.factory-src\/scripts\/relay\.mjs docs-save --bundle /);
  const at = save.indexOf('relay.mjs docs-save');
  assert.ok(save.indexOf(RATE_LIMIT_STEP, at) > at);
  assert.equal(/^ {4}runs-on: (.*)$/m.exec(save)[1], "${{ vars.FACTORY_RUNS_ON_KEYS && fromJSON(vars.FACTORY_RUNS_ON_KEYS) || 'ubuntu-24.04' }}");
});

test('the end of the run waits for every agent job and the saves', () => {
  assert.match(job('release'), /needs: \[decide, agent-answer, agent-prepare, agent-build, docs-save, answer-save\]/);
});

// Review of #735: the answer agent writes nothing on GitHub; its answer goes in a file of its artifact, posted by a key job.
test('the answer job hands its answer over as an artifact, and runs no factory script', () => {
  const answer = job('agent-answer');
  assert.match(answer, ANSWER_STEPS);
  assert.doesNotMatch(answer, /\.factory-src/);
  assert.match(answer, /actions\/upload-artifact@[0-9a-f]{40} # v\d/);
  assert.match(answer, /name: factory-answer\n/);
  assert.match(answer, /path: \$\{\{ runner\.temp \}\}\/answer\/\n/);
  assert.match(LEVEL_LINE.exec(answer)[0], /\$RUNNER_TEMP\/answer\/answer\.md/);
});

test('the answer is posted by a key job the agent never touches, on the issue of the payload', () => {
  const save = job('answer-save');
  assert.doesNotMatch(save, /claude-code-action/);
  assert.doesNotMatch(save, /CLAUDE_CODE_OAUTH_TOKEN/);
  for (const checkout of save.split('- uses: ').filter((s) => s.startsWith('actions/checkout@'))) {
    assert.match(checkout, /repository: phoibe\/factory/);
  }
  assert.match(save, /needs: \[decide, agent-answer\]/);
  assert.equal(cond('answer-save'), "always() && needs.decide.outputs.agent == 'true' && needs.decide.outputs.agentLevel != 'build' && needs.decide.outputs.agentLevel != 'prepare'");
  assert.deepEqual(perms(save), { contents: 'read', issues: 'write' });
  assert.match(save, /name: factory-answer\n/);
  assert.match(save, /node \.factory-src\/scripts\/relay\.mjs answer-save --dir /);
  assert.match(save, /PAYLOAD: \$\{\{ needs\.decide\.outputs\.payload \}\}/);
  const at = save.indexOf('relay.mjs answer-save');
  assert.ok(save.indexOf(RATE_LIMIT_STEP, at) > at);
  assert.equal(/^ {4}runs-on: (.*)$/m.exec(save)[1], "${{ vars.FACTORY_RUNS_ON_KEYS && fromJSON(vars.FACTORY_RUNS_ON_KEYS) || 'ubuntu-24.04' }}");
});

test("the prepare job's bundle of a documents branch is one the save can read", async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync, readdirSync: ls } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const prep = job('agent-prepare');
  const at = prep.indexOf('- name: Bundle the documents');
  const run = prep.slice(prep.indexOf('run: |', at) + 'run: |'.length).split('\n').slice(1);
  const script = run.slice(0, run.findIndex((l) => l.trim() && !l.startsWith(' '.repeat(10)))).map((l) => l.slice(10)).join('\n');
  const dir = mkdtempSync(join(tmpdir(), 'bundle-'));
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8' }).trim();
  git(dir, 'init', '-q', '--bare', 'remote.git');
  git(dir, 'clone', '-q', 'remote.git', 'w');
  const w = join(dir, 'w');
  writeFileSync(join(w, 'a.txt'), 'a\n'); git(w, 'add', '-A'); git(w, 'commit', '-qm', 'a'); git(w, 'push', '-q', 'origin', 'HEAD:main'); git(w, 'fetch', '-q');
  git(w, 'switch', '-q', '-c', 'claude/docs-7');
  writeFileSync(join(w, 'GLOSSARY.md'), 'g\n'); git(w, 'add', '-A'); git(w, 'commit', '-qm', 'g');
  git(w, 'switch', '-q', '-c', 'claude/issue-7-stack', 'origin/main'); // nothing new on it: no bundle
  const temp = join(dir, 'tmp');
  execFileSync('bash', ['-e', '-c', script], { cwd: w, env: { ...process.env, RUNNER_TEMP: temp, RUN_JSON: '{"stage":"spec","issue":7}', DEFAULT_BRANCH: 'main' } });
  assert.deepEqual(ls(join(temp, 'save')), ['claude__docs-7.bundle']);
  assert.match(git(w, 'bundle', 'list-heads', join(temp, 'save', 'claude__docs-7.bundle')), /refs\/heads\/claude\/docs-7$/);
  // A payload without an issue number bundles nothing.
  const temp2 = join(dir, 'tmp2');
  execFileSync('bash', ['-e', '-c', script], { cwd: w, env: { ...process.env, RUNNER_TEMP: temp2, RUN_JSON: '{"stage":"spec","issue":"7; rm -rf /"}', DEFAULT_BRANCH: 'main' } });
  assert.deepEqual(ls(join(temp2, 'save')), []);
});

// Scope check of #735: the end of the run learns from decide which PRs the card had (to tell what the agent pushed),
// and from the three agent jobs whether the agent failed (then only its locks are freed and its cards replayed).
test('release gets the heads decide noted and the result of every agent job', () => {
  assert.match(job('decide'), /^\s+heads: \$\{\{ steps\.relay\.outputs\.heads \}\}$/m);
  const body = job('release');
  assert.match(body, /^\s+HEADS: \$\{\{ needs\.decide\.outputs\.heads \}\}$/m);
  const result = /^\s+AGENT_RESULT: (.*)$/m.exec(body)?.[1] || '';
  for (const name of LEVEL_JOBS) assert.ok(result.includes(`\${{ needs.${name}.result }}`), name);
});

// Scope check of #735: at the Préparer level the prototype variants of the questions are committed on the local assets
// branch (shots.mjs publish --local). The prepare job bundles the commits the remote does not have yet.
test("the prepare job bundles the agent's new commits of the assets branch", async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync, mkdirSync, readdirSync: ls } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const prep = job('agent-prepare');
  const at = prep.indexOf('- name: Bundle the documents');
  const run = prep.slice(prep.indexOf('run: |', at) + 'run: |'.length).split('\n').slice(1);
  const script = run.slice(0, run.findIndex((l) => l.trim() && !l.startsWith(' '.repeat(10)))).map((l) => l.slice(10)).join('\n');
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const img = (w, path) => { mkdirSync(join(w, path, '..'), { recursive: true }); writeFileSync(join(w, path), 'png'); git(w, 'add', '-A'); git(w, 'commit', '-qm', path); };
  for (const remoteHas of [true, false]) {
    const dir = mkdtempSync(join(tmpdir(), 'bundle-assets-'));
    git(dir, 'init', '-q', '--bare', 'remote.git');
    git(dir, 'clone', '-q', 'remote.git', 'w');
    const w = join(dir, 'w');
    writeFileSync(join(w, 'a.txt'), 'a\n'); git(w, 'add', '-A'); git(w, 'commit', '-qm', 'a'); git(w, 'push', '-q', 'origin', 'HEAD:main');
    if (remoteHas) {
      git(w, 'switch', '-q', '--orphan', 'claude/factory-assets');
      img(w, 'pr-3/old/compare/x.png');
      git(w, 'push', '-q', 'origin', 'claude/factory-assets');
      git(w, 'fetch', '-q');
    } else git(w, 'switch', '-q', '--orphan', 'claude/factory-assets');
    img(w, 'pr-7/t/compare/v1.png');
    git(w, 'switch', '-q', 'main');
    const temp = join(dir, 'tmp');
    execFileSync('bash', ['-e', '-c', script], { cwd: w, env: { ...process.env, RUNNER_TEMP: temp, RUN_JSON: '{"stage":"grilling","issue":7}', DEFAULT_BRANCH: 'main' } });
    assert.deepEqual(ls(join(temp, 'save')), ['claude__factory-assets.bundle'], String(remoteHas));
    const bundle = join(temp, 'save', 'claude__factory-assets.bundle');
    assert.match(git(w, 'bundle', 'list-heads', bundle), /refs\/heads\/claude\/factory-assets$/);
    // Only the agent's commit travels: the remote's are prerequisites.
    const verify = git(w, 'bundle', 'verify', bundle);
    assert.equal(/requires/.test(verify) || /prerequisite/.test(verify), remoteHas, verify);
  }
});
