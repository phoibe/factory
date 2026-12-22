// The models of the factory's agents (issue #544): one family per role, chosen once for every project in the
// « Réglages généraux » of the panel and saved in settings.json on the factory-runners branch. Pure, shared by the
// relay (which hands the result to each run) and the panel. See docs/adr/0012.

// The families offered, each with its version of the moment. Rewritten by the daily update (scripts/models.mjs):
// keep the markers and one family per line.
// catalog:start
export const MODEL_FAMILIES = [
  { id: 'fable', name: 'Fable', version: '5.2' },
  { id: 'opus', name: 'Opus', version: '5.6' },
  { id: 'sonnet', name: 'Sonnet', version: '5.6' },
  { id: 'haiku', name: 'Haiku', version: '5.5' },
];
// catalog:end

// The two roles, in the order of the page (issue #788). `effort` is the default effort of the role, the owner can set
// another one (issue #630).
export const MODEL_ROLES = [
  { id: 'think', name: 'Réfléchir', help: 'Plans des grosses demandes et relectures.', effort: 'high', default: 'fable' },
  { id: 'execute', name: 'Exécuter', help: 'Code, captures, recherches et petites tâches.', effort: 'medium', default: 'opus' },
];

// The five roles before issue #788 whose saved value each new role takes over, in order, when it has none of its own.
export const LEGACY_ROLES = { think: ['plan', 'review'], execute: ['code', 'simple'] };

// The four levels (issues #630, #643); max, the costliest, is never offered (docs/adr/0035).
export const EFFORT_LEVELS = [{ id: 'low', name: 'Faible' }, { id: 'medium', name: 'Moyen' }, { id: 'high', name: 'Élevé' }, { id: 'xhigh', name: 'Très élevé' }];

export const familyLabel = (family) => `${family.name} (${family.version} aujourd’hui)`;

// The saved value of one role in `raw[field]` that `valid` accepts: its own, else the first legacy role's, else null.
function saved(raw, field, roleId, valid) {
  const map = raw && typeof raw === 'object' && raw[field] && typeof raw[field] === 'object' ? raw[field] : null;
  if (!map) return null;
  return [roleId, ...(LEGACY_ROLES[roleId] || [])].map((id) => map[id]).find(valid) ?? null;
}

// The family of one role from the parsed settings.json (anything): the saved one when it is still offered, else the default.
export function roleModel(raw, roleId, families = MODEL_FAMILIES) {
  const role = MODEL_ROLES.find((r) => r.id === roleId);
  return saved(raw, 'models', roleId, (v) => families.some((f) => f.id === v)) ?? role.default;
}

// The effort of one role from the parsed settings.json (anything): the saved one when it is one of the four levels,
// else the role default.
export function roleEffort(raw, roleId) {
  const role = MODEL_ROLES.find((r) => r.id === roleId);
  return saved(raw, 'efforts', roleId, (v) => EFFORT_LEVELS.some((l) => l.id === v)) ?? role.effort;
}

// { think: { model, effort }, execute: { model, effort } }: what each run receives in its payload (`models`).
export function resolveModels(raw, families = MODEL_FAMILIES) {
  return Object.fromEntries(MODEL_ROLES.map((r) => [r.id, { model: roleModel(raw, r.id, families), effort: roleEffort(raw, r.id) }]));
}

// The `models` of a run's payload: the two roles, plus the five names before issue #788 for the projects whose agent
// instructions are not synced yet (plan, review and audit read « Réfléchir », code and simple « Exécuter »).
export function payloadModels(raw, families = MODEL_FAMILIES) {
  const { think, execute } = resolveModels(raw, families);
  return { think, execute, plan: think, review: think, audit: think, code: execute, simple: execute };
}

// The daily catalog update (scripts/models.mjs). Pure: text in, text out.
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
// A family the documentation marks « (Verification required) » is offered only to verified organisations (issue #900):
// the factory's agents cannot run it, so it is never read.
export function parseModelIds(text) {
  const latest = new Map();
  const restricted = new Set([...String(text).matchAll(/Claude ([A-Z][a-z]+) [\d.]+ \(Verification required\)/g)].map((m) => m[1].toLowerCase()));
  for (const m of String(text).matchAll(/(?<![A-Za-z0-9])claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?(-\d{8})?/g)) {
    const [, id, major, minor, date] = m;
    if (NOT_FAMILIES.has(id) || restricted.has(id)) continue;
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
