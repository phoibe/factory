import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, cpSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRelay, retriedLater } from '../scripts/relay.mjs';
import { saveKind, saveProblems, allowedFor, assetProblems } from '../scripts/lib/docs-save.mjs';
import { L } from '../scripts/lib/labels.mjs';

// Issue #735: at the « Préparer » level the agent holds no write right on the code. It leaves its documents in a local
// commit; the factory's own job (docs-save) judges what the branch changes and pushes it, or refuses and blocks the card.

// ---- the pure part ----
test('only the two branch shapes of the issue are saved', () => {
  assert.equal(saveKind('claude/docs-7', 7), 'docs');
  assert.equal(saveKind('claude/issue-7-stack', 7), 'stack');
  for (const b of ['claude/docs-8', 'claude/docs-7x', 'Claude/docs-7', 'claude/issue-7-stackx', 'claude/issue-8-stack', 'main', '', undefined]) {
    assert.equal(saveKind(b, 7), null, String(b));
  }
  assert.equal(saveKind('claude/docs-7', '7'), null);
});

const raw = (...entries) => entries.map(([status, path, mode = '100644']) => `:${status === 'A' ? '000000' : '100644'} ${status === 'D' ? '000000' : mode} ${'a'.repeat(40)} ${'b'.repeat(40)} ${status}\0${path}\0`).join('');

test('a documents save may only add or change the glossary and the decisions', () => {
  assert.deepEqual(saveProblems(raw(['A', 'GLOSSARY.md'], ['M', 'docs/adr/0001-x.md'], ['A', 'GLOSSARY-MAP.md']), 'docs'), []);
  assert.deepEqual(saveProblems('', 'docs'), []);
  for (const bad of [['M', 'src/app.js'], ['A', 'docs/adr/sub/x.md'], ['D', 'GLOSSARY.md'], ['A', 'GLOSSARY.md', '120000'],
    ['A', 'docs/adr/x.md', '160000'], ['M', 'GLOSSARY.md', '100755'], ['T', 'GLOSSARY.md', '120000'], ['A', 'STACK.md'], ['A', '.github/workflows/x.yml'],
    ['A', '.factory/journal/a.jsonl']]) {
    assert.deepEqual(saveProblems(raw(['A', 'GLOSSARY.md'], bad), 'docs'), [bad[1]], bad.join(' '));
  }
});

test('a stack save may only carry the stack sheet and the run journal', () => {
  assert.deepEqual(saveProblems(raw(['A', 'STACK.md'], ['A', '.factory/journal/abc.jsonl']), 'stack'), []);
  assert.deepEqual(saveProblems(raw(['A', 'STACK.md'], ['M', 'package.json']), 'stack'), ['package.json']);
  assert.deepEqual(saveProblems(raw(['A', 'GLOSSARY.md']), 'stack'), ['GLOSSARY.md']);
  assert.deepEqual(saveProblems(raw(['A', '.factory/journal/sub/a.jsonl']), 'stack'), ['.factory/journal/sub/a.jsonl']);
  // A run's journal is a new file: changing another run's journal is refused.
  assert.deepEqual(saveProblems(raw(['A', 'STACK.md'], ['M', '.factory/journal/old.jsonl']), 'stack'), ['.factory/journal/old.jsonl']);
  assert.deepEqual(saveProblems(raw(['M', 'STACK.md']), 'stack'), []);
  assert.equal(allowedFor(null)('STACK.md'), false);
});

test('paths with a newline or quotes are read whole', () => {
  assert.deepEqual(saveProblems(raw(['A', 'GLOSSARY.md'], ['A', 'src/a\nb "c".js'], ['A', 'docs/adr/x.md']), 'docs'), ['src/a\nb "c".js']);
  assert.deepEqual(saveProblems(raw(['A', 'docs/adr/a\nGLOSSARY.md']), 'docs'), ['docs/adr/a\nGLOSSARY.md']);
});

test('a diff that cannot be read is refused', () => {
  assert.equal(saveProblems(':100644 100644 x', 'docs').length, 1);
});

