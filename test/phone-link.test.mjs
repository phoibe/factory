// Issue #736, ADR 0055: a link made by the panel (QR code, « Copier le lien ») never carries a token, and a token
// received in a link is never used nor stored: the panel wipes it from the address bar and asks to sign in.
// This file holds that rule of CLAUDE.md « Pièges connus ».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { files, all } from './panel-source.mjs';
import { phoneLink, linkKind, cleanLink } from '../panel/lib.mjs';

const html = readFileSync(new URL('../panel/index.html', import.meta.url), 'utf8');

test('the phone link carries the dashboard address and the phone mark, never a token', () => {
  assert.equal(phoneLink('https://x.io/factory/?largeur#old'), 'https://x.io/factory/#telephone');
  assert.equal(phoneLink('https://x.io/factory/?jeton=github_pat_X#jeton=github_pat_Y'), 'https://x.io/factory/#telephone', 'the query never goes into the QR code nor the copied link');
  assert.equal(phoneLink.length, 1, 'phoneLink takes the page address only: give it no token');
  const link = phoneLink('https://x.io/', 'github_pat_FULL', 'github_pat_READ');
  for (const word of ['github_pat', 'jeton', 'lecture']) assert.ok(!link.includes(word), `the phone link must not contain « ${word} »: ${link}`);
});

