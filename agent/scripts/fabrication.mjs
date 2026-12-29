// Turns the agent's journal (.factory/journal/*.jsonl, written by a Claude Code hook) into the
// « Fabrication » section of a PR: which skills each run really loaded, the TDD proof, and alerts.
import { MERGE_GUARD_MAX } from './merge-guard.mjs';

export const FABRICATION_MARKER = '<!-- factory-fabrication -->';

const UI_FILE = /\.(tsx|jsx|vue|svelte|astro|html|css|scss)$/;
const TEST_FILE = /(\.|\/)(test|spec)\.|(^|\/)(tests?|__tests__|e2e)\//;

// A change that only bumps a cache-busting « ?v=N » (to ship new code) changes nothing on screen.
export function cacheBustOnly(patch) {
  if (!patch) return false;
  const lines = String(patch).split('\n').filter((l) => /^[-+]/.test(l) && !/^(---|\+\+\+) /.test(l));
  const strip = (l) => l.slice(1).replace(/([?&]v=)\d+/g, '$1');
  const removed = lines.filter((l) => l[0] === '-').map(strip).sort();
  const added = lines.filter((l) => l[0] === '+').map(strip).sort();
  return removed.length > 0 && removed.length === added.length && removed.every((l, i) => l === added[i]);
}

// Files are names, or GitHub's PR file objects ({ filename, patch }) so that a cache bump is not counted.
export const uiChanged = (files) => files.some((f) => {
  const name = typeof f === 'string' ? f : f.filename;
  return UI_FILE.test(name) && !TEST_FILE.test(name) && !(typeof f === 'object' && cacheBustOnly(f.patch));
});

// A small change (a few source files) is built without a written plan: the plan only pays off on bigger work.
// Tests, docs, lock files and the factory's own files do not count.
const NOT_SOURCE = /(^|\/)(\.factory|\.impeccable|docs|\.github)\/|\.md$|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/;
export const SMALL_FILES = 3;
const sourceFiles = (files) => files.map((f) => (typeof f === 'string' ? f : f.filename)).filter((f) => !NOT_SOURCE.test(f) && !TEST_FILE.test(f));
export const smallChange = (files) => sourceFiles(files).length <= SMALL_FILES;
export const codeChanged = (files) => sourceFiles(files).length > 0;

// Issue #679: the agent declares whether the request is a « petite retouche » (no design critique) or needs the
// « critique » (node .factory/scripts/design-scope.mjs). The latest declaration of the whole PR wins.
const DESIGN_SCOPES = ['retouche', 'critique'];
export function designScope(runs) {
  const latest = runs.map((r) => r.design).filter(Boolean).sort((a, b) => String(a.t).localeCompare(String(b.t))).at(-1);
  return latest ? latest.scope : null;
}

export function parseJournal(files) {
  const runs = [];
  for (const text of files) {
    let run = null;
    for (const line of String(text).split('\n')) {
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      if (e.kind === 'run' || !run) {
        const isRun = e.kind === 'run';
        run = { stage: isRun ? e.stage : null, t: e.t, issue: isRun ? e.issue ?? null : null, design: null, skills: [], tests: [], agents: [], shots: [], guards: [] };
        runs.push(run);
      }
      if (e.kind === 'skill') run.skills.push(e.name);
      if (e.kind === 'test') run.tests.push(e);
      if (e.kind === 'agent') run.agents.push(e);
      if (e.kind === 'design' && DESIGN_SCOPES.includes(e.scope)) run.design = { scope: e.scope, t: e.t };
      if (e.kind === 'shots') run.shots.push(e);
      if (e.kind === 'merge-guard') run.guards.push(e);
    }
  }
  return runs.sort((a, b) => String(a.t).localeCompare(String(b.t)));
}

export const used = (run, skill) => run.skills.some((s) => s === skill || s.endsWith(`:${skill}`));
// TDD proof: a red test run, then a green one later in the same run.
export const redThenGreen = (run) => {
  const red = run.tests.findIndex((t) => !t.ok);
  return red >= 0 && run.tests.slice(red + 1).some((t) => t.ok);
};

