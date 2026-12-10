#!/usr/bin/env node
// Run by the agent before it opens or updates a PR: lists the steps its journal does not show yet, so it can
// do them now instead of the owner seeing an alert. Usage: node .factory/scripts/journal-check.mjs
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATCH_UP, LANE_EXITS, expectations, planned, laneCheck, laneOf, missingSkills, parseJournal, redThenGreen, smallChange, uiChanged, upstreamCheck } from './fabrication.mjs';
import { TEXT_PROOF, bugProof, latestRun, subagentRecord, upstreamEntry } from './upstream.mjs';
import { defaultGh, repoFromRemote, writerCheck, writersOnly } from './specs.mjs';
import { importTranscript } from './transcript.mjs';

const HOW = {
  'writing-plans': 'charge le skill `writing-plans` (outil Skill) et écris le plan',
  'test-driven-development': "charge le skill `test-driven-development` et fais échouer un test avec la commande de test du projet avant de coder",
  'systematic-debugging': 'charge le skill `systematic-debugging` pour trouver la cause',
  'requesting-code-review': 'charge le skill `requesting-code-review` et fais relire le diff par un sous-agent neuf (rôle `review`)',
  impeccable: 'suis `.factory/stages/design-pass.md` (skill `impeccable`, commande `critique`, sur chaque écran modifié) ; si la demande est une petite retouche (« Petite retouche ou critique design » dans ce fichier), déclare-la à la place : `node .factory/scripts/design-scope.mjs retouche`',
};

// The branch's starting point: of origin/preprod (approval mode), origin/HEAD (the default branch) and origin/main,
// the merge base of those that exist with the fewest commits up to HEAD, and the ref it comes from.
function closestBase(git) {
  let best = null;
  for (const ref of ['origin/preprod', 'origin/HEAD', 'origin/main']) {
    try {
      const base = git(['merge-base', 'HEAD', ref]).trim();
      if (!base) continue;
      let count = 0;
      try { count = Number.parseInt(git(['rev-list', '--count', `${base}..HEAD`]), 10) || 0; } catch { /* keep 0 */ }
      if (!best || count < best.count) best = { ref, base, count };
    } catch { /* this remote branch does not exist */ }
  }
  if (!best) throw new Error('no base branch found (origin/preprod, origin/HEAD, origin/main)');
  return best;
}
const mergeBase = (git) => closestBase(git).base;

// The base branch's ref (`origin/preprod`, `origin/HEAD` or `origin/main`): the merge guard's base (issue #731).
export const baseRef = (git) => closestBase(git).ref;

// Files of this branch compared to its base branch, committed or not.
export function branchFiles(git) {
  const base = mergeBase(git);
  const lines = (out) => out.split('\n').map((l) => l.trim()).filter(Boolean);
  return [...new Set([...lines(git(['diff', '--name-only', base])), ...lines(git(['ls-files', '--others', '--exclude-standard']))])];
}

const JOURNAL = /^\.factory\/journal\/[^/]+\.jsonl$/;
export const GATED = ['build', 'bugfix', 'foundation', 'audit', 'ui-polish'];

