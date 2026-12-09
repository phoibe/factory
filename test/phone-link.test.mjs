// Issue #736, ADR 0055: a link made by the panel (QR code, « Copier le lien ») never carries a token, and a token
// received in a link is never used nor stored: the panel wipes it from the address bar and asks to sign in.
// This file holds that rule of CLAUDE.md « Pièges connus ».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { files, all } from './panel-source.mjs';
import { phoneLink, linkKind } from '../panel/lib.mjs';

const html = readFileSync(new URL('../panel/index.html', import.meta.url), 'utf8');

test('the phone link carries the dashboard address and the phone mark, never a token', () => {
  assert.equal(phoneLink('https://x.io/factory/?largeur#old'), 'https://x.io/factory/?largeur#telephone');
  assert.equal(phoneLink.length, 1, 'phoneLink takes the page address only: give it no token');
  const link = phoneLink('https://x.io/', 'github_pat_FULL', 'github_pat_READ');
  for (const word of ['github_pat', 'jeton', 'lecture']) assert.ok(!link.includes(word), `the phone link must not contain « ${word} »: ${link}`);
});

test('no code of the panel builds a link with a token, and none reads a token from the address', () => {
  const builds = /[#?&](jeton|lecture|token)=\$\{/;
  assert.doesNotMatch(all, builds, 'a panel module builds a link with a token in it: a link never carries a token (#736)');
  assert.doesNotMatch(html, builds, 'panel/index.html builds a link with a token in it: a link never carries a token (#736)');
  for (const name of ['tokenFromHash', 'readTokenFromHash']) {
    assert.ok(!all.includes(name), `${name} is back in the panel: never read a token from the address, use linkKind (#736)`);
  }
  for (const [file, src] of Object.entries(files)) {
    const uses = src.match(/[^\n]{0,20}location\.hash/g) || [];
    if (file !== 'common.mjs') assert.equal(uses.length, 0, `${file} reads location.hash: only common.mjs reads the address, through linkKind(location.hash)`);
    for (const use of uses) assert.match(use, /linkKind\(location\.hash$/, `common.mjs reads location.hash other than through linkKind: ${use.trim()}`);
  }
  assert.match(files['screen-header.mjs'], /phoneLink\(location\.href\)/, 'screen-header.mjs builds the phone link with phoneLink(location.href) only');
  assert.doesNotMatch(files['screen-header.mjs'], /phoneLink\([^)]*token/i, 'screen-header.mjs gives a token to phoneLink: the link never carries one');
  assert.ok(!html.includes('link-token'), 'panel/index.html still has the « Changer de compte GitHub ? » dialog (link-token): remove it');
});

test('an old link is recognised whatever its shape, and gives no token back', () => {
  for (const hash of ['#jeton=abc', '#jeton=abc&lecture=def', '#jeton=abc&x=1', '#jeton=', '#lecture=abc', '#jeton=a b']) {
    assert.equal(linkKind(hash), 'old', hash);
  }
  assert.equal(linkKind('#telephone'), 'phone');
  for (const hash of ['', undefined, '#', '#autre', '#telephone2']) assert.equal(linkKind(hash), null, String(hash));
});

let n = 0;
function page({ hash = '', stored = {} } = {}) {
  const nodes = new Map();
  const node = () => ({ hidden: false, textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = String(v); } });
  const storage = Object.assign(Object.create({
    getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; },
    setItem(k, v) { this[k] = String(v); },
    removeItem(k) { delete this[k]; },
  }), stored);
  const replaced = [];
  const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  set('document', { getElementById: (id) => nodes.get(id) || nodes.set(id, node()).get(id) });
  set('localStorage', storage);
  set('location', { hash, pathname: '/panel/', search: '' });
  set('history', { replaceState: (...a) => replaced.push(a) });
  return { storage, replaced };
}
async function load(opts) {
  const p = page(opts);
  const m = await import(`../panel/common.mjs?phone-link=${++n}`);
  return { ...p, m };
}

test('a token in the address is never stored nor used', async () => {
  const hash = '#jeton=SECRETFULL&lecture=SECRETREAD';
  for (const stored of [{}, { 'factory.token': 'mine', 'factory.chatToken': 'myread' }]) {
    const { m, storage, replaced } = await load({ hash, stored });
    const seen = JSON.stringify([storage, m.app]);
    assert.ok(!seen.includes('SECRETFULL') && !seen.includes('SECRETREAD'), `a token from the link was kept: ${seen}`);
    assert.deepEqual(replaced, [[null, '', '/panel/']], 'the old link is wiped from the address bar');
  }
});
