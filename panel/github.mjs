// The panel's GitHub readers (issue #560). Separate from common.mjs: trust.mjs and ratelimit.mjs only sit next to the
// panel once deployed, so Node could not load a common part importing them.
import { app, onReset, sessionExpired } from './common.mjs';
import { trustRead, writersOnly, canWrite } from './trust.mjs';
import { rateLimitDelay, MAX_PAUSE_MS } from './ratelimit.mjs';
import { httpError, emptyOn404 } from './errors.mjs';
import { CHAT_BRANCH } from './chat.mjs';
import { apiUrl, writerMemo, trustMarks, fromBase64 } from './lib.mjs';

export const API = 'https://api.github.com';

// Issue #738: can this person write in the project? GitHub's answer; 404 (no longer on the project) means no, any
// other refusal throws (the memo then counts it as no, without keeping it). The token is read before the wait.
async function askWriter(repo, login) {
  const token = app.token;
  const res = await fetch(API + `/repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`, {
    cache: 'no-store', headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
  });
  if (res.status === 404) return false;
  if (!res.ok) throw httpError(res.status);
  return canWrite(await res.json());
}
const writers = writerMemo({ ask: askWriter });

// Issue #557: an outsider's issue or PR loses its factory notes before anything reads it, on every project (issue
// #816: private and internal ones too). Issue #738: first, on an organisation's project (or one whose
// owner the panel does not know), a member or collaborator who cannot write becomes READ_ONLY, an outsider.
export async function guardRead(path, data) {
  const m = /\/repos\/([^/?#]+)\/([^/?#]+)/.exec(String(path || ''));
  const known = (full) => app.projects.find((p) => p.repo.full_name === full)?.repo;
  if (!m) return trustRead(path, data);
  const full = `${m[1]}/${m[2]}`;
  const personal = known(full)?.owner?.type === 'User'; // read before any wait: the list may change meanwhile
  const seen = await writersOnly(data, m[1], (login) => writers.isWriter(full, login, personal));
  return trustRead(path, seen);
}

export async function api(path, init = {}) {
  const res = await fetch(apiUrl(path), {
    ...init,
    headers: { authorization: `Bearer ${app.token}`, accept: 'application/vnd.github+json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
  });
  if (res.status === 404 && emptyOn404(init)) return null; // a refused write fails: never shown as done (issue #398)
  if (res.status === 401) sessionExpired();
  if (!res.ok) throw httpError(res.status, (await res.json().catch(() => ({}))).message, init.method);
  return res.status === 204 ? null : await guardRead(path, await res.json());
}

// A JSON file through the contents API, with its sha ({ data: null } when missing), never from the browser's cache.
// Over 1 MB GitHub sends no content: read again raw (the chat, issue #877 for « Consommation »); a failure throws.
export async function contentsJson(path) {
  const meta = await api(path, { cache: 'no-store' });
  if (!meta?.size || meta.content) return { data: meta?.content ? JSON.parse(fromBase64(meta.content)) : null, sha: meta?.sha ?? null };
  const res = await fetch(apiUrl(path), { cache: 'no-store', headers: { authorization: `Bearer ${app.token}`, accept: 'application/vnd.github.raw' } });
  if (res.status === 401) sessionExpired(); // issue #592
  if (!res.ok) throw httpError(res.status);
  return { data: await res.json(), sha: meta.sha };
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// One ETag map for the dots and the board (issue #327): a first open reuses what the dots already read.
export const etags = new Map();

onReset(() => {
  etags.clear();
  writers.clear();
});

// « Too many requests »: a short wait is spent here, then the same request goes again; a long one stops this
// refresh quietly (no « connexion perdue »), and the next one comes after the wait GitHub asked for.
export async function cachedGet(path, cache = etags) {
  const hit = cache.get(path);
  let res;
  for (let pauses = 0; ; pauses++) {
    res = await fetch(API + path, {
      cache: 'no-store',
      headers: { authorization: `Bearer ${app.token}`, accept: 'application/vnd.github+json', ...(hit ? { 'if-none-match': hit.etag } : {}) },
    });
    const wait = rateLimitDelay(res.status, res.headers);
    if (wait === null) break;
    if (wait > MAX_PAUSE_MS || pauses >= 1) throw Object.assign(new Error('rate limited'), { rateLimited: true, waitMs: wait });
    await new Promise((ok) => setTimeout(ok, wait));
  }
  // Issue #738: an unchanged answer is checked again (rights may have been taken away since), from the raw copy kept;
  // when that check changes who is trusted, the answer counts as changed, so the screen draws it again.
  if (res.status === 304 && hit) {
    const before = hit.data;
    const data = await guardRead(path, hit.raw);
    hit.data = data;
    return { data, changed: trustMarks(data) !== trustMarks(before) };
  }
  if (res.status === 401) sessionExpired();
  if (!res.ok) throw httpError(res.status, (await res.json().catch(() => ({}))).message);
  const raw = await res.json();
  const data = await guardRead(path, raw);
  const etag = res.headers.get('etag');
  if (etag) cache.set(path, { etag, raw, data });
  return { data, changed: true };
}

// A JSON file of a project's `factory-chat` branch, or null. Read with its ETag (issue #563): an unchanged file is a free
// « 304 » and is parsed again from the text kept, so a change made on screen to the last copy never comes back.
// `cache`: the caller's own map (captured, so a project switch mid-fetch never writes into another project's map).
export async function branchJson(repo, path, cache) {
  const url = `${API}/repos/${repo}/contents/${path}?ref=${CHAT_BRANCH}`;
  const hit = cache.get(url);
  const res = await fetch(url, {
    cache: 'no-store', headers: { authorization: `Bearer ${app.token}`, accept: 'application/vnd.github.raw', ...(hit ? { 'if-none-match': hit.etag } : {}) },
  });
  if (res.status === 304 && hit) return JSON.parse(hit.text);
  if (res.status === 404) { cache.delete(url); return null; }
  if (res.status === 401) sessionExpired(); // issue #592: back to the login page, as every other read
  if (!res.ok) throw httpError(res.status, (await res.json().catch(() => ({}))).message);
  const text = await res.text();
  const data = JSON.parse(text);
  const etag = res.headers.get('etag');
  if (etag) cache.set(url, { etag, text }); else cache.delete(url);
  return data;
}
