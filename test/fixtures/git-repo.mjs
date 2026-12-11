// A throwaway git repository for the merge guard tests (issue #731). The base branch is simulated without a remote:
// a local branch `base` and refs/remotes/origin/main moved by hand each time « the base moves ».
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
};

export function repo() {
  const cwd = mkdtempSync(join(tmpdir(), 'merge-guard-'));
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  // What the tests hand to mergeFindings: quiet, like the hook's own git.
  const g = (args) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const write = (path, text) => { mkdirSync(dirname(join(cwd, path)), { recursive: true }); writeFileSync(join(cwd, path), text); };
  const commit = (msg) => { git('add', '-A'); git('commit', '-q', '-m', msg); return git('rev-parse', 'HEAD').trim(); };
  git('init', '-q', '-b', 'work');
  return { cwd, git, g, write, commit };
}

export const SHARED = Array.from({ length: 10 }, (_, i) => `const a${i + 1} = ${i + 1};`);
export const text = (lines) => lines.join('\n') + '\n';

// The common start: base has shared.js, other.js and the specs index; `work` forks, changes shared.js line 2 and adds
// feature.js; then base changes other.js, adds a line at the end of shared.js and changes the specs index.
// With `conflict`, base also changes line 2 of shared.js.
export function scenario({ conflict = false } = {}) {
  const r = repo();
  r.write('shared.js', text(SHARED));
  r.write('other.js', 'o1\n');
  r.write('docs/specs/README.md', 'index v1\n');
  r.commit('init');
  r.git('branch', 'base');
  const workShared = SHARED.map((l, i) => (i === 1 ? "const a2 = 'work';" : l));
  r.write('shared.js', text(workShared));
  r.write('feature.js', 'export const feature = true;\n');
  r.commit('feat: the request');
  r.git('checkout', '-q', 'base');
  const baseShared = SHARED.map((l, i) => (conflict && i === 1 ? "const a2 = 'base';" : l));
  r.write('shared.js', text([...baseShared, 'const fromBase = 1;']));
  r.write('other.js', 'o1\nfromBaseOther\n');
  r.write('docs/specs/README.md', 'index v2\n');
  r.commit('feat: another request');
  r.git('update-ref', 'refs/remotes/origin/main', 'base');
  r.git('checkout', '-q', 'work');
  return { ...r, workShared };
}
