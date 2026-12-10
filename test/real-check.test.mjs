// Issue #385: before showing a change, the agent tries it in the project's real conditions (read only), and the
// PR summary says what was tried for real or what could not be. Issue #788: the lock no longer checks the summary;
// what is left here are the instructions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const stage = (f) => readFileSync(new URL(`../agent/${f}`, import.meta.url), 'utf8');

test('the building stages ask for a read-only trial in real conditions', () => {
  for (const f of ['stages/build.md', 'stages/bugfix.md', 'stages/foundation.md', 'stages/audit.md', 'stages/ui-polish.md']) {
    const text = stage(f);
    assert.match(text, /conditions réelles/, f);
    assert.match(text, /lecture seule/, f);
    assert.match(text, /Pas vérifié en vrai/, f);
    assert.match(text, /Essayé en vrai/, f);
  }
});

test('a fix that follows a recent delivery says why it was not seen, with the test that would have caught it', () => {
  const text = stage('stages/bugfix.md');
  assert.match(text, /Pourquoi ça n'avait pas été vu/);
  assert.match(text, /test qui aurait attrapé/);
});

test('after publishing, the agent reads back what really arrived', () => {
  assert.match(stage('AGENT.md'), /relis ce qui est réellement arrivé/);
  assert.match(stage('AGENT.md'), /body_html/);
});
