// Issue #790: a push that only brings the factory's own files to a green PR keeps it green; anything else runs the checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onlyFactoryFiles, isFactoryFile } from '../scripts/lib/mix.mjs';

function cmp(files, { status = 'ahead', commits = 1, total } = {}) {
  return {
    status,
    total_commits: total ?? commits,
    commits: Array.from({ length: commits }, (_, i) => ({ sha: `c${i}` })),
    files: files.map((f) => (typeof f === 'string' ? { filename: f, status: 'modified' } : f)),
  };
}

test('only the factory files changed: still green', () => {
  assert.equal(onlyFactoryFiles(cmp(['.factory/AGENT.md', '.claude/skills/tdd/SKILL.md', '.claude/settings.json'])), true);
});

test('a project file, the settings, the glossary or a decision: the checks run', () => {
  for (const f of ['src/app.js', 'factory.config.json', 'GLOSSARY.md', 'docs/adr/0001-x.md']) {
    assert.equal(onlyFactoryFiles(cmp(['.factory/AGENT.md', f])), false, f);
  }
});

test('in doubt the checks run: unreadable, not ahead, cut lists, nothing changed', () => {
  assert.equal(onlyFactoryFiles(null), false);
  assert.equal(onlyFactoryFiles(cmp(['.factory/AGENT.md'], { status: 'diverged' })), false);
  assert.equal(onlyFactoryFiles(cmp(['.factory/AGENT.md'], { commits: 2, total: 300 })), false);
  assert.equal(onlyFactoryFiles(cmp(Array.from({ length: 300 }, (_, i) => `.factory/f${i}`))), false);
  assert.equal(onlyFactoryFiles(cmp([])), false);
  assert.equal(onlyFactoryFiles(cmp([{ filename: '.factory/x', previous_filename: 'src/x', status: 'renamed' }])), false);
});

test("the issue form the factory installs is its file; the project's own forms are not", () => {
  assert.equal(isFactoryFile('.github/ISSUE_TEMPLATE/feature.yml'), true);
  assert.equal(isFactoryFile('.github/ISSUE_TEMPLATE/bug.yml'), false);
});

test('every path scripts/sync.mjs writes in a project is in FACTORY_FILES (or the factory settings file)', async () => {
  const { readFileSync } = await import('node:fs');
  const { FACTORY_FILES, CONFIG_FILE } = await import('../scripts/lib/mix.mjs');
  const src = readFileSync(new URL('../scripts/sync.mjs', import.meta.url), 'utf8');
  const written = [...src.matchAll(/join\(projectDir, '([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(written.includes('.github/ISSUE_TEMPLATE/feature.yml'), JSON.stringify(written));
  for (const path of written) {
    const covered = path === CONFIG_FILE || FACTORY_FILES.some((p) => (p.endsWith('/') ? `${path}/`.startsWith(p) : path === p || p.startsWith(`${path}/`)));
    assert.ok(covered, path);
  }
});
