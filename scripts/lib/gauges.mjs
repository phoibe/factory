// The automatic reading of the top plan gauges (issue #651, docs/adr/0037): one tiny Messages API request with the
// owner's subscription key; Claude's answer carries the weekly percentages and resets in its headers, even when it
// refuses the request (429). Only the Fable engine's answers carry the Fable gauge (`7d_oi`), so the request uses Fable.
// Pure helpers; scripts/gauges.mjs does the request and the write.

export const MODEL = 'claude-fable-5-2';
export const API_URL = 'https://api.anthropic.com/v1/messages';
const TIMEOUT = 30_000;
const HEADER = { all: 'anthropic-ratelimit-unified-7d', fable: 'anthropic-ratelimit-unified-7d_oi' };

export const requestInit = (token) => ({
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'oauth-2025-04-20', 'content-type': 'application/json' },
  body: JSON.stringify({ model: MODEL, max_tokens: 1, system: 'You are Claude Code, Anthropic\'s official CLI for Claude.', messages: [{ role: 'user', content: 'ok' }] }),
  signal: AbortSignal.timeout(TIMEOUT),
});

const number = (text) => (text == null || String(text).trim() === '' ? NaN : Number(text));
function gauge(headers, prefix) {
  const used = number(headers.get(`${prefix}-utilization`));
  const reset = number(headers.get(`${prefix}-reset`));
  if (!Number.isFinite(used) || used < 0 || !Number.isFinite(reset) || reset <= 0) return null;
  return { used, reset: new Date(reset * 1000).toISOString() };
}

// What one answer says: a refused key (401/403) gives nothing; any other status is read from its headers.
export function readingFrom({ status, headers }) {
  if (status === 401 || status === 403) return { all: null, fable: null, error: 'refused' };
  const all = gauge(headers, HEADER.all);
  const fable = gauge(headers, HEADER.fable);
  return { all, fable, error: all && fable ? null : 'missing' };
}

// The new file: the attempt's date and outcome; each gauge given takes that date, a gauge not given stays as it was.
export function merged(prev, reading, now) {
  const at = now.toISOString();
  const pick = (key) => (reading[key] ? { ...reading[key], at } : prev?.[key] ?? null);
  return { v: 1, at, error: reading.error, all: pick('all'), fable: pick('fable') };
}
