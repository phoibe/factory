// Issue #908: the decision register (docs/adr) has one file per number, and a decision that no longer applies says so
// right under its title (« Remplacée par NNNN » or « Remplacée en partie par NNNN »), naming decisions that exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../docs/adr/', import.meta.url);
const files = readdirSync(dir).filter((f) => /^\d{4}-.*\.md$/.test(f)).sort();
const numbers = files.map((f) => f.slice(0, 4));
const exists = new Set(numbers);
const read = (f) => readFileSync(new URL(f, dir), 'utf8');
const MARKER = /Remplacée (?:en partie )?par/;

test('no decision number is used twice', () => {
  const twice = numbers.filter((n, i) => numbers.indexOf(n) !== i);
  assert.deepEqual(twice, []);
});

test('a replaced decision says so right under its title, and names decisions that exist', () => {
  for (const f of files) {
    const lines = read(f).split('\n');
    assert.match(lines[0], /^# /, `${f}: the title comes first`);
    lines.forEach((line, i) => {
      if (!MARKER.test(line)) return;
      assert.ok(i <= 2, `${f}: « Remplacée … » belongs right under the title, not on line ${i + 1}`);
      const cited = line.slice(line.search(MARKER)).match(/\b\d{4}\b/g) || [];
      assert.ok(cited.length, `${f}: the marker names the decision that replaces it`);
      for (const n of cited) assert.ok(exists.has(n), `${f}: decision ${n} does not exist`);
    });
    assert.doesNotMatch(read(f), /^status: superseded/m, `${f}: one marker form only`);
  }
});

test('a decision cited by number in another decision exists', () => {
  for (const f of files) {
    for (const [, n] of read(f).matchAll(/(?:décisions?|ADR[- ]?|Revient sur|sur|par) (\d{4})\b/g)) {
      assert.ok(exists.has(n), `${f}: decision ${n} does not exist`);
    }
  }
});

test('the decisions renumbered by #908 are cited under their new number', () => {
  const at = (n) => read(files.find((f) => f.startsWith(n)));
  assert.match(files.find((f) => f.startsWith('0075')) || '', /un-seul-passage-de-controles/);
  assert.match(files.find((f) => f.startsWith('0076')) || '', /serveur-de-dev-presque-plein/);
  assert.match(files.find((f) => f.startsWith('0077')) || '', /reveil-regulier/);
  assert.match(at('0050'), /0075 et 0049/);
  assert.match(at('0056'), /décision 0075/);
  assert.match(at('0064'), /0077 \(en partie/);
  assert.match(readFileSync(new URL('../scripts/lib/runners.mjs', import.meta.url), 'utf8'), /docs\/adr\/0076/);
  assert.match(readFileSync(new URL('../docs/serveur-de-dev.md', import.meta.url), 'utf8'), /ADR 0075, 0049 et 0050/);
});
