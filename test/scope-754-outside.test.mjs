// Scope check of issue #754: what the frozen stages, the wake-ups and the new sign of life can break outside the
// files they changed. Each test states one fact that keeps the change safe and runs the real code for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { github } from '../scripts/lib/github.mjs';
import { readWatch, writeWatch, watchStep } from '../scripts/lib/watch.mjs';
import { FROZEN_MS, FROZEN_MAX_TRIES } from '../scripts/lib/frozen.mjs';
import { retriedState, frozenLine } from '../panel/frozen.mjs';
import { retriedLine } from '../panel/live.mjs';
import { WAKE_GUIDE_URL } from '../panel/wake.mjs';
import { wakeAll } from '../scripts/wake.mjs';
import { keyClient } from '../scripts/runners.mjs';
import { eventFromPayload } from '../scripts/relay.mjs';
import { decide } from '../scripts/lib/decide.mjs';
import { ALERTS_STATE } from '../scripts/relay/frozen.mjs';

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    if (f === 'node_modules' || f === '.git' || f === '__pycache__') continue;
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const text = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };

test('every GitHub call of the relay exists in the real client, not only in the fake world of the tests', () => {
  const real = new Set(Object.keys(github({ token: 't', repo: 'o/r', fetchImpl: async () => { throw new Error('no network'); } })));
  const missing = [];
  for (const f of walk('scripts/relay')) {
    for (const m of text(f).matchAll(/\bgh\.(\w+)/g)) if (!real.has(m[1])) missing.push(`${f}: gh.${m[1]}`);
  }
  assert.deepEqual([...new Set(missing)], []);
  // The ones the frozen rule added or leans on.
  for (const name of ['openRuns', 'runsSince', 'commitJobs', 'jobAnnotations', 'runJobs', 'getJob', 'getCommit', 'listCommentsSince', 'listPulls', 'getState', 'setState', 'assertTurn', 'dispatch']) {
    assert.ok(real.has(name), name);
  }
});

test('nothing outside the frozen rule calls watchStep or reads the limits it replaced, and the watch note has two readers only', () => {
  const files = ['scripts', 'panel', 'agent', 'server', 'tools', 'outils', 'e2e', 'a11y', '.github', 'defaults', 'schema'].flatMap((d) => walk(d));
  const using = (re) => files.filter((f) => re.test(text(f))).sort();
  assert.deepEqual(using(/\bwatchStep\b/), ['scripts/lib/watch.mjs', 'scripts/relay/frozen.mjs']);
  assert.deepEqual(using(/WATCH_LOST_MS|WATCH_MAX_TRIES/), []);
  // The note's text is parsed in lib/watch.mjs (the relay) and in panel/frozen.mjs (the card line): nowhere else.
  assert.deepEqual(using(/factory-watch/), ['panel/frozen.mjs', 'scripts/lib/watch.mjs']);
});

test('a watch note written by the relay before #754 is carried on by the new rule and shown by the panel', () => {
  const T = Date.parse('2026-12-10T10:00:00Z');
  // A preview check noted by the old relay, already started again once (its old limit was 2 tries).
  const old = { kind: 'preview', sha: 'abc', at: T, tries: 1 };
  const body = writeWatch('Closes #1', old);
  assert.deepEqual(readWatch(body), old);
  assert.equal(watchStep(old, { now: T + 80 * 60_000, running: true, lastEventAt: 0 }).action, 'wait', 'running: never started again');
  const again = watchStep(old, { now: T + FROZEN_MS, running: false, lastEventAt: 0 });
  assert.deepEqual([again.action, again.state.tries, again.state.started], ['retry', 2, false]);
  // At its old limit: one more try under the new one, then the block. Never a block at once.
  const last = watchStep({ ...old, tries: 2 }, { now: T + FROZEN_MS, running: false, lastEventAt: 0 });
  assert.deepEqual([last.action, last.state.tries], ['retry', FROZEN_MAX_TRIES]);
  // A live-site note of the old relay carries no sha of its own: its check's commit counts.
  const release = { kind: 'production', check: { pr: 4, sha: 'm1', release: { issue: 50 } }, at: T, tries: 0 };
  const checked = watchStep(release, { now: T + FROZEN_MS, running: false, lastEventAt: 0 });
  assert.deepEqual([checked.action, checked.state.sha, checked.state.check], ['retry', 'm1', release.check]);
  // The panel reads the same note: the line on the card, for the PR's current commit only.
  assert.equal(frozenLine(retriedState(body), 'UTC'), 'Relancée automatiquement à 10h00 (essai 1 sur 3)');
  const card = { number: 10, body, pull_request: {}, column: 'checks' };
  assert.equal(retriedLine(card, { lane: 'working', running: false, head: 'abc', timeZone: 'UTC' }), 'Relancée automatiquement à 10h00 (essai 1 sur 3)');
  assert.equal(retriedLine(card, { lane: 'working', running: false, head: 'other', timeZone: 'UTC' }), null);
  assert.equal(retriedState(writeWatch('x', { ...old, tries: 0 })), null, 'a check never started again shows no line');
});

