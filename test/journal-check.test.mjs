import { test } from 'node:test';
import assert from 'node:assert/strict';
import { branchFiles, report } from '../agent/scripts/journal-check.mjs';

const j = (...entries) => entries.map((e) => JSON.stringify(e)).join('\n');
const stages = { plan: true, tdd: true, review: true, designPass: true };

test('lists the steps the journal does not show, with how to do them', () => {
  const files = ['app/page.tsx', '.factory/journal/s1.jsonl'];
  const journal = j({ t: '1', kind: 'run', stage: 'build' }, { t: '2', kind: 'skill', name: 'superpowers:writing-plans' }, { t: '3', kind: 'skill', name: 'test-driven-development' });
  const out = report(files, () => journal, stages);
  assert.match(out, /revue de code : charge le skill `requesting-code-review`/);
  assert.match(out, /passe design : suis `.factory\/stages\/design-pass.md`/);
  assert.doesNotMatch(out, /plan :/);
});

test('says nothing is missing once every step is in the journal', () => {
  const journal = j({ t: '1', kind: 'run', stage: 'build' }, ...['writing-plans', 'test-driven-development', 'requesting-code-review'].map((name, i) => ({ t: `${i + 2}`, kind: 'skill', name })));
  assert.match(report(['lib/x.ts', '.factory/journal/s1.jsonl'], () => journal, stages), /rien ne manque/);
});

test('branchFiles joins the diff with main and the new untracked files', () => {
  const git = (args) => ({ 'merge-base': 'base\n', diff: 'app/a.tsx\n.factory/journal/old.jsonl\n', 'ls-files': '.factory/journal/new.jsonl\n' })[args[0]];
  assert.deepEqual(branchFiles(git), ['app/a.tsx', '.factory/journal/old.jsonl', '.factory/journal/new.jsonl']);
});

test('the command line checks the latest run with its own stage', async () => {
  const { runOptions } = await import('../agent/scripts/journal-check.mjs');
  const old = j({ t: '2026-11-01T10:00:00Z', kind: 'run', stage: 'build' });
  const now = j({ t: '2026-11-02T10:00:00Z', kind: 'run', stage: 'bugfix' });
  const files = ['.factory/journal/a.jsonl', '.factory/journal/b.jsonl', 'x.js'];
  const read = (f) => (f.endsWith('a.jsonl') ? old : f.endsWith('b.jsonl') ? now : null);
  assert.deepEqual(runOptions(files, read), { stage: 'bugfix', current: now });
  assert.deepEqual(runOptions(['x.js'], read), {});
});

test('branchFiles diffs against the closest of origin/preprod, origin/HEAD and origin/main', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'jc-'));
  const g = (...args) => execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', ...args], { cwd: dir, encoding: 'utf8' });
  const commit = (f) => { writeFileSync(join(dir, f), f); g('add', '.'); g('commit', '-q', '-m', f); };
  g('init', '-q', '-b', 'main');
  commit('a.txt');
  g('update-ref', 'refs/remotes/origin/main', 'HEAD');
  commit('preprod-only.txt');
  g('update-ref', 'refs/remotes/origin/preprod', 'HEAD');
  g('checkout', '-q', '-b', 'work');
  commit('mine.txt');
  const files = branchFiles((args) => g(...args));
  assert.deepEqual(files, ['mine.txt']);
});

test('the lock covers « Amélioration UI » runs (issue #462)', async () => {
  const { GATED } = await import('../agent/scripts/journal-check.mjs');
  assert.ok(GATED.includes('ui-polish'));
});

test('the lock no longer asks for the design pass on a declared petite retouche, and says how to declare it (issue #679)', () => {
  const files = ['app/page.tsx', '.factory/journal/s1.jsonl'];
  const done = [{ t: '1', kind: 'run', stage: 'build' }, ...['test-driven-development', 'requesting-code-review'].map((name, i) => ({ t: `${i + 2}`, kind: 'skill', name }))];
  assert.match(report(files, () => j(...done), stages), /passe design : suis `.factory\/stages\/design-pass.md`[^\n]*design-scope\.mjs retouche/);
  assert.match(report(files, () => j(...done, { t: '9', kind: 'design', scope: 'retouche' }), stages), /rien ne manque/);
});

test('baseRef names the closest base branch, and throws when none exists (issue #731)', async () => {
  const { baseRef } = await import('../agent/scripts/journal-check.mjs');
  const fake = (refs) => (args) => {
    if (args[0] === 'merge-base') { if (!(args[2] in refs)) throw new Error('unknown ref'); return `${args[2]}-base\n`; }
    if (args[0] === 'rev-list') return `${refs[args[2].replace(/-base\.\.HEAD$/, '')]}\n`;
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  assert.equal(baseRef(fake({ 'origin/preprod': 2, 'origin/HEAD': 5, 'origin/main': 5 })), 'origin/preprod');
  assert.equal(baseRef(fake({ 'origin/HEAD': 5, 'origin/main': 5 })), 'origin/HEAD');
  assert.equal(baseRef(fake({ 'origin/main': 5 })), 'origin/main');
  assert.throws(() => baseRef(fake({})));
});

test('report() asks for neither the saved spec nor an end note any more', () => {
  const journal = j({ t: '1', kind: 'run', stage: 'bugfix', issue: 12 }, ...['systematic-debugging', 'requesting-code-review'].map((name, i) => ({ t: `${i + 2}`, kind: 'skill', name })),
    { t: '5', kind: 'test', ok: false }, { t: '6', kind: 'test', ok: true });
  const read = (f) => (f.endsWith('.jsonl') ? journal : null);
  assert.match(report(['lib/x.ts', '.factory/journal/s1.jsonl'], read, stages, { stage: 'bugfix', current: journal }), /rien ne manque/);
});

// Issue #788 (review M5): the changelog entry goes to changelog.d/<n>.md only in a project that gathers its entries
// (a « Non publié » or « Unreleased » section, approval mode); any other project writes it in its CHANGELOG itself.
test('the missing changelog entry names the CHANGELOG itself when the project does not gather its entries', () => {
  const journal = j({ t: '1', kind: 'run', stage: 'bugfix', issue: 12 }, ...['systematic-debugging', 'requesting-code-review'].map((name, i) => ({ t: `${i + 2}`, kind: 'skill', name })),
    { t: '5', kind: 'test', ok: false }, { t: '6', kind: 'test', ok: true });
  const line = (project) => report(['lib/x.ts', '.factory/journal/s1.jsonl'], (f) => (f.endsWith('.jsonl') ? journal : project[f] ?? null), stages,
    { stage: 'bugfix', current: journal }).split('\n').find((l) => /journal des changements/.test(l)) || '';
  const plain = line({ 'CHANGELOG.md': '# Changelog\n\n## 1.0.0\n' });
  assert.match(plain, /`CHANGELOG\.md`/);
  assert.doesNotMatch(plain, /changelog\.d/);
  const gathered = line({ 'docs/CHANGELOG.md': '# Journal\n\n## [Unreleased]\n' });
  assert.match(gathered, /`docs\/changelog\.d\/12\.md`/);
  assert.match(gathered, /`docs\/CHANGELOG\.md`/, 'a project on its default branch still writes in the CHANGELOG itself');
});
