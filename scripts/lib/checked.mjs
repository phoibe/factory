// Issue #706: checks run on the mix of a PR and its target branch. The PR notes which commit of that branch its green
// checks ran on, kept invisible at the end of its description (same shape as the outage note): the merge compares it
// with the branch's tip and asks for new checks instead when another change was merged since. Pure helpers.
// `merging`: the PR was sent back to its checks by the merge itself; their green report merges it without asking the
// owner again. Holds only for the same head commit.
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

export const MIX_MOVED = "Une autre modification a été intégrée depuis les derniers contrôles : je les relance sur le nouveau mélange avant d'intégrer celle-ci. Rien à faire de votre côté.";
