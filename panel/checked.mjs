// Issue #706: checks run on the mix of a PR and its target branch. The PR notes which commit of that branch its green
// checks ran on, kept invisible at the end of its description (same shape as the outage note): the merge compares it
// with the branch's tip and asks for new checks instead when the target moved in files that matter (issue #779).
// `merging`: the PR was sent back to its checks by the merge itself; their green report merges it without asking the
// owner again. Holds only for the same head commit. `why`: what moved the target, said on the PR and on the card
// until the checks report. Pure helpers, no module state: shared by the panel and the relay (scripts/lib/checked.mjs).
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

// « 12 », « 12 et 15 », « 12, 15 et 18 ».
function numbers(prs) {
  const list = prs.map(String);
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} et ${list[list.length - 1]}`;
}
const prsOf = (why) => (Array.isArray(why?.prs) ? why.prs.filter((n) => Number.isInteger(n)) : []);
const AGAIN = " : je les relance sur le nouveau mélange avant d'intégrer celle-ci. Rien à faire de votre côté.";

// The comment posted on the PR when the merge sends it back to its checks.
export function rerunText(why) {
  const prs = prsOf(why);
  if (why?.kind === 'requests' && prs.length === 1) return `La n° ${prs[0]} a été intégrée depuis les derniers contrôles${AGAIN}`;
  if (why?.kind === 'requests' && prs.length > 1) return `Les n° ${numbers(prs)} ont été intégrées depuis les derniers contrôles${AGAIN}`;
  if (why?.kind === 'settings') return "Les réglages du projet ont changé depuis les derniers contrôles : je les relance avant d'intégrer celle-ci. Rien à faire de votre côté.";
  if (why?.kind === 'outside') return `Une modification faite hors de la factory est arrivée depuis les derniers contrôles${AGAIN}`;
  return `Je n'ai pas pu lire en entier ce qui a changé depuis les derniers contrôles${AGAIN}`;
}

// The line on the board card while those checks run; null for a reason it does not know.
export function rerunCardText(why) {
  const prs = prsOf(why);
  if (why?.kind === 'requests' && prs.length === 1) return `Contrôles relancés : la n° ${prs[0]} est passée`;
  if (why?.kind === 'requests' && prs.length > 1) return `Contrôles relancés : les n° ${numbers(prs)} sont passées`;
  if (why?.kind === 'settings') return 'Contrôles relancés : réglages du projet changés';
  if (why?.kind === 'outside') return 'Contrôles relancés : modification hors factory';
  if (why?.kind === 'unreadable') return 'Contrôles relancés : changements illisibles';
  return null;
}
