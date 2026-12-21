// Issue #868: on the dev server, a project's « Déployer » command waits for its own deploy runner. While it waits, the
// release request says so once; a deploy that never started (dropped by GitHub after waiting) is not a broken command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deployWaiting, DEPLOY_WAIT_TEXT } from '../scripts/relay/delivery.mjs';
import { createRelay } from '../scripts/relay.mjs';
import { L, DEPLOY_WAIT_MARKER } from '../scripts/lib/labels.mjs';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const owner = { login: 'pierre' };

// A fake GitHub: open runs with their jobs, open issues by label, comments per issue.
function fakeGh({ jobs = [], issues = [{ number: 50, labels: [{ name: L.production }], user: owner }], comments = {} } = {}) {
  const posted = [];
  const store = structuredClone(comments);
  return {
    posted,
    openRuns: async () => [{ id: 1 }],
    runJobs: async () => jobs,
    listIssues: async ({ labels }) => issues.filter((i) => i.labels.some((l) => l.name === labels)),
    listComments: async (n) => store[n] || [],
    comment: async (n, body) => { posted.push([n, body]); (store[n] ||= []).push({ body, user: { login: 'github-actions[bot]' } }); },
  };
}
const waitingJob = (over = {}) => ({ name: 'factory / deploy', status: 'queued', labels: ['factory-mise-en-ligne'], created_at: ago(5), ...over });
const run = (gh) => deployWaiting({ gh, repo: 'pierre/app', now: () => NOW, log: () => {} });

test('a deploy waiting for its runner is told once on the release request', async () => {
  const gh = fakeGh({ jobs: [waitingJob()] });
  await run(gh);
  await run(gh);
  assert.equal(gh.posted.length, 1);
  assert.equal(gh.posted[0][0], 50);
  assert.ok(gh.posted[0][1].includes(DEPLOY_WAIT_MARKER));
  assert.ok(gh.posted[0][1].includes(DEPLOY_WAIT_TEXT));
  assert.match(DEPLOY_WAIT_TEXT, /^Mise en ligne en attente : installez \(ou rallumez\) le runner de mise en ligne de ce projet sur le serveur/);
});

test('a deploy queued for less than 2 minutes, running, or waiting for another runner says nothing', async () => {
  for (const job of [waitingJob({ created_at: ago(1) }), waitingJob({ status: 'in_progress' }), waitingJob({ labels: ['self-hosted'] }), waitingJob({ name: 'factory / checks' })]) {
    const gh = fakeGh({ jobs: [job] });
    await run(gh);
    assert.equal(gh.posted.length, 0, JSON.stringify(job));
  }
});

test("a stranger's request gets nothing, and a stranger's marker does not stop the message", async () => {
  const stranger = { login: 'someone', };
  const gh = fakeGh({ jobs: [waitingJob()], issues: [{ number: 51, labels: [{ name: L.production }], user: stranger, author_association: 'NONE' }] });
  await run(gh);
  assert.equal(gh.posted.length, 0);
  const marked = fakeGh({ jobs: [waitingJob()], comments: { 50: [{ body: DEPLOY_WAIT_MARKER, user: stranger, author_association: 'NONE' }] } });
  await run(marked);
  assert.equal(marked.posted.length, 1);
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
