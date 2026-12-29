import { fromBase64 } from './lib.mjs';

// ---- The factory's runner files (settings.json, status.json on its factory-runners branch) ---------------------------
// `api(url, init)` is the panel's GitHub call. Never from the browser's cache: GitHub lets it keep `contents` 60 s and
// the PUT (no `?ref=`) does not invalidate this GET, so an old sha would fail the next save (review #556).
// `unreadable` is true when the answer is anything but the file or a 404, or when the file is not valid JSON (the
// general page must not overwrite it then).
export async function readRunnersFile(api, path) {
  try {
    const f = await api(`/repos/phoibe/factory/contents/${path}?ref=factory-runners`, { cache: 'no-store' });
    if (!f?.content) return { json: null, sha: null, unreadable: false };
    try { return { json: JSON.parse(fromBase64(f.content)), sha: f.sha, unreadable: false }; } catch { return { json: null, sha: f.sha, unreadable: true }; }
  } catch (e) {
    return { json: null, sha: null, unreadable: e?.status !== 404 };
  }
}

// The factory-runners branch, created (one README, no parent) when it does not exist yet: the general settings and the
// « Consommation » page's plan readings are written on it.
export async function ensureRunnersBranch(api) {
  if (await api('/repos/phoibe/factory/branches/factory-runners').catch(() => null)) return;
  const tree = await api('/repos/phoibe/factory/git/trees', { method: 'POST', body: JSON.stringify({ tree: [
    { path: 'README.md', mode: '100644', type: 'blob', content: 'Réglage général et état du serveur de dev, écrits par la factory et le panneau. Ne pas fusionner.\n' },
  ] }) });
  const commit = await api('/repos/phoibe/factory/git/commits', { method: 'POST', body: JSON.stringify({ message: 'chore(factory): dev server branch', tree: tree.sha, parents: [] }) });
  await api('/repos/phoibe/factory/git/refs', { method: 'POST', body: JSON.stringify({ ref: 'refs/heads/factory-runners', sha: commit.sha }) }).catch((e) => { if (e.status !== 422) throw e; });
}

// ---- A « projet à sécuriser » (issue #734) ------------------------------------------------------------------------------
// A private project the dev server serves without its key runners: the owner reruns the install command on the server.
export const SECURE_TEXT = "À sécuriser : relancez la commande d'installation sur le serveur";
// ---- A project no longer private (issue #866) ---------------------------------------------------------------------------
export const EXPOSED_TEXT = "Projet public avec des runners encore inscrits sur le serveur de dev : retirez-les. Sur GitHub, ouvrez le projet, puis « Settings », « Actions », « Runners », et supprimez chacun ; ou cochez ce projet dans la clé « factory runners » : la factory les retire au prochain contrôle.";
export const INSTALL_TEXT = "Aucun runner sur le serveur de dev pour ce projet : lancez la commande d'installation sur le serveur";
// Same script as dev_server_install in scripts/factory.sh.
export const installCommand = (fullName) => `bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/stable/scripts/dev-server.sh) ${fullName}`;

// ---- The deploy runner of a project that deploys itself (issue #958) ------------------------------------------------
// A « Déployer » command in the project's rules (its `commands.deploy`).
export const hasDeploy = (command) => typeof command === 'string' && command.trim() !== '';
// Shared by the panel (before the click) and the release card (scripts/relay/delivery.mjs). `status`: the check's file.
// null: its deploys never wait for the server; « unknown »: no recent word of the check, never taken for an absent runner.
export function deployRunnerState({ status, hash, isPrivate, project, deploy, now = Date.now() }) {
  if (!isPrivate || !hasDeploy(deploy) || wantedMachine(project, status?.general) === 'github') return null;
  const state = status?.key === 'ok' && now - Date.parse(status.checkedAt) < FRESH_MS ? status.projects?.[hash]?.deploy : null;
  return ['online', 'offline', 'missing'].includes(state) ? state : 'unknown';
}
const CHECKED = 'contrôle toutes les 15\u00a0minutes environ';
export function deployAlert(state) {
  if (state !== 'missing' && state !== 'offline') return null;
  return { text: "La mise en ligne de ce projet n'est pas prête sur le serveur\u00a0: une mise en production attendrait.",
    help: `${state === 'missing' ? "Il n'est pas installé\u00a0: lancez cette commande sur le serveur" : 'Il est éteint\u00a0: rallumez le serveur, ou relancez-y cette commande'} (${CHECKED}).` };
}
export function deployCardLine(state, fullName) {
  if (state === 'unknown') return "Je n'ai pas pu vérifier l'état du runner de mise en ligne de ce projet : si la mise en ligne ne démarre pas, regardez s'il est allumé sur le serveur.";
  if (!deployAlert(state)) return '';
  return `⚠️ Mise en ligne en attente : le runner de mise en ligne de ce projet ${state === 'missing' ? "n'est pas installé" : 'est éteint'} (${CHECKED}). Pour ${state === 'missing' ? "l'installer" : 'le rallumer'}, lancez cette commande sur le serveur :\n\n\`\`\`\n${installCommand(fullName)}\n\`\`\`\n\nLa mise en ligne repartira toute seule dès qu'il sera connecté.`;
}

