// Rules of the agent's instructions that outlived the trial in real conditions (issue #385, removed by #788): a fix of a
// recent delivery says why it was not seen, and the agent reads back what GitHub really published.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const stage = (f) => readFileSync(new URL(`../agent/${f}`, import.meta.url), 'utf8');

test('a fix that follows a recent delivery says why it was not seen, with the test that would have caught it', () => {
  const text = stage('stages/bugfix.md');
  assert.match(text, /Pourquoi ça n'avait pas été vu/);
  assert.match(text, /test qui aurait attrapé/);
});

test('after publishing, the agent reads back what really arrived', () => {
  assert.match(stage('AGENT.md'), /relis ce qui est réellement arrivé/);
  assert.match(stage('AGENT.md'), /body_html/);
});
