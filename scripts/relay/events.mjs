// Part of the relay engine (scripts/relay.mjs): reacting to events (a message, a « go », a label, the end of a run), previews, captures and the end-of-run report.
// Its functions reach the other parts through the shared context `ctx` built by createRelay.
import { decide, afterChecks, isDocsBranch } from '../lib/decide.mjs';
import { L, closeReason, CLOSE_REASONS, AGENT_MARKER, CHECKS_FAILED_MARKER, CHECKS_RESET_MARKER, VISUAL_OK_MARKER, NOTHING_TO_TEST_MARKER, ENGINE_GROWS_MARKER, REVERT_MARKER, PRODUCTION_MARKER, startsWithMarker } from '../lib/labels.mjs';
import { isRateLimited, isGitHubDown } from '../lib/ratelimit.mjs';
import { levelOf, STAGE_LEVELS } from '../lib/agent-level.mjs';
import { trustBodies, trustedAuthor } from '../lib/trust.mjs';
import { FABRICATION_MARKER, changelogDone, parseJournal, smallChange, summarize, uiChanged } from '../lib/fabrication.mjs';
import { readOutage, writeOutage, isRetry } from '../lib/outage.mjs';
import { siteAddress, toJobOutput } from '../lib/job-output.mjs';
import { readWatch, writeWatch } from '../lib/watch.mjs';
import { forwardedAnswer } from '../lib/answer.mjs';
import { readChecked, writeChecked } from '../lib/checked.mjs';
import { stillGreen, LIGHT_LINE } from '../lib/mix.mjs';
import { TICK_PAYLOAD } from '../lib/tick.mjs';
import { flakyTitle, flakyIssueMark, flakySeenMark, flakyIssueBody, flakySeenLine, flakyMessage } from '../lib/flaky.mjs';
import { markdownTable, brokenShotRows, NO_CHANGE_MARKER, FRAMES_SENTENCE } from '../../agent/scripts/shots.mjs';
import { SHOTS_BRANCH, checksTimeoutMs, PROJECT_WORKFLOW, MACHINE_RETRY_MS, OUTAGE_RETRY_MS, branchIssue, prIssue, say, names, linkedIssue, vercelPreview, inPlace, labelTrusted } from './shared.mjs';
import { CEILING_FILE } from '../lib/engine-size.mjs';

// A deployment status after which no preview will come on that deployment.
const PREVIEW_ENDED = new Set(['failure', 'error', 'inactive']);
const CLOSED_TOLD = "Cette demande est déjà terminée et en ligne, donc je ne relance rien ici. Si votre message demande un changement, ouvrez une nouvelle demande depuis le tableau : elle partira de la version actuelle.";

// Normalises a GitHub webhook payload into the shape decide() expects.
export function eventFromPayload(eventName, p, now = Date.now()) {
  const owner = p.repository?.owner?.login;
  const isOwnerOrApp = (login) => Boolean(login) && (login === owner || login === 'claude[bot]');
  // Issue #817: who made a label gesture. The owner and the factory's bots are trusted at once; anyone else is asked
  // (withSenderTrust). A synthetic event (a dispatch, a replay) has no sender and stays as it is.
  const sender = p.sender?.login;
  const gesture = sender ? { sender, ...(isOwnerOrApp(sender) || sender === 'github-actions[bot]' ? { senderTrusted: true } : {}) } : {};
  const base = { event: eventName, action: p.action, addedLabel: p.label?.name, removedLabel: p.label?.name, fromAgent: false, text: '' };
  if (eventName === 'workflow_dispatch') {
    const payload = p.inputs?.payload || '';
    let replay = null;
    let tick = false;
    let previewCheck = null;
    let prodCheck = null;
    let checksFor = null;
    let pushed = null; let contractCard = false; let suite = null;
    try { ({ replay = null, tick = false, previewCheck = null, prodCheck = null, checksFor = null, pushed = null, contractCard = false, suite = null } = JSON.parse(payload) || {}); } catch {}
    if (suite === true || Number(suite?.release) > 0) return { ...base, kind: 'suite', release: Number(suite?.release) || null, number: null, labels: [] }; // the panel's « Suite complète » (#790)
    // Sent by the panel when the number of parallel features goes up, so the new place is used at once.
    if (tick === true) return { ...base, kind: 'tick', number: null, labels: [], fromOwner: false };
    // Sent by the factory itself: open a preview before the recette, or the live site after a merge (see smoke.mjs).
    if (previewCheck?.pr) return { ...base, kind: 'preview-check', check: previewCheck, number: null, labels: [] };
    if (prodCheck?.pr) return { ...base, kind: 'prod-check', check: prodCheck, number: null, labels: [] };
    if (contractCard === true) return { ...base, kind: 'contract-card', number: null, labels: [] }; // the panel's « Mettre ce projet au contrat » (#794)
    // A PR the factory opened itself (its token starts no workflow): its checks are asked for this way.
    if (checksFor) return { ...base, kind: 'pr', event: 'pull_request', action: 'labeled', addedLabel: L.checks, number: Number(checksFor), labels: [L.checks], fromOwner: true };
    // A push the agent of the « GitHub Actions » engine made with the workflow's token (issue #735, see release).
    if (pushed) return { ...base, kind: 'pr', event: 'pull_request', action: 'synchronize', number: Number(pushed), labels: [], fromOwner: true };
    if (replay) return { ...base, kind: 'replay', event: 'issues', action: 'unlabeled', removedLabel: L.running, number: Number(replay), labels: [] };
    return { ...base, kind: 'dispatch', payload, labels: [] };
  }
  // Issue #792: the heartbeat is the factory's wake.yml; an old project trigger's own schedule decides nothing.
  if (eventName === 'schedule') return { ...base, kind: 'schedule', number: null, labels: [], fromOwner: false };
  // Issue #557: the request as GitHub sent it with the event, its notes taken out (an outsider's, whatever the project):
  // a copy is made from this text, not from one its author could change before the relay reads it.
  const snapshotOf = (issue) => {
    if (!issue || issue.pull_request) return undefined;
    const seen = trustBodies(issue, owner);
    return { title: String(seen.title ?? ''), body: String(seen.body ?? '') };
  };
  if (eventName === 'issues') {
    return {
      ...base, kind: 'issue', number: p.issue.number, labels: names(p.issue.labels),
      // An outsider's agent note is not the agent's (issues #557, #816).
      fromAgent: (trustBodies(p.issue, owner)?.body || '').includes(AGENT_MARKER), fromOwner: isOwnerOrApp(p.sender?.login),
      // An issue form with labels sends "opened" and "labeled" together: the "labeled" one must not start it twice.
      openedRecently: now - Date.parse(p.issue.created_at || 0) < 60_000, snapshot: snapshotOf(p.issue),
      // An outsider acting on his own request (opened, closed, reopened): see strangerMessage (issue #732).
      outsiderOwn: !isOwnerOrApp(p.sender?.login) && Boolean(p.issue.user?.login) && p.sender?.login === p.issue.user.login && !trustedAuthor(p.issue, owner),
      ...gesture,
    };
  }
  if (eventName === 'issue_comment') {
    const body = p.comment?.body || '';
    return {
      ...base, kind: p.issue.pull_request ? 'pr' : 'issue', number: p.issue.number, labels: names(p.issue.labels),
      text: body, commentId: p.comment?.id, fromAgent: body.includes(AGENT_MARKER), fromOwner: p.comment?.user?.login === owner,
      fromApp: p.comment?.user?.login === 'claude[bot]',
      snapshot: snapshotOf(p.issue),
    };
  }
  if (eventName === 'pull_request_review') {
    // A bare « Approve » (no text) is an approval ; a review with only inline comments and no text says nothing.
    const body = p.review?.body || (p.review?.state === 'approved' ? 'ok' : '');
    return {
      ...base, kind: 'pr', number: p.pull_request.number, labels: names(p.pull_request.labels),
      text: body, fromAgent: body.includes(AGENT_MARKER), fromOwner: p.review?.user?.login === owner,
      fromApp: p.review?.user?.login === 'claude[bot]',
    };
  }
  if (eventName === 'pull_request') {
    return {
      ...base, kind: 'pr', number: p.pull_request.number, labels: names(p.pull_request.labels),
      merged: Boolean(p.pull_request.merged), headRef: p.pull_request.head?.ref, open: p.pull_request.state === 'open', fromOwner: isOwnerOrApp(p.sender?.login),
      ...gesture,
    };
  }
  return { ...base, kind: 'none', number: null, labels: [], fromOwner: false };
}

