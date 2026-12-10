// The chat server's secret address (issue #737). The deployment publishes only a template (chat-server.json, with
// « {key} » in place of the secret part); the key lives in the `github-pages` environment of the factory, read with
// the owner's token (or drawn and stored by the first device, panel/chat-key.mjs). The key and the address stay in
// this page's memory only: never in the browser's storage, gone at a sign-out. Until an address exists, the Agent tab
// sends by the slow path with the usual line (screen-chat.mjs). A token made before issue #737 cannot read the key:
// the Agent tab then shows the card « Refaites votre jeton » above the conversations, where the owner pastes a new one.
import { chatServerAddress, apiUrl, versioned } from './lib.mjs';
import { sealSecret } from './seal.mjs';
import { ensureChatKey, drawChatKey, checkNewToken, panelTokenUrl, KEY_GITHUB_DOWN } from './chat-key.mjs';
import { FACTORY_REPO, TOKEN_KEY, $, app, isPhone, store, loadScript, onReset, onView, shown, sessionExpired, provide, call, showRefusal } from './common.mjs';

const AGAIN_MS = 60_000; // GitHub down: read again; a deploy still running: chat-server.json read again

// The deployment's public file, the same for every account.
let template = null, configured = false;
// This session's: the key read from GitHub, the answer's state, the read in flight and the timers that read again.
let key = null, state = null, reading = null, retryTimer = null, pollTimer = null;
// The card's: the login of the account signed in (read once, to refuse another account's token), and whether a new
// token was just saved (the line that offers to delete the old one).
let ownerLogin = null, saved = false;

// `json`: chat-server.json as published, or null when there is none (no chat server: the slow path only).
export function setChatTemplate(json) {
  configured = Boolean(json);
  template = typeof json?.template === 'string' ? json.template : null;
}

const address = () => (state === 'ready' ? chatServerAddress(template, key) : null);
provide('chatKey', () => ({ configured, address: address(), reading, state }));

// One GitHub call for ensureChatKey, always with the token of the session that started the read, only to
// https://api.github.com (apiUrl). Never throws: a network failure is status 0.
async function githubCall(session, method, path, body) {
  try {
    const res = await fetch(apiUrl(path), {
      method,
      cache: 'no-store',
      headers: { authorization: `Bearer ${session}`, accept: 'application/vnd.github+json', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    return { status: res.status, headers: res.headers, data };
  } catch {
    return { status: 0, headers: new Headers(), data: null };
  }
}

// TweetNaCl, loaded the first time a secret is written (a first device only).
async function nacl() {
  const build = document.querySelector('meta[name="build"]')?.content || '';
  if (!window.nacl) await loadScript(versioned('vendor/nacl-fast.js', build));
  return window.nacl;
}

async function readOnce(session) {
  const io = {
    call: (method, path, body) => githubCall(session, method, path, body),
    seal: async (pk, text) => sealSecret(await nacl(), pk, text),
    draw: () => drawChatKey(),
    alive: () => app.token === session,
  };
  const result = await ensureChatKey(io, FACTORY_REPO).catch(() => ({ state: 'down' }));
  if (app.token !== session) return; // signed out (or another token) meanwhile: this key is not the new session's
  state = result.state;
  key = result.key || null;
  if (state === 'expired') return sessionExpired();
  if (state === 'down') {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => { if (app.token === session) { state = null; readChatKey(); } }, AGAIN_MS);
  }
  if (state === 'ready' && !template) watchTemplate(session);
  drawCard();
  call('chatKeyChanged');
}

// Starts the read of the key, once per session, or returns the one in flight.
function readChatKey() {
  if (!configured || !app.token || state) return reading || Promise.resolve();
  if (!reading) {
    const mine = readOnce(app.token).finally(() => { if (reading === mine) reading = null; });
    reading = mine;
  }
  return reading;
}
provide('readChatKey', readChatKey);

// A key just drawn: its deploy is running, chat-server.json has no template yet. Read again every minute until it has.
function watchTemplate(session) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    const json = await fetch('chat-server.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (app.token !== session) return;
    if (typeof json?.template !== 'string') return watchTemplate(session);
    setChatTemplate(json);
    call('chatKeyChanged');
  }, AGAIN_MS);
}

