// The chat server's secret address (issue #737). The deployment publishes only a template (chat-server.json, with
// « {key} » in place of the secret part); the key lives in the `github-pages` environment of the factory, read with
// the owner's token (or drawn and stored by the first device, panel/chat-key.mjs). The key and the address stay in
// this page's memory only: never in the browser's storage, gone at a sign-out. Until an address exists, the Agent tab
// sends by the slow path with the usual line (screen-chat.mjs). The card asking for a new token comes with issue #737's
// next step: here its section only stays hidden.
import { chatServerAddress, apiUrl, versioned } from './lib.mjs';
import { sealSecret } from './seal.mjs';
import { ensureChatKey, drawChatKey } from './chat-key.mjs';
import { FACTORY_REPO, $, app, loadScript, onReset, sessionExpired, provide, call } from './common.mjs';

const AGAIN_MS = 60_000; // GitHub down: read again; a deploy still running: chat-server.json read again

// The deployment's public file, the same for every account.
let template = null, configured = false;
// This session's: the key read from GitHub, the answer's state, the read in flight and the timers that read again.
let key = null, state = null, reading = null, retryTimer = null, pollTimer = null;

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

onReset(() => {
  clearTimeout(retryTimer);
  clearTimeout(pollTimer);
  key = null; state = null; reading = null; retryTimer = null; pollTimer = null;
  $('chat-key-card').hidden = true;
});
