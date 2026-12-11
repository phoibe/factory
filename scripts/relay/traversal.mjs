// Part of the relay engine (scripts/relay.mjs): the traversal of each delivered request (issue #801, GLOSSARY
// « Traversée »), recorded after its merge in the factory state TRAVERSAL_STATE that the board reads. Best effort: its
// caller catches every failure, a lost sample only shifts the mean, and nothing here is replayed.
import { TRAVERSAL_STATE, TRAVERSAL_KEEP, traversalMinutes, addTraversal } from '../../panel/traversal.mjs';
import { isDelivery } from '../lib/hunt.mjs';
import { branchIssue, names } from './shared.mjs';

export function traversalPart(ctx) {
  const { gh, log } = ctx;
  const fromFork = (...a) => ctx.fromFork(...a);

  // A request's traversal: its own label events and its PR's (the owner's waits sit on either).
  async function entryOf(issue, prNumber, mergedAt) {
    const events = [...((await gh.listEvents(issue)) || []), ...((await gh.listEvents(prNumber)) || [])];
    const minutes = traversalMinutes({ events, mergedAt });
    return minutes === null ? null : { issue, mergedAt, minutes };
  }

  // No state yet: the latest delivered requests among the latest merged PRs, read once.
  async function backfill(skip) {
    let state = { entries: [] };
    const pulls = ((await gh.listClosedPullsPage(1)) || []) // one page: the 100 latest closes hold the 20 latest deliveries
      .filter((p) => p?.merged_at && !fromFork(p) && branchIssue(p) && branchIssue(p) !== skip)
      .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at));
    let found = 0;
    for (const p of pulls) {
      if (found >= TRAVERSAL_KEEP - 1) break;
      const n = branchIssue(p);
      if (!isDelivery(names((await gh.getIssue(n))?.labels))) continue;
      const entry = await entryOf(n, p.number, p.merged_at);
      if (entry) { state = addTraversal(state, entry); found++; }
    }
    return state;
  }

  async function recordTraversal(issue, prNumber, mergedAt) {
    if (!isDelivery(names((await gh.getIssue(issue))?.labels))) return;
    const entry = await entryOf(issue, prNumber, mergedAt);
    if (!entry) return;
    const saved = await gh.getState(TRAVERSAL_STATE);
    const state = addTraversal(saved?.entries ? saved : await backfill(issue), entry);
    await gh.setState(TRAVERSAL_STATE, state);
    log(`traversal: #${issue} ${entry.minutes} min`);
  }

  return { recordTraversal };
}
