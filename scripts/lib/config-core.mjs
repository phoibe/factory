// Pure config resolution, shared by Node scripts and the browser panel.
export const RUNNERS = ['claude-cloud', 'github-actions'];
// The machine of the project's factory jobs (issue #271): `default` follows the general setting of the factory.
export const PROJECT_MACHINES = ['default', 'dev-server', 'github'];
// When a validated change goes live (issue #294, simplified by #790): at once, or when the owner presses « Mise en
// production » (a version number, a green full suite on that exact commit, a tag on main). Everything lands on main.
export const PRODUCTION_MODES = ['auto', 'approval'];

// The mode in force. A sensitive project (money, orders, personal data, secrets) is always on approval. The former
// « Externe » mode, and a project that never chose one but whose stack sheet says « Manuelle », are on approval too.
export function effectiveProduction(config, delivery) {
  if (config?.sensitive === true) return 'approval';
  if (config?.production === 'external') return 'approval';
  if (PRODUCTION_MODES.includes(config?.production)) return config.production;
  return delivery?.mode === 'manual' ? 'approval' : 'auto';
}

// The project's three commands (issue #790): « Contrôles rapides » on every PR (in place of typecheck, lint, test and
// build), « Suite complète » before a release or on demand, and « Déployer la version X », which gets the number;
// « Tester le déploiement » (issue #906), its dry run just before it, publishing nothing.
export const COMMANDS = ['quick', 'full', 'deploy', 'deployCheck'];
export function parseCommands(input, warnings = []) {
  if (input === undefined) return {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) { warnings.push('commands invalide (un objet est attendu), ignoré'); return {}; }
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (!COMMANDS.includes(k)) { warnings.push(`commande inconnue « ${String(k).slice(0, 40)} », ignorée`); continue; }
    const command = typeof v === 'string' ? v.trim() : null;
    if (command === '') continue;
    if (!command || command.length > 500 || /[\r\n]/.test(command)) { warnings.push(`commande ${k} invalide, ignorée`); continue; }
    out[k] = command;
  }
  return out;
}

// Where a project that deploys itself goes live (issue #962), read by the install command (scripts/dev-server.sh and
// scripts/factory.sh, same address pattern): the account that receives the releases, never root; the project's own
// preparation; the key files it used before, under the code account, that the owner is offered to remove.
export const DEPLOY_ADDRESS = '^[a-z_][a-z0-9_-]{0,31}@[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$';
// What the key of the deployment may reach there through its guard (issue #976): one production repository to push and
// read, one file that says the version online. The same pattern in the schema and in both scripts.
export const PROD_PATH = '^(/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$';
export function parseDeployServer(input, warnings = []) {
  if (input === undefined) return null;
  const address = typeof input?.address === 'string' ? input.address.trim() : '';
  if (!new RegExp(DEPLOY_ADDRESS).test(address) || address.startsWith('root@')) { warnings.push('deployServer invalide (address « compte@serveur » attendue, jamais root), ignoré'); return null; }
  const out = { address };
  for (const field of ['repository', 'versionFile']) {
    const path = input[field];
    if (path === undefined) continue;
    if (typeof path === 'string' && path.length <= 200 && new RegExp(PROD_PATH).test(path) && path !== out.repository) out[field] = path;
    else warnings.push(`deployServer.${field} invalide (chemin complet attendu), ignoré`);
  }
  const prepare = typeof input.prepare === 'string' ? input.prepare.trim() : '';
  if (prepare.length > 500 || /[\r\n]/.test(prepare)) warnings.push('deployServer.prepare invalide, ignorée');
  else if (prepare) out.prepare = prepare;
  const listed = Array.isArray(input.oldKeys) ? input.oldKeys : [];
  const oldKeys = listed.filter((p) => typeof p === 'string' && /^[A-Za-z0-9._][A-Za-z0-9._/-]{0,199}$/.test(p) && !p.split('/').includes('..')).slice(0, 10);
  if (oldKeys.length < listed.length) warnings.push('deployServer.oldKeys : chemins invalides ignorés');
  if (oldKeys.length) out.oldKeys = oldKeys;
  return out;
}

const isPosInt = (v) => Number.isInteger(v) && v >= 1;

// A project's own checks (issue: alignment of the followed projects), set from the panel: a name, the command run in the project after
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
  config.sensitive = input.sensitive === true;
  if (input.production !== undefined) {
    if (input.production === 'external') config.production = 'approval';
    else if (PRODUCTION_MODES.includes(input.production)) config.production = input.production;
    else warnings.push(`production "${input.production}" inconnu, mise en production automatique`);
  }
  const extra = parseExtraChecks(input.extraChecks, warnings);
  if (extra.length) config.extraChecks = extra;
  const commands = parseCommands(input.commands, warnings);
  if (Object.keys(commands).length) config.commands = commands;
  const deployServer = parseDeployServer(input.deployServer, warnings);
  if (deployServer) config.deployServer = deployServer;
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
  // checks queue on its own server (heavy projects: one heavy suite at a time).
  if (input.checksMinutes !== undefined) {
    if (isPosInt(input.checksMinutes) && input.checksMinutes >= CHECKS_MINUTES[0] && input.checksMinutes <= CHECKS_MINUTES[1]) config.checksMinutes = input.checksMinutes;
    else warnings.push(`checksMinutes invalide (${JSON.stringify(input.checksMinutes)}), ${config.checksMinutes} utilisé`);
  }
  // On the dev server, a checks pass reserves the machine for its whole length, one pass at a time (issue #740).
  if (input.reserveMachine !== undefined) {
    if (typeof input.reserveMachine === 'boolean') config.reserveMachine = input.reserveMachine;
    else warnings.push(`reserveMachine invalide (${JSON.stringify(input.reserveMachine)}), ${config.reserveMachine ? 'activé' : 'désactivé'}`);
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
