// Which machine runs a project's factory jobs: the owner's dev server (self-hosted runners) or GitHub's machines.
// Pure helpers shared by the 15-minute check (scripts/runners.mjs) and the panel. See docs/adr/0001.
export const MACHINES = ['dev-server', 'github'];
export const DEFAULT_LABELS = ['self-hosted'];
// The variable each workflow's `runs-on` reads in the project (relay.yml, sync.yml). Absent = GitHub's machines.
export const RUNS_ON_VAR = 'FACTORY_RUNS_ON';
// The light runner: registered without the default labels (scripts/dev-server.sh), so it never takes a test suite.
// The short jobs of relay.yml (decide, report, the final merge…) read LIGHT_VAR first: set by the 15-minute check
// only while a runner carrying LIGHT_LABEL is online, so that they never wait behind a 25-minute suite.
export const LIGHT_LABEL = 'factory-leger';
export const LIGHT_VAR = 'FACTORY_RUNS_ON_LIGHT';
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
export function onlineRunners(runners, labels) {
  const want = labels.map(lower);
  return (runners || []).filter((r) => r.status === 'online' && want.every((w) => (r.labels || []).some((l) => lower(l.name ?? l) === w))).length;
}

// The free space of the dev server (#745, docs/adr/0051): the server writes `{"free":<0-100>,"at":<epoch s>}` in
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

// status.json.disk after a reading. Unknown keeps the last decision, so nothing switches on a lost reading.
export function diskStep(prev, free) {
  const low = Boolean(prev?.low);
  const full = Boolean(prev?.full);
  if (free === null || free === undefined) return { free: null, low, full };
  return { free, low: free < DISK_LOW, full: free < DISK_FULL || (full && free <= DISK_BACK) };
}

// The space alerts between two checks (owner-fixed wordings): almost full wins over low; one per crossing.
export function diskAlerts(prev, next) {
  if (next.free === null) return [];
  if (next.full && !prev?.full) return [`Serveur de dev presque plein (${next.free} % de place libre) : les tâches passent sur les machines GitHub.`];
  if (next.low && !prev?.low) return [`Serveur de dev : il reste ${next.free} % de place libre.`];
  if (!next.low && prev?.low) return [`Serveur de dev : la place est revenue (${next.free} % de place libre).`];
  return [];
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

export const runsOnValue = (labels) => JSON.stringify(labels);

// Jobs of a run still waiting for (or held by) a self-hosted runner: cancelled and re-run on GitHub after a switch.
// `labels`: those the project's jobs asked for (its FACTORY_RUNS_ON); a job asking for all of them, or for any
// self-hosted runner, is one of the server's.
export function stuckJobs(jobs, labels = DEFAULT_LABELS) {
  const want = labels.map(lower);
  return (jobs || []).filter((j) => {
    if (!['queued', 'in_progress', 'waiting', 'pending'].includes(j.status)) return false;
    const has = (j.labels || []).map(lower);
    return has.includes('self-hosted') || has.includes(LIGHT_LABEL) || want.every((w) => has.includes(w));
  });
}

// Jobs of a run still waiting for (or held by) the light runner: cancelled and re-run when it goes offline.
export function lightStuckJobs(jobs) {
  return (jobs || []).filter((j) => ['queued', 'in_progress', 'waiting', 'pending'].includes(j.status) && (j.labels || []).map(lower).includes(LIGHT_LABEL));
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
    // `down`: a « hors ligne » not yet followed by « de nouveau en ligne ». A server back but almost full keeps it
    // (the entry's `outage`, set by the check): its jobs stay on GitHub, so « y retournent » would be untrue.
    // Between online and full the space alerts speak (diskAlerts).
    const down = before === 'offline' || Boolean(prev.projects?.[k]?.outage);
    if ((before === 'online' || before === 'full') && !down && p.reason === 'offline') out.push(`Serveur de dev hors ligne pour ${p.name} : ses tâches passent sur les machines GitHub en secours.`);
    if (down && p.reason === 'online') out.push(`Serveur de dev de nouveau en ligne pour ${p.name} : ses tâches y retournent.`);
  }
  return out;
}

// A project's key in the status file (on a public branch): a hash, shared with the panel.
export { repoKey } from '../../panel/machine.mjs';
