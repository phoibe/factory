import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { RateLimited } from '../scripts/lib/ratelimit.mjs';

// Issue #735: the dispatched run of the « GitHub Actions » engine says which rights level the agent job gets.
const config = { runner: 'github-actions', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 } };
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
