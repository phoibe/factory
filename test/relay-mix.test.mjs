// Issue #706: checks run on the mix of the PR and its target branch; the PR notes which target commit was checked, and
// the merge asks for new checks instead when that branch moved since.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L, CHECKS_FAILED_MARKER } from '../scripts/lib/labels.mjs';
import { readChecked, writeChecked } from '../scripts/lib/checked.mjs';
import { markGitHubDown } from '../scripts/lib/ratelimit.mjs';

const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: true, checks: true }, review: { maxLoops: 3 } };
const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', FACTORY_ROUTINE_TOKEN: 'tok' };
const quiet = () => {};
const payloadOf = (body) => JSON.parse(JSON.parse(body).text.split('\n\n').slice(1).join('\n\n'));

// A small fake GitHub: issues and PRs live in `state`, branch tips in `state.tips`, every write is recorded in `calls`.
function fakeGh(state) {
  const calls = [];
  const find = (n) => state.issues.find((i) => i.number === n) || state.prs.find((p) => p.number === n);
  const asIssue = (i) => ({ state: i.open === false ? 'closed' : 'open', ...i, labels: (i.labels || []).map((name) => ({ name })) });
  return {
    calls,
    getIssue: async (n) => { const i = find(n); return i && asIssue(i); },
    updateIssue: async (n, patch) => { Object.assign(find(n), patch); },
    getRepo: async () => ({ default_branch: 'main' }),
    getBranch: async (name) => ({ object: { sha: state.tips[name] } }),
    dispatch: async (wf, ref, inputs) => calls.push(['dispatch', wf, ref, inputs]),
    react: async (id, c) => calls.push(['react', id, c]),
    getPr: async (n) => state.prs.find((p) => p.number === n),
    listPulls: async () => state.prs.filter((p) => p.state !== 'closed'),
    listClosedPulls: async () => state.prs.filter((p) => p.state === 'closed'),
    listIssues: async ({ labels }) => [...state.issues, ...state.prs.map((p) => ({ ...p, pull_request: {} }))]
      .filter((i) => i.open !== false && i.state !== 'closed' && (i.labels || []).includes(labels)).map(asIssue),
    listOpenIssues: async () => [...state.issues, ...state.prs.map((p) => ({ ...p, pull_request: {} }))].filter((i) => i.open !== false && i.state !== 'closed').map(asIssue),
    listComments: async (n) => state.comments?.[n] || [],
    listEvents: async (n) => state.events?.[n] || [],
    comment: async (n, body) => calls.push(['comment', n, body]),
    addLabels: async (n, ls) => { calls.push(['add', n, ...ls]); const i = find(n); if (i) i.labels = [...new Set([...(i.labels || []), ...ls])]; },
    removeLabel: async (n, l) => { calls.push(['remove', n, l]); const i = find(n); if (i) i.labels = (i.labels || []).filter((x) => x !== l); },
    merge: async (n) => calls.push(['merge', n]),
    closeIssue: async (n) => { calls.push(['close', n]); const i = find(n); if (i) i.open = false; },
    deployments: async () => [{ id: 1 }],
    recentDeployments: async () => state.deployments || [{ id: 1, environment: 'Preview' }],
    deploymentStatuses: async () => [{ state: 'success', environment_url: 'https://preview.example' }],
    compareAll: async (b, h) => (state.compare ? state.compare(b, h) : null),
    // The project's files: its factory settings from state.config, every other file present and empty.
    getContent: async (path, ref) => {
      calls.push(['content', path, ref]);
      if (path !== 'factory.config.json') return { content: '' };
      return state.config ? { content: Buffer.from(JSON.stringify(state.config)).toString('base64') } : null;
    },
  };
}
function make(gh, cfg = config) {
  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push(init);
    return { ok: true, status: 200, text: async () => '', json: async () => ({ claude_code_session_url: 'https://claude.ai/code/s' }) };
  };
  return { relay: createRelay({ gh, repo: 'phoibe/app', config: cfg, env, fetchImpl, log: quiet, now: () => 0, sleep: async () => {} }), sent };
}
const world = ({ kind = L.feature, labels = [L.checks], note = null, tips = { main: 'm1' }, pr = {} } = {}) => ({
  issues: [{ number: 1, labels: [kind, L.building] }],
  prs: [{ number: 10, state: 'open', body: writeChecked('Closes #1', note), head: { sha: 'abc' }, labels, mergeable: true, ...pr }],
  comments: { 10: [] },
  tips,
});
const merged = (gh) => gh.calls.some((c) => c[0] === 'merge' && c[1] === 10);
const prSaid = (gh) => gh.calls.filter((c) => c[0] === 'comment' && c[1] === 10).map((c) => c[2]);
const checksAsked = (gh) => gh.calls.filter((c) => c[0] === 'dispatch' && /checksFor/.test(c[3]?.payload || '')).map((c) => JSON.parse(c[3].payload));
const said = (gh, text) => prSaid(gh).filter((b) => b.includes(text));
const movedSaid = (gh) => said(gh, 'depuis les derniers contrôles');
// A comparison as GitHub gives it: the files changed on the target and the commits that changed them.
const changed = (files, messages = ['chore(factory): sync skills and agent instructions']) => () => ({
  status: 'ahead', total_commits: messages.length,
  commits: messages.map((message, i) => ({ sha: `c${i}`, commit: { message }, parents: [{ sha: 'p' }] })),
  files: files.map((filename) => ({ filename, status: 'modified' })),
});
const WRITES = new Set(['dispatch', 'comment', 'add', 'remove', 'merge', 'close', 'react']);
const stages = (sent) => sent.map((s) => payloadOf(s.body).stage);
const okOn10 = { kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [L.acceptance], text: 'ok', fromOwner: true };
const passed = { result: 'passed', url: 'https://preview.example' };

