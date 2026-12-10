// Scope check of issue #733: what the witness of the lock can break outside the files it changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sync } from '../scripts/sync.mjs';

// The scripts as installed before #733, kept as fixtures (.txt so lint and typecheck skip them): CI clones at depth 1.
const old = (f) => readFileSync(resolve('test/fixtures/pre-733', `${f}.txt`), 'utf8');
const now = (f) => readFileSync(resolve('agent/scripts', f), 'utf8');

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    if (f === 'node_modules' || f === '.git' || f === '__pycache__') continue;
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

test('nothing but an agent Bash call starts thread.mjs: no workflow, relay, server, panel, tool or sibling script runs or imports it', () => {
  const files = [...['.github', 'scripts', 'server', 'panel', 'tools', 'outils', 'defaults', 'schema', 'e2e', 'a11y'].flatMap((d) => walk(d)),
    ...walk('agent/scripts').filter((f) => !f.endsWith('/thread.mjs')), 'package.json'];
  const hits = files.filter((f) => { try { return readFileSync(f, 'utf8').includes('thread.mjs'); } catch { return false; } });
  assert.deepEqual(hits.sort(), ['agent/scripts/gate.mjs', 'agent/scripts/run-root.mjs']);
  for (const f of hits) {
    const lines = readFileSync(f, 'utf8').split('\n').filter((l) => l.includes('thread.mjs'));
    for (const l of lines) assert.ok(/^\s*\/\/|THREAD_REFUSAL|^\s*\+ '`node/.test(l) && !/spawn|execFile|import /.test(l), `${f}: ${l}`);
  }
});

test('nothing lists tmpdir()/factory-runs: every reader opens one exact name', () => {
  const users = walk('agent/scripts').concat(walk('scripts'), walk('tools')).filter((f) => readFileSync(f, 'utf8').includes('factory-runs'));
  assert.deepEqual(users.sort(), ['agent/scripts/alive.mjs', 'agent/scripts/run-root.mjs']);
  assert.ok(!now('alive.mjs').includes('readdirSync'));
  assert.ok(!now('run-root.mjs').includes('readdirSync'));
});

test('witness files beside them do not disturb the run pointer nor the « alive » stamp', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'scope733-'));
  const prev = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  try {
    const { rememberRoot, sessionRoot, witnessGate, gateWitnessed } = await import('../agent/scripts/run-root.mjs');
    const { heartbeat, beatAndStamp, SESSION_MARKER } = await import('../agent/scripts/alive.mjs');
    const s = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    mkdirSync(join(tmp, 'factory-runs'));
    for (const f of ['other.gate', 'garbage.gate', `${s}.json.gate`]) writeFileSync(join(tmp, 'factory-runs', f), f === 'garbage.gate' ? 'not a number' : String(Date.now()));
    witnessGate(s);
    rememberRoot(s, '/some/root');
    assert.equal(sessionRoot(s, '/fallback'), '/some/root');
    assert.equal(sessionRoot('other', '/fallback'), '/fallback'); // other.gate is not taken for a pointer
    const journal = join(tmp, 'j.jsonl');
    writeFileSync(journal, `${JSON.stringify({ kind: 'run', repo: 'o/r', issue: 1 })}\n`);
    const launched = [];
    // The beat goes through: its detached process stamps the time (review of #754: only once it went through).
    const gh = (args) => (args.includes('PATCH') ? '{}' : JSON.stringify([{ id: 1, body: SESSION_MARKER, user: { login: 'github-actions[bot]' } }]));
    const launch = (run, iso, stamp) => { launched.push(run); beatAndStamp({ ...run, iso, stamp }, gh); };
    assert.equal(heartbeat({ session: s, journalFile: journal, launch }), true);
    assert.equal(heartbeat({ session: s, journalFile: journal, launch }), false);
    assert.equal(launched.length, 1);
    assert.equal(gateWitnessed(s), true);
    assert.deepEqual(readdirSync(join(tmp, 'factory-runs')).filter((f) => f.startsWith(s)).sort(), [`${s}.alive`, `${s}.gate`, `${s}.json`, `${s}.json.gate`]);
  } finally { if (prev === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = prev; }
});