// ---- The card « Refaites votre jeton » --------------------------------------------------------------------------------
// On the Agent tab only, while the token signed in cannot read the key. One card at a time: the read-token card asks
// for its token only once an address exists (screen-chat.mjs), never with this one.
function drawCard() {
  const onAgent = shown().tab === 'chat';
  const needed = configured && state === 'no-right';
  $('chat-key-card').hidden = !(needed && onAgent);
  $('chat-key-saved').hidden = !(saved && !needed && onAgent);
  $('chat-key-link').href = panelTokenUrl(isPhone());
}
onView((e) => { if (e.what === 'tab') drawCard(); });

// The login of the account signed in, read once per session with its token; null when GitHub does not answer.
async function accountLogin(session) {
  if (ownerLogin) return ownerLogin;
  const r = await githubCall(session, 'GET', '/user');
  if (r.status === 401 && app.token === session) sessionExpired();
  if (r.status !== 200 || !r.data?.login) return null;
  if (app.token === session) ownerLogin = r.data.login;
  return r.data.login;
}

// The same account's new token becomes this page's. Not a sign-out: conversations, drafts and the read token stay as
// they are; the key is read again with it.
function takeToken(value) {
  app.token = value;
  clearTimeout(retryTimer);
  clearTimeout(pollTimer);
  key = null; state = null; reading = null; retryTimer = null; pollTimer = null;
  drawCard();
  readChatKey(); // with the new token: its end draws the tab again
  call('chatKeyChanged');
}

// Another tab of the panel stored a new token (its card): this one takes it too when it is the same account's, so that
// its old token, once deleted on GitHub, never sends it to the login page. Another account's is never taken.
addEventListener('storage', async (e) => {
  if (e.key !== TOKEN_KEY || !e.newValue || !app.token || e.newValue === app.token) return;
  const session = app.token, value = e.newValue;
  const owner = await accountLogin(session);
  if (app.token !== session || !owner) return;
  // The stored token goes only to https://api.github.com (githubCall builds its address with apiUrl).
  const user = await githubCall(value, 'GET', '/user');
  if (app.token !== session || store.get(TOKEN_KEY) !== value) return;
  if (user.status !== 200 || String(user.data?.login || '').toLowerCase() !== owner.toLowerCase()) return;
  takeToken(value);
});

$('chat-key-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const field = $('chat-key-token');
  const value = field.value.trim();
  if (!value || !app.token) return;
  const session = app.token;
  const btn = $('chat-key-save');
  const form = $('chat-key-form');
  const fail = (message) => { showRefusal($('chat-key-error'), message); field.setAttribute('aria-invalid', 'true'); field.focus(); };
  btn.disabled = true;
  field.readOnly = true;
  btn.textContent = 'Vérification…';
  form.setAttribute('aria-busy', 'true');
  $('chat-key-error').textContent = '';
  field.removeAttribute('aria-invalid');
  try {
    const owner = await accountLogin(session);
    if (app.token !== session) return; // signed out meanwhile: the pasted token is not this page's any more
    if (!owner) return fail(KEY_GITHUB_DOWN);
    // The pasted token goes only to https://api.github.com (githubCall builds its address with apiUrl).
    const problem = await checkNewToken({ call: (method, path, body) => githubCall(value, method, path, body) }, owner, FACTORY_REPO);
    if (app.token !== session) return;
    if (problem) return fail(problem);
    // Kept where the login keeps it.
    store.set(TOKEN_KEY, value);
    field.value = '';
    saved = true;
    takeToken(value);
    // On a touch screen the keyboard stays closed: the focus goes to the line that confirms the save.
    if (matchMedia('(pointer: fine)').matches) $('chat-input').focus({ preventScroll: true });
    else $('chat-key-saved').focus({ preventScroll: true });
  } catch {
    if (app.token === session) fail(KEY_GITHUB_DOWN);
  } finally {
    btn.disabled = false;
    field.readOnly = false;
    btn.textContent = 'Enregistrer';
    form.removeAttribute('aria-busy');
  }
});

onReset(() => {
  clearTimeout(retryTimer);
  clearTimeout(pollTimer);
  key = null; state = null; reading = null; retryTimer = null; pollTimer = null;
  ownerLogin = null; saved = false;
  $('chat-key-card').hidden = true;
  $('chat-key-saved').hidden = true;
  $('chat-key-token').value = '';
  $('chat-key-error').textContent = '';
  $('chat-key-token').removeAttribute('aria-invalid');
});