// A comment or review written by neither the owner nor the Claude app (the agent writes as one of them): on a public
// project anyone can write one. It decides nothing (decide.mjs), so it takes neither the queue lock (relay.mjs) nor a
// relay pass: the tick does the guard work. Its text is not looked at: the agent's marker can be copied.
// The same for an outsider opening, closing or reopening his own request (issue #732): it is never a factory card
// (only a copy the owner starts is), so it changes nothing a pass would act on. The owner's, the app's or a
// collaborator's events, and anyone's on someone else's issue, still run the pass.
export const strangerMessage = (ev) => (['issue_comment', 'pull_request_review'].includes(ev?.event) && !ev.fromOwner && !ev.fromApp)
  || (ev?.event === 'issues' && ev.outsiderOwn === true)
  || untrustedGesture(ev);

// Issue #817: a label added or removed (#872: a card closed or reopened) by someone who cannot write in the project (one
// who can only triage, on an organisation's project) moves nothing, like a stranger's message: no relay pass at all.
export const labelGesture = (ev) => ['issues', 'pull_request'].includes(ev?.event) && ['labeled', 'unlabeled', 'closed', 'reopened'].includes(ev?.action);
export const untrustedGesture = (ev) => labelGesture(ev) && ev.senderTrusted === false;

// Asks GitHub whether the sender of a label gesture can write (`isTrusted(login)`, which throws when GitHub is down:
// the event is then replayed, never trusted by default).
export async function withSenderTrust(ev, isTrusted) {
  if (!labelGesture(ev) || !ev.sender || ev.senderTrusted !== undefined) return ev;
  return { ...ev, senderTrusted: (await isTrusted(ev.sender)) === true };
}

// Issue #792: a project's own cron (an old trigger the panel has not upgraded yet) decides nothing either: the
// factory's heartbeat (wake.yml) ticks every project.
export const ignoredEvent = (ev) => ev?.kind === 'schedule';

// Whether a build or a bugfix PR wrote its changelog entry (issue #788): null when the project keeps no CHANGELOG on the
// PR's base (nothing expected), or when it could not be read (unknown: nothing said).
async function changelogState(gh, pr, files) {
  if (changelogDone(files)) return true;
  try {
    for (const path of ['CHANGELOG.md', 'docs/CHANGELOG.md']) if (await gh.getContent(path, pr.base?.sha || pr.base?.ref)) return false;
  } catch { /* unknown */ }
  return null;
}