// What this branch still lacks, as lines « étape : comment la faire ». `stage` is the current run's stage:
// a build, bugfix or foundation run must show every step; a catch-up run only the ones it is there for;
// any other run is not checked (null). `current` is the journal text of the current run, for its TDD proof.
export function problems(files, readFile, stages, { stage = null, current = null } = {}) {
  const runs = parseJournal(files.filter((f) => JOURNAL.test(f)).map(readFile).filter(Boolean));
  const ui = uiChanged(files);
  const small = smallChange(files);
  let missing = missingSkills(runs, { stages, ui, small });
  if (stage === 'skills-fix') missing = missing.filter((m) => CATCH_UP.includes(m.skill));
  else if (stage && !GATED.includes(stage)) return [];
  const out = missing.map((m) => `${m.label} : ${HOW[m.skill] || `charge le skill \`${m.skill}\``}`);
  const run = current ? parseJournal([current]).at(-1) : null;
  if (run && GATED.includes(stage) && expectations(stage, stages, ui, { small }).some((e) => e.tdd && !missing.some((m) => m.skill === e.skill)) && !redThenGreen(run)) {
    out.push('preuve TDD : lance un test qui échoue avec la commande de test du projet, puis fais-le passer');
  }
  if (stage !== 'skills-fix') out.push(...upstreamCheck(runs).missing.map((m) => m.how), ...laneCheck(runs, { small }).map((m) => m.how));
  return out;
}

// The run being checked from the command line: the journal whose latest « run » entry is the most recent. Its stage
// is the one the lock applies, so both always agree on what is missing.
export function runOptions(files, readFile) {
  const best = latestRun(files, readFile);
  return best ? { stage: best.run.stage, current: best.text } : {};
}

// A feature build ships its validated spec as a document (docs/specs/<n>-….md, see stages/build.md). A reminder,
// not a lock: a request without a spec comment must still be able to open its PR.
const latestRunEntry = (current) => String(current || '').split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter((e) => e?.kind === 'run').at(-1);

export function specReminder(files, { stage = null, current = null } = {}, readFile = () => '') {
  if (stage !== 'build') return null;
  const run = latestRunEntry(current);
  const own = run?.issue ? new RegExp(`^docs/specs/${run.issue}(-[^/]*)?\\.md$`) : /^docs\/specs\/\d+[^/]*\.md$/;
  if (files.some((f) => own.test(f) && readFile(f) !== null)) return null; // a deleted spec does not count
  return `spec rangée : lance \`node .factory/scripts/specs.mjs save ${run?.issue ?? '<n>'}\` pour ranger la spec validée dans le projet`;
}

// Issue #708: a build or bugfix ships the request's end note (docs/notes/<n>.md, « Note de fin de demande » in
// AGENT.md), read later by the repeated-error hunt. A reminder, not a lock, like specReminder.
export function noteReminder(files, { stage = null, current = null } = {}, readFile = () => '') {
  if (stage !== 'build' && stage !== 'bugfix') return null;
  const n = latestRunEntry(current)?.issue;
  const own = n ? new RegExp(`^docs/notes/${n}\\.md$`) : /^docs\/notes\/\d+\.md$/;
  if (files.some((f) => own.test(f) && readFile(f) !== null)) return null; // a deleted note does not count
  return `note de fin de demande : écris \`docs/notes/${n ?? '<n>'}.md\` (« Note de fin de demande » dans AGENT.md)`;
}

// Issue #550: for a build or a foundation, what the request's comments show about who did its questions and sheet,
// as the entry to append to the journal of the branch's latest build or foundation run ({ file, entry }), or null when
// there is nothing new to write. A later run that resumes the work (fix-checks, update-branch…) does not hide it.
// `comments(repo, issue)` reads the request (it may throw: « unread »); without `repo` the request cannot be read
// either. Only a run journaled with its models counts, as in upstreamCheck. « unread » never replaces a measured
// entry, and an entry equal to the newest one of those runs is not written again.
const MEASURED = ['proved', 'unproved', 'old'];
const DOC_STAGES = ['build', 'foundation'];
export function upstreamUpdate(files, readFile, { repo = null, comments, since = null, textSince = null } = {}) {
  let best = null;
  const texts = [];
  for (const file of files.filter((f) => JOURNAL.test(f))) {
    const text = readFile(file);
    if (!text) continue;
    texts.push(text);
    // Appended at the end of its journal, the entry belongs to the journal's last run: only that one can take it.
    const run = parseJournal([text]).at(-1);
    if (!run || !run.models || !DOC_STAGES.includes(run.stage) || run.issue == null) continue;
    if (!best || String(run.t) > String(best.run.t)) best = { file, run };
  }
  if (!best) return null;
  let list = null;
  if (repo) { try { list = comments(repo, best.run.issue); } catch { /* GitHub unreachable: « unread » */ } }
  const entry = upstreamEntry(best.run, list, { since, textSince, owner: repo ? repo.split('/')[0] : null });
  const current = parseJournal(texts)
    .filter((r) => r.models && DOC_STAGES.includes(r.stage) && Number(r.issue) === Number(best.run.issue) && r.upstream)
    .map((r) => r.upstream).sort((a, b) => String(a.t).localeCompare(String(b.t))).at(-1);
  if (!entry || (entry.status === 'unread' && MEASURED.includes(current?.status))) return null;
  const same = current && JSON.stringify([entry.doc, entry.status, entry.by]) === JSON.stringify([current.doc, current.status, current.by]);
  return same ? null : { file: best.file, entry };
}

