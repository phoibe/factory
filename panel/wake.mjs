// The regular wake-up (issues #754, #792): the factory's « Réveil régulier » workflow (wake.yml), dispatched every 5
// minutes with the wake key, the only one besides each project's GitHub events. The « Réglages généraux » page says when its newest run is too old, or when there is none.
import { frenchSpaces } from './stack.mjs';

// FACTORY_REPO of common.mjs, written here so that Node loads this file for its tests (common.mjs reads `location`).
const FACTORY_REPO = 'phoibe/factory';

export const WAKE_STALE_MS = 20 * 60_000;
export const WAKE_GUIDE_URL = 'https://github.com/phoibe/factory/blob/main/docs/cle-de-reveil.md';

// `api(path, init)`: the panel's GitHub call (api() of panel/github.mjs). `at`: when the newest run was created, or
// null without any run (a 404: the workflow is not there yet). `unreadable`: any other failure, so the page says nothing.
export async function readWake(api) {
  try {
    const data = await api(`/repos/${FACTORY_REPO}/actions/workflows/wake.yml/runs?per_page=1`); // one page: only the newest run is read
    const at = Date.parse(data?.workflow_runs?.[0]?.created_at);
    return { at: Number.isFinite(at) ? at : null };
  } catch (e) {
    return e?.status === 404 ? { at: null } : { at: null, unreadable: true };
  }
}

export function wakeLine({ at, now = Date.now() }) {
  if (at != null && now - at < WAKE_STALE_MS) return null;
  return frenchSpaces("Réveil régulier absent : la clé de réveil n'est pas créée, ou ne marche plus. Vos projets n'avancent plus qu'à leurs événements GitHub, et une carte coincée n'est plus signalée."); // « : » never starts a line on a phone
}