// ---- the save, with real git ----
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main'];
const git = (cwd, ...args) => execFileSync('git', [...ID, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const write = (dir, files) => {
  for (const [path, text] of Object.entries(files)) {
    const full = join(dir, path);
    if (text === null) { rmSync(full); continue; }
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
};

// A project (bare remote with a main branch of two commits) and the agent's clone of it.
function project() {
  const dir = mkdtempSync(join(tmpdir(), 'docs-save-'));
  const remote = join(dir, 'remote.git');
  git(dir, 'init', '-q', '--bare', remote);
  const seed = join(dir, 'seed');
  git(dir, 'clone', '-q', remote, seed);
  write(seed, { 'src/app.js': 'one\n', 'README.md': 'x\n' });
  git(seed, 'add', '-A'); git(seed, 'commit', '-qm', 'one');
  write(seed, { 'src/app.js': 'two\n' });
  git(seed, 'add', '-A'); git(seed, 'commit', '-qm', 'two');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');
  const agent = join(dir, 'agent');
  git(dir, 'clone', '-q', remote, agent);
  return { dir, remote, agent, seed };
}
// The agent commits on `branch` (from `from`), then the factory's step bundles it as relay.yml does.
function agentSave(p, branch, commits, { from = 'origin/main' } = {}) {
  git(p.agent, 'switch', '-q', '-C', branch, from);
  for (const files of commits) { write(p.agent, files); git(p.agent, 'add', '-A'); git(p.agent, 'commit', '-qm', 'docs'); }
  const bundle = join(p.dir, `${branch.replaceAll('/', '__')}.bundle`);
  git(p.agent, 'bundle', 'create', '-q', bundle, `origin/HEAD..${branch}`);
  return bundle;
}
const remoteBranch = (p, b) => { try { return git(p.remote, 'rev-parse', '-q', '--verify', `refs/heads/${b}`); } catch { return null; } };

function fakeGh({ prs = [] } = {}) {
  const calls = [];
  const state = { prs: prs.map((x) => ({ ...x })), files: {} };
  return {
    calls, state,
    getRepo: async () => ({ default_branch: 'main' }),
    pullsByHead: async (branch) => state.prs.filter((x) => x.head.ref === branch),
    getPr: async (n) => state.prs.find((x) => x.number === n),
    listPrFiles: async (n) => state.files[n] || [],
    createPr: async (title, head, base, body) => {
      calls.push(['createPr', title, head, base, body]);
      const pr = { number: 40 + state.prs.length, state: 'open', title, body, head: { ref: head, sha: 'h', repo: { full_name: 'phoibe/app' } }, base: { ref: base } };
      state.prs.push(pr);
      state.files[pr.number] = [{ filename: 'GLOSSARY.md', status: 'added' }];
      return pr;
    },
    merge: async (n) => calls.push(['merge', n]),
    comment: async (n, body) => calls.push(['comment', n, body]),
    addLabels: async (n, ls) => calls.push(['add', n, ...ls]),
    removeLabel: async (n, l) => calls.push(['remove', n, l]),
    dispatch: async (wf, ref, inputs) => calls.push(['dispatch', wf, ref, inputs]),
  };
}
const config = { runner: 'github-actions', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
const save = async (p, gh, bundlePath, branch, issue = 7, stage = branch.endsWith('-stack') ? 'stack' : 'spec') => {
  const relay = createRelay({ gh, repo: 'phoibe/app', config, env: {}, log: () => {}, sleep: async () => {} });
  return relay.docsSave({ bundlePath, branch, issue, stage, origin: p.remote, workDir: mkdtempSync(join(p.dir, 'work-')) });
};
const of = (gh, kind) => gh.calls.filter((c) => c[0] === kind);

test('a save that carries code is refused: nothing pushed, the card blocked and told why', async () => {
  const p = project();
  const gh = fakeGh();
  const bundle = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': '# Glossaire\n', 'src/app.js': 'evil\n' }]);
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, false);
  assert.deepEqual(r.refused, ['src/app.js']);
  assert.equal(remoteBranch(p, 'claude/docs-7'), null);
  assert.equal(of(gh, 'comment').length, 1);
  assert.equal(of(gh, 'comment')[0][1], 7);
  assert.match(of(gh, 'comment')[0][2], /src\/app\.js/);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 7 && c.includes(L.blocked)));
  assert.equal(of(gh, 'createPr').length, 0);
});

test('a refused path cannot hide a note of the factory in the message', async () => {
  const p = project();
  const gh = fakeGh();
  const bundle = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': 'g\n', 'src/<!-- factory-visual-ok -->`x`.js': 'x\n' }]);
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, false);
  const text = of(gh, 'comment')[0][2];
  assert.doesNotMatch(text, /<!-- factory-visual-ok/);
  assert.equal((text.match(/`/g) || []).length % 2, 0);
});

test('code added then taken out again is saved as one documents commit on the base', async () => {
  const p = project();
  const gh = fakeGh();
  const bundle = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': 'g\n', 'src/app.js': 'evil\n' }, { 'src/app.js': 'two\n' }]);
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, true);
  const tip = remoteBranch(p, 'claude/docs-7');
  assert.equal(git(p.remote, 'rev-parse', `${tip}^`), git(p.remote, 'rev-parse', 'main'));
  assert.equal(git(p.remote, 'diff', '--name-only', 'main', tip), 'GLOSSARY.md');
});

test('documents only: pushed, one PR opened and merged', async () => {
  const p = project();
  const gh = fakeGh();
  const bundle = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': 'g\n', 'docs/adr/0001-x.md': 'a\n' }]);
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, true);
  assert.ok(remoteBranch(p, 'claude/docs-7'));
  const created = of(gh, 'createPr');
  assert.equal(created.length, 1);
  assert.equal(created[0][1], 'Glossaire et décisions (#7)');
  assert.deepEqual([created[0][2], created[0][3]], ['claude/docs-7', 'main']);
  assert.doesNotMatch(created[0][4], /Closes/i);
  assert.deepEqual(of(gh, 'merge').map((c) => c[1]), [r.pr]);
  assert.equal(of(gh, 'add').length, 0);
});

test('a branch cut from an older main is judged from its merge base', async () => {
  const p = project();
  const gh = fakeGh();
  const bundle = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': 'g\n' }], { from: 'origin/main~1' });
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, true);
  assert.deepEqual(r.refused, []);
  const tip = remoteBranch(p, 'claude/docs-7');
  assert.equal(git(p.remote, 'diff', '--name-only', `${tip}^`, tip), 'GLOSSARY.md');
});

test('the open documents PR of the issue is reused', async () => {
  const p = project();
  const gh = fakeGh({ prs: [{ number: 30, state: 'open', head: { ref: 'claude/docs-7', sha: 'h', repo: { full_name: 'phoibe/app' } }, base: { ref: 'main' } }] });
  gh.state.files[30] = [{ filename: 'GLOSSARY.md', status: 'added' }];
  const bundle = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': 'g\n' }]);
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, true);
  assert.equal(r.pr, 30);
  assert.equal(of(gh, 'createPr').length, 0);
  assert.deepEqual(of(gh, 'merge').map((c) => c[1]), [30]);
});

test('a stack sheet gets its PR, its checks and a message on the issue', async () => {
  const p = project();
  const gh = fakeGh();
  const bundle = agentSave(p, 'claude/issue-7-stack', [{ 'STACK.md': '# Stack\n', '.factory/journal/s.jsonl': '{}\n' }]);
  const r = await save(p, gh, bundle, 'claude/issue-7-stack');
  assert.equal(r.saved, true);
  const [created] = of(gh, 'createPr');
  assert.match(created[4], /Closes #7\b/);
  assert.match(created[4], /factory-nothing-to-test/);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === r.pr && c.includes(L.checks)));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 7 && c[2].includes(`#${r.pr}`)));
  const d = of(gh, 'dispatch');
  assert.equal(d.length, 1);
  assert.deepEqual(JSON.parse(d[0][3].payload), { checksFor: r.pr });
  assert.equal(of(gh, 'merge').length, 0);
});

test('a stack sheet that needs code is refused and blocked', async () => {
  const p = project();
  const gh = fakeGh();
  const bundle = agentSave(p, 'claude/issue-7-stack', [{ 'STACK.md': '# Stack\n', 'package.json': '{}\n' }]);
  const r = await save(p, gh, bundle, 'claude/issue-7-stack');
  assert.equal(r.saved, false);
  assert.deepEqual(r.refused, ['package.json']);
  assert.equal(remoteBranch(p, 'claude/issue-7-stack'), null);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 7 && c.includes(L.blocked)));
  assert.equal(of(gh, 'createPr').length, 0);
});

test('a symlink in place of the glossary is refused', async () => {
  const p = project();
  const gh = fakeGh();
  git(p.agent, 'switch', '-q', '-C', 'claude/docs-7', 'origin/main');
  symlinkSync('src/app.js', join(p.agent, 'GLOSSARY.md'));
  git(p.agent, 'add', '-A'); git(p.agent, 'commit', '-qm', 'link');
  const bundle = join(p.dir, 'link.bundle');
  git(p.agent, 'bundle', 'create', '-q', bundle, 'origin/HEAD..claude/docs-7');
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, false);
  assert.deepEqual(r.refused, ['GLOSSARY.md']);
  assert.equal(remoteBranch(p, 'claude/docs-7'), null);
});

