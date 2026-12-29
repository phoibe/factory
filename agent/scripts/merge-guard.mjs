// The merge guard (issue #731): during a factory run, a `git push` whose update with the base branch (`preprod` or
// `main`) was imitated, or lost changes of the base, is refused by the lock (gate.mjs). This module reads the git
// history and builds the refusal; it imports no other factory script (fabrication.mjs imports it).
// It compares commits only, never the working tree, and never fetches: it reads the local origin/<base> ref.

import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export const MERGE_GUARD_MAX = 3;
// Files the factory rebuilds itself after an update: never counted as a loss.
export const REGENERATED = ['docs/specs/README.md'];
// The run's own journal: the hook writes it during the merge too, so the merge commit carries it.
const ignored = (f) => REGENERATED.includes(f) || f.startsWith('.factory/journal/');

// Pushes the guard does not judge: a deletion, a rehearsal, tags only.
const NOT_JUDGED = new Set(['--delete', '-d', '--dry-run', '-n', '--tags']);

// Is `dir` a directory outside `here` (neither it nor below it)? Only a literal path can be: anything with `$`, `~`,
// a backquote or `-` (cd -) is unsure, so not outside, and the push is judged.
function outside(dir, here) {
  if (!here || !dir || /[$~`]/.test(dir) || dir === '-') return false;
  const rel = relative(resolve(here), resolve(here, dir));
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

// One chain of commands (no parentheses left): does it run a judged `git push` from `root` or `here`? The last `cd`/`pushd` of
// the chain before the push sets its directory; `git -C <dir>` moves it again.
function chainPushes(chain, here, quoted, root) {
  const unquote = (w) => w.replace(/\0(\d+)\0/g, (_, i) => quoted[Number(i)]);
  let dir = here;
  return chain.split(/&&|\|\||[;|&\n]/).some((segment) => {
    const words = segment.trim().split(/\s+/).filter(Boolean);
    while (words.length && /^\w+=/.test(words[0])) words.shift(); // VAR=value git push
    if (words[0] === 'cd' || words[0] === 'pushd') {
      const to = unquote(words[1] || '~');
      dir = here && dir !== '$' && !/[$~`]/.test(to) && to !== '-' ? resolve(dir, to) : '$'; // '$': unsure
      return false;
    }
    if (words[0] === 'popd') { dir = '$'; return false; }
    if (!words.includes('git')) return false;
    words.splice(0, words.indexOf('git') + 1); // behind « timeout 120 », « do », « if », « ! »… too (review #990)
    let at = dir;
    while (words.length && words[0].startsWith('-')) {
      const opt = words.shift();
      if (opt === '-C') { const to = unquote(words.shift() || ''); at = /[$~`]/.test(to) || at === '$' ? '$' : resolve(at || '.', to); }
      else if (opt === '-c') words.shift();
    }
    if (words.shift() !== 'push' || (outside(at, root) && outside(at, here))) return false;
    return !words.some((w) => NOT_JUDGED.has(w) || /^\+?:./.test(w));
  });
}

// Does this command (heredocs removed, continuation lines joined) run `git push` of the run's branch? `here` is the
// directory the command starts in, `root` the run's project root (default `here`). Quoted strings are text, not
// commands (`echo "git push"`). When unsure, yes. Judged: a push from `root` or below it, even when `here` is a
// subdirectory and the command climbs back (`cd .. && git push`), or from `here` or below it. Not judged: a deletion,
// a rehearsal, tags, or a push from a literal directory outside both (`git -C <dir>`, the last `cd <dir>` before it in
// the same chain; a parenthesised group is its own chain).
export function pushes(command, here, root) {
  root ||= here;
  const quoted = [];
  let text = String(command || '').replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g, (_, a, b) => `\0${quoted.push(a ?? b) - 1}\0`)
    .replace(/`[^`]*`/g, '$B');
  const chains = [];
  for (let group; (group = /\(([^()]*)\)/.exec(text));) {
    chains.push(group[1]);
    text = text.slice(0, group.index) + ' S ' + text.slice(group.index + group[0].length);
  }
  chains.push(text);
  return chains.some((chain) => chainPushes(chain, here, quoted, root));
}

const VERB = String.raw`(?:merge[sd]?|fusion\p{L}*|sync\p{L}*|update[sd]?\s+(?:with|from)|(?:mise|met|mets|mettre)\s+à\s+jour)`;
const CONNECT = String.raw`(?:\s+|['"«»\x60]|origin\/|remote-tracking\b|branche?\b|la\b|avec\b|with\b|from\b|de\b|depuis\b)*`;
// After the base name: the end, a quote or other punctuation, or « into / dans … »; never a file name (`main.css`) or
// a plain word (`main menu`).
const AFTER = String.raw`(?=['"«»\x60]|\.?\s*$|[^\p{L}\w\s./-]|\s+(?:into|in|onto|to|of|dans|sur|vers|de)\b|\s+[^\p{L}\w\s])`;
const ANNOUNCES = new RegExp(String.raw`(?<![\p{L}\w])${VERB}${CONNECT}(?:preprod|main|master)${AFTER}`, 'iu');

// Does a commit subject announce an update with the base (« fusionne preprod », « Merge branch 'main' into x ») ?
export const announcesMerge = (subject) => ANNOUNCES.test(String(subject || ''));

// A base line is kept when the merged file still carries it: the same text, a line holding all its words (an import list
// the branch extended), or a line close to it whose only missing words are numbers or still in the file (a cache-bust
// `?v=88` bumped to `?v=89`). A name gone from the whole file is a loss. Comparing costs at most COMPARE_BUDGET cells
// per file, and a line longer than LONG (a built bundle) is not compared: beyond, the line counts as carried (the guard
// never blocks on a doubt it could not settle).
const SIMILAR = 0.8;
const COMPARE_BUDGET = 20_000_000;
const LONG = 4000;
const tokens = (line) => line.split(/[^\p{L}\p{N}_]+/u).filter(Boolean);
function carrier(mergedLines) {
  const exact = new Set(mergedLines);
  const sets = mergedLines.map((l) => new Set(tokens(l)));
  const inFile = new Set(sets.flatMap((s) => [...s]));
  let budget = COMPARE_BUDGET;
  // Edit distance, given up past `max` (null): only distances ≤ max matter. Out of budget: 0, carried.
  const distance = (a, b, max) => {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      if (budget <= 0) return 0;
      const cur = [i];
      let best = i;
      for (let k = 1; k <= b.length; k++) {
        cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
        if (cur[k] < best) best = cur[k];
      }
      budget -= b.length;
      if (best > max) return null;
      prev = cur;
    }
    return prev[b.length] <= max ? prev[b.length] : null;
  };
  return (line) => {
    if (exact.has(line) || line.length > LONG) return true;
    const words = [...new Set(tokens(line))];
    if (!words.length) return true; // punctuation only: nothing to lose
    for (let i = 0; i < mergedLines.length; i++) {
      if (words.every((w) => sets[i].has(w))) return true;
      const other = mergedLines[i];
      const max = Math.floor((1 - SIMILAR) * Math.max(line.length, other.length));
      if (Math.abs(line.length - other.length) > max || other.length > LONG) continue;
      if (!words.every((w) => sets[i].has(w) || /^\d+$/.test(w) || inFile.has(w))) continue;
      if (budget <= 0) return true;
      if (distance(line, other, max) !== null) return true;
    }
    return false;
  };
}

const list = (out) => String(out || '').split('\n').map((l) => l.trim()).filter(Boolean);

// What to reproach the update about to be pushed, or null. `git(args)` returns git's stdout and throws on a git error:
// errors are left to the caller, which lets the push through.
// `ref` in the result is baseRef, for the refusal's advice.
export function mergeFindings(git, baseRef) {
  const out = (args) => String(git(args)).trim();
  const isAncestor = (a, b) => { try { git(['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } };
  const branch = out(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch === 'HEAD') return null; // detached
  out(['rev-parse', '--verify', '--quiet', baseRef]);
  // The base branch itself (origin/HEAD names it through its symbolic ref): not an update.
  if ([baseRef, out(['rev-parse', '--abbrev-ref', baseRef])].includes(`origin/${branch}`)) return null;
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
  // The base already in the branch: a subject that announces a merge is only words.
  const fake = isAncestor(baseRef, 'HEAD') ? [] : commits.filter((c) => c.parents.length === 1 && announcesMerge(c.subject)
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
      files = list(git(['diff', '--name-only', '--no-renames', p, 'HEAD'])).filter((f) => !request.has(f) && !ignored(f));
      const bothSides = list(git(['diff', '--name-only', '--no-renames', old, p])).filter((f) => request.has(f) && !ignored(f));
      // The request's renames, old name → new name: the base lines of the old name are looked for in the new one.
      const renamed = new Map(list(git(['diff', '--name-status', '-M', '--diff-filter=R', old, before]))
        .map((l) => l.split('\t')).map(([, from, to]) => [from, to]));
      const has = (rev, f) => { try { git(['cat-file', '-e', `${rev}:${f}`]); return true; } catch { return false; } };
      for (const file of bothSides) {
        const added = [...new Set(String(git(['diff', '-U0', '--no-renames', old, p, '--', file])).split('\n')
          .filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1).trim()).filter(Boolean))];
        if (!added.length) continue;
        // Gone before the merge while it existed before the request: the request renamed it (its lines are looked for under the new name) or deleted it
        // (the request's own scope, nothing lost).
        // A file absent on both sides before the base changed it was created by the base: still checked.
        const target = has(before, file) || !has(old, file) ? file : renamed.get(file);
        if (!target) continue;
        let merged = [];
        try { merged = String(git(['show', `HEAD:${target}`])).split('\n').map((l) => l.trim()).filter(Boolean); } catch { /* gone in HEAD */ }
        const carried = carrier(merged);
        for (const line of added) if (!carried(line)) lines.push({ file: target, line });
      }
    }
  }
  if (!fake.length && !files.length && !lines.length) return null;
  return { base, ref: baseRef, fake, files, lines };
}

// The identity of a set of lost lines: the same set is refused only once per run.
export function lostKey(lines) {
  const text = lines.map((l) => `${l.file}\t${l.line}`).sort().join('\n');
  return createHash('sha1').update(text).digest('hex').slice(0, 12);
}

const SHOWN_LINES = 20;
const SHOWN_FILES = 20;

// The refusal, in French, addressed to the agent.
export function guardRefusal(findings, refusalNumber) {
  const { base, ref = 'origin/<branche commune>', fake = [], files = [], lines = [] } = findings;
  const parts = ['Verrou de la factory : la mise à jour de ta branche avec la version commune ne peut pas être poussée telle quelle.'];
  if (fake.length) {
    parts.push('', 'Ces commits annoncent une mise à jour mais n\'en sont pas une (un seul parent : la version commune n\'y est pas vraiment) :',
      ...fake.map((c) => `- ${c.sha} « ${c.subject} »`),
      `Refais la mise à jour pour de vrai : \`git fetch origin ${ref.replace(/^origin\//, '')} && git merge ${ref}\` `
      + '(un commit de fusion à deux parents ; pas de squash, pas de copie à la main).');
  }
  if (files.length) {
    parts.push('', 'Ces fichiers, que la demande ne touchait pas, ne sont plus identiques à la version commune :',
      ...files.slice(0, SHOWN_FILES).map((f) => `- ${f}`), ...(files.length > SHOWN_FILES ? [`- … et ${files.length - SHOWN_FILES} autres`] : []),
      `Remets-les comme dans la version commune : \`git checkout ${base} -- <fichier>\`, puis committe. `
      + 'Si le changement appartient vraiment à la demande (par exemple du code de la demande que la version commune a déplacé '
      + 'dans ce fichier), fais-le dans un commit séparé après la fusion, pas dans le commit de fusion.');
  }
  if (lines.length) {
    parts.push('', 'Ces lignes apportées par la version commune ont disparu de fichiers modifiés des deux côtés :',
      ...lines.slice(0, SHOWN_LINES).map((l) => `- ${l.file} : ${l.line}`), ...(lines.length > SHOWN_LINES ? [`- … et ${lines.length - SHOWN_LINES} autres`] : []),
      'Remets-les. Si la demande exige vraiment de les retirer, dis-le dans le résumé de la PR et pousse de nouveau : '
      + 'les mêmes lignes ne sont pas refusées deux fois.');
  }
  parts.push('', `Refus ${refusalNumber}/${MERGE_GUARD_MAX}.`
    + (refusalNumber >= MERGE_GUARD_MAX ? ' Le prochain envoi passera, et le résumé « Fabrication » de la PR le signalera.' : ''),
  'Ce refus est noté dans le journal : committe `.factory/journal/` avant de pousser de nouveau.');
  return parts.join('\n');
}

export const entries = (text) => String(text || '').split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

// The guard's answer for a push: null to let it through, or the journal entry's fields and the refusal.
// `getFindings` is called only when the guard can still refuse in this run.
export function guardDecision(sessionText, getFindings) {
  const all = entries(sessionText);
  const lastRun = all.findLastIndex((e) => e.kind === 'run');
  const previous = all.slice(lastRun + 1).filter((e) => e.kind === 'merge-guard');
  if (previous.length >= MERGE_GUARD_MAX) return null;
  const findings = getFindings();
  if (!findings) return null;
  const { fake = [], files = [], lines = [] } = findings;
  const lost = lines.length ? lostKey(lines) : null;
  if (!fake.length && !files.length && (!lost || previous.some((e) => e.lost === lost))) return null;
  const checks = [...(fake.length ? ['fake'] : []), ...(files.length ? ['files'] : []), ...(lines.length ? ['lines'] : [])];
  const named = [...new Set([...files, ...lines.map((l) => l.file)])].slice(0, SHOWN_FILES);
  return { guard: { checks, files: named, ...(lost ? { lost } : {}) }, reason: guardRefusal(findings, previous.length + 1) };
}
