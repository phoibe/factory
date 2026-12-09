import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findRoot, hookCommand } from '../agent/scripts/run-root.mjs';

// A routine serving several projects: one folder holding a clone per repository.
function layout() {
  const home = mkdtempSync(join(tmpdir(), 'routine-'));
  for (const name of ['habitudes', 'factory']) {
    const d = join(home, name);
    mkdirSync(join(d, '.factory/scripts'), { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'main', d]);
    for (const f of ['journal.mjs', 'run-root.mjs', 'gate.mjs', 'journal-check.mjs', 'fabrication.mjs']) cpSync(resolve('agent/scripts', f), join(d, '.factory/scripts', f));
  }
  return home;
}

test('findRoot picks the clone named by the run, or keeps a single-project folder', () => {
  const home = layout();
  assert.equal(findRoot(home, 'phoibe/factory'), join(home, 'factory'));
  assert.equal(findRoot(join(home, 'habitudes'), 'phoibe/habitudes'), join(home, 'habitudes'));
  assert.equal(findRoot(home, 'phoibe/inconnu'), home);
});

test('in a multi-project routine the hooks write the journal into the repository of the run', () => {
  const home = layout();
  const hook = (input) => spawnSync('sh', ['-c', hookCommand('journal.mjs')], { input: JSON.stringify({ session_id: `s-${process.pid}`, ...input }), env: { ...process.env, CLAUDE_PROJECT_DIR: home }, encoding: 'utf8' });
  assert.equal(hook({ hook_event_name: 'UserPromptSubmit', prompt: '{"repo":"phoibe/factory","issue":33,"stage":"foundation"}' }).status, 0);
  const skill = { hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_use_id: 'tu1', tool_input: { skill: 'writing-plans' } };
  hook(skill);
  hook(skill); // the same call seen twice (each clone's settings carry the hook) is recorded once
  const dir = join(home, 'factory/.factory/journal');
  const lines = readFileSync(join(dir, readdirSync(dir)[0]), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.kind), ['run', 'skill']);
  assert.ok(!existsSync(join(home, 'habitudes/.factory/journal')));
});

test('the hook command never fails when no factory script is there', () => {
  const r = spawnSync('sh', ['-c', hookCommand('gate.mjs')], { input: '{}', env: { ...process.env, CLAUDE_PROJECT_DIR: mkdtempSync(join(tmpdir(), 'empty-')) } });
  assert.equal(r.status, 0);
});

// Issue #733: the gate leaves a witness of its session each time it runs; thread.mjs reads only when it is there.
import { gateWitnessed, witnessGate } from '../agent/scripts/run-root.mjs';

// Witnesses go to a temp dir of their own, never to the machine's shared one.
function inOwnTmp(fn) {
  const prev = process.env.TMPDIR;
  process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'witness-'));
  try { fn(); } finally { if (prev === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = prev; }
}

test('the witness of the gate holds for its own session and only while recent', () => inOwnTmp(() => {
  const session = `w${process.pid}${Math.random().toString(36).slice(2, 8)}`;
  const t = 1_000_000_000_000;
  assert.equal(gateWitnessed(session, t), false);
  witnessGate(session, t);
  assert.equal(gateWitnessed(session, t + 1000), true);
  assert.equal(gateWitnessed(session, t + 11 * 60_000), false);
  assert.equal(gateWitnessed(`${session}x`, t + 1000), false);
}));

test('without a session id, no witness counts, not even a fresh one (fail closed)', () => inOwnTmp(() => {
  const session = `w${process.pid}${Math.random().toString(36).slice(2, 8)}`;
  const t = Date.now();
  witnessGate(session, t);
  assert.equal(gateWitnessed(session, t + 1000), true);
  assert.equal(gateWitnessed(null, t + 1000), false);
  assert.equal(gateWitnessed('', t + 1000), false);
  assert.equal(gateWitnessed('   ', t + 1000), false);
  assert.equal(gateWitnessed(undefined, t + 1000), false);
}));

test('an id with nothing left after sanitising has no witness, even after witnessGate of an empty id (fail closed)', () => inOwnTmp(() => {
  const t = Date.now();
  witnessGate('', t);
  witnessGate('!!!', t);
  for (const id of ['session', '!!!', '', '@@ @@']) assert.equal(gateWitnessed(id, t + 1000), false, id);
  assert.equal(existsSync(join(tmpdir(), 'factory-runs', 'session.gate')), false);
}));
