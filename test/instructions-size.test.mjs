// Issue #788: short agent instructions. Each rewritten file fits its line budget (plan of #788, ±10 %), no prose line is
// longer than 160 characters (the budget is met by cutting, not by un-wrapping), and nothing describes a removed step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { OWNER_NOTE } from '../agent/scripts/thread.mjs';

const path = (f) => new URL(`../agent/${f}`, import.meta.url);
const read = (f) => readFileSync(path(f), 'utf8');
const lines = (f) => read(f).split('\n').length - (read(f).endsWith('\n') ? 1 : 0);

// The files rewritten by task 4 of #788, with their target number of lines. sensitive.md holds the « ordres de bourse »
// rules moved word for word (they move out at step 2 of the simplification): its target is what those rules take.
export const TASK4 = {
  'AGENT.md': 150, 'stages/build.md': 45, 'stages/bugfix.md': 22, 'stages/grilling.md': 50, 'stages/spec.md': 25,
  'stages/code-review.md': 28, 'stages/sensitive.md': 110, 'stages/design-pass.md': 55, 'stages/screenshots.md': 45,
  'stages/docs.md': 30, 'stages/acceptance-fix.md': 16, 'stages/resume.md': 16, 'stages/fix-checks.md': 18,
  'stages/visual-fix.md': 11, 'stages/update-branch.md': 9, 'stages/feedback.md': 6,
};

test('Task 4 files fit their budget', () => {
  for (const [f, budget] of Object.entries(TASK4)) {
    assert.ok(existsSync(path(f)), `${f} exists`);
    assert.ok(lines(f) <= Math.floor(budget * 1.1), `${f}: ${lines(f)} lines, budget ${budget} (+10 %)`);
  }
});

test('skills-fix.md no longer exists', () => {
  assert.ok(!existsSync(path('stages/skills-fix.md')));
});

test('no prose line over 160 characters', () => {
  for (const f of Object.keys(TASK4)) {
    // A command line (gh api, writers.mjs) and the exact sentence of the thread lock stay whole.
    const long = read(f).split('\n').filter((l) => l.length > 160 && !/gh api|writers\.mjs/.test(l) && !l.includes(OWNER_NOTE));
    assert.deepEqual(long, [], f);
  }
});

test('no Task 4 file describes a removed mechanism', () => {
  const gone = [/journal-check\.mjs/, /upstream\.mjs/, /docs\/notes\//, /Essayé en vrai/, /voie rapide/i, /lane fast/, /task-review/,
    /isolation: "worktree"/, /Revues allégées/i, /(^|[^/])readme\.md/, /factory-build-note/, /skills-fix/];
  for (const f of Object.keys(TASK4)) {
    const text = read(f);
    for (const g of gone) assert.doesNotMatch(text, g, `${f} still names ${g}`);
  }
});