// What each stage must show, given the stages the owner turned on.
export function expectations(stage, stages, ui, { small = false, retouche = false } = {}) {
  const on = (k) => stages[k] !== false;
  const out = [];
  if (stage === 'build') {
    if (on('plan') && !small) out.push({ skill: 'writing-plans', label: 'plan' });
    if (on('tdd')) out.push({ skill: 'test-driven-development', label: 'TDD', tdd: true });
  }
  if (stage === 'bugfix') out.push({ skill: 'systematic-debugging', label: 'recherche de la cause', tdd: true });
  // The general review is asked for explicitly: both passes are expected whatever the stage toggles.
  if (stage === 'audit') return [{ skill: 'impeccable', label: 'passe design' }, { skill: 'requesting-code-review', label: 'revue de code' }];
  // « Amélioration UI » (issue #462): the design rounds are the whole run.
  if (stage === 'ui-polish') return [{ skill: 'impeccable', label: 'passe design' }];
  if (['build', 'bugfix', 'foundation'].includes(stage)) {
    if (on('review')) out.push({ skill: 'requesting-code-review', label: 'revue de code' });
    if (on('designPass') && ui && !retouche) out.push({ skill: 'impeccable', label: 'passe design' });
  }
  return out;
}

// What the whole PR is missing: a skill counts when any run of the PR used it (a later run may fill the gap).
export function missingSkills(runs, { stages = {}, ui = false, small = false } = {}) {
  const out = [];
  const retouche = designScope(runs) === 'retouche';
  for (const run of runs) {
    for (const exp of expectations(run.stage, stages, ui, { small, retouche })) {
      if (!runs.some((r) => used(r, exp.skill)) && !out.some((o) => o.skill === exp.skill)) out.push({ ...exp, stage: run.stage });
    }
  }
  return out;
}

// Sub-agents: which model each one ran on (the table « Modèles par rôle » of AGENT.md; any family of the catalog is valid).
// The display names of MODEL_FAMILIES (scripts/lib/models.mjs), smallest first. Copied, not imported: the sync ships
// this script alone into each project's .factory/scripts/, without scripts/lib. test/fabrication.test.mjs keeps both equal.
export const FAMILIES = ['Haiku', 'Sonnet', 'Opus', 'Fable'];
export function modelFamily(model) {
  if (!model) return null;
  return FAMILIES.find((f) => String(model).toLowerCase().includes(f.toLowerCase())) || String(model);
}

// A text of the journal in the robot's message: one line, no note, mention nor code mark (#813, #820).
const plain = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/[<>`@]/g, '').slice(0, 80);

// Without a model, an agent type may still carry its own; « session » is what the factory's agents get.
const SESSION = 'le modèle de la session';
const MAX_LABELS = 3;
export function agentsLine(runs) {
  if (!runs.length) return '**Sous-agents** : non mesuré';
  const groups = new Map();
  for (const a of runs.flatMap((r) => r.agents || [])) {
    const key = plain(modelFamily(a.model)) || SESSION;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(plain(a.label));
  }
  if (!groups.size) return '**Sous-agents** : aucun';
  const rank = (k) => (k === SESSION ? 99 : FAMILIES.includes(k) ? FAMILIES.indexOf(k) : 50);
  const parts = [...groups].sort(([a], [b]) => rank(a) - rank(b)).map(([k, labels]) => {
    const named = labels.filter(Boolean);
    const shown = named.slice(0, MAX_LABELS).join(', ') + (named.length > MAX_LABELS ? ', …' : '');
    return `${labels.length} sur ${k}${shown ? ` (${shown})` : ''}`;
  });
  return `**Sous-agents** : ${parts.join(', ')}`;
}

// Issue #381: the route a build followed, read from the journal (never from the size the agent declared): a written plan
// is the route of a grosse demande, no plan on a small change the one of a petite demande. A bigger change without a
// plan claims nothing more (the plan alert says it).
export function routeLine(runs, { small = false } = {}) {
  if (!runs.some((r) => r.stage === 'build')) return null;
  if (runs.some((r) => used(r, 'writing-plans'))) return '**Parcours** : grosse demande, avec un plan écrit';
  if (small) return '**Parcours** : petite demande, sans plan';
  return '**Parcours** : sans plan écrit';
}

// Issue #788: the request's entry in the project's changelog. Expected only where the project keeps a CHANGELOG
// (`readFile(path)` reads a file of the project, null when it does not exist); written in the CHANGELOG itself or as an
// entry file of a changelog.d folder beside it.
const CHANGELOGS = ['CHANGELOG.md', 'docs/CHANGELOG.md'];
const CHANGELOG_ENTRY = /^(docs\/)?changelog\.d\/[^/]+\.md$/;
export const changelogExpected = (readFile) => CHANGELOGS.some((f) => typeof readFile(f) === 'string');
export const changelogDone = (files) => files.map((f) => (typeof f === 'string' ? f : f.filename))
  .some((f) => CHANGELOGS.includes(f) || CHANGELOG_ENTRY.test(f));

const STAGE_NAMES = {
  build: 'Construction', bugfix: 'Correction du bug', foundation: 'Fondations', 'fix-checks': 'Correction des contrôles',
  'visual-fix': 'Retouche visuelle', 'acceptance-fix': 'Correction après recette', 'update-branch': 'Mise à jour de la branche',
  audit: 'Review générale', 'ui-polish': 'Amélioration UI', stack: 'Fiche stack technique',
  hunt: 'Chasse aux erreurs répétées',
};

// Issue #731: the merge guard's refusals (one journal entry each). Its files, de-duplicated, at most 10 shown.
const guardFiles = (guards) => {
  const files = [...new Set(guards.flatMap((g) => (Array.isArray(g.files) ? g.files : [])).map(plain))];
  return files.length > 10 ? `${files.slice(0, 10).join(', ')}, … et ${files.length - 10} autres` : files.join(', ');
};
const filesNote = (guards) => { const f = guardFiles(guards); return f ? ` (fichiers : ${f})` : ''; };
export function guardLine(runs) {
  const guards = runs.flatMap((r) => r.guards || []);
  if (!guards.length) return null;
  return `**Mise à jour avec la version commune** : ${guards.length} refus du contrôle avant l'envoi${filesNote(guards)}`;
}

