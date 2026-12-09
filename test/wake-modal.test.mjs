// Issue #754: the chat server's Modal account wakes the factory every 5 minutes, with its own key that the chat
// agent never sees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the wake-up is its own Modal app with its own secret, every 5 minutes', () => {
  const wake = read('server/chat/wake.py');
  assert.match(wake, /modal\.App\("factory-wake"\)/);
  assert.match(wake, /modal\.Secret\.from_name\("factory-wake"\)/);
  assert.match(wake, /modal\.Period\(minutes=5\)/);
  assert.doesNotMatch(wake, /factory-chat|claude-code|Volume/);
});

test('the chat agent never reads the wake key', () => {
  for (const f of ['server/chat/app.py', 'server/chat/service.py', 'server/chat/core.py']) {
    const text = read(f);
    assert.ok(!text.includes('FACTORY_WAKE_TOKEN'), f);
    assert.ok(!text.includes('factory-wake'), f);
  }
});

test('only the « Chat server » step gets the wake key, and it stops the wake-up when the key is missing', () => {
  const yml = read('.github/workflows/pages.yml');
  const steps = yml.split(/\n(?=\s*- (?:name|uses|id):)/);
  const holders = steps.filter((s) => s.includes('FACTORY_WAKE_TOKEN'));
  assert.equal(holders.length, 1);
  const step = holders[0];
  assert.match(step, /- name: Chat server\n/);
  assert.match(step, /FACTORY_WAKE_TOKEN: \$\{\{ secrets\.FACTORY_WAKE_TOKEN \}\}/);
  assert.match(step, /modal secret create factory-wake [^\n]*--force > \/dev\/null && modal deploy wake\.py/);
  assert.match(step, /modal app stop factory-wake \|\| true/);
  assert.ok(step.indexOf('modal deploy app.py') < step.indexOf('modal deploy wake.py'));
  assert.doesNotMatch(step, /echo[^\n]*\$FACTORY_WAKE_TOKEN/);
});

test('the owner\'s guide for the wake key asks for Actions only, on the factory only', () => {
  const doc = read('docs/cle-de-reveil.md');
  assert.ok(doc.includes('Actions'));
  assert.ok(doc.includes('FACTORY_WAKE_TOKEN'));
  assert.match(doc, /seulement/);
  assert.ok(doc.includes('factory runners'));
  // Same rule as test/vouvoiement.test.mjs: the owner is addressed with « vous ».
  const TU = /\b(tu|toi|ton|ta|tes|Tu|Ton)\b|\bt'[a-zéèêàâ]/;
  assert.deepEqual(doc.split('\n').filter((l) => TU.test(l)), []);
});
