// Issue #859: the project's deploy command skips its own tests only when the factory's full suite is green on the
// exact commit it deploys, from a clean checkout of that commit. Anything else: the tests run again, with the reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deployTarget, shortcut } from '../scripts/deploy-version.mjs';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

test('the deploy target keeps the tested commit only when it is a commit', () => {
  assert.equal(deployTarget(JSON.stringify({ version: '1.2.3', sha: A, tested: A })).tested, A);
  assert.equal(deployTarget(JSON.stringify({ version: '1.2.3', sha: A, tested: 'a; rm -rf /' })).tested, null);
  assert.equal(deployTarget(JSON.stringify({ version: '1.2.3', sha: A })).tested, null);
});

test('shortcut used: green on this exact commit, checked out clean', () => {
  const r = shortcut({ tested: A, sha: A, head: A, dirty: false });
  assert.equal(r.skip, true);
  assert.match(r.line, /non rejoués/);
  assert.match(r.line, /aaaaaaa/);
});

test('shortcut refused: the green suite is on another version', () => {
  const r = shortcut({ tested: B, sha: A, head: A, dirty: false });
  assert.equal(r.skip, false);
  assert.match(r.line, /autre version/);
});

test('shortcut refused: the checked-out code is not the deployed commit', () => {
  assert.equal(shortcut({ tested: A, sha: A, head: B, dirty: false }).skip, false);
});

test('shortcut refused: the folder is modified', () => {
  const r = shortcut({ tested: A, sha: A, head: A, dirty: true });
  assert.equal(r.skip, false);
  assert.match(r.line, /dossier modifié/);
});

test('shortcut refused: no green suite', () => {
  const r = shortcut({ tested: null, sha: A, head: A, dirty: false });
  assert.equal(r.skip, false);
  assert.match(r.line, /aucune suite verte/);
});

test('the reason given by the factory is kept when it sent no tested commit', () => {
  assert.match(shortcut({ tested: null, untested: 'red', sha: A, head: A, dirty: false }).line, /rouge/);
});