export function eventsPart(ctx) {
  const { gh, repo, config, now, log, sleep, outputs } = ctx; const part = ctx; // `ctx` is shadowed in handleEvent
  const liveLabels = (...a) => ctx.liveLabels(...a);
  const noteWatch = (...a) => ctx.noteWatch(...a);
  const postedCaptures = (...a) => ctx.postedCaptures(...a);
  const inFlight = (...a) => ctx.inFlight(...a);
  const lockFresh = (...a) => ctx.lockFresh(...a);
  const fromFork = (...a) => ctx.fromFork(...a);
  const launch = (...a) => ctx.launch(...a);
  const relaunchOnMessage = (...a) => ctx.relaunchOnMessage(...a);
  const fireOrBlock = (...a) => ctx.fireOrBlock(...a);
  const dequeue = (...a) => ctx.dequeue(...a);
  const mergeDocsPr = (...a) => ctx.mergeDocsPr(...a);
  const mergePr = (...a) => ctx.mergePr(...a);
  const releaseToProduction = (...a) => ctx.releaseToProduction(...a);
  const unstickConflicts = (...a) => ctx.unstickConflicts(...a);
  const dropCard = (...a) => ctx.dropCard(...a);
  const reopenCard = (...a) => ctx.reopenCard(...a);
  const heal = (...a) => ctx.heal(...a);
  const syncIfBehind = (...a) => ctx.syncIfBehind(...a);
  const stuckRetry = (...a) => ctx.stuckRetry(...a);
  const releaseStaleLocks = (...a) => ctx.releaseStaleLocks(...a);
  const closeMerged = (...a) => ctx.closeMerged(...a);
  const deferredMessage = (...a) => ctx.deferredMessage(...a);
  const notifyWaiting = (...a) => ctx.notifyWaiting(...a);
  const takeOver = (...a) => ctx.takeOver(...a);
  const setAsideIfNoted = (...a) => ctx.setAsideIfNoted(...a);
  const cardHeads = (...a) => ctx.cardHeads(...a);

  // The captures table, built from the images the agent pushed on the assets branch (latest folder of the PR) and
  // posted by the factory's own bot (issue #378): on #373 the agent's tool wrote a right table, yet its dark rows
  // reached GitHub as broken links after leaving the agent's environment. Posted once per folder.
  // Never throws but on a rate limit, so that the relay run is retried (a missed post is caught up when checks end).
  // Returns 'posted' (a new table), 'shown' (this folder's table is already there) or null (nothing to show).
  async function postCaptures(n) {
    try { return await postLatestCaptures(n); } catch (e) {
      if (isRateLimited(e)) throw e;
      log(`captures: ${e.message}`);
      return undefined; // unknown: the labels are left as they are
    }
  }
  // Issue #455: the card enters « Captures à valider » only once its captures are visible in the PR. The agent hands
  // the PR over with factory:checks alone; the factory posts the table, then sets factory:visual-review. The rule is a
  // state, not a step: while the latest captures are shown and not validated (no « ok » after them), the card is there,
  // so a label lost on the way (an agent taking it off for a retouch, a failed call) comes back at the next event.
  // An agent that still sets it before any capture is shown has it taken back at once: the card stays in « Contrôles »,
  // and the end of the checks catches the captures up, instead of the card going back from « Captures à valider ».
  // Returns true when it changed a label. A failed call is logged, never thrown but on a rate limit: the hand-over
  // goes on (the next event, or the end of the checks, sets the label right).
  async function showCaptures(n, labels) {
    // The latest captures comment is a table nobody validated yet. An agent's « no screen changed » comment after it
    // means there is nothing (left) to validate: no new « ok » asked for the same old captures.
    const awaitingOk = (comments) => {
      const last = comments.filter(postedCaptures).at(-1);
      return Boolean(last) && !(last.body || '').includes(NO_CHANGE_MARKER) && !visualApproved(comments);
    };
    const res = await postCaptures(n);
    const has = labels.includes(L.visualReview);
    try {
      if (res === 'posted' || res === 'shown') {
        if (has || (res === 'shown' && !awaitingOk((await gh.listComments(n)) || []))) return false;
        await gh.addLabels(n, [L.visualReview]);
        return true;
      }
      if (res === null && has && !((await gh.listComments(n)) || []).some(postedCaptures)) {
        await gh.removeLabel(n, L.visualReview);
        log(`#${n}: no captures shown yet, not in « Captures à valider »`);
        return true;
      }
    } catch (e) {
      if (isRateLimited(e)) throw e;
      log(`captures label of #${n}: ${e.message}`);
    }
    return false;
  }
  async function postLatestCaptures(n) {
    if (!gh.getContent) return null;
    // A missing folder reads as nothing; a rate limit goes up, so that the run is retried. Any other failure is not
    // « nothing to show » (issue #455): the captures may well be there, so the card's labels are left alone.
    const missing = (e) => e?.status === 404 || /-> 404\b/.test(String(e?.message ?? ''));
    let failed = false;
    const soft = (p) => p.catch((e) => { if (isRateLimited(e)) throw e; if (!missing(e)) failed = true; return null; });
    const runs = await soft(gh.getContent(`pr-${n}`, SHOTS_BRANCH));
    if (failed) return undefined;
    const latest = (Array.isArray(runs) ? runs : []).filter((e) => e.type === 'dir').map((e) => e.name).sort().pop();
    if (!latest) return null;
    const dir = `pr-${n}/${latest}`;
    const mark = `<!-- factory-shots-posted: ${dir} -->`;
    const images = await soft(gh.getContent(`${dir}/compare`, SHOTS_BRANCH));
    const files = (Array.isArray(images) ? images : []).filter((e) => e.type === 'file' && e.name.endsWith('.png')).map((e) => e.name);
    if (failed) return undefined;
    if (!files.length) return null;
    // Also skipped when a whole, unbroken table of this folder is already there (posted by an agent not yet given this
    // rule). A table whose dark rows arrived broken (#373) does not count: the factory posts the right one.
    const link = (f) => `![avant · après](https://github.com/${repo}/blob/${SHOTS_BRANCH}/${dir}/compare/${encodeURI(f)}?raw=true)`;
    const whole = (c) => postedCaptures(c) && files.every((f) => c.body.includes(link(f))) && !brokenShotRows(c.body).length;
    if (((await gh.listComments(n)) || []).some((c) => (c.body || '').includes(mark) || whole(c))) return 'shown';
    const meta = await soft(gh.getContent(`${dir}/shots.json`, SHOTS_BRANCH));
    let unchanged = [];
    let setAside = [];
    let framed = false;
    let also = '';
    try {
      const parsed = JSON.parse(Buffer.from(meta.content, 'base64').toString('utf8'));
      unchanged = parsed.unchanged || [];
      // Changed screens the agent set aside, each with its reason (issue #422): named so that the owner can claim one.
      setAside = (parsed.setAside || []).filter((s) => s && typeof s.file === 'string' && typeof s.reason === 'string' && !files.includes(s.file));
      // At least one published image carries red frames (issue #578): say what they are.
      framed = Array.isArray(parsed.framed) && parsed.framed.some((f) => files.includes(f));
      // The other screens sharing the changed element (issue #679).
      also = typeof parsed.also === 'string' ? parsed.also : '';
    } catch { /* an older tool wrote no list: the identical screens are just not named */ }
    const table = markdownTable({ repo, dir, files, unchanged: unchanged.filter((f) => !files.includes(f)), setAside, also });
    await gh.comment(n, say(`${mark}\nLes captures de l'agent (avant à gauche, après à droite), en clair puis en sombre :\n\n${framed ? `${FRAMES_SENTENCE}\n\n` : ''}${table}`));
    log(`captures of #${n} posted from ${dir}`);
    return 'posted';
  }

  // The owner said « ok » to the captures after the last ones were posted: that « ok » is also the recette.
  const visualApproved = (comments) => {
    const shots = comments.map(postedCaptures).lastIndexOf(true);
    return shots >= 0 && comments.map((c) => (c.body || '').includes(VISUAL_OK_MARKER)).lastIndexOf(true) > shots;
  };

  const lastRunningAt = async (n) => {
    const last = ((await gh.listEvents(n)) || []).filter((e) => ['labeled', 'unlabeled'].includes(e.event) && e.label?.name === L.running).pop();
    return last ? Date.parse(last.created_at) : null;
  };

  // A project has previews when something other than GitHub Pages (Vercel, Netlify…) deploys it, or when the
  // Vercel bot already comments. The factory itself, for one, has none: nothing to wait for or to test there. GitHub down
  // is no « none »: the PR would be merged without its recette (the report is replayed).
  async function hasPreviews(prNumber) {
    const envs = ((await gh.recentDeployments?.().catch((e) => { if (isRateLimited(e) || isGitHubDown(e)) throw e; return null; })) || []).map((d) => d.environment);
    if (envs.some((e) => e && e !== 'github-pages')) return true;
    return Boolean(vercelPreview((await gh.listComments(prNumber)) || []));
  }

  async function previewUrl(sha, prNumber, { attempts = 15, delayMs = 20_000 } = {}) {
    for (let i = 0; i < attempts; i++) {
      const deployments = (await gh.deployments(sha).catch(() => [])) || [];
      let ended = 0;
      for (const d of deployments) {
        const statuses = (await gh.deploymentStatuses(d.id)) || [];
        const ok = statuses.find((s) => s.state === 'success');
        if (ok) return siteAddress(ok.environment_url) || siteAddress(ok.target_url);
        // Newest first: a deployment whose last word is a failure will bring no preview (a project's own
        // previews say « aperçu indisponible » that way).
        if (PREVIEW_ENDED.has(statuses[0]?.state)) ended += 1;
      }
      if (deployments.length && ended === deployments.length) return null;
      // Vercel's GitHub app often reports only a commit status plus a comment it keeps up to date.
      const fromComment = vercelPreview((await gh.listComments(prNumber)) || []);
      if (fromComment) return fromComment;
      if (i < attempts - 1) await sleep(delayMs);
    }
    return null;
  }

  // The preview job's wait for the preview (outside the queue lock): the URL the report found, or the one that appears.
  async function previewWait(check) {
    if (!check?.sha) return check?.url || null;
    return check.url || previewUrl(check.sha, check.pr);
  }

  // The open PR of a card that GitHub's refusal of a right blocked (its outage note says so), or null. A PR from a fork
  // is never one: anyone can write that note in its description (issue #339).
  async function outageBlockedPr(ev) {
    const prs = ev.kind === 'pr'
      ? [await gh.getPr(ev.number)]
      : ((await gh.listPulls?.().catch(() => null)) || []).filter((p) => linkedIssue(p.body) === ev.number || branchIssue(p) === ev.number);
    return prs.find((p) => p && p.state !== 'closed' && !fromFork(p) && readOutage(p.body)?.blocked)?.number || null;
  }

  let depth = 0; // handle() calls itself for replays (stale locks, drops): only the outermost call looks around
  async function handle(ev, opts = {}) {
    if (depth === 0) ctx.lockedNow?.clear();
    depth += 1;
    try { return await handleOne(ev, opts, depth === 1); } finally { depth -= 1; }
  }

  async function handleOne(ev, { ownerLogin } = {}, outermost = true) {
    if (strangerMessage(ev)) return { action: { type: 'ignore', reason: "message de quelqu'un d'autre que le propriétaire" }, outputs };
    const result = await handleEvent(ev, { ownerLogin });
    // Issue #674: an agent that stopped without taking off its lock left its card « Un agent travaille » until the next
    // tick (a few a day), the owner's « ok » waiting behind it. Every event now looks for such locks (the tick does it
    // in its guard), after the event itself so that a lock it just took is known.
    if (outermost && !['dispatch', 'preview-check', 'prod-check', 'contract-card', 'suite', 'tick'].includes(ev.kind)) {
      await releaseStaleLocks(ownerLogin, { dispatch: true }).catch((e) => log(`stale locks: ${e.message}`));
    }
    // A PR in conflict with main gets no pull_request event at all: the heartbeat (every 5 minutes, issue #792) looks
    // for a PR stuck that way, and so does the end of every merge (delivery.mjs).
    const own = ['dispatch', 'preview-check', 'prod-check', 'contract-card', 'suite'].includes(ev.kind); // the factory's own runs: nothing else to look at
    const merged = ev.kind === 'pr' && ev.event === 'pull_request' && ev.action === 'closed';
    if (ev.kind === 'tick' || merged) await unstickConflicts().catch((e) => log(`conflicts: ${e.message}`));
    // For the same reason, every event also fills the free places: a feature leaving its questions (« go »), an agent's
    // comment or a label change lets a waiting card start now instead of hours later at the next tick.
    if (!own && result?.action?.type !== 'dequeue') await dequeue().catch((e) => log(`queue check: ${e.message}`));
    // And it brings the project's agent instructions up to the stable version: waiting for the tick left demo-app2
    // a day behind (2026-11-06), its agents still announcing 50 min to 2 h for 20-minute builds.
    if (!own) await syncIfBehind().catch((e) => log(`sync check: ${e.message}`));
    await notifyWaiting();
    return result;
  }

  // Issue #735: the rights level of the agent job, from the stage alone (and the card's phase for a continuation stage).
  // Nothing else of the payload counts: a « level » written in it is ignored. A passing GitHub failure is replayed.
  async function agentLevel(text) {
    let p = {};
    try { p = JSON.parse(text) || {}; } catch { p = {}; }
    const stage = typeof p.stage === 'string' ? p.stage : '';
    if (!Object.hasOwn(STAGE_LEVELS, stage) || STAGE_LEVELS[stage] !== 'phase') return levelOf(stage);
    const n = Number(p.pr || p.issue);
    if (!Number.isInteger(n) || n <= 0) return levelOf(stage, [], Boolean(p.pr));
    try {
      return levelOf(stage, await liveLabels(n), Boolean(p.pr));
    } catch (e) {
      if (isRateLimited(e) || isGitHubDown(e)) throw e;
      log(`agent level of #${n}: ${e.message}`);
      return levelOf('');
    }
  }

  async function handleEvent(ev, { ownerLogin } = {}) {
    if (ev.kind === 'dispatch') {
      // A « Run workflow » with no payload: nothing to give the agent, so no agent job.
      if (!ev.payload) return { action: { type: 'ignore', reason: 'rien à lancer' }, outputs };
      outputs.agent = 'true';
      outputs.payload = toJobOutput(ev.payload); // hex, see job-output.mjs
      outputs.agentLevel = await agentLevel(ev.payload);
      outputs.heads = await cardHeads(ev.payload);
      return { action: { type: 'agent' }, outputs };
    }
    if (ev.kind === 'suite') { await part.startSuite({ release: ev.release || null }); return { action: { type: 'suite' }, outputs }; }
    if (ev.kind === 'contract-card') { await part.ensureContractCard(); return { action: { type: 'contract-card' }, outputs }; }
    if (ev.kind === 'preview-check' || ev.kind === 'prod-check') {
      const which = ev.kind === 'preview-check' ? 'preview' : 'production';
      outputs[which] = toJobOutput(JSON.stringify(ev.check));
      outputs[`${which}Sha`] = String(ev.check?.sha || '');
      // Issue #370: a « Mise en production » always reaches the production job, so it is closed even when no
      // deployment is ever observed (the button would otherwise stay greyed forever).
      if (ev.kind === 'prod-check' && ev.check?.release?.issue) outputs.releaseIssue = String(ev.check.release.issue);
      return { action: { type: ev.kind }, outputs };
    }
    const ctx = { inFlight: 0, lockFresh: false };
    // The panel's « Ok » for a PR, written on its issue because the panel's token cannot comment on PRs: handled as
    // if written on the PR. Only the owner's, and only for the PR that really delivers this issue.
    const fwd = ev.event === 'issue_comment' && ev.kind === 'issue' && ev.fromOwner && !ev.fromAgent ? forwardedAnswer(ev.text) : null;
    if (fwd) {
      const pr = await gh.getPr(fwd.pr);
      if (pr && prIssue(pr) === ev.number) {
        log(`panel answer on #${ev.number} applied to PR #${fwd.pr}`);
        ev = { ...ev, kind: 'pr', number: fwd.pr, text: fwd.text, commentId: undefined };
      } else return { action: { type: 'ignore', reason: `réponse pour une PR #${fwd.pr} qui ne livre pas #${ev.number}` }, outputs };
    }
    if (ev.kind === 'replay') {
      const issue = await gh.getIssue(ev.number);
      ev = { ...ev, kind: issue?.pull_request ? 'pr' : 'issue' };
    }
    // A request opened by an outsider (issues #557, #816): the owner's word there starts a copy.
    let outsider = false;
    let liveBody = '';
    if (ev.kind !== 'none' && ev.number) {
      const live = await gh.getIssue(ev.number);
      liveBody = live?.body || '';
      outsider = ev.kind === 'issue' && live?.untrusted === true;
      ev = { ...ev, labels: names(live?.labels), closed: live?.state === 'closed', ...(live && ev.kind === 'pr' ? { open: live.state === 'open', merged: live.pull_request?.merged_at || null } : {}) }; // webhook labels can be stale
      ctx.lockFresh = await lockFresh(ev.number, ev.labels);
      ctx.inFlight = await inFlight(null, ev.kind === 'issue' ? ev.number : null);
    }
    // Issue #817: at the end of a run, a label that closes the card or starts its build counts only when the last one
    // who added it may move the card (one who can only triage could add it ahead and let the run's end do the rest).
    if (ev.number && ev.action === 'unlabeled' && ev.removedLabel === L.running) {
      for (const l of [L.close, L.autoGo]) {
        if (ev.labels.includes(l) && !(await labelTrusted(gh, repo, ev.number, l))) {
          log(`#${ev.number}: ${l} was not added by someone who may move the card, left aside`);
          ev = { ...ev, labels: ev.labels.filter((x) => x !== l) };
        }
      }
    }
    // The agent stopped itself on Claude's plan limit (issue #633): its card is set aside for the pause, nothing else.
    if (ev.number && ev.action === 'unlabeled' && ev.removedLabel === L.running && !ev.labels.includes(L.running) && (await setAsideIfNoted(ev.number))) {
      return { action: { type: 'plan-limit', reason: 'limite du forfait atteinte : carte mise de côté' }, outputs };
    }
    // Captures to validate: the factory posts their table itself (issue #378), whatever PR event comes first, once the
    // agent handed the PR over; then only the card enters « Captures à valider » (issue #455).
    if (ev.kind === 'pr' && ev.event === 'pull_request' && ev.fromOwner && ev.open !== false && [L.visualReview, L.checks].some((l) => ev.labels.includes(l))) {
      if (await showCaptures(ev.number, ev.labels)) ev = { ...ev, labels: await liveLabels(ev.number) };
    }
    // The board's « Mise en production » (issue #294): an issue the owner opens with L.production, or with the marker at
    // the very start of its body (issue #661: the label set at creation made a second, « skipped » Factory run).
    if (ev.kind === 'issue' && ev.event === 'issues' && ev.action === 'opened' && (ev.labels.includes(L.production) || startsWithMarker(liveBody, PRODUCTION_MARKER))) {
      if (ev.closed) return { action: { type: 'ignore', reason: 'demande de mise en production déjà traitée' }, outputs };
      if (!ev.fromOwner) return { action: { type: 'ignore', reason: 'mise en production demandée par un autre que le propriétaire' }, outputs };
      // The board files the request under this label; set with the relay's token, it starts no workflow.
      if (!ev.labels.includes(L.production)) {
        await gh.addLabels(ev.number, [L.production]);
        ev = { ...ev, labels: [...ev.labels, L.production] };
      }
      await releaseToProduction(ev.number);
      return { action: { type: 'release' }, outputs };
    }
    const isComment = ev.event === 'issue_comment' || ev.event === 'pull_request_review';
    if (isComment && !ctx.lockFresh && ev.labels.includes(L.pending) && ev.fromOwner && !ev.fromAgent) {
      // The lock expired without a release: handle the deferred messages together with this one.
      const text = await deferredMessage(ev.number, ownerLogin, ev.kind === 'pr');
      await gh.removeLabel(ev.number, L.pending);
      ev = { ...ev, text: text || ev.text, labels: ev.labels.filter((l) => l !== L.pending) };
    }
    let action = decide(ev, config, ctx);
    log(`decision: ${action.type}${action.stage ? ` ${action.stage}` : ''} (${action.reason || ''})`);
    const n = ev.number;
    let said = ev.text;
    // The owner's own word or gesture (a message, a label, a request he opens): not the agent's end of run, whose
    // unlabeled event also comes as the owner's.
    const ownerGesture = (ev.event === 'issue_comment' && ev.action === 'created') || (ev.event === 'issues' && ['labeled', 'opened'].includes(ev.action));
    let ownerSaid = Boolean(ev.fromOwner && !ev.fromAgent && ownerGesture);
    // A PR that was not waiting for the owner (checks, fix) goes with the resumed run: at its end, the PR is at no step
    // and its checks start again.
    let reopenedPr = null;
    if (action.type === 'reopen') {
      ({ stepless: reopenedPr } = await reopenCard(n));
      ev = { ...ev, closed: false, labels: await liveLabels(n) };
      action = decide(ev, config, { ...ctx, inFlight: await inFlight() });
      log(`after reopening: ${action.type}${action.stage ? ` ${action.stage}` : ''}`);
    }
    if (action.type === 'replay') {
      await gh.removeLabel(n, L.pending);
      // The agent wanted to close by itself, but the owner wrote meanwhile: his message wins, the card stays open.
      if (closeReason(await liveLabels(n))) for (const l of [L.close, ...CLOSE_REASONS]) await gh.removeLabel(n, l);
      const text = await deferredMessage(n, ownerLogin, ev.kind === 'pr');
      if (!text) return { action, outputs };
      const replayed = { ...ev, event: 'issue_comment', action: 'created', text, fromOwner: true, fromAgent: false, labels: await liveLabels(n) };
      action = decide(replayed, config, { ...ctx, lockFresh: false, inFlight: await inFlight() });
      said = text;
      ownerSaid = true;
      log(`replayed decision: ${action.type}${action.stage ? ` ${action.stage}` : ''}`);
    }
    if (outsider && ownerSaid && ['fire', 'queue'].includes(action.type)) {
      const taken = await takeOver(n, { message: said, ownerLogin, snapshot: ev.snapshot });
      if (taken) return { action: taken, outputs };
      // No copy (a closed request, one gone, or one with no kind of request): an outsider's request never starts
      // anything itself, not even a question's answer.
      log('outsider request not taken over: nothing is started');
      if (ev.closed) await gh.comment(n, say(CLOSED_TOLD));
      return { action: { type: 'ignore', reason: ev.closed ? "demande d'un inconnu fermée" : "demande d'un inconnu sans type de demande : pas de copie" }, outputs };
    }
    if (await relaunchOnMessage(ev, action, said)) return { action: { type: 'relaunch', reason: 'lancement en attente : relancé tout de suite' }, outputs };
    // A card blocked by a long outage: « réessaie » relaunches the checks, there is nothing for the agent to do.
    // Also when the factory is full (the checks need no place) and when he writes it on the PR itself.
    // The PR itself has no factory label left once blocked: the owner's message there is otherwise ignored.
    // Only a short message there (« réessaie », « relance stp »): a change request must not be dropped.
    const ownerOnPr = ev.kind === 'pr' && String(said || '').trim().split(/\s+/).length <= 3 && ev.fromOwner && !ev.fromAgent && !ctx.lockFresh && ['fire', 'ignore'].includes(action.type);
    const resuming = ownerOnPr || (action.type === 'fire' && action.stage === 'resume') || (action.type === 'queue' && action.add?.includes(L.resumeQueued));
    if (resuming && isRetry(said)) {
      const blockedPr = await outageBlockedPr(ev);
      if (blockedPr) action = { type: 'outage-retry', pr: blockedPr, reason: 'droit rendu : on relance les contrôles' };
    }
    // A card the stuck-card detector turned red (issue #792): « réessaie » starts its step again, whatever its labels.
    // Not a red card: the message goes the usual way.
    // Only a short message (« réessaie », « relance stp »): a change request that says « relance » goes the usual way.
    if (action.type !== 'outage-retry' && ev.fromOwner && !ev.fromAgent && ['issue', 'pr'].includes(ev.kind) && isRetry(said) && !ctx.lockFresh
      && String(said || '').trim().split(/\s+/).length <= 4
      && await stuckRetry(n, ownerLogin)) {
      return { action: { type: 'stuck-retry', reason: 'carte bloquée : on relance son étape' }, outputs };
    }
    // A « Mise en production » request is blocked only by its live-site check (issue #754): only « réessaie » acts on
    // it. Any other answer is left alone, as before that block existed: there is no code for an agent to resume.
    if (ev.kind === 'issue' && action.type === 'fire' && action.stage === 'resume' && (ev.labels || []).includes(L.production)) {
      action = { type: 'ignore', reason: 'issue hors factory' };
    }
    // A finished card (merged, closed) never starts over: a message written during its last run, or afterwards,
    // would otherwise send a closed issue back to grilling.
    if (action.type === 'fire' && ev.kind === 'issue' && ev.closed && action.stage !== 'question') {
      log('closed issue: nothing is started');
      await gh.comment(n, say(CLOSED_TOLD));
      return { action: { type: 'ignore', reason: 'issue fermée' }, outputs };
    }
    // A PR closed by hand (GitHub's button keeps its labels): a later « ok » or remark must not merge it or start
    // an agent on it. Only « fermer » (drop) still tidies up.
    // Except the replay of an « ok » whose merge went through just before GitHub went down (issue #490): the PR is
    // merged, the end of its delivery is done now (mergePr does not merge it again).
    // Within a day of the merge, as the tick replays nothing older: an old merged PR never starts its delivery again.
    const mergedOk = Boolean(ev.merged) && now() - Date.parse(ev.merged) < 24 * 3600_000 && action.type === 'merge';
    if (ev.kind === 'pr' && ev.closed && ev.event !== 'pull_request' && !['ignore', 'drop'].includes(action.type) && !mergedOk) {
      log('closed PR: nothing is started');
      if (ev.fromOwner && ev.text) await gh.comment(n, say("Cette PR est fermée, donc je ne relance rien ici. Si votre message demande un changement, ouvrez une nouvelle demande depuis le tableau."));
      return { action: { type: 'ignore', reason: 'PR fermée' }, outputs };
    }
    const applyLabels = async () => {
      for (const l of action.remove || []) await gh.removeLabel(n, l);
      if (action.add?.length) await gh.addLabels(n, action.add);
    };
    switch (action.type) {
      case 'fire': {
        const pr = ev.kind === 'pr' ? await gh.getPr(n) : null;
        const issue = pr ? prIssue(pr) : n;
        // The labels move only once the agent really started (now, or at its relaunch).
        // A blocked PR is often blocked on its issue too: the owner's answer unblocks both.
        // `auto`: the build that starts by itself once a spec is published without validation (decide's autoGo, on
        // the spec agent's end of run): held during a plan limit pause. Every owner message or gesture still launches.
        const auto = ev.action === 'unlabeled' && (action.remove || []).includes(L.autoGo);
        await launch({ stage: action.stage, issue, pr: pr ? n : reopenedPr, owner: true, auto, then: { labels: [
          { n, add: action.add || [], remove: action.remove || [] },
          ...(pr && issue && action.remove?.includes(L.blocked) ? [{ n: issue, remove: [L.blocked] }] : []),
        ] } });
        break;
      }
      case 'defer':
        await applyLabels();
        if (ev.commentId) await gh.react(ev.commentId, 'eyes').catch(() => {});
        break;
      case 'queue':
        await applyLabels();
        await gh.comment(n, say(`C'est noté. ${config.maxParallel} feature(s) sont déjà en construction, c'est le maximum réglé pour ce projet : celle-ci est en file d'attente et démarrera toute seule dès qu'une place se libère.`));
        break;
      case 'checks':
        // Issue #790: one checks pass per code version; a push of the factory's own files keeps a green PR green.
        if (ev.action === 'synchronize' && config.stages.checks) {
          const pr = await gh.getPr(n);
          if (await stillGreen(gh, pr, log)) {
            if (readChecked(pr.body)?.sha !== pr.head.sha) await gh.updateIssue(n, { body: writeChecked(pr.body, { sha: pr.head.sha }) });
            log(`PR #${n}: only the factory's files changed since its green checks, still green`);
            return { action: { type: 'ignore', reason: 'mise à jour des fichiers de la factory : contrôles déjà verts' }, outputs };
          }
        }
        await applyLabels();
        if (!config.stages.checks) {
          await report({ result: 'success', pr: n });
        } else {
          outputs.checks = 'true';
          outputs.pr = String(n);
        }
        break;
      case 'visual-ok': {
        // The captures' label goes last (issue #732): a run stopped half-way by GitHub is replayed by the tick, and the
        // replay must still read the PR as waiting for the captures, or it is no longer the factory's.
        const pr = await gh.getPr(n);
        const labels = await liveLabels(n);
        // A replay: this « ok » was already noted (its checks may then have been asked for, never started).
        const again = visualApproved((await gh.listComments(n)) || []);
        const running = labels.includes(L.checks) || labels.includes(L.fixing);
        // The factory's own green checks on this head (its note, issue #790), never a project job that is also called « checks »
        // (review #865).
        const green = !running && config.stages.checks && Boolean(pr?.head?.sha) && (await stillGreen(gh, pr, log, (e) => isRateLimited(e) || isGitHubDown(e)));
        if (!again) {
          await gh.comment(n, `${VISUAL_OK_MARKER}\n${say(green || !config.stages.checks
            ? 'Captures validées ✅.'
            : 'Captures validées ✅. Je mets en ligne dès que les contrôles automatiques sont verts, sans vous redemander.')}`);
        }
        if (green) {
          await report({ result: 'success', pr: n, sha: pr.head.sha });
        } else if (!running || (again && labels.includes(L.checks))) {
          if (!running) await gh.addLabels(n, [L.checks]);
          if (!config.stages.checks) await report({ result: 'success', pr: n });
          else { outputs.checks = 'true'; outputs.pr = String(n); }
        }
        // Past a merge, nothing replays the decision: tried again in place.
        await inPlace({ sleep, log }, `#${n} captures validated`, applyLabels);
        break;
      }
      case 'merge': {
        // Issue #828: « ok » merges, pinned, only the version its green checks saw (stillGreen); else checks first. The
        // recette's label goes last: a run stopped half-way is replayed by the tick as this same « ok ».
        const pr = await gh.getPr(n);
        const merged = Boolean(pr?.merged || pr?.merged_at);
        if (!config.stages.checks || !pr || merged || (await stillGreen(gh, pr, log, (e) => isRateLimited(e) || isGitHubDown(e)))) { await mergePr(n, merged ? undefined : pr?.head?.sha); break; }
        await gh.addLabels(n, [L.checks]);
        await gh.comment(n, say("Les contrôles automatiques n'ont pas tourné sur la toute dernière version de cette modification : je ne la mets pas en ligne sans eux. Ils repartent maintenant, et la suite reprend dès qu'ils sont verts."));
        await gh.removeLabel(n, L.acceptance);
        Object.assign(outputs, { checks: 'true', pr: String(n) });
        break;
      }
      case 'drop':
        await dropCard(n, ownerLogin);
        break;
      case 'docs-merge':
        await mergeDocsPr(n);
        break;
      case 'outage-retry': {
        const pr = await gh.getPr(action.pr);
        if (!pr) { log(`outage retry: PR #${action.pr} no longer exists`); break; }
        const issue = linkedIssue(pr.body) || branchIssue(pr);
        for (const k of new Set([n, action.pr, issue].filter(Boolean))) await gh.removeLabel(k, L.blocked);
        await gh.updateIssue(action.pr, { body: writeOutage(pr.body, null) }); // a fresh schedule if it fails again
        await gh.addLabels(action.pr, [L.checks]);
        await gh.comment(n, say("C'est noté : je relance les contrôles automatiques."));
        outputs.checks = 'true';
        outputs.pr = String(action.pr);
        break;
      }
      case 'dequeue': {
        if (ev.kind === 'tick') await heal(ownerLogin).catch((e) => log(`guard: ${e.message}`));
        // A PR merged by hand (not by the factory): its issue kept factory:building and held a place until the next
        // tick, hours later (demo-app2 #56, 2026-11-06). Tidy it now, before the places are counted.
        let freed = ev.kind === 'issue' ? n : null;
        if (ev.kind === 'pr' && ev.event === 'pull_request' && ev.action === 'closed') {
          const pr = await gh.getPr(n);
          if (pr?.merged_at) {
            for (const l of [L.acceptance, L.checks, L.fixing, L.visualReview, L.running, L.blocked]) if (ev.labels.includes(l)) await gh.removeLabel(n, l);
            await closeMerged([pr]).catch((e) => log(`close after merge: ${e.message}`));
            freed = prIssue(pr);
          }
        }
        await dequeue({ freed });
        break;
      }
      default:
        break;
    }
    // A PR just opened: its card gives up its place, so the next queued card starts now rather than at the tick.
    if (ev.kind === 'pr' && ev.event === 'pull_request' && ev.action === 'opened' && action.type !== 'dequeue') {
      const built = prIssue(await gh.getPr(n));
      if (built) await dequeue({ freed: built }).catch((e) => log(`dequeue after PR: ${e.message}`));
    }
    return { action, outputs };
  }

  // Posts (or refreshes) the PR's « Fabrication » comment from the journal the hook wrote on the branch; its alerts
  // stay there (issue #788: no label, no catch-up run). `captures`: changed screens shown (true/false) or unknown (null).
  // `light` (issue #907): the checks ran on text only, said in one line.
  async function fabrication(prNumber, pr, { captures = null, prFiles = null, light = false } = {}) {
    // Only the journal files this PR adds or changes: older runs already merged into main are not this PR's.
    const changed = (prFiles || (await gh.listPrFiles(prNumber)) || []).filter((f) => f.status !== 'removed');
    const files = changed.map((f) => f.filename);
    const texts = [];
    for (const path of files.filter((f) => /^\.factory\/journal\/[^/]+\.jsonl$/.test(f))) {
      const file = await gh.getContent(path, pr.head.sha);
      if (file?.content) texts.push(Buffer.from(file.content, 'base64').toString('utf8'));
    }
    const runs = parseJournal(texts);
    const changelog = runs.some((r) => ['build', 'bugfix'].includes(r.stage)) ? await changelogState(gh, pr, files) : null;
    const { body } = summarize(runs, { stages: config.stages, ui: uiChanged(changed), small: smallChange(changed), changelog, captures });
    const mine = ((await gh.listComments(prNumber)) || []).find((c) => (c.body || '').includes(FABRICATION_MARKER));
    const text = say(light ? `${body}\n\n${LIGHT_LINE}` : body);
    if (mine) await gh.updateComment(mine.id, text); else await gh.comment(prNumber, text);
    return { ui: uiChanged(changed) };
  }

  // Unstable checks (issue #706): one message each on the PR, and a bug issue that makes the check reliable (a line
  // added to the one already open for it). A report replayed for the same run says nothing twice.
  async function tellFlaky(pr, labels, { runId, proceeds }) {
    const prNumber = pr.number;
    const request = prIssue(pr) || prNumber;
    const url = runId ? `https://github.com/${repo}/actions/runs/${runId}` : null;
    const comments = (await gh.listComments(prNumber)) || [];
    for (const label of labels) {
      const seen = flakySeenMark(runId, label);
      if (comments.some((c) => (c.body || '').includes(seen))) continue;
      let issue = null;
      let existing = false;
      let noted = false;
      try {
        const found = ((await gh.listOpenIssues()) || []).find((i) => !i.pull_request && names(i.labels).includes(L.bug) && String(i.body || '').includes(flakyIssueMark(label)));
        if (found) {
          // The issue exists whatever happens to the line: the PR message names it even when the line was refused.
          issue = found.number;
          existing = true;
          await gh.comment(found.number, say(flakySeenLine({ request, url })));
          noted = true;
        } else {
          ({ number: issue } = await gh.createIssue(flakyTitle(label), flakyIssueBody({ label, request, url }), [L.bug, L.kept]));
          await handle({ kind: 'issue', event: 'issues', action: 'opened', number: issue, labels: [L.bug, L.kept], fromOwner: true, fromAgent: false, openedRecently: false })
            .catch((e) => log(`unstable check issue #${issue}: ${e.message}`));
        }
      } catch (e) {
        if (isRateLimited(e)) throw e;
        log(`unstable check « ${label} »: ${e.message}`);
        if (!existing) issue = null;
      }
      await gh.comment(prNumber, `${seen}\n${say(flakyMessage({ label, issue, existing, noted, opened: Boolean(issue) && !existing, proceeds, url }))}`);
    }
  }

  // `preview`: the result of the preview check ({ result: passed|failed|skipped, url }) when this report follows it.
  // `transient`: the checks failed on a passing outage (network, GitHub), not on the code (issue #213); 'server' when the
  // project's own machine was away (a check that only runs there).
  // `flaky`: labels of the checks red on the first pass and green on the relance (issue #706).
  // `timedOut`: the checks job says a step hit its time limit (only believed with a `failure` result).
  // `queued`: when the checks job began (seconds), before its wait for the machine; `started` - `queued` is that wait.
  async function report(args) {
    const call = { answers: false };
    await reportStep(args, call);
    // The preview check this report answers is forgotten only once the card has moved (issue #732): a run stopped
    // half-way leaves the note (the stuck-card detector watches a card that no longer moves).
    if (!call.answers) return;
    const body = (await gh.getPr(args.pr))?.body;
    if (readWatch(body)) await gh.updateIssue(args.pr, { body: writeWatch(body, null) });
  }
  async function reportStep({ result, pr: prNumber, runId, sha, started = null, queued = null, now: nowMs = now(), preview = null, transient = false, flaky = [], timedOut: hitLimit = false, base = null, conflict = false, secrets = [], light = false }, call) {
    let pr = await gh.getPr(prNumber);
    if (!pr) return log(`report: PR #${prNumber} no longer exists`);
    // A PR from a fork is never the factory's: none of the notes in its description is read, nothing is merged.
    if (fromFork(pr)) return log(`report: PR #${prNumber} comes from a fork, left alone`);
    if (sha && pr.head.sha !== sha) return log('stale report: the PR changed since these checks ran');
    // A report replayed by the heartbeat after GitHub stopped it (issue #792) may come once the PR is merged or closed:
    // nothing more to do (a second « fusionné » otherwise).
    if (pr.state === 'closed' && !preview) return log('stale report: the PR is closed');
    // Same commit but cancelled: the checks hit their time limit (a hung test). Treat it as red, with its reason.
    if (result === 'cancelled' && !sha) return log('checks cancelled before they started: nothing to report');
    // A newer checks run on the same commit cancels the older one (two events asked for checks). Only a run that
    // reached the time limit is a hung test; a cancelled run that stopped early leaves the report to the newer run.
    // A run cancelled without a known start time never got going: it was replaced too.
    if (result === 'cancelled' && !(started && nowMs - started * 1000 >= checksTimeoutMs(config.checksMinutes))) {
      return log('checks replaced by a newer run on the same commit: it reports instead');
    }
    // An agent was sent on the PR after these checks started (a branch update after a conflict, a fix): new code is
    // coming and its own checks will decide. Merging now raced the update and blocked the card (atlasnord #382).
    // The agent hands the PR back with factory:checks when it is done: from then on a report counts again.
    const live = await liveLabels(prNumber);
    if (live.includes(L.fixing) && !live.includes(L.checks)) return log('stale report: an agent is changing the PR, its own checks will report');
    // A preview report for a PR no longer waiting for it (closed, or past its checks with no check noted) comes late:
    // the slow first run of a check the tick started again, or a duplicate. It must not move the card twice (#396).
    if (preview && (pr.state === 'closed' || (!readWatch(pr.body) && !live.includes(L.checks)))) return log('stale preview report: the PR no longer waits for it');
    // Its check blocked after 3 tries (issue #754): the owner's « réessaie » starts it again.
    if (preview && readWatch(pr.body)?.blocked) return log('stale preview report: its check is blocked, waiting for « réessaie »');
    // A report answers the preview check the PR waited for, or starts its cycle again: the note is cleared (issue #396).
    // The preview's own report clears it once done (see report).
    if (preview && readWatch(pr.body)) call.answers = true;
    else if (readWatch(pr.body)) {
      pr = { ...pr, body: writeWatch(pr.body, null) };
      await gh.updateIssue(prNumber, { body: pr.body });
    }
    const timedOut = result === 'cancelled' || (result === 'failure' && hitLimit);
    if (timedOut) result = 'failure';
    // An outage only delays the same checks: they are retried and the pass goes on, the reason stays on the card.
    if (!conflict && result === 'failure' && transient && !timedOut) return onOutage(pr, nowMs, transient);
    // The PR could not be merged with its target branch for the checks: not red, the branch update is sent (#706).
    if (conflict) {
      log(`checks: PR #${prNumber} is in conflict with its target branch, its branch is updated`);
      await unstickConflicts();
      return;
    }
    // Any other result ends the outage: a later one is replayed once again.
    if (readOutage(pr.body)) {
      pr = { ...pr, body: writeOutage(pr.body, null) };
      await gh.updateIssue(prNumber, { body: pr.body });
    }
    // Green checks note the head commit they ran on (issue #790, stillGreen): one checks pass per code version.
    if (result === 'success' && base && sha && readChecked(pr.body)?.sha !== sha) {
      pr = { ...pr, body: writeChecked(pr.body, { sha }) };
      await gh.updateIssue(prNumber, { body: pr.body });
    }
    // A documentation PR (issue #907): merged once green, left with a word when red; never its card's path (no agent,
    // no recette, its issue is still in its questions).
    if (isDocsBranch(pr.head?.ref)) {
      if (result === 'success') return mergeDocsPr(prNumber, { green: sha || pr.head.sha });
      await gh.removeLabel(prNumber, L.checks);
      await gh.comment(prNumber, say("Les contrôles automatiques ne passent pas sur ces documents (glossaire et décisions) : ils restent en attente, sans être ajoutés au projet. Rien n'est cassé : le projet continue sans eux pour l'instant."));
      return;
    }
    if (flaky?.length) await tellFlaky(pr, flaky, { runId, proceeds: result === 'success' });
    const issueNumber = prIssue(pr);
    // The factory's own undo of a broken delivery: no agent built it, there are no captures to show.
    const reverting = String(pr.body || '').includes(REVERT_MARKER);
    // Green checks on a visible change: captures pushed but never posted are posted now (issue #455), and the
    // « Fabrication » says whether any were shown; the PR goes on either way (issue #788). Unreadable files: no change.
    let prFiles = null;
    // Read twice at most: a PR that raises the engine's ceiling must never merge alone on a failed read (issue #801).
    for (let k = 0; k < 2 && !prFiles; k++) try { prFiles = (await gh.listPrFiles(prNumber)) || []; } catch (e) { log(`fabrication: ${e.message}`); }
    const ui = Boolean(prFiles) && uiChanged(prFiles.filter((f) => f.status !== 'removed'));
    let captures = null;
    if (result === 'success' && ui && config.stages.screenshots !== false && !reverting) {
      await showCaptures(prNumber, live);
      captures = ((await gh.listComments(prNumber)) || []).some(postedCaptures);
    }
    if (prFiles) try { await fabrication(prNumber, pr, { captures, prFiles, light }); } catch (e) { log(`fabrication: ${e.message}`); }
    const issue = issueNumber ? await gh.getIssue(issueNumber) : null;
    // A bug fix, or the factory undoing a broken delivery, goes live without a recette.
    const isBug = names(issue?.labels).includes(L.bug) || reverting;
    const comments = (await gh.listComments(prNumber)) || [];
    const lastReset = comments.map((c) => (c.body || '').includes(CHECKS_RESET_MARKER)).lastIndexOf(true);
    const failures = comments.slice(lastReset + 1).filter((c) => (c.body || '').includes(CHECKS_FAILED_MARKER)).length;
    // A PR that grows the engine (issue #801): it raises the ceiling, or says it adds a setting or a mechanism. Files that
    // stay unreadable: it waits for the owner's « ok » all the same, never merged alone on a doubt.
    const grows = !reverting && (String(pr.body || '').includes(ENGINE_GROWS_MARKER) || (!prFiles && Boolean(gh.listPrFiles)) || Boolean(prFiles?.some((f) => f.filename === CEILING_FILE)));
    const next = afterChecks({ result, isBug, acceptanceOn: config.stages.acceptance, failures, maxLoops: config.review.maxLoops, grows });
    log(`checks ${result} -> ${next}`);
    if (next === 'merge') return mergePr(prNumber, pr.head.sha);
    // Captures already approved (their label goes last, see visual-ok) are no longer waiting for the owner.
    const inVisual = next === 'acceptance' && (await liveLabels(prNumber)).includes(L.visualReview) && !visualApproved(comments);
    // Nothing the owner can see or try (the agent said so, and no screen changed): no recette, no alert (owner's rule).
    if (next === 'acceptance' && !grows && !inVisual && !ui && String(pr.body || '').includes(NOTHING_TO_TEST_MARKER)) {
      await gh.comment(prNumber, say("Les contrôles automatiques sont tous verts ✅\n\nRien ne change à l'écran ni dans l'usage de l'appli, il n'y a donc rien à tester : je mets en ligne directement."));
      return mergePr(prNumber, pr.head.sha);
    }
    // Before the owner is given a preview, the factory opens it and replays the user journeys on it, in a separate
    // run (a browser and the project's tests are needed): a broken or empty preview goes back to the agent instead.
    // The preview can take minutes to appear: it is looked for once here, then waited for by the preview job, outside
    // the queue lock, so that no decision waits behind it (issue #212). Its report comes back with what it found.
    const previews = next === 'acceptance' && config.checks?.preview === true && (preview ? true : await hasPreviews(prNumber)); // switch off by default (#790)
    if (previews && !preview) {
      const url = await previewUrl(pr.head.sha, prNumber, { attempts: 1 });
      const ref = (await gh.getRepo())?.default_branch || 'main';
      // Noted first: a check whose run dies before reporting is started again by the tick (issue #396).
      await noteWatch(prNumber, { kind: 'preview', sha: pr.head.sha, at: now(), tries: 0 }, pr.body);
      await gh.dispatch(PROJECT_WORKFLOW, ref, { payload: JSON.stringify({ previewCheck: { pr: prNumber, sha: pr.head.sha, ...(url ? { url } : {}) } }) });
      log(url ? `preview check started on ${url}` : 'preview check started: it waits for the preview');
      return;
    }
    if (preview?.result === 'failed') {
      if (failures >= config.review.maxLoops) return blockOnRed(prNumber, issueNumber);
      const link = preview.runId ? ` ([détail](https://github.com/${repo}/actions/runs/${preview.runId}))` : '';
      await fireOrBlock({ stage: 'fix-checks', issue: issueNumber, pr: prNumber, extra: { preview: preview.url, previewProblem: preview.detail || null, checksRun: preview.runId || null }, why: 'La preview ne marche pas', then: {
        labels: [{ n: prNumber, remove: [L.checks], add: [L.fixing] }],
        comments: [{ n: prNumber, body: `${CHECKS_FAILED_MARKER}\n${say(`Avant de vous la donner, j'ai ouvert la preview : ${preview.detail || 'quelque chose ne marche pas'}${link}. L'agent corrige (tentative ${failures + 1} sur ${config.review.maxLoops}), rien à faire de votre côté.`)}` }],
      } });
      return;
    }
    const knownUrl = preview?.url || null;
    if (inVisual) {
      // The checks ran while the owner looks at the captures: give him the preview, his « ok » will put it live.
      const url = knownUrl;
      for (const l of [L.checks, L.fixing]) await gh.removeLabel(prNumber, l);
      const where = url ? `\n\nVous pouvez aussi tester la nouvelle version ici : ${url}` : '';
      await gh.comment(prNumber, say(`Les contrôles automatiques sont tous verts ✅${where}\n\nRépondez « ok » pour mettre en ligne directement, ou dites-moi ce qu'il faut retoucher.`));
      return;
    }
    // The owner's « ok » on the captures is their « ok » on a PR that grows the engine too (issue #801).
    if (next === 'acceptance' && visualApproved(comments)) {
      await gh.comment(prNumber, say('Les contrôles automatiques sont tous verts ✅ et vous avez validé les captures : je mets en ligne.'));
      return mergePr(prNumber, pr.head.sha);
    }
    if (next === 'acceptance' && grows && !previews) {
      for (const l of [L.checks, L.fixing]) await gh.removeLabel(prNumber, l);
      await gh.addLabels(prNumber, [L.acceptance]);
      await gh.comment(prNumber, say("Les contrôles automatiques sont tous verts ✅\n\nCette modification agrandit la factory (elle relève son plafond, ou ajoute un réglage ou un mécanisme) : elle attend votre accord. Lisez sa partie « Ajouts / retraits / effet sur la durée », puis répondez « ok » pour la mettre en ligne, ou dites-moi ce qu'il faut changer."));
      return;
    }
    if (next === 'acceptance') {
      // No preview, nothing to try: the spec and any captures were already validated, so it goes live (owner's rule).
      if (!previews) {
        await gh.comment(prNumber, say("Les contrôles automatiques sont tous verts ✅\n\nCe projet n'a pas de preview à tester et vous avez déjà validé la spec (et les captures s'il y en avait) : je mets en ligne directement."));
        return mergePr(prNumber, pr.head.sha);
      }
      // The card moves to « Testez la preview » only with the message.
      const url = knownUrl;
      for (const l of [L.checks, L.fixing]) await gh.removeLabel(prNumber, l);
      await gh.addLabels(prNumber, [L.acceptance]);
      const where = url
        ? `Vous pouvez tester la nouvelle version ici : ${url}`
        : "Je n'ai pas trouvé de preview pour cette PR. Vérifiez que l'hébergeur est bien branché sur le dépôt ; l'aperçu peut aussi arriver un peu plus tard. Si besoin, dites-le-moi et je vous redonne les liens à cliquer.";
      await gh.comment(prNumber, say(`Les contrôles automatiques sont tous verts ✅\n\n${where}\n\nVérifiez les critères d'acceptation de la spec. Répondez « ok » pour mettre en ligne, ou décrivez ce qui ne va pas.`));
      return;
    }
    if (next === 'fix') {
      const link = runId ? ` ([détail](https://github.com/${repo}/actions/runs/${runId}))` : '';
      const what = timedOut ? `Les contrôles automatiques ont dépassé la durée maximale réglée dans Paramètres (${config.checksMinutes || 30} min), je les ai arrêtés : aucun contrôle n'a échoué, mais un test bloqué peut en être la cause` : secrets.length ? await secretsFound(secrets) : 'Un contrôle automatique a échoué';
      await fireOrBlock({ stage: 'fix-checks', issue: issueNumber, pr: prNumber, extra: { checksRun: runId || null }, why: 'Un contrôle automatique a échoué', then: {
        labels: [{ n: prNumber, remove: [L.checks], add: [L.fixing] }],
        comments: [{ n: prNumber, body: `${CHECKS_FAILED_MARKER}\n${say(`${what}${link}. L'agent corrige (tentative ${failures + 1} sur ${config.review.maxLoops}), rien à faire de votre côté.`)}` }],
      } });
      return;
    }
    return blockOnRed(prNumber, issueNumber, timedOut);
  }

  // The secrets search found something (issue #902): files and lines (already plain, see readSecrets), never the value.
  // On a public project (or one GitHub does not describe) the branch was visible: the key must be changed.
  async function secretsFound(secrets) {
    const repoInfo = await gh.getRepo().catch((e) => { if (isRateLimited(e) || isGitHubDown(e)) throw e; return null; });
    const where = secrets.map((s) => `${s.file} ligne ${s.line}`).join(', ');
    const advice = repoInfo?.private === true
      ? "Ce projet est privé : l'agent le retire du code"
      : "Ce projet est public et la modification est déjà sur GitHub : ce secret a pu être vu. Changez cette clé ou ce mot de passe là où il a été créé, le retirer du code ne suffit pas. L'agent le retire aussi du code";
    return `La recherche de secrets a trouvé une clé, un mot de passe ou un jeton laissé dans le code (${where}) : la modification est bloquée. ${advice} ; s'il s'agit d'un faux secret d'exemple, il marque la ligne « pas un secret » et en donne la raison dans le résumé de la PR`;
  }

  // Checks that failed on a passing outage (network, GitHub, the dev server away), not on the code (issue #213): the
  // agent is never sent and no fix attempt is counted. Issue #792: replayed once, about 2 minutes later, by the report
  // job itself once the lock is released (outputs.retryInMs); failing again on the same commit, the card keeps its
  // checks label and the stuck-card detector takes it (red with its reason, one alert, « réessaie »).
  // A turn step killed while waiting for the dev server (`machine`) ran no pass: a wait, always started again.
  // GitHub refused the workflow a right (`denied`): no retry helps, the card is blocked at once, « réessaie » once fixed.
  async function onOutage(pr, nowMs, cause) {
    const noted = readOutage(pr.body);
    const same = noted?.sha === pr.head.sha ? noted : null;
    if (cause === 'denied') {
      if (same?.blocked) { log('checks could not start: GitHub refused the workflow a right -> already blocked for this commit'); return; }
      await gh.updateIssue(pr.number, { body: writeOutage(pr.body, { sha: pr.head.sha, since: nowMs, blocked: true }) });
      log('checks could not start: GitHub refused the workflow a right -> block');
      const issueNumber = linkedIssue(pr.body) || branchIssue(pr);
      for (const l of [L.checks, L.fixing]) await gh.removeLabel(pr.number, l);
      await gh.addLabels(issueNumber || pr.number, [L.blocked]);
      await gh.comment(issueNumber || pr.number, say(`Les contrôles automatiques de la PR #${pr.number} n'ont pas pu démarrer : GitHub a refusé à la factory un accès dont elle a besoin (droits du workflow). Ce n'est ni un problème de code ni une panne passagère, donc je n'ai pas envoyé l'agent corriger.\n\nRépondez « réessaie » ici quand c'est réglé.`));
      return;
    }
    if (cause === 'machine') {
      outputs.retryInMs = MACHINE_RETRY_MS;
      log('checks stopped while waiting for the machine -> started again shortly');
      return;
    }
    if (same) { log('checks failed on an outage again -> left to the stuck-card detector'); return; }
    await gh.updateIssue(pr.number, { body: writeOutage(pr.body, { sha: pr.head.sha, since: nowMs }) });
    outputs.retryInMs = OUTAGE_RETRY_MS;
    log('checks failed on an outage -> replayed once, shortly');
  }

  // Still red after the last try: pause. The next failure count starts again from zero once the owner unblocks it.
  // `timedOut`: the last run was stopped by the time limit (checksMinutes), not by a failing check: said as such.
  async function blockOnRed(prNumber, issueNumber, timedOut = false) {
    for (const l of [L.checks, L.fixing]) await gh.removeLabel(prNumber, l);
    if (issueNumber) await gh.addLabels(issueNumber, [L.blocked]);
    const minutes = config.checksMinutes || 30;
    await gh.comment(prNumber, `${CHECKS_RESET_MARKER}\n${say(timedOut
      ? `Les contrôles dépassent encore la durée maximale réglée (${minutes} min) : j'ai mis la construction en pause et expliqué la situation sur l'issue.`
      : "Les contrôles restent rouges : j'ai mis la construction en pause et expliqué la situation sur l'issue.")}`);
    await gh.comment(issueNumber || prNumber, say(timedOut
      ? `Les contrôles automatiques de la PR #${prNumber} dépassent encore la durée maximale réglée dans Paramètres (${minutes} min) après ${config.review.maxLoops} tentatives de correction. Aucun contrôle n'a échoué : ils ont été arrêtés avant la fin. Je m'arrête pour ne pas tourner en rond.\n\nS'ils sont seulement lents, augmentez « Durée maximale des contrôles » dans Paramètres, puis répondez ici « réessaie ».`
      : `Les contrôles automatiques échouent encore après ${config.review.maxLoops} tentatives de correction, donc je m'arrête pour ne pas tourner en rond.\n\nLe détail technique est dans la PR #${prNumber}. Vous pouvez répondre ici par « réessaie » pour relancer une tentative, ou me dire de simplifier la feature.`));
  }

  // The first retry after an outage, about 2 minutes later: run by the report job once the lock is released, so that
  // the other decisions go on meanwhile. Never throws: GitHub may still be down, and the tick starts it again later.
  async function retrySoon(prNumber) {
    const ms = outputs.retryInMs;
    delete outputs.retryInMs;
    await dispatchLater(ms, JSON.stringify({ checksFor: prNumber }), `checks of #${prNumber} retried after an outage`);
  }
  // The first relaunch, 2 minutes after a first failure: run by its own job once the decision is over (relay.yml), so
  // that nothing waits behind it.
  const relaunchSoon = (ms = outputs.relaunchInMs) => dispatchLater(Number(ms), TICK_PAYLOAD, 'relaunch of the waiting launches asked for');
  // One dispatch of the project's workflow after `ms`. Never throws: the tick does it later anyway.
  async function dispatchLater(ms, payload, said) {
    if (!ms) return;
    try {
      await sleep(ms);
      const ref = (await gh.getRepo())?.default_branch || 'main';
      await gh.dispatch(PROJECT_WORKFLOW, ref, { payload });
      log(said);
    } catch (e) { log(`${said}: not done (${String(e.message || e).slice(0, 80)}): the tick will`); }
  }

  // Issue #384: the factory's own steps (a report that merges or blocks a card, a live check) write with the workflow's token, which raises no event: nothing else would fill the place they
  // free before the rare scheduled tick. Each fills it before returning, unless the step already did.
  const refilling = (step) => async (...args) => {
    const before = ctx.dequeues;
    const result = await step(...args);
    // Never throws, rate limit included, on purpose: the step itself is done, and re-running it would be worse.
    // The place is then filled by the next event or tick, as before #384. A lost turn is the exception: the queue
    // lock (withLock) still ends the run with it once the step returns, and the run is replayed later (#562).
    if (ctx.dequeues === before) await dequeue().catch((e) => log(`queue check: ${e.message}`));
    return result;
  };

  // The queue check after a step that ran outside the lock (release): never throws, like the one in refilling.
  const refill = () => dequeue().catch((e) => log(`queue check: ${e.message}`));


  return { agentLevel, postCaptures, showCaptures, postLatestCaptures, visualApproved, lastRunningAt, hasPreviews, previewUrl, previewWait, handle, handleOne, handleEvent, fabrication, report, reportStep, tellFlaky, onOutage, secretsFound, blockOnRed, retrySoon, relaunchSoon, dispatchLater, refilling, refill, outageBlockedPr };
}
