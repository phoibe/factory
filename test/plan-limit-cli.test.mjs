import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, stopForPlanLimit, readPlanLimitNote, projectKey } from '../agent/scripts/plan-limit.mjs';

const NOW = Date.parse('2026-11-28T15:00:00.000Z');
const SESSION = '<!-- factory-session -->';
const HUB = 'repos/phoibe/factory/contents/pause.json';
const httpError = (code) => Object.assign(new Error(`gh: error (HTTP ${code})`), { stderr: `gh: error (HTTP ${code})` });

// A fake GitHub behind `gh api …`: the hub file, the factory's branches, and the issues' comments and labels.
function fakeGitHub({ hub = null, branch = Boolean(hub), comments = {}, put = [] } = {}) {
  const state = { hub, sha: hub ? 'sha-1' : null, branch, comments, puts: [...put], labels: [] };
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    assert.equal(args[0], 'api');
    let method = 'GET';
    let path = null;
    const fields = {};
    for (let i = 1; i < args.length; i++) {
      if (args[i] === '-X') method = args[++i];
      else if (args[i] === '-f' || args[i] === '-F') { const [k, ...v] = args[++i].split('='); fields[k] = v.join('='); }
      else if (!args[i].startsWith('-') && path === null) path = args[i];
    }
    if (path.startsWith(HUB)) {
      if (method === 'GET') {
        if (!state.hub) throw httpError(404);
        return JSON.stringify({ sha: state.sha, content: Buffer.from(JSON.stringify(state.hub)).toString('base64') });
      }
      const scripted = state.puts.shift();
      if (scripted) scripted(state);
      if (typeof scripted === 'number') throw httpError(scripted);
      if (state.forbid) throw httpError(state.forbid);
      if (!state.branch) throw httpError(404);
      if ((fields.sha || null) !== state.sha) throw httpError(409);
      assert.equal(fields.branch, 'claude/factory-pause');
      state.hub = JSON.parse(Buffer.from(fields.content, 'base64').toString('utf8'));
      state.sha = `sha-${calls.length}`;
      return '{}';
    }
    if (path === 'repos/phoibe/factory/git/ref/heads/claude/factory-pause') { if (!state.branch) throw httpError(404); return '{"object":{"sha":"x"}}'; }
    if (path === 'repos/phoibe/factory/git/ref/heads/main') return '{"object":{"sha":"main-sha"}}';
    if (path === 'repos/phoibe/factory/git/refs' && method === 'POST') {
      assert.deepEqual(fields, { ref: 'refs/heads/claude/factory-pause', sha: 'main-sha' });
      state.branch = true; return '{}';
    }
    let m = /^repos\/o\/r\/issues\/(\d+)\/comments\?per_page=100$/.exec(path);
    if (m && method === 'GET') return JSON.stringify(state.comments[m[1]] || []);
    m = /^repos\/o\/r\/issues\/(\d+)\/comments$/.exec(path);
    if (m && method === 'POST') { (state.comments[m[1]] ||= []).push({ id: 900 + Number(m[1]), body: fields.body, user: { login: 'claude[bot]' } }); return '{}'; }
    m = /^repos\/o\/r\/issues\/comments\/(\d+)$/.exec(path);
    if (m && method === 'PATCH') {
      for (const list of Object.values(state.comments)) for (const c of list) if (String(c.id) === m[1]) c.body = fields.body;
      return '{}';
    }
    m = /^repos\/o\/r\/issues\/(\d+)\/labels\/factory:running$/.exec(path);
    if (m && method === 'DELETE') { state.labels.push(Number(m[1])); if (m[1] === '8') throw httpError(404); return '{}'; }
    throw new Error(`unexpected gh call ${args.join(' ')}`);
  };
  return { gh, calls, state };
}

function fakeGit({ branch = 'claude/issue-7-x', dirty = true, upstream = false } = {}) {
  const calls = [];
  const git = (args) => {
    calls.push(args);
    const cmd = args.join(' ');
    if (cmd === 'rev-parse --abbrev-ref HEAD') return branch;
    if (cmd === 'status --porcelain') return dirty ? ' M src/a.js' : '';
    if (cmd.startsWith('rev-list --count')) { if (!upstream) throw new Error('no upstream'); return '1'; }
    if (cmd === 'config --get remote.origin.url') return 'https://github.com/o/r.git';
    return '';
  };
  return { git, calls };
}

