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
// The deploy runners (issue #868): one account of the dev server per private project that has a « Déployer » command,
// registered with the label DEPLOY_LABEL only, that holds the project's deploy credentials and runs only its deploy job.
// That job reads DEPLOY_VAR, set from the project's setting alone (never from whether the runner is online): a deploy
// waits for its runner, never runs elsewhere, and is never cancelled by the check.
export const DEPLOY_LABEL = 'factory-mise-en-ligne';
export const DEPLOY_VAR = 'FACTORY_RUNS_ON_DEPLOY';
// Where the factory keeps the general setting and the last check (a branch of the factory, never main).
export const STATUS_BRANCH = 'factory-runners';
export const EXPIRY_WARN_MS = 7 * 24 * 3600_000;

const lower = (s) => String(s).toLowerCase();

// The general setting (settings.json on the status branch). Anything unreadable falls back to the defaults.
export function readSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const labels = Array.isArray(r.labels) && r.labels.length && r.labels.every((l) => typeof l === 'string' && l.trim()) ? r.labels : DEFAULT_LABELS;
  return { machine: MACHINES.includes(r.machine) ? r.machine : 'dev-server', labels };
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

// The dev server's runners of a project (code runners carrying `labels`, and key runners), online or not: those a
// project that is no longer private must lose (issue #866), since anyone can propose a change to a public project.
export function serverRunners(runners, labels) {
  const code = labels.map(lower);
  return (runners || []).filter((r) => carries(r, code) || carries(r, [KEY_LABEL]));
}

// The free space of the dev server (#745, docs/adr/0076): the server writes `{"free":<0-100>,"at":<epoch s>}` in
// this Actions variable of the factory every 5 minutes; the check reads it as an env value (runners.yml).
export const DISK_VAR = 'FACTORY_DEV_DISK';
export const DISK_FRESH_MS = 30 * 60_000; // an older reading is unknown
const DISK_AHEAD_MS = 5 * 60_000; // a server clock a little ahead is tolerated, not more
export const DISK_LOW = 15; // the owner is warned under this free percentage
export const DISK_FULL = 5; // under this, new jobs go to GitHub's machines…
export const DISK_BACK = 10; // …until the free space is back above this

// The free percentage of a fresh reading, else null (unknown): never a guess from a broken or stale value.
export function readDisk(raw, now) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let v;
  try { v = JSON.parse(raw); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  const { free, at } = v;
  if (!Number.isInteger(free) || free < 0 || free > 100) return null;
  if (typeof at !== 'number' || !Number.isFinite(at)) return null;
  if (now - at * 1000 > DISK_FRESH_MS || at * 1000 - now > DISK_AHEAD_MS) return null;
  return free;
}

// When that figure was measured (issue #1003), in ms: null exactly when the figure is unknown.
export const readDiskAt = (raw, now) => (readDisk(raw, now) === null ? null : JSON.parse(raw).at * 1000);

// Which is low in a reading (issue #931): `tmp` when the server said its /tmp, on a disk of its own, is the fuller;
// anything else (an older reading without `where`, a broken one) is the disk of the runners.
export function readDiskWhere(raw) {
  try { return JSON.parse(raw)?.where === 'tmp' ? 'tmp' : 'disk'; } catch { return 'disk'; }
}

// The last cleanup of the dev server (#749), which the same reading carries as `"cleanup":{"at":<epoch s>,"freed":
// <bytes>}`: `{ at: <ms>, freed }`, else null. Its age does not matter (a cleanup runs once a night at most), only a
// date ahead of the clock is refused; numbers only, so nothing else of the server reaches the public status.
export function readCleanup(raw, now) {
  if (typeof raw !== 'string') return null;
  let v;
  try { v = JSON.parse(raw); } catch { return null; }
  const c = v && typeof v === 'object' ? v.cleanup : null;
  if (!c || typeof c !== 'object') return null;
  const { at, freed } = c;
  if (!Number.isInteger(at) || at * 1000 - now > DISK_AHEAD_MS) return null;
  if (!Number.isInteger(freed) || freed < 0) return null;
  return { at: at * 1000, freed };
}

