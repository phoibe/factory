// The regular wake-up (issues #754, #792, #959): the factory's « Réveil régulier » workflow (wake.yml), which starts its
// own next run every 5 minutes. Shared by the board's banner (wake-banner.mjs) and the relay (scripts/lib/wake-watch.mjs).
import { frenchSpaces } from './stack.mjs';
import { atText } from './relaunch.mjs';

export const WAKE_STALE_MS = 30 * 60_000;
export const WAKE_RUNS = '/actions/workflows/wake.yml/runs?status=success&per_page=1'; // one page: only the newest run is read

// When the last wake-up that worked began: { at: ms }, { at: null } when there never was one, or null when the answer
// is not a list of runs (never read as « stopped »).
export function lastWake(data) {
  if (!Array.isArray(data?.workflow_runs)) return null;
  const at = Date.parse(data.workflow_runs[0]?.created_at);
  return { at: Number.isFinite(at) ? at : null };
}
export const wakeStopped = ({ at }, now = Date.now()) => at == null || now - at > WAKE_STALE_MS;

// « à 9:26 » the same day, « le 24 décembre à 11:26 » before. Without `timeZone`: the browser's own.
export function wakeText({ at }, now = Date.now(), timeZone = undefined) {
  if (at == null) return 'Le réveil régulier de la factory ne tourne pas.';
  const zone = timeZone ? { timeZone } : {};
  const day = (ms) => new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', ...zone });
  return frenchSpaces(`Le réveil régulier de la factory est arrêté : dernier réveil ${day(at) === day(now) ? '' : `le ${day(at).replace(/ /g, '\u00a0')} `}${atText(at, at, timeZone)}.`);
}
