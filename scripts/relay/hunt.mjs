// Part of the relay engine (scripts/relay.mjs): the repeated-error hunt that opens by itself every HUNT_EVERY
// delivered requests (issue #708, docs/plans/issue-708.md « Decisions taken here »).
// Its functions reach the other parts through the shared context `ctx` built by createRelay.
import { L, AGENT_MARKER } from '../lib/labels.mjs';
import { huntStep, countHistory, isDelivery } from '../lib/hunt.mjs';
import { branchIssue, names } from './shared.mjs';

export const HUNT_TITLE = 'Chasse aux erreurs répétées';
const HUNT_BODY = [AGENT_MARKER,
  "La factory cherche les erreurs que les agents refont d'une demande à l'autre dans les dernières demandes livrées, et met en place pour chacune une protection qui l'empêche de revenir.",
  'Son résumé liste les erreurs ainsi évitées et ce qui a été nettoyé dans les Pièges connus.'].join('\n\n');

export function huntPart(ctx) {
  const { gh, log, now } = ctx;
  const planPause = (...a) => ctx.planPause(...a);
  const liveLabels = (...a) => ctx.liveLabels(...a);
  const fromFork = (...a) => ctx.fromFork(...a);
  const handle = (...a) => ctx.handle(...a);

  const closedOf = (label) => gh.paginate(`/repos/{repo}/issues?state=closed&labels=${encodeURIComponent(label)}&per_page=100`);
  const openCards = async (label) => ((await gh.listIssues({ labels: label })) || []).filter((i) => !i.pull_request);

  // The first count (no counter yet): the requests delivered since the latest hunt, read once from the history.
  async function firstCount() {
    const hunts = (await closedOf(L.hunt)) || [];
    const since = hunts.map((i) => i.closed_at).filter(Boolean).sort().at(-1) || null;
    const issues = [...((await closedOf(L.feature)) || []), ...((await closedOf(L.bug)) || [])];
    return countHistory(issues, since);
  }

  // Called by the guard on every tick with the recently closed PRs it already read. Cheapest first: the counter, the
  // open cards (one cached list), the new merges; only when a hunt is due, the pause, the framing and the stage file.
  // While a hunt or a review générale is open the count is held at 0: it restarts after each one, even one closed
  // with nothing found. A due hunt that cannot open now (pause, framing, old instructions) keeps its count for a later tick.
  async function ensureHunt(closed = []) {
    if (!gh.getState || !gh.setState || !gh.createIssue) return;
    const saved = await gh.getState('hunt');
    const busy = (await openCards(L.hunt)).length > 0 || (await openCards(L.audit)).length > 0;
    const merged = closed.filter((p) => p?.merged_at && !fromFork(p) && branchIssue(p));
    let step;
    if (!saved) {
      // Never saved without `last`: the next tick would count again every merge the history already counted. With no
      // merge seen (an empty or unreadable list), the count stops now; a merge before now is in the history already.
      const newest = merged.map((p) => p.merged_at).sort().at(-1) || new Date(now()).toISOString();
      const count = busy ? 0 : await firstCount();
      step = huntStep({ count, last: newest }, { busy });
      step.changed = true;
    } else {
      // One read of its request per new merge, once: the merges already looked at are skipped before any read.
      const seen = [];
      for (const p of merged) {
        if (saved.last && !(Date.parse(p.merged_at) > Date.parse(saved.last))) continue;
        const delivery = !busy && isDelivery(names((await gh.getIssue(branchIssue(p)))?.labels));
        seen.push({ mergedAt: p.merged_at, delivery });
      }
      step = huntStep(saved, { merged: seen, busy });
    }
    if (step.changed) await gh.setState('hunt', step.state);
    if (!step.due) return;
    if ((await planPause()).active) return log('hunt: due, held by the plan limit pause');
    if ((await openCards(L.project)).length) return log('hunt: due, held by the framing');
    if (!(await gh.getContent('.factory/stages/hunt.md'))) return log('hunt: due, the project instructions do not know the hunt yet');
    const card = await gh.createIssue(HUNT_TITLE, HUNT_BODY, [L.hunt, L.kept]);
    await gh.setState('hunt', { count: 0, last: step.state.last });
    log(`hunt: card #${card.number} opened`);
    const labels = await liveLabels(card.number);
    await handle({ kind: 'issue', event: 'issues', action: 'opened', number: card.number, labels, fromOwner: true, fromAgent: false, openedRecently: false });
  }

  return { ensureHunt, firstCount, closedOf, openCards };
}
