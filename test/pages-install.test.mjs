import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Issue #871: the Pages deploy installed the Modal tool with the Claude key, the Modal keys and the wake-up key already in
// its environment, and its dependencies were not pinned. A package changed on the way could read them. Tools are installed
// first, in a step without any secret, from a list where every version is pinned and checked by its hash.
const INSTALL = /\b(pip3?|pipx|uv|npm|npx|yarn|pnpm|apt(-get)?|curl|wget)\b[^\n]*\b(install|add|ci|exec|tool)\b|\bcurl\b|\bwget\b/;

// Every step of every job: a step starts at « - » followed by name, uses, run, id or if.
function steps(yml) {
  return yml.split(/\n(?=\s+- (?:name|uses|run|id|if):)/).slice(1);
}

test('no workflow step that holds a secret installs anything', async () => {
  const { readdir } = await import('node:fs/promises');
  const dir = new URL('../.github/workflows/', import.meta.url);
  let checked = 0;
  for (const name of (await readdir(dir)).filter((f) => /\.ya?ml$/.test(f))) {
    const yml = await readFile(new URL(name, dir), 'utf8');
    for (const step of steps(yml).filter((s) => /secrets\./.test(s))) {
      checked++;
      const run = step.slice(Math.max(0, step.indexOf('run:')));
      assert.doesNotMatch(run, INSTALL, `${name}: a step with secrets installs something:\n${step.slice(0, 200)}`);
    }
  }
  assert.ok(checked > 0);
});

test('the Modal tool is installed from pinned versions checked by their hash, before the secrets arrive', async () => {
  const yml = await readFile(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
  const all = steps(yml);
  const at = all.findIndex((s) => /pip3? install/.test(s));
  assert.ok(at >= 0, 'no install step');
  const install = all[at];
  assert.doesNotMatch(install, /secrets\.|\$\{\{/, 'the install step reads nothing from GitHub');
  assert.match(install, /--require-hashes/);
  assert.match(install, /--no-deps/);
  const file = install.match(/-r\s+(\S+)/)?.[1];
  assert.ok(file, 'the install reads a requirements file');
  assert.ok(all.findIndex((s) => /MODAL_TOKEN_ID/.test(s)) > at, 'the install comes before the step with the secrets');
  const list = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
  const entries = list.replace(/\\\n/g, ' ').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l && !l.startsWith('#'));
  assert.ok(entries.some((e) => /^modal==/.test(e)), 'modal is in the list');
  for (const e of entries) {
    assert.match(e, /^[a-z0-9._-]+==[^\s]+ (--hash=sha256:[0-9a-f]{64} ?)+$/i, `not pinned with its hash: ${e.slice(0, 80)}`);
  }
});
