// A stage stopped with no result (no job running nor queued, nothing new for 10 minutes) is started again by the
// relay's guard, three times at most per commit (issue #754). Its state is noted invisibly at the end of the PR's
// description; the card shows « Relancée automatiquement à 21h43 (essai 2 sur 3) » from it. Pure helpers, no module
// state: shared by the panel and the relay (scripts/lib/frozen.mjs).
export const FROZEN_MARKER = '<!-- factory-frozen';
export const FROZEN_MAX_TRIES = 3;

const FROZEN_RE = /\n*<!-- factory-frozen (\{.*?\}) -->/s;
// Same note as scripts/lib/watch.mjs: preview and production reuse it with the same extra fields.
const WATCH_RE = /\n*<!-- factory-watch (\{.*?\}) -->/s;

function readNote(re, body) {
  const m = re.exec(String(body || ''));
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

export function readFrozen(body) {
  return readNote(FROZEN_RE, body);
}

export function writeFrozen(body, state) {
  const clean = String(body || '').replace(FROZEN_RE, '');
  // < and > escaped, as in writeWatch: a value holding « --> » must not end the comment early.
  return state ? `${clean}\n\n${FROZEN_MARKER} ${JSON.stringify(state).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')} -->` : clean;
}

// A note `reported` only keeps the count of a stage that gave its result: no line.
const retried = (s) => (s && Number(s.tries) >= 1 && !s.blocked && !s.reported ? s : null);

// The note of a stage the guard started again and has not given up on: the frozen note, else the watch note.
export function retriedState(body) {
  const frozen = readFrozen(body);
  return frozen ? retried(frozen) : retried(readNote(WATCH_RE, body));
}

// The card line in place of « Plus long que prévu », or null.
export function frozenLine(state, timeZone) {
  if (!retried(state)) return null;
  const time = new Date(Number(state.at) || 0)
    .toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone }).replace(':', 'h');
  return `Relancée automatiquement à ${time} (essai ${state.tries} sur ${FROZEN_MAX_TRIES})`;
}