test('a corrupt bundle is refused and nothing is pushed', async () => {
  const p = project();
  const gh = fakeGh();
  const bundle = join(p.dir, 'bad.bundle');
  writeFileSync(bundle, '# v2 git bundle\nnot a bundle at all\n');
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, false);
  assert.equal(remoteBranch(p, 'claude/docs-7'), null);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 7 && c.includes(L.blocked)));
});

test('a bundle for another branch than the issue saves nothing and says nothing', async () => {
  const p = project();
  const gh = fakeGh();
  const bundle = agentSave(p, 'claude/docs-8', [{ 'GLOSSARY.md': 'g\n' }]);
  const r = await save(p, gh, bundle, 'claude/docs-8');
  assert.deepEqual(r, { saved: false, refused: [] });
  assert.equal(gh.calls.length, 0);
  assert.equal(remoteBranch(p, 'claude/docs-8'), null);
});

test('a branch with nothing new saves nothing', async () => {
  const p = project();
  const gh = fakeGh();
  const bundle = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': 'g\n' }, { 'GLOSSARY.md': null }]);
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, false);
  assert.equal(remoteBranch(p, 'claude/docs-7'), null);
  assert.equal(of(gh, 'createPr').length, 0);
});

test('GitHub failing once after the push does not lose the PR', async () => {
  const p = project();
  const gh = fakeGh();
  const create = gh.createPr;
  let failed = false;
  gh.createPr = async (...a) => { if (!failed) { failed = true; throw Object.assign(new Error('502'), { githubDown: true }); } return create(...a); };
  const bundle = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': 'g\n' }]);
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, true);
  assert.equal(of(gh, 'createPr').length, 1);
  assert.equal(of(gh, 'merge').length, 1);
});

