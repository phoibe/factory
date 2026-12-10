// Issue #788: short agent instructions. Each rewritten file fits its line budget (plan of #788, ±10 %), no prose line is
// longer than 160 characters (the budget is met by cutting, not by un-wrapping), and nothing describes a removed step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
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

// The stages shortened by task 5 of #788 (out of the build route), readme.md folded into foundation.md. stack.md keeps its STACK.md
// model word for word (31 lines); the hard rule is the total.
export const TASK5 = {
  'stages/audit.md': 100, 'stages/hunt.md': 18, 'stages/framing.md': 52, 'stages/foundation.md': 46, 'stages/question.md': 40,
  'stages/stack.md': 58, 'stages/ui-polish.md': 22,
};
const ALL = { ...TASK4, ...TASK5 };

test('Task 4 files fit their budget', () => {
  for (const [f, budget] of Object.entries(TASK4)) {
    assert.ok(existsSync(path(f)), `${f} exists`);
    assert.ok(lines(f) <= Math.floor(budget * 1.1), `${f}: ${lines(f)} lines, budget ${budget} (+10 %)`);
  }
});

test('Task 5 files fit their budget', () => {
  for (const [f, budget] of Object.entries(TASK5)) {
    assert.ok(existsSync(path(f)), `${f} exists`);
    assert.ok(lines(f) <= Math.floor(budget * 1.1), `${f}: ${lines(f)} lines, budget ${budget} (+10 %)`);
  }
});

test('the agent instructions are under 1 000 lines', () => {
  const stages = readdirSync(path('stages')).filter((f) => f.endsWith('.md')).map((f) => `stages/${f}`);
  assert.deepEqual(stages.filter((f) => !(f in ALL)), [], 'every stage has its budget');
  const total = ['AGENT.md', ...stages].reduce((n, f) => n + lines(f), 0);
  assert.ok(total < 1000, `${total} lines`);
});

test('readme.md no longer exists: its rules and model live in foundation.md', () => {
  assert.ok(!existsSync(path('stages/readme.md')));
});

test('skills-fix.md no longer exists', () => {
  assert.ok(!existsSync(path('stages/skills-fix.md')));
});

test('no prose line over 160 characters', () => {
  for (const f of Object.keys(ALL)) {
    // A command line (gh api, writers.mjs) and the exact sentence of the thread lock stay whole.
    const long = read(f).split('\n').filter((l) => l.length > 160 && !/gh api|writers\.mjs/.test(l) && !l.includes(OWNER_NOTE));
    assert.deepEqual(long, [], f);
  }
});

test('no Task 4 or Task 5 file describes a removed mechanism', () => {
  const gone = [/journal-check\.mjs/, /upstream\.mjs/, /docs\/notes\//, /Essayé en vrai/, /voie rapide/i, /lane fast/, /task-review/,
    /isolation: "worktree"/, /Revues allégées/i, /(^|[^/])readme\.md/, /factory-build-note/, /skills-fix/];
  for (const f of Object.keys(ALL)) {
    const text = read(f);
    // The hunt still reads the end notes already written (no new ones are written).
    for (const g of gone) if (!(f === 'stages/audit.md' && String(g) === String(/docs\/notes\//))) assert.doesNotMatch(text, g, `${f} still names ${g}`);
  }
});