const sessionComment = (id, extra = '') => ({ id, body: `Dernier lancement\n${SESSION}${extra}`, user: { login: 'claude[bot]' } });
const project = () => {
  const root = mkdtempSync(join(tmpdir(), 'plan-limit-'));
  mkdirSync(join(root, '.factory/journal'), { recursive: true });
  return root;
};
const run = { repo: 'o/r', issue: 7, pr: 8, stage: 'build' };
const limit = { scope: 'model', family: 'fable', until: Date.parse('2026-11-28T17:00:00.000Z') };
const journal = (root, s = 's1') => readFileSync(join(root, '.factory/journal', `${s}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

test('a first refusal records the pause on the hub, notes the card, saves the work and unlocks the card', () => {
  const root = project();
  const hub = fakeGitHub({ comments: { 7: [sessionComment(1)], 8: [sessionComment(2)] } });
  const git = fakeGit();
  const res = stopForPlanLimit({ limit, run, root, gh: hub.gh, git: git.git, now: NOW, journalFile: join(root, '.factory/journal/s1.jsonl') });
  assert.equal(res.first, true);
  assert.deepEqual(res.firstCard, { repo: 'o/r', issue: 7 });
  assert.equal(res.hubSince, '2026-11-28T15:00:00.000Z');
  assert.deepEqual(hub.state.hub, { v: 1, since: '2026-11-28T15:00:00.000Z', until: limit.until, scope: 'model', family: 'fable', first: { key: projectKey('o/r'), issue: 7 } });
  assert.ok(hub.calls.some((c) => c.join(' ').includes('git/refs')), 'the hub branch is created from main on its first use');
  for (const n of ['7', '8']) {
    const note = readPlanLimitNote(hub.state.comments[n][0].body);
    assert.deepEqual(note, { at: '2026-11-28T15:00:00.000Z', stage: 'build', issue: 7, pr: 8, scope: 'model', family: 'fable', until: limit.until,
      first: true, firstCard: { repo: 'o/r', issue: 7 }, hubSince: '2026-11-28T15:00:00.000Z' });
    assert.ok(hub.state.comments[n][0].body.startsWith(`Dernier lancement\n${SESSION}`));
  }
  assert.deepEqual(hub.state.labels, [7, 8]);
  const cmds = git.calls.map((c) => c.join(' '));
  assert.ok(cmds.includes('add -A'));
  assert.ok(cmds.includes('commit --quiet --no-verify -m wip: limite du forfait atteinte'));
  assert.ok(cmds.some((c) => c.startsWith('push') && c.includes('--no-verify')));
  assert.deepEqual(journal(root).map((e) => e.kind), ['plan-limit']);
});

test('a second card while the pause holds joins it: no hub write, first card named', () => {
  const root = project();
  const first = { v: 1, since: '2026-11-28T14:00:00.000Z', until: limit.until, scope: 'model', family: 'fable', first: { repo: 'o/p', issue: 12 } };
  const hub = fakeGitHub({ hub: first, comments: { 7: [sessionComment(1)] } });
  const res = stopForPlanLimit({ limit, run: { ...run, pr: null }, root, gh: hub.gh, git: fakeGit().git, now: NOW });
  assert.deepEqual(res, { first: false, firstCard: { key: projectKey('o/p'), issue: 12 }, hubSince: '2026-11-28T14:00:00.000Z' });
  assert.ok(!hub.calls.some((c) => c.includes('PUT')));
  assert.equal(readPlanLimitNote(hub.state.comments[7][0].body).first, false);
});

test('a hub write answered 409 reads the hub again and joins the pause written meanwhile', () => {
  const other = { v: 1, since: '2026-11-28T14:59:00.000Z', until: limit.until, scope: 'model', family: 'fable', first: { repo: 'o/p', issue: 12 } };
  const hub = fakeGitHub({ branch: true, put: [(s) => { s.hub = other; s.sha = 'sha-other'; }] });
  const res = stopForPlanLimit({ limit, run, root: project(), gh: hub.gh, git: fakeGit().git, now: NOW });
  assert.deepEqual(res, { first: false, firstCard: { key: projectKey('o/p'), issue: 12 }, hubSince: '2026-11-28T14:59:00.000Z' });
  assert.deepEqual(hub.state.hub, other);
});

test('a hub write refused 403 still notes and unlocks the card, which counts as first', () => {
  const hub = fakeGitHub({ comments: { 7: [sessionComment(1)] } });
  hub.state.branch = true;
  hub.state.forbid = 403;
  const res = stopForPlanLimit({ limit, run, root: project(), gh: hub.gh, git: fakeGit().git, now: NOW });
  assert.deepEqual(res, { first: true, firstCard: { repo: 'o/r', issue: 7 }, hubSince: null });
  assert.equal(readPlanLimitNote(hub.state.comments[7][0].body).hubSince, null);
  // No session comment on the PR: one is posted, with the markers and the note.
  const posted = hub.state.comments[8][0].body;
  assert.ok(posted.includes(SESSION) && posted.includes('<!-- factory-agent -->'));
  assert.equal(readPlanLimitNote(posted).first, true);
  assert.deepEqual(hub.state.labels, [7, 8]);
});

test('a run resumed from a pause ends it before claiming: a new refusal is a new limit', () => {
  const old = { v: 1, since: '2026-11-28T14:00:00.000Z', until: limit.until, scope: 'model', family: 'fable', first: { repo: 'o/p', issue: 12 } };
  const hub = fakeGitHub({ hub: old });
  const res = stopForPlanLimit({ limit, run: { ...run, planLimit: old.since }, root: project(), gh: hub.gh, git: fakeGit().git, now: NOW });
  assert.equal(res.first, true);
  assert.equal(res.hubSince, '2026-11-28T15:00:00.000Z');
  assert.equal(hub.state.hub.since, '2026-11-28T15:00:00.000Z');
});

test('only a claude/ branch is committed and pushed', () => {
  const git = fakeGit({ branch: 'main' });
  stopForPlanLimit({ limit, run, root: project(), gh: fakeGitHub().gh, git: git.git, now: NOW });
  assert.deepEqual(git.calls.map((c) => c.join(' ')), ['rev-parse --abbrev-ref HEAD']);
});

// The CLI: a transcript like Claude Code's, holding the routine prompt with the run JSON.
function cli({ stage = 'build', extra = '' } = {}) {
  const root = project();
  const projectsDir = mkdtempSync(join(tmpdir(), 'plan-limit-projects-'));
  mkdirSync(join(projectsDir, 'p'));
  const prompt = `{"repo":"o/r","issue":7,"pr":8,"stage":"${stage}"${extra}}`;
  writeFileSync(join(projectsDir, 'p', 's1.jsonl'), `${JSON.stringify({ type: 'user', timestamp: '2026-11-28T14:00:00Z', message: { content: prompt } })}\n`);
  const out = [];
  return { root, projectsDir, out, log: (l) => out.push(l) };
}

test('--model with a text that is not the plan limit says so, exits 1 and calls nothing', () => {
  const c = cli();
  writeFileSync(join(c.root, 'err.txt'), 'Error: read ECONNRESET');
  const hub = fakeGitHub();
  const git = fakeGit();
  const code = main(['--model', 'fable', '--text-file', join(c.root, 'err.txt')], { gh: hub.gh, git: git.git, cwd: c.root, now: NOW, projectsDir: c.projectsDir, log: c.log });
  assert.equal(code, 1);
  assert.deepEqual(c.out, ["Ce n'est pas la limite du forfait : continue comme d'habitude."]);
  assert.deepEqual(hub.calls, []);
  assert.deepEqual(git.calls, []);
});

test('--model with a plan-limit text stops the run and tells the pilot to end it', () => {
  const c = cli();
  writeFileSync(join(c.root, 'err.txt'), "You've hit your limit · resets 6pm (Europe/Paris)");
  const hub = fakeGitHub({ comments: { 7: [sessionComment(1)], 8: [sessionComment(2)] } });
  const code = main(['--model', 'sonnet', '--text-file', join(c.root, 'err.txt')], { gh: hub.gh, git: fakeGit().git, cwd: c.root, now: NOW, projectsDir: c.projectsDir, log: c.log });
  assert.equal(code, 0);
  assert.deepEqual(c.out, ['Limite du forfait atteinte : run arrêté. Termine le run maintenant, sans rien publier d\'autre.']);
  assert.equal(hub.state.hub.until, Date.parse('2026-11-28T17:00:00.000Z'));
  assert.equal(hub.state.hub.scope, 'all');
  assert.deepEqual(journal(c.root).map((e) => e.kind), ['plan-limit']);
});

test('--model keeps the family the text names', () => {
  const c = cli();
  writeFileSync(join(c.root, 'err.txt'), "You've hit your Opus limit");
  const hub = fakeGitHub();
  main(['--model', 'sonnet', '--text-file', join(c.root, 'err.txt')], { gh: hub.gh, git: fakeGit().git, cwd: c.root, now: NOW, projectsDir: c.projectsDir, log: c.log });
  assert.equal(hub.state.hub.family, 'opus');
  assert.equal(hub.state.hub.scope, 'model');
});

test('a question run does nothing, whatever the refusal', () => {
  const c = cli({ stage: 'question' });
  writeFileSync(join(c.root, 'err.txt'), 'Claude AI usage limit reached|1795881600');
  const hub = fakeGitHub();
  const git = fakeGit();
  assert.equal(main(['--model', 'fable', '--text-file', join(c.root, 'err.txt')], { gh: hub.gh, git: git.git, cwd: c.root, now: NOW, projectsDir: c.projectsDir, log: c.log }), 0);
  assert.deepEqual(hub.calls, []);
  assert.ok(!git.calls.some((a) => ['add', 'commit', 'push'].includes(a[0])));
  const root = project();
  writeFileSync(join(root, '.factory/journal/s2.jsonl'), `${JSON.stringify({ t: '1', kind: 'run', stage: 'question', issue: 7, pr: null, repo: 'o/r' })}\n`);
  const input = JSON.stringify({ hook_event_name: 'StopFailure', error: 'rate_limit', session_id: 's2', cwd: root });
  assert.equal(main(['--hook'], { stdin: input, gh: hub.gh, git: git.git, env: { CLAUDE_PROJECT_DIR: root }, now: NOW, log: () => {} }), 0);
  assert.deepEqual(hub.calls, []);
});

test('--hook with another failure than rate_limit calls nothing', () => {
  const hub = fakeGitHub();
  const git = fakeGit();
  const input = JSON.stringify({ hook_event_name: 'StopFailure', error: 'overloaded', session_id: 's3' });
  assert.equal(main(['--hook'], { stdin: input, gh: hub.gh, git: git.git, env: {}, now: NOW, log: () => {} }), 0);
  assert.deepEqual(hub.calls, []);
  assert.deepEqual(git.calls, []);
});

test('--hook with rate_limit stops the run of the session journal as the pilot', () => {
  const root = project();
  writeFileSync(join(root, '.factory/journal/s4.jsonl'), `${JSON.stringify({ t: '1', kind: 'run', stage: 'build', issue: 7, pr: null, repo: 'o/r' })}\n`);
  const hub = fakeGitHub({ comments: { 7: [sessionComment(1)] } });
  const input = JSON.stringify({ hook_event_name: 'StopFailure', error: 'rate_limit', error_details: "You've hit your Fable limit", session_id: 's4', cwd: root });
  assert.equal(main(['--hook'], { stdin: input, gh: hub.gh, git: fakeGit().git, env: { CLAUDE_PROJECT_DIR: root }, now: NOW, log: () => {} }), 0);
  assert.equal(readPlanLimitNote(hub.state.comments[7][0].body).scope, 'pilot');
  assert.deepEqual(journal(root, 's4').map((e) => e.kind), ['run', 'plan-limit']);
});

test('with no argument it is the hook: the installed command runs the script bare', () => {
  const root = project();
  writeFileSync(join(root, '.factory/journal/s5.jsonl'), `${JSON.stringify({ t: '1', kind: 'run', stage: 'build', issue: 7, pr: null, repo: 'o/r' })}\n`);
  const hub = fakeGitHub({ comments: { 7: [sessionComment(1)] } });
  const out = [];
  const input = JSON.stringify({ hook_event_name: 'StopFailure', error: 'rate_limit', session_id: 's5', cwd: root });
  assert.equal(main([], { stdin: input, gh: hub.gh, git: fakeGit().git, env: { CLAUDE_PROJECT_DIR: root }, now: NOW, log: (l) => out.push(l) }), 0);
  assert.equal(hub.state.hub.scope, 'all');
  assert.deepEqual(out, []);
});

test('--hook never fails, even on unreadable input', () => {
  assert.equal(main(['--hook'], { stdin: 'not json', gh: () => { throw new Error('x'); }, git: () => { throw new Error('x'); }, env: {}, now: NOW, log: () => {} }), 0);
});

test('--end ends the pause that started at the given time', () => {
  const old = { v: 1, since: '2026-11-28T14:00:00.000Z', until: null, scope: 'all', family: null, first: { repo: 'o/p', issue: 12 } };
  const hub = fakeGitHub({ hub: old });
  const out = [];
  assert.equal(main(['--end', old.since], { gh: hub.gh, now: NOW, log: (l) => out.push(l) }), 0);
  assert.equal(hub.state.hub.endedAt, '2026-11-28T15:00:00.000Z');
  assert.deepEqual(out, ['Pause terminée.']);
  assert.equal(main(['--end', old.since], { gh: () => { throw httpError(403); }, now: NOW, log: () => {} }), 0);
});

// Issue #732: the hub lives on a public branch of the factory. It never names a project (a private one would be
// published there); the card notes of a project never name another project either.
test('the hub and the card notes never name the project, nor another project', () => {
  const root = project();
  const hub = fakeGitHub({ comments: { 7: [sessionComment(1)], 8: [sessionComment(2)] } });
  stopForPlanLimit({ limit, run: { ...run, repo: 'o/secret-app' }, root, gh: hub.gh, git: fakeGit().git, now: NOW });
  const written = JSON.stringify(hub.state.hub);
  assert.ok(!/secret-app|"o\//.test(written), written);
  assert.equal(hub.state.hub.first.issue, 7);

  // Another project joins that pause: its note neither names the first project nor links to it.
  const other = fakeGitHub({ hub: hub.state.hub, comments: { 7: [sessionComment(1)] } });
  const res = stopForPlanLimit({ limit, run: { ...run, repo: 'o/public-site', pr: null }, root: project(), gh: other.gh, git: fakeGit().git, now: NOW + 60_000 });
  assert.equal(res.first, false);
  assert.ok(!JSON.stringify(res).includes('secret-app'));
  assert.ok(!other.state.comments[7][0].body.includes('secret-app'));

  // A card of the first project joining it knows the first card is its own.
  const same = fakeGitHub({ hub: hub.state.hub, comments: { 9: [sessionComment(1)] } });
  const back = stopForPlanLimit({ limit, run: { ...run, repo: 'o/secret-app', issue: 9, pr: null }, root: project(), gh: same.gh, git: fakeGit().git, now: NOW + 60_000 });
  assert.deepEqual(back.firstCard, { repo: 'o/secret-app', issue: 7 });
});

test('a hub written before #732 (a project named in clear) is read without naming another project', () => {
  const old = { v: 1, since: '2026-11-28T14:00:00.000Z', until: limit.until, scope: 'model', family: 'fable', first: { repo: 'o/secret-app', issue: 12 } };
  const hub = fakeGitHub({ hub: old, comments: { 7: [sessionComment(1)] } });
  const res = stopForPlanLimit({ limit, run: { ...run, pr: null }, root: project(), gh: hub.gh, git: fakeGit().git, now: NOW });
  assert.equal(res.first, false);
  assert.ok(!JSON.stringify(res).includes('secret-app'));
  assert.ok(!hub.state.comments[7][0].body.includes('secret-app'));
});