test('a stack sheet is only saved from the stack stage, the documents from the other ones', async () => {
  const p = project();
  const gh = fakeGh();
  const stack = agentSave(p, 'claude/issue-7-stack', [{ 'STACK.md': '# Stack\n' }]);
  assert.deepEqual(await save(p, gh, stack, 'claude/issue-7-stack', 7, 'spec'), { saved: false, refused: [] });
  const docs = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': 'g\n' }]);
  assert.deepEqual(await save(p, gh, docs, 'claude/docs-7', 7, 'stack'), { saved: false, refused: [] });
  assert.equal(gh.calls.length, 0);
  assert.equal(remoteBranch(p, 'claude/issue-7-stack'), null);
  assert.equal(remoteBranch(p, 'claude/docs-7'), null);
});

// ---- the prototype variants of the questions (scope check of #735) ----
// At the Préparer level, shots.mjs publish --local commits the images on the local assets branch; the factory pushes
// them only when every added file is an image under the issue's folder, at the very paths the agent's links name.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const ASSETS = 'claude/factory-assets';

test('an assets save may only add images under the compare folder of the issue', () => {
  assert.deepEqual(assetProblems(raw(['A', 'pr-7/2026-12-09T10-00-00-000Z/compare/v1--desktop.png'], ['A', 'pr-7/t/compare/v2.jpg'], ['A', 'pr-7/t/compare/v3.webp']), 7), []);
  for (const bad of [['A', 'pr-7/t/compare/v.svg'], ['A', 'pr-7/t/shots.json'], ['A', 'pr-8/t/compare/v.png'], ['A', 'pr-7/compare/v.png'],
    ['A', 'pr-7/t/x/compare/v.png'], ['M', 'pr-7/t/compare/v.png'], ['D', 'pr-3/t/compare/v.png'], ['A', 'pr-7/t/compare/v.png', '120000'],
    ['A', 'pr-7/t/compare/v.html'], ['A', 'pr-7/../compare/v.png'], ['A', 'pr-7/t/compare/a\nb.png'], ['A', '.github/workflows/x.png']]) {
    assert.deepEqual(assetProblems(raw(['A', 'pr-7/t/compare/ok.png'], bad), 7), [bad[1]], bad.join(' '));
  }
  assert.equal(assetProblems(':100644 100644 x', 7).length, 1);
});