// `changelog` / `captures`: true when done, false when missing (an alert), null when unknown (nothing said).
export function summarize(runs, { stages = {}, ui = false, small = false, changelog = null, captures = null } = {}) {
  const alerts = [];
  const lines = [];
  for (const run of runs) {
    const name = STAGE_NAMES[run.stage] || plain(run.stage) || 'Run';
    const skills = [...new Set(run.skills)].map((s) => `\`${plain(s)}\``).join(', ') || 'aucun';
    const reds = run.tests.filter((t) => !t.ok).length;
    const greens = run.tests.length - reds;
    lines.push(`**${name}** (${plain(run.t).slice(0, 16).replace('T', ' ')}) : skills ${skills} ; tests lancés ${run.tests.length} (${reds} rouges, ${greens} verts)`);
    for (const exp of expectations(run.stage, stages, ui)) {
      if (exp.tdd && used(run, exp.skill) && !redThenGreen(run)) alerts.push(`${name} : pas de preuve TDD (aucun test rouge suivi d'un test vert).`);
    }
  }
  const missing = missingSkills(runs, { stages, ui, small });
  for (const m of missing) alerts.push(`${STAGE_NAMES[m.stage] || plain(m.stage)} : le skill \`${m.skill}\` (${m.label}) n'a pas été utilisé.`);
  if (changelog === false) alerts.push("Journal des changements : la demande n'y a pas d'entrée, alors que le projet en tient un.");
  if (captures === false) alerts.push("Captures : l'écran a changé, mais aucune capture avant/après n'a été montrée.");
  for (const run of runs) {
    if ((run.guards || []).length < MERGE_GUARD_MAX) continue;
    alerts.push(`${STAGE_NAMES[run.stage] || plain(run.stage) || 'Run'} : le contrôle de la mise à jour avec la version commune a refusé l'envoi `
      + `${run.guards.length} fois, puis l'a laissé passer${filesNote(run.guards)}. Des changements de la version commune ont pu être perdus : à relire.`);
  }
  // No journal proves nothing either way: a discreet note, never an alert (no red card for it).
  const note = runs.some((r) => ['build', 'bugfix', 'foundation', 'audit', 'ui-polish', 'hunt'].includes(r.stage))
    ? null : "_Pas de journal de construction dans cette PR : les skills utilisés n'ont pas pu être vérifiés._";
  const tdd = runs.filter((r) => expectations(r.stage, stages, ui).some((e) => e.tdd));
  const proof = tdd.length && tdd.every(redThenGreen) ? 'oui ✅ (un test a d\'abord échoué, puis est passé)' : tdd.length ? 'non ⚠️' : '—';
  const route = routeLine(runs, { small });
  const guard = guardLine(runs);
  const done = [
    ...(changelog === true ? ['**Journal des changements** : entrée écrite ✅'] : []),
    ...(captures === true ? ['**Captures** : montrées ✅'] : []),
  ];
  const body = [
    FABRICATION_MARKER,
    '## Fabrication',
    '',
    "Ce qui suit est noté automatiquement par l'outil pendant le travail de l'agent (ce n'est pas l'agent qui le déclare).",
    '',
    ...lines.map((l) => `- ${l}`),
    '',
    ...(route ? [route, ''] : []),
    ...(guard ? [guard, ''] : []),
    `**Preuve TDD** : ${proof}`,
    '',
    agentsLine(runs),
    '',
    ...done.flatMap((l) => [l, '']),
    alerts.length ? `### ⚠️ Alertes\n\n${alerts.map((a) => `- ${a}`).join('\n')}` : '**Alertes** : aucune ✅',
    ...(note ? ['', note] : []),
  ].join('\n');
  return { body, alerts, missing: missing.map((m) => m.skill) };
}
