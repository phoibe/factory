// Which machine runs a project's factory jobs: the owner's dev server (self-hosted runners) or GitHub's machines.
// Pure helpers shared by the 15-minute check (scripts/runners.mjs) and the panel. See docs/adr/0001.
export const MACHINES = ['dev-server', 'github'];
export const DEFAULT_LABELS = ['self-hosted'];
// The variable each workflow's `runs-on` reads in the project (relay.yml, sync.yml). Absent = GitHub's machines.
export const RUNS_ON_VAR = 'FACTORY_RUNS_ON';
// The key runners (ADR 0048): a second account of the dev server, registered with the label KEY_LABEL only, that runs
// the jobs holding a key (relay.yml, sync.yml) and never the project's code. Those jobs read KEYS_VAR, set by the
// 15-minute check only while a key runner is online: absent = GitHub's machines, never a code runner.
export const KEY_LABEL = 'factory-cles';
export const KEYS_VAR = 'FACTORY_RUNS_ON_KEYS';
// The old light runners ran under the code account: no job goes to them any more. Kept only to clean them up.
export const LEGACY_LIGHT_LABEL = 'factory-leger';
export const LEGACY_LIGHT_VAR = 'FACTORY_RUNS_ON_LIGHT';
// Where the factory keeps the general setting and the last check (a branch of the factory, never main).
export const STATUS_BRANCH = 'factory-runners';
export const EXPIRY_WARN_MS = 7 * 24 * 3600_000;
export const EXPIRY_ALERT = "La clé d'accès des runners expire le";

const lower = (s) => String(s).toLowerCase();

// The general setting (settings.json on the status branch). Anything unreadable falls back to the defaults.
export function readSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const labels = Array.isArray(r.labels) && r.labels.length && r.labels.every((l) => typeof l === 'string' && l.trim()) ? r.labels : DEFAULT_LABELS;
  return { machine: MACHINES.includes(r.machine) ? r.machine : 'dev-server', labels, night: readNight(r.night) };
}

// « Nuit des suites de branche » (issue #740): hours of Paris, `from` to `to` (over midnight when from > to). By night
// a branch suite takes the machine in its turn of arrival; by day the PRs' checks go first. Same for all projects.
export const DEFAULT_NIGHT = Object.freeze({ from: 22, to: 7 });
const isHour = (h) => Number.isInteger(h) && h >= 0 && h <= 23;
export function readNight(raw) {
  if (raw && typeof raw === 'object' && isHour(raw.from) && isHour(raw.to) && raw.from !== raw.to) return { from: raw.from, to: raw.to };
  return { ...DEFAULT_NIGHT };
}

// Runners connected to GitHub that carry every wanted label. A busy runner is online: its jobs wait their turn.
const carries = (r, want) => want.every((w) => (r.labels || []).some((l) => lower(l.name ?? l) === w));
export function onlineRunners(runners, labels) {
  const want = labels.map(lower);
  return (runners || []).filter((r) => r.status === 'online' && carries(r, want)).length;
}

// Runners installed for the project, online or not.
export function registeredRunners(runners, labels) {
  const want = labels.map(lower);
  return (runners || []).filter((r) => carries(r, want)).length;
}

// `project`: the project's own setting (`default` follows `general`). `key`: ok, missing or refused.
export function decideMachine({ isPrivate, project, general, key, online }) {
  if (!isPrivate) return { machine: 'github', reason: 'public' };
  const wanted = MACHINES.includes(project) ? project : general;
  if (wanted !== 'dev-server') return { machine: 'github', reason: 'setting' };
  if (key !== 'ok') return { machine: 'github', reason: 'no-key' };
  return online > 0 ? { machine: 'dev-server', reason: 'online' } : { machine: 'github', reason: 'offline' };
}

// Where the key jobs of a project run. `onServer`: on its key runners (they are online). `toSecure`: the project uses
// the server for its code but has no key runner yet (installed before ADR 0048): its key jobs stay on GitHub's
// machines until the owner runs the install command again.
export function decideKeys({ isPrivate, project, general, key, codeRegistered, keysRegistered, keysOnline }) {
  const wanted = MACHINES.includes(project) ? project : general;
  if (!isPrivate || wanted !== 'dev-server' || key !== 'ok') return { onServer: false, toSecure: false };
  return { onServer: keysOnline > 0, toSecure: keysRegistered === 0 && codeRegistered > 0 };
}

export const runsOnValue = (labels) => JSON.stringify(labels);

// Jobs of a run still waiting for (or held by) a self-hosted runner: cancelled and re-run on GitHub after a switch.
// `labels`: those the project's jobs asked for (its FACTORY_RUNS_ON); a job asking for all of them, or for any
// self-hosted runner, is one of the server's. A job asking for a key runner (or an old light runner) is not: the
// code runners going down never cancels a run that only waits on a key runner.
const UNFINISHED = ['queued', 'in_progress', 'waiting', 'pending'];
export function stuckJobs(jobs, labels = DEFAULT_LABELS) {
  const want = labels.map(lower);
  return (jobs || []).filter((j) => {
    if (!UNFINISHED.includes(j.status)) return false;
    const has = (j.labels || []).map(lower);
    if (has.includes(KEY_LABEL) || has.includes(LEGACY_LIGHT_LABEL)) return false;
    return has.includes('self-hosted') || want.every((w) => has.includes(w));
  });
}

// Jobs of a run still waiting for (or held by) a runner carrying `label`: cancelled and re-run when its variable goes.
export function labelStuckJobs(jobs, label) {
  return (jobs || []).filter((j) => UNFINISHED.includes(j.status) && (j.labels || []).map(lower).includes(lower(label)));
}

// The one-time phone alert for the projects whose key jobs wait for the key runners. Never names a project.
export function secureAlert(prev, next) {
  if (prev?.secureNotified) return null;
  if (!Object.values(next?.projects || {}).some((p) => p.toSecure)) return null;
  return "Des projets privés sont à sécuriser : leurs tâches qui utilisent vos clés tournent sur les machines GitHub en attendant. Relancez la commande d'installation sur le serveur de dev : elle est dans le panneau, « Paramètres », « Avancé », « Machine des tâches ».";
}

// The phone alerts between two checks: a project losing or getting back its server, a key lost or about to expire.
export function alertsFor(prev, next, now = Date.now()) {
  const out = [];
  if (prev && prev.key === 'ok' && next.key !== 'ok') {
    out.push("La clé d'accès des runners ne marche plus : vos projets privés ne basculent plus tout seuls sur les machines GitHub si le serveur s'éteint. Créez-en une nouvelle (voir le guide du serveur de dev).");
  }
  if (next.key === 'ok' && next.keyExpires && !(prev?.expiryAlerted && prev.keyExpires === next.keyExpires) && Date.parse(next.keyExpires) - now < EXPIRY_WARN_MS) {
    out.push(`${EXPIRY_ALERT} ${new Date(next.keyExpires).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })} : renouvelez-la avant, sinon vos projets privés repasseront sur les machines GitHub.`);
  }
  if (!prev) return out;
  for (const [k, p] of Object.entries(next.projects || {})) {
    const before = prev.projects?.[k]?.reason;
    if (before === 'online' && p.reason === 'offline') out.push(`Serveur de dev hors ligne pour ${p.name} : ses tâches passent sur les machines GitHub en secours.`);
    if (before === 'offline' && p.reason === 'online') out.push(`Serveur de dev de nouveau en ligne pour ${p.name} : ses tâches y retournent.`);
  }
  return out;
}

// A project's key in the status file (on a public branch): a hash, shared with the panel.
export { repoKey } from '../../panel/machine.mjs';