test('the note round-trips and is removed', () => {
  assert.equal(readChecked('Closes #1'), null);
  const once = writeChecked('Closes #1', { sha: 'abc', base: 'm1' });
  assert.ok(once.startsWith('Closes #1'));
  assert.deepEqual(readChecked(once), { sha: 'abc', base: 'm1' });
  const twice = writeChecked(once, { sha: 'abc', base: 'm2', merging: true });
  assert.deepEqual(readChecked(twice), { sha: 'abc', base: 'm2', merging: true });
  assert.equal(twice.match(/factory-checked/g).length, 1);
  assert.equal(writeChecked(twice, null), 'Closes #1');
});

test('green checks note which version they ran on', async () => {
  const state = world();
  const gh = fakeGh(state);
  await make(gh).relay.report({ result: 'success', pr: 10, sha: 'abc', base: 'm1', preview: passed });
  assert.deepEqual(readChecked(state.prs[0].body), { sha: 'abc', base: 'm1' });
});

test('a report without the checked version leaves the note untouched', async () => {
  const state = world({ note: { sha: 'abc', base: 'm1' } });
  const gh = fakeGh(state);
  await make(gh).relay.report({ result: 'success', pr: 10, preview: passed });
  assert.deepEqual(readChecked(state.prs[0].body), { sha: 'abc', base: 'm1' });
});

test('nothing else was merged: merged at once, no extra round', async () => {
  const gh = fakeGh(world({ kind: L.bug, tips: { main: 'm1' } }));
  await make(gh).relay.report({ result: 'success', pr: 10, sha: 'abc', base: 'm1' });
  assert.ok(merged(gh));
  assert.deepEqual(checksAsked(gh), []);
  assert.deepEqual(movedSaid(gh), []);
});

