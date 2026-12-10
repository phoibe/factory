import { test } from 'node:test';
import assert from 'node:assert/strict';

// A browser just good enough for screen-login.mjs: elements that keep their text and their listeners.
const nodes = new Map();
const node = () => ({
  textContent: '', value: '', href: '', hidden: false, listeners: {}, shown: new Set(),
  addEventListener(type, fn) { this.listeners[type] = fn; },
  get classList() { const s = this.shown; return { add: (c) => s.add(c), remove: (c) => s.delete(c) }; },
});
const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
set('document', { getElementById: (id) => nodes.get(id) || nodes.set(id, node()).get(id) });
const stored = {};
set('localStorage', Object.create({ getItem: (k) => stored[k] ?? null, setItem: (k, v) => { stored[k] = String(v); }, removeItem: (k) => { delete stored[k]; } }));
set('location', { hash: '', pathname: '/panel/', search: '' });
set('history', { replaceState() {} });
set('window', { addEventListener() {} });
const $ = (id) => document.getElementById(id);

const { provide, app, openBoardGate, TOKEN_KEY } = await import('../panel/common.mjs');
openBoardGate(); // no 8 s board timer keeping the test alive
const { errorText } = await import('../panel/errors.mjs');
const { dressLogin } = await import('../panel/screen-login.mjs');

test('after login, a project that fails to open shows the same toast as on page load (issue #591)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const err = new Error('boom');
  provide('start', async () => { throw err; });
  const unhandled = [];
  const keep = (e) => unhandled.push(e);
  process.on('unhandledRejection', keep);
  t.after(() => process.off('unhandledRejection', keep));
  $('token').value = ' jeton ';
  $('login-form').listeners.submit({ preventDefault() {} });
  await new Promise((r) => setImmediate(r));
  assert.equal(app.token, 'jeton');
  assert.equal(stored[TOKEN_KEY], 'jeton', 'the token stays stored');
  assert.equal($('toast').textContent, errorText(err));
  assert.ok($('toast').shown.has('show'), 'a temporary toast');
  assert.equal($('login-error').textContent, '', 'not under the login field');
  assert.deepEqual(unhandled, []);
});

test('the login screen of a computer offers a one-year token and says nothing about a phone', () => {
  dressLogin();
  assert.equal(new URL($('token-create').href).searchParams.get('expires_in'), '365');
  assert.equal($('login-phone').hidden, true);
});

test('on a phone it offers a 90-day token of its own', (t) => {
  stored['factory.phone'] = '1';
  t.after(() => { delete stored['factory.phone']; dressLogin(); });
  dressLogin();
  const u = new URL($('token-create').href);
  assert.equal(u.searchParams.get('expires_in'), '90');
  assert.match(u.searchParams.get('name'), /téléphone/);
  assert.equal($('login-phone').hidden, false);
});
