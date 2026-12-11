import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L, CHECKS_FAILED_MARKER, AGENT_MARKER } from '../scripts/lib/labels.mjs';

const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', FACTORY_ROUTINE_TOKEN: 'tok' };
const quiet = () => {};
// The routine text is a title line, a blank line, then the JSON payload.
const payloadOf = (body) => JSON.parse(JSON.parse(body).text.split('\n\n').slice(1).join('\n\n'));

// A small fake GitHub: issues and PRs live in `state`, every write is recorded in `calls`.
function fakeGh(state) {
  const calls = [];
  const find = (n) => state.issues.find((i) => i.number === n) || state.prs.find((p) => p.number === n);
  return {
    calls,
    getIssue: async (n) => { const i = find(n); return i && { state: i.open === false ? 'closed' : 'open', ...i, labels: (i.labels || []).map((name) => ({ name })) }; },
    updateIssue: async (n, patch) => { Object.assign(find(n), patch); },
    getRepo: async () => ({ default_branch: 'main' }),
    dispatch: async (wf, ref, inputs) => calls.push(['dispatch', wf, ref, inputs]),
    react: async (id, c) => calls.push(['react', id, c]),
    getPr: async (n) => state.prs.find((p) => p.number === n),
    listPulls: async () => state.prs.filter((p) => p.state !== 'closed'),
    listClosedPulls: async () => state.prs.filter((p) => p.state === 'closed'),
    listIssues: async ({ labels }) => state.issues.filter((i) => i.open !== false && i.labels.includes(labels)).map((i) => ({ ...i, labels: i.labels.map((name) => ({ name })) })),
    listOpenIssues: async () => [...state.issues, ...state.prs.map((p) => ({ ...p, pull_request: {} }))].filter((i) => i.open !== false && i.state !== 'closed').map((i) => ({ ...i, state: 'open', labels: (i.labels || []).map((name) => ({ name })) })),
    listComments: async (n) => state.comments?.[n] || [],
    listEvents: async (n) => state.events?.[n] || [],
    comment: async (n, body) => calls.push(['comment', n, body]),
    addLabels: async (n, ls) => { calls.push(['add', n, ...ls]); const i = find(n); if (i) i.labels = [...new Set([...(i.labels || []), ...ls])]; },
    removeLabel: async (n, l) => { calls.push(['remove', n, l]); const i = find(n); if (i) i.labels = (i.labels || []).filter((x) => x !== l); },
    merge: async (n) => calls.push(['merge', n]),
    closeIssue: async (n) => { calls.push(['close', n]); const i = find(n); if (i) i.open = false; },
    createIssue: async (title, body, labels) => {
      const number = Math.max(0, ...state.issues.map((i) => i.number), ...state.prs.map((p) => p.number)) + 1;
      calls.push(['createIssue', number, title, labels]);
      state.issues.push({ number, title, body, labels: [...labels] });
      return { number };
    },
    deployments: async () => [{ id: 1 }],
    recentDeployments: async () => state.deployments || [{ id: 1, environment: 'Preview' }],
    deploymentStatuses: async () => [{ state: 'success', environment_url: 'https://preview.example' }],
  };
}
function routine(sent = []) {
  const fetchImpl = async (url, init) => {
    sent.push(init);
    return { ok: true, status: 200, text: async () => '', json: async () => ({ claude_code_session_url: 'https://claude.ai/code/s' }) };
  };
  return { fetchImpl, sent };
}
const make = (gh, { at = 0 } = {}) => {
  const r = routine();
  const relay = createRelay({ gh, repo: 'phoibe/app', config, env, fetchImpl: r.fetchImpl, log: quiet, now: () => at, sleep: async () => {} });
  return { relay, sent: r.sent };
};
const stages = (sent) => sent.map((s) => payloadOf(s.body).stage);
const fresh = (extra = {}) => ({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }], comments: { 10: [] }, ...extra });
const passed = { result: 'passed', url: 'https://preview.example' };
const prSaid = (gh) => gh.calls.filter((c) => c[0] === 'comment' && c[1] === 10).map((c) => c[2]);
const flakySaid = (gh) => prSaid(gh).filter((b) => /il est instable/.test(b));
const created = (gh) => gh.calls.filter((c) => c[0] === 'createIssue');
const link = ' ([détail](https://github.com/phoibe/app/actions/runs/77))';
const goesOn = (gh) => prSaid(gh).some((b) => /Les contrôles automatiques sont tous verts/.test(b)) || gh.calls.some((c) => c[0] === 'merge');
const bugIssue = (open = true) => ({ number: 50, open, labels: [L.bug, L.kept], body: `${AGENT_MARKER}\n<!-- factory-flaky-check Tests -->\nx` });