test('another change was merged since the green checks: not merged, checks start again with the message', async () => {
  const state = world({ labels: [L.acceptance], note: { sha: 'abc', base: 'm1' }, tips: { main: 'm2' } });
  state.compare = changed(['src/app.js'], ['Ajoute X (#12)']);
  const gh = fakeGh(state);
  await make(gh).relay.handle(okOn10);
  assert.ok(!merged(gh));
  assert.equal(movedSaid(gh).length, 1);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.checks));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 10 && c[2] === L.acceptance));
  assert.deepEqual(checksAsked(gh), [{ checksFor: 10 }]);
  assert.deepEqual(readChecked(state.prs[0].body), { sha: 'abc', base: 'm1', merging: true, why: { kind: 'requests', prs: [12] } });
  assert.ok(!prSaid(gh).some((b) => b.includes(CHECKS_FAILED_MARKER)));
  assert.ok(!gh.calls.some((c) => c[0] === 'close'), 'the card is not freed');
});

test('green on the new mix: merged without asking the owner again', async () => {
  const state = world({ note: { sha: 'abc', base: 'm1', merging: true }, tips: { main: 'm2' } });
  const gh = fakeGh(state);
  await make(gh).relay.report({ result: 'success', pr: 10, sha: 'abc', base: 'm2', preview: passed });
  assert.ok(merged(gh));
  assert.ok(!prSaid(gh).some((b) => /Répondez « ok »/.test(b)));
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.acceptance));
});

test('red on the new mix: the usual red path', async () => {
  const gh = fakeGh(world({ note: { sha: 'abc', base: 'm1', merging: true }, tips: { main: 'm2' } }));
  const { relay, sent } = make(gh);
  await relay.report({ result: 'failure', pr: 10, sha: 'abc', base: 'm2' });
  assert.deepEqual(stages(sent), ['fix-checks']);
  assert.ok(prSaid(gh).some((b) => /tentative 1 sur 3/.test(b)));
  assert.ok(!merged(gh));
});

test('the version moved again during the extra round: one more round', async () => {
  const state = world({ note: { sha: 'abc', base: 'm1', merging: true }, tips: { main: 'm3' } });
  state.compare = changed(['src/app.js'], ['Ajoute X (#12)']);
  const gh = fakeGh(state);
  await make(gh).relay.report({ result: 'success', pr: 10, sha: 'abc', base: 'm2', preview: passed });
  assert.ok(!merged(gh));
  assert.equal(movedSaid(gh).length, 1);
  assert.deepEqual(checksAsked(gh), [{ checksFor: 10 }]);
  assert.deepEqual(readChecked(state.prs[0].body), { sha: 'abc', base: 'm2', merging: true, why: { kind: 'requests', prs: [12] } });
});

test('on approval the version compared is preprod', async () => {
  const gh = fakeGh(world({ labels: [L.acceptance], note: { sha: 'abc', base: 'm1' }, tips: { main: 'm1', preprod: 'p2' } }));
  await make(gh, { ...config, production: 'approval' }).relay.handle(okOn10);
  assert.ok(!merged(gh));
  assert.deepEqual(checksAsked(gh), [{ checksFor: 10 }]);
});

test('the agent pushed since the note: merged as today', async () => {
  const gh = fakeGh(world({ labels: [L.acceptance], note: { sha: 'old', base: 'm1' }, tips: { main: 'm2' } }));
  await make(gh).relay.handle(okOn10);
  assert.ok(merged(gh));
  assert.deepEqual(checksAsked(gh), []);
});

test('no note, or no way to read the branch: merged as today', async () => {
  const bare = fakeGh(world({ labels: [L.acceptance], tips: { main: 'm2' } }));
  await make(bare).relay.handle(okOn10);
  assert.ok(merged(bare));
  const broken = fakeGh(world({ labels: [L.acceptance], note: { sha: 'abc', base: 'm1' }, tips: { main: 'm2' } }));
  broken.getBranch = async () => { throw new Error('boom'); };
  await make(broken).relay.handle(okOn10);
  assert.ok(merged(broken));
  const without = fakeGh(world({ labels: [L.acceptance], note: { sha: 'abc', base: 'm1' }, tips: { main: 'm2' } }));
  delete without.getBranch;
  await make(without).relay.handle(okOn10);
  assert.ok(merged(without));
});

