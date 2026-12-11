// A check the factory started in its own run (the preview before the recette, the live site after a « Mise en
// production ») and whose report it waits for (issue #396). Noted invisibly at the end of the PR's or the request's
// description when it starts, cleared when its report comes; a check that never reported leaves its card unmoved, and
// the stuck-card detector takes it (issue #792). Pure helpers.

export const WATCH_MARKER = '<!-- factory-watch';
const WATCH_RE = /\n*<!-- factory-watch (\{.*?\}) -->/s;
export function readWatch(body) {
  const m = WATCH_RE.exec(String(body || ''));
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
export function writeWatch(body, state) {
  const clean = String(body || '').replace(WATCH_RE, '');
  // < and > escaped: an address or a version holding « --> » must not end the comment early.
  return state ? `${clean}\n\n${WATCH_MARKER} ${JSON.stringify(state).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')} -->` : clean;
}