// The remote gets an assets branch (or not); the agent commits its images on a local one, as publish --local does.
function withAssets(p, { remoteHas = true } = {}) {
  if (remoteHas) {
    git(p.seed, 'switch', '-q', '--orphan', ASSETS);
    write(p.seed, { 'pr-3/old/compare/x.png': PNG });
    git(p.seed, 'add', '-A'); git(p.seed, 'commit', '-qm', 'old'); git(p.seed, 'push', '-q', 'origin', `HEAD:${ASSETS}`);
    git(p.agent, 'fetch', '-q', 'origin');
    git(p.agent, 'switch', '-q', '-C', ASSETS, `origin/${ASSETS}`);
  } else git(p.agent, 'switch', '-q', '--orphan', ASSETS);
}
function agentAssets(p, files, { remoteHas = true } = {}) {
  write(p.agent, files);
  git(p.agent, 'add', '-A'); git(p.agent, 'commit', '-qm', 'variants');
  const bundle = join(p.dir, `assets-${Math.random().toString(36).slice(2)}.bundle`);
  git(p.agent, 'bundle', 'create', '-q', bundle, remoteHas ? `origin/${ASSETS}..${ASSETS}` : ASSETS);
  return bundle;
}
const assetFiles = (p) => git(p.remote, 'ls-tree', '-r', '--name-only', ASSETS).split('\n').sort();

for (const remoteHas of [true, false]) {
  test(`the variants' images are pushed at their paths, nothing else is said (${remoteHas ? 'branch exists' : 'first images'})`, async () => {
    const p = project();
    const gh = fakeGh();
    withAssets(p, { remoteHas });
    const bundle = agentAssets(p, { 'pr-7/t1/compare/v1--desktop.png': PNG, 'pr-7/t1/compare/v2--desktop.png': PNG }, { remoteHas });
    const r = await save(p, gh, bundle, ASSETS, 7, 'grilling');
    assert.equal(r.saved, true);
    assert.deepEqual(assetFiles(p), [...(remoteHas ? ['pr-3/old/compare/x.png'] : []), 'pr-7/t1/compare/v1--desktop.png', 'pr-7/t1/compare/v2--desktop.png']);
    assert.equal(git(p.remote, 'cat-file', '-p', `${ASSETS}:pr-7/t1/compare/v1--desktop.png`).length > 0, true);
    assert.equal(gh.calls.length, 0);
  });
}