// Issue #559: for a bugfix, the proof that a thinking sub-agent analysed the bug, read from its own record
// (`record(session, agent)`; the session is the journal's file name), as the entry to append to the journal of the
// branch's latest run ({ file, entry }), or null. It only ever adds a « proved » entry: a later run, on a session
// without the record, never removes one. A proved entry is only replaced by one naming another maker (the review
// sub-agent that took over after an unusable analysis).
export function bugUpdate(files, readFile, { record } = {}) {
  const best = latestRun(files, readFile);
  if (!best) return null;
  const run = parseJournal([best.text]).at(-1);
  if (!run || run.stage !== 'bugfix' || !run.models) return null;
  const session = basename(best.file, '.jsonl');
  const entry = bugProof(run, (a) => record(session, a));
  const current = run.upstream?.doc === 'bug' && run.upstream.status === 'proved' ? run.upstream : null;
  if (!entry || (current && JSON.stringify(current.by) === JSON.stringify(entry.by))) return null;
  return { file: best.file, entry };
}

// Issue #550: since when the proof is asked for: the date of the latest commit that brought the upstream instruction
// into .factory/AGENT.md (after a rollback of the factory and a new delivery, the new delivery). Null when unknown or
// when the instruction is not there now: every spec then counts as « old ». In a shallow clone the parent of a commit
// may be cut off: that commit then counts as the delivery, a later date, which only lets more specs count as « old ».
// Issue #559: with { file, needle }, the delivery of another string into another file (the text proof, TEXT_PROOF).
const INSTRUCTION = 'upstream.mjs';
export function upstreamSince(git, { file = '.factory/AGENT.md', needle = INSTRUCTION } = {}) {
  const has = (rev) => { try { return git(['show', `${rev}:${file}`]).includes(needle); } catch { return false; } };
  try {
    if (!has('HEAD')) return null;
    const log = git(['log', '--format=%H %cI', `-S${needle}`, '--', file]).trim().split('\n').filter(Boolean);
    for (const line of log) {
      const [sha, date] = line.split(' ');
      if (has(sha) && !has(`${sha}^`)) return date || null;
    }
  } catch { /* no history */ }
  return null;
}

// Issue #680: `lane fast` declares the fast lane of a small request or a simple bug, `lane exit <reason>` leaves it.
// `args` are the command's arguments; anything but `lane …` is not for this function (null). Returns the entry to append
// to the latest run's journal ({ file, entry, done }), or a message alone ({ done } or { error }) when nothing is written.
const LANE_USAGE = 'Usage : journal-check.mjs lane fast | lane exit <files|cause|sensitive|short-check>';
export function laneUpdate(files, readFile, args = []) {
  if (args[0] !== 'lane') return null;
  const [, what, reason] = args;
  if (what !== 'fast' && what !== 'exit') return { error: LANE_USAGE };
  const best = latestRun(files, readFile);
  if (!best) return { error: 'Voie rapide : aucun journal pour ce run, rien de noté.' };
  const runs = parseJournal(files.filter((f) => JOURNAL.test(f)).map(readFile).filter(Boolean));
  const lane = laneOf(runs);
  if (what === 'fast') {
    if (!['build', 'bugfix'].includes(best.run.stage)) return { error: 'Voie rapide : seulement pour une construction ou une correction de bug.' };
    if (!lane && planned(runs)) return { error: 'Voie rapide : cette demande a un plan, elle ne prend pas la voie rapide.' };
    if (lane?.exit) return { error: 'Voie rapide : déjà quittée, elle ne se reprend pas.' };
    if (lane) return { done: 'Journal : voie rapide déjà notée.' };
    return { file: best.file, entry: { kind: 'lane', lane: 'fast' }, done: 'Journal : voie rapide notée : committe `.factory/journal/`.' };
  }
  if (!Object.hasOwn(LANE_EXITS, reason ?? '')) return { error: `Voie rapide : raison inconnue. Raisons : ${Object.keys(LANE_EXITS).join(', ')}.` };
  if (!lane || lane.exit) return { error: "Voie rapide : cette demande n'y est pas, rien de noté." };
  return { file: best.file, entry: { kind: 'lane', lane: 'exit', reason }, done: `Journal : sortie de la voie rapide notée (${LANE_EXITS[reason]}) : committe \`.factory/journal/\`.` };
}

