// Part of the relay engine (scripts/relay.mjs): the traversal of each delivered request (issue #801, GLOSSARY
// « Traversée »), recorded after its merge in the factory state TRAVERSAL_STATE that the board reads. Best effort: its
// caller catches every failure, a lost sample only shifts the mean, and nothing here is replayed.
import { TRAVERSAL_STATE, TRAVERSAL_KEEP, traversalMinutes, traversalStages, addTraversal } from '../../panel/traversal.mjs';
import { isDelivery } from '../lib/hunt.mjs';
import { branchIssue, names } from './shared.mjs';

export function traversalPart(ctx) {
  const { gh, log } = ctx;
  const fromFork = (...a) => ctx.fromFork(...a);

  // A request's traversal and its stages (issue #903): its own label events and its PR's (the owner's waits sit on either).
  async function entryOf(issue, prNumber, mergedAt) {
    const events = [...((await gh.listEvents(issue)) || []), ...((await gh.listEvents(prNumber)) || [])];
    const minutes = traversalMinutes({ events, mergedAt });
    return minutes === null ? null : { issue, mergedAt, minutes, stages: traversalStages({ events, mergedAt }) };
  }

  // The latest merged PRs of requests, newest first.
  const merged = async (skip) => ((await gh.listClosedPullsPage(1)) || []) // one page: the 100 latest closes hold the 20 latest deliveries
    .filter((p) => p?.merged_at && !fromFork(p) && branchIssue(p) && branchIssue(p) !== skip)
    .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at));

  // Issue #903: an entry recorded before the stages gets them from its history when its PR is among the latest merged;
  // the others keep their traversal alone.
  async function upgrade(saved, skip) {
    const pulls = saved.entries.every((e) => e?.stages) ? [] : await merged(skip);
    let state = saved;
    for (const e of saved.entries) {
      const p = !e?.stages && pulls.find((x) => branchIssue(x) === e?.issue);
      const entry = p && await entryOf(e.issue, p.number, p.merged_at);
      if (entry) state = addTraversal(state, entry);
    }
    return state;
  }

  // No state yet: the latest delivered requests among the latest merged PRs, read once.
  async function backfill(skip) {
    let state = { entries: [] };
    const pulls = await merged(skip);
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
    const state = addTraversal(saved?.entries ? await upgrade(saved, issue) : await backfill(issue), entry);
    await gh.setState(TRAVERSAL_STATE, state);
    log(`traversal: #${issue} ${entry.minutes} min`);
  }

  return { recordTraversal };
}
