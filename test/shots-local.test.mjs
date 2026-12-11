// Issue #735, scope check: at the « Préparer » level of the « GitHub Actions » engine the agent may not push. The
// prototype variants of the questions (agent/stages/grilling.md, step 3 bis) are then committed on the local assets
// branch only (`publish --local`); the factory's documents save publishes them at the end of the run, at the very
// paths the table already links to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publish, ASSETS_BRANCH } from '../agent/scripts/shots.mjs';

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main'];
const git = (cwd, ...args) => execFileSync('git', [...ID, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

// A project on « GitHub » (a local bare repository behind its github.com address), with or without an assets branch.
function project({ assets = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'shots-local-'));
  const remote = join(dir, 'remote.git');
  git(dir, 'init', '-q', '--bare', remote);
  const seed = join(dir, 'seed');
  git(dir, 'clone', '-q', remote, seed);
  writeFileSync(join(seed, 'a.txt'), 'a\n'); git(seed, 'add', '-A'); git(seed, 'commit', '-qm', 'a'); git(seed, 'push', '-q', 'origin', 'HEAD:main');
  if (assets) {
    git(seed, 'switch', '-q', '--orphan', ASSETS_BRANCH);
    mkdirSync(join(seed, 'pr-3/old/compare'), { recursive: true });
    writeFileSync(join(seed, 'pr-3/old/compare/x.png'), PNG); git(seed, 'add', '-A'); git(seed, 'commit', '-qm', 'old'); git(seed, 'push', '-q', 'origin', `HEAD:${ASSETS_BRANCH}`);
  }
  const agent = join(dir, 'agent');
  git(dir, 'clone', '-q', remote, agent);
  git(agent, 'config', 'remote.origin.url', 'https://github.com/phoibe/app.git');
  git(agent, 'config', `url.${remote}.insteadOf`, 'https://github.com/phoibe/app.git');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['commit.gpgsign', 'false']]) git(agent, 'config', k, v);
  const after = join(dir, 'after');
  mkdirSync(after);
  for (const f of ['variante-1--desktop.png', 'variante-2--desktop.png']) writeFileSync(join(after, f), PNG);
  return { dir, remote, agent, after };
}
// The images compose would make, without a browser: the captures as they are.
const composeImpl = async ({ after, out, only }) => {
  mkdirSync(out, { recursive: true });
  for (const f of only) writeFileSync(join(out, f), PNG);
  return { framed: [] };
};
const remoteTip = (p) => { try { return git(p.remote, 'rev-parse', '-q', '--verify', `refs/heads/${ASSETS_BRANCH}`); } catch { return null; } };

for (const assets of [true, false]) {
  test(`publish --local commits the images on the local assets branch, pushes nothing, and links where they will be (${assets ? 'branch exists' : 'first images'})`, async () => {
    const p = project({ assets });
    const before = remoteTip(p);
    const table = await publish({ pr: 7, after: p.after, local: true, cwd: p.agent, composeImpl });
    assert.equal(remoteTip(p), before, 'nothing pushed');
    const files = git(p.agent, 'diff', '--name-only', assets ? `origin/${ASSETS_BRANCH}` : '4b825dc642cb6eb9a060e54bf8d69288fbee4904', `refs/heads/${ASSETS_BRANCH}`).split('\n');
    assert.ok(files.length === 2 && files.every((f) => /^pr-7\/[^/]+\/compare\/variante-[12]--desktop\.png$/.test(f)), files.join(', '));
    for (const f of files) assert.ok(table.includes(`https://github.com/phoibe/app/blob/${ASSETS_BRANCH}/${f}?raw=true`), f);
    assert.equal(git(p.agent, 'worktree', 'list').split('\n').length, 1, 'no worktree left');
  });
}

test('a second publish --local in the same run keeps the first images', async () => {
  const p = project();
  await publish({ pr: 7, after: p.after, local: true, cwd: p.agent, composeImpl });
  const second = join(p.dir, 'after2');
  mkdirSync(second);
  writeFileSync(join(second, 'menu--mobile.png'), PNG);
  await publish({ pr: 7, after: second, local: true, cwd: p.agent, composeImpl });
  const files = git(p.agent, 'diff', '--name-only', `origin/${ASSETS_BRANCH}`, `refs/heads/${ASSETS_BRANCH}`).split('\n');
  assert.equal(files.length, 3, files.join(', '));
});
