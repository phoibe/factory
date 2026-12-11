// « Suite complète » (issue #790): the text of the line under the project's name. Pure, shared with the tests.
import { doneAgo } from './lib.mjs';

// The line's text and tone. `state`: the relay's state, or null when the suite never ran.
export function suiteLine(state, now = Date.now()) {
  if (!state || !['running', 'pass', 'fail'].includes(state.state)) return { tone: 'none', text: 'Suite complète : jamais lancée' };
  if (state.state === 'running') return { tone: 'busy', text: 'Suite complète : en cours…' };
  const sha = /^[0-9a-f]{7,40}$/.test(String(state.sha || '')) ? ` · ${state.sha.slice(0, 7)}` : '';
  const when = Number(state.at) > 0 ? ` · ${doneAgo(new Date(Number(state.at)).toISOString(), now)}` : '';
  return state.state === 'pass'
    ? { tone: 'ok', text: `Suite complète : verte${sha}${when}` }
    : { tone: 'bad', text: `Suite complète : rouge${sha}${when}` };
}
