// Issue #959: the regular wake-up (wake.yml) starts its own next run; when that chain breaks, nothing outside it runs
// every 5 minutes. So each pass of the factory's own relay, and GitHub's clock (runners.yml), look at its age here: past
// 30 minutes they start it again and tell the owner once, by a card that mentions him and closes by itself.
import { WAKE_RUNS, lastWake, wakeStopped, wakeText } from '../../panel/wake.mjs';
import { withLock, isLostTurn } from './lock.mjs';
import { isGitHubDown, isRateLimited } from './ratelimit.mjs';

export const WAKE_STOPPED_MARKER = '<!-- factory-wake-stopped'; // followed by the last wake-up: one stop, one card
const LOCK_WAIT_MS = 20_000; // the relay's own event waits behind this pass: the next one looks again
const isCard = (i) => i.user?.login === 'github-actions[bot]' && String(i.body || '').includes(WAKE_STOPPED_MARKER);

// Never throws: a call that fails is only logged, and the next pass finds the same state again on GitHub.
export async function watchWake({ gh, owner, now = () => Date.now(), log = console.log, sleep }) {
  const read = async () => lastWake(await gh.request('GET', `/repos/{repo}${WAKE_RUNS}`));
  const quiet = (what) => (e) => log(`wake-up watch: ${what} (${e.message || e})`);
  async function stopped() {
    const wake = await read(); // again, now that this pass has the lock: another one may just have answered
    if (!wake || !wakeStopped(wake, now())) return;
    const started = await gh.dispatch('wake.yml', 'main').then(() => true, (e) => {
      if (isGitHubDown(e) || isRateLimited(e) || isLostTurn(e)) throw e; // no answer is not a refusal
      quiet('relaunch refused')(e);
      return false;
    });
    // One card per stop, even when the owner has closed it.
    const last = wake.at == null ? 'never' : new Date(wake.at).toISOString();
    const mark = `${WAKE_STOPPED_MARKER} ${last} -->`;
    const since = wake.at == null ? '' : `&since=${encodeURIComponent(last)}`;
    const cards = await gh.paginate(`/repos/{repo}/issues?state=all&creator=${encodeURIComponent('github-actions[bot]')}${since}&per_page=100`);
    if (cards.some((i) => isCard(i) && (i.state === 'open' || i.body.includes(mark)))) return;
    await gh.createIssue('Le réveil régulier de la factory est arrêté', [
      mark,
      `@${owner} ${wakeText(wake, now(), 'Europe/Paris')} Sans lui, les réparations et les avertissements automatiques de vos projets attendent.`,
      '',
      started ? "Je viens de le relancer. Cette carte se fermera seule quand il sera reparti : vous n'avez rien à faire."
        : "GitHub a refusé de le relancer. J'essaie encore à chaque passage, et cette carte se fermera seule quand il sera reparti. Si elle reste ouverte, regardez « Réveil régulier » dans l'onglet Actions de la factory.",
      '', '---', '_Message automatique de la software factory_',
    ].join('\n'));
    log('wake-up watch: the owner is told');
  }
  try {
    const wake = await read();
    if (!wake) return;
    if (wakeStopped(wake, now())) return void await withLock(gh.queueLock, stopped, { waitMs: LOCK_WAIT_MS, ...(sleep ? { sleep, now } : {}) });
    for (const card of (await gh.listOpenIssues()).filter(isCard)) {
      await gh.closeIssue(card.number);
      await gh.comment(card.number, 'Le réveil régulier est reparti.').catch(quiet('message'));
    }
  } catch (e) { quiet('next pass')(e); }
}
