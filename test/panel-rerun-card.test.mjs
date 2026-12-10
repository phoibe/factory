// Issue #779: a checks card sent back by the merge says why its checks run again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rerunLine } from '../panel/live.mjs';
import { writeChecked } from '../panel/checked.mjs';

const pr = (why, extra = {}) => ({ number: 12, column: 'checks', pull_request: {}, body: writeChecked('Corrige #3', { sha: 'abc', base: 'm1', merging: true, ...(why ? { why } : {}) }), ...extra });
const at = { lane: 'working', running: false };

test('a checks card sent back by the merge says why', () => {
  assert.equal(rerunLine(pr({ kind: 'requests', prs: [12] }), at), 'Contrôles relancés : la n° 12 est passée');
  assert.equal(rerunLine(pr({ kind: 'requests', prs: [12, 15] }), at), 'Contrôles relancés : les n° 12 et 15 sont passées');
  assert.equal(rerunLine(pr({ kind: 'settings' }), at), 'Contrôles relancés : réglages du projet changés');
  assert.equal(rerunLine(pr({ kind: 'outside' }), at), 'Contrôles relancés : modification hors factory');
  assert.equal(rerunLine(pr({ kind: 'unreadable' }), at), 'Contrôles relancés : changements illisibles');
});

test('no line once the checks reported, outside the checks, or while an agent works', () => {
  const why = { kind: 'requests', prs: [12] };
  assert.equal(rerunLine(pr(null), at), null);
  assert.equal(rerunLine(pr(why, { column: 'fixing' }), at), null);
  assert.equal(rerunLine(pr(why), { lane: 'working', running: true }), null);
  assert.equal(rerunLine(pr(why), { lane: 'yours', running: false }), null);
  assert.equal(rerunLine(pr(why, { pull_request: undefined }), at), null);
  assert.equal(rerunLine({ ...pr(null), body: writeChecked('x', { sha: 'abc', base: 'm1', why }) }, at), null, 'not sent back by the merge');
  assert.equal(rerunLine({ number: 12, column: 'checks', pull_request: {}, body: null }, at), null);
});