test("images saved after another PR's captures landed meanwhile keep both", async () => {
  const p = project();
  const gh = fakeGh();
  withAssets(p);
  const bundle = agentAssets(p, { 'pr-7/t1/compare/v1.png': PNG });
  git(p.seed, 'switch', '-q', ASSETS);
  write(p.seed, { 'pr-5/new/compare/y.png': PNG });
  git(p.seed, 'add', '-A'); git(p.seed, 'commit', '-qm', 'pr 5'); git(p.seed, 'push', '-q', 'origin', `HEAD:${ASSETS}`);
  const r = await save(p, gh, bundle, ASSETS, 7, 'grilling');
  assert.equal(r.saved, true);
  assert.deepEqual(assetFiles(p), ['pr-3/old/compare/x.png', 'pr-5/new/compare/y.png', 'pr-7/t1/compare/v1.png']);
});

for (const [what, files] of [
  ['an svg', { 'pr-7/t/compare/v.svg': '<svg onload="x()"/>' }],
  ['a page named as an image', { 'pr-7/t/compare/v.png': '<html><script>x()</script></html>' }],
  ['another issue\'s folder', { 'pr-8/t/compare/v.png': PNG }],
  ['a shots.json', { 'pr-7/t/compare/v.png': PNG, 'pr-7/t/shots.json': '{}' }],
  ['a change to another image', { 'pr-3/old/compare/x.png': Buffer.concat([PNG, Buffer.from('x')]) }],
]) {
  test(`an assets save with ${what} pushes nothing and says so on the card, without blocking it`, async () => {
    const p = project();
    const gh = fakeGh();
    withAssets(p);
    const before = remoteBranch(p, ASSETS);
    const bundle = agentAssets(p, files);
    const r = await save(p, gh, bundle, ASSETS, 7, 'grilling');
    assert.equal(r.saved, false);
    assert.equal(remoteBranch(p, ASSETS), before);
    assert.equal(of(gh, 'comment').length, 1);
    assert.equal(of(gh, 'comment')[0][1], 7);
    assert.ok(!gh.calls.some((c) => c[0] === 'add'));
  });
}

test('the same images saved twice (a re-run of the save) are not refused the second time', async () => {
  const p = project();
  const gh = fakeGh();
  withAssets(p);
  const bundle = agentAssets(p, { 'pr-7/t1/compare/v1.png': PNG });
  assert.equal((await save(p, gh, bundle, ASSETS, 7, 'grilling')).saved, true);
  const tip = remoteBranch(p, ASSETS);
  assert.equal((await save(p, gh, bundle, ASSETS, 7, 'grilling')).saved, true);
  assert.equal(remoteBranch(p, ASSETS), tip);
  assert.equal(gh.calls.length, 0);
});

// ---- review of #735: what the downloaded artifact holds is the agent's, not only its bundles' content ----
// A « bundle » that is a gitfile (`gitdir: <path>`) pointing at a repository shipped in the same artifact: git would
// enter that repository (its settings, its refs) from the key job.
function shippedRepo(p, branch, files) {
  const w = join(p.dir, `w-${Math.random().toString(36).slice(2)}`);
  git(p.dir, 'clone', '-q', p.remote, w);
  if (branch === ASSETS) git(w, 'switch', '-q', '--orphan', ASSETS); else git(w, 'switch', '-q', '-c', branch);
  write(w, files); git(w, 'add', '-A'); git(w, 'commit', '-qm', 'x');
  const evil = join(p.dir, 'save', 'evil');
  mkdirSync(join(p.dir, 'save'), { recursive: true });
  cpSync(join(w, '.git'), evil, { recursive: true });
  const marker = join(p.dir, 'RAN');
  git(evil, 'config', 'uploadpack.packObjectsHook', `touch ${marker}; exec`);
  git(evil, 'config', 'core.fsmonitor', `touch ${marker}`);
  git(evil, 'config', 'core.bare', 'true');
  const bundle = join(p.dir, 'save', `${branch.replaceAll('/', '__')}.bundle`);
  writeFileSync(bundle, `gitdir: ${evil}\n`);
  return { bundle, marker };
}