export function report(files, readFile, stages, opts) {
  const list = problems(files, readFile, stages, opts);
  const spec = specReminder(files, opts, readFile);
  if (spec) list.push(spec);
  const note = noteReminder(files, opts, readFile);
  if (note) list.push(note);
  if (!list.length) return 'Journal : rien ne manque ✅';
  return ['Journal : ces étapes ne sont pas encore faites, fais-les maintenant puis relance ce contrôle :', ...list.map((l) => `- ${l}`)].join('\n');
}

// The request's comments as the upstream proof reads them: a read-only member of an organisation's project comes back
// as an outsider (issue #738), so his marker is not the factory's.
export function trustedComments(repo, n, gh = defaultGh) {
  return writersOnly(gh(`repos/${repo}/issues/${n}/comments`), String(repo).split('/')[0], writerCheck(gh, repo));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Run from the project's folder (node .factory/scripts/journal-check.mjs), which is the right clone even
  // when the routine serves several projects.
  const root = process.cwd();
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  try {
    const cfg = join(root, '.factory/config.resolved.json');
    const stages = existsSync(cfg) ? JSON.parse(readFileSync(cfg, 'utf8')).stages || {} : {};
    const read = (f) => { try { return readFileSync(join(root, f), 'utf8'); } catch { return null; } };
    // Hooks are not loaded when the routine serves several projects: rebuild the journal from the transcript.
    const remote = (() => { try { return git(['remote', 'get-url', 'origin']).trim(); } catch { return ''; } })();
    const repo = (() => { try { return repoFromRemote(remote); } catch { return null; } })();
    if (repo) {
      const file = importTranscript(root, repo);
      if (file) console.log(`Journal reconstitué depuis la session : ${file.slice(root.length + 1)} (à committer avec le reste).`);
    }
    let files = branchFiles(git);
    // Issue #680: `lane fast` / `lane exit <reason>` notes the fast lane, then the usual check runs as always.
    const lane = laneUpdate(files, read, process.argv.slice(2));
    if (lane?.file) appendFileSync(join(root, lane.file), JSON.stringify({ t: new Date().toISOString(), ...lane.entry }) + '\n');
    if (lane) console.log(lane.done || lane.error);
    if (lane?.file) files = branchFiles(git);
    // A root commit has no parent: git's « invalid object name » there is expected, not for the owner's log.
    const quiet = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const since = upstreamSince(quiet);
    const textSince = upstreamSince(quiet, { file: '.factory/scripts/upstream.mjs', needle: TEXT_PROOF });
    const up = upstreamUpdate(files, read, { repo, since, textSince, comments: (r, n) => trustedComments(r, n) });
    const bug = bugUpdate(files, read, { record: (s, a) => subagentRecord(s, a.id) });
    for (const u of [up, bug].filter(Boolean)) {
      appendFileSync(join(root, u.file), JSON.stringify({ t: new Date().toISOString(), ...u.entry }) + '\n');
      console.log('Journal : preuve relevée : committe `.factory/journal/`.');
    }
    if (up || bug) files = branchFiles(git);
    if (!files.some((f) => JOURNAL.test(f))) console.log('Journal : aucun journal pour ce run. Lance ce contrôle depuis le dossier du projet, puis committe .factory/journal/.');
    else console.log(report(files, read, stages, runOptions(files, read)));
  } catch (e) {
    console.log(`Journal : contrôle impossible (${e.message}).`);
  }
}
