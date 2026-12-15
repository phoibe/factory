// Part of the relay engine (scripts/relay.mjs): the repeated-error hunt, proposed every HUNT_EVERY delivered requests
// (issue #708, docs/plans/issue-708.md « Decisions taken here »). Issue #801: the card is an idea to sort (no
// factory:kept); it starts only once the owner keeps it (« Garder » on the board), never by itself.
// Its functions reach the other parts through the shared context `ctx` built by createRelay.
import { L, AGENT_MARKER } from '../lib/labels.mjs';
import { huntStep, countHistory, isDelivery } from '../lib/hunt.mjs';
import { branchIssue, linkedIssue, names, labelTrusted } from './shared.mjs';
import { trustedCard, trustedAuthor } from '../lib/trust.mjs';

export const HUNT_TITLE = 'Chasse aux erreurs répétées';
const HUNT_BODY = [AGENT_MARKER,
  "La factory cherche les erreurs que les agents refont d'une demande à l'autre dans les dernières demandes livrées, et met en place pour chacune une protection qui l'empêche de revenir.",
  'Son résumé liste les erreurs ainsi évitées et ce qui a été nettoyé dans les Pièges connus.',
  'Gardez-la pour la lancer, ou jetez-la.',
  "Ajoute : rien à la factory (des protections dans le projet) · Retire : les règles devenues inutiles des Pièges connus · Durée d'une traversée : un peu plus courte ensuite, moins de corrections."].join('\n\n');

// Only the project's own cards count: the forms put their label for any author (issue #732).
const ownerOf = (repo) => String(repo || '').split('/')[0];
const ownCard = (i, repo) => trustedCard(i, String(repo || '').split('/')[0]);

export function huntPart(ctx) {
  const { gh, repo, log, now } = ctx;
  const planPause = (...a) => ctx.planPause(...a);
  const liveLabels = (...a) => ctx.liveLabels(...a);
  const fromFork = (...a) => ctx.fromFork(...a);
  const handle = (...a) => ctx.handle(...a);

  const startHuntCard = (number, labels) => handle({ kind: 'issue', event: 'issues', action: 'opened', number, labels, fromOwner: true, fromAgent: false, openedRecently: false });

  const closedOf = async (label) => ((await gh.paginate(`/repos/{repo}/issues?state=closed&labels=${encodeURIComponent(label)}&per_page=100`)) || []).filter((i) => ownCard(i, repo));
  const openCards = async (label) => ((await gh.listIssues({ labels: label })) || []).filter((i) => !i.pull_request && ownCard(i, repo));

  // Whether a hunt card was opened after `since` (ISO): only read when a hunt is due.
  async function huntSince(since) {
    const t = Date.parse(since || '');
    if (!Number.isFinite(t)) return false;
    return ((await closedOf(L.hunt)) || []).some((i) => !i.pull_request && Date.parse(i.created_at || '') > t);
  }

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
    const hunts = await openCards(L.hunt);
    await startStranded(hunts, closed);
    const saved = await gh.getState('hunt');
    const busy = hunts.length > 0 || (await openCards(L.audit)).length > 0;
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
      // A hunt card opened after the last merge counted means its counter reset was lost (the write failed after the
      // card was created, issue #732): the count is taken again from the history since that hunt, never a second card.
      if (step.due && await huntSince(saved.last)) {
        const newest = merged.map((p) => p.merged_at).sort().at(-1) || saved.last;
        step = huntStep({ count: await firstCount(), last: newest }, { busy });
        step.changed = true;
        log(`hunt: counter not reset after the last hunt, counted again (${step.state.count})`);
      }
    }
    if (step.changed) await gh.setState('hunt', step.state);
    if (!step.due) return;
    if ((await planPause()).active) return log('hunt: due, held by the plan limit pause');
    if ((await openCards(L.project)).length) return log('hunt: due, held by the framing');
    if (!(await gh.getContent('.factory/stages/hunt.md'))) return log('hunt: due, the project instructions do not know the hunt yet');
    const card = await gh.createIssue(HUNT_TITLE, HUNT_BODY, [L.hunt]);
    log(`hunt: idea #${card.number} opened, it waits for « Garder »`);
    // A counter not saved here is not lost: the open card holds it at 0 at the next tick.
    await gh.setState('hunt', { count: 0, last: step.state.last }).catch((e) => log(`hunt: counter not saved: ${e.message}`));
  }

  // A card the owner kept but never started: it carries only `hunt` and `kept` (« Garder » adds kept, an event the
  // decision path leaves alone), autoPick leaves it alone and, open, it holds the count at 0. It is started here. An
  // idea not kept yet (no `kept`) is never started.
  // Any other factory label (queued, building, blocked, a relaunch waiting…) or a PR naming it means it is moving.
  // Started once only: a comment on it means a launch already failed and said why (or the owner wrote, which starts it
  // by itself), so the card then waits for the owner's message like any card after a failed launch. Never during the
  // plan limit pause: the card starts once it is over.
  async function startStranded(hunts, closed) {
    const bare = hunts.filter((i) => names(i.labels).includes(L.kept) && names(i.labels).every((l) => !l.startsWith('factory:') || l === L.hunt || l === L.kept));
    if (!bare.length) return;
    if ((await planPause()).active) return;
    const linked = new Set([...((await gh.listPulls?.().catch(() => null)) || []), ...closed].filter((p) => !fromFork(p))
      .flatMap((p) => [linkedIssue(p.body), branchIssue(p)]).filter(Boolean));
    for (const card of bare) {
      if (linked.has(card.number)) continue;
      // Only a trusted author's message counts (CLAUDE.md « Pièges connus », #783): anyone may comment on a public project.
      if (((await gh.listComments(card.number)) || []).some((c) => trustedAuthor(c, ownerOf(repo)))) continue;
      const labels = await liveLabels(card.number);
      if (!labels.every((l) => !l.startsWith('factory:') || l === L.hunt || l === L.kept)) continue;
      // Issue #817: « Garder » counts only from someone who may move a card (never one who can only triage).
      if (!(await labelTrusted(gh, repo, card.number, L.kept))) continue;
      log(`hunt: card #${card.number} never started, started now`);
      await startHuntCard(card.number, labels);
    }
  }

  return { ensureHunt, startStranded, startHuntCard, huntSince, firstCount, closedOf, openCards };
}
