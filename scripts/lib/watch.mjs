// A check the factory started in its own run (the preview before the recette, the live site after a « Mise en
// production ») and whose report it waits for (issue #396). Noted invisibly at the end of the PR's or the request's
// description when it starts, cleared when its report comes; the tick starts a check again that never reported (its
// run stopped on a GitHub limit, a time limit, a lost runner) like any frozen stage. Pure helpers.
import { frozenStep } from './frozen.mjs';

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

// What the guard does with a noted check (issue #754): the frozen rule of every machine stage (lib/frozen.mjs). Nothing
// running for it and nothing moved for FROZEN_MS: started again (the note written before the dispatch, started: false),
// FROZEN_MAX_TRIES times for the commit it is about (a preview: the PR's head; a live-site check: its delivery's
// commit, check.sha), then blocked. Returns { action, state } as frozenStep does.
export function watchStep(state, { now, running, lastEventAt }) {
  const sha = state?.sha ?? state?.check?.sha;
  // The note carries the commit it is about: a live-site note gets it from its check.
  return frozenStep(state && { ...state, sha }, { sha, now, running, lastEventAt });
}