test('checks turned off: merged without looking at the note', async () => {
  const gh = fakeGh(world({ labels: [L.acceptance], note: { sha: 'abc', base: 'm1' }, tips: { main: 'm2' } }));
  await make(gh, { ...config, stages: { ...config.stages, checks: false } }).relay.handle(okOn10);
  assert.ok(merged(gh));
});

test('a mix in conflict sends the branch update, never a fix attempt', async () => {
  const gh = fakeGh(world({ pr: { mergeable_state: 'dirty' } }));
  const { relay, sent } = make(gh);
  await relay.report({ result: 'failure', pr: 10, sha: 'abc', conflict: true });
  assert.deepEqual(stages(sent), ['update-branch']);
  assert.ok(!prSaid(gh).some((b) => b.includes(CHECKS_FAILED_MARKER)));
});

test('a docs-only PR is merged without looking at the note', async () => {
  const gh = fakeGh({ issues: [], prs: [{ number: 98, state: 'open', title: 'docs', base: { ref: 'main' }, labels: [], head: { sha: 'd1', ref: 'claude/docs-5', repo: { full_name: 'phoibe/app' } },
    body: writeChecked('', { sha: 'd1', base: 'm1' }) }], comments: {}, tips: { main: 'm2' } });
  gh.listPrFiles = async () => [{ filename: 'GLOSSARY.md' }];
  await make(gh).relay.handle({ kind: 'pr', event: 'pull_request', action: 'reopened', number: 98, labels: [], fromOwner: true, headRef: 'claude/docs-5' }, { ownerLogin: 'phoibe' });
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 98));
  assert.deepEqual(checksAsked(gh), []);
});

test('the PR could not be moved onto preprod: compared with the branch it is really on, no endless round', async () => {
  const state = world({ kind: L.bug, tips: { main: 'm1', preprod: 'p1' }, pr: { base: { ref: 'main' } } });
  const gh = fakeGh(state);
  gh.setPrBase = async () => { throw new Error('422 Validation Failed'); };
  const { relay } = make(gh, { ...config, production: 'approval' });
  // The workflow mixes the PR with its own base (main, tip m1), every time.
  for (let round = 1; round <= 3; round++) await relay.report({ result: 'success', pr: 10, sha: 'abc', base: 'm1' });
  assert.ok(merged(gh));
  assert.deepEqual(movedSaid(gh), []);
  assert.deepEqual(checksAsked(gh), []);
});

test('the PR was moved onto preprod: one round on the new mix, then merged', async () => {
  const state = world({ labels: [L.acceptance], note: { sha: 'abc', base: 'm1' }, tips: { main: 'm1', preprod: 'p1' }, pr: { base: { ref: 'main' } } });
  const gh = fakeGh(state);
  gh.setPrBase = async (n, ref) => { state.prs[0].base = { ref }; };
  const { relay } = make(gh, { ...config, production: 'approval' });
  await relay.handle(okOn10);
  assert.ok(!merged(gh));
  assert.equal(movedSaid(gh).length, 1);
  await relay.report({ result: 'success', pr: 10, sha: 'abc', base: 'p1', preview: passed });
  assert.ok(merged(gh));
  assert.equal(movedSaid(gh).length, 1);
});

test('the checks could not be started again: the owner is not told they restarted', async () => {
  const state = world({ labels: [L.acceptance], note: { sha: 'abc', base: 'm1' }, tips: { main: 'm2' } });
  const gh = fakeGh(state);
  gh.dispatch = async () => { throw new Error('500'); };
  await make(gh).relay.handle(okOn10).catch(() => {});
  assert.ok(!merged(gh));
  assert.deepEqual(movedSaid(gh), []);
});

