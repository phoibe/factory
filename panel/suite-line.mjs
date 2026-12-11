// « Suite complète » (issue #790): the text of the line under the project's name. Pure, shared with the tests.
import { doneAgo } from './lib.mjs';

// The line's text, tone and failing run. `state`: the relay's state, or null when the suite never ran. `head`: the
// commit main is at now (null while unknown): the line says whether the result is for that version, never a commit code.
export function suiteLine(state, { head = null, now = Date.now() } = {}) {
  if (!state || !['running', 'pass', 'fail'].includes(state.state)) return { tone: 'none', text: 'Suite complète : jamais lancée', run: null };
  if (state.state === 'running') return { tone: 'busy', text: 'Suite complète : en cours…', run: null };
  const which = head && state.sha ? (state.sha === head ? ' · version actuelle' : ' · version d\'avant') : '';
  const when = Number(state.at) > 0 ? ` · ${doneAgo(new Date(Number(state.at)).toISOString(), now)}` : '';
  const run = state.state === 'fail' && /^\d+$/.test(String(state.runId || '')) ? String(state.runId) : null;
  return { tone: state.state === 'pass' ? 'ok' : 'bad', text: `Suite complète : ${state.state === 'pass' ? 'verte' : 'rouge'}${which}${when}`, run };
}

// The number offered in the release dialog: the last version with its middle figure raised, or 1.0.0.
export function nextVersion(last) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(last || ''));
  return m ? `${m[1]}.${Number(m[2]) + 1}.0` : '1.0.0';
}
