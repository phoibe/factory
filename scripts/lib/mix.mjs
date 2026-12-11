// Issue #779: when the target branch of a green PR moved since its checks, the merge reads what changed there. If
// every changed file is « sans effet sur les contrôles » (what the factory installs, the glossary and decisions, and
// the folders the project adds in its Règles), the PR is merged on its green checks; otherwise they run again, and
// the reason is said. In doubt, the checks run. Pure helpers.
import { noEffectPath } from './config-core.mjs';

// All that scripts/sync.mjs writes in a project besides factory.config.json.
export const FACTORY_FILES = ['.factory/', '.claude/skills/', '.claude/settings.json', '.claude/settings.local.json', '.github/ISSUE_TEMPLATE/feature.yml'];
// The project's factory settings: never without effect (a project's checks may depend on them).
export const CONFIG_FILE = 'factory.config.json';
// GitHub lists at most 300 files in a comparison, without saying it cut the list.
export const COMPARE_MAX_FILES = 300;

// Files a documentation PR may carry: the glossary and the decision records, nothing else.
export const isDocFile = (f) => /^(GLOSSARY(-MAP)?\.md|docs\/adr\/[^/]+\.md)$/.test(f);

export function noEffectFile(path, { paths = [], checksReadDocs = false } = {}) {
  const f = String(path || '');
  if (!f || f === CONFIG_FILE) return false;
  if (FACTORY_FILES.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p))) return true;
  if (isDocFile(f)) return !checksReadDocs;
  return (paths || []).some((line) => {
    const p = noEffectPath(line);
    return p !== '' && (f === p || f.startsWith(`${p}/`));
  });
}

// The requests merged on the target: « … (#12) » at the end of a commit's first line. Merge commits (« bring main
// into preprod ») are skipped: the commits they bring are listed in the comparison on their own.
export function requestsOf(commits) {
  const out = new Set();
  for (const c of commits || []) {
    if ((c?.parents?.length || 0) >= 2) continue;
    const m = /\(#(\d+)\)\s*$/.exec(String(c?.commit?.message || '').split('\n')[0]);
    if (m) out.add(Number(m[1]));
  }
  return [...out].sort((a, b) => a - b);
}

const namesOf = (files) => (files || []).flatMap((f) => [f?.filename, f?.previous_filename].filter(Boolean));
// A comparison read in full: ahead of the tested commit (not a rewritten history), every commit read, files under the cap.
function readable(compare) {
  return Boolean(compare) && compare.status === 'ahead' && Array.isArray(compare.commits) && Array.isArray(compare.files)
    && compare.commits.length === compare.total_commits && compare.files.length < COMPARE_MAX_FILES;
}

export function mixReason(compare) {
  if (!readable(compare)) return { kind: 'unreadable' };
  if (namesOf(compare.files).includes(CONFIG_FILE)) return { kind: 'settings' };
  const prs = requestsOf(compare.commits);
  return prs.length ? { kind: 'requests', prs } : { kind: 'outside' };
}

export function mixVerdict(compare, settings = {}) {
  if (readable(compare)) {
    const names = namesOf(compare.files);
    if (names.every((f) => noEffectFile(f, settings || {}))) return { merge: true };
  }
  return { merge: false, why: mixReason(compare) };
}
