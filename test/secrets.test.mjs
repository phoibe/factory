// Issue #902: the « Recherche de secrets » on the lines a change adds, for every project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findSecrets, NOT_A_SECRET } from '../scripts/lib/secrets.mjs';
import { secretsResult } from '../scripts/checks.mjs';
import { createRelay, readSecrets } from '../scripts/relay.mjs';
import { toJobOutput } from '../scripts/lib/job-output.mjs';
import { L } from '../scripts/lib/labels.mjs';

// Fake secrets are built here, never written whole: this file must not trip the search itself.
const AWS = 'AKIA' + 'Q'.repeat(4) + '7'.repeat(12);
const GH = 'gh' + 'p_' + 'a1B2'.repeat(9);
const PEM = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
const PWD = 'Hunter' + '2Hunter2!';

const diff = (file, start, lines) => [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, `@@ -1,0 +${start},${lines.length} @@`, ...lines].join('\n');

test('a key added by the change is found with its file and line, never its value', () => {
  const text = [
    diff('src/app.js', 10, ['+const a = 1;', `+const key = '${AWS}';`]),
    diff('config/deploy.yml', 3, [`+token: ${GH}`]),
    diff('keys/id_rsa', 1, [`+${PEM}`]),
    diff('src/db.js', 5, [`+const password = "${PWD}";`]),
  ].join('\n');
  const found = findSecrets(text);
  assert.deepEqual(found.map(({ file, line }) => ({ file, line })), [
    { file: 'src/app.js', line: 11 }, { file: 'config/deploy.yml', line: 3 }, { file: 'keys/id_rsa', line: 1 }, { file: 'src/db.js', line: 5 },
  ]);
  for (const f of found) for (const v of [AWS, GH, PEM, PWD]) assert.ok(!JSON.stringify(f).includes(v), 'no value kept');
});

test('removed lines, context and placeholders are no secrets', () => {
  const text = [
    `diff --git a/a.js b/a.js`, `--- a/a.js`, `+++ b/a.js`, `@@ -3,1 +3,4 @@`,
    `-const key = '${AWS}';`,
    `+const password = process.env.DB_PASSWORD;`,
    `+const secret = "\${SECRET_VALUE}";`,
    `+const apiKey = '<your-api-key>';`,
    `+const label = 'password';`,
  ].join('\n');
  assert.deepEqual(findSecrets(text), []);
});

test('a line marked « pas un secret » is left alone, the next one is not', () => {
  const text = diff('test/a.test.js', 1, [`+const fake = '${AWS}'; // ${NOT_A_SECRET}: example key`, `+const real = '${AWS}';`]);
  assert.deepEqual(findSecrets(text).map((f) => f.line), [2]);
});

test('a new file deleted from the change or a binary file never breaks the search', () => {
  const text = ['diff --git a/x.png b/x.png', 'Binary files /dev/null and b/x.png differ', 'diff --git a/gone.js b/gone.js', '--- a/gone.js', '+++ /dev/null', '@@ -1,1 +0,0 @@', `-${AWS}`].join('\n');
  assert.deepEqual(findSecrets(text), []);
});

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'secrets-'));
  const git = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  git('init', '-q');
  writeFileSync(join(dir, 'old.js'), `const old = '${AWS}';\n`);
  git('add', '.'); git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  return { dir, git, base };
}

test('the check reads only the lines the change adds', () => {
  const { dir, git, base } = repo();
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src/new.js'), `// hello\nconst k = '${GH}';\n`);
  git('add', '.'); git('commit', '-qm', 'change');
  const r = secretsResult(dir, base, 'HEAD');
  assert.equal(r.status, 'fail');
  assert.deepEqual(r.found, [{ file: 'src/new.js', line: 2 }], 'the old key of the base is not the change\'s');
  assert.ok(!JSON.stringify(r).includes(GH));
});

test('a change without secrets passes, and no starting point skips the check', () => {
  const { dir, git, base } = repo();
  writeFileSync(join(dir, 'b.js'), 'const b = 2;\n');
  git('add', '.'); git('commit', '-qm', 'change');
  assert.equal(secretsResult(dir, base, 'HEAD').status, 'pass');
  assert.equal(secretsResult(dir, null, 'HEAD').status, 'skipped');
});

test('the relay reads the checks job\'s findings as fixed-form data only', () => {
  assert.deepEqual(readSecrets(toJobOutput(JSON.stringify([{ file: 'a`@b <x>.js', line: 3 }]))), [{ file: "a'b &lt;x&gt;.js", line: 3 }]);
  for (const bad of ['', 'nope', toJobOutput('{"file":"a"}'), toJobOutput('[{"file":"a","line":-1}]'), toJobOutput('[{"file":3,"line":1}]')]) assert.deepEqual(readSecrets(bad), [], bad);
  assert.equal(readSecrets(toJobOutput(JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ file: 'f', line: i + 1 }))))).length, 20);
});