// status.json.disk after a reading. Unknown keeps the last decision, so nothing switches on a lost reading.
// `where`: which is low (readDiskWhere); an unknown reading keeps the last one.
export function diskStep(prev, free, where = 'disk') {
  const low = Boolean(prev?.low);
  const full = Boolean(prev?.full);
  if (free === null || free === undefined) return { free: null, low, full, where: prev?.where === 'tmp' ? 'tmp' : 'disk' };
  return { free, low: free < DISK_LOW, full: free < DISK_FULL || (full && free <= DISK_BACK), where: where === 'tmp' ? 'tmp' : 'disk' };
}

// `project`: the project's own setting (`default` follows `general`). `key`: ok, missing or refused.
// `full`: the dev server is almost full (diskStep): its runners stay online but take no new job.
export function decideMachine({ isPrivate, project, general, key, online, full = false }) {
  if (!isPrivate) return { machine: 'github', reason: 'public' };
  const wanted = MACHINES.includes(project) ? project : general;
  if (wanted !== 'dev-server') return { machine: 'github', reason: 'setting' };
  if (key !== 'ok') return { machine: 'github', reason: 'no-key' };
  if (!(online > 0)) return { machine: 'github', reason: 'offline' };
  return full ? { machine: 'github', reason: 'full' } : { machine: 'dev-server', reason: 'online' };
}

// Where the key jobs of a project run. `onServer`: on its key runners (they are online). `toSecure`: the project uses
// the server for its code but has no key runner yet (installed before ADR 0048): its key jobs stay on GitHub's
// machines until the owner runs the install command again.
export function decideKeys({ isPrivate, project, general, key, codeRegistered, keysRegistered, keysOnline }) {
  const wanted = MACHINES.includes(project) ? project : general;
  if (!isPrivate || wanted !== 'dev-server' || key !== 'ok') return { onServer: false, toSecure: false };
  return { onServer: keysOnline > 0, toSecure: keysRegistered === 0 && codeRegistered > 0 };
}

// The project's deploy job waits for its deploy runner: a private project that wants the dev server.
export function decideDeploy({ isPrivate, project, general }) {
  const wanted = MACHINES.includes(project) ? project : general;
  return Boolean(isPrivate) && wanted === 'dev-server';
}

export const runsOnValue = (labels) => JSON.stringify(labels);

// Jobs of a run still waiting for (or held by) a self-hosted runner: cancelled and re-run on GitHub after a switch.
// `labels`: those the project's jobs asked for (its FACTORY_RUNS_ON); a job asking for all of them, or for any
// self-hosted runner, is one of the server's. A job asking for a key runner is not: the code runners going down never
// cancels a run that only waits on a key runner.
const UNFINISHED = ['queued', 'in_progress', 'waiting', 'pending'];
export function stuckJobs(jobs, labels = DEFAULT_LABELS) {
  const want = labels.map(lower);
  return (jobs || []).filter((j) => {
    if (!UNFINISHED.includes(j.status)) return false;
    const has = (j.labels || []).map(lower);
    if (has.includes(KEY_LABEL) || has.includes(DEPLOY_LABEL)) return false;
    return has.includes('self-hosted') || want.every((w) => has.includes(w));
  });
}

// Jobs of a run still waiting for (or held by) a runner carrying `label`: cancelled and re-run when its variable goes.
export function labelStuckJobs(jobs, label) {
  return (jobs || []).filter((j) => UNFINISHED.includes(j.status) && (j.labels || []).map(lower).includes(lower(label)));
}

export const plural = (n, one = 'projet', many = 'projets') => (n > 1 ? `${n} ${many}` : `${n} ${one}`);
// How many projects could not get their own card, said in the factory's (which never names them).
export const unsaidText = (n) => (n ? ` Je n'ai pas pu l'écrire dans ${plural(n)} : la clé d'accès des runners n'y a sans doute pas la permission « Issues ».` : '');
const TITLE = 'Serveur de dev : ';
const SECURE = "Relancez la commande d'installation sur le serveur de dev : elle est dans le panneau, « Paramètres », « Avancé », « Machine des tâches ».";