// The « Machine des tâches » line of the settings (issue #271), from the dev server check's status file.
// `hash`: the project's key in that file (repoKey); `project`: its own setting, `default` follows `general`.
// `created`: the repository's creation date; `now`: for tests (issue #504).
export function machineLine({ status, hash, isPrivate, general, project, created = null, now = Date.now() }) {
  if (!isPrivate) {
    // Issue #866: made public while its runners were on the server, and the check could not remove them.
    if (status?.projects?.[hash]?.exposed === true) return { text: EXPOSED_TEXT, tone: 'warn' };
    return { text: 'Projet public : ses tâches tournent toujours sur les machines GitHub, gratuites pour lui.', tone: 'muted' };
  }
  const wanted = wantedMachine(project, general);
  if (wanted === 'github') return { text: 'Ses tâches tournent sur les machines GitHub, comme demandé.', tone: 'muted' };
  if (!status) return { text: 'Serveur de dev : pas encore vérifié, machines GitHub en attendant.', tone: 'muted' };
  const entry = status.projects?.[hash];
  // A key that worked before may have left the project on the server: without it, the factory can no longer move it.
  if (status.key !== 'ok' && (status.key === 'refused' || entry?.machine === 'dev-server')) {
    return { text: "Serveur de dev : clé d'accès manquante (expirée ou refusée). Plus de secours automatique sur les machines GitHub : renouvelez la clé.", tone: 'warn' };
  }
  if (status.key !== 'ok') return { text: "Serveur de dev : clé d'accès manquante. Les tâches tournent sur les machines GitHub.", tone: 'warn' };
  if (!entry && missedBy(status, created, now)) return { text: `Ce projet ${NOT_SEEN}`, tone: 'warn', keys: true };
  // Issue #734: on the server without its key runners, whether the server is on or off.
  if (entry?.toSecure === true) return { text: SECURE_TEXT, tone: 'warn', secure: true };
  // Issue #866: no runner at all (private again, or never installed): the install command, nothing registers by itself.
  if (entry?.install === true) return { text: INSTALL_TEXT, tone: 'warn', secure: true };
  if (entry?.error) return { text: "Serveur de dev : la bascule n'a pas pu se faire, nouvel essai au prochain contrôle (15 minutes au plus).", tone: 'warn' };
  const reason = entry?.reason;
  const { free, cleanup } = diskOf(status, now);
  const space = freeText(free);
  if (reason === 'online') return { text: withCleanup(`Serveur de dev : en ligne, ${space}.`, cleanup), tone: 'ok' };
  if (reason === 'full') return { text: withCleanup(`Serveur de dev presque plein : ${space}, GitHub en secours.`, cleanup), tone: 'warn' };
  if (reason === 'offline') return { text: 'Serveur de dev : hors ligne, GitHub en secours.', tone: 'warn' };
  return { text: 'Serveur de dev : réglage pris en compte au prochain contrôle, dans 15 minutes au plus.', tone: 'muted' };
}

