// Issue #907: on a project delivered « on approval », a change of written text only runs the tests on its card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isTextFile, textOnly } from '../scripts/lib/mix.mjs';
import { planChecks, lightChecks, changedFiles } from '../scripts/checks.mjs';

test('written documents and their images are text; code, settings and the stack sheet are not', () => {
  for (const f of ['README.md', 'docs/specs/12.md', 'docs/adr/0001-x.md', 'GLOSSARY.md', 'changelog.d/5.md', 'docs/img/a.png', 'docs/shot.svg', 'CHANGELOG.markdown']) assert.equal(isTextFile(f), true, f);
  for (const f of ['src/app.js', 'factory.config.json', 'STACK.md', 'public/logo.png', 'src/i18n/fr.json', 'docs/run.sh', 'md', '']) assert.equal(isTextFile(f), false, f);
});

test('text only: every file is text, and at least one; in doubt, not text', () => {
  assert.equal(textOnly(['README.md', 'docs/a.png']), true);
  assert.equal(textOnly(['README.md', 'src/app.js']), false);
  assert.equal(textOnly([]), false);
  assert.equal(textOnly(null), false);
});

test("the factory's own files (the run journal every build adds) never make a text change count as code", () => {
  assert.equal(textOnly(['docs/guide.md', '.factory/journal/abc.jsonl']), true);
  assert.equal(textOnly(['.factory/journal/abc.jsonl']), false);
  assert.equal(textOnly(['docs/guide.md', '.factory/journal/abc.jsonl', 'src/a.js']), false);
});

const approval = { production: 'approval' };
test('lighter checks only on a project on approval, for text only, never for the full suite', () => {
  assert.equal(lightChecks({ config: approval, changed: ['README.md'] }), true);
  assert.equal(lightChecks({ config: {}, delivery: { mode: 'manual' }, changed: ['README.md'] }), true);
  assert.equal(lightChecks({ config: { sensitive: true }, changed: ['README.md'] }), true);
  assert.equal(lightChecks({ config: { production: 'auto' }, changed: ['README.md'] }), false);
  assert.equal(lightChecks({ config: {}, delivery: { mode: 'auto' }, changed: ['README.md'] }), false);
  assert.equal(lightChecks({ config: {}, delivery: null, changed: ['README.md'] }), false);
  assert.equal(lightChecks({ config: approval, changed: ['README.md', 'src/a.js'] }), false);
  assert.equal(lightChecks({ config: approval, changed: null }), false);
  assert.equal(lightChecks({ full: true, config: approval, changed: ['README.md'] }), false);
});

const all = { typecheck: true, lint: true, test: true, build: true, a11y: true, e2e: true };
const pkg = { scripts: { typecheck: 'tsc', lint: 'eslint', test: 'vitest', build: 'b', 'test:a11y': 'pw', 'test:e2e': 'pw' } };
test('lighter checks: the tests only, or the project\'s own quick command that holds them', () => {
  assert.deepEqual(planChecks(all, pkg, { light: true }).map((c) => c.id), ['test']);
  assert.deepEqual(planChecks(all, pkg, { light: true, commands: { quick: 'make check' } }).map((c) => c.id), ['quick']);
  assert.deepEqual(planChecks(all, pkg).map((c) => c.id), ['typecheck', 'lint', 'test', 'build', 'a11y', 'e2e']);
});

test('changed files are read from git between where the PR started and its head; unknown start: null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'light-'));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, stdio: 'pipe' }).toString();
  git('init', '-q');
  writeFileSync(join(dir, 'a.js'), '1\n');
  git('add', '.'); git('commit', '-qm', 'a');
  git('update-ref', 'refs/factory/base', 'HEAD');
  mkdirSync(join(dir, 'docs'));
  writeFileSync(join(dir, 'docs', 'x.md'), 'x\n');
  git('mv', 'a.js', 'b.js');
  git('add', '.'); git('commit', '-qm', 'b');
  assert.deepEqual(changedFiles(dir, 'refs/factory/base', 'HEAD').sort(), ['a.js', 'b.js', 'docs/x.md']);
  assert.equal(changedFiles(dir, null, 'HEAD'), null);
  assert.equal(changedFiles(dir, 'refs/factory/nope', 'HEAD'), null);
});