// The hook exactly as every project's agent runs it: the journal hook's own process, which starts the beat in a
// detached process, which calls `gh`. Only `gh` is replaced (a script that records its calls).
test('the journal hook, run as the agent runs it, still writes the sign of life: once, stamped, nothing left on its way', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'scope754-'));
  const project = join(tmp, 'r');
  const session = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  mkdirSync(join(project, '.factory/journal'), { recursive: true });
  writeFileSync(join(project, '.factory/journal', `${session}.jsonl`), `${JSON.stringify({ kind: 'run', repo: 'o/r', issue: 7, pr: 9, stage: 'build' })}\n`);
  mkdirSync(join(tmp, 'bin'));
  mkdirSync(join(tmp, 'tmp'));
  const log = join(tmp, 'gh.log');
  const comments = join(tmp, 'comments.json');
  writeFileSync(comments, JSON.stringify([{ id: 31, body: '<!-- factory-agent -->\n<!-- factory-session -->\nDernier lancement', user: { login: 'github-actions[bot]' } }]));
  writeFileSync(join(tmp, 'bin/gh'), '#!/bin/sh\nprintf \'%s\\n=====\\n\' "$*" >> "$GH_LOG"\ncase "$*" in *PATCH*) echo "{}" ;; *) cat "$GH_COMMENTS" ;; esac\n');
  chmodSync(join(tmp, 'bin/gh'), 0o755);
  const env = { ...process.env, PATH: `${join(tmp, 'bin')}:${process.env.PATH}`, TMPDIR: join(tmp, 'tmp'), GH_LOG: log, GH_COMMENTS: comments, CLAUDE_PROJECT_DIR: project };
  const hook = () => spawnSync(process.execPath, [resolve('agent/scripts/journal.mjs')], {
    env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: '', stderr: '' }, session_id: session, cwd: project }),
  });
  const stamp = join(tmp, 'tmp/factory-runs', `${session}.alive`);
  const calls = () => text(log).split('\n=====\n').filter(Boolean);
  const settled = async () => {
    for (let i = 0; i < 100 && (!existsSync(stamp) || existsSync(`${stamp}.pending`)); i++) await new Promise((r) => setTimeout(r, 100));
  };

  const before = Date.now();
  assert.equal(hook().status, 0);
  await settled();
  assert.ok(existsSync(stamp), `the beat's time is stamped once it went through\n${calls().join('\n')}`);
  assert.ok(!existsSync(`${stamp}.pending`), 'no beat left on its way');
  const at = Number(readFileSync(stamp, 'utf8'));
  assert.ok(at >= before - 1000 && at <= Date.now(), 'stamped at the time of the beat: the next one is due ten minutes later');
  const patches = calls().filter((c) => c.includes('PATCH'));
  assert.equal(patches.length, 2, 'the comment of the issue and of the PR');
  for (const p of patches) {
    assert.match(p, /repos\/o\/r\/issues\/comments\/31/);
    assert.match(p, /<!-- factory-alive \d{4}-\d\d-\d\dT[\d:.]+Z -->/);
    assert.match(p, /<!-- factory-session -->/, 'the rest of the comment is kept');
  }
  assert.deepEqual(calls().filter((c) => !c.includes('PATCH')).map((c) => /issues\/(\d+)\/comments/.exec(c)?.[1]), ['7', '9']);

  // The next tool calls, within the ten minutes: no other beat, no other GitHub call.
  const seen = calls().length;
  assert.equal(hook().status, 0);
  assert.equal(hook().status, 0);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(calls().length, seen);
  assert.ok(!existsSync(`${stamp}.pending`));
});

test('a stamp left by the sign of life installed before #754 (a plain time) still holds the next beat back', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'scope754-'));
  const prev = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  try {
    const { heartbeat, BEAT_MINUTES } = await import('../agent/scripts/alive.mjs');
    const session = 'ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee';
    const journal = join(tmp, 'j.jsonl');
    writeFileSync(journal, `${JSON.stringify({ kind: 'run', repo: 'o/r', issue: 1 })}\n`);
    mkdirSync(join(tmp, 'factory-runs'));
    const now = Date.parse('2026-12-10T10:00:00Z');
    // The old script wrote the time of the beat it started, in the same file.
    writeFileSync(join(tmp, 'factory-runs', `${session}.alive`), String(now - 60_000));
    const launched = [];
    const launch = (...a) => launched.push(a);
    assert.equal(heartbeat({ session, journalFile: journal, now, launch }), false);
    assert.equal(heartbeat({ session, journalFile: journal, now: now + (BEAT_MINUTES - 1) * 60_000, launch }), true);
    assert.equal(launched.length, 1);
  } finally {
    if (prev === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = prev;
  }
});

