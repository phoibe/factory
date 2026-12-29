import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGenerated } from '../scripts/lib/merge-generated.mjs';

test('only what the factory regenerates counts as its own', () => {
  for (const p of ['.factory/AGENT.md', '.claude/skills/tdd/SKILL.md', '.claude/settings.json', '.claude/settings.local.json']) assert.ok(isGenerated(p), p);
  for (const p of ['.factory/journal/12.md', 'factory.config.json', 'src/app.py', '.claude/agents/x.md']) assert.ok(!isGenerated(p), p);
});