// Issue #779: the target moved only in files without effect on the checks.
const moved = (extra = {}) => world({ labels: [L.acceptance], note: { sha: 'abc', base: 'm1' }, tips: { main: 'm2' }, ...extra });
const AGAIN = 'depuis les derniers contrôles';
const fusedSaid = (gh) => prSaid(gh).filter((b) => b.includes("C'est fusionné ✅"));

test('the target changed only in .factory/: merged on the green checks, nothing more said', async () => {
  const state = moved();
  state.compare = changed(['.factory/AGENT.md', '.claude/skills/tdd/SKILL.md']);
  const gh = fakeGh(state);
  await make(gh).relay.handle(okOn10);
  assert.ok(merged(gh));
  assert.deepEqual(checksAsked(gh), []);
  assert.deepEqual(said(gh, AGAIN), []);
  assert.equal(fusedSaid(gh).length, 1);
});

test('one code file changed: checks again, naming the request merged', async () => {
  const state = moved();
  state.compare = changed(['src/app.js'], ['Ajoute X (#12)']);
  const gh = fakeGh(state);
  await make(gh).relay.handle(okOn10);
  assert.ok(!merged(gh));
  assert.deepEqual(checksAsked(gh), [{ checksFor: 10 }]);
  assert.equal(said(gh, 'La n° 12 a été intégrée depuis les derniers contrôles').length, 1);
  assert.deepEqual(readChecked(state.prs[0].body), { sha: 'abc', base: 'm1', merging: true, why: { kind: 'requests', prs: [12] } });
});

test('a factory update and code merged in the same interval: checks again', async () => {
  const state = moved();
  state.compare = changed(['.factory/AGENT.md', 'src/app.js'], ['chore(factory): sync skills and agent instructions', 'Y (#15)']);
  const gh = fakeGh(state);
  await make(gh).relay.handle(okOn10);
  assert.ok(!merged(gh));
  assert.equal(said(gh, 'La n° 15 a été intégrée').length, 1);
});

test('a comparison that cannot be read in full: checks again', async () => {
  const state = moved();
  state.compare = changed(Array.from({ length: 300 }, (_, i) => `.factory/f${i}.md`));
  const gh = fakeGh(state);
  await make(gh).relay.handle(okOn10);
  assert.ok(!merged(gh));
  assert.equal(said(gh, "Je n'ai pas pu lire en entier").length, 1);
  const without = fakeGh(moved());
  delete without.compareAll;
  await make(without).relay.handle(okOn10);
  assert.ok(!merged(without));
  assert.equal(said(without, "Je n'ai pas pu lire en entier").length, 1);
  const broken = fakeGh(moved());
  broken.compareAll = async () => { throw new Error('404 Not Found'); };
  await make(broken).relay.handle(okOn10);
  assert.ok(!merged(broken));
  assert.equal(said(broken, "Je n'ai pas pu lire en entier").length, 1);
});

test('a folder of the project settings, read at the tested version: merged', async () => {
  const state = moved();
  state.compare = changed(['notes/a.md']);
  state.config = { noEffectPaths: ['notes'] };
  const gh = fakeGh(state);
  await make(gh).relay.handle(okOn10);
  assert.ok(merged(gh));
  assert.ok(gh.calls.some((c) => c[0] === 'content' && c[1] === 'factory.config.json' && c[2] === 'm1'));
});

test('the project settings cannot be read: checks again', async () => {
  const state = moved();
  state.compare = changed(['notes/a.md']);
  const gh = fakeGh(state);
  gh.getContent = async () => { throw new Error('403 Forbidden'); };
  await make(gh).relay.handle(okOn10);
  assert.ok(!merged(gh));
  assert.equal(said(gh, "Je n'ai pas pu lire en entier").length, 1);
});

