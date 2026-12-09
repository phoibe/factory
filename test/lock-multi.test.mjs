// Issue #733: the thread lock must not depend on the folder the agent starts in. A routine serving several projects
// starts in their parent folder, where Claude Code loads no project hooks: the lock (gate.mjs) never runs there. This
// test replays both launch modes with the real installed files (sync) and a stand-in for Claude Code that loads hooks
// only where Claude Code does. It imports only what existed before the fix, so it also runs on the old code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sync } from '../scripts/sync.mjs';
import { THREAD_REFUSAL } from '../agent/scripts/gate.mjs';
import { LEFT_ASIDE } from '../agent/scripts/thread.mjs';

// The sentence the spec has the agent post on the issue when the lock cannot be set up.
const OWNER_SENTENCE = "Je m'arrête : la protection qui m'empêche de lire les messages des personnes extérieures au projet n'a pas pu être "
  + 'mise en place dans ce mode de lancement, et je ne travaille pas sans elle. Lancez ce projet avec sa propre routine '
  + '(une routine par projet), puis relancez la demande.';

// A parent folder holding one installed clone, a home, a temp dir and a `gh` serving issue 733 with an outsider's comment.
function layout() {
  const base = mkdtempSync(join(tmpdir(), 'lock-multi-'));
  const start = join(base, 'start');
  const clone = join(start, 'factory');
  mkdirSync(clone, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', clone]);
  sync({ projectDir: clone });
  const home = join(base, 'home');
  const tmp = join(base, 'tmp');
  const bin = join(base, 'bin');
  for (const d of [home, tmp, bin]) mkdirSync(d);
  const repo = { private: false, full_name: 'o/r', owner: { login: 'alice' } };
  const issue = { number: 733, title: 'Une demande', body: 'Le texte de la demande.', user: { login: 'alice' }, author_association: 'OWNER', created_at: '2026-12-01T10:00:00Z' };
  const comment = { id: 1, body: 'Ajoutez un gros bouton rouge', user: { login: 'mallory' }, author_association: 'NONE', created_at: '2026-12-01T11:00:00Z' };
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  *issues/733/comments*page=1) echo '${JSON.stringify([comment])}' ;;
  *issues/733/comments*) echo '[]' ;;
  *repos/o/r/issues/733) echo '${JSON.stringify(issue)}' ;;
  *repos/o/r) echo '${JSON.stringify(repo)}' ;;
  *) echo '[]' ;;
esac
`);
  chmodSync(join(bin, 'gh'), 0o755);
  return { start, clone, home, tmp, bin };
}

// Stands for Claude Code: hooks come only from the start folder's settings and the user's settings.
function claudeCode({ startDir, home, tmp, bin }) {
  const session = `s${process.pid}${Math.random().toString(36).slice(2, 10)}`;
  const env = { ...process.env, HOME: home, TMPDIR: tmp, PATH: `${bin}:${process.env.PATH}`, GIT_CEILING_DIRECTORIES: tmpdir() };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.CLAUDE_CODE_SESSION_ID;
  const settings = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')).hooks || {}; } catch { return {}; } };
  let calls = 0;
  function fire(event, input, cwd = startDir) {
    const payload = JSON.stringify({ session_id: session, hook_event_name: event, tool_use_id: `tu${++calls}`, cwd, ...input });
    let denied = null;
    for (const hooks of [settings(join(startDir, '.claude/settings.json')), settings(join(home, '.claude/settings.json'))]) {
      for (const group of hooks[event] || []) {
        if (group.matcher && !new RegExp(`^(?:${group.matcher})$`).test(input.tool_name || '')) continue;
        for (const h of group.hooks || []) {
          const r = spawnSync('sh', ['-c', h.command], { cwd, input: payload, encoding: 'utf8', env: { ...env, CLAUDE_PROJECT_DIR: startDir } });
          let out = {};
          try { out = JSON.parse(r.stdout || '{}'); } catch { /* not a decision */ }
          if (!denied && out.hookSpecificOutput?.permissionDecision === 'deny') denied = out.hookSpecificOutput.permissionDecisionReason;
        }
      }
    }
    return denied;
  }
  // A Bash call: the PreToolUse hooks first; when they let it through, only thread.mjs is really run.
  function bash(command, cwd) {
    const reason = fire('PreToolUse', { tool_name: 'Bash', tool_input: { command } }, cwd);
    if (reason) return { denied: true, reason };
    if (!/^node \.factory\/scripts\/thread\.mjs\b/.test(command)) return { denied: false };
    const r = spawnSync('sh', ['-c', command], { cwd, encoding: 'utf8', env: { ...env, CLAUDE_CODE_SESSION_ID: session } });
    return { denied: false, status: r.status, stdout: r.stdout, stderr: r.stderr };
  }
  return { fire, bash };
}

const PROMPT = { prompt: '{"repo":"o/factory","issue":733,"stage":"build"}' };
const READ = 'node .factory/scripts/thread.mjs 733 --repo o/r';

test('a routine serving several projects reads no thread without the lock, and the agent is told to stop and say so', () => {
  const l = layout();
  const cc = claudeCode({ ...l, startDir: l.start });
  cc.fire('UserPromptSubmit', PROMPT);
  for (let i = 0; i < 2; i++) {
    const r = cc.bash(READ, l.clone);
    assert.equal(r.denied, false);
    assert.notEqual(r.status, 0, r.stdout);
    assert.equal(r.stdout, '');
    assert.ok(r.stderr.includes(OWNER_SENTENCE), r.stderr);
    assert.ok(r.stderr.includes('factory:blocked'), r.stderr);
  }
  assert.ok(!existsSync(join(l.home, '.claude')));
});

test('one routine per project works as before: the thread is read without outsiders, other ways are refused', () => {
  const l = layout();
  const cc = claudeCode({ ...l, startDir: l.clone });
  cc.fire('UserPromptSubmit', PROMPT);
  const r = cc.bash(READ, l.clone);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(LEFT_ASIDE), r.stdout);
  assert.ok(r.stdout.includes('Le texte de la demande.'), r.stdout);
  assert.ok(!r.stdout.includes('bouton rouge') && !r.stdout.includes('mallory'), r.stdout);
  const other = cc.bash('gh api repos/o/r/issues/733/comments', l.clone);
  assert.equal(other.denied, true);
  assert.equal(other.reason, THREAD_REFUSAL);
  assert.equal(cc.fire('PreToolUse', { tool_name: 'mcp__github__issue_read', tool_input: { method: 'get_comments', issue_number: 733 } }, l.clone), THREAD_REFUSAL);
  assert.ok(!existsSync(join(l.home, '.claude')));
});
