// Security pass #732: the thread lock (gate.mjs) also watches the web page of an issue or PR and every GitHub
// connector, whatever its server name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readsThread } from '../agent/scripts/gate.mjs';
import { withJournalHook } from '../scripts/sync.mjs';

const gateMatchers = (settings) => (settings.hooks.PreToolUse || [])
  .filter((g) => (g.hooks || []).some((h) => /gate\.mjs/.test(h.command)))
  .map((g) => new RegExp(`^(?:${g.matcher})$`));
const TOOLS = ['Bash', 'WebFetch', 'mcp__github__issue_read', 'mcp__claude_ai_GitHub__get_issue_comments', 'mcp__gh__pull_request_read',
  'mcp__github_enterprise__get_pull_request_reviews'];

test('the gate hook is called for WebFetch and for every connector, in the installed and in our own settings', () => {
  const own = JSON.parse(readFileSync(new URL('../.claude/settings.json', import.meta.url), 'utf8'));
  for (const [name, settings] of [['scripts/sync.mjs', withJournalHook({})], ['.claude/settings.json', own]]) {
    const ms = gateMatchers(settings);
    for (const t of TOOLS) assert.ok(ms.some((m) => m.test(t)), `${name}: le matcher du hook gate.mjs doit couvrir ${t}`);
  }
});

test("reading a thread through the web page or another connector's name is spotted", () => {
  for (const url of ['https://github.com/o/r/issues/5', 'https://github.com/o/r/pull/5', 'https://github.com/o/r/pull/5/files',
    'http://www.github.com/o/r/issues/5#issuecomment-1', 'https://github.com/o/r/issues/5?x=1', 'https://GitHub.com/o/r/pull/12/',
    'github.com/o/r/issues/5', 'https://api.github.com/repos/o/r/issues/5/comments', 'https://api.github.com/repos/o/r/pulls/5/reviews']) {
    assert.ok(readsThread('WebFetch', { url, prompt: 'résume' }), url);
  }
  assert.ok(readsThread('mcp__claude_ai_GitHub__issue_read', { method: 'get_comments' }));
  assert.ok(readsThread('mcp__gh__get_issue_comments', {}));
});

test('other web pages go through', () => {
  for (const url of ['https://github.com/o/r', 'https://github.com/o/r/blob/main/README.md', 'https://docs.github.com/en/rest/issues',
    'https://example.com/o/r/issues/5', 'https://github.com/o/r/releases', 'https://api.github.com/repos/o/r/issues/5',
    'https://github.com.evil.example/o/r/issues/5']) {
    assert.ok(!readsThread('WebFetch', { url, prompt: 'résume' }), url);
  }
});
