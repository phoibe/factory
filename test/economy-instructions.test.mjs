// Issues #630, #643: the agent instructions apply « Revues allégées » (the `economy` field of the payload).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../agent/${f}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const agent = read('AGENT.md');
const economy = agent.slice(agent.indexOf('**Revues allégées.**'), agent.indexOf('**Revues allégées.**') + 1200);
const review = read('stages/code-review.md');
const rounds = review.slice(review.indexOf('## Les tours'), review.indexOf('## Dans la PR'));
const build = read('stages/build.md');
const step5 = build.slice(build.indexOf('5. **Revue de code**'), build.indexOf('6. '));

test('AGENT.md: the owner sets a model and an effort per role, and the payload carries economy', () => {
  assert.match(agent, /une famille de modèle et un effort/);
  assert.match(agent, /"economy": true/);
  assert.match(agent, /Sans ce champ[^.]*revues allégées éteintes/i);
  assert.match(agent, /`low`, `medium`, `high`, `xhigh`/);
});

test('AGENT.md: economy mode caps the final review of a small feature at medium, low stays low', () => {
  assert.ok(agent.includes('**Revues allégées.**'));
  assert.match(economy, /petite/);
  assert.match(economy, /\[kind:final-review\]/);
  assert.match(economy, /`medium` au plus/);
  assert.match(economy, /`low` reste `low`/);
  assert.match(economy, /models\.review\.model/);
});

test('AGENT.md: economy mode never touches the first review of a medium or large feature, a bug, the upstream phase', () => {
  assert.match(economy, /moyenne ou grande/);
  assert.match(economy, /bug/);
  assert.match(economy, /phase amont/);
});

test('code-review.md: rounds re-read only the fixes; Revues allégées caps them at medium; the whole diff only for sensitive changes with the box off', () => {
  assert.match(rounds, /\[kind:review-round\]/);
  assert.match(rounds, /ne relit que les corrections/);
  assert.match(rounds, /`medium` au plus/);
  assert.match(rounds, /tout le diff/);
  assert.match(rounds, /\{\{maxLoops\}\}/);
  assert.match(rounds, /\*\*Revues allégées\*\*/);
});

test('build.md step 5 applies the cap to a small feature in economy mode', () => {
  assert.match(step5, /revues allégées/i);
  assert.match(step5, /`medium` au plus/);
});

// Review remark on #630: only the first full read of a general review keeps its effort; the rounds that follow the
// review of its fixes (audit.md, through code-review.md) follow the economy rule like any other.
test('AGENT.md: economy mode leaves only the first full read of a general review alone, not the rounds of its fixes', () => {
  assert.doesNotMatch(economy, /la phase amont, la review générale gardent/);
  assert.match(economy, /la première lecture de tout le code d'une review générale/);
  assert.match(economy, /revue des corrections d'une review générale comprise/);
});

test('the Revues allégées cap brings high and xhigh down to medium', () => {
  assert.match(economy, /`high` ou `xhigh` devient `medium`/);
  assert.match(rounds, /`high` ou `xhigh` devient `medium`/);
  assert.ok(!/mode économe/i.test(agent + review + build), 'the old name is gone');
});
