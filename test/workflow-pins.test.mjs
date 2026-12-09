// Issue #732: a tag can be moved to other code by whoever controls the action's repository. Every action the
// workflows call from another repository (GitHub's own actions/* included) is pinned to a full commit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const DIR = '.github/workflows';
const WORKFLOWS = readdirSync(join(ROOT, DIR)).filter((f) => f.endsWith('.yml')).map((f) => join(DIR, f));

// The factory's own reusable workflows follow its branches on purpose (the projects' factory.yml calls relay.yml@main).
const OWN = /^phoibe\/factory\/\.github\/workflows\//;

export function unpinned(text) {
  const bad = [];
  text.split('\n').forEach((line, i) => {
    const m = /^\s*(?:-\s*)?uses:\s*['"]?([^\s'"#]+)['"]?\s*(#.*)?$/.exec(line);
    if (!m) return;
    const ref = m[1];
    if (ref.startsWith('./') || ref.startsWith('docker://') || OWN.test(ref)) return;
    const [, at] = ref.split('@');
    if (!/^[0-9a-f]{40}$/.test(at || '') || !/^#\s*v\d/.test(m[2] || '')) bad.push(`${i + 1}: ${ref}`);
  });
  return bad;
}

test('the guard refuses a tag or branch and accepts a full commit with its version', () => {
  assert.equal(unpinned('      - uses: actions/checkout@v4').length, 1);
  assert.equal(unpinned('      - uses: anthropics/claude-code-action@main').length, 1);
  assert.equal(unpinned('      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262').length, 1, 'the version comment is required');
  assert.equal(unpinned('      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4').length, 0);
  assert.equal(unpinned('        uses: actions/deploy-pages@d6db90164ac5ed86f2b6aed7e0febac5b3c0c03e # v4').length, 0);
  assert.equal(unpinned('      - uses: ./local-action').length, 0);
  assert.equal(unpinned('    uses: phoibe/factory/.github/workflows/relay.yml@main').length, 0);
});

test('every third-party action of the workflows is pinned to a full commit', () => {
  const bad = WORKFLOWS.flatMap((f) => unpinned(readFileSync(join(ROOT, f), 'utf8')).map((l) => `${f}:${l}`));
  assert.deepEqual(bad, [], `Une action appelée par une étiquette (@v4) ou une branche peut changer sans relecture. Épinglez-la sur le commit complet, avec la version en commentaire : « uses: owner/action@<sha de 40 caractères> # v4 » (le sha : gh api repos/<owner>/<action>/commits/<tag> --jq .sha). ${bad.join(', ')}`);
});