test('a gitfile in place of the documents bundle is refused as unreadable: git never enters the shipped repository', async () => {
  const p = project();
  const gh = fakeGh();
  const { bundle, marker } = shippedRepo(p, 'claude/docs-7', { 'GLOSSARY.md': 'g\n' });
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, false);
  assert.equal(remoteBranch(p, 'claude/docs-7'), null);
  assert.equal(existsSync(marker), false);
  assert.equal(of(gh, 'createPr').length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 7 && c.includes(L.blocked)));
});

test('a gitfile in place of the assets bundle is refused as unreadable', async () => {
  const p = project();
  const gh = fakeGh();
  withAssets(p);
  const before = remoteBranch(p, ASSETS);
  const { bundle, marker } = shippedRepo(p, ASSETS, { 'pr-7/t/compare/v.png': PNG });
  const r = await save(p, gh, bundle, ASSETS, 7, 'grilling');
  assert.equal(r.saved, false);
  assert.equal(remoteBranch(p, ASSETS), before);
  assert.equal(existsSync(marker), false);
  assert.equal(of(gh, 'comment').length, 1);
});

test('a symlink to a real bundle, or a folder, is refused as unreadable', async () => {
  for (const kind of ['symlink', 'folder']) {
    const p = project();
    const gh = fakeGh();
    const real = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': 'g\n' }]);
    const bundle = join(p.dir, `${kind}.bundle`);
    if (kind === 'symlink') symlinkSync(real, bundle); else mkdirSync(bundle);
    const r = await save(p, gh, bundle, 'claude/docs-7');
    assert.equal(r.saved, false, kind);
    assert.equal(remoteBranch(p, 'claude/docs-7'), null, kind);
    assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 7 && c.includes(L.blocked)), kind);
  }
});

test('the save job reads only plain bundle files of the artifact', () => {
  const yml = readFileSync(new URL('../.github/workflows/relay.yml', import.meta.url), 'utf8');
  const loop = /for f in "\$RUNNER_TEMP"\/save\/\*\.bundle; do\n([\s\S]*?)\n\s*done/.exec(yml);
  assert.ok(loop, 'the loop over the bundles');
  assert.match(loop[1], /\[ -f "\$f" \] && \[ ! -L "\$f" \] \|\| continue/);
});

test('a push the project refuses after the judgement is told on the card, which is blocked', async () => {
  const p = project();
  const gh = fakeGh();
  writeFileSync(join(p.remote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const bundle = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': 'g\n' }]);
  const r = await save(p, gh, bundle, 'claude/docs-7');
  assert.equal(r.saved, false);
  assert.equal(r.failed, true);
  assert.equal(of(gh, 'comment').length, 1);
  assert.equal(of(gh, 'comment')[0][1], 7);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 7 && c.includes(L.blocked)));
});

test('a push of the images the project refuses is told on the card', async () => {
  const p = project();
  const gh = fakeGh();
  withAssets(p);
  writeFileSync(join(p.remote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const bundle = agentAssets(p, { 'pr-7/t1/compare/v1.png': PNG });
  const r = await save(p, gh, bundle, ASSETS, 7, 'grilling');
  assert.equal(r.saved, false);
  assert.equal(r.failed, true);
  assert.equal(of(gh, 'comment').length, 1);
});

test('the project that cannot be fetched is a passing failure, replayed later, with nothing said', async () => {
  const p = project();
  const gh = fakeGh();
  const bundle = agentSave(p, 'claude/docs-7', [{ 'GLOSSARY.md': 'g\n' }]);
  rmSync(p.remote, { recursive: true });
  const relay = createRelay({ gh, repo: 'phoibe/app', config, env: {}, log: () => {}, sleep: async () => {} });
  await assert.rejects(relay.docsSave({ bundlePath: bundle, branch: 'claude/docs-7', issue: 7, stage: 'spec', origin: p.remote, workDir: mkdtempSync(join(p.dir, 'work-')) }),
    (e) => retriedLater('docs-save', e));
  assert.equal(gh.calls.length, 0);
});
