// Issue #788: the owner asks for questions from the feature form, and every project gets the factory's form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sync } from '../scripts/sync.mjs';

const FORM = fileURLToPath(new URL('../.github/ISSUE_TEMPLATE/feature.yml', import.meta.url));
const form = readFileSync(FORM, 'utf8');
// The fields of the form, each from its `- type:` line to the next one.
const fields = form.split('\n  - type: ').slice(1).map((f) => '  - type: ' + f);
const idOf = (f) => /\n\s+id: (\S+)/.exec(f)?.[1];

test('the feature form offers « Je veux explorer », unchecked and optional', () => {
  const ids = fields.map(idOf);
  assert.ok(ids.includes('explore'), ids.join(', '));
  assert.equal(ids.indexOf('explore'), ids.indexOf('why') + 1, ids.join(', '));
  const explore = fields.find((f) => idOf(f) === 'explore');
  assert.match(explore, /^ {2}- type: checkboxes\n/);
  assert.match(explore, /\n\s+label: Questions\n/);
  const options = [...explore.matchAll(/\n\s+- label: (.+)/g)].map((m) => m[1].trim().replace(/^["']|["']$/g, ''));
  assert.deepEqual(options, ['Je veux explorer']);
  assert.doesNotMatch(explore, /required: true/);
  assert.doesNotMatch(explore, /checked: true|value: true/);
});

test('the sync installs the factory\'s feature form in the project', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proj-form-'));
  sync({ projectDir: dir });
  const installed = join(dir, '.github/ISSUE_TEMPLATE/feature.yml');
  assert.ok(existsSync(installed));
  assert.deepEqual(readFileSync(installed), readFileSync(FORM));
});

test('the sync workflow commits the form', () => {
  const yml = readFileSync(new URL('../.github/workflows/sync.yml', import.meta.url), 'utf8');
  const adds = yml.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('git add'));
  assert.ok(adds.includes('git add -f .github/ISSUE_TEMPLATE/feature.yml'), adds.join('\n'));
});
