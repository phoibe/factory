// Pure config resolution, shared by Node scripts and the browser panel.
export const RUNNERS = ['claude-cloud', 'github-actions'];
// The machine of the project's factory jobs (issue #271): `default` follows the general setting of the factory.
export const PROJECT_MACHINES = ['default', 'dev-server', 'github'];
// When a validated change goes live (issue #294): at once, or when the owner presses « Mise en production », or
// outside the factory (`external`: a merge deploys nothing, the owner does it his own way, as on Pulsar Wheel).
export const PRODUCTION_MODES = ['auto', 'approval', 'external'];

// On « Sur mon accord », validated changes are merged into this branch; « Mise en production » merges it into the
// default branch, which the host publishes as usual (nothing to set up there).
export const PREPROD_BRANCH = 'preprod';
// The branch the factory merges into and the agent starts from.
export const workBranch = (mode, defaultBranch = 'main') => (mode === 'approval' ? PREPROD_BRANCH : defaultBranch);

// The mode in force. A project that never chose one follows its stack sheet (STACK.md, « Mise en production »):
// « Manuelle » means external, anything else automatic. `delivery` is what panel/stack.mjs deliveryOf() read, or null.
export function effectiveProduction(config, delivery) {
  if (PRODUCTION_MODES.includes(config?.production)) return config.production;
  return delivery?.mode === 'manual' ? 'external' : 'auto';
}

const isPosInt = (v) => Number.isInteger(v) && v >= 1;
// A workflow file name of the project (`deploy.yml`), as listed in nonTestWorkflows.
export const WORKFLOW_FILE = /^[\w.-]+\.ya?ml$/;

// A project's own checks (issue: Pulsar alignment), set from the panel: a name, the command run in the project after
// the usual checks, and a switch. Empty for every project that declares none, and then left out of the settings.
export const CHECKS_MINUTES = [5, 180];
export const MAX_EXTRA_CHECKS = 10;
export function parseExtraChecks(input, warnings = []) {
  if (input === undefined) return [];
  if (!Array.isArray(input)) { warnings.push('extraChecks invalide (une liste est attendue), ignoré'); return []; }
  const out = [];
  for (const x of input) {
    const label = typeof x?.label === 'string' ? x.label.trim() : '';
    const command = typeof x?.command === 'string' ? x.command.trim() : '';
    if (!label || label.length > 60 || !command || command.length > 500 || /[\r\n]/.test(command)) {
      warnings.push(`contrôle supplémentaire invalide (${JSON.stringify(x)?.slice(0, 80)}), ignoré`);
      continue;
    }
    if (out.length >= MAX_EXTRA_CHECKS) { warnings.push(`plus de ${MAX_EXTRA_CHECKS} contrôles supplémentaires : « ${label} » ignoré`); continue; }
    out.push({ label, command, enabled: x.enabled !== false });
  }
  return out;
}

