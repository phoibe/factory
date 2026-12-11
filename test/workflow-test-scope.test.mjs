// Issue #732: the factory's own test runs never pick up files from vendored skill folders, and the jobs that bring
// in third-party content do not leave their write token in the checkout for that content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const list = (dir, ext) => readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(ext)).map((f) => join(dir, f));
const WORKFLOWS = list('.github/workflows', '.yml');
const SCRIPTS = list('scripts', '.mjs');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');

// `node --test` with nothing after it (end of line, a shell separator, or the end of an argument array).
const BARE_SHELL = /\bnode\s+--test\s*(?:$|[;&|)])/m;
const BARE_ARRAY = /['"]node['"]\s*,\s*['"]--test['"]\s*\]/;

export function bareNodeTest(text) {
  return text.split('\n').map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => !/^\s*(?:#|\/\/|\*)/.test(line) && (BARE_SHELL.test(line) || BARE_ARRAY.test(line)))
    .map(({ n }) => n);
}

test('the guard spots a bare node --test and accepts one limited to a pattern', () => {
  assert.deepEqual(bareNodeTest('      - run: node --test\n'), [1]);
  assert.deepEqual(bareNodeTest("const c = { run: ['node', '--test'] };"), [1]);
  assert.deepEqual(bareNodeTest('node --test && echo ok'), [1]);
  assert.deepEqual(bareNodeTest('      - run: npm test\n'), []);
  assert.deepEqual(bareNodeTest("run: ['node', '--test', 'test/*.test.mjs']"), []);
  assert.deepEqual(bareNodeTest('node --test "test/*.test.mjs"'), []);
});

test('no workflow or script runs a bare node --test (it would run test-like files of the vendored packs)', () => {
  const bad = [...WORKFLOWS, ...SCRIPTS].flatMap((f) => bareNodeTest(read(f)).map((n) => `${f}:${n}`));
  assert.deepEqual(bad, [], `Un « node --test » sans motif découvre et exécute tout fichier de test du dépôt, y compris ceux des skills vendorisés de packs/. Utilisez « npm test » (limité à test/*.test.mjs) ou donnez le motif : ${bad.join(', ')}`);
});

// A workflow that pulls third-party content in (`--latest`) runs it in a job that holds a write token.
// Security pass #813: running the checks with a token that can write installs and runs the dependencies (npm,
// Playwright) too (relay.yml's jobs are checked one by one by test/job-families.test.mjs).
const pullsThirdParty = (text) => /^\s*-?\s*run:.*\b(?:vendor|models)\.mjs\s+--latest\b/m.test(text)
  || (/^\s*-?\s*run:.*\bchecks\.mjs\b/m.test(text) && /contents:\s*write/.test(text) && !/^name: Factory relay$/m.test(text));

export function persistedCheckouts(text) {
  const lines = text.split('\n');
  const bad = [];
  lines.forEach((line, i) => {
    if (!/^\s*-?\s*uses:\s*actions\/checkout@/.test(line)) return;
    const indent = line.match(/^\s*/)[0].length;
    let ok = false;
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      if (!l.trim()) continue;
      const ind = l.match(/^\s*/)[0].length;
      if (ind < indent || (ind === indent && l.trim().startsWith('-'))) break;
      if (/^\s*persist-credentials:\s*false\b/.test(l)) ok = true;
    }
    if (!ok) bad.push(i + 1);
  });
  return bad;
}

test('the checkout guard needs persist-credentials: false under the checkout step itself', () => {
  assert.deepEqual(persistedCheckouts('    steps:\n      - uses: actions/checkout@v4\n      - run: x\n'), [2]);
  assert.deepEqual(persistedCheckouts('    steps:\n      - uses: actions/checkout@v4\n        with:\n          persist-credentials: false\n      - run: x\n'), []);
  assert.deepEqual(persistedCheckouts('      - uses: actions/checkout@v4\n        with:\n          ref: main\n      - uses: x\n        with:\n          persist-credentials: false\n'), [1]);
});

test('workflows that pull third-party content in keep no token in the checkout', () => {
  const pulling = WORKFLOWS.filter((f) => pullsThirdParty(read(f)));
  assert.ok(pulling.includes('.github/workflows/update-skills.yml'), 'update-skills.yml doit être reconnu');
  assert.ok(pulling.includes('.github/workflows/stable.yml'), 'stable.yml (ses tests installent les dépendances) doit être reconnu');
  const bad = pulling.flatMap((f) => persistedCheckouts(read(f)).map((n) => `${f}:${n}`));
  assert.deepEqual(bad, [], `Ce workflow fait entrer du contenu tiers pas encore relu : mettez « persist-credentials: false » sur son checkout et donnez le jeton seulement à l'étape qui pousse. ${bad.join(', ')}`);
});
