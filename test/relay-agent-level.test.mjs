import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { RateLimited } from '../scripts/lib/ratelimit.mjs';

// Issue #735: the dispatched run of the « GitHub Actions » engine says which rights level the agent job gets.
const config = { runner: 'github-actions', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
const quiet = () => {};
function fakeGh(issues = [], { fail } = {}) {
  const reads = [];
  return {
    reads,
    getIssue: async (n) => {
      reads.push(n);
      if (fail) throw fail;
      const i = issues.find((x) => x.number === n);
      return i && { state: 'open', ...i, labels: i.labels.map((name) => ({ name })) };
    },
  };
}
const levelFor = async (payload, gh = fakeGh()) => {
  const relay = createRelay({ gh, repo: 'r', config, env: {}, log: quiet });
  const { outputs } = await relay.handle({ kind: 'dispatch', payload });
  assert.equal(outputs.agent, 'true');
  return outputs.agentLevel;
};

test('the dispatched run names the level of its stage', async () => {
  assert.equal(await levelFor('{"stage":"question","issue":3}'), 'answer');
  assert.equal(await levelFor('{"stage":"spec","issue":3}'), 'prepare');
  assert.equal(await levelFor('{"stage":"build","issue":3}'), 'build');
});

test('a continuation stage reads the live labels of its card', async () => {
  assert.equal(await levelFor('{"stage":"feedback","issue":3}', fakeGh([{ number: 3, labels: [L.building] }])), 'build');
  assert.equal(await levelFor('{"stage":"feedback","issue":3}', fakeGh([{ number: 3, labels: [L.specReview] }])), 'prepare');
  assert.equal(await levelFor('{"stage":"resume","issue":3}', fakeGh([{ number: 3, labels: [L.blocked] }])), 'answer');
  const gh = fakeGh([{ number: 3, labels: [L.feature] }, { number: 9, labels: [L.checks] }]);
  assert.equal(await levelFor('{"stage":"resume","issue":3,"pr":9}', gh), 'build');
});

test('an unknown stage, an unreadable payload or a level written in the payload get the lowest level', async () => {
  assert.equal(await levelFor('{"stage":"zzz","issue":3}'), 'answer');
  assert.equal(await levelFor('not json'), 'answer');
  assert.equal(await levelFor('{"issue":3}'), 'answer');
  assert.equal(await levelFor('{"level":"build","agentLevel":"build","stage":"question","issue":3}'), 'answer');
});

test('a card that cannot be read gets the lowest level, a passing GitHub failure is replayed', async () => {
  assert.equal(await levelFor('{"stage":"resume","issue":3}', fakeGh([], { fail: new Error('Not Found') })), 'answer');
  const relay = createRelay({ gh: fakeGh([], { fail: new RateLimited('slow down') }), repo: 'r', config, env: {}, log: quiet });
  await assert.rejects(relay.handle({ kind: 'dispatch', payload: '{"stage":"feedback","issue":3}' }));
});

// Issue #735, scope check: the end of the run (release) needs to know which of the card's PRs the agent pushed on. The
// decision notes their head commit, and whether they already waited for their checks, when it starts the agent.
const pr = (number, { issue = 3, sha = `h${number}`, labels = [], login = 'phoibe', association = 'OWNER', fork = false } = {}) => ({
  number, state: 'open', body: `Closes #${issue}`, head: { ref: `claude/issue-${issue}-x`, sha, repo: { full_name: fork ? 'evil/r' : 'phoibe/r' } },
  labels: labels.map((name) => ({ name })), user: { login }, author_association: association,
});
const headsFor = async (payload, prs, extra = {}) => {
  const gh = { ...fakeGh([{ number: 3, labels: [L.building] }]), listPulls: async () => prs, ...extra };
  const { outputs } = await createRelay({ gh, repo: 'phoibe/r', config, env: {}, log: quiet }).handle({ kind: 'dispatch', payload });
  return outputs.heads === '' ? null : JSON.parse(outputs.heads);
};

test("the dispatched run notes the head commit of the card's own PRs", async () => {
  const heads = await headsFor('{"stage":"fix-checks","issue":3,"pr":10}', [
    pr(10, { sha: 'a', labels: [L.fixing] }), pr(11, { sha: 'b', labels: [L.checks] }), pr(12, { issue: 4 }),
    pr(13, { login: 'evil', association: 'NONE' }), pr(14, { fork: true }),
  ]);
  assert.deepEqual(heads, { 10: { sha: 'a', checks: false }, 11: { sha: 'b', checks: true } });
});

test("PRs that cannot be listed leave the heads unknown; a passing GitHub failure is replayed", async () => {
  assert.equal(await headsFor('{"stage":"build","issue":3}', [], { listPulls: async () => { throw new Error('Not Found'); } }), null);
  await assert.rejects(headsFor('{"stage":"build","issue":3}', [], { listPulls: async () => { throw new RateLimited('slow down'); } }));
});
