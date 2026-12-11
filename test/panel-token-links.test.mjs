// Issue #737: the chat server's address is secret, read with the panel's token in the factory's `github-pages`
// environment. Every link that makes the panel's full token on GitHub asks for that right too (environments and
// secrets), so a token made today reads the address; only the chat's read-only token (READ_TOKEN_URL) does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { READ_TOKEN_URL } from '../panel/chat.mjs';

const PANEL = new URL('../panel/', import.meta.url);
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const LINK = /https:\/\/github\.com\/settings\/personal-access-tokens\/new\?[^\s"'`<>]*/g;

test('every full-token link asks for the right to read the chat server address', () => {
  const files = [...readdirSync(PANEL).filter((f) => f.endsWith('.mjs')), 'index.html'];
  const links = [];
  for (const f of files) {
    const text = decode(readFileSync(new URL(f, PANEL), 'utf8'));
    for (const [link] of text.matchAll(LINK)) if (link !== READ_TOKEN_URL) links.push([f, link]);
  }
  assert.ok(links.some(([f]) => f === 'index.html'), 'the login page has its link');
  for (const [f, link] of links) {
    // A link built in code: each `${NAME}` is the file's constant of that name (the rights), any other part a name.
    const text = readFileSync(new URL(f, PANEL), 'utf8');
    const query = link.replace(/\$\{([^}]*)\}/g, (_, name) => new RegExp(`const ${name} = '([^']*)'`).exec(text)?.[1] ?? 'x');
    const params = new URL(query).searchParams;
    for (const right of ['environments', 'secrets', 'actions', 'workflows']) {
      assert.equal(params.get(right), 'write', `panel/${f}: ${link} must ask for ${right}=write`);
    }
  }
});
