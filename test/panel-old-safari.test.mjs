// Bug #741: Safari before 16.4 refuses a whole module that holds a regex lookbehind (`(?<=…)`, `(?<!…)`) or a class
// static block (`static {`): the read fails and the panel never loads. No browser source of the panel may use them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { files } from './panel-source.mjs';

const panel = new URL('../panel/', import.meta.url);
const vendor = new URL('vendor/', panel);
const sources = {
  ...files,
  ...Object.fromEntries(readdirSync(vendor).filter((f) => f.endsWith('.js')).map((f) => [`vendor/${f}`, readFileSync(new URL(f, vendor), 'utf8')])),
  'index.html': readFileSync(new URL('index.html', panel), 'utf8'),
};
const TOO_NEW = /\(\?<[=!]|\bstatic\s*\{/;

test('aucune source du panneau ne contient de syntaxe que Safari avant 16.4 refuse (lookbehind, bloc statique)', () => {
  assert.ok(Object.keys(files).length > 20);
  const found = [];
  for (const [name, text] of Object.entries(sources)) {
    text.split('\n').forEach((line, i) => {
      if (TOO_NEW.test(line)) found.push(`panel/${name}:${i + 1}`);
    });
  }
  assert.deepEqual(found, []);
});