test('no code of the panel builds a link with a token, and none reads a token from the address', () => {
  const builds = /(jeton|lecture|token)=['"`]?\s*(\+|\$\{)/;
  assert.doesNotMatch(all, builds, 'a panel module builds a link with a token in it: a link never carries a token (#736)');
  assert.doesNotMatch(html, builds, 'panel/index.html builds a link with a token in it: a link never carries a token (#736)');
  for (const name of ['tokenFromHash', 'readTokenFromHash']) {
    assert.ok(!all.includes(name), `${name} is back in the panel: never read a token from the address, use cleanLink (#736)`);
  }
  for (const [file, src] of Object.entries(files)) {
    const uses = src.match(/[^\n]{0,20}location\.hash/g) || [];
    if (file !== 'common.mjs') assert.equal(uses.length, 0, `${file} reads location.hash: only common.mjs reads the address, through cleanLink(location.hash, location.search)`);
    for (const use of uses) assert.match(use, /cleanLink\(location\.hash$/, `common.mjs reads location.hash other than through cleanLink: ${use.trim()}`);
    // The whole address: only the phone link reads it, and gives it to phoneLink alone.
    for (const line of src.split('\n')) {
      if (!/location\.href|document\.URL|documentURI|baseURI|location\[|\}\s*=\s*(window\.)?location\b/.test(line)) continue;
      assert.ok(file === 'screen-header.mjs' && line.trim() === 'const link = phoneLink(location.href);', `panel/${file} reads the whole address: only the phone link may, as « const link = phoneLink(location.href); » (#736): ${line.trim()}`);
    }
  }
  const header = files['screen-header.mjs'];
  assert.match(header, /^ {2}const link = phoneLink\(location\.href\);$/m, 'screen-header.mjs builds the phone link with phoneLink(location.href) only, nothing added to it');
  assert.match(header, /qr\.addData\(link\);/, 'the QR code holds the phone link as phoneLink gives it');
  assert.match(header, /navigator\.clipboard\.writeText\(link\)/, '« Copier le lien » copies the phone link as phoneLink gives it');
  assert.doesNotMatch(header, /phoneLink\([^)]*token/i, 'screen-header.mjs gives a token to phoneLink: the link never carries one');
  assert.ok(!html.includes('link-token'), 'panel/index.html still has the « Changer de compte GitHub ? » dialog (link-token): remove it');
});

test('an old link is recognised whatever its shape, and gives no token back', () => {
  const old = ['#jeton=abc', '#jeton=abc&lecture=def', '#jeton=abc&x=1', '#jeton=', '#lecture=abc', '#jeton=a b',
    '#Jeton=abc', '#JETON=abc', '#%6Aeton=abc', '#jeton%3Dabc', '#?jeton=abc', '#telephone?jeton=abc', '#telephone&jeton=abc',
    '#github_pat_ABC', '#token=abc', '#x=1&Lecture=abc', '#%E0%A4%A&jeton=abc', '#%6A%65%74%6F%6E=abc'];
  for (const hash of old) assert.equal(linkKind(hash), 'old', hash);
  assert.equal(linkKind('#telephone'), 'phone');
  for (const hash of ['', undefined, '#', '#autre', '#telephone2', '#%E0%A4%A']) assert.equal(linkKind(hash), null, String(hash));
});

test('the address is cleaned of every fragment and of any token in its query, other settings stay', () => {
  assert.deepEqual(cleanLink('', ''), { kind: null, search: '', wipe: false }, 'a plain address is left alone');
  assert.deepEqual(cleanLink('', '?largeur'), { kind: null, search: '?largeur', wipe: false });
  assert.deepEqual(cleanLink('#autre', '?largeur'), { kind: null, search: '?largeur', wipe: true }, 'every fragment is wiped: the panel uses none');
  assert.deepEqual(cleanLink('#telephone', ''), { kind: 'phone', search: '', wipe: true });
  assert.deepEqual(cleanLink('#jeton=abc', '?largeur'), { kind: 'old', search: '?largeur', wipe: true });
  for (const search of ['?jeton=SECRET', '?Jeton=SECRET', '?lecture=SECRET', '?TOKEN=SECRET', '?%6Aeton=SECRET', '?x=github_pat_SECRET', '?access_token=SECRET', '?t=gho_SECRETa1b2c3d4e5f6g7h8i9']) { // classic tokens too (review #865)
    const clean = cleanLink('', `?largeur&${search.slice(1)}&y=2`);
    assert.equal(clean.kind, 'old', search);
    assert.equal(clean.wipe, true, search);
    assert.ok(!clean.search.includes('SECRET'), `${search} → ${clean.search}`);
    assert.match(clean.search, /^\?largeur=?&y=2$/, `${search} → ${clean.search}`);
  }
  assert.equal(cleanLink('#telephone', '?jeton=SECRET').kind, 'old', 'a token in the query is an old link, even with the phone mark');
  assert.equal(cleanLink('', '?jeton=SECRET').search, '');
});

let n = 0;
function page({ hash = '', search = '', stored = {} } = {}) {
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
  set('location', { hash, search, pathname: '/panel/', href: `https://x.io/panel/${search}${hash}` });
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
  const search = '?jeton=SECRETFULL&lecture=SECRETREAD&largeur';
  for (const stored of [{}, { 'factory.token': 'mine', 'factory.chatToken': 'myread' }]) {
    for (const [h, q, left] of [[hash, '', '/panel/'], ['', search, '/panel/?largeur='], [hash, search, '/panel/?largeur=']]) {
      const { m, storage, replaced } = await load({ hash: h, search: q, stored });
      const seen = JSON.stringify([storage, m.app]);
      assert.ok(!seen.includes('SECRETFULL') && !seen.includes('SECRETREAD'), `a token from the link was kept: ${seen}`);
      assert.deepEqual(replaced, [[null, '', left]], 'the old link is wiped from the address bar, other settings stay');
      assert.ok(!JSON.stringify(replaced).includes('SECRET'), `the address bar still holds the token: ${JSON.stringify(replaced)}`);
      assert.equal(m.oldLink, true);
    }
  }
});

// panel/wipe-link.js, a classic script loaded first: the token leaves the address bar even when a module fails to load.
// It wipes nothing else, and leaves the panel able to tell what the address was.
const early = readFileSync(new URL('../panel/wipe-link.js', import.meta.url), 'utf8');
function wipeEarly(hash, search) {
  const replaced = [];
  const location = { hash, search, pathname: '/panel/', href: `https://x.io/panel/${search}${hash}` };
  runInNewContext(early, { location, URLSearchParams, decodeURIComponent, history: { replaceState: (s, t, u) => replaced.push(u) } });
  if (!replaced.length) return { hash, search, replaced };
  const u = new URL(replaced.at(-1), 'https://x.io');
  return { hash: u.hash, search: u.search, replaced };
}

test('the early script takes every token out of the address before any module loads, and the panel still sees an old link', () => {
  const head = html.slice(0, html.indexOf('</head>'));
  const first = head.indexOf('<script');
  assert.equal(head.slice(first, head.indexOf('</script>', first) + 9), '<script src="wipe-link.js"></script>', 'panel/index.html loads wipe-link.js first in <head>, as a classic script');
  assert.ok(head.indexOf('Content-Security-Policy') < first, 'wipe-link.js comes after the security policy, which covers only what follows it');
  for (const [hash, search] of [['#jeton=SECRET', ''], ['#Jeton=SECRET&lecture=SECRET', '?largeur'], ['#%6Aeton=SECRET', ''],
    ['#jeton%3DSECRET', ''], ['#?jeton=SECRET', ''], ['#telephone?jeton=SECRET', ''], ['#github_pat_SECRET', ''],
    ['', '?jeton=SECRET'], ['', '?largeur&TOKEN=SECRET'], ['#telephone', '?x=github_pat_SECRET'], ['#autre', '?%6Aeton=SECRET'], ['#ghp_SECRETa1b2c3d4e5f6g7h8i9', ''], ['', '?access_token=SECRET']]) {
    const after = wipeEarly(hash, search);
    assert.ok(!JSON.stringify(after.replaced).includes('SECRET'), `${hash} ${search} → ${after.replaced}`);
    assert.equal(after.replaced.length, 1, `${hash} ${search}`);
    assert.equal(cleanLink(after.hash, after.search).kind, 'old', `${hash} ${search}: the panel must still say it is an old link`);
    if (search.includes('largeur')) assert.match(after.search, /largeur/, 'other settings stay');
  }
  for (const [hash, search] of [['', ''], ['', '?largeur'], ['#telephone', ''], ['#telephone', '?largeur'], ['#autre', '']]) {
    assert.deepEqual(wipeEarly(hash, search).replaced, [], `${hash} ${search}: nothing secret, left to the panel`);
  }
});