// The regular wake-up end to end on this side: scripts/wake.mjs with the real clients (keyClient, github), GitHub
// answered by a local stand-in. What it sends is what the relay of every project already reads as a tick.
test("the wake-up's dispatch, sent through the real clients, is the tick every project's relay reads; no project is named in its log", async () => {
  const NOW = Date.parse('2026-12-10T12:00:00Z');
  const sent = [];
  const json = (data, status = 200) => new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const runsOf = { 'o/app': [], 'phoibe/factory': [{ created_at: new Date(NOW - 10 * 60_000).toISOString(), event: 'schedule' }] };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = init.method || 'GET';
    sent.push({ method, path: u.pathname + u.search, body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.authorization });
    if (u.pathname === '/user/repos') return json([{ id: 11, full_name: 'o/app', default_branch: 'trunk', private: true }, { id: 12, full_name: 'o/notes', default_branch: 'main', private: true }]);
    const m = /^\/repos\/([^/]+\/[^/]+)\/actions\/workflows\/factory\.yml\/(runs|dispatches)$/.exec(u.pathname);
    if (m && m[2] === 'dispatches' && method === 'POST') return json(null, 204);
    if (m && m[2] === 'runs') return m[1] in runsOf ? json({ total_count: runsOf[m[1]].length, workflow_runs: runsOf[m[1]] }) : json({ message: 'Not Found' }, 404);
    return json({ message: 'Not Found' }, 404);
  };
  const lines = [];
  try {
    const gh = github({ token: 'own-token', repo: 'phoibe/factory' });
    const out = await wakeAll({ keyApi: keyClient('key-token'), own: { repo: 'phoibe/factory', branch: 'main', request: gh.request }, now: () => NOW, log: (l) => lines.push(l) });
    assert.deepEqual(out, { woken: 2, skipped: 0, failed: 0 });
  } finally { globalThis.fetch = realFetch; }
  const posts = sent.filter((c) => c.method === 'POST');
  assert.deepEqual(posts.map((c) => [c.path, c.auth, c.body]), [
    ['/repos/o/app/actions/workflows/factory.yml/dispatches', 'Bearer key-token', { ref: 'trunk', inputs: { payload: '{"tick":true}' } }],
    ['/repos/phoibe/factory/actions/workflows/factory.yml/dispatches', 'Bearer own-token', { ref: 'main', inputs: { payload: '{"tick":true}' } }],
  ]);
  // Read by the relay as GitHub's own scheduled tick is: the queue check that runs the guard, nothing else.
  for (const p of posts) {
    const ev = eventFromPayload('workflow_dispatch', { inputs: p.body.inputs, repository: { owner: { login: 'o' } } });
    assert.deepEqual([ev.kind, ev.number], ['tick', null]);
    assert.deepEqual({ ...ev, event: 'schedule' }, eventFromPayload('schedule', { repository: { owner: { login: 'o' } } }), 'the same event, but for the name GitHub gave it');
    assert.equal(decide(ev, { maxParallel: 2, stages: {} }, { inFlight: 0 }).type, 'dequeue');
  }
  // A repository without factory.yml (o/notes) is read and left alone; no line of the public log names a project.
  assert.ok(sent.some((c) => c.path.startsWith('/repos/o/notes/')));
  assert.ok(!posts.some((c) => c.path.includes('o/notes')));
  assert.ok(lines.length >= 2 && !lines.some((l) => /o\/app|o\/notes|\bapp\b|\bnotes\b/.test(l)), lines.join('\n'));
});

test('the guard notes its passes and its alerts under names no other factory state uses', () => {
  const users = {};
  for (const f of walk('scripts')) {
    for (const m of text(f).matchAll(/\b[gs]etState(?:\?\.)?\(\s*(?:'([\w-]+)'|(ALERTS_STATE))/g)) (users[m[1] || ALERTS_STATE] ||= new Set()).add(f);
  }
  assert.deepEqual([...users.guard].sort(), ['scripts/relay/events.mjs', 'scripts/relay/watch.mjs']);
  assert.deepEqual([...users[ALERTS_STATE]], ['scripts/relay/frozen.mjs']);
  assert.deepEqual(Object.keys(users).sort(), [ALERTS_STATE, 'guard', 'hunt', 'preprod-retired', 'suite', 'sync', 'version-tag'].sort());
});

test("the panel's wake-up line reads the factory's own repository and links to a guide that is in it", () => {
  const m = /^https:\/\/github\.com\/phoibe\/factory\/blob\/main\/(.+)$/.exec(WAKE_GUIDE_URL);
  assert.ok(m && existsSync(m[1]), WAKE_GUIDE_URL);
  const repoIn = (f) => /FACTORY_REPO = '([^']+)'/.exec(text(f))?.[1];
  assert.equal(repoIn('panel/wake.mjs'), repoIn('panel/common.mjs'));
  assert.ok(existsSync('.github/workflows/wake.yml'), 'the workflow the line reads the runs of');
});