// What is wrong now, for problemCards: null once settled, left out when it cannot be judged (without a working key, all but
// the key and the space). The factory is public: never a project's name. `gone`: how many projects gone public just lost
// their runners (issue #866); `unsaid`: how many private ones could not get their own card (projectProblems).
export function serverProblems(next, now, { gone = 0, unsaid = 0 } = {}) {
  const { disk } = next;
  const where = disk.where === 'tmp' ? 'dans /tmp' : 'sur le disque';
  const out = {
    key: next.keyLost ? { level: 'lost', title: `${TITLE}la clé d'accès ne marche plus`, text: "La clé d'accès des runners ne marche plus : vos projets privés ne basculent plus tout seuls sur les machines GitHub si le serveur s'éteint. Créez-en une nouvelle (voir le guide du serveur de dev)." } : null,
  };
  // An unknown reading keeps the last decision, but tells nothing new (diskStep).
  if (disk.free !== null) {
    out.disk = disk.full ? { level: 'full', title: `${TITLE}presque plein`, text: `Serveur de dev presque plein (${disk.free} % de place libre ${where}) : les tâches passent sur les machines GitHub.` }
      : disk.low ? { level: 'low', title: `${TITLE}la place baisse`, text: `Serveur de dev : il reste ${disk.free} % de place libre ${where}.` } : null;
  }
  if (next.key !== 'ok') return out;
  const count = (f) => Object.values(next.projects).filter(f).length;
  const [down, exposed, secure] = [count((p) => p.outage), count((p) => p.exposed), count((p) => p.toSecure)];
  const detail = `Chaque projet concerné a sa propre carte.${unsaidText(unsaid)}`;
  out.expiry = next.keyExpires && Date.parse(next.keyExpires) - now < EXPIRY_WARN_MS ? { level: next.keyExpires, title: `${TITLE}la clé d'accès expire bientôt`, text: `La clé d'accès des runners expire le ${new Date(next.keyExpires).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })} : renouvelez-la avant, sinon vos projets privés repasseront sur les machines GitHub.` } : null;
  out.offline = down ? { level: 'offline', title: `${TITLE}hors ligne`, text: `Serveur de dev hors ligne pour ${plural(down)} : les tâches passent sur les machines GitHub en secours, et y restent jusqu'à son retour. ${detail}` } : null;
  out.secure = secure ? { level: 'secure', title: `${TITLE}des projets à sécuriser`, text: `${plural(secure, 'projet privé est', 'projets privés sont')} à sécuriser : les tâches qui utilisent vos clés tournent sur les machines GitHub en attendant. ${SECURE} ${detail}` } : null;
  out.public = exposed || gone ? { level: 'public', done: !exposed, title: `${TITLE}projet devenu public`, text: [
    ...(gone ? [`${plural(gone, 'projet est devenu public : ses', 'projets sont devenus publics : leurs')} runners ont été retirés du serveur de dev.`] : []),
    ...(exposed ? [`${plural(exposed, 'projet devenu public a', 'projets devenus publics ont')} encore des runners sur le serveur de dev, que je n'ai pas pu retirer : j'essaie encore à chaque contrôle. Le panneau dit lesquels, dans « Paramètres », « Avancé », « Machine des tâches ».`] : []),
  ].join(' ') } : null;
  return out;
}

// The same for one project, on its own card (issue #964).
export const projectProblems = (p) => ({
  offline: p.outage ? { level: 'offline', title: `${TITLE}hors ligne`, text: 'Le serveur de dev est hors ligne pour ce projet : ses tâches passent sur les machines GitHub en secours.' } : null,
  secure: p.toSecure ? { level: 'secure', title: `${TITLE}projet à sécuriser`, text: `Ce projet est à sécuriser : ses tâches qui utilisent vos clés tournent sur les machines GitHub en attendant. ${SECURE}` } : null,
});

// A project's key in the status file (on a public branch): a hash, shared with the panel.
export { repoKey } from '../../panel/machine.mjs';
