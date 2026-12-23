import { readChecked } from './checked.mjs';

// What the factory installs in a project, and the documents it merges alone. Pure helpers.
// Issue #790: a push that only brings these files to a green PR keeps it green (scripts/relay/events.mjs stillGreen).

// All that scripts/sync.mjs writes in a project besides factory.config.json.
export const FACTORY_FILES = ['.factory/', '.claude/skills/', '.claude/settings.json', '.claude/settings.local.json', '.github/ISSUE_TEMPLATE/feature.yml'];
// The project's factory settings: never without effect (a project's checks may depend on them).
export const CONFIG_FILE = 'factory.config.json';
// GitHub lists at most 300 files in a comparison, without saying it cut the list.
export const COMPARE_MAX_FILES = 300;

// Files a documentation PR may carry: the glossary and the decision records, nothing else.
export const isDocFile = (f) => /^(GLOSSARY(-MAP)?\.md|docs\/adr\/[^/]+\.md)$/.test(f);

export const isFactoryFile = (path) => {
  const f = String(path || '');
  return FACTORY_FILES.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p));
};

// A comparison from the green commit to the new head, read in full (ahead, every commit read, files under the cap),
// that only touches the factory's own files. In doubt: false, and the checks run.
export function onlyFactoryFiles(compare) {
  if (!compare || compare.status !== 'ahead' || !Array.isArray(compare.commits) || !Array.isArray(compare.files)) return false;
  if (compare.commits.length !== compare.total_commits || compare.files.length >= COMPARE_MAX_FILES || !compare.files.length) return false;
  return compare.files.flatMap((f) => [f?.filename, f?.previous_filename].filter(Boolean)).every(isFactoryFile);
}

// Whether a PR's green checks still stand for its head: same commit, or a head that only adds the factory's own files
// to it, read in full. In doubt (unreadable, rewritten history), false: the checks run, except errors `keep` rethrows.
export async function stillGreen(gh, pr, log = () => {}, keep = () => false) {
  const note = readChecked(pr?.body);
  const head = pr?.head?.sha;
  if (!note?.sha || !head) return false;
  if (note.sha === head) return true;
  if (!gh.compareAll) return false;
  const compare = await gh.compareAll(note.sha, head).catch((e) => { if (keep(e)) throw e; log(`PR #${pr.number}: ${e.message || e}, checks again`); return null; });
  return onlyFactoryFiles(compare);
}

// Issue #907: written text (Markdown, and the images of the documents under docs/). The stack sheet holds how the
// project goes to production: never text, nor anything else (code, settings, the screen's words).
export const isTextFile = (path) => {
  const f = String(path || '');
  if (f === 'STACK.md') return false;
  return /\.(md|markdown)$/i.test(f) || /^docs\/.+\.(png|jpe?g|gif|webp|svg)$/i.test(f);
};

// A change of text only: a list read in full, at least one text file, every other one the factory's own (the run
// journal each build adds). In doubt (null), not text.
export const textOnly = (paths) => Array.isArray(paths) && paths.some(isTextFile) && paths.every((f) => isTextFile(f) || isFactoryFile(f));
// The line the card shows when its checks were lighter.
export const LIGHT_LINE = 'Contrôles allégés : seulement du texte a changé.';
