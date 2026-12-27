import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

// -B: Python keeps no bytecode cache next to the sources (issue #914).
const runChatTests = (dir) => spawnSync('python3', ['-B', '-m', 'unittest', 'discover', '-s', dir], { encoding: 'utf8' });

// The chat server is Python: its own unit tests run as part of the project's test command.
test('chat server unit tests pass', () => {
  const r = runChatTests('server/chat');
  assert.equal(r.status, 0, r.stderr);
});

// Issue #914: the Python tests wrote __pycache__ into server/chat while test/chat-key-public.test.mjs, running at the
// same time, copied that folder: the copy now and then met a file Python was still writing (ENOENT), and « Tests » failed.
test('the chat server unit tests write nothing in the folder they test', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chat-tests-'));
  try {
    const chat = join(dir, 'server/chat');
    cpSync(new URL('../server/chat', import.meta.url).pathname, chat, { recursive: true, filter: (src) => basename(src) !== '__pycache__' });
    cpSync(new URL('../panel/chat.mjs', import.meta.url).pathname, join(dir, 'panel/chat.mjs')); // read by test_core.py
    const r = runChatTests(chat);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(chat, '__pycache__')), false, 'Python wrote its cache next to the sources');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

// Issues #642 and #950: a chat server the panel cannot reach went unnoticed for weeks. « Chat server » checks it
// (test/chat-key-public.test.mjs) but may not block the panel: the run turns red after the panel is published.
test('the Pages run turns red, once the panel is published, when the chat server step failed', async () => {
  const { readFile } = await import('node:fs/promises');
  const yml = await readFile(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
  const steps = yml.split(/\n(?= {6}- )/).slice(1);
  const chat = steps.findIndex((s) => /- name: Chat server\n/.test(s));
  assert.match(steps[chat], /^ {8}id: chat$/m);
  assert.match(steps[chat], /^ {8}continue-on-error: true$/m);
  const verdict = steps.findIndex((s) => /^ {8}if: .*steps\.chat\.outcome == 'failure'/m.test(s));
  assert.ok(verdict > steps.findIndex((s) => s.includes('actions/deploy-pages')), 'the verdict comes after the deploy');
  assert.match(steps[verdict], /^ {8}if: .*steps\.chat-tools\.outcome == 'failure'/m); // no tools: no server either
  assert.match(steps[verdict], /exit 1/);
  assert.doesNotMatch(steps[verdict], /continue-on-error|secrets\./);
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
