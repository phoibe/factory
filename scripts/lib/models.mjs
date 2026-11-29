// The models of the factory's agents (issue #544): one family per role, chosen once for every project in the
// « Réglages généraux » of the panel and saved in settings.json on the factory-runners branch. Pure, shared by the
// relay (which hands the result to each run) and the panel. See docs/adr/0012.

// The families offered, each with its version of the moment. Rewritten by the monthly update (scripts/models.mjs):
// keep the markers and one family per line.
// catalog:start
export const MODEL_FAMILIES = [
  { id: 'fable', name: 'Fable', version: '5.2' },
  { id: 'opus', name: 'Opus', version: '5.5' },
  { id: 'sonnet', name: 'Sonnet', version: '5.5' },
  { id: 'haiku', name: 'Haiku', version: '5.5' },
];
// catalog:end

// The five roles, in the order of the page. `effort` is the default effort of the role, the owner can set another one
// (issue #630); escalation goes simple → code → review; audit → review.
export const MODEL_ROLES = [
  { id: 'plan', name: 'Plans et organisation', help: 'Prépare les questions et la fiche de chaque demande, écrit les plans et organise le développement.', effort: 'high', default: 'fable' },
  { id: 'code', name: 'Écriture du code', help: 'Écrit le code, fait les petites relectures de chaque tâche et la critique du design.', effort: 'medium', default: 'opus' },
  { id: 'review', name: 'Revue', help: 'Relecture finale du code avant chaque PR, vérification de portée, revue de sécurité, synthèse d’une review générale.', effort: 'high', default: 'fable' },
  { id: 'audit', name: 'Relectures d’une review générale', help: 'Relit le code de chaque partie de l’appli et l’historique du projet pendant une review générale. La synthèse reste faite par « Revue ».', effort: 'high', default: 'opus' },
  { id: 'simple', name: 'Tâches simples', help: 'Recherches, lectures et petites écritures mécaniques, captures.', effort: 'low', default: 'sonnet' },
];

// The four levels (issues #630, #643); max, the costliest, is never offered (docs/adr/0035).
export const EFFORT_LEVELS = [{ id: 'low', name: 'Faible' }, { id: 'medium', name: 'Moyen' }, { id: 'high', name: 'Élevé' }, { id: 'xhigh', name: 'Très élevé' }];

export const familyLabel = (family) => `${family.name} (${family.version} aujourd’hui)`;

// The family of one role from the parsed settings.json (anything): the saved one when it is still offered, else the default.
export function roleModel(raw, roleId, families = MODEL_FAMILIES) {
  const role = MODEL_ROLES.find((r) => r.id === roleId);
  const saved = raw && typeof raw === 'object' && raw.models && typeof raw.models === 'object' ? raw.models[roleId] : null;
  return families.some((f) => f.id === saved) ? saved : role.default;
}

// The effort of one role from the parsed settings.json (anything): the saved one when it is one of the four levels,
// else the role default.
export function roleEffort(raw, roleId) {
  const role = MODEL_ROLES.find((r) => r.id === roleId);
  const saved = raw && typeof raw === 'object' && raw.efforts && typeof raw.efforts === 'object' ? raw.efforts[roleId] : null;
  return EFFORT_LEVELS.some((l) => l.id === saved) ? saved : role.effort;
}

// Economy mode (issue #630): global, on unless the owner saved it off.
export const economyOn = (raw) => !(raw && typeof raw === 'object' && raw.economy === false);

// { plan: { model, effort }, code, review, audit, simple }: what each run receives in its payload (`models`).
export function resolveModels(raw, families = MODEL_FAMILIES) {
  return Object.fromEntries(MODEL_ROLES.map((r) => [r.id, { model: roleModel(raw, r.id, families), effort: roleEffort(raw, r.id) }]));
}

// The three modes (issue #643, docs/adr/0033): each fills the engine and effort of the five roles. A mode is never
// saved: the panel reads it back from the lists with modeOf.
const cell = (model, effort) => ({ model, effort });
export const MODES = [
  { id: 'econome', name: 'Économe', grid: { plan: cell('opus', 'high'), code: cell('sonnet', 'high'), review: cell('opus', 'medium'), audit: cell('sonnet', 'high'), simple: cell('haiku', 'low') } },
  { id: 'compromis', name: 'Compromis', grid: { plan: cell('fable', 'medium'), code: cell('opus', 'medium'), review: cell('fable', 'medium'), audit: cell('opus', 'medium'), simple: cell('sonnet', 'low') } },
  { id: 'pousse', name: 'Poussé', grid: { plan: cell('fable', 'high'), code: cell('opus', 'high'), review: cell('fable', 'high'), audit: cell('opus', 'high'), simple: cell('sonnet', 'low') } },
];