test('an unstable check: no fix, no attempt counted, the message names it and a bug issue is opened', async () => {
  const gh = fakeGh(fresh());
  const { relay, sent } = make(gh);
  await relay.report({ result: 'success', pr: 10, sha: 'abc', runId: '77', flaky: ['Tests'], preview: passed });
  assert.ok(!stages(sent).includes('fix-checks'));
  assert.ok(!prSaid(gh).some((b) => b.includes(CHECKS_FAILED_MARKER)));
  const made = created(gh);
  assert.equal(made.length, 1);
  assert.equal(made[0][2], 'Rendre fiable le contrôle « Tests » : il échoue par moments');
  assert.deepEqual(made[0][3], [L.bug, L.kept]);
  const n = made[0][1];
  const said = flakySaid(gh);
  assert.equal(said.length, 1);
  assert.ok(said[0].includes(`Le contrôle « Tests » a échoué puis est passé à la relance, sans que rien n'ait changé : il est instable. La demande continue normalement. J'ai ouvert la demande #${n} pour le rendre fiable.${link}`));
  const { body } = await gh.getIssue(n);
  assert.ok(body.startsWith(AGENT_MARKER));
  assert.ok(body.includes('<!-- factory-flaky-check Tests -->'));
  assert.match(body, /#1\b/);
  assert.match(body, /actions\/runs\/77/);
  assert.ok(goesOn(gh));
});

test('the same check unstable again while its issue is open: one more line, no second issue', async () => {
  const gh = fakeGh(fresh({ issues: [{ number: 1, labels: [L.feature, L.building] }, bugIssue()] }));
  const { relay } = make(gh);
  await relay.report({ result: 'success', pr: 10, sha: 'abc', runId: '77', flaky: ['Tests'], preview: passed });
  assert.equal(created(gh).length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 50 && /Vu de nouveau dans la demande #1 \(\[détail\]/.test(c[2])));
  assert.match(flakySaid(gh)[0], /Je l'ai noté dans la demande #50, déjà ouverte pour le rendre fiable\./);
});

test('the line on the open issue could not be posted: the PR message still names that issue', async () => {
  const gh = fakeGh(fresh({ issues: [{ number: 1, labels: [L.feature, L.building] }, bugIssue()] }));
  const comment = gh.comment;
  gh.comment = async (n, body) => { if (n === 50) throw new Error('500'); return comment(n, body); };
  const { relay } = make(gh);
  await relay.report({ result: 'success', pr: 10, sha: 'abc', runId: '77', flaky: ['Tests'], preview: passed });
  assert.equal(created(gh).length, 0);
  const said = flakySaid(gh)[0];
  assert.match(said, /La demande #50 est déjà ouverte pour le rendre fiable\./);
  assert.doesNotMatch(said, /Je n'ai pas pu ouvrir/);
  assert.doesNotMatch(said, /Je l'ai noté/);
});

test('once that issue is closed, a new case opens a new one', async () => {
  const gh = fakeGh(fresh({ issues: [{ number: 1, labels: [L.feature, L.building] }, bugIssue(false)] }));
  const { relay } = make(gh);
  await relay.report({ result: 'success', pr: 10, sha: 'abc', runId: '77', flaky: ['Tests'], preview: passed });
  assert.equal(created(gh).length, 1);
});

test('red twice: the agent is sent with « tentative 1 sur 3 », no bug issue', async () => {
  const gh = fakeGh(fresh());
  const { relay, sent } = make(gh);
  await relay.report({ result: 'failure', pr: 10, sha: 'abc', runId: '77', flaky: [] });
  assert.ok(stages(sent).includes('fix-checks'));
  assert.ok(prSaid(gh).some((b) => /tentative 1 sur 3/.test(b)));
  assert.equal(created(gh).length, 0);
});

test('one still red, one unstable: the agent fixes, the unstable one is still announced', async () => {
  const gh = fakeGh(fresh());
  const { relay, sent } = make(gh);
  await relay.report({ result: 'failure', pr: 10, sha: 'abc', runId: '77', flaky: ['Lint'] });
  assert.ok(stages(sent).includes('fix-checks'));
  assert.equal(created(gh).length, 1);
  assert.equal(created(gh)[0][2], 'Rendre fiable le contrôle « Lint » : il échoue par moments');
  const said = flakySaid(gh);
  assert.equal(said.length, 1);
  assert.match(said[0], /Le contrôle « Lint »/);
  assert.doesNotMatch(said[0], /La demande continue normalement/);
});

test('two unstable checks: one message and one issue each', async () => {
  const gh = fakeGh(fresh());
  const { relay } = make(gh);
  await relay.report({ result: 'success', pr: 10, sha: 'abc', runId: '77', flaky: ['Tests', 'Lint'], preview: passed });
  assert.deepEqual(created(gh).map((c) => c[2]), ['Rendre fiable le contrôle « Tests » : il échoue par moments', 'Rendre fiable le contrôle « Lint » : il échoue par moments']);
  const said = flakySaid(gh);
  assert.equal(said.length, 2);
  assert.match(said[0], /« Tests »/);
  assert.match(said[1], /« Lint »/);
});

test('the issue cannot be opened: the request goes on and the message has no number', async () => {
  const gh = fakeGh(fresh());
  gh.createIssue = async () => { throw new Error('POST issues -> 500'); };
  const { relay } = make(gh);
  await relay.report({ result: 'success', pr: 10, sha: 'abc', runId: '77', flaky: ['Tests'], preview: passed });
  const said = flakySaid(gh);
  assert.equal(said.length, 1);
  assert.match(said[0], /Je n'ai pas pu ouvrir de demande pour le rendre fiable\./);
  assert.doesNotMatch(said[0], /#\d+ pour le rendre fiable/);
  assert.ok(goesOn(gh));
});

test('a replayed report (same run) says nothing twice', async () => {
  const gh = fakeGh(fresh({ comments: { 10: [{ body: `<!-- factory-flaky-seen 77 Tests -->\n${AGENT_MARKER}\nLe contrôle « Tests »…`, user: { login: 'github-actions[bot]' } }] } }));
  const { relay } = make(gh);
  await relay.report({ result: 'success', pr: 10, sha: 'abc', runId: '77', flaky: ['Tests'], preview: passed });
  assert.equal(created(gh).length, 0);
  assert.equal(flakySaid(gh).length, 0);
});

test('the time limit reported by the checks job is said as such', async () => {
  const gh = fakeGh(fresh());
  const { relay, sent } = make(gh);
  await relay.report({ result: 'failure', timedOut: true, pr: 10, sha: 'abc', runId: '77' });
  assert.ok(stages(sent).includes('fix-checks'));
  assert.ok(prSaid(gh).some((b) => /dépassé la durée maximale réglée dans Paramètres \(30 min\)/.test(b)));
});

test('a cancelled run that says it hit the limit but stopped early is still a replaced run', async () => {
  const at = 1_800_000_000_000;
  const gh = fakeGh(fresh());
  const { relay, sent } = make(gh, { at });
  await relay.report({ result: 'cancelled', timedOut: true, pr: 10, sha: 'abc', runId: '77', started: at / 1000 - 300 });
  assert.equal(sent.length, 0);
  assert.equal(prSaid(gh).length, 0);
});

test('an outage ignores the unstable list', async () => {
  const gh = fakeGh(fresh());
  const { relay, sent } = make(gh);
  await relay.report({ result: 'failure', transient: true, pr: 10, sha: 'abc', runId: '77', flaky: ['Tests'] });
  assert.equal(created(gh).length, 0);
  assert.ok(!stages(sent).includes('fix-checks'));
  assert.equal(flakySaid(gh).length, 0);
});
