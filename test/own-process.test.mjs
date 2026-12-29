// Hunt #990: a test never stops a process by a number that may have become another process's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { stopKeeper } from './own-process.mjs';

test('a process that is no machine keeper is left alone, a number no longer used too', async () => {
  const other = spawn('sleep', ['30'], { stdio: 'ignore' });
  await new Promise((r) => other.once('spawn', r));
  try {
    assert.equal(stopKeeper(other.pid), false);
    assert.equal(other.exitCode ?? other.signalCode, null);
    process.kill(other.pid, 0); // still there
  } finally { other.kill('SIGKILL'); }
  await new Promise((r) => (other.signalCode ? r() : other.once('exit', r)));
  assert.equal(stopKeeper(other.pid), false);
});

test('no test stops a process by a bare number: its own child (`child.kill`), its group while it lives, or `stopKeeper`', () => {
  const bad = [];
  for (const dir of ['test', 'e2e', 'a11y']) {
    for (const f of readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((x) => x.endsWith('.mjs') && !x.startsWith('own-process'))) {
      readFileSync(new URL(`../${dir}/${f}`, import.meta.url), 'utf8').split('\n').forEach((l, i) => {
        if (/\bprocess\.kill\((?!-?\w+\.pid\b)[^,]+?(?:\)|,(?!\s*0\)))/.test(l)) bad.push(`${dir}/${f}:${i + 1}`);
      });
    }
  }
  assert.deepEqual(bad, [], `Un numéro de processus gardé peut être celui d'un autre test : arrêtez l'enfant lui-même (child.kill), son groupe tant qu'il vit (process.kill(-child.pid)), ou un gardien avec stopKeeper (test/own-process.mjs). ${bad.join(', ')}`);
});
