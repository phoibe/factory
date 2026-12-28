// Issue #868: on the dev server, a project's « Déployer » command waits for its own deploy runner; a deploy that never
// started (dropped by GitHub after waiting) is not a broken command. Issue #958: the release request says at once, in the
// message that announces the deploy, when that runner is known to be absent; the guard no longer does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../scripts/relay.mjs';
import { L } from '../scripts/lib/labels.mjs';
import { isGitHubDown, markGitHubDown } from '../scripts/lib/ratelimit.mjs';
import { installCommand, repoKey } from '../panel/machine.mjs';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const STATUS = '/repos/phoibe/factory/contents/status.json?ref=factory-runners';
const status = async (entry, over = {}) => ({ key: 'ok', general: 'dev-server', checkedAt: new Date(NOW - 5 * 60_000).toISOString(), projects: { [await repoKey('101')]: entry }, ...over });

// « Mise en production » of a project with a « Déployer » command, its suite green on main. Returns what was said on the
// request, and the deploy job's payload.
async function releaseWith({ file, repo = {}, config = {}, comment = null, version = '1.0.0' }) {
  const said = [];
  const gh = {
    request: async (method, path) => {
      assert.deepEqual([method, path], ['GET', STATUS]);
      if (file instanceof Error) throw file;
      return file ? { content: Buffer.from(JSON.stringify(file)).toString('base64') } : null;
    },
    getRepo: async () => ({ id: 101, private: true, default_branch: 'main', ...repo }),
    listAwaiting: async () => [{ number: 11, title: 'A', state: 'closed', labels: [{ name: L.awaitingProd }], merged_at: '2026-12-18T10:00:00Z' }],
    listComments: async () => [], listIssues: async () => [], listPulls: async () => [],
    getIssue: async (n) => ({ number: n, state: 'open', body: `Version : ${version}`, labels: [{ name: L.production }], user: { login: 'pierre' } }),
    getState: async () => ({ state: 'pass', sha: 'm2' }), setState: async () => {},
    getBranch: async (name) => (name === 'main' ? { object: { sha: 'm2' } } : null),
    getTagRef: async () => null, getContent: async () => null,
    createTagObject: async () => ({ sha: 't' }), createTagRef: async () => {}, createRelease: async () => {},
    dispatch: async () => {}, removeLabel: async () => {}, addLabels: async () => {}, closeIssue: async () => {}, updateIssue: async () => {},
    comment: async (n, body) => { if (comment) comment(); if (n === 50) said.push(body); },
  };
  const r = createRelay({ gh, repo: 'pierre/app', config: { stages: { checks: true }, checks: {}, production: 'approval', commands: { deploy: './deploy.sh' }, ...config }, env: {}, now: () => NOW, fetchImpl: async () => ({ ok: true, json: async () => [] }), log: () => {}, sleep: async () => {} });
  await r.handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
  return { said, deploy: r.outputs.deploy };
}

test('a release whose deploy runner is absent says so at once, in one message, with the command', async () => {
  for (const state of ['missing', 'offline']) {
    const { said, deploy } = await releaseWith({ file: await status({ deploy: state }) });
    assert.ok(deploy, 'the deploy still starts, and waits');
    assert.equal(said.length, 1);
    assert.ok(said[0].includes(installCommand('pierre/app')), state);
  }
});

test('no warning when the deploy runner is connected, or when the deploy runs on GitHub machines', async () => {
  const absent = await status({ deploy: 'missing' });
  for (const over of [{ file: await status({ deploy: 'online' }) }, { file: absent, repo: { private: false } }, { file: absent, config: { machine: 'github' } }, { file: await status({}, { general: 'github' }) }]) {
    const { said, deploy } = await releaseWith(over);
    assert.ok(deploy);
    assert.equal(said.length, 1);
    assert.doesNotMatch(said[0], /runner/);
  }
});

test('an unknown state is said as such, never as an absent runner, and never stops the release', async () => {
  const down = markGitHubDown(new Error('GitHub GET -> 502'));
  assert.ok(isGitHubDown(down));
  for (const file of [null, down, new Error('network'), await status({ deploy: 'missing' }, { checkedAt: '2026-12-19T08:00:00Z' }), await status({ deploy: 'missing' }, { key: 'refused' })]) {
    const { said, deploy } = await releaseWith({ file });
    assert.ok(deploy);
    assert.equal(said.length, 1);
    assert.match(said[0], /pas pu vérifier/);
    assert.ok(!said[0].includes(installCommand('pierre/app')));
  }
});

test('the message that fails once is sent again, and the deploy is not lost', async () => {
  let fails = 1;
  const { said, deploy } = await releaseWith({ file: await status({ deploy: 'missing' }), comment: () => { if (fails-- > 0) throw markGitHubDown(new Error('GitHub POST -> 502')); } });
  assert.ok(deploy);
  assert.equal(said.length, 1);
});

test('a deploy cancelled before it started ends the release without a bug card', async () => {
  const calls = [];
  const gh = {
    getPr: async (n) => ({ number: n, title: 'A' }),
    createIssue: async (...a) => { calls.push(['createIssue', ...a]); return { number: 60 }; },
    comment: async (n, body) => { calls.push(['comment', n, body]); },
    getIssue: async () => ({ body: '' }),
    closeIssue: async (n) => calls.push(['close', n]),
    removeLabel: async () => {},
    addLabels: async (n, ls) => { calls.push(['add', n, ...ls]); },
    listComments: async () => [],
  };
  const r = createRelay({ gh, repo: 'pierre/app', config: { production: 'approval', commands: { deploy: './deploy.sh' } }, env: {}, fetchImpl: async () => ({ ok: true, json: async () => [] }), log: () => {}, sleep: async () => {} });
  await r.deployReport({ release: { from: 'm1', prs: [11], issue: 50, version: '1.0.0' }, version: '1.0.0', result: 'cancelled' });
  assert.ok(!calls.some((c) => c[0] === 'createIssue'));
  const said = calls.filter((c) => c[0] === 'comment' && c[1] === 50).map((c) => c[2]).join('\n');
  assert.match(said, /runner de mise en ligne/);
  // Issue #897: the change waits again, so that the « Mise en production » button can send it once more.
  assert.ok(calls.some((c) => c[0] === 'add' && c[1] === 11 && c.includes('factory:awaiting-production')));
});
