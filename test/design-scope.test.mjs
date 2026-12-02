import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { designEntry, entryFor } from '../agent/scripts/journal.mjs';

const now = new Date('2026-12-02T10:00:00Z');
const bash = (command, ev = 'PostToolUse', tool_response = { stdout: 'ok' }) => ({ hook_event_name: ev, tool_name: 'Bash', tool_input: { command }, tool_response });

test('the classification command is journaled as a design entry', () => {
  assert.deepEqual(entryFor(bash('node .factory/scripts/design-scope.mjs retouche'), now), { t: now.toISOString(), kind: 'design', scope: 'retouche' });
  assert.deepEqual(designEntry('cd /p && node /p/.factory/scripts/design-scope.mjs critique'), { kind: 'design', scope: 'critique' });
});

test('a mention, a wrong word or a failed call records nothing', () => {
  for (const cmd of ['cat .factory/scripts/design-scope.mjs', 'grep retouche agent/scripts/design-scope.mjs', 'node .factory/scripts/design-scope.mjs refonte',
    "cat > note.md <<'EOF'\nnode .factory/scripts/design-scope.mjs retouche\nEOF"]) assert.equal(designEntry(cmd), null, cmd);
  assert.equal(entryFor(bash('node .factory/scripts/design-scope.mjs retouche', 'PostToolUseFailure'), now), null);
  assert.equal(entryFor(bash('node .factory/scripts/design-scope.mjs retouche', 'PostToolUse', { exitCode: 2 }), now), null);
});

test('the command confirms in French and refuses anything else', () => {
  const run = (...a) => spawnSync(process.execPath, [new URL('../agent/scripts/design-scope.mjs', import.meta.url).pathname, ...a], { encoding: 'utf8' });
  assert.match(run('retouche').stdout, /Petite retouche : pas de critique design/);
  assert.match(run('critique').stdout, /critique design/i);
  assert.equal(run('refonte').status, 2);
  assert.equal(run().status, 2);
});
