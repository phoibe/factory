// Issue #808: the agent keeps the factory's goal in mind on every request. A short block at the top of AGENT.md states it, says the
// agent names a request that goes against it in one sentence and builds anyway, and the final review checks for an added mechanism.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../agent/${f}`, import.meta.url), 'utf8');

test('AGENT.md opens with a goal block of at most 5 lines, before how the agent is launched', () => {
  const text = read('AGENT.md');
  const start = text.indexOf("**Objectif de la factory.**");
  assert.ok(start > 0, 'the block exists');
  assert.ok(start < text.indexOf('## Comment tu es lancé'), 'it comes first');
  const rest = text.slice(start).split('\n');
  const block = rest.slice(0, rest.indexOf(''));
  assert.ok(block.length >= 1 && block.length <= 5, `${block.length} lines`);
  const said = block.join(' ');
  for (const w of [/30 min/, /tokens/, /argent/, /retire/, /une phrase/]) assert.match(said, w);
  assert.doesNotMatch(said, /\{\{|phoibe/, 'nothing proper to one project');
});

test('the final review checks whether the PR adds a mechanism without removing one, and notes it in the summary', () => {
  const text = read('stages/code-review.md');
  assert.match(text, /mécanisme sans en retirer un/);
  assert.match(text, /résumé de la PR/);
});

test('the ideas footer stays as it is', () => {
  assert.match(read('AGENT.md'), /« Ajoute : … · Retire : … · Durée d'une traversée : … »/);
});
