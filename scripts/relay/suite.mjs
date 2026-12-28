// Part of the relay engine (scripts/relay.mjs): the project's « Suite complète » (issue #790). It runs on the current
// head of the default branch, from the panel's button or before a « Mise en production » on approval. Its result is a
// factory state (`suite`): { sha, state: 'running' | 'pass' | 'fail', at, runId?, release? }. Red: one urgent request
// « Réparer la suite complète », treated as a bug.
import { L, AGENT_MARKER } from '../lib/labels.mjs';
import { trustedCard } from '../lib/trust.mjs';
import { checksJobMinutes, inPlace, PROJECT_WORKFLOW, names } from './shared.mjs';
import { isGitHubDown, isRateLimited } from '../lib/ratelimit.mjs';

// A state read that fails on GitHub's side stops the step (it is replayed); anything else reads as no state.
export const stopOnOutage = (e) => { if (isGitHubDown(e) || isRateLimited(e)) throw e; return null; };

export const SUITE_STATE = 'suite';
// The invisible line of the urgent request, so that a second red result never opens a second one.
export const SUITE_RED_MARKER = '<!-- factory-suite-red -->';
export const SUITE_FIX_TITLE = 'Réparer la suite complète';

export function suitePart(ctx) {
  const { gh, repo, config, now, log } = ctx;
  const outputs = ctx.outputs;
  const dequeue = (...a) => ctx.dequeue(...a);

  // Starts the suite on the default branch's head (decide's `suite` output: the commit the job checks out). A pass
  // already running on that very commit, younger than its job's limit, is not started twice. `release`: the
  // « Mise en production » request that waits for it. Returns the commit, or null when nothing was started.
  async function startSuite({ release = null } = {}) {
    const def = (await gh.getRepo())?.default_branch || 'main';
    const sha = (await gh.getBranch(def))?.object?.sha || null;
    if (!sha) { log('suite: default branch not found'); return null; }
    const cur = await gh.getState(SUITE_STATE).catch(stopOnOutage);
    const fresh = cur?.state === 'running' && cur.sha === sha && now() - Number(cur.at || 0) < checksJobMinutes(config.checksMinutes) * 60_000;
    if (fresh) {
      // The release joins the pass already running: its report goes on with it.
      if (release && cur.release !== release) await gh.setState(SUITE_STATE, { ...cur, release });
      log(`suite: already running on ${sha.slice(0, 7)}`);
      return null;
    }
    // Issue #929: the last commit where WebKit and Firefox were played green goes on from pass to pass.
    const browsersAt = /^[0-9a-f]{40}$/.test(cur?.browsersAt || '') ? cur.browsersAt : null;
    await gh.setState(SUITE_STATE, { sha, state: 'running', at: now(), ...(release ? { release } : {}), ...(browsersAt ? { browsersAt } : {}) });
    outputs.suite = sha;
    if (browsersAt) outputs.suiteBrowsersBase = browsersAt;
    log(`suite: started on ${sha.slice(0, 7)}${release ? ` for the release #${release}` : ''}`);
    return { sha };
  }

  // The urgent request, unless one is already open (only a card of the owner or of the factory counts: anyone may
  // open an issue with any title).
  async function openFixCard(sha, runId) {
    const owner = String(repo || '').split('/')[0];
    const open = (await gh.listIssues({ labels: L.bug })) || [];
    if (open.some((i) => !i.pull_request && trustedCard(i, owner) && String(i.body || '').includes(SUITE_RED_MARKER))) return null;
    const link = runId ? `https://github.com/${repo}/actions/runs/${runId}` : null;
    const body = [AGENT_MARKER, SUITE_RED_MARKER,
      `La suite complète du projet est rouge sur la version \`${String(sha).slice(0, 7)}\` de la branche principale${link ? ` ([détail](${link}))` : ''}.`, '',
      'Trouve ce qui la casse, corrige-le, et vérifie que la suite complète repasse au vert avant de rendre ta PR.'].join('\n');
    const card = await gh.createIssue(SUITE_FIX_TITLE, body, [L.bug, L.urgent, L.kept]);
    log(`suite: red, urgent request #${card?.number} opened`);
    return card;
  }

  // The suite job's end (suite-report). An outage or a cancelled job leaves no verdict: the state goes, the button can
  // start it again. Green with a release waiting: the release goes on. Red: the urgent request, and the release ends.
  async function suiteReport({ sha, result, transient = false, runId = null, browsers = '' }) {
    const cur = await gh.getState(SUITE_STATE).catch(stopOnOutage);
    if (!sha || (cur && cur.sha !== sha && cur.state === 'running')) { log(`suite: report for ${sha} ignored (another pass is running)`); return; }
    const release = cur?.sha === sha ? cur.release || null : null;
    if (transient || !['success', 'failure'].includes(result)) {
      await gh.setState(SUITE_STATE, null);
      log(`suite: no verdict (${transient ? 'outage' : result})`);
      if (release) await ctx.releaseSuiteFailed(release, null, { outage: true });
      return;
    }
    const state = result === 'success' ? 'pass' : 'fail';
    // Only the fixed word « all » of a green pass moves the commit where the three browsers were last played green.
    const browsersAt = state === 'pass' && browsers === 'all' ? sha : /^[0-9a-f]{40}$/.test(cur?.browsersAt || '') ? cur.browsersAt : null;
    // The waiting release stays in the verdict: a report stopped by GitHub after this write goes on with it on its replay.
    await gh.setState(SUITE_STATE, { sha, state, at: now(), ...(runId ? { runId: String(runId) } : {}), ...(release ? { release } : {}), ...(browsersAt ? { browsersAt } : {}) });
    log(`suite: ${state} on ${String(sha).slice(0, 7)}`);
    // The verdict is written: what follows is finished in place, never replayed (a replay would start nothing).
    if (state === 'fail') {
      const card = await inPlace(ctx, 'suite red, urgent request', () => openFixCard(sha, runId));
      // Opened with the workflow's token, it gets no event of its own: started here (review #865).
      if (card?.number) await inPlace(ctx, 'suite red, urgent request started', () => ctx.startRedo(card.number));
      if (release) await inPlace(ctx, 'suite red, release ended', () => ctx.releaseSuiteFailed(release, runId));
      await inPlace(ctx, 'suite red, queue', () => dequeue());
      return;
    }
    if (!release) return;
    // Only an open « Mise en production » request goes on.
    const issue = await gh.getIssue(release).catch(() => null);
    if (!issue || issue.state !== 'open' || !names(issue.labels).includes(L.production)) return log(`suite: #${release} is not an open release, nothing goes on`);
    delete outputs.suite;
    delete outputs.suiteBrowsersBase;
    // Not retried in place: releaseToProduction ends its request itself when it fails, and a replay of this report
    // finds the request closed (above) instead of telling the owner twice.
    await ctx.releaseToProduction(release);
    // Main moved while the suite ran: the release started it again on the new head. This job has no suite job after
    // it, so the factory's workflow is dispatched to run it.
    if (outputs.suite) {
      delete outputs.suite;
      delete outputs.suiteBrowsersBase;
      const def = (await gh.getRepo())?.default_branch || 'main';
      await inPlace(ctx, 'suite again', async () => {
        await gh.setState(SUITE_STATE, null);
        await gh.dispatch(PROJECT_WORKFLOW, def, { payload: JSON.stringify({ suite: { release } }) });
      });
    }
  }

  return { startSuite, openFixCard, suiteReport };
}