// Files without effect on the checks (issue #779): when the target branch of a green PR moved only in these files
// since its checks, the PR is merged on its green checks. A project adds folders or files, one per line; a line
// covering the whole project (only dots, slashes, stars) is refused.
export const wholeProjectLine = (line) => {
  const t = String(line ?? '').trim();
  return t !== '' && /^[\s./*]+$/.test(t);
};
export function noEffectPath(line) {
  let p = String(line ?? '').trim();
  for (let prev = null; prev !== p;) {
    prev = p;
    p = p.replace(/^\.\//, '').replace(/^\/+/, '').replace(/\/\*\*$/, '').replace(/\/\*$/, '').replace(/\/+$/, '');
  }
  return p;
}
export function noEffectProblem(lines) {
  const bad = (lines || []).find((l) => wholeProjectLine(l));
  return bad === undefined ? null : `« ${String(bad).trim()} » couvre tout le projet : indiquez un dossier ou un fichier précis. Rien n'est enregistré tant que cette ligne reste.`;
}
// Issue #779: the hint under « Fichiers sans effet sur les contrôles ». The glossary and decisions are counted as
// without effect only while the owner's tests do not read them (the box « Mes tests lisent… »).
export function noEffectHint(checksReadDocs) {
  const known = checksReadDocs
    ? 'Déjà compris : les fichiers de la factory. Le glossaire et les décisions comptent, puisque vos tests les lisent.'
    : 'Déjà compris : les fichiers de la factory, le glossaire et les décisions.';
  return `Un dossier ou un fichier par ligne, avec son chemin tel quel (par exemple notes/ ou docs/guide.md), pas un modèle comme *.md. Si seuls ces fichiers ont changé sur la version du projet, une modification déjà verte est intégrée sans relancer ses contrôles. ${known}`;
}
export function parseNoEffectPaths(input, warnings = []) {
  if (input === undefined) return [];
  if (!Array.isArray(input)) { warnings.push('noEffectPaths invalide (une liste est attendue), ignoré'); return []; }
  const out = [];
  for (const x of input) {
    if (typeof x !== 'string') { warnings.push(`fichier sans effet invalide (${JSON.stringify(x)?.slice(0, 80)}), ignoré`); continue; }
    const line = x.trim();
    if (!line) continue;
    if (wholeProjectLine(line)) { warnings.push(`fichier sans effet « ${line} » couvre tout le projet, ignoré`); continue; }
    if (!out.includes(line)) out.push(line);
  }
  return out;
}
// The two settings, from a raw factory.config.json (the relay reads them at the tested commit).
export function noEffectSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  return { paths: parseNoEffectPaths(input.noEffectPaths, []), checksReadDocs: input.checksReadDocs === true };
}

function boolMap(defaults, raw = {}) {
  const out = {};
  for (const k of Object.keys(defaults)) out[k] = typeof raw[k] === 'boolean' ? raw[k] : defaults[k];
  return out;
}

// Merges a project's factory.config.json over the defaults. Never throws on bad input: it warns and falls back.
export function resolveConfig(raw, catalog, DEFAULTS) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const warnings = [];
  const config = {
    version: 1,
    runner: DEFAULTS.runner,
    machine: 'default',
    maxParallel: DEFAULTS.maxParallel,
    autoPick: DEFAULTS.autoPick === true,
    maxQuestions: DEFAULTS.maxQuestions,
    checksMinutes: DEFAULTS.checksMinutes ?? 30,
    reserveMachine: DEFAULTS.reserveMachine !== false,
    nonTestWorkflows: /** @type {string[]} */ ([]),
    stack: typeof input.stack === 'string' && input.stack.trim() ? input.stack : DEFAULTS.stack,
    stages: boolMap(DEFAULTS.stages, input.stages),
    review: { maxLoops: DEFAULTS.review.maxLoops },
    checks: boolMap(DEFAULTS.checks, input.checks),
    skills: {},
  };
  // Address of the live site, shown in the panel. Only https links are kept.
  if (input.siteUrl !== undefined && input.siteUrl !== '') {
    if (typeof input.siteUrl === 'string' && /^https:\/\/\S+$/.test(input.siteUrl)) config.siteUrl = input.siteUrl;
    else warnings.push(`siteUrl invalide (${JSON.stringify(input.siteUrl)}), ignoré`);
  }
  if (input.runner !== undefined) {
    if (RUNNERS.includes(input.runner)) config.runner = input.runner;
    else warnings.push(`runner "${input.runner}" inconnu, "${DEFAULTS.runner}" utilisé`);
  }
  if (input.machine !== undefined) {
    if (PROJECT_MACHINES.includes(input.machine)) config.machine = input.machine;
    else warnings.push(`machine "${input.machine}" inconnue, réglage général utilisé`);
  }
  if (input.production !== undefined) {
    if (PRODUCTION_MODES.includes(input.production)) config.production = input.production;
    else warnings.push(`production "${input.production}" inconnu, mise en production automatique`);
  }
  const extra = parseExtraChecks(input.extraChecks, warnings);
  if (extra.length) config.extraChecks = extra;
  const noEffect = parseNoEffectPaths(input.noEffectPaths, warnings);
  if (noEffect.length) config.noEffectPaths = noEffect;
  if (input.checksReadDocs !== undefined) {
    if (input.checksReadDocs === true) config.checksReadDocs = true;
    else if (typeof input.checksReadDocs !== 'boolean') warnings.push(`checksReadDocs invalide (${JSON.stringify(input.checksReadDocs)}), ignoré`);
  }
  if (input.maxParallel !== undefined) {
    if (isPosInt(input.maxParallel)) config.maxParallel = input.maxParallel;
    else warnings.push(`maxParallel invalide (${JSON.stringify(input.maxParallel)}), ${DEFAULTS.maxParallel} utilisé`);
  }
  if (input.autoPick !== undefined) {
    if (typeof input.autoPick === 'boolean') config.autoPick = input.autoPick;
    else warnings.push(`autoPick invalide (${JSON.stringify(input.autoPick)}), désactivé`);
  }
  if (input.maxQuestions !== undefined) {
    if (isPosInt(input.maxQuestions) && input.maxQuestions <= 10) config.maxQuestions = input.maxQuestions;
    else warnings.push(`maxQuestions invalide (${JSON.stringify(input.maxQuestions)}), ${DEFAULTS.maxQuestions} utilisé`);
  }
  // How long the automatic checks may run before they are stopped (a stuck test). Longer for a project whose heavy
  // checks queue on its own server (Pulsars: one heavy suite at a time).
  if (input.checksMinutes !== undefined) {
    if (isPosInt(input.checksMinutes) && input.checksMinutes >= CHECKS_MINUTES[0] && input.checksMinutes <= CHECKS_MINUTES[1]) config.checksMinutes = input.checksMinutes;
    else warnings.push(`checksMinutes invalide (${JSON.stringify(input.checksMinutes)}), ${config.checksMinutes} utilisé`);
  }
  // On the dev server, a checks pass reserves the machine for its whole length, one pass at a time (issue #740).
  if (input.reserveMachine !== undefined) {
    if (typeof input.reserveMachine === 'boolean') config.reserveMachine = input.reserveMachine;
    else warnings.push(`reserveMachine invalide (${JSON.stringify(input.reserveMachine)}), ${config.reserveMachine ? 'activé' : 'désactivé'}`);
  }
  // The project's workflows that test nothing (issue #783), never flagged for taking the dev server without its turn.
  if (input.nonTestWorkflows !== undefined) {
    if (!Array.isArray(input.nonTestWorkflows)) warnings.push('nonTestWorkflows invalide (une liste est attendue), ignoré');
    else {
      for (const f of input.nonTestWorkflows) {
        if (typeof f === 'string' && WORKFLOW_FILE.test(f)) config.nonTestWorkflows.push(f);
        else warnings.push(`nonTestWorkflows : ${JSON.stringify(f)?.slice(0, 80)} n'est pas un nom de workflow, ignoré`);
      }
    }
  }
  const loops = input.review?.maxLoops;
  if (loops !== undefined) {
    if (isPosInt(loops)) config.review.maxLoops = loops;
    else warnings.push(`review.maxLoops invalide (${JSON.stringify(loops)}), ${DEFAULTS.review.maxLoops} utilisé`);
  }
  const rawSkills = input.skills && typeof input.skills === 'object' ? input.skills : {};
  const packIds = new Set(catalog.packs.map((p) => p.id));
  for (const id of Object.keys(rawSkills)) if (!packIds.has(id)) warnings.push(`pack de skills inconnu : "${id}"`);
  for (const pack of catalog.packs) {
    const r = rawSkills[pack.id] || {};
    const known = new Set(pack.skills.map((s) => s.id));
    for (const id of Object.keys(r.skills || {})) if (!known.has(id)) warnings.push(`skill inconnu dans ${pack.id} : "${id}"`);
    const skills = {};
    for (const s of pack.skills) {
      const v = r.skills?.[s.id];
      skills[s.id] = typeof v === 'boolean' ? v : s.defaultEnabled;
    }
    config.skills[pack.id] = { enabled: typeof r.enabled === 'boolean' ? r.enabled : true, skills };
  }
  return { config, warnings };
}

export function enabledSkills(config, catalog) {
  return catalog.packs.flatMap((pack) => {
    const c = config.skills[pack.id];
    if (!c?.enabled) return [];
    return pack.skills.filter((s) => c.skills[s.id]).map((s) => ({ packId: pack.id, id: s.id, path: s.path }));
  });
}

// Reads the text of factory.config.json without ever throwing: a broken file falls back to the defaults
// (with a warning) so that one bad edit cannot stop every run of the factory.
export function parseRawConfig(text) {
  if (text == null) return { raw: {}, warning: null };
  try {
    const raw = JSON.parse(text);
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return { raw, warning: null };
  } catch { /* fall through */ }
  return { raw: {}, warning: 'factory.config.json est illisible : les réglages par défaut sont utilisés.' };
}
