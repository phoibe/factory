// Part of the relay engine (scripts/relay.mjs): the two ends of an agent run of the « GitHub Actions » engine (issue
// #735). The agent writes there with the workflow's token, which starts no workflow: the decision notes the card's PRs
// when it starts the agent (cardHeads), and the end of the run (release) starts what the agent's writes used to start.
import { isDocsBranch } from '../lib/decide.mjs';
import { L } from '../lib/labels.mjs';
import { isRateLimited, isGitHubDown } from '../lib/ratelimit.mjs';
import { trustedAuthor } from '../lib/trust.mjs';
import { PROJECT_WORKFLOW, prIssue, names, inPlace } from './shared.mjs';

export function agentEndPart(ctx) {
  const { gh, repo, log, sleep } = ctx;
  const liveLabels = (...a) => ctx.liveLabels(...a);
  const fromFork = (...a) => ctx.fromFork(...a);
  const mergeDocsPr = (...a) => ctx.mergeDocsPr(...a);

  // Issue #735: the card's PRs as the agent finds them (head commit, waiting for their checks), for the end of its run
  // (release) to tell what the agent pushed with a token that starts no workflow. '' when unknown (release then goes by
  // the labels alone); a passing GitHub failure is replayed.
  async function cardHeads(text) {
    let p = {};
    try { p = JSON.parse(text) || {}; } catch { p = {}; }
    const issue = Number(p.issue);
    const prNumber = Number(p.pr);
    if (!(Number.isInteger(issue) && issue > 0) && !(Number.isInteger(prNumber) && prNumber > 0)) return '{}';
    const owner = String(repo || '').split('/')[0];
    try {
      const prs = ((await gh.listPulls?.()) || []).filter((x) => !fromFork(x) && trustedAuthor(x, owner) && (x.number === prNumber || (issue > 0 && prIssue(x) === issue)));
      return JSON.stringify(Object.fromEntries(prs.map((x) => [x.number, { sha: String(x.head?.sha || ''), checks: names(x.labels).includes(L.checks) }])));
    } catch (e) {
      if (isRateLimited(e) || isGitHubDown(e)) throw e;
      log(`PRs of the run: ${e.message}`);
      return '';
    }
  }

  // The end of an agent run of the « GitHub Actions » engine (issue #735). The agent wrote with the workflow's token,
  // which starts no workflow: what its writes used to start is done here. `heads`: the card's PRs as the decision saw
  // them when it started the agent (decide's output, see cardHeads), `null` when unknown. `agentFailed`: the agent job
  // did not succeed. Its locks are freed and its cards replayed; a PR it never touched is sent to nothing (nor any PR
  // when `heads` is unknown), a documents PR is left to the documents save, and only what it did push or ask for gets
  // what that write would have started on the owner's account (else nothing would ever check it).
  // The locks go first: nothing read or written before them may stop the run with a lock left on.
  async function release(payload, { heads = null, agentFailed = false } = {}) {
    const step = async (what, write) => {
      try { await inPlace({ sleep, log }, what, write); } catch (e) {
        if (isRateLimited(e)) throw e;
        log(`release, ${what}: ${e.message}`);
      }
    };
    const unlock = (n) => step(`lock of #${n}`, async () => { if ((await liveLabels(n)).includes(L.running)) await gh.removeLabel(n, L.running); });
    const own = [payload.issue, payload.pr].map(Number).filter((n) => Number.isInteger(n) && n > 0);
    for (const n of own) await unlock(n);
    const issue = Number(payload.issue);
    const before = heads && typeof heads === 'object' ? heads : null;
    const owner = String(repo || '').split('/')[0];
    let prs = [];
    if (Number.isInteger(issue) && issue > 0) {
      await step(`PRs of #${issue}`, async () => {
        prs = ((await gh.listPulls?.()) || []).filter((p) => !fromFork(p) && trustedAuthor(p, owner) && (p.number === Number(payload.pr) || prIssue(p) === issue || p.head?.ref === `claude/docs-${issue}`));
      });
    }
    // A PR the run opened (unknown to the decision) and left locked: the lock is this run's.
    const opened = (p) => Boolean(before) && !Object.hasOwn(before, String(p.number));
    for (const p of prs) if (!own.includes(p.number) && opened(p) && names(p.labels).includes(L.running)) await unlock(p.number);
    let ref = 'main';
    await step('default branch', async () => { ref = (await gh.getRepo())?.default_branch || 'main'; });
    const send = (what, payloadOut) => step(what, () => gh.dispatch(PROJECT_WORKFLOW, ref, { payload: JSON.stringify(payloadOut) }));
    // What the agent's writes started, then its lock's removal, its last action (agent/AGENT.md), in the same order.
    const replay = async () => { for (const n of own) await send(`replay of #${n}`, { replay: n }); };
    if (agentFailed && !before) {
      log('release: the agent job failed and its PRs are unknown, its locks are freed and its cards replayed, nothing else');
      return replay();
    }
    for (const p of prs) {
      const labels = names(p.labels);
      if (isDocsBranch(p.head?.ref)) { if (!agentFailed) await step(`docs PR #${p.number}`, () => mergeDocsPr(p.number)); continue; }
      // A stack sheet PR is opened by the documents save, which asks for its checks itself.
      if (p.head?.ref === `claude/issue-${issue}-stack`) continue;
      // Another run's PR: an agent still works on it.
      if (labels.includes(L.running) && !own.includes(p.number) && !opened(p)) continue;
      const was = before?.[String(p.number)];
      if (was && was.sha && p.head?.sha && was.sha !== p.head.sha) {
        // Its head moved during the run: what a push starts (checks, or a recette that goes back to its checks).
        await send(`push on #${p.number}`, { pushed: p.number });
      } else if (labels.includes(L.checks) && !was?.checks) {
        // Sent to its checks during the run (or unknown to the decision): what that label starts.
        await send(`checks of #${p.number}`, { checksFor: p.number });
      }
    }
    await replay();
  }
  return { cardHeads, release };
}
