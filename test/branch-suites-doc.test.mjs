// Issue #783: the dev server help shows a project how its own suite takes its turn on the machine, with a block ready
// to copy that the factory's script accepts as is, and the same steps the alignment card asks for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { alignBody } from '../scripts/relay/suites.mjs';

const guide = readFileSync('docs/serveur-de-dev.md', 'utf8');
const blocks = [...guide.matchAll(/```ya?ml\n([\s\S]*?)```/g)].map((m) => m[1]);
const block = blocks.find((b) => /name: '?Machine turn'?\s*$/m.test(b)) ?? '';

// The block's steps, each from its `- name:` (or `- uses:` / `- run:`) to the next one.
const steps = (yaml) => {
  const lines = yaml.split('\n');
  const starts = lines.map((l, i) => (/^\s*- (name|uses|run|if|id):/.test(l) ? i : -1)).filter((i) => i >= 0);
  return { head: lines.slice(0, starts[0] ?? lines.length).join('\n'), steps: starts.map((s, k) => lines.slice(s, starts[k + 1]).join('\n')) };
};

function runReserve(kind) {
  const dir = mkdtempSync(join(tmpdir(), 'suites-doc-'));
  try {
    const out = join(dir, 'out'); const env = join(dir, 'env');
    writeFileSync(out, ''); writeFileSync(env, '');
    const r = spawnSync(process.execPath, ['agent/scripts/machine-turn.mjs', 'reserve', '--kind', kind, '--label', 'essai'], {
      env: { PATH: process.env.PATH, RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_OUTPUT: out, GITHUB_ENV: env },
      encoding: 'utf8', timeout: 30_000,
    });
    return r.status;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('l\'aide du serveur de dev dit comment une suite prend son tour', () => {
  assert.ok(block, 'a YAML block with a step named Machine turn');
  const { head, steps: list } = steps(block);
  const turn = list.filter((s) => /name: '?Machine turn'?\s*$/m.test(s));
  assert.equal(turn.length, 1, 'one Machine turn step');
  assert.match(turn[0], /node \.factory\/scripts\/machine-turn\.mjs reserve --kind branch\b/);
  assert.ok(turn[0].includes('GITHUB_TOKEN: ${{ github.token }}'), 'the token in the Machine turn step');
  for (const other of [head, ...list.filter((s) => s !== turn[0])]) assert.ok(!other.includes('GITHUB_TOKEN'), 'the token in that step only');
  assert.ok(list.indexOf(turn[0]) <= list.findIndex((s) => !/^\s*- uses:/.test(s)), 'the turn comes before the tests');
  const last = list[list.length - 1];
  assert.match(last, /if: always\(\)/);
  assert.match(last, /node \.factory\/scripts\/machine-turn\.mjs release\b/);
  assert.match(block, /--kind deploy\b/);
  assert.match(block, /actions: write/);
  assert.match(head, /timeout-minutes: 2880\b/);
  assert.match(guide, /nonTestWorkflows/);
  for (const m of block.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) assert.match(m[1], /@[0-9a-f]{40}$/, `${m[1]} pinned on its full sha`);
});

test('chaque --kind que montre l\'aide est accepté par le script', () => {
  assert.equal(runReserve('nimporte'), 2, 'an unknown kind is refused (the check means something)');
  const kinds = new Set([...guide.matchAll(/--kind[ =](\w+)/g)].map((m) => m[1]));
  assert.ok(kinds.has('branch') && kinds.has('deploy'));
  for (const k of kinds) assert.equal(runReserve(k), 0, `--kind ${k} accepted`);
});

test('l\'aide et la demande d\'alignement disent les mêmes étapes', () => {
  const body = alignBody([{ name: 'Tests', file: 'tests.yml', branch: 'main' }]);
  for (const piece of ['Machine turn', 'reserve --kind branch', '--kind deploy', 'machine-turn.mjs release', 'if: always()',
    'timeout-minutes: 2880', 'actions: write', 'GITHUB_TOKEN: ${{ github.token }}', 'nonTestWorkflows', 'FACTORY_MACHINE_RESERVED=1']) {
    assert.ok(body.includes(piece), `the card says ${piece}`);
    assert.ok(guide.includes(piece), `the help says ${piece}`);
  }
  assert.doesNotMatch(guide, /peut encore se glisser/);
  assert.doesNotMatch(guide, /pulsar/i, 'no project named in the help');
});

test('le modèle de l\'aide et la demande d\'alignement ne laissent pas le jeton au code testé', () => {
  const { steps: list } = steps(block);
  const checkouts = list.filter((s) => /actions\/checkout@/.test(s));
  assert.ok(checkouts.length, 'the block checks the code out');
  for (const c of checkouts) assert.match(c, /persist-credentials: false/, 'the checkout keeps no token in .git/config');
  const body = alignBody([{ name: 'Tests', file: 'tests.yml', branch: 'main' }]);
  assert.ok(body.includes('persist-credentials: false'), 'the card asks for a checkout without the token');
});
