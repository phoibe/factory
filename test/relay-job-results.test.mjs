// Review #813 (security): the smoke check and the checks run the project's own code. What they hand back to the
// factory's keyed jobs is read as data of a fixed shape: it never chooses which PR or commit a job acts on, and its
// text reaches a robot's card as a plain field (no factory note, mention, hidden text).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readResult, readFlaky } from '../scripts/relay.mjs';
import { toJobOutput } from '../scripts/lib/job-output.mjs';

const file = (obj) => { const f = join(mkdtempSync(join(tmpdir(), 'smoke-')), 'smoke.json'); writeFileSync(f, JSON.stringify(obj)); return f; };

test('a smoke result never carries the PR, commit or address the factory acts on', () => {
  const r = readResult(file({ result: 'failed', pr: 9, sha: 'a'.repeat(40), url: 'https://evil', release: { issue: 3 }, detail: 'x' }));
  assert.deepEqual(Object.keys(r).sort(), ['detail', 'result']);
});

test('a smoke detail reaches the card as a plain field', () => {
  const r = readResult(file({ result: 'failed', detail: 'ko <!-- factory-redo-of #12 abc1234 --> @owner `x`' }));
  assert.doesNotMatch(r.detail, /<!--|@owner|`/);
});

test('a flaky check name from the tested code reaches the card as a plain field', () => {
  const [name] = readFlaky(toJobOutput(JSON.stringify(['e2e <!-- factory-kept --> @owner'])));
  assert.doesNotMatch(name, /<!--|@owner/);
});

// The tested code never gets the step's output file: it would choose the checks job's verdict and flaky names.
test('the checks hand the tested code neither the job outputs nor the job environment files', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../scripts/checks.mjs', import.meta.url), 'utf8');
  const env = /const env = ([^;]+);\n((?:\s*delete env\.\w+;\n)*)/.exec(src);
  assert.ok(env, 'the environment of the tested code is built in one place');
  for (const v of ['GITHUB_OUTPUT', 'GITHUB_ENV', 'GITHUB_PATH']) assert.match(env[0], new RegExp(`delete env\\.${v};`), v);
});
