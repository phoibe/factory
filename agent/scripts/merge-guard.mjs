// The merge guard (issue #731): during a factory run, a `git push` whose update with the base branch (`preprod` or
// `main`) was imitated, or lost changes of the base, is refused by the lock (gate.mjs). This module reads the git
// history and builds the refusal; it imports no other factory script (fabrication.mjs imports it).
// It compares commits only, never the working tree, and never fetches: it reads the local origin/<base> ref.

export const MERGE_GUARD_MAX = 3;
// Files the factory rebuilds itself after an update: never counted as a loss.
export const REGENERATED = ['docs/specs/README.md'];

// Quoted strings are text, not commands (`echo "git push"`, `git commit -m "then git push"`).
const QUOTED = /'[^']*'|"(?:[^"\\]|\\.)*"/g;

// Does this command (heredocs removed, continuation lines joined) run `git push`, other than to delete a branch?
export function pushes(command) {
  const segments = String(command || '').replace(QUOTED, 'Q').split(/&&|\|\||[;|&\n()`]|\$\(/);
  return segments.some((segment) => {
    const words = segment.trim().split(/\s+/).filter(Boolean);
    while (words.length && /^\w+=/.test(words[0])) words.shift(); // VAR=value git push
    if (words.shift() !== 'git') return false;
    while (words.length && words[0].startsWith('-')) {
      const opt = words.shift();
      if (opt === '-C' || opt === '-c') words.shift();
    }
    if (words.shift() !== 'push') return false;
    return !words.some((w) => w === '--delete' || w === '-d' || /^\+?:./.test(w));
  });
}

const VERB = String.raw`(?:merge[sd]?|fusion\p{L}*|sync\p{L}*|update[sd]?\s+(?:with|from)|(?:mise|met|mets|mettre)\s+à\s+jour)`;
const CONNECT = String.raw`(?:\s+|['"«»\x60]|origin\/|remote-tracking\b|branche?\b|la\b|avec\b|with\b|from\b|de\b|depuis\b)*`;
const ANNOUNCES = new RegExp(String.raw`(?<![\p{L}\w])${VERB}${CONNECT}(?:preprod|main|master)(?![\p{L}\w/-])`, 'iu');

// Does a commit subject announce an update with the base (« fusionne preprod », « Merge branch 'main' into x ») ?
export const announcesMerge = (subject) => ANNOUNCES.test(String(subject || ''));

const list = (out) => String(out || '').split('\n').map((l) => l.trim()).filter(Boolean);

// What to reproach the update about to be pushed, or null. `git(args)` returns git's stdout and throws on a git error:
// errors are left to the caller, which lets the push through.
export function mergeFindings(git, baseRef) {
  const out = (args) => String(git(args)).trim();
  const isAncestor = (a, b) => { try { git(['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } };
  const branch = out(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch === 'HEAD') return null; // detached
  out(['rev-parse', '--verify', '--quiet', baseRef]);
  if (isAncestor('HEAD', baseRef)) return null; // the base branch itself, or nothing of its own
  const not = [baseRef];
  try { out(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]); not.push(`refs/remotes/origin/${branch}`); } catch { /* never pushed */ }
  // The update just done: the commits about to be pushed, newest first (topo order: same-second commits are fine).
  const commits = list(git(['log', '--topo-order', '--format=%H%x00%P%x00%s', 'HEAD', '--not', ...not])).map((l) => {
    const [sha, parents, subject] = l.split('\0');
    return { sha, parents: parents.split(' ').filter(Boolean), subject: subject || '' };
  });
  const merges = [];
  for (const c of commits) {
    if (c.parents.length < 2) continue;
    const fromBase = c.parents.filter((p) => isAncestor(p, baseRef));
    if (fromBase.length === 1) merges.push({ ...c, before: c.parents.find((p) => p !== fromBase[0]) });
  }
  const short = (ref) => out(['rev-parse', '--short', ref]);
  const fake = commits.filter((c) => c.parents.length === 1 && announcesMerge(c.subject)
    && !merges.some((m) => isAncestor(c.sha, m.sha))).map((c) => ({ sha: short(c.sha), subject: c.subject }));
  let files = [];
  const lines = [];
  let base = short(baseRef);
  if (merges.length) {
    const { before } = merges.at(-1); // the oldest base merge
    const p = out(['merge-base', 'HEAD', baseRef]); // the base commit really contained in what is pushed
    const old = out(['merge-base', before, p]);
    base = short(p);
    if (old !== p) {
      const request = new Set([...list(git(['diff', '--name-only', '--no-renames', old, before])),
        ...list(git(['log', '--no-merges', '--name-only', '--format=', 'HEAD', '--not', baseRef, before]))]);
      files = list(git(['diff', '--name-only', '--no-renames', p, 'HEAD'])).filter((f) => !request.has(f) && !REGENERATED.includes(f));
      const bothSides = list(git(['diff', '--name-only', '--no-renames', old, p])).filter((f) => request.has(f) && !REGENERATED.includes(f));
      for (const file of bothSides) {
        const added = [...new Set(String(git(['diff', '-U0', '--no-renames', old, p, '--', file])).split('\n')
          .filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1).trim()).filter(Boolean))];
        if (!added.length) continue;
        let kept = new Set();
        try { kept = new Set(String(git(['show', `HEAD:${file}`])).split('\n').map((l) => l.trim())); } catch { /* gone in HEAD */ }
        for (const line of added) if (!kept.has(line)) lines.push({ file, line });
      }
    }
  }
  if (!fake.length && !files.length && !lines.length) return null;
  return { base, fake, files, lines };
}