function world(isPrivate) {
  const pr = { number: 10, body: 'Closes #1', head: { sha: 'abc', ref: 'claude/issue-1-x' }, base: { ref: 'main' }, labels: [L.checks], state: 'open' };
  const issues = [{ number: 1, labels: [L.feature, L.building] }, { number: 10, labels: pr.labels, pull_request: {} }];
  const calls = [];
  const find = (n) => (n === 10 ? pr : issues.find((i) => i.number === n));
  const labelsOf = (n) => find(n)?.labels || [];
  const gh = {
    calls,
    getIssue: async (n) => { const i = find(n); return i && { state: 'open', ...i, labels: labelsOf(n).map((name) => ({ name })) }; },
    updateIssue: async (n, fields) => { Object.assign(find(n), fields); },
    getRepo: async () => ({ default_branch: 'main', private: isPrivate }),
    getPr: async (n) => (n === 10 ? pr : undefined),
    listPrFiles: async () => [{ filename: 'src/new.js', status: 'added' }],
    listPulls: async () => [pr],
    listClosedPulls: async () => [],
    listIssues: async ({ labels }) => issues.filter((i) => labelsOf(i.number).includes(labels)).map((i) => ({ ...i, labels: labelsOf(i.number).map((name) => ({ name })) })),
    listOpenIssues: async () => issues.map((i) => ({ ...i, state: 'open', labels: labelsOf(i.number).map((name) => ({ name })) })),
    listComments: async () => [],
    listEvents: async () => [],
    comment: async (n, body) => calls.push(['comment', n, body]),
    addLabels: async (n, ls) => { calls.push(['add', n, ...ls]); },
    removeLabel: async (n, l) => { calls.push(['remove', n, l]); },
    merge: async (n) => calls.push(['merge', n]),
  };
  return { gh, pr };
}

for (const [isPrivate, advice] of [[false, /changez cette clé ou ce mot de passe/i], [true, /retire[rz]? (-la )?du code/i]]) {
  test(`a secret found blocks the change with its file, line and the advice of a ${isPrivate ? 'private' : 'public'} project`, async () => {
    const w = world(isPrivate);
    const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: true, screenshots: false }, review: { maxLoops: 3 }, checks: {} };
    const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', FACTORY_ROUTINE_TOKEN: 'tok' };
    const fetchImpl = async () => ({ ok: true, json: async () => ({}) });
    const relay = createRelay({ gh: w.gh, repo: 'r', config, env, fetchImpl, log: () => {} });
    await relay.report({ result: 'failure', pr: 10, sha: 'abc', secrets: [{ file: 'src/new.js', line: 2 }] });
    assert.ok(!w.gh.calls.some((c) => c[0] === 'merge'), 'never merged');
    const said = w.gh.calls.filter((c) => c[0] === 'comment').map((c) => c[2]).join('\n');
    assert.match(said, /src\/new\.js/);
    assert.match(said, /ligne 2/);
    assert.match(said, advice);
    if (isPrivate) assert.doesNotMatch(said, /changez cette clé/i);
  });
}

test('the search is a setting like the other checks, on by default', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.equal(JSON.parse(read('defaults/factory.config.json')).checks.secrets, true);
  assert.ok(JSON.parse(read('schema/factory.config.schema.json')).properties.checks.properties.secrets);
  assert.match(read('panel/screen-rules.mjs'), /\['secrets', '/);
});

test('an added line starting with « ++ » is content, never a file name', () => {
  const text = ['diff --git a/c.md b/c.md', '--- a/c.md', '+++ b/c.md', '@@ -0,0 +1,2 @@', `+++ ${AWS}`, `+password = "${PWD}"`].join('\n');
  assert.deepEqual(findSecrets(text).map(({ file, line }) => ({ file, line })), [{ file: 'c.md', line: 1 }, { file: 'c.md', line: 2 }]);
});

test('a file name with a space keeps no trailing tab, an escaped template is a placeholder', () => {
  const text = diff('my file.js', 1, [`+const key = '${AWS}';`, '+const secret = "\\${SECRET_VALUE}";']).replace('+++ b/my file.js', '+++ b/my file.js\t'); // factory-not-a-secret: an escaped template, test data
  assert.deepEqual(findSecrets(text).map(({ file, line }) => ({ file, line })), [{ file: 'my file.js', line: 1 }]);
});
