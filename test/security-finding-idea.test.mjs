// Issue #755: a security finding too big for the hunt is opened by the agent as an ordinary idea of its own
// (`<!-- factory-agent -->` at the start of its text, label factory:feature only, title « Sécurité : … »). The board
// shows it in « Idées à trier », and the relay never starts it by itself: not on its opening event, not by autoPick.
// Run through the real board filter (panel/lib.mjs) and the real relay (scripts/relay.mjs), with a fake GitHub.
import { test } from 'node:test';
import { withLabelEvents } from './label-events.mjs';
import assert from 'node:assert/strict';
import { createRelay, eventFromPayload } from '../scripts/relay.mjs';
import { L, AGENT_MARKER, isIdea } from '../scripts/lib/labels.mjs';
import { ideaItems, boardItems } from '../panel/lib.mjs';

const OWNER = 'phoibe';
const quiet = () => {};
const env = { FACTORY_ROUTINE_URL: 'https://routine.example/fire', FACTORY_ROUTINE_TOKEN: 't' };
const config = { runner: 'claude-cloud', autoPick: true, maxParallel: 3, maxQuestions: 3, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };

// The request as the agent opens it (AGENT.md « Ouvrir une issue », audit.md « Passe de sécurité » point 5).
const finding = (number, labels = [L.feature], user = 'claude[bot]', author_association = 'NONE') => ({
  number, title: 'Sécurité : une clé peut être lue par un autre compte', body: `${AGENT_MARKER}\nTrouvée par la passe de sécurité.`,
  labels, user: { login: user }, author_association, created_at: '2026-12-01T00:00:00Z',
});

function fakeGh(issues) {
  const calls = [];
  const find = (n) => issues.find((i) => i.number === n);
  const shape = (i) => ({ state: 'open', ...i, labels: (i.labels || []).map((name) => ({ name })) });
  const gh = {
    calls,
    getIssue: async (n) => { const i = find(n); return i && shape(i); },
    updateIssue: async (n) => calls.push(['update', n]),
    getRepo: async () => ({ default_branch: 'main' }),
    dispatch: async (...a) => calls.push(['dispatch', ...a]),
    getPr: async () => null,
    listPulls: async () => [],
    listClosedPulls: async () => [],
    listIssues: async ({ labels } = {}) => issues.filter((i) => i.state !== 'closed' && (!labels || (i.labels || []).includes(labels))).map(shape),
    listOpenIssues: async () => issues.filter((i) => i.state !== 'closed').map(shape),
    listComments: async () => [],
    listEvents: async (n) => withLabelEvents(find(n)?.labels),
    listPrFiles: async () => [],
    comment: async (n) => calls.push(['comment', n]),
    addLabels: async (n, ls) => { calls.push(['add', n, ...ls]); const i = find(n); if (i) i.labels = [...new Set([...(i.labels || []), ...ls])]; },
    removeLabel: async (n, l) => { const i = find(n); if (i) i.labels = (i.labels || []).filter((x) => x !== l); },
    closeIssue: async (n) => calls.push(['close', n]),
    request: async () => null,
    deployments: async () => [], recentDeployments: async () => [], deploymentStatuses: async () => [],
  };
  return gh;
}
const relayOn = (gh) => {
  const fired = [];
  const fetchImpl = async (url, init) => { fired.push(init); return { ok: true, status: 200, json: async () => ({}), text: async () => '' }; };
  return { relay: createRelay({ gh, repo: `${OWNER}/app`, config, env, fetchImpl, log: quiet, sleep: async () => {} }), fired };
};

test('the board shows a « Sécurité : » finding without factory:kept in « Idées à trier », and in no column', () => {
  for (const [user, assoc] of [['claude[bot]', 'NONE'], ['github-actions[bot]', 'CONTRIBUTOR'], [OWNER, 'OWNER']]) {
    const item = finding(7, [L.feature], user, assoc);
    assert.deepEqual(ideaItems([item]).map((i) => i.number), [7], user);
    assert.deepEqual(boardItems([item]), [], `${user}: not a card of a column`);
  }
  // Kept by the owner (« Garder »), it leaves the ideas: it is an ordinary request.
  assert.deepEqual(ideaItems([finding(7, [L.feature, L.kept])]), []);
  assert.equal(isIdea({ ...finding(7), labels: [{ name: L.feature }] }), true);
  assert.equal(isIdea({ ...finding(7), labels: [{ name: L.feature }, { name: L.kept }] }), false);
});

test('its opening event starts nothing, whoever\'s token the agent used, on a private or a public project', async () => {
  for (const sender of ['claude[bot]', OWNER, 'github-actions[bot]']) {
    for (const priv of [true, false]) {
      const item = finding(7, [L.feature], sender, sender === OWNER ? 'OWNER' : 'NONE');
      const gh = fakeGh([item]);
      const { relay, fired } = relayOn(gh);
      const ev = eventFromPayload('issues', { action: 'opened', repository: { owner: { login: OWNER }, private: priv }, sender: { login: sender },
        issue: { ...item, state: 'open', labels: [{ name: L.feature }] } });
      await relay.handle(ev);
      assert.equal(fired.length, 0, `${sender} private=${priv}: no agent started`);
      assert.ok(!gh.calls.some((c) => c[0] === 'add'), `${sender} private=${priv}: no label set`);
    }
  }
  // Control: the owner's own request (no agent note) opened the same way does start, so the harness can see a launch.
  const own = { ...finding(8, [L.feature], OWNER, 'OWNER'), body: 'Ma demande' };
  const { relay, fired } = relayOn(fakeGh([own]));
  await relay.handle(eventFromPayload('issues', { action: 'opened', repository: { owner: { login: OWNER }, private: true }, sender: { login: OWNER },
    issue: { ...own, state: 'open', labels: [{ name: L.feature }] } }));
  assert.equal(fired.length, 1);
});

test('autoPick leaves the finding for the owner to sort, and takes it once he kept it', async () => {
  const gh = fakeGh([finding(7)]);
  const { relay, fired } = relayOn(gh);
  await relay.dequeue();
  assert.equal(fired.length, 0);
  assert.deepEqual(gh.calls, []);
  // Control: the same request kept by the owner is picked, so the harness does start what it may.
  const kept = fakeGh([finding(7, [L.feature, L.kept])]);
  const k = relayOn(kept);
  await k.relay.dequeue();
  assert.equal(k.fired.length, 1);
  assert.ok(kept.calls.some((c) => c[0] === 'add' && c[1] === 7 && c.includes(L.autoPicked)));
});
