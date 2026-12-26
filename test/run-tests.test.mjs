// #937: `npm test -- <files>` runs only those files; `npm test` alone runs the whole suite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { testArgs } from '../tools/run-tests.mjs';

const SUITE = 'test/*.test.mjs';

test('sans fichier nommé, toute la suite tourne', () => {
  assert.deepEqual(testArgs(SUITE, []), ['--test', SUITE]);
  assert.deepEqual(testArgs(SUITE, ['--test-name-pattern', 'x y']), ['--test', '--test-name-pattern', 'x y', SUITE]);
  assert.deepEqual(testArgs(SUITE, ['--test-reporter=spec']), ['--test', '--test-reporter=spec', SUITE]);
  // Any option's value, even one no list knows, is no file: the suite pattern stays (review of #937).
  for (const argv of [['--test-coverage-lines', '0'], ['-C', 'dev'], ['--loader', 'x.mjs'], ['--some-new-option', 'v']]) {
    assert.deepEqual(testArgs(SUITE, argv), ['--test', ...argv, SUITE], argv.join(' '));
  }
});

test('des fichiers nommés : seulement eux, avec les options données', () => {
  assert.deepEqual(testArgs(SUITE, ['test/a.test.mjs']), ['--test', 'test/a.test.mjs']);
  assert.deepEqual(testArgs(SUITE, ['--test-name-pattern', 'z', 'test/a.test.mjs', 'test/b.test.mjs']),
    ['--test', '--test-name-pattern', 'z', 'test/a.test.mjs', 'test/b.test.mjs']);
});

test('les trois suites de la factory passent par ce lanceur, chacune avec son motif', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(scripts.test, 'node tools/run-tests.mjs "test/*.test.mjs"');
  assert.equal(scripts['test:a11y'], 'node tools/run-tests.mjs "a11y/*.a11y.mjs"');
  assert.equal(scripts['test:e2e'], 'node tools/run-tests.mjs "e2e/*.e2e.mjs"');
});
