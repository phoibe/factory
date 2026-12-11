// Issue #790: the « Projet sensible » switch replaces every rule that named stock orders or a project. Its payload field
// sends the agent to sensitive.md, which applies only to a sensitive project whose change touches money, orders or secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { launchesPart } from '../scripts/relay/launches.mjs';
import { namesFollowed } from './followed-names.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const common = ['agent/AGENT.md', ...readdirSync(new URL('../agent/stages', import.meta.url)).map((f) => `agent/stages/${f}`),
  ...readdirSync(new URL('../agent/scripts', import.meta.url)).filter((f) => f.endsWith('.mjs')).map((f) => `agent/scripts/${f}`),
  'scripts/lib/fabrication.mjs'];

test('no common instruction names stock orders or a project', () => {
  for (const f of common) { assert.doesNotMatch(read(f), /bourse/i, f); assert.ok(!namesFollowed(read(f)), f); }
});

test('sensitive.md applies only to a sensitive project (its payload field) whose change touches money, orders or secrets', () => {
  const guide = read('agent/stages/sensitive.md').replace(/\s+/g, ' ');
  assert.match(guide, /"sensitive": true/);
  assert.match(guide, /argent/);
  assert.match(guide, /ordres/);
  assert.match(guide, /secrets/);
  assert.match(guide, /Sinon, ignore-le entièrement/);
  for (const f of ['build', 'bugfix', 'acceptance-fix']) {
    const t = read(`agent/stages/${f}.md`).replace(/\s+/g, ' ');
    assert.match(t, /[Pp]rojet sensible.{0,160}argent, aux ordres ou aux secrets.{0,80}sensitive\.md/, f);
  }
});

function fire(config) {
  const dispatched = [];
  const gh = {
    addLabels: async () => {}, removeLabel: async () => {}, comment: async () => {},
    getRepo: async () => ({ default_branch: 'main' }),
    dispatch: async (wf, ref, inputs) => dispatched.push(inputs),
    request: async () => null,
  };
  const part = launchesPart({ gh, repo: 'o/app', config: { runner: 'github-actions', maxParallel: 2, stages: {}, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true }, ...config }, env: {}, fetchImpl: async () => ({ ok: true }), now: () => 0, log: () => {}, sleep: async () => {}, outputs: {}, woken: new Set(), commentCache: new Map() });
  return part.fireAgent({ stage: 'build', issue: 1, pr: null }).then(() => JSON.parse(dispatched[0].payload));
}

test('a sensitive project payload carries sensitive: true; any other carries no such field', async () => {
  assert.equal((await fire({ sensitive: true })).sensitive, true);
  assert.equal('sensitive' in (await fire({ sensitive: false })), false);
  assert.equal('sensitive' in (await fire({})), false);
});
