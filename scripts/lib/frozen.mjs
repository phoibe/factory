// The rules of a frozen stage (issue #754): when the guard starts it again, why it froze, and the texts once it gives
// up. The note and the card line live in panel/frozen.mjs, shared with the panel. Pure helpers.
import { FROZEN_MAX_TRIES } from '../../panel/frozen.mjs';

export { FROZEN_MARKER, FROZEN_MAX_TRIES, readFrozen, writeFrozen, retriedState, frozenLine } from '../../panel/frozen.mjs';

// No job running nor queued and no event for this long: the stage is frozen.
export const FROZEN_MS = 10 * 60_000;
export const FROZEN_CAUSES = {
  server: 'le serveur de dev ne répond plus',
  disk: 'le disque du serveur de dev est plein',
  'not-started': "GitHub n'a pas lancé la tâche",
  denied: 'GitHub a refusé un droit',
  'no-result': "la tâche s'est arrêtée sans donner de résultat",
};
export const DISK_STEP = 'Disk space (dev server)';
export const FROZEN_BLOCKED_MARKER = '<!-- factory-frozen-blocked -->';

// What the guard does with a stage: wait, start it again (retry), make again a dispatch not confirmed (redo, no try
// counted), note that the relaunch runs (confirm), give up (block), or nothing more (blocked). The note is written
// with started: false before the dispatch and started: true after, so a failed GitHub call neither counts a try too
// many nor forgets one. A note for another commit starts a fresh count.
export function frozenStep(state, { sha, now, running, lastEventAt }) {
  const s = state && state.sha === sha ? state : { ...(state?.kind ? { kind: state.kind } : {}), sha, tries: 0 };
  if (s.blocked) return { action: 'blocked', state: s };
  if (s.started === false) return running ? { action: 'confirm', state: { ...s, started: true } } : { action: 'redo', state: s };
  if (running) return { action: 'wait', state: s };
  if (now - Math.max(Number(lastEventAt) || 0, Number(s.at) || 0) < FROZEN_MS) return { action: 'wait', state: s };
  const tries = Number(s.tries) || 0;
  if (tries >= FROZEN_MAX_TRIES) return { action: 'block', state: { ...s, blocked: true } };
  const { reported, ...rest } = s;
  return { action: 'retry', state: { ...rest, tries: tries + 1, at: now, started: false } };
}

// Why a stage froze, from its last jobs for the commit (Actions API shape), their annotations and the dispatch's status.
export function frozenCause({ jobs, annotations = [], dispatchStatus = null }) {
  const list = Array.isArray(jobs) ? jobs : [];
  const notes = (annotations || []).map((a) => String(a?.message || ''));
  const noted = (re) => notes.some((m) => re.test(m));
  // « refus » only at the start of a word: « ECONNREFUSED » is a network failure, not a right GitHub refused.
  if (dispatchStatus === 403 || noted(/Resource not accessible|\brefus|permission/i)) return 'denied';
  if (list.some((j) => (j.steps || []).some((st) => st.name === DISK_STEP && st.conclusion === 'failure'))
    || noted(/No space left on device|ENOSPC/)) return 'disk';
  if (!list.length) return 'not-started';
  const lostRunner = (j) => (j.labels || []).includes('self-hosted') && ['failure', 'cancelled'].includes(j.conclusion)
    && !(j.steps || []).some((st) => st.conclusion === 'success');
  if (list.some(lostRunner) || noted(/lost communication with the server|runner .*(offline|shutdown)/i)) return 'server';
  return 'no-result';
}

// The message on the card once the guard gives up.
export function blockedText(stageName, pr, cause) {
  const where = pr == null ? '' : ` de la PR #${pr}`;
  return `L'étape « ${stageName} »${where} a été relancée 3 fois sans résultat : ${FROZEN_CAUSES[cause]}. Je m'arrête là pour ne pas tourner en rond.\n\nRépondez « réessaie » ici une fois la cause réglée : l'étape repartira, avec de nouveau 3 essais.`;
}

// The phone alert when several cards froze for one cause.
export function outageAlertText(project, cause, count) {
  return `${project} : ${FROZEN_CAUSES[cause]}. ${count === 1 ? '1 carte touchée' : `${count} cartes touchées`}. Répondez « réessaie » sur chaque carte une fois la panne réglée.`;
}
