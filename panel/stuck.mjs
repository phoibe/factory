// A stuck card (issue #792): a card that does not wait for the owner and has not moved for an hour gets one repair;
// still unmoved 15 minutes later, it turns red on the board with « Bloquée depuis … » and its reason in one sentence.
// The relay keeps its state in the factory state `stuck` of the project (refs/factory/state-stuck, whose commit message
// is { "<card>": { sig, since, repaired?, red?, reason?, told? } }): read here, never written. Pure helpers and the
// read; shared by the relay (scripts/lib/stuck.mjs).
import { humanMinutes } from './eta.mjs';

export const STUCK_STATE = 'stuck';

// The reason, as the owner reads it after « Bloquée depuis 1 h 20 : ».
export const STUCK_REASONS = {
  agent: "l'agent s'est arrêté sans finir",
  answer: "votre dernier message n'a pas été pris en compte",
  'not-started': "les contrôles n'ont pas démarré",
  'no-result': 'les contrôles se sont arrêtés sans résultat',
  server: 'le serveur de dev ne répond plus',
  disk: 'le disque du serveur de dev est plein',
  denied: 'GitHub a refusé un droit à la factory',
  github: 'GitHub ne répond pas',
  merge: "la fusion n'a pas abouti",
  release: "la mise en production n'a pas abouti",
};

// The board line of a red card: since when, why, and what to do (non-breaking spaces keep « : » and « » on a phone).
export function stuckLine(entry, now) {
  if (!entry?.red) return null;
  const since = Number(entry.since) || now;
  const reason = STUCK_REASONS[entry.reason] || STUCK_REASONS.agent;
  return `Bloquée depuis ${humanMinutes(Math.max(0, now - since) / 60_000)}\u00a0: ${reason}. Écrivez «\u00a0réessaie\u00a0» sur la carte.`;
}

// The red entries of a project, by card number (the issue, and its PR too); {} when none, null when unreadable.
export async function readStuck(api, repo) {
  const ref = await api(`/repos/${repo}/git/ref/factory/state-${STUCK_STATE}`, { cache: 'no-store' }).catch((e) => { if (e?.status === 404) return null; throw e; });
  if (!ref?.object?.sha) return {};
  const commit = await api(`/repos/${repo}/git/commits/${ref.object.sha}`);
  let all = {};
  try { all = JSON.parse(commit?.message || '{}') || {}; } catch { return {}; }
  const out = {};
  for (const [key, entry] of Object.entries(all)) {
    if (!entry?.red) continue;
    out[key] = entry;
    if (Number.isInteger(entry.pr)) out[entry.pr] = entry;
  }
  return out;
}