// A project's key in the status file, which lives on a public branch: a hash of the repository's id (never its name,
// which could be guessed and checked against the hash), so private projects never show.
export async function repoKey(fullName) {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(fullName).toLowerCase()));
  return [...new Uint8Array(bytes)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- A private project the dev server's key does not see (issue #504) ------------------------------------------------
// The check only sees the projects ticked in the « factory runners » key: a forgotten one is simply absent from its
// status file, and its jobs keep running on GitHub's paid machines. Only the panel, which sees every project, can tell.
// GitHub cannot link to one token: the list of the owner's tokens, where they click « factory runners ».
export const RUNNER_KEYS_URL = 'https://github.com/settings/personal-access-tokens';
export const RUNNER_KEYS_HELP = 'Cliquez sur factory runners, cochez le projet, puis enregistrez.';
const NOT_SEEN = "n'est pas vu par le serveur de dev\u00a0: ses tâches consomment vos minutes GitHub.";
// The status file is rewritten at least hourly: an older one means the check itself stopped, whose own alerts speak.
const FRESH_MS = 2 * 60 * 60_000;

// ---- The dev server's free space (issue #745) ------------------------------------------------------------------------
// The check writes `disk` = { free, at, low, full, cleanup } in its status file (free: an integer percentage, or null when
// unknown; low: under 15 %; full: « presque plein », under 5 % until back above 10 %; cleanup, issue #749: the last
// automatic cleanup, { at: <ms>, freed: <bytes> } or null). An old status says nothing about it.
export function diskOf(status, now = Date.now()) {
  const at = Date.parse(status?.checkedAt);
  const d = Number.isFinite(at) && now - at < FRESH_MS ? status.disk : null;
  if (!d) return { free: null, low: false, full: false, cleanup: null };
  return { free: Number.isFinite(d.free) ? d.free : null, low: d.low === true, full: d.full === true, cleanup: cleanupOf(d.cleanup) };
}

// Integers only, and a date the browser can write (never « Invalid Date »).
const cleanupOf = (c) => (c && Number.isInteger(c.at) && Number.isFinite(new Date(c.at).getTime()) && Number.isInteger(c.freed) && c.freed >= 0
  ? { at: c.at, freed: c.freed } : null);

const freeText = (free) => (free == null ? 'place libre inconnue' : `${free} % de place libre`);

// « Dernier ménage le 9 décembre : 1,2 Go libérés. », or null without a cleanup. The day is the owner's (Paris).
const GO = 1024 ** 3, MO = 1024 ** 2;
export function cleanupText(cleanup) {
  const c = cleanupOf(cleanup);
  if (!c) return null;
  const day = new Date(c.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
  if (c.freed === 0) return `Dernier ménage le ${day} : rien à retirer.`;
  const mo = Math.round(c.freed / MO);
  // From 1 Go once rounded, so 1023.6 Mo reads « 1,0 Go », never « 1024 Mo ».
  const size = mo >= 1024 ? `${(c.freed / GO).toFixed(1).replace('.', ',')} Go` : mo < 1 ? 'moins de 1 Mo' : `${mo} Mo`;
  return `Dernier ménage le ${day} : ${size} libérés.`;
}

const withCleanup = (text, cleanup) => { const c = cleanupText(cleanup); return c ? `${text} ${c}` : text; };

// « à 12 h 32 », the time of the measure in Paris (issue #1003), held on one line; nothing when the check did not say it.
const HOUR = new Intl.DateTimeFormat('fr-FR', { hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Paris' });
function measuredAt({ free, at } = {}) {
  if (!Number.isFinite(free) || !Number.isFinite(at) || Number.isNaN(new Date(at).getTime())) return '';
  const part = (type) => HOUR.formatToParts(at).find((p) => p.type === type).value;
  return ` à\u00a0${Number(part('hour'))}\u00a0h\u00a0${part('minute')}`;
}

// The banner above whichever project is open (the server is shared), or null.
export function diskBanner(status, now = Date.now()) {
  const { free, low, full, cleanup } = diskOf(status, now);
  if (full) return withCleanup(`Serveur de dev presque plein : ${freeText(free)}${measuredAt(status.disk)}. Les tâches passent sur les machines GitHub.`, cleanup);
  if (low && free != null) return withCleanup(`Serveur de dev : ${freeText(free)}${measuredAt(status.disk)}.`, cleanup);
  return null;
}

// The line on a card at the checks of a project the check sent to GitHub's machines because the server is almost full.
export const CARD_FULL = 'serveur de dev presque plein : contrôles sur les machines GitHub';
export function diskCardNote(status, hash, now = Date.now()) {
  const at = Date.parse(status?.checkedAt);
  if (!Number.isFinite(at) || now - at >= FRESH_MS) return null;
  return status.projects?.[hash]?.reason === 'full' ? CARD_FULL : null;
}

// Like the check's decideMachine: an unknown value (a typo) follows the general setting.
const wantedMachine = (project, general) => (project === 'github' || project === 'dev-server' ? project : general);

// True when a recent check, made with a working key after the project was created, did not list it.
function missedBy(status, created, now) {
  if (!status || status.key !== 'ok' || !status.checkedAt || !created) return false;
  const at = Date.parse(status.checkedAt), born = Date.parse(created);
  return Number.isFinite(at) && Number.isFinite(born) && now - at < FRESH_MS && at > born;
}

// `projects`: [{ name, hash, isPrivate, created, project }] (`project`: its own machine setting, `default` follows
// `general`). Returns the names of the private projects meant for the dev server that the last check did not see.
export function forgottenProjects({ status, general, projects, now = Date.now() }) {
  return (projects || []).filter((p) => {
    if (!p.isPrivate) return false;
    return wantedMachine(p.project, general) !== 'github' && !status?.projects?.[p.hash] && missedBy(status, p.created, now);
  }).map((p) => p.name);
}

// One banner for every forgotten project.
export function runnerAlertText(names) {
  if (names.length === 1) return `${names[0]} ${NOT_SEEN}`;
  const list = `${names.slice(0, -1).join(', ')} et ${names.at(-1)}`;
  return `${list} ne sont pas vus par le serveur de dev\u00a0: leurs tâches consomment vos minutes GitHub.`;
}