test('the factory settings changed: checks again', async () => {
  const state = moved();
  state.compare = changed(['factory.config.json'], ['Règles (#14)']);
  const gh = fakeGh(state);
  await make(gh).relay.handle(okOn10);
  assert.ok(!merged(gh));
  assert.equal(said(gh, 'Les réglages du projet ont changé').length, 1);
});

test('the glossary changed and the tests read it: checks again', async () => {
  const state = moved();
  state.compare = changed(['GLOSSARY.md'], ['docs: glossary and decisions (#20)']);
  state.config = { checksReadDocs: true };
  const gh = fakeGh(state);
  await make(gh).relay.handle(okOn10);
  assert.ok(!merged(gh));
  assert.equal(said(gh, 'La n° 20 a été intégrée').length, 1);
});

test('the glossary changed and the tests do not read it: merged', async () => {
  const state = moved();
  state.compare = changed(['GLOSSARY.md', 'docs/adr/0001-x.md'], ['docs: glossary and decisions (#20)']);
  const gh = fakeGh(state);
  await make(gh).relay.handle(okOn10);
  assert.ok(merged(gh));
});

test('a conflict on the new mix, or GitHub still computing it: checks again', async () => {
  for (const mergeable of [null, false]) {
    const state = moved({ pr: { mergeable } });
    state.compare = changed(['.factory/AGENT.md'], ['X (#12)']);
    const gh = fakeGh(state);
    await make(gh).relay.handle(okOn10);
    assert.ok(!merged(gh), String(mergeable));
    assert.equal(said(gh, 'La n° 12 a été intégrée').length, 1, String(mergeable));
  }
});

test('GitHub down while comparing: nothing written, the step is replayed', async () => {
  const state = moved();
  const gh = fakeGh(state);
  gh.compareAll = async () => { throw markGitHubDown(new Error('502')); };
  const before = state.prs[0].body;
  await assert.rejects(make(gh).relay.handle(okOn10));
  assert.deepEqual(gh.calls.filter((c) => WRITES.has(c[0])), []);
  assert.equal(state.prs[0].body, before);
  const cfg = moved();
  cfg.compare = changed(['notes/a.md']);
  const gh2 = fakeGh(cfg);
  gh2.getContent = async () => { throw markGitHubDown(new Error('502')); };
  await assert.rejects(make(gh2).relay.handle(okOn10));
  assert.deepEqual(gh2.calls.filter((c) => WRITES.has(c[0])), []);
});

test('the checks report drops the reason, green or red', async () => {
  const note = { sha: 'abc', base: 'm1', merging: true, why: { kind: 'requests', prs: [12] } };
  const red = world({ note, tips: { main: 'm1' } });
  await make(fakeGh(red)).relay.report({ result: 'failure', pr: 10, sha: 'abc', base: 'm1' });
  assert.equal(readChecked(red.prs[0].body)?.why, undefined);
  const conflict = world({ note, tips: { main: 'm1' }, pr: { mergeable_state: 'dirty' } });
  await make(fakeGh(conflict)).relay.report({ result: 'failure', pr: 10, sha: 'abc', conflict: true });
  assert.equal(readChecked(conflict.prs[0].body)?.why, undefined);
  const green = world({ note, tips: { main: 'm1' } });
  await make(fakeGh(green)).relay.report({ result: 'success', pr: 10, sha: 'abc', base: 'm1', preview: passed });
  assert.equal(readChecked(green.prs[0].body)?.why, undefined);
});

test('the reason stays on the card while the checks wait out an outage', async () => {
  const note = { sha: 'abc', base: 'm1', merging: true, why: { kind: 'requests', prs: [12] } };
  for (const transient of [true, 'machine']) {
    const outage = world({ note, tips: { main: 'm1' } });
    await make(fakeGh(outage)).relay.report({ result: 'failure', transient, pr: 10, sha: 'abc', base: 'm1' });
    assert.deepEqual(readChecked(outage.prs[0].body)?.why, note.why);
  }
});