// The id of the mode whose grid matches all five roles ({ <role>: id } each), else null (« Personnalisé »).
export function modeOf(models, efforts) {
  const mode = MODES.find((m) => MODEL_ROLES.every((r) => models?.[r.id] === m.grid[r.id].model && efforts?.[r.id] === m.grid[r.id].effort));
  return mode ? mode.id : null;
}

export const hasFable = (models) => Object.values(models || {}).includes('fable');

// « Se passer de Fable » (docs/adr/0034): every Fable role goes to Opus one effort step higher, xhigh stays xhigh
// (never max); the others are copied. New objects.
const STEP_UP = { low: 'medium', medium: 'high', high: 'xhigh', xhigh: 'xhigh' };
export function withoutFable(models, efforts) {
  const m = { ...models };
  const e = { ...efforts };
  for (const [role, model] of Object.entries(models)) {
    if (model !== 'fable') continue;
    m[role] = 'opus';
    // An effort that is not one of the four levels: one step up from the role default, 'medium' for an unknown role.
    e[role] = STEP_UP[efforts[role]] || STEP_UP[MODEL_ROLES.find((r) => r.id === role)?.effort] || 'medium';
  }
  return { models: m, efforts: e };
}

// The monthly catalog update (scripts/models.mjs). Pure: text in, text out.
const versionParts = (v) => String(v).split('.').map(Number);
// > 0 when version a is newer than b ("6" > "5.5" > "5.2" > "4.8"; no minor reads as 0).
export function compareVersions(a, b) {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

// The latest version of each family named in a text, from ids like claude-<family>-<major>[-<minor>][-YYYYMMDD].
// Legacy ids (claude-3-5-sonnet-20241022, claude-3-opus) have the digit first and are ignored, as are the products
// that share the prefix (claude-code-2, claude-instant-1...).
const NOT_FAMILIES = new Set(['code', 'instant', 'agent', 'sdk', 'api', 'app', 'desktop', 'ai', 'cli', 'docs']);
const KNOWN = new Set(MODEL_FAMILIES.map((f) => f.id));
export function parseModelIds(text) {
  const latest = new Map();
  for (const m of String(text).matchAll(/(?<![A-Za-z0-9])claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?(-\d{8})?/g)) {
    const [, id, major, minor, date] = m;
    if (NOT_FAMILIES.has(id)) continue;
    // A family we do not know yet is only believed from a minor version or a date (claude-max-5 is not a model).
    if (!KNOWN.has(id) && minor === undefined && !date) continue;
    const version = minor === undefined ? major : `${major}.${minor}`;
    if (!latest.has(id) || compareVersions(version, latest.get(id)) > 0) latest.set(id, version);
  }
  return [...latest].map(([id, version]) => ({ id, version }));
}

// The new text of this file: only the lines between the catalog markers change. A family is bumped when newer, a new
// one is appended (its name is the capitalised id); none is removed nor downgraded.
export function updateCatalog(source, found) {
  const start = source.indexOf('// catalog:start');
  const end = source.indexOf('// catalog:end');
  if (start < 0 || end < start) return source;
  const from = source.indexOf('\n', start) + 1;
  const lines = source.slice(from, end).split('\n');
  const line = /^(\s*\{ id: ')([^']+)(', name: '[^']*', version: ')([^']+)(' \},?)$/;
  const seen = new Set();
  const out = lines.map((l) => {
    const m = line.exec(l);
    if (!m) return l;
    seen.add(m[2]);
    const newer = found.find((f) => f.id === m[2] && compareVersions(f.version, m[4]) > 0);
    return newer ? `${m[1]}${m[2]}${m[3]}${newer.version}${m[5]}` : l;
  });
  const added = found.filter((f) => !seen.has(f.id)).map((f) => `  { id: '${f.id}', name: '${f.id[0].toUpperCase()}${f.id.slice(1)}', version: '${f.version}' },`);
  if (added.length) {
    const close = out.findIndex((l) => l.startsWith('];'));
    out.splice(close < 0 ? out.length : close, 0, ...added);
  }
  return source.slice(0, from) + out.join('\n') + source.slice(end);
}
