#!/usr/bin/env node
// What the lock (gate.mjs) asks of a run: the steps its journal does not show yet, the changelog entry and the
// published captures (issue #788: the lock is the only step guard). From the command line it prints the same list:
// node .factory/scripts/journal-check.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { changelogDone, changelogExpected, expectations, missingSkills, parseJournal, redThenGreen, smallChange, uiChanged } from './fabrication.mjs';

const HOW = {
  'writing-plans': 'charge le skill `writing-plans` (outil Skill) et écris le plan',
  'test-driven-development': "charge le skill `test-driven-development` et fais échouer un test avec la commande de test du projet avant de coder",
  'systematic-debugging': 'charge le skill `systematic-debugging` pour trouver la cause',
  'requesting-code-review': 'charge le skill `requesting-code-review` et fais relire le diff par un sous-agent neuf (rôle `think`)',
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

// What this branch still lacks, as lines « étape : comment la faire ». `stage` is the current run's stage: a build,
// bugfix, foundation, audit or ui-polish run must show every step; any other run is not checked. `current` is the
// journal text of the current run, for its TDD proof. `handing`: what the run is doing, opening its PR ('pr') or
// handing it to the checks ('checks'); the captures are asked for only then, once the PR exists.
const CHANGELOG_STAGES = ['build', 'bugfix'];
const CAPTURE_STAGES = ['build', 'bugfix', 'audit', 'ui-polish'];
const lastRunEntry = (text) => String(text || '').split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter((e) => e?.kind === 'run').at(-1);
export function problems(files, readFile, stages, { stage = null, current = null, handing = null } = {}) {
  if (stage && !GATED.includes(stage)) return [];
  const runs = parseJournal(files.filter((f) => JOURNAL.test(f)).map(readFile).filter(Boolean));
  const ui = uiChanged(files);
  const small = smallChange(files);
  const missing = missingSkills(runs, { stages, ui, small });
  const out = missing.map((m) => `${m.label} : ${HOW[m.skill] || `charge le skill \`${m.skill}\``}`);
  const run = current ? parseJournal([current]).at(-1) : null;
  if (run && GATED.includes(stage) && expectations(stage, stages, ui, { small }).some((e) => e.tdd && !missing.some((m) => m.skill === e.skill)) && !redThenGreen(run)) {
    out.push('preuve TDD : lance un test qui échoue avec la commande de test du projet, puis fais-le passer');
  }
  if (CHANGELOG_STAGES.includes(stage) && changelogExpected(readFile) && !changelogDone(files)) {
    // Entries are gathered in changelog.d only where the CHANGELOG has a « Non publié » / « Unreleased » section (and the
    // project releases on approval, which the lock does not know): elsewhere the entry goes into the CHANGELOG itself.
    const log = typeof readFile('docs/CHANGELOG.md') === 'string' ? 'docs/CHANGELOG.md' : 'CHANGELOG.md';
    const n = lastRunEntry(current)?.issue ?? '<n>';
    const where = /^## \[(Non publié|Unreleased)\]/m.test(readFile(log))
      ? `\`${log.replace('CHANGELOG.md', 'changelog.d')}/${n}.md\` (mise en production « sur mon accord »), sinon dans \`${log}\` lui-même`
      : `\`${log}\``;
    out.push(`entrée du journal des changements : écris l'entrée de la demande dans ${where} (« Entrée du CHANGELOG » dans AGENT.md)`);
  }
  if (handing === 'checks' && CAPTURE_STAGES.includes(stage) && stages.screenshots !== false && ui
    && !runs.some((r) => r.shots.some((e) => e.step === 'publish'))) {
    out.push('captures : prends et publie les captures des écrans modifiés (`.factory/stages/screenshots.md`, jusqu\'à `node .factory/scripts/shots.mjs publish`), puis réessaie');
  }
  return out;
}

// The journal whose latest « run » entry is the most recent, with that entry and its text, or null.
export function latestRun(files, readFile) {
  let best = null;
  for (const file of files.filter((x) => JOURNAL.test(x))) {
    const text = readFile(file);
    const run = lastRunEntry(text);
    if (run && (!best || Date.parse(run.t) > Date.parse(best.run.t))) best = { file, run, text };
  }
  return best;
}

// The run being checked from the command line: the journal whose latest « run » entry is the most recent. Its stage
// is the one the lock applies, so both always agree on what is missing.
export function runOptions(files, readFile) {
  const best = latestRun(files, readFile);
  return best ? { stage: best.run.stage, current: best.text } : {};
}

export function report(files, readFile, stages, opts) {
  const list = problems(files, readFile, stages, opts);
  if (!list.length) return 'Journal : rien ne manque ✅';
  return ['Journal : ces étapes ne sont pas encore faites, fais-les maintenant puis relance ce contrôle :', ...list.map((l) => `- ${l}`)].join('\n');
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
    const files = branchFiles(git);
    if (!files.some((f) => JOURNAL.test(f))) console.log('Journal : aucun journal pour ce run. Lance ce contrôle depuis le dossier du projet, puis committe .factory/journal/.');
    else console.log(report(files, read, stages, runOptions(files, read)));
  } catch (e) {
    console.log(`Journal : contrôle impossible (${e.message}).`);
  }
}
