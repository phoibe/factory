// The head commit a PR's green checks ran on (issue #790: one checks pass per PR and version of the code), kept
// invisible at the end of its description (same shape as the outage note). Pure helpers, no module state: shared by
// the panel and the relay (scripts/lib/checked.mjs).
export const CHECKED_MARKER = '<!-- factory-checked';
const CHECKED_RE = /\n*<!-- factory-checked (\{.*?\}) -->/s;
export function readChecked(body) {
  const m = CHECKED_RE.exec(String(body || ''));
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
export function writeChecked(body, state) {
  const clean = String(body || '').replace(CHECKED_RE, '');
  return state ? `${clean}\n\n${CHECKED_MARKER} ${JSON.stringify(state)} -->` : clean;
}
