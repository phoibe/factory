// Issue #801: no rule, instruction, line of code or test of the factory names a project it follows. The factory is
// public and never writes those names (CLAUDE.md « Pièges connus »): the test only knows their keys (repoKey of
// panel/machine.mjs, the same as the dev server's status file), in test/fixtures/project-keys.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { namedProjects, projectKey } from '../tools/project-names.mjs';
import { FACTORY_REPO } from '../scripts/relay/launches.mjs';

const ROOT = new URL('../', import.meta.url);
const OWNER = FACTORY_REPO.split('/')[0];
const { keys } = JSON.parse(readFileSync(new URL('fixtures/project-keys.json', import.meta.url), 'utf8'));
// The rules, the instructions, the code and the tests of the factory (its docs and plans tell its history, not its rules).
const SCOPE = /^(CLAUDE\.md|agent\/|scripts\/|panel\/|server\/|tools\/|outils\/|schema\/|defaults\/|\.github\/|test\/|e2e\/|a11y\/)/;

test('the keys are keys, never a name, and the factory is not one of them', () => {
  assert.ok(keys.length > 0);
  for (const k of keys) assert.match(k, /^[0-9a-f]{16}$/);
  assert.ok(!keys.includes(projectKey(FACTORY_REPO)));
});

test('a project name is found from its key alone, in any case and between punctuation', () => {
  const key = projectKey(`${OWNER}/demo-app`);
  assert.deepEqual(namedProjects('see `Demo-App`, then « demo-app ».', OWNER, new Set([key])).map((h) => h.line), [1]);
  assert.deepEqual(namedProjects('a demo app\nan-other-app', OWNER, new Set([key])), []);
});

test('no file of the factory names a project it follows', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => SCOPE.test(f));
  const known = new Set(keys);
  const found = [];
  for (const f of files) {
    let text;
    try { text = readFileSync(new URL(f, ROOT), 'utf8'); } catch { continue; }
    if (text.includes('\u0000')) continue; // a binary file
    for (const hit of namedProjects(text, OWNER, known)) found.push(`${f}:${hit.line} (key ${hit.key})`);
  }
  assert.deepEqual(found, [], 'write a hashed key instead of the project name');
});
