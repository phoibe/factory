import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// The chat server is Python: its own unit tests run as part of the project's test command.
test('chat server unit tests pass', () => {
  const r = spawnSync('python3', ['-m', 'unittest', 'discover', '-s', 'server/chat'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

// Guard: the server and the panel must probe the same writes, or a token the panel accepts is refused by the server
// (or the other way round). The Python list is read from the source: the server's modules need fastapi to import.
function pythonProbes(source) {
  const line = source.match(/^WRITE_PROBES = \(([\s\S]*?)^\)$/m);
  assert.ok(line, 'WRITE_PROBES not found in server/chat/service.py');
  return [...line[1].matchAll(/\("([A-Z]+)", "([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
}

test('the chat server probes the same writes as the panel', async () => {
  const { readFile } = await import('node:fs/promises');
  const { WRITE_PROBES } = await import('../panel/chat.mjs');
  const source = await readFile(new URL('../server/chat/service.py', import.meta.url), 'utf8');
  assert.deepEqual(pythonProbes(source), WRITE_PROBES);
});

// Issue #642: Modal added its region to the address and the panel silently refused it for three weeks.
// Issue #737: only the template is published; the check builds an address from it as the panel does.
test('the Pages deploy fails when the panel refuses the published chat server address', async () => {
  const { readFile } = await import('node:fs/promises');
  const yml = await readFile(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
  const at = yml.indexOf('chatServerAddress(');
  assert.ok(at > 0, 'no check of the published address');
  assert.ok(yml.includes('_site/chat-server.json'));
  assert.ok(at > yml.indexOf('actions/deploy-pages'), 'the check runs after the deploy');
  const step = yml.slice(yml.lastIndexOf('- name:', at), at);
  assert.ok(!/continue-on-error/.test(yml.slice(yml.lastIndexOf('- name:', at))), 'the check may not be ignored');
  assert.match(step, /- name:/);
});

// Issue #642: every step the server sends is one the panel shows; any other word would leave the line on its last step.
test('the chat server only sends steps the panel knows', async () => {
  const { readFile } = await import('node:fs/promises');
  const { STEP } = await import('../panel/chat.mjs');
  const service = await readFile(new URL('../server/chat/service.py', import.meta.url), 'utf8');
  const core = await readFile(new URL('../server/chat/core.py', import.meta.url), 'utf8');
  const sent = [...service.matchAll(/"type": "status", "text": "([^"]+)"/g)].map((m) => m[1]);
  const status = core.match(/^STATUS = \{([^}]*)\}/m);
  assert.ok(status, 'STATUS not found in server/chat/core.py');
  sent.push(...[...status[1].matchAll(/: "([^"]+)"/g)].map((m) => m[1]));
  sent.push(...[...core.matchAll(/"(Je regarde [^"]+)"/g)].map((m) => m[1]));
  assert.ok(sent.length >= 5, sent.join(', '));
  for (const text of sent) {
    assert.ok(Object.values(STEP).includes(text), text);
    assert.notEqual(text, 'Réfléchit…');
  }
});