// An installed project, a fake gh, and a stand-in for one Bash call of Claude Code (hook, then the command).
function project() {
  const base = mkdtempSync(join(tmpdir(), 'scope733-p-'));
  const dir = join(base, 'proj');
  const bin = join(base, 'bin');
  const tmp = join(base, 'tmp');
  for (const d of [dir, bin, tmp]) mkdirSync(d);
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  sync({ projectDir: dir });
  const issue = { number: 7, title: 'T', body: 'Le texte.', user: { login: 'alice' }, author_association: 'OWNER', created_at: '2026-12-01T10:00:00Z' };
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  *issues/7/comments*) echo '[]' ;;
  *repos/o/r/issues/7) echo '${JSON.stringify(issue)}' ;;
  *repos/o/r) echo '${JSON.stringify({ private: false, full_name: 'o/r', owner: { login: 'alice' } })}' ;;
  *) echo '[]' ;;
esac
`);
  chmodSync(join(bin, 'gh'), 0o755);
  return { dir, bin, tmp, base };
}
function bashCall(p, { session = 'sess-1', hookSession = session, hookTmp = p.tmp, bashTmp = p.tmp, cwd = p.dir, envSession = session, hookStatus = 0 } = {}) {
  const env = { ...process.env, PATH: `${p.bin}:${process.env.PATH}`, GIT_CEILING_DIRECTORIES: tmpdir(), CLAUDE_PROJECT_DIR: p.dir };
  delete env.CLAUDE_CODE_SESSION_ID;
  const hook = JSON.parse(readFileSync(join(p.dir, '.claude/settings.json'), 'utf8')).hooks.PreToolUse.find((g) => /Bash/.test(g.matcher)).hooks[0].command;
  const h = spawnSync('sh', ['-c', hook], { cwd: p.dir, encoding: 'utf8', env: { ...env, TMPDIR: hookTmp },
    input: JSON.stringify({ session_id: hookSession, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'tu1', cwd, tool_input: { command: 'node .factory/scripts/thread.mjs 7 --repo o/r' } }) });
  assert.equal(h.status, hookStatus, h.stderr);
  return spawnSync('node', [join(p.dir, '.factory/scripts/thread.mjs'), '7', '--repo', 'o/r'], { cwd, encoding: 'utf8',
    env: { ...env, TMPDIR: bashTmp, ...(envSession ? { CLAUDE_CODE_SESSION_ID: envSession } : {}) } });
}
const put = (p, f, text) => writeFileSync(join(p.dir, '.factory/scripts', f), text);

test('sync: a project installed before #733 gets the new gate, thread and run-root in one pass, and its threads are read', () => {
  const p = project();
  for (const f of ['gate.mjs', 'thread.mjs', 'run-root.mjs']) put(p, f, old(f)); // as installed before #733
  assert.equal(bashCall(p).status, 0); // old pair: reads
  sync({ projectDir: p.dir });
  for (const f of ['gate.mjs', 'thread.mjs', 'run-root.mjs']) assert.equal(readFileSync(join(p.dir, '.factory/scripts', f), 'utf8'), now(f));
  const r = bashCall(p);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('Le texte.'));
});

test('half-synced states: new gate + old thread reads; old gate + new thread stops (blocked note); new thread + old run-root crashes closed', () => {
  const a = project();
  put(a, 'thread.mjs', old('thread.mjs'));
  assert.equal(bashCall(a).status, 0);

  const b = project();
  put(b, 'gate.mjs', old('gate.mjs'));
  const rb = bashCall(b);
  assert.equal(rb.status, 1);
  assert.equal(rb.stdout, '');
  assert.match(rb.stderr, /factory:blocked/);

  const c = project();
  put(c, 'run-root.mjs', old('run-root.mjs'));
  const rc = bashCall(c, { hookStatus: 1 }); // the new gate crashes too on the old run-root (exit 1: Claude Code lets the call through)
  assert.notEqual(rc.status, 0);
  assert.equal(rc.stdout, '');
  assert.match(rc.stderr, /SyntaxError[^\n]*gateWitnessed/);
});

test('same session, any folder (a sub-agent in a copy of the project): reads; a Bash whose session id differs from the hook\'s: stops', () => {
  const p = project();
  const copy = join(p.base, 'copy');
  cpSync(p.dir, copy, { recursive: true });
  assert.equal(bashCall(p, { cwd: copy }).status, 0);
  const r = bashCall(p, { hookSession: 'parent-session', envSession: 'child-session' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /factory:blocked/);
});

test('MECHANISM OF A BREAKAGE: when the hook and the Bash command do not share the same temp folder, a one-project run is told to block itself', () => {
  const p = project();
  const other = mkdtempSync(join(tmpdir(), 'scope733-othertmp-'));
  const r = bashCall(p, { bashTmp: other });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /factory:blocked/);
});

test('no session id in the Bash environment: even a fresh witness of ANOTHER session does not open the read (fail closed)', () => {
  const p = project();
  const r = bashCall(p, { hookSession: 'someone-else', envSession: null });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /factory:blocked/);
});
